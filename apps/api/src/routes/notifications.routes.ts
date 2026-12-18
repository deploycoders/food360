import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "@food360/database";
import { hasPermission, type AdminNotification } from "@food360/types";
import { isNotificationsSchemaMissing } from "../lib/notifications.service.js";
import { createRateLimiter, resolveClientIp } from "../lib/rate-limiter.js";
import {
  getVapidPublicKey,
  isWebPushConfigured,
  validatePushEndpointDestination,
  validatePushSubscriptionInput,
} from "../lib/web-push.js";

export const notificationsRouter: Router = Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const MAX_ACTIVE_STAFF_PUSH_SUBSCRIPTIONS = 10;

const ALLOWED_TYPES = new Set([
  "PUBLIC_ORDER_CREATED",
  "PUBLIC_ORDER_CHANGE_REQUESTED",
  "PUBLIC_ORDER_CANCELLED",
  "PUBLIC_ORDER_CHANGE_RESOLVED",
  "ORDER_STATUS_CHANGED",
  "INFO",
  "SYSTEM",
]);

export const staffPushRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 20,
  message: "Demasiadas solicitudes sobre suscripciones Push.",
  keyGenerator: (req) =>
    `staff-push:${req.restaurantId ?? "none"}:${req.user?.id ?? resolveClientIp(req)}`,
});

interface NotificationRow {
  id: string;
  restaurant_id: string;
  user_id: string | null;
  order_id: string | null;
  public_order_code: string | null;
  title: string;
  message: string;
  type: string | null;
  is_read: boolean | null;
  read_at: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

function mapNotificationRow(row: NotificationRow): AdminNotification {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    userId: row.user_id,
    orderId: row.order_id,
    publicOrderCode: row.public_order_code,
    title: row.title,
    message: row.message,
    type: row.type ?? "INFO",
    isRead: Boolean(row.is_read),
    readAt: row.read_at,
    metadata:
      row.metadata && typeof row.metadata === "object" ? row.metadata : {},
    createdAt: row.created_at,
  };
}

function requireNotificationsPermission(req: Request, res: Response): boolean {
  if (!hasPermission(req.userRole, "orders.view")) {
    res.status(403).json({
      success: false,
      error: "No tienes permisos para acceder a las notificaciones.",
    });
    return false;
  }
  return true;
}

function sendSchemaNotReady(res: Response) {
  return res.status(503).json({
    success: false,
    error: "El módulo de notificaciones no está disponible temporalmente.",
  });
}

export const notificationsRoutesDb = {
  listNotifications: async (params: {
    restaurantId: string;
    userId: string;
    offset: number;
    limit: number;
    statusFilter: string;
    typeFilter: string | null;
  }) => {
    let query = supabaseAdmin
      .from("notifications")
      .select(
        "id, restaurant_id, user_id, order_id, public_order_code, title, message, type, is_read, read_at, metadata, created_at",
        { count: "exact" },
      )
      .eq("restaurant_id", params.restaurantId)
      .eq("user_id", params.userId)
      .order("created_at", { ascending: false })
      .range(params.offset, params.offset + params.limit - 1);

    if (params.statusFilter === "unread") {
      query = query.eq("is_read", false);
    } else if (params.statusFilter === "read") {
      query = query.eq("is_read", true);
    }

    if (params.typeFilter) {
      query = query.eq("type", params.typeFilter);
    }

    return query;
  },

  countUnread: async (restaurantId: string, userId: string) =>
    supabaseAdmin
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", restaurantId)
      .eq("user_id", userId)
      .eq("is_read", false),

  markAllRead: async (restaurantId: string, userId: string, nowIso: string) =>
    supabaseAdmin
      .from("notifications")
      .update({ is_read: true, read_at: nowIso })
      .eq("restaurant_id", restaurantId)
      .eq("user_id", userId)
      .eq("is_read", false),

  markOneRead: async (
    id: string,
    restaurantId: string,
    userId: string,
    nowIso: string,
  ) =>
    supabaseAdmin
      .from("notifications")
      .update({ is_read: true, read_at: nowIso })
      .eq("id", id)
      .eq("restaurant_id", restaurantId)
      .eq("user_id", userId)
      .select(
        "id, restaurant_id, user_id, order_id, public_order_code, title, message, type, is_read, read_at, metadata, created_at",
      )
      .maybeSingle(),

  countActivePushSubscriptions: async (
    restaurantId: string,
    userId: string,
    endpoint?: string | null,
  ) => {
    let query = supabaseAdmin
      .from("staff_push_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", restaurantId)
      .eq("user_id", userId)
      .eq("is_active", true);

    if (endpoint) {
      query = query.eq("endpoint", endpoint);
    }

    return query;
  },

  upsertStaffPushSubscription: async (payload: {
    restaurant_id: string;
    user_id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    user_agent: string | null;
    is_active: true;
    failed_count: 0;
    last_error: null;
    updated_at: string;
  }) =>
    supabaseAdmin
      .from("staff_push_subscriptions")
      .upsert(payload, { onConflict: "restaurant_id,user_id,endpoint" })
      .select("id")
      .single(),

  deactivateStaffPushSubscription: async (
    restaurantId: string,
    userId: string,
    endpoint: string,
    nowIso: string,
  ) =>
    supabaseAdmin
      .from("staff_push_subscriptions")
      .update({ is_active: false, updated_at: nowIso })
      .eq("restaurant_id", restaurantId)
      .eq("user_id", userId)
      .eq("endpoint", endpoint),
};

