import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "@food360/database";
import { hasPermission } from "@food360/types";
import { requireRole } from "../../auth.middleware.js";
import { randomBytes } from "crypto";

export const tablesRouter: Router = Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

function generateTablePublicCode(): string {
  return `t_${randomBytes(8).toString("base64url")}`;
}

const SAFE_TABLE_ORDER_SELECT =
  "id, restaurant_id, customer_id, table_id, table_session_id, public_order_code, origin, status, payment_method, payment_receipt_url, total_amount, currency_snapshot, customer_name_snapshot, customer_phone_snapshot, delivery_address, delivery_instructions, scheduled_for, created_at, updated_at, customers(id, full_name, phone), order_items(id, order_id, product_id, product_name, quantity, unit_price)";

export const tablesDb = {
  listTablesByRestaurant: async (restaurantId: string) =>
    supabaseAdmin
      .from("tables")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .order("table_number", { ascending: true }),

  listOpenSessionsByRestaurant: async (restaurantId: string) =>
    supabaseAdmin
      .from("table_sessions")
      .select(
        "id, restaurant_id, table_id, status, opened_at, closed_at, created_at, updated_at",
      )
      .eq("restaurant_id", restaurantId)
      .eq("status", "OPEN"),

  listOrdersBySessions: async (restaurantId: string, sessionIds: string[]) =>
    supabaseAdmin
      .from("orders")
      .select(SAFE_TABLE_ORDER_SELECT)
      .eq("restaurant_id", restaurantId)
      .in("table_session_id", sessionIds)
      .order("created_at", { ascending: true }),

  findTableInRestaurant: async (tableId: string, restaurantId: string) =>
    supabaseAdmin
      .from("tables")
      .select("id, table_number")
      .eq("id", tableId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle(),

  findOpenSessionForTable: async (tableId: string, restaurantId: string) =>
    supabaseAdmin
      .from("table_sessions")
      .select(
        "id, restaurant_id, table_id, status, opened_at, closed_at, created_at, updated_at",
      )
      .eq("restaurant_id", restaurantId)
      .eq("table_id", tableId)
      .eq("status", "OPEN")
      .maybeSingle(),

  listOrdersForSession: async (restaurantId: string, sessionId: string) =>
    supabaseAdmin
      .from("orders")
      .select(SAFE_TABLE_ORDER_SELECT)
      .eq("restaurant_id", restaurantId)
      .eq("table_session_id", sessionId)
      .order("created_at", { ascending: true }),

  openTableSession: async (
    restaurantId: string,
    tableId: string,
    userId: string,
  ) =>
    supabaseAdmin.rpc("open_table_session", {
      p_restaurant_id: restaurantId,
      p_table_id: tableId,
      p_user_id: userId,
    }),

  closeTableSession: async (
    restaurantId: string,
    tableId: string,
    userId: string,
  ) =>
    supabaseAdmin.rpc("close_table_session", {
      p_restaurant_id: restaurantId,
      p_table_id: tableId,
      p_user_id: userId,
    }),

  createTable: async (
    restaurantId: string,
    tableNumber: number,
    publicCode: string,
  ) =>
    supabaseAdmin
      .from("tables")
      .insert({
        restaurant_id: restaurantId,
        table_number: tableNumber,
        public_code: publicCode,
      })
      .select("*")
      .single(),

  updateTableNumber: async (
    tableId: string,
    restaurantId: string,
    tableNumber: number,
  ) =>
    supabaseAdmin
      .from("tables")
      .update({ table_number: tableNumber })
      .eq("id", tableId)
      .eq("restaurant_id", restaurantId)
      .select("*")
      .maybeSingle(),

  hasSessionsHistory: async (tableId: string, restaurantId: string) =>
    supabaseAdmin
      .from("table_sessions")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("table_id", tableId)
      .limit(1),

  hasOrdersHistory: async (tableId: string, restaurantId: string) =>
    supabaseAdmin
      .from("orders")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("table_id", tableId)
      .limit(1),

  deleteTableInRestaurant: async (tableId: string, restaurantId: string) =>
    supabaseAdmin
      .from("tables")
      .delete()
      .eq("id", tableId)
      .eq("restaurant_id", restaurantId),
};

tablesRouter.get("/", async (req: Request, res: Response) => {
  if (!hasPermission(req.userRole, "tables.view")) {
    return res.status(403).json({
      success: false,
      error: "No tienes permiso para consultar mesas",
    });
  }

  const restaurant_id = req.restaurantId;

  try {
    const { data: tables, error } =
      await tablesDb.listTablesByRestaurant(restaurant_id);

    if (error) throw error;

    const { data: sessions, error: sessionsError } =
      await tablesDb.listOpenSessionsByRestaurant(restaurant_id);
    if (sessionsError) throw sessionsError;

    const sessionIds = (sessions ?? []).map((session) => session.id);
    const { data: orders, error: ordersError } = sessionIds.length
      ? await tablesDb.listOrdersBySessions(restaurant_id, sessionIds)
      : { data: [], error: null };
    if (ordersError) throw ordersError;

    const ordersBySession = new Map<string, Array<Record<string, unknown>>>();
    for (const order of (orders ?? []) as Array<Record<string, unknown>>) {
      const sessionId =
        typeof order.table_session_id === "string"
          ? order.table_session_id
          : null;
      if (!sessionId) continue;
      const sessionOrders = ordersBySession.get(sessionId) ?? [];
      sessionOrders.push(order);
      ordersBySession.set(sessionId, sessionOrders);
    }
    const sessionByTable = new Map(
      (sessions ?? []).map((session) => [
        session.table_id,
        {
          ...session,
          orders: ordersBySession.get(session.id) ?? [],
        },
      ]),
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
      error: "No se pudieron obtener las mesas",
    });
  }
});

