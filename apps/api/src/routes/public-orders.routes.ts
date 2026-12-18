import { Router, type Request, type Response } from "express";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@food360/database";
import { createRateLimiter, resolveClientIp } from "../lib/rate-limiter.js";
import {
  validateAndNormalizeOrderInput,
  executeCreatePublicOrder,
} from "../lib/public-order.js";
import {
  isNotificationsSchemaMissing,
  processPendingNotificationEvents,
} from "../lib/notifications.service.js";
import {
  getVapidPublicKey,
  isWebPushConfigured,
  validatePushEndpointDestination,
  validatePushSubscriptionInput,
} from "../lib/web-push.js";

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

const publicPushRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  message: "Demasiadas solicitudes de suscripción. Inténtalo más tarde.",
});

const publicOrderReadRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  message: "Demasiadas consultas de seguimiento. Inténtalo en unos segundos.",
  keyGenerator: (req) => `public-order-read:${resolveClientIp(req)}`,
});

const publicOrderStreamRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  message: "Demasiadas conexiones de seguimiento en vivo.",
  keyGenerator: (req) => `public-order-stream:${resolveClientIp(req)}`,
});

const MAX_ACTIVE_SSE_STREAMS_GLOBAL = 100;
const MAX_ACTIVE_SSE_STREAMS_PER_ORDER = 5;
const MAX_SSE_STREAM_DURATION_MS = 15 * 60_000;
const MAX_ACTIVE_PUSH_SUBSCRIPTIONS_PER_ORDER = 5;

let activeGlobalSseStreams = 0;
const activeOrderSseStreams = new Map<string, number>();

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TRACKING_TOKEN_REGEX = /^[A-Za-z0-9_-]{40,64}$/;

const changeRequestIdempotencyCache = new Map<
  string,
  { requestHash: string; requestId: string; expiresAt: number }
>();

function pruneChangeRequestCache() {
  const now = Date.now();
  changeRequestIdempotencyCache.forEach((entry, key) => {
    if (entry.expiresAt <= now) {
      changeRequestIdempotencyCache.delete(key);
    }
  });
}

export const publicOrdersDb = {
  findVerifiedOrderByTokenHash: async (orderId: string, tokenHash: string) =>
    supabaseAdmin
      .from("orders")
      .select("id, restaurant_id, status, origin, updated_at, total_amount, currency_snapshot")
      .eq("id", orderId)
      .eq("public_tracking_token_hash", tokenHash)
      .maybeSingle(),

  getOrderItems: async (orderId: string) =>
    supabaseAdmin
      .from("order_items")
      .select("product_id, product_name, quantity, unit_price")
      .eq("order_id", orderId)
      .order("id", { ascending: true }),

  getLatestChangeRequest: async (orderId: string) =>
    supabaseAdmin
      .from("public_order_change_requests")
      .select("id, status, created_at, resolved_at")
      .eq("order_id", orderId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),

  getCatalogProducts: async (restaurantId: string, productIds: string[]) =>
    supabaseAdmin
      .from("products")
      .select("id, restaurant_id, price, is_active, is_out_of_stock")
      .eq("restaurant_id", restaurantId)
      .in("id", productIds),

  requestOrderChangeRpc: async (params: {
    p_order_id: string;
    p_tracking_token: string;
    p_items: Array<{ product_id: string; quantity: number }>;
  }) => supabaseAdmin.rpc("request_public_order_change", params),
};

async function verifyPublicOrderAccess(
  orderId: string,
  token: string | undefined,
): Promise<{
  id: string;
  restaurant_id: string;
  status: string;
  origin: string;
  updated_at: string;
  total_amount?: number | string | null;
  currency_snapshot?: string | null;
} | null> {
  if (!UUID_REGEX.test(orderId) || !token || !TRACKING_TOKEN_REGEX.test(token)) {
    return null;
  }

  const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
  const { data: order, error } = await publicOrdersDb.findVerifiedOrderByTokenHash(
    orderId,
    tokenHash,
  );

  if (error || !order) return null;
  return order as {
    id: string;
    restaurant_id: string;
    status: string;
    origin: string;
    updated_at: string;
    total_amount?: number | string | null;
    currency_snapshot?: string | null;
  };
}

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
      if (result.status === 201 && result.body.data?.order_id) {
        await processPendingNotificationEvents({
          orderId: result.body.data.order_id,
          limit: 5,
        }).catch((err) => {
          console.error(
            "Error procesando outbox tras crear pedido público:",
            err,
          );
        });
      }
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

