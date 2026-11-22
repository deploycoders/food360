import { Router, type Request, type Response } from "express";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@food360/database";
import { createRateLimiter } from "../lib/rate-limiter.js";
import {
  validateAndNormalizeOrderInput,
  executeCreatePublicOrder,
} from "../lib/public-order.js";

export const publicOrdersRouter: Router = Router();

// Rate limiter: 30 requests per minute per IP for public order creation
export const orderRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message:
    "Demasiadas solicitudes de creación de órdenes. Por favor intente más tarde.",
});

const changeRequestRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  message: "Has enviado demasiadas solicitudes de cambio. Inténtalo más tarde.",
});

/**
 * @openapi
 * /api/v1/public/orders:
 *   post:
 *     summary: Crear una orden pública desde la carta digital
 *     tags:
 *       - Public Orders
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - restaurant_public_id
 *               - full_name
 *               - phone
 *               - origin
 *               - items
 *             properties:
 *               restaurant_public_id:
 *                 type: string
 *                 format: uuid
 *                 example: "d79e889e-fa24-4303-adb0-a6da1cf8abdd"
 *               full_name:
 *                 type: string
 *                 example: "Cliente de prueba"
 *               phone:
 *                 type: string
 *                 example: "04141234567"
 *               origin:
 *                 type: string
 *                 enum: [DINE_IN, TAKEAWAY, DELIVERY]
 *                 example: "DINE_IN"
 *               table_public_code:
 *                 type: string
 *                 example: "t_SG-yedFvKz4"
 *               items:
 *                 type: array
 *                 items:
 *                   type: object
 *                   required:
 *                     - product_id
 *                     - quantity
 *                   properties:
 *                     product_id:
 *                       type: string
 *                       format: uuid
 *                       example: "04f5fa2b-608a-4e4e-898b-550afcf0a19e"
 *                     quantity:
 *                       type: integer
 *                       example: 2
 *     responses:
 *       201:
 *         description: Orden creada exitosamente
 *       400:
 *         description: Datos de la solicitud inválidos o faltantes
 *       404:
 *         description: Restaurante, mesa o productos no encontrados
 *       409:
 *         description: Conflicto por producto inactivo o agotado
 *       429:
 *         description: Límite de tasa superado
 *       500:
 *         description: Error interno del servidor
 *       503:
 *         description: Servicio no disponible o esquema no preparado
 */
publicOrdersRouter.post(
  "/",
  orderRateLimiter,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");

    const validation = validateAndNormalizeOrderInput(req.body);
    if (!validation.isValid) {
      return res.status(400).json({
        success: false,
        error: validation.error,
      });
    }

    try {
      const result = await executeCreatePublicOrder(validation.data);
      return res.status(result.status).json(result.body);
    } catch (error) {
      console.error("Error inesperado en POST /api/v1/public/orders:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo procesar el pedido",
      });
    }
  },
);

publicOrdersRouter.get("/:id/status", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  res.set("Cache-Control", "no-store");
  const { id } = req.params;
  const token = req.get("x-order-tracking-token");

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return res.status(404).json({ success: false, error: "Pedido no encontrado" });
  }
  if (!token || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) {
    return res.status(404).json({ success: false, error: "Pedido no encontrado" });
  }

  const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");

  try {
    const { data: order, error } = await supabaseAdmin
      .from("orders")
      .select("id, status, origin, updated_at")
      .eq("id", id)
      .eq("public_tracking_token_hash", tokenHash)
      .maybeSingle();

    if (error) throw error;
    if (!order) return res.status(404).json({ success: false, error: "Pedido no encontrado" });

    return res.json({
      success: true,
      data: { status: order.status, origin: order.origin, updated_at: order.updated_at },
    });
  } catch (error) {
    console.error("Error al consultar el estado público del pedido:", error);
    return res.status(503).json({ success: false, error: "Seguimiento temporalmente no disponible" });
  }
});