// GET /api/v1/notifications
notificationsRouter.get("/", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!requireNotificationsPermission(req, res)) return;

  const limitParam = Number(req.query.limit ?? 20);
  const offsetParam = Number(req.query.offset ?? 0);
  const limit = Number.isFinite(limitParam)
    ? Math.max(1, Math.min(Math.trunc(limitParam), 50))
    : 20;
  const offset = Number.isFinite(offsetParam)
    ? Math.max(0, Math.trunc(offsetParam))
    : 0;
  const statusFilter =
    typeof req.query.status === "string" ? req.query.status.toLowerCase() : "all";
  const typeFilter =
    typeof req.query.type === "string" && req.query.type.trim()
      ? req.query.type.trim().toUpperCase()
      : null;

  if (typeFilter && !ALLOWED_TYPES.has(typeFilter)) {
    return res.status(400).json({
      success: false,
      error: "Tipo de notificación no válido",
    });
  }

  try {
    const [listResult, unreadResult] = await Promise.all([
      notificationsRoutesDb.listNotifications({
        restaurantId: req.restaurantId,
        userId: req.user.id,
        offset,
        limit,
        statusFilter,
        typeFilter,
      }),
      notificationsRoutesDb.countUnread(req.restaurantId, req.user.id),
    ]);

    if (listResult.error) {
      if (isNotificationsSchemaMissing(listResult.error)) {
        return sendSchemaNotReady(res);
      }
      throw listResult.error;
    }

    if (unreadResult.error) {
      if (isNotificationsSchemaMissing(unreadResult.error)) {
        return sendSchemaNotReady(res);
      }
      throw unreadResult.error;
    }

    const rows = (listResult.data ?? []) as NotificationRow[];
    const total = listResult.count ?? rows.length;
    const unreadCount = unreadResult.count ?? 0;

    return res.json({
      success: true,
      data: rows.map(mapNotificationRow),
      meta: {
        total,
        unreadCount,
        limit,
        offset,
        hasMore: offset + rows.length < total,
      },
    });
  } catch (error) {
    console.error("Error consultando notificaciones:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudieron cargar las notificaciones",
    });
  }
});

// GET /api/v1/notifications/unread-count
notificationsRouter.get("/unread-count", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!requireNotificationsPermission(req, res)) return;

  try {
    const { count, error } = await notificationsRoutesDb.countUnread(
      req.restaurantId,
      req.user.id,
    );

    if (error) {
      if (isNotificationsSchemaMissing(error)) return sendSchemaNotReady(res);
      throw error;
    }

    return res.json({
      success: true,
      data: { unreadCount: count ?? 0 },
    });
  } catch (error) {
    console.error("Error consultando conteo de notificaciones:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudo consultar el conteo de notificaciones",
    });
  }
});

// PATCH /api/v1/notifications/read-all
notificationsRouter.patch("/read-all", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!requireNotificationsPermission(req, res)) return;

  try {
    const now = new Date().toISOString();
    const { error } = await notificationsRoutesDb.markAllRead(
      req.restaurantId,
      req.user.id,
      now,
    );

    if (error) {
      if (isNotificationsSchemaMissing(error)) return sendSchemaNotReady(res);
      throw error;
    }

    return res.json({ success: true, data: { updated: true } });
  } catch (error) {
    console.error("Error marcando todas las notificaciones como leídas:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudieron marcar las notificaciones como leídas",
    });
  }
});

// PATCH /api/v1/notifications/:id/read
notificationsRouter.patch("/:id/read", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!requireNotificationsPermission(req, res)) return;

  const { id } = req.params;
  if (!UUID_PATTERN.test(id)) {
    return res
      .status(400)
      .json({ success: false, error: "Identificador de notificación inválido" });
  }

  try {
    const now = new Date().toISOString();
    const { data, error } = await notificationsRoutesDb.markOneRead(
      id,
      req.restaurantId,
      req.user.id,
      now,
    );

    if (error) {
      if (isNotificationsSchemaMissing(error)) return sendSchemaNotReady(res);
      throw error;
    }

    if (!data) {
      return res
        .status(404)
        .json({ success: false, error: "Notificación no encontrada" });
    }

    return res.json({
      success: true,
      data: mapNotificationRow(data as NotificationRow),
    });
  } catch (error) {
    console.error("Error marcando notificación como leída:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudo marcar la notificación como leída",
    });
  }
});