publicOrdersRouter.get(
  "/push/vapid-public-key",
  (_req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    const publicKey = getVapidPublicKey();
    const enabled = isWebPushConfigured();
    return res.json({
      success: true,
      data: {
        enabled,
        publicKey: enabled ? publicKey : null,
      },
    });
  },
);

publicOrdersRouter.get(
  "/:id/status",
  publicOrderReadRateLimiter,
  async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  const { id } = req.params;
  const token = req.get("x-order-tracking-token");

  if (!UUID_REGEX.test(id) || !token || !TRACKING_TOKEN_REGEX.test(token)) {
    return res.status(404).json({ success: false, error: "Pedido no encontrado" });
  }

  try {
    const order = await verifyPublicOrderAccess(id, token);
    if (!order) return res.status(404).json({ success: false, error: "Pedido no encontrado" });

    const [
      { data: orderItems, error: orderItemsError },
      { data: latestRequest, error: requestError },
    ] = await Promise.all([
      publicOrdersDb.getOrderItems(order.id),
      publicOrdersDb.getLatestChangeRequest(order.id),
    ]);

    const safeLatestRequest =
      requestError || !latestRequest ? null : latestRequest;

    const normalizedItems =
      !orderItemsError && Array.isArray(orderItems)
        ? orderItems.map((item) => {
            const qty = Number(item.quantity);
            const price = Number(item.unit_price);
            return {
              product_id: item.product_id,
              name: item.product_name,
              quantity: qty,
              unit_price: price,
              subtotal: Math.round(qty * price * 100) / 100,
            };
          })
        : null;

    const totalAmount =
      order.total_amount !== undefined && order.total_amount !== null
        ? Number(order.total_amount)
        : null;

    return res.json({
      success: true,
      data: {
        status: order.status,
        origin: order.origin,
        updated_at: order.updated_at,
        ...(totalAmount !== null && Number.isFinite(totalAmount)
          ? { total_amount: totalAmount }
          : {}),
        ...(typeof order.currency_snapshot === "string"
          ? { currency_snapshot: order.currency_snapshot }
          : {}),
        ...(normalizedItems
          ? {
              items: normalizedItems,
              item_count: normalizedItems.reduce(
                (sum, item) => sum + item.quantity,
                0,
              ),
            }
          : {}),
        latest_change_request: safeLatestRequest,
      },
    });
  } catch (error) {
    console.error("Error al consultar el estado público del pedido:", error);
    return res.status(503).json({ success: false, error: "Seguimiento temporalmente no disponible" });
  }
});

