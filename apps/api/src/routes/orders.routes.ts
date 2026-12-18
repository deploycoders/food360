import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "@food360/database";
import { hasPermission } from "@food360/types";
import { processPendingNotificationEvents } from "../lib/notifications.service.js";

export const ordersRouter: Router = Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ORDER_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
  "READY",
  "SERVED",
  "COMPLETED",
  "CANCELLED",
] as const;

// Proyección explícita de orders: excluye `public_tracking_token_hash` y campos innecesarios de clientes.
const SAFE_ORDER_BASE_COLUMNS = [
  "id",
  "restaurant_id",
  "customer_id",
  "table_id",
  "table_session_id",
  "public_order_code",
  "origin",
  "status",
  "payment_method",
  "payment_receipt_url",
  "total_amount",
  "currency_snapshot",
  "customer_name_snapshot",
  "customer_phone_snapshot",
  "delivery_address",
  "delivery_instructions",
  "scheduled_for",
  "created_at",
  "updated_at",
].join(", ");

const SAFE_ORDER_SELECT_WITH_RELATIONS = `${SAFE_ORDER_BASE_COLUMNS}, customers(id, full_name, phone), order_items(id, order_id, product_id, product_name, quantity, unit_price), tables(table_number)`;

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

function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

function validItems(value: unknown): value is OrderItemInput[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 50) {
    return false;
  }

  const seenProductIds = new Set<string>();
  for (const item of value) {
    if (
      !item ||
      typeof item !== "object" ||
      !isValidUuid((item as { product_id?: unknown }).product_id) ||
      !Number.isSafeInteger((item as { quantity?: unknown }).quantity) ||
      (item as { quantity: number }).quantity <= 0 ||
      (item as { quantity: number }).quantity > 99
    ) {
      return false;
    }
    const normalizedId = (item as { product_id: string }).product_id
      .trim()
      .toLowerCase();
    if (seenProductIds.has(normalizedId)) {
      return false;
    }
    seenProductIds.add(normalizedId);
  }

  return true;
}

function can(
  req: Request,
  permission: "orders.view" | "orders.create" | "orders.update" | "orders.cancel",
) {
  return hasPermission(req.userRole, permission);
}

function isChangeRequestSchemaMissing(error: {
  code?: string;
  message?: string;
}) {
  return (
    ["42P01", "PGRST200", "PGRST205"].includes(error.code ?? "") ||
    /public_order_change_requests.*(not found|does not exist)/i.test(
      error.message ?? "",
    )
  );
}

ordersRouter.get("/", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!can(req, "orders.view")) {
    return res
      .status(403)
      .json({ success: false, error: "No tienes permiso para consultar pedidos" });
  }
  try {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .select(SAFE_ORDER_SELECT_WITH_RELATIONS)
      .eq("restaurant_id", req.restaurantId)
      .order("created_at", { ascending: false });
    if (error) throw error;

    const orders = (data ?? []) as unknown as Array<Record<string, unknown> & { id: string }>;
    const orderIds = orders.map((order) => order.id);

    const { data: requests, error: requestsError } = orderIds.length
      ? await supabaseAdmin
          .from("public_order_change_requests")
          .select(
            "id, order_id, requested_items, status, created_at, resolved_at, resolved_by",
          )
          .eq("restaurant_id", req.restaurantId)
          .in("order_id", orderIds)
          .order("created_at", { ascending: false })
      : { data: [], error: null };
    if (requestsError && !isChangeRequestSchemaMissing(requestsError)) {
      throw requestsError;
    }
    const requestsByOrder = new Map<string, ChangeRequestRow[]>();
    for (const request of (requestsError ? [] : requests ?? []) as ChangeRequestRow[]) {
      const list = requestsByOrder.get(request.order_id) ?? [];
      list.push(request);
      requestsByOrder.set(request.order_id, list);
    }
    return res.json({
      success: true,
      data: orders.map((order) => ({
        ...order,
        public_order_change_requests: requestsByOrder.get(order.id) ?? [],
      })),
    });
  } catch (error) {
    console.error("Error al listar pedidos:", error);
    return res
      .status(500)
      .json({ success: false, error: "No se pudieron cargar los pedidos" });
  }
});

