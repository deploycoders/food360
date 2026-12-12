import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "@food360/database";
import { hasPermission } from "@food360/types";
import { processPendingNotificationEvents } from "../lib/notifications.service.js";

export const ordersRouter: Router = Router();

const ORDER_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
  "READY",
  "SERVED",
  "COMPLETED",
  "CANCELLED",
] as const;

interface ChangeRequestRow {
  id: string;
  order_id: string;
  requested_items: Array<{ product_id: string; quantity: number }>;
  status: "PENDING" | "ACCEPTED" | "REJECTED";
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
}

interface OrderItemInput {
  product_id: string;
  quantity: number;
}

function validItems(value: unknown): value is OrderItemInput[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 50 && value.every(
    (item) =>
      item &&
      typeof item.product_id === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.product_id) &&
      Number.isSafeInteger(item.quantity) &&
      item.quantity > 0 &&
      item.quantity <= 99,
  );
}

function can(req: Request, permission: "orders.view" | "orders.create" | "orders.update" | "orders.cancel") {
  return hasPermission(req.userRole, permission);
}

function isChangeRequestSchemaMissing(error: { code?: string; message?: string }) {
  return ["42P01", "PGRST200", "PGRST205"].includes(error.code ?? "") ||
    /public_order_change_requests.*(not found|does not exist)/i.test(error.message ?? "");
}

ordersRouter.get("/", async (req: Request, res: Response) => {
  if (!can(req, "orders.view")) return res.status(403).json({ success: false, error: "No tienes permiso para consultar pedidos" });
  try {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .select("*, customers(*), order_items(*), tables(table_number)")
      .eq("restaurant_id", req.restaurantId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    const orderIds = (data ?? []).map((order) => order.id);
    const { data: requests, error: requestsError } = orderIds.length
      ? await supabaseAdmin
          .from("public_order_change_requests")
          .select("id, order_id, requested_items, status, created_at, resolved_at, resolved_by")
          .eq("restaurant_id", req.restaurantId)
          .in("order_id", orderIds)
          .order("created_at", { ascending: false })
      : { data: [], error: null };
    if (requestsError && !isChangeRequestSchemaMissing(requestsError)) throw requestsError;
    const requestsByOrder = new Map<string, ChangeRequestRow[]>();
    for (const request of (requestsError ? [] : requests ?? []) as ChangeRequestRow[]) {
      const list = requestsByOrder.get(request.order_id) ?? [];
      list.push(request);
      requestsByOrder.set(request.order_id, list);
    }
    return res.json({
      success: true,
      data: (data ?? []).map((order) => ({
        ...order,
        public_order_change_requests: requestsByOrder.get(order.id) ?? [],
      })),
    });
  } catch (error) {
    console.error("Error al listar pedidos:", error);
    return res.status(500).json({ success: false, error: "No se pudieron cargar los pedidos" });
  }
});

ordersRouter.post("/", async (req: Request, res: Response) => {
  if (!can(req, "orders.create")) return res.status(403).json({ success: false, error: "No tienes permiso para crear pedidos" });
  const body = req.body as Record<string, unknown>;
  const name = typeof body.full_name === "string" ? body.full_name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const origin = typeof body.origin === "string" ? body.origin.trim().toUpperCase() : "";
  const tableId = typeof body.table_id === "string" ? body.table_id : null;
  const deliveryAddress = typeof body.delivery_address === "string" ? body.delivery_address.trim() : null;
  const deliveryInstructions = typeof body.delivery_instructions === "string" ? body.delivery_instructions.trim() : null;

  const phoneDigits = phone.replace(/\D/g, "");
  if (name.length < 2 || name.length > 100 || phoneDigits.length < 6 || phoneDigits.length > 25 || !["DINE_IN", "TAKEAWAY", "DELIVERY"].includes(origin) || !validItems(body.items)) {
    return res.status(400).json({ success: false, error: "Los datos del pedido no son válidos" });
  }
  if ((origin === "DINE_IN") !== Boolean(tableId)) {
    return res.status(400).json({ success: false, error: "Selecciona una mesa solamente para pedidos DINE_IN" });
  }

  try {
    const { data: orderId, error } = await supabaseAdmin.rpc("create_admin_order", {
      p_restaurant_id: req.restaurantId,
      p_user_id: req.user.id,
      p_origin: origin,
      p_table_id: tableId,
      p_customer_name: name,
      p_customer_phone: phone,
      p_items: body.items,
      p_delivery_address: deliveryAddress,
      p_delivery_instructions: deliveryInstructions,
    });
    if (error) {
      const message = error.message ?? "";
      if (message.includes("INVALID_DELIVERY_ADDRESS")) return res.status(400).json({ success: false, error: "La dirección de delivery es obligatoria y debe tener entre 5 y 500 caracteres" });
      if (message.includes("TABLE_NOT_FOUND")) return res.status(404).json({ success: false, error: "La mesa no pertenece a este restaurante" });
      if (message.includes("PRODUCT_NOT_FOUND")) return res.status(400).json({ success: false, error: "Uno o más productos no pertenecen a este restaurante" });
      if (message.includes("PRODUCT_INACTIVE") || message.includes("PRODUCT_OUT_OF_STOCK")) return res.status(409).json({ success: false, error: "Uno o más productos no están disponibles" });
      throw error;
    }

    const { data: order, error: readError } = await supabaseAdmin
      .from("orders")
      .select("*, customers(*), order_items(*), tables(table_number)")
      .eq("id", orderId)
      .eq("restaurant_id", req.restaurantId)
      .single();
    if (readError) throw readError;
    return res.status(201).json({ success: true, order_id: order.id, total_amount: Number(order.total_amount), data: order });
  } catch (error) {
    console.error("Error al crear pedido administrativo:", error);
    return res.status(500).json({ success: false, error: "No se pudo crear el pedido" });
  }
});

ordersRouter.get("/:id", async (req: Request, res: Response) => {
  if (!can(req, "orders.view")) return res.status(403).json({ success: false, error: "No tienes permiso para consultar pedidos" });
  try {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .select("*, customers(*), order_items(*), tables(table_number)")
      .eq("id", req.params.id)
      .eq("restaurant_id", req.restaurantId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ success: false, error: "Pedido no encontrado" });
    const { data: changeRequests, error: requestError } = await supabaseAdmin
      .from("public_order_change_requests")
      .select("id, requested_items, status, created_at, resolved_at, resolved_by")
      .eq("order_id", data.id)
      .eq("restaurant_id", req.restaurantId)
      .order("created_at", { ascending: false });
    if (requestError && !isChangeRequestSchemaMissing(requestError)) throw requestError;
    return res.json({ success: true, data: { ...data, public_order_change_requests: changeRequests ?? [] } });
  } catch (error) {
    console.error("Error al consultar pedido:", error);
    return res.status(500).json({ success: false, error: "No se pudo consultar el pedido" });
  }
});

