import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "@food360/database";
import { hasPermission } from "@food360/types";
import { requireRole } from "../../auth.middleware.js";
import { randomBytes } from "crypto";

export const tablesRouter: Router = Router();

function generateTablePublicCode(): string {
  return `t_${randomBytes(8).toString("base64url")}`;
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message
    : fallback;
}

tablesRouter.get("/", async (req: Request, res: Response) => {
  const restaurant_id = req.restaurantId;

  try {
    const { data: tables, error } = await supabaseAdmin
      .from("tables")
      .select("*")
      .eq("restaurant_id", restaurant_id)
      .order("table_number", { ascending: true });

    if (error) throw error;

    const { data: sessions, error: sessionsError } = await supabaseAdmin
      .from("table_sessions")
      .select("id, restaurant_id, table_id, status, opened_at, closed_at, created_at, updated_at")
      .eq("restaurant_id", restaurant_id)
      .eq("status", "OPEN");
    if (sessionsError) throw sessionsError;

    const sessionIds = (sessions ?? []).map((session) => session.id);
    const { data: orders, error: ordersError } = await supabaseAdmin
      .from("orders")
      .select("id, restaurant_id, customer_id, table_id, table_session_id, origin, status, total_amount, created_at, updated_at, customers(id, full_name, phone), order_items(*)")
      .eq("restaurant_id", restaurant_id)
      .in("table_session_id", sessionIds)
      .order("created_at", { ascending: true });
    if (ordersError) throw ordersError;

    const ordersBySession = new Map<string, NonNullable<typeof orders>>();
    for (const order of orders ?? []) {
      if (!order.table_session_id) continue;
      const sessionOrders = ordersBySession.get(order.table_session_id) ?? [];
      sessionOrders.push(order);
      ordersBySession.set(order.table_session_id, sessionOrders);
    }
    const sessionByTable = new Map(
      (sessions ?? []).map((session) => [session.table_id, {
        ...session,
        orders: ordersBySession.get(session.id) ?? [],
      }]),
    );

    return res.json({
      success: true,
      data: (tables ?? []).map((table) => ({
        ...table,
        active_session: sessionByTable.get(table.id) ?? null,
      })),
    });
  } catch (error: unknown) {
    console.error("Error obteniendo mesas:", error);

    return res.status(500).json({
      success: false,
      error: getErrorMessage(error, "No se pudieron obtener las mesas"),
    });
  }
});

tablesRouter.get("/:id/session", async (req: Request, res: Response) => {
  if (!hasPermission(req.userRole, "tables.view")) {
    return res.status(403).json({ success: false, error: "No tienes permiso para consultar mesas" });
  }
  const restaurantId = req.restaurantId;
  const { id } = req.params;

  try {
    const { data: table, error: tableError } = await supabaseAdmin
      .from("tables")
      .select("id, table_number")
      .eq("id", id)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (tableError) throw tableError;
    if (!table) return res.status(404).json({ success: false, error: "Mesa no encontrada" });

    const { data: session, error: sessionError } = await supabaseAdmin
      .from("table_sessions")
      .select("id, restaurant_id, table_id, status, opened_at, closed_at, created_at, updated_at")
      .eq("restaurant_id", restaurantId)
      .eq("table_id", id)
      .eq("status", "OPEN")
      .maybeSingle();
    if (sessionError) throw sessionError;

    const { data: orders, error: ordersError } = session
      ? await supabaseAdmin
          .from("orders")
          .select("id, restaurant_id, customer_id, table_id, table_session_id, origin, status, total_amount, created_at, updated_at, customers(id, full_name, phone), order_items(*)")
          .eq("restaurant_id", restaurantId)
          .eq("table_session_id", session.id)
          .order("created_at", { ascending: true })
      : { data: [], error: null };
    if (ordersError) throw ordersError;

    return res.json({ success: true, data: { table, session, orders: orders ?? [] } });
  } catch (error) {
    console.error("Error al consultar la sesión de mesa:", error);
    return res.status(500).json({ success: false, error: "No se pudo consultar la sesión" });
  }
});

tablesRouter.post("/:id/sessions", async (req: Request, res: Response) => {
  if (!hasPermission(req.userRole, "orders.create")) {
    return res.status(403).json({ success: false, error: "No tienes permiso para abrir sesiones de mesa" });
  }
  try {
    const { data, error } = await supabaseAdmin.rpc("open_table_session", {
      p_restaurant_id: req.restaurantId,
      p_table_id: req.params.id,
      p_user_id: req.user.id,
    });
    if (error) throw error;
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Error al abrir sesión de mesa:", error);
    return res.status(409).json({ success: false, error: "No se pudo abrir la sesión de mesa" });
  }
});

