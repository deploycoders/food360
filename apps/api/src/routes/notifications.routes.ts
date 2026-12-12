import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "@food360/database";
import type { AdminNotification } from "@food360/types";
import { isNotificationsSchemaMissing } from "../lib/notifications.service.js";
import {
  getVapidPublicKey,
  isWebPushConfigured,
  validatePushSubscriptionInput,
} from "../lib/web-push.js";

export const notificationsRouter: Router = Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_TYPES = new Set([
  "PUBLIC_ORDER_CREATED",
  "PUBLIC_ORDER_CHANGE_REQUESTED",
  "PUBLIC_ORDER_CANCELLED",
  "PUBLIC_ORDER_CHANGE_RESOLVED",
  "ORDER_STATUS_CHANGED",
  "INFO",
  "SYSTEM",
]);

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

function sendSchemaNotReady(res: Response) {
  return res.status(503).json({
    success: false,
    error:
      "El módulo de notificaciones requiere aplicar la migración SQL pendiente en Supabase.",
  });
}

// GET /api/v1/notifications
notificationsRouter.get("/", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");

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
    let query = supabaseAdmin
      .from("notifications")
      .select(
        "id, restaurant_id, user_id, order_id, public_order_code, title, message, type, is_read, read_at, metadata, created_at",
        { count: "exact" },
      )
      .eq("restaurant_id", req.restaurantId)
      .eq("user_id", req.user.id)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (statusFilter === "unread") {
      query = query.eq("is_read", false);
    } else if (statusFilter === "read") {
      query = query.eq("is_read", true);
    }

    if (typeFilter) {
      query = query.eq("type", typeFilter);
    }

    const [listResult, unreadResult] = await Promise.all([
      query,
      supabaseAdmin
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("restaurant_id", req.restaurantId)
        .eq("user_id", req.user.id)
        .eq("is_read", false),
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

  try {
    const { count, error } = await supabaseAdmin
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", req.restaurantId)
      .eq("user_id", req.user.id)
      .eq("is_read", false);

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
  try {
    const now = new Date().toISOString();
    const { error } = await supabaseAdmin
      .from("notifications")
      .update({ is_read: true, read_at: now })
      .eq("restaurant_id", req.restaurantId)
      .eq("user_id", req.user.id)
      .eq("is_read", false);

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
  const { id } = req.params;
  if (!UUID_PATTERN.test(id)) {
    return res
      .status(400)
      .json({ success: false, error: "Identificador de notificación inválido" });
  }

  try {
    const now = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from("notifications")
      .update({ is_read: true, read_at: now })
      .eq("id", id)
      .eq("restaurant_id", req.restaurantId)
      .eq("user_id", req.user.id)
      .select(
        "id, restaurant_id, user_id, order_id, public_order_code, title, message, type, is_read, read_at, metadata, created_at",
      )
      .maybeSingle();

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

// GET /api/v1/notifications/push/status
notificationsRouter.get("/push/status", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  const endpoint =
    typeof req.query.endpoint === "string" ? req.query.endpoint.trim() : null;

  try {
    let query = supabaseAdmin
      .from("staff_push_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", req.restaurantId)
      .eq("user_id", req.user.id)
      .eq("is_active", true);

    if (endpoint) {
      query = query.eq("endpoint", endpoint);
    }

    const { count, error } = await query;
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
  async (req: Request, res: Response) => {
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

    try {
      const now = new Date().toISOString();
      const userAgent = req.get("user-agent")?.slice(0, 300) ?? null;

      const { data, error } = await supabaseAdmin
        .from("staff_push_subscriptions")
        .upsert(
          {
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
          },
          { onConflict: "restaurant_id,user_id,endpoint" },
        )
        .select("id")
        .single();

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
  async (req: Request, res: Response) => {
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
      const { error } = await supabaseAdmin
        .from("staff_push_subscriptions")
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq("restaurant_id", req.restaurantId)
        .eq("user_id", req.user.id)
        .eq("endpoint", endpoint);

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