publicOrdersRouter.get(
  "/:id/stream",
  publicOrderStreamRateLimiter,
  async (req: Request, res: Response) => {
    const { id } = req.params;
    const token = req.get("x-order-tracking-token");
    if (
      !UUID_REGEX.test(id) ||
      !token ||
      !TRACKING_TOKEN_REGEX.test(token)
    ) {
      return res.status(404).json({ success: false, error: "Pedido no encontrado" });
    }

    const currentOrderStreams = activeOrderSseStreams.get(id) ?? 0;
    if (
      activeGlobalSseStreams >= MAX_ACTIVE_SSE_STREAMS_GLOBAL ||
      currentOrderStreams >= MAX_ACTIVE_SSE_STREAMS_PER_ORDER
    ) {
      return res.status(429).json({
        success: false,
        error: "Demasiadas conexiones activas de seguimiento. Inténtalo más tarde.",
      });
    }

    try {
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

      activeGlobalSseStreams += 1;
      activeOrderSseStreams.set(id, (activeOrderSseStreams.get(id) ?? 0) + 1);

      res.status(200);
      res.set({
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Content-Type": "text/event-stream; charset=utf-8",
        "X-Accel-Buffering": "no",
      });
      res.flushHeaders();

      const safeWrite = (chunk: string) => {
        if (res.writableEnded || res.destroyed) return;
        try {
          res.write(chunk);
        } catch {
          cleanup();
        }
      };

      const send = (value: { status: string | null; origin: string; updated_at: string }) => {
        safeWrite(`event: status\ndata: ${JSON.stringify(value)}\n\n`);
      };

      let cleanedUp = false;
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

      const heartbeat = setInterval(() => safeWrite(": keep-alive\n\n"), 20_000);
      const maxDurationTimer = setTimeout(() => {
        safeWrite("event: timeout\ndata: {}\n\n");
        cleanup();
        if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
      }, MAX_SSE_STREAM_DURATION_MS);

      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        clearInterval(heartbeat);
        clearTimeout(maxDurationTimer);
        activeGlobalSseStreams = Math.max(0, activeGlobalSseStreams - 1);
        const remaining = (activeOrderSseStreams.get(id) ?? 1) - 1;
        if (remaining <= 0) activeOrderSseStreams.delete(id);
        else activeOrderSseStreams.set(id, remaining);
        void supabaseAdmin.removeChannel(channel);
      };

      res.on("close", cleanup);
      res.on("error", cleanup);

      send({ status: order.status, origin: order.origin, updated_at: order.updated_at });

      channel.subscribe(async (status) => {
        if (cleanedUp) return;
        if (status === "SUBSCRIBED") {
          try {
            const { data: latest } = await supabaseAdmin
              .from("orders")
              .select("status, origin, updated_at")
              .eq("id", id)
              .eq("public_tracking_token_hash", tokenHash)
              .maybeSingle();
            if (latest && !cleanedUp) {
              send({ status: latest.status, origin: latest.origin, updated_at: latest.updated_at });
            }
          } catch (syncError) {
            console.error("Error sincronizando estado inicial SSE:", syncError);
          }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          safeWrite("event: unavailable\ndata: {}\n\n");
          cleanup();
          if (!res.writableEnded && !res.destroyed) {
            res.end();
          }
        }
      });
    } catch (error) {
      console.error("Error iniciando stream SSE de pedido público:", error);
      if (!res.headersSent) {
        return res.status(503).json({
          success: false,
          error: "Seguimiento en vivo temporalmente no disponible",
        });
      }
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
  },
);