tablesRouter.post("/:id/sessions/close", async (req: Request, res: Response) => {
  if (!hasPermission(req.userRole, "tables.manage")) {
    return res.status(403).json({ success: false, error: "No tienes permiso para cerrar sesiones de mesa" });
  }
  try {
    const { data, error } = await supabaseAdmin.rpc("close_table_session", {
      p_restaurant_id: req.restaurantId,
      p_table_id: req.params.id,
      p_user_id: req.user.id,
    });
    if (error) throw error;
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Error al cerrar sesión de mesa:", error);
    if (error && typeof error === "object" && "message" in error && typeof error.message === "string" && error.message.includes("SESSION_HAS_ACTIVE_ORDERS")) {
      return res.status(409).json({ success: false, error: "Completa o cancela las comandas abiertas antes de liberar la mesa" });
    }
    return res.status(409).json({ success: false, error: "No se pudo cerrar la sesión de mesa" });
  }
});

tablesRouter.post(
  "/",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const { table_number } = req.body;

    if (
      typeof table_number !== "number" ||
      !Number.isInteger(table_number) ||
      table_number <= 0
    ) {
      return res.status(400).json({
        success: false,
        error: "table_number must be a positive integer",
      });
    }

    try {
      const { data: table, error } = await supabaseAdmin
        .from("tables")
        .insert({
          restaurant_id,
          table_number,
          public_code: generateTablePublicCode(),
        })
        .select("*")
        .single();

      if (error) throw error;

      return res.status(201).json({
        success: true,
        data: table,
      });
    } catch (error) {
      console.error("Error creando mesa:", error);

      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "23505"
      ) {
        return res.status(409).json({
          success: false,
          error: `Ya existe una mesa con el número ${table_number}.`,
        });
      }

      return res.status(500).json({
        success: false,
        error: "No se pudo crear la mesa.",
      });
    }
  },
);

tablesRouter.patch(
  "/:id",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const { id } = req.params;
    const { table_number } = req.body;

    if (
      typeof table_number !== "number" ||
      !Number.isInteger(table_number) ||
      table_number <= 0
    ) {
      return res.status(400).json({
        success: false,
        error: "table_number must be a positive integer",
      });
    }

    try {
      const { data: table, error } = await supabaseAdmin
        .from("tables")
        .update({
          table_number,
        })
        .eq("id", id)
        .eq("restaurant_id", restaurant_id)
        .select("*")
        .single();

      if (error) throw error;

      return res.json({
        success: true,
        data: table,
      });
    } catch (error: unknown) {
      console.error("Error actualizando mesa:", error);

      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "23505"
      ) {
        return res.status(409).json({
          success: false,
          error: `Ya existe una mesa con el número ${table_number}.`,
        });
      }

      return res.status(500).json({
        success: false,
        error: getErrorMessage(error, "No se pudo actualizar la mesa"),
      });
    }
  },
);

tablesRouter.delete(
  "/:id",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const { id } = req.params;

    try {
      // 1. Verificar que la mesa pertenece al restaurante
      const { data: table, error: tableError } = await supabaseAdmin
        .from("tables")
        .select("id, table_number")
        .eq("id", id)
        .eq("restaurant_id", restaurant_id)
        .maybeSingle();

      if (tableError) throw tableError;

      if (!table) {
        return res.status(404).json({
          success: false,
          error: "Mesa no encontrada",
        });
      }

      const { data: sessions, error: sessionsError } = await supabaseAdmin
        .from("table_sessions")
        .select("id")
        .eq("restaurant_id", restaurant_id)
        .eq("table_id", id)
        .limit(1);
      if (sessionsError) throw sessionsError;
      if (sessions && sessions.length > 0) {
        return res.status(409).json({
          success: false,
          error: "No se puede eliminar una mesa con historial de sesiones.",
        });
      }

      // Keep table identity while any order history still refers to it.
      const { data: tableOrders, error: ordersError } = await supabaseAdmin
        .from("orders")
        .select("id")
        .eq("restaurant_id", restaurant_id)
        .eq("table_id", id)
        .limit(1);

      if (ordersError) throw ordersError;

      if (tableOrders && tableOrders.length > 0) {
        return res.status(409).json({
          success: false,
          error: "No se puede eliminar una mesa que conserva pedidos históricos",
          data: {
            table_id: id,
          },
        });
      }

      // 3. Eliminar la mesa
      const { error: deleteError } = await supabaseAdmin
        .from("tables")
        .delete()
        .eq("id", id)
        .eq("restaurant_id", restaurant_id);

      if (deleteError) throw deleteError;

      return res.json({
        success: true,
        message: "Mesa eliminada correctamente",
        data: table,
      });
    } catch (error: unknown) {
      console.error("Error eliminando mesa:", error);

      return res.status(500).json({
        success: false,
        error: getErrorMessage(error, "No se pudo eliminar la mesa"),
      });
    }
  },
);