ordersRouter.post("/", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!can(req, "orders.create")) {
    return res
      .status(403)
      .json({ success: false, error: "No tienes permiso para crear pedidos" });
  }
  if (req.restaurantStatus === "suspended") {
    return res.status(403).json({
      success: false,
      code: "RESTAURANT_SUSPENDED",
      error:
        "Este restaurante está suspendido. No se pueden crear nuevos pedidos.",
    });
  }
  if (req.restaurantStatus === "inactive") {
    return res.status(403).json({
      success: false,
      code: "RESTAURANT_INACTIVE",
      error:
        "Este restaurante está inactivo y no admite nuevos pedidos. Puedes seguir consultando, completando o cancelando pedidos abiertos.",
    });
  }
  const body =
    req.body && typeof req.body === "object"
      ? (req.body as Record<string, unknown>)
      : {};
  const name = typeof body.full_name === "string" ? body.full_name.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const origin =
    typeof body.origin === "string" ? body.origin.trim().toUpperCase() : "";
  const tableId =
    typeof body.table_id === "string" && body.table_id.trim()
      ? body.table_id.trim()
      : null;
  const deliveryAddress =
    typeof body.delivery_address === "string"
      ? body.delivery_address.trim()
      : null;
  const deliveryInstructions =
    typeof body.delivery_instructions === "string"
      ? body.delivery_instructions.trim()
      : null;

  const phoneDigits = phone.replace(/\D/g, "");
  if (
    name.length < 2 ||
    name.length > 100 ||
    phone.length > 25 ||
    phoneDigits.length < 6 ||
    phoneDigits.length > 25 ||
    !["DINE_IN", "TAKEAWAY", "DELIVERY"].includes(origin) ||
    !validItems(body.items)
  ) {
    return res
      .status(400)
      .json({ success: false, error: "Los datos del pedido no son válidos" });
  }
  if ((origin === "DINE_IN") !== Boolean(tableId)) {
    return res.status(400).json({
      success: false,
      error: "Selecciona una mesa solamente para pedidos DINE_IN",
    });
  }
  if (tableId && !isValidUuid(tableId)) {
    return res
      .status(400)
      .json({ success: false, error: "El identificador de mesa no es válido" });
  }

  try {
    const { data: orderId, error } = await supabaseAdmin.rpc(
      "create_admin_order",
      {
        p_restaurant_id: req.restaurantId,
        p_user_id: req.user.id,
        p_origin: origin,
        p_table_id: tableId,
        p_customer_name: name,
        p_customer_phone: phone,
        p_items: body.items,
        p_delivery_address: deliveryAddress,
        p_delivery_instructions: deliveryInstructions,
      },
    );
    if (error) {
      const message = error.message ?? "";
      if (message.includes("NOT_AUTHORIZED")) {
        return res
          .status(403)
          .json({ success: false, error: "No tienes permiso para crear pedidos" });
      }
      if (
        message.includes("INVALID_DELIVERY_ADDRESS") ||
        message.includes("INVALID_DELIVERY_INSTRUCTIONS") ||
        message.includes("DELIVERY_DETAILS_ONLY_FOR_DELIVERY") ||
        message.includes("INVALID_CUSTOMER_PHONE")
      ) {
        return res.status(400).json({
          success: false,
          error: "Los datos de entrega o contacto del pedido no son válidos",
        });
      }
      if (message.includes("TABLE_NOT_FOUND")) {
        return res.status(404).json({
          success: false,
          error: "La mesa no pertenece a este restaurante",
        });
      }
      if (message.includes("PRODUCT_NOT_FOUND")) {
        return res.status(400).json({
          success: false,
          error: "Uno o más productos no pertenecen a este restaurante",
        });
      }
      if (
        message.includes("PRODUCT_INACTIVE") ||
        message.includes("PRODUCT_OUT_OF_STOCK")
      ) {
        return res.status(409).json({
          success: false,
          error: "Uno o más productos no están disponibles",
        });
      }
      throw error;
    }

    const { data: orderData, error: readError } = await supabaseAdmin
      .from("orders")
      .select(SAFE_ORDER_SELECT_WITH_RELATIONS)
      .eq("id", orderId)
      .eq("restaurant_id", req.restaurantId)
      .single();
    if (readError) throw readError;

    const order = orderData as unknown as Record<string, unknown> & {
      id: string;
      total_amount: number | string;
    };
    return res.status(201).json({
      success: true,
      order_id: order.id,
      total_amount: Number(order.total_amount),
      data: order,
    });
  } catch (error) {
    console.error("Error al crear pedido administrativo:", error);
    return res
      .status(500)
      .json({ success: false, error: "No se pudo crear el pedido" });
  }
});