publicOrdersRouter.post(
  "/:id/change-requests",
  changeRequestRateLimiter,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    const token = req.get("x-order-tracking-token");
    const items = req.body?.items;
    const rawIdempotencyKey =
      req.get("x-idempotency-key")?.trim() ??
      (typeof req.body?.idempotency_key === "string"
        ? req.body.idempotency_key.trim()
        : "");

    if (!UUID_REGEX.test(req.params.id)) {
      return res.status(404).json({ success: false, error: "Pedido no encontrado" });
    }
    if (!token || !TRACKING_TOKEN_REGEX.test(token)) {
      return res.status(404).json({ success: false, error: "Pedido no encontrado" });
    }
    if (rawIdempotencyKey && !UUID_REGEX.test(rawIdempotencyKey)) {
      return res.status(400).json({ success: false, error: "La clave de idempotencia no es válida" });
    }
    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      items.length > 50 ||
      items.some((item: unknown) => {
        if (!item || typeof item !== "object") return true;
        const value = item as { product_id?: unknown; quantity?: unknown };
        return typeof value.product_id !== "string" || !UUID_REGEX.test(value.product_id) || !Number.isSafeInteger(value.quantity) || Number(value.quantity) < 1 || Number(value.quantity) > 99;
      })
    ) {
      return res.status(400).json({ success: false, error: "La lista de artículos no es válida" });
    }

    const normalizedItems = (items as Array<{ product_id: string; quantity: number }>).map(
      (item) => ({
        product_id: item.product_id.trim(),
        quantity: item.quantity,
      }),
    );

    const uniqueProductIds = new Set(normalizedItems.map((item) => item.product_id));
    if (uniqueProductIds.size !== normalizedItems.length) {
      return res.status(400).json({
        success: false,
        error: "No envíes productos duplicados en la misma solicitud",
      });
    }

    try {
      const verifiedOrder = await verifyPublicOrderAccess(req.params.id, token);
      if (!verifiedOrder) {
        return res.status(404).json({ success: false, error: "Pedido no encontrado" });
      }

      if (verifiedOrder.status !== "PENDING" && verifiedOrder.status !== "CONFIRMED") {
        return res.status(409).json({
          success: false,
          error: "El pedido ya comenzó a prepararse y no admite cambios",
        });
      }

      const sortedSignature = [...normalizedItems]
        .sort((a, b) => a.product_id.localeCompare(b.product_id))
        .map((item) => `${item.product_id}:${item.quantity}`)
        .join("|");
      const requestHash = createHash("sha256")
        .update(sortedSignature, "utf8")
        .digest("hex");

      if (rawIdempotencyKey) {
        pruneChangeRequestCache();
        const cacheKey = `${verifiedOrder.id}:${rawIdempotencyKey}`;
        const cached = changeRequestIdempotencyCache.get(cacheKey);
        if (cached) {
          if (cached.requestHash !== requestHash) {
            return res.status(409).json({
              success: false,
              error: "La clave de envío ya fue utilizada con otra modificación.",
            });
          }
          return res.status(200).json({
            success: true,
            data: { request_id: cached.requestId, was_replayed: true },
          });
        }
      }

      // Validar integridad de artículos actuales vs solicitados, pertenencia al restaurante y disponibilidad.
      const [
        { data: currentOrderItems, error: currentOrderItemsError },
        { data: catalogProducts, error: productsError },
      ] = await Promise.all([
        publicOrdersDb.getOrderItems(verifiedOrder.id),
        publicOrdersDb.getCatalogProducts(
          verifiedOrder.restaurant_id,
          Array.from(uniqueProductIds),
        ),
      ]);

      if (currentOrderItemsError) throw currentOrderItemsError;
      if (productsError) throw productsError;

      const productMap = new Map(
        (catalogProducts ?? []).map((p) => [p.id as string, p]),
      );
      const currentQtyMap = new Map<string, { quantity: number; unitPrice: number }>();
      let previousTotal = 0;

      for (const row of currentOrderItems ?? []) {
        const pid = typeof row.product_id === "string" ? row.product_id : "";
        const qty = Number(row.quantity);
        const price = Number(row.unit_price);
        if (pid) {
          const prev = currentQtyMap.get(pid);
          currentQtyMap.set(pid, {
            quantity: (prev?.quantity ?? 0) + qty,
            unitPrice: price,
          });
        }
        if (Number.isFinite(qty) && Number.isFinite(price)) {
          previousTotal += qty * price;
        }
      }

      if (currentQtyMap.size > 0) {
        const currentSortedSignature = Array.from(currentQtyMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([pid, val]) => `${pid}:${val.quantity}`)
          .join("|");
        if (currentSortedSignature === sortedSignature) {
          return res.status(400).json({
            success: false,
            error: "Realiza al menos un cambio respecto al pedido actual.",
          });
        }
      }

      let estimatedTotal = 0;
      for (const item of normalizedItems) {
        const product = productMap.get(item.product_id);
        if (!product || product.restaurant_id !== verifiedOrder.restaurant_id) {
          return res.status(404).json({
            success: false,
            error: "Uno o más productos no pertenecen a este restaurante",
          });
        }
        const existingItem = currentQtyMap.get(item.product_id);
        const needsCatalogAvailability =
          !existingItem || item.quantity > existingItem.quantity;

        if (needsCatalogAvailability && (!product.is_active || product.is_out_of_stock)) {
          return res.status(409).json({
            success: false,
            error: "Uno o más productos solicitados ya no están disponibles",
          });
        }

        const effectiveUnitPrice = existingItem
          ? existingItem.unitPrice
          : Number(product.price);
        estimatedTotal += effectiveUnitPrice * item.quantity;
      }

      const { data, error } = await publicOrdersDb.requestOrderChangeRpc({
        p_order_id: verifiedOrder.id,
        p_tracking_token: token,
        p_items: normalizedItems,
      });
      if (error) {
        if (error.code === "23505") return res.status(409).json({ success: false, error: "Ya tienes una solicitud de cambio pendiente" });
        if (error.message?.includes("ORDER_NOT_FOUND")) return res.status(404).json({ success: false, error: "Pedido no encontrado" });
        if (error.message?.includes("ORDER_NOT_EDITABLE")) return res.status(409).json({ success: false, error: "El pedido ya comenzó a prepararse y no admite cambios" });
        if (error.message?.includes("CHANGE_REQUEST")) return res.status(409).json({ success: false, error: "Ya hay una solicitud de cambio pendiente para este pedido" });
        if (error.message?.includes("PRODUCT")) return res.status(409).json({ success: false, error: "Uno o más productos ya no están disponibles" });
        throw error;
      }

      if (rawIdempotencyKey && typeof data === "string") {
        changeRequestIdempotencyCache.set(`${verifiedOrder.id}:${rawIdempotencyKey}`, {
          requestHash,
          requestId: data,
          expiresAt: Date.now() + 10 * 60_000,
        });
      }

      await processPendingNotificationEvents({
        orderId: verifiedOrder.id,
        limit: 5,
      }).catch((err) => {
        console.error(
          "Error procesando outbox tras solicitud de cambio pública:",
          err,
        );
      });

      const roundedPrevious = Math.round(previousTotal * 100) / 100;
      const roundedEstimated = Math.round(estimatedTotal * 100) / 100;

      return res.status(201).json({
        success: true,
        data: {
          request_id: data,
          status: "PENDING",
          previous_total: roundedPrevious,
          estimated_total: roundedEstimated,
          difference: Math.round((roundedEstimated - roundedPrevious) * 100) / 100,
        },
      });
    } catch (error) {
      console.error("Error al registrar solicitud pública de cambio:", error);
      return res.status(500).json({ success: false, error: "No se pudo registrar la solicitud" });
    }
  },
);