publicOrdersRouter.get("/:id/stream", async (req: Request, res: Response) => {
  const { id } = req.params;
  const token = req.get("x-order-tracking-token");
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ||
    !token ||
    !/^[A-Za-z0-9_-]{40,64}$/.test(token)
  ) {
    return res.status(404).json({ success: false, error: "Pedido no encontrado" });
  }

  const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
  const { data: order, error } = await supabaseAdmin
    .from("orders")
    .select("id, status, origin, updated_at")
    .eq("id", id)
    .eq("public_tracking_token_hash", tokenHash)
    .maybeSingle();

  if (error || !order) {
    return res.status(404).json({ success: false, error: "Pedido no encontrado" });
  }

  res.status(200);
  res.set({
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream; charset=utf-8",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  const send = (value: { status: string | null; origin: string; updated_at: string }) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`event: status\ndata: ${JSON.stringify(value)}\n\n`);
  };
  send({ status: order.status, origin: order.origin, updated_at: order.updated_at });

  const channel = supabaseAdmin
    .channel(`public-order-tracking:${id}:${Date.now()}`)
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "orders", filter: `id=eq.${id}` },
      (payload) => {
        const next = payload.new as { status?: unknown; origin?: unknown; updated_at?: unknown };
        if (
          typeof next.status === "string" &&
          typeof next.origin === "string" &&
          typeof next.updated_at === "string"
        ) {
          send({ status: next.status, origin: next.origin, updated_at: next.updated_at });
        }
      },
    );
  channel.subscribe(async (status) => {
    if (status === "SUBSCRIBED") {
      const { data: latest } = await supabaseAdmin
        .from("orders")
        .select("status, origin, updated_at")
        .eq("id", id)
        .eq("public_tracking_token_hash", tokenHash)
        .maybeSingle();
      if (latest) send({ status: latest.status, origin: latest.origin, updated_at: latest.updated_at });
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
      res.write("event: unavailable\ndata: {}\n\n");
      res.end();
    }
  });

  const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 20_000);
  res.on("close", () => {
    clearInterval(heartbeat);
    void supabaseAdmin.removeChannel(channel);
  });
});

publicOrdersRouter.post(
  "/:id/change-requests",
  changeRequestRateLimiter,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    const token = req.get("x-order-tracking-token");
    const items = req.body?.items;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.id)) {
      return res.status(404).json({ success: false, error: "Pedido no encontrado" });
    }
    if (!token || !/^[A-Za-z0-9_-]{40,64}$/.test(token)) {
      return res.status(404).json({ success: false, error: "Pedido no encontrado" });
    }
    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      items.length > 50 ||
      items.some((item: unknown) => {
        if (!item || typeof item !== "object") return true;
        const value = item as { product_id?: unknown; quantity?: unknown };
        return typeof value.product_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.product_id) || !Number.isSafeInteger(value.quantity) || Number(value.quantity) < 1 || Number(value.quantity) > 99;
      })
    ) {
      return res.status(400).json({ success: false, error: "La lista de artículos no es válida" });
    }

    try {
      const { data, error } = await supabaseAdmin.rpc("request_public_order_change", {
        p_order_id: req.params.id,
        p_tracking_token: token,
        p_items: items,
      });
      if (error) {
        if (error.code === "23505") return res.status(409).json({ success: false, error: "Ya tienes una solicitud de cambio pendiente" });
        if (error.message?.includes("ORDER_NOT_FOUND")) return res.status(404).json({ success: false, error: "Pedido no encontrado" });
        if (error.message?.includes("ORDER_NOT_EDITABLE")) return res.status(409).json({ success: false, error: "El pedido ya comenzó a prepararse y no admite cambios" });
        if (error.message?.includes("CHANGE_REQUEST")) return res.status(409).json({ success: false, error: "Ya hay una solicitud de cambio pendiente para este pedido" });
        if (error.message?.includes("PRODUCT")) return res.status(409).json({ success: false, error: "Uno o más productos ya no están disponibles" });
        throw error;
      }
      return res.status(201).json({ success: true, data: { request_id: data } });
    } catch (error) {
      console.error("Error al registrar solicitud pública de cambio:", error);
      return res.status(500).json({ success: false, error: "No se pudo registrar la solicitud" });
    }
  },
);