// GET /api/v1/notifications/push/vapid-public-key
notificationsRouter.get(
  "/push/vapid-public-key",
  (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (!requireNotificationsPermission(req, res)) return;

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

// GET /api/v1/notifications/push/status
notificationsRouter.get("/push/status", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!requireNotificationsPermission(req, res)) return;

  const endpoint =
    typeof req.query.endpoint === "string" ? req.query.endpoint.trim() : null;

  try {
    const { count, error } =
      await notificationsRoutesDb.countActivePushSubscriptions(
        req.restaurantId,
        req.user.id,
        endpoint,
      );
    if (error) {
      if (isNotificationsSchemaMissing(error)) return sendSchemaNotReady(res);
      throw error;
    }

    return res.json({
      success: true,
      data: {
        enabled: isWebPushConfigured(),
        subscribed: (count ?? 0) > 0,
        count: count ?? 0,
      },
    });
  } catch (error) {
    console.error("Error consultando estado Push del personal:", error);
    return res.status(500).json({
      success: false,
      error: "No se pudo consultar el estado de notificaciones Push",
    });
  }
});

// POST /api/v1/notifications/push/subscribe
notificationsRouter.post(
  "/push/subscribe",
  staffPushRateLimiter,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (!requireNotificationsPermission(req, res)) return;

    if (!isWebPushConfigured()) {
      return res.status(503).json({
        success: false,
        error: "Las notificaciones Web Push no están configuradas en el servidor",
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
      return res
        .status(400)
        .json({ success: false, error: destinationCheck.error });
    }

    try {
      // Limitar cantidad de dispositivos activos por usuario/restaurante.
      const [totalResult, existingResult] = await Promise.all([
        notificationsRoutesDb.countActivePushSubscriptions(
          req.restaurantId,
          req.user.id,
        ),
        notificationsRoutesDb.countActivePushSubscriptions(
          req.restaurantId,
          req.user.id,
          validation.data.endpoint,
        ),
      ]);

      if (totalResult.error) {
        if (isNotificationsSchemaMissing(totalResult.error)) {
          return sendSchemaNotReady(res);
        }
        throw totalResult.error;
      }
      if (existingResult.error) {
        if (isNotificationsSchemaMissing(existingResult.error)) {
          return sendSchemaNotReady(res);
        }
        throw existingResult.error;
      }

      const alreadyRegistered = (existingResult.count ?? 0) > 0;
      if (
        !alreadyRegistered &&
        (totalResult.count ?? 0) >= MAX_ACTIVE_STAFF_PUSH_SUBSCRIPTIONS
      ) {
        return res.status(429).json({
          success: false,
          error:
            "Has alcanzado el máximo de dispositivos Push activos para este restaurante.",
        });
      }

      const now = new Date().toISOString();
      const userAgent = req.get("user-agent")?.slice(0, 300) ?? null;

      const { data, error } =
        await notificationsRoutesDb.upsertStaffPushSubscription({
          restaurant_id: req.restaurantId,
          user_id: req.user.id,
          endpoint: validation.data.endpoint,
          p256dh: validation.data.p256dh,
          auth: validation.data.auth,
          user_agent: userAgent,
          is_active: true,
          failed_count: 0,
          last_error: null,
          updated_at: now,
        });

      if (error) {
        if (isNotificationsSchemaMissing(error)) return sendSchemaNotReady(res);
        throw error;
      }

      return res.status(201).json({
        success: true,
        data: { id: data.id, subscribed: true },
      });
    } catch (error) {
      console.error("Error registrando suscripción Push del personal:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo guardar la suscripción de notificaciones",
      });
    }
  },
);

// DELETE /api/v1/notifications/push/subscribe
notificationsRouter.delete(
  "/push/subscribe",
  staffPushRateLimiter,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (!requireNotificationsPermission(req, res)) return;

    const endpoint =
      typeof req.body?.endpoint === "string"
        ? req.body.endpoint.trim()
        : typeof req.query.endpoint === "string"
          ? req.query.endpoint.trim()
          : "";

    if (!endpoint) {
      return res.status(400).json({
        success: false,
        error: "Debes indicar el endpoint de la suscripción a desactivar",
      });
    }

    try {
      const { error } =
        await notificationsRoutesDb.deactivateStaffPushSubscription(
          req.restaurantId,
          req.user.id,
          endpoint,
          new Date().toISOString(),
        );

      if (error) {
        if (isNotificationsSchemaMissing(error)) return sendSchemaNotReady(res);
        throw error;
      }

      return res.json({ success: true, data: { subscribed: false } });
    } catch (error) {
      console.error("Error cancelando suscripción Push del personal:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo desactivar la suscripción Push",
      });
    }
  },
);