publicOrdersRouter.post(
  "/:id/cancel",
  changeRequestRateLimiter,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    const token = req.get("x-order-tracking-token");
    if (!UUID_REGEX.test(req.params.id) || !token || !TRACKING_TOKEN_REGEX.test(token)) {
      return res.status(404).json({ success: false, error: "Pedido no encontrado" });
    }

    try {
      const { data, error } = await supabaseAdmin.rpc("cancel_public_order", {
        p_order_id: req.params.id,
        p_tracking_token: token,
      });

      if (error) {
        if (isNotificationsSchemaMissing(error)) {
          return res.status(503).json({
            success: false,
            error: "La cancelación pública no está disponible temporalmente.",
          });
        }
        if (error.message?.includes("ORDER_NOT_FOUND") || error.message?.includes("INVALID_TRACKING_TOKEN")) {
          return res.status(404).json({ success: false, error: "Pedido no encontrado" });
        }
        if (error.message?.includes("ORDER_NOT_CANCELLABLE")) {
          return res.status(409).json({
            success: false,
            error: "El pedido ya fue confirmado o está en preparación y no puede cancelarse desde aquí.",
          });
        }
        throw error;
      }

      await processPendingNotificationEvents({
        orderId: req.params.id,
        limit: 5,
      }).catch((err) => {
        console.error("Error procesando outbox tras cancelación pública:", err);
      });

      return res.json({ success: true, data });
    } catch (error) {
      console.error("Error al cancelar pedido públicamente:", error);
      return res.status(500).json({ success: false, error: "No se pudo cancelar el pedido" });
    }
  },
);

publicOrdersRouter.get(
  "/:id/push-subscription",
  publicOrderReadRateLimiter,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");

    try {
      const order = await verifyPublicOrderAccess(
        req.params.id,
        req.get("x-order-tracking-token"),
      );
      if (!order) {
        return res.status(404).json({ success: false, error: "Pedido no encontrado" });
      }

      const endpoint =
        typeof req.query.endpoint === "string" ? req.query.endpoint.trim() : null;

      let query = supabaseAdmin
        .from("order_push_subscriptions")
        .select("id", { count: "exact", head: true })
        .eq("restaurant_id", order.restaurant_id)
        .eq("order_id", order.id)
        .eq("is_active", true);

      if (endpoint) {
        query = query.eq("endpoint", endpoint);
      }

      const { count, error } = await query;
      if (error) {
        if (isNotificationsSchemaMissing(error)) {
          return res.status(503).json({
            success: false,
            error: "Las notificaciones Push no están disponibles temporalmente.",
          });
        }
        throw error;
      }

      return res.json({
        success: true,
        data: {
          enabled: isWebPushConfigured(),
          subscribed: (count ?? 0) > 0,
        },
      });
    } catch (error) {
      console.error("Error consultando suscripción Push del pedido:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo consultar la suscripción de avisos",
      });
    }
  },
);