ordersRouter.get("/:id", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!can(req, "orders.view")) {
    return res
      .status(403)
      .json({ success: false, error: "No tienes permiso para consultar pedidos" });
  }
  if (!isValidUuid(req.params.id)) {
    return res
      .status(400)
      .json({ success: false, error: "Identificador de pedido no válido" });
  }
  try {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .select(SAFE_ORDER_SELECT_WITH_RELATIONS)
      .eq("id", req.params.id.trim())
      .eq("restaurant_id", req.restaurantId)
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return res
        .status(404)
        .json({ success: false, error: "Pedido no encontrado" });
    }
    const order = data as unknown as Record<string, unknown> & { id: string };
    const { data: changeRequests, error: requestError } = await supabaseAdmin
      .from("public_order_change_requests")
      .select(
        "id, requested_items, status, created_at, resolved_at, resolved_by",
      )
      .eq("order_id", order.id)
      .eq("restaurant_id", req.restaurantId)
      .order("created_at", { ascending: false });
    if (requestError && !isChangeRequestSchemaMissing(requestError)) {
      throw requestError;
    }
    return res.json({
      success: true,
      data: {
        ...order,
        public_order_change_requests: changeRequests ?? [],
      },
    });
  } catch (error) {
    console.error("Error al consultar pedido:", error);
    return res
      .status(500)
      .json({ success: false, error: "No se pudo consultar el pedido" });
  }
});

ordersRouter.patch("/:id/items", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!can(req, "orders.update")) {
    return res
      .status(403)
      .json({ success: false, error: "No tienes permiso para modificar pedidos" });
  }
  if (!isValidUuid(req.params.id)) {
    return res
      .status(400)
      .json({ success: false, error: "Identificador de pedido no válido" });
  }
  const items =
    req.body && typeof req.body === "object"
      ? (req.body as { items?: unknown }).items
      : undefined;
  if (!validItems(items)) {
    return res
      .status(400)
      .json({ success: false, error: "La lista de artículos no es válida" });
  }
  const orderId = req.params.id.trim();
  try {
    const { error } = await supabaseAdmin.rpc("edit_order_items", {
      p_restaurant_id: req.restaurantId,
      p_order_id: orderId,
      p_user_id: req.user.id,
      p_items: items,
    });
    if (error) {
      if (error.message?.includes("NOT_AUTHORIZED")) {
        return res.status(403).json({
          success: false,
          error: "No tienes permiso para modificar pedidos",
        });
      }
      if (error.message?.includes("ORDER_NOT_EDITABLE")) {
        return res.status(409).json({
          success: false,
          error: "Solo se pueden editar pedidos pendientes o confirmados",
        });
      }
      if (error.message?.includes("ORDER_NOT_FOUND")) {
        return res
          .status(404)
          .json({ success: false, error: "Pedido no encontrado" });
      }
      if (error.message?.includes("PRODUCT")) {
        return res.status(409).json({
          success: false,
          error: "Uno o más productos ya no están disponibles",
        });
      }
      throw error;
    }
    const { data, error: readError } = await supabaseAdmin
      .from("orders")
      .select(SAFE_ORDER_SELECT_WITH_RELATIONS)
      .eq("id", orderId)
      .eq("restaurant_id", req.restaurantId)
      .single();
    if (readError) throw readError;
    await processPendingNotificationEvents({
      orderId,
      limit: 5,
    }).catch((err) => {
      console.error("Error procesando outbox tras editar artículos:", err);
    });
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Error al modificar artículos del pedido:", error);
    return res
      .status(500)
      .json({ success: false, error: "No se pudo modificar el pedido" });
  }
});