ordersRouter.patch("/:id/items", async (req: Request, res: Response) => {
  if (!can(req, "orders.update")) return res.status(403).json({ success: false, error: "No tienes permiso para modificar pedidos" });
  if (!validItems(req.body?.items)) return res.status(400).json({ success: false, error: "La lista de artículos no es válida" });
  try {
    const { error } = await supabaseAdmin.rpc("edit_order_items", {
      p_restaurant_id: req.restaurantId,
      p_order_id: req.params.id,
      p_user_id: req.user.id,
      p_items: req.body.items,
    });
    if (error) {
      if (error.message?.includes("ORDER_NOT_EDITABLE")) return res.status(409).json({ success: false, error: "Solo se pueden editar pedidos pendientes o confirmados" });
      if (error.message?.includes("ORDER_NOT_FOUND")) return res.status(404).json({ success: false, error: "Pedido no encontrado" });
      if (error.message?.includes("PRODUCT")) return res.status(409).json({ success: false, error: "Uno o más productos ya no están disponibles" });
      throw error;
    }
    const { data, error: readError } = await supabaseAdmin
      .from("orders")
      .select("*, customers(*), order_items(*)")
      .eq("id", req.params.id)
      .eq("restaurant_id", req.restaurantId)
      .single();
    if (readError) throw readError;
    await processPendingNotificationEvents({
      orderId: req.params.id,
      limit: 5,
    }).catch((err) => {
      console.error("Error procesando outbox tras cambio de estado:", err);
    });
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Error al modificar artículos del pedido:", error);
    return res.status(500).json({ success: false, error: "No se pudo modificar el pedido" });
  }
});