tablesRouter.get("/:id/session", async (req: Request, res: Response) => {
  if (!hasPermission(req.userRole, "tables.view")) {
    return res
      .status(403)
      .json({ success: false, error: "No tienes permiso para consultar mesas" });
  }
  const restaurantId = req.restaurantId;
  const { id } = req.params;

  if (!isValidUuid(id)) {
    return res
      .status(400)
      .json({ success: false, error: "Identificador de mesa no válido" });
  }

  try {
    const { data: table, error: tableError } =
      await tablesDb.findTableInRestaurant(id.trim(), restaurantId);
    if (tableError) throw tableError;
    if (!table)
      return res
        .status(404)
        .json({ success: false, error: "Mesa no encontrada" });

    const { data: session, error: sessionError } =
      await tablesDb.findOpenSessionForTable(id.trim(), restaurantId);
    if (sessionError) throw sessionError;

    const { data: orders, error: ordersError } = session
      ? await tablesDb.listOrdersForSession(restaurantId, session.id)
      : { data: [], error: null };
    if (ordersError) throw ordersError;

    return res.json({
      success: true,
      data: { table, session, orders: orders ?? [] },
    });
  } catch (error) {
    console.error("Error al consultar la sesión de mesa:", error);
    return res
      .status(500)
      .json({ success: false, error: "No se pudo consultar la sesión" });
  }
});

tablesRouter.post("/:id/sessions", async (req: Request, res: Response) => {
  if (!hasPermission(req.userRole, "orders.create")) {
    return res.status(403).json({
      success: false,
      error: "No tienes permiso para abrir sesiones de mesa",
    });
  }
  if (!isValidUuid(req.params.id)) {
    return res
      .status(400)
      .json({ success: false, error: "Identificador de mesa no válido" });
  }
  try {
    const { data, error } = await tablesDb.openTableSession(
      req.restaurantId,
      req.params.id.trim(),
      req.user.id,
    );
    if (error) throw error;
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error("Error al abrir sesión de mesa:", error);
    return res
      .status(409)
      .json({ success: false, error: "No se pudo abrir la sesión de mesa" });
  }
});

tablesRouter.post("/:id/sessions/close", async (req: Request, res: Response) => {
  if (!hasPermission(req.userRole, "tables.manage")) {
    return res.status(403).json({
      success: false,
      error: "No tienes permiso para cerrar sesiones de mesa",
    });
  }
  if (!isValidUuid(req.params.id)) {
    return res
      .status(400)
      .json({ success: false, error: "Identificador de mesa no válido" });
  }
  try {
    const { data, error } = await tablesDb.closeTableSession(
      req.restaurantId,
      req.params.id.trim(),
      req.user.id,
    );
    if (error) throw error;
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Error al cerrar sesión de mesa:", error);
    if (
      error &&
      typeof error === "object" &&
      "message" in error &&
      typeof error.message === "string" &&
      error.message.includes("SESSION_HAS_ACTIVE_ORDERS")
    ) {
      return res.status(409).json({
        success: false,
        error: "Completa o cancela las comandas abiertas antes de liberar la mesa",
      });
    }
    return res
      .status(409)
      .json({ success: false, error: "No se pudo cerrar la sesión de mesa" });
  }
});

tablesRouter.post(
  "/",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const body =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};
    const { table_number } = body;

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
      const { data: table, error } = await tablesDb.createTable(
        restaurant_id,
        table_number,
        generateTablePublicCode(),
      );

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

    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de mesa no válido",
      });
    }

    const body =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};
    const { table_number } = body;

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
      const { data: table, error } = await tablesDb.updateTableNumber(
        id.trim(),
        restaurant_id,
        table_number,
      );

      if (error) throw error;

      if (!table) {
        return res.status(404).json({
          success: false,
          error: "Mesa no encontrada",
        });
      }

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
        error: "No se pudo actualizar la mesa",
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

    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de mesa no válido",
      });
    }

    try {
      // 1. Verificar que la mesa pertenece al restaurante
      const { data: table, error: tableError } =
        await tablesDb.findTableInRestaurant(id.trim(), restaurant_id);

      if (tableError) throw tableError;

      if (!table) {
        return res.status(404).json({
          success: false,
          error: "Mesa no encontrada",
        });
      }

      const { data: sessions, error: sessionsError } =
        await tablesDb.hasSessionsHistory(id.trim(), restaurant_id);
      if (sessionsError) throw sessionsError;
      if (sessions && sessions.length > 0) {
        return res.status(409).json({
          success: false,
          error: "No se puede eliminar una mesa con historial de sesiones.",
        });
      }

      // Keep table identity while any order history still refers to it.
      const { data: tableOrders, error: ordersError } =
        await tablesDb.hasOrdersHistory(id.trim(), restaurant_id);

      if (ordersError) throw ordersError;

      if (tableOrders && tableOrders.length > 0) {
        return res.status(409).json({
          success: false,
          error: "No se puede eliminar una mesa que conserva pedidos históricos",
          data: {
            table_id: id.trim(),
          },
        });
      }

      // 3. Eliminar la mesa
      const { error: deleteError } = await tablesDb.deleteTableInRestaurant(
        id.trim(),
        restaurant_id,
      );

      if (deleteError) throw deleteError;

      return res.json({
        success: true,
        message: "Mesa eliminada correctamente",
        data: table,
      });
    } catch (error: unknown) {
      console.error("Error eliminando mesa:", error);

      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "23503"
      ) {
        return res.status(409).json({
          success: false,
          error: "No se puede eliminar una mesa con registros asociados",
        });
      }

      return res.status(500).json({
        success: false,
        error: "No se pudo eliminar la mesa",
      });
    }
  },
);