ordersRouter.patch(
  "/:id/change-requests/:requestId",
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (!can(req, "orders.update")) {
      return res.status(403).json({
        success: false,
        error: "No tienes permiso para resolver solicitudes",
      });
    }
    if (!isValidUuid(req.params.id) || !isValidUuid(req.params.requestId)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de pedido o solicitud no válido",
      });
    }
    const accept =
      req.body && typeof req.body === "object"
        ? (req.body as { accept?: unknown }).accept
        : undefined;
    if (typeof accept !== "boolean") {
      return res
        .status(400)
        .json({ success: false, error: "Indica si aceptas la solicitud" });
    }
    const orderId = req.params.id.trim();
    const requestId = req.params.requestId.trim();
    try {
      const { error } = await supabaseAdmin.rpc("resolve_public_order_change", {
        p_restaurant_id: req.restaurantId,
        p_order_id: orderId,
        p_request_id: requestId,
        p_user_id: req.user.id,
        p_accept: accept,
      });
      if (error) {
        if (error.message?.includes("NOT_AUTHORIZED")) {
          return res.status(403).json({
            success: false,
            error: "No tienes permiso para resolver solicitudes",
          });
        }
        if (
          error.message?.includes("CHANGE_REQUEST_NOT_FOUND") ||
          error.message?.includes("ORDER_NOT_FOUND")
        ) {
          return res
            .status(404)
            .json({ success: false, error: "Solicitud no encontrada" });
        }
        if (error.message?.includes("ORDER_NOT_EDITABLE")) {
          return res.status(409).json({
            success: false,
            error:
              "El pedido ya comenzó a prepararse; no se pueden aplicar los cambios",
          });
        }
        if (error.message?.includes("CHANGE_REQUEST_ALREADY_RESOLVED")) {
          return res
            .status(409)
            .json({ success: false, error: "La solicitud ya fue resuelta" });
        }
        if (error.message?.includes("PRODUCT")) {
          return res.status(409).json({
            success: false,
            error: "Uno o más productos solicitados ya no están disponibles",
          });
        }
        throw error;
      }
      const { data, error: readError } = await supabaseAdmin
        .from("orders")
        .select(SAFE_ORDER_SELECT_WITH_RELATIONS)
        .eq("id", orderId)
        .eq("restaurant_id", req.restaurantId)
        .single();
      if (readError) throw readError;
      const order = data as unknown as Record<string, unknown>;
      const { data: requests, error: requestsError } = await supabaseAdmin
        .from("public_order_change_requests")
        .select(
          "id, requested_items, status, created_at, resolved_at, resolved_by",
        )
        .eq("order_id", orderId)
        .eq("restaurant_id", req.restaurantId)
        .order("created_at", { ascending: false });
      if (requestsError) throw requestsError;
      await processPendingNotificationEvents({
        orderId,
        limit: 5,
      }).catch((err) => {
        console.error(
          "Error procesando outbox tras resolver solicitud de cambio:",
          err,
        );
      });
      return res.json({
        success: true,
        data: { ...order, public_order_change_requests: requests ?? [] },
      });
    } catch (error) {
      console.error("Error al resolver solicitud de cambio:", error);
      return res
        .status(500)
        .json({ success: false, error: "No se pudo resolver la solicitud" });
    }
  },
);