publicOrdersRouter.post(
  "/:id/push-subscription",
  publicPushRateLimiter,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (!isWebPushConfigured()) {
      return res.status(503).json({
        success: false,
        error: "Las notificaciones Push no están habilitadas en el servidor",
      });
    }

    try {
      const order = await verifyPublicOrderAccess(
        req.params.id,
        req.get("x-order-tracking-token"),
      );
      if (!order) {
        return res.status(404).json({ success: false, error: "Pedido no encontrado" });
      }

      if (order.status === "COMPLETED" || order.status === "CANCELLED") {
        return res.status(409).json({
          success: false,
          error: "Este pedido ya finalizó y no admite nuevas suscripciones de avisos",
        });
      }

      const validation = validatePushSubscriptionInput(
        req.body?.subscription ?? req.body,
      );
      if (!validation.valid) {
        return res.status(400).json({ success: false, error: validation.error });
      }

      const destinationCheck = await validatePushEndpointDestination(
        validation.data.endpoint,
      );
      if (!destinationCheck.valid) {
        return res.status(400).json({ success: false, error: destinationCheck.error });
      }

      // Evitar amplificación Push limitando dispositivos activos por pedido.
      const [totalSubsResult, existingSubResult] = await Promise.all([
        supabaseAdmin
          .from("order_push_subscriptions")
          .select("id", { count: "exact", head: true })
          .eq("restaurant_id", order.restaurant_id)
          .eq("order_id", order.id)
          .eq("is_active", true),
        supabaseAdmin
          .from("order_push_subscriptions")
          .select("id", { count: "exact", head: true })
          .eq("restaurant_id", order.restaurant_id)
          .eq("order_id", order.id)
          .eq("endpoint", validation.data.endpoint)
          .eq("is_active", true),
      ]);

      if (totalSubsResult.error) {
        if (isNotificationsSchemaMissing(totalSubsResult.error)) {
          return res.status(503).json({
            success: false,
            error: "Las notificaciones Push no están disponibles temporalmente.",
          });
        }
        throw totalSubsResult.error;
      }

      const alreadyRegistered = (existingSubResult.count ?? 0) > 0;
      if (
        !alreadyRegistered &&
        (totalSubsResult.count ?? 0) >= MAX_ACTIVE_PUSH_SUBSCRIPTIONS_PER_ORDER
      ) {
        return res.status(429).json({
          success: false,
          error: "Se alcanzó el máximo de dispositivos suscritos para este pedido.",
        });
      }

      const now = new Date().toISOString();
      const userAgent = req.get("user-agent")?.slice(0, 300) ?? null;

      const { data, error } = await supabaseAdmin
        .from("order_push_subscriptions")
        .upsert(
          {
            restaurant_id: order.restaurant_id,
            order_id: order.id,
            endpoint: validation.data.endpoint,
            p256dh: validation.data.p256dh,
            auth: validation.data.auth,
            user_agent: userAgent,
            is_active: true,
            failed_count: 0,
            last_error: null,
            updated_at: now,
          },
          { onConflict: "order_id,endpoint" },
        )
        .select("id")
        .single();

      if (error) {
        if (isNotificationsSchemaMissing(error)) {
          return res.status(503).json({
            success: false,
            error: "Las notificaciones Push no están disponibles temporalmente.",
          });
        }
        throw error;
      }

      return res.status(201).json({
        success: true,
        data: { id: data.id, subscribed: true },
      });
    } catch (error) {
      console.error("Error guardando suscripción Push del pedido:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo activar los avisos del pedido",
      });
    }
  },
);

publicOrdersRouter.delete(
  "/:id/push-subscription",
  publicPushRateLimiter,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");

    try {
      const order = await verifyPublicOrderAccess(
        req.params.id,
        req.get("x-order-tracking-token"),
      );
      if (!order) {
        return res.status(404).json({ success: false, error: "Pedido no encontrado" });
      }

      const endpoint =
        typeof req.body?.endpoint === "string"
          ? req.body.endpoint.trim()
          : typeof req.query.endpoint === "string"
            ? req.query.endpoint.trim()
            : "";

      if (!endpoint) {
        return res.status(400).json({
          success: false,
          error: "Debes indicar el endpoint a cancelar",
        });
      }

      const { error } = await supabaseAdmin
        .from("order_push_subscriptions")
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq("restaurant_id", order.restaurant_id)
        .eq("order_id", order.id)
        .eq("endpoint", endpoint);

      if (error) {
        if (isNotificationsSchemaMissing(error)) {
          return res.status(503).json({
            success: false,
            error: "Las notificaciones Push no están disponibles temporalmente.",
          });
        }
        throw error;
      }

      return res.json({ success: true, data: { subscribed: false } });
    } catch (error) {
      console.error("Error cancelando suscripción Push del pedido:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo desactivar los avisos del pedido",
      });
    }
  },
);