ordersRouter.patch("/:id/change-requests/:requestId", async (req: Request, res: Response) => {
  if (!can(req, "orders.update")) return res.status(403).json({ success: false, error: "No tienes permiso para resolver solicitudes" });
  const { accept } = req.body as { accept?: unknown };
  if (typeof accept !== "boolean") return res.status(400).json({ success: false, error: "Indica si aceptas la solicitud" });
  try {
    const { error } = await supabaseAdmin.rpc("resolve_public_order_change", {
      p_restaurant_id: req.restaurantId,
      p_order_id: req.params.id,
      p_request_id: req.params.requestId,
      p_user_id: req.user.id,
      p_accept: accept,
    });
    if (error) {
      if (error.message?.includes("CHANGE_REQUEST_NOT_FOUND")) return res.status(404).json({ success: false, error: "Solicitud no encontrada" });
      if (error.message?.includes("ORDER_NOT_EDITABLE")) return res.status(409).json({ success: false, error: "El pedido ya comenzó a prepararse; no se pueden aplicar los cambios" });
      if (error.message?.includes("CHANGE_REQUEST_ALREADY_RESOLVED")) return res.status(409).json({ success: false, error: "La solicitud ya fue resuelta" });
      if (error.message?.includes("PRODUCT")) return res.status(409).json({ success: false, error: "Uno o más productos solicitados ya no están disponibles" });
      throw error;
    }
    const { data, error: readError } = await supabaseAdmin
      .from("orders")
      .select("*, customers(*), order_items(*), tables(table_number)")
      .eq("id", req.params.id)
      .eq("restaurant_id", req.restaurantId)
      .single();
    if (readError) throw readError;
    const { data: requests, error: requestsError } = await supabaseAdmin
      .from("public_order_change_requests")
      .select("id, requested_items, status, created_at, resolved_at, resolved_by")
      .eq("order_id", req.params.id)
      .eq("restaurant_id", req.restaurantId)
      .order("created_at", { ascending: false });
    if (requestsError) throw requestsError;
    await processPendingNotificationEvents({
      orderId: req.params.id,
      limit: 5,
    }).catch((err) => {
      console.error("Error procesando outbox tras resolver solicitud de cambio:", err);
    });
    return res.json({ success: true, data: { ...data, public_order_change_requests: requests ?? [] } });
  } catch (error) {
    console.error("Error al resolver solicitud de cambio:", error);
    return res.status(500).json({ success: false, error: "No se pudo resolver la solicitud" });
  }
});

ordersRouter.patch("/:id/status", async (req: Request, res: Response) => {
  const { status } = req.body as { status?: string };
    if (
      status === "CANCELLED"
        ? !can(req, "orders.cancel")
        : ["IN_PROGRESS", "READY"].includes(status ?? "")
          ? !(can(req, "orders.update") || hasPermission(req.userRole, "kds.manage"))
          : !can(req, "orders.update")
    ) {
    return res.status(403).json({ success: false, error: "No tienes permiso para cambiar este estado" });
  }
  if (typeof status !== "string" || !ORDER_STATUSES.includes(status as (typeof ORDER_STATUSES)[number])) {
    return res.status(400).json({ success: false, error: "Estado de pedido no válido" });
  }
  try {
    const { error } = await supabaseAdmin.rpc("update_order_status", {
      p_restaurant_id: req.restaurantId,
      p_order_id: req.params.id,
      p_user_id: req.user.id,
      p_next_status: status,
    });
    if (error) {
      if (error.message?.includes("ORDER_NOT_FOUND")) return res.status(404).json({ success: false, error: "Pedido no encontrado" });
      if (error.message?.includes("INVALID_STATUS_TRANSITION")) return res.status(409).json({ success: false, error: "La transición solicitada no está permitida" });
      if (error.message?.includes("NOT_AUTHORIZED")) return res.status(403).json({ success: false, error: "No tienes permiso para cambiar este estado" });
      throw error;
    }
    const { data, error: readError } = await supabaseAdmin
      .from("orders")
      .select("*, customers(*), order_items(*), tables(table_number)")
      .eq("id", req.params.id)
      .eq("restaurant_id", req.restaurantId)
      .single();
    if (readError) throw readError;
    await processPendingNotificationEvents({
      orderId: req.params.id,
      limit: 5,
    }).catch((err) => {
      console.error("Error procesando outbox tras cambio de estado:", err);
    });
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Error al actualizar estado del pedido:", error);
    return res.status(500).json({ success: false, error: "No se pudo actualizar el pedido" });
  }
});

ordersRouter.get("/:id/logs", async (req: Request, res: Response) => {
  if (!can(req, "orders.view")) {
    return res.status(403).json({ success: false, error: "No tienes permiso para consultar el historial de auditoría" });
  }
  try {
    const { data, error } = await supabaseAdmin
      .from("order_change_logs")
      .select("id, restaurant_id, order_id, table_session_id, user_id, operation, old_data, new_data, created_at")
      .eq("order_id", req.params.id)
      .eq("restaurant_id", req.restaurantId)
      .order("created_at", { ascending: false });

    if (error) {
      if (
        ["42P01", "PGRST200", "PGRST205"].includes(error.code ?? "") ||
        /order_change_logs.*(not found|does not exist)/i.test(error.message ?? "")
      ) {
        return res.json({ success: true, data: [] });
      }
      throw error;
    }

    return res.json({ success: true, data: data ?? [] });
  } catch (error) {
    console.error("Error al consultar auditoría del pedido:", error);
    return res.status(500).json({ success: false, error: "No se pudo consultar el historial del pedido" });
  }
});