ordersRouter.patch("/:id/status", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!isValidUuid(req.params.id)) {
    return res
      .status(400)
      .json({ success: false, error: "Identificador de pedido no válido" });
  }
  const status =
    req.body && typeof req.body === "object"
      ? (req.body as { status?: unknown }).status
      : undefined;

  if (
    typeof status !== "string" ||
    !ORDER_STATUSES.includes(status as (typeof ORDER_STATUSES)[number])
  ) {
    return res
      .status(400)
      .json({ success: false, error: "Estado de pedido no válido" });
  }

  if (
    status === "CANCELLED"
      ? !can(req, "orders.cancel")
      : ["IN_PROGRESS", "READY"].includes(status)
        ? !(can(req, "orders.update") || hasPermission(req.userRole, "kds.manage"))
        : !can(req, "orders.update")
  ) {
    return res.status(403).json({
      success: false,
      error: "No tienes permiso para cambiar este estado",
    });
  }

  const orderId = req.params.id.trim();
  try {
    const { error } = await supabaseAdmin.rpc("update_order_status", {
      p_restaurant_id: req.restaurantId,
      p_order_id: orderId,
      p_user_id: req.user.id,
      p_next_status: status,
    });
    if (error) {
      if (error.message?.includes("ORDER_NOT_FOUND")) {
        return res
          .status(404)
          .json({ success: false, error: "Pedido no encontrado" });
      }
      if (error.message?.includes("INVALID_STATUS_TRANSITION")) {
        return res.status(409).json({
          success: false,
          error: "La transición solicitada no está permitida",
        });
      }
      if (error.message?.includes("NOT_AUTHORIZED")) {
        return res.status(403).json({
          success: false,
          error: "No tienes permiso para cambiar este estado",
        });
      }
      throw error;
    }
    const { data, error: readError } = await supabaseAdmin
      .from("orders")
      .select(SAFE_ORDER_SELECT_WITH_RELATIONS)
      .eq("id", orderId)
      .eq("restaurant_id", req.restaurantId)
      .single();
    if (readError) throw readError;
    await processPendingNotificationEvents({
      orderId,
      limit: 5,
    }).catch((err) => {
      console.error("Error procesando outbox tras cambio de estado:", err);
    });
    return res.json({ success: true, data });
  } catch (error) {
    console.error("Error al actualizar estado del pedido:", error);
    return res
      .status(500)
      .json({ success: false, error: "No se pudo actualizar el pedido" });
  }
});

ordersRouter.get("/:id/logs", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!can(req, "orders.view")) {
    return res.status(403).json({
      success: false,
      error: "No tienes permiso para consultar el historial de auditoría",
    });
  }
  if (!isValidUuid(req.params.id)) {
    return res
      .status(400)
      .json({ success: false, error: "Identificador de pedido no válido" });
  }
  try {
    const { data, error } = await supabaseAdmin
      .from("order_change_logs")
      .select(
        "id, restaurant_id, order_id, table_session_id, user_id, operation, old_data, new_data, created_at",
      )
      .eq("order_id", req.params.id.trim())
      .eq("restaurant_id", req.restaurantId)
      .order("created_at", { ascending: false });

    if (error) {
      if (
        ["42P01", "PGRST200", "PGRST205"].includes(error.code ?? "") ||
        /order_change_logs.*(not found|does not exist)/i.test(
          error.message ?? "",
        )
      ) {
        return res.json({ success: true, data: [] });
      }
      throw error;
    }

    return res.json({ success: true, data: data ?? [] });
  } catch (error) {
    console.error("Error al consultar auditoría del pedido:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudo consultar el historial del pedido",
    });
  }
});
