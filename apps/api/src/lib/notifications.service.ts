import { supabaseAdmin } from "@food360/database";
import {
  formatCurrency,
  hasPermission,
  normalizeCurrencyCode,
  type AppRole,
} from "@food360/types";
import {
  isWebPushConfigured,
  sendWebPushNotification,
  type PushPayload,
} from "./web-push.js";

export type NotificationOutboxEventType =
  | "PUBLIC_ORDER_CREATED"
  | "PUBLIC_ORDER_CHANGE_REQUESTED"
  | "PUBLIC_ORDER_CANCELLED"
  | "PUBLIC_ORDER_CHANGE_RESOLVED"
  | "ORDER_STATUS_CHANGED";

export interface OutboxEventRow {
  id: string;
  restaurant_id: string;
  order_id: string | null;
  event_type: NotificationOutboxEventType;
  idempotency_key: string;
  actor_user_id: string | null;
  payload: Record<string, unknown>;
  status: "PENDING" | "PROCESSING" | "PROCESSED" | "FAILED" | "DEAD";
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  created_at: string;
}

interface StaffMemberRow {
  user_id: string;
  role: AppRole;
}

interface PushSubRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_id?: string;
  failed_count?: number;
}

interface DeliveryAttemptRow {
  subscription_id: string;
  status: "SENT" | "FAILED" | "EXPIRED";
}

export interface ProcessOutboxSummary {
  claimed: number;
  processed: number;
  failed: number;
  skippedSchemaMissing: boolean;
}

export function isNotificationsSchemaMissing(error: {
  code?: string;
  message?: string;
} | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const message = error.message ?? "";
  return (
    ["42P01", "42703", "42883", "PGRST200", "PGRST202", "PGRST204", "PGRST205"].includes(
      code,
    ) ||
    /(notification_events|staff_push_subscriptions|order_push_subscriptions|push_delivery_attempts|claim_notification_events|cancel_public_order).*(does not exist|not found|could not find)/i.test(
      message,
    )
  );
}

function formatOriginText(origin: unknown, tableNumber: unknown): string {
  const normalized = typeof origin === "string" ? origin.toUpperCase() : "";
  if (normalized === "DINE_IN") {
    return typeof tableNumber === "number" ? `Mesa ${tableNumber}` : "en local";
  }
  if (normalized === "TAKEAWAY") return "para llevar";
  if (normalized === "DELIVERY") return "a domicilio";
  return "";
}

function getPayloadString(
  payload: Record<string, unknown>,
  key: string,
): string | null {
  const value = payload[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function buildStaffNotificationCopy(event: OutboxEventRow): {
  title: string;
  message: string;
} | null {
  const payload = event.payload ?? {};
  const code = getPayloadString(payload, "public_order_code") ?? "sin código";
  const originText = formatOriginText(payload.origin, payload.table_number);
  const originSuffix = originText ? ` (${originText})` : "";

  switch (event.event_type) {
    case "PUBLIC_ORDER_CREATED": {
      const amount = Number(payload.total_amount);
      const currency = normalizeCurrencyCode(
        getPayloadString(payload, "currency_snapshot"),
      );
      const amountText = Number.isFinite(amount)
        ? ` · ${formatCurrency(amount, currency)}`
        : "";
      return {
        title: `Nuevo pedido ${code}`,
        message: `Se recibió un pedido público${originSuffix}${amountText}.`,
      };
    }

    case "PUBLIC_ORDER_CHANGE_REQUESTED": {
      return {
        title: `Solicitud de cambio · ${code}`,
        message: `Un cliente solicitó modificar los productos de su pedido${originSuffix}.`,
      };
    }

    case "PUBLIC_ORDER_CANCELLED": {
      return {
        title: `Pedido cancelado · ${code}`,
        message: `El cliente canceló el pedido${originSuffix} antes de entrar en preparación.`,
      };
    }

    case "PUBLIC_ORDER_CHANGE_RESOLVED": {
      const decision = getPayloadString(payload, "decision");
      const accepted = decision === "ACCEPTED";
      return {
        title: accepted
          ? `Cambio aceptado · ${code}`
          : `Cambio rechazado · ${code}`,
        message: accepted
          ? `Se aplicó la modificación solicitada en el pedido${originSuffix}.`
          : `Se rechazó la solicitud de cambio del pedido${originSuffix}.`,
      };
    }

    case "ORDER_STATUS_CHANGED": {
      const newStatus = getPayloadString(payload, "new_status");
      switch (newStatus) {
        case "CONFIRMED":
          return {
            title: `Pedido confirmado · ${code}`,
            message: `El pedido${originSuffix} fue confirmado.`,
          };
        case "IN_PROGRESS":
          return {
            title: `Pedido en preparación · ${code}`,
            message: `El pedido${originSuffix} pasó a preparación en cocina.`,
          };
        case "READY":
          return {
            title: `Pedido listo · ${code}`,
            message: `El pedido${originSuffix} está listo para entrega.`,
          };
        case "SERVED":
          return {
            title: `Pedido servido · ${code}`,
            message: `El pedido${originSuffix} fue entregado en la mesa.`,
          };
        case "COMPLETED":
          return {
            title: `Pedido completado · ${code}`,
            message: `El pedido${originSuffix} fue completado.`,
          };
        case "CANCELLED":
          return {
            title: `Pedido cancelado · ${code}`,
            message: `El pedido${originSuffix} fue cancelado.`,
          };
        default:
          return null;
      }
    }

    default:
      return null;
  }
}

export function buildCustomerPushCopy(event: OutboxEventRow): {
  title: string;
  body: string;
} | null {
  const payload = event.payload ?? {};
  const code = getPayloadString(payload, "public_order_code") ?? "tu pedido";

  if (event.event_type === "PUBLIC_ORDER_CREATED") {
    return {
      title: `Pedido ${code} recibido`,
      body: "Tu pedido fue registrado y está pendiente de confirmación.",
    };
  }

  if (event.event_type === "PUBLIC_ORDER_CHANGE_RESOLVED") {
    const decision = getPayloadString(payload, "decision");
    if (decision === "ACCEPTED") {
      return {
        title: `Cambio aprobado · ${code}`,
        body: "El restaurante aceptó los cambios solicitados en tu pedido.",
      };
    }
    return {
      title: `Cambio rechazado · ${code}`,
      body: "El restaurante no pudo aplicar la modificación solicitada.",
    };
  }

  if (event.event_type === "ORDER_STATUS_CHANGED") {
    const newStatus = getPayloadString(payload, "new_status");
    const origin = getPayloadString(payload, "origin");
    switch (newStatus) {
      case "CONFIRMED":
        return {
          title: `Pedido ${code} confirmado`,
          body: "El restaurante confirmó tu pedido.",
        };
      case "IN_PROGRESS":
        return {
          title: `Pedido ${code} en preparación`,
          body: "La cocina ya comenzó a preparar tu pedido.",
        };
      case "READY":
        return {
          title: `¡Pedido ${code} listo!`,
          body:
            origin === "TAKEAWAY"
              ? "Tu pedido está listo para retirar."
              : origin === "DELIVERY"
                ? "Tu pedido está listo para envío."
                : "Tu pedido está listo para servir.",
        };
      case "SERVED":
        return {
          title: `Pedido ${code} servido`,
          body: "Tu pedido ha sido entregado en la mesa.",
        };
      case "COMPLETED":
        return {
          title: `Pedido ${code} completado`,
          body: "Tu pedido fue completado. ¡Gracias por elegirnos!",
        };
      case "CANCELLED":
        return {
          title: `Pedido ${code} cancelado`,
          body: "Tu pedido fue cancelado.",
        };
      default:
        return null;
    }
  }

  return null;
}

function nextRetryTimestamp(attempts: number): string {
  const delaySeconds = Math.min(30 * Math.pow(2, Math.max(0, attempts - 1)), 1800);
  return new Date(Date.now() + delaySeconds * 1000).toISOString();
}

export const notificationsDb = {
  claimEvents: async (limit: number, orderId?: string) =>
    supabaseAdmin.rpc("claim_notification_events", {
      p_limit: limit,
      p_order_id: orderId ?? null,
    }),

  getActiveMembers: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .select("user_id, role")
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true),

  upsertInternalNotifications: async (
    rows: Array<{
      restaurant_id: string;
      user_id: string;
      order_id: string | null;
      public_order_code: string | null;
      event_key: string;
      title: string;
      message: string;
      type: string;
      is_read: boolean;
      metadata: Record<string, unknown>;
    }>,
  ) =>
    supabaseAdmin
      .from("notifications")
      .upsert(rows, { onConflict: "user_id,event_key", ignoreDuplicates: true }),

  getStaffPushSubscriptions: async (restaurantId: string, userIds: string[]) =>
    supabaseAdmin
      .from("staff_push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth, failed_count")
      .eq("restaurant_id", restaurantId)
      .in("user_id", userIds)
      .eq("is_active", true),

  getOrderPushSubscriptions: async (restaurantId: string, orderId: string) =>
    supabaseAdmin
      .from("order_push_subscriptions")
      .select("id, endpoint, p256dh, auth, failed_count")
      .eq("restaurant_id", restaurantId)
      .eq("order_id", orderId)
      .eq("is_active", true),

  getRestaurantSlug: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurants")
      .select("slug, status")
      .eq("id", restaurantId)
      .maybeSingle(),

  hasPublicCancellationEvent: async (orderId: string) => {
    const { data, error } = await supabaseAdmin
      .from("notification_events")
      .select("id")
      .eq("idempotency_key", `public_order_cancelled:${orderId}`)
      .maybeSingle();
    if (error) return false;
    return Boolean(data?.id);
  },

  getDeliveryAttempts: async (eventId: string, kind: "STAFF" | "ORDER") =>
    supabaseAdmin
      .from("push_delivery_attempts")
      .select("subscription_id, status")
      .eq("event_id", eventId)
      .eq("subscription_kind", kind),

  recordDeliveryAttempt: async (row: {
    event_id: string;
    subscription_kind: "STAFF" | "ORDER";
    subscription_id: string;
    status: "SENT" | "FAILED" | "EXPIRED";
    http_status: number | null;
    error_message: string | null;
  }) =>
    supabaseAdmin.from("push_delivery_attempts").upsert(
      {
        ...row,
        attempted_at: new Date().toISOString(),
      },
      { onConflict: "event_id,subscription_kind,subscription_id" },
    ),

  updateSubscriptionAfterPush: async (
    table: "staff_push_subscriptions" | "order_push_subscriptions",
    subscriptionId: string,
    patch: Record<string, unknown>,
    restaurantId?: string,
  ) => {
    let query = supabaseAdmin
      .from(table)
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", subscriptionId);
    if (restaurantId) {
      query = query.eq("restaurant_id", restaurantId);
    }
    return query;
  },

  updateOutboxEvent: async (
    eventId: string,
    patch: Record<string, unknown>,
  ) =>
    supabaseAdmin
      .from("notification_events")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", eventId)
      .eq("status", "PROCESSING")
      .select("id")
      .maybeSingle(),
};

const inFlightEventIds = new Set<string>();

async function deliverPushBatch(params: {
  eventId: string;
  restaurantId: string;
  kind: "STAFF" | "ORDER";
  table: "staff_push_subscriptions" | "order_push_subscriptions";
  subscriptions: PushSubRow[];
  payload: PushPayload;
}): Promise<{ retryableFailures: number; lastError: string | null }> {
  if (!isWebPushConfigured() || params.subscriptions.length === 0) {
    return { retryableFailures: 0, lastError: null };
  }

  const { data: priorAttempts, error: priorError } =
    await notificationsDb.getDeliveryAttempts(params.eventId, params.kind);
  if (priorError) {
    console.error("Error consultando intentos previos de Push:", priorError);
  }
  const completedIds = new Set(
    ((priorAttempts ?? []) as DeliveryAttemptRow[])
      .filter((attempt) => attempt.status === "SENT" || attempt.status === "EXPIRED")
      .map((attempt) => attempt.subscription_id),
  );

  let retryableFailures = 0;
  let lastError: string | null = null;

  for (const sub of params.subscriptions) {
    if (completedIds.has(sub.id)) continue;

    const outcome = await sendWebPushNotification(
      { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
      params.payload,
    );

    const { error: recordError } = await notificationsDb.recordDeliveryAttempt({
      event_id: params.eventId,
      subscription_kind: params.kind,
      subscription_id: sub.id,
      status: outcome.status,
      http_status: outcome.httpStatus,
      error_message: outcome.ok ? null : outcome.error,
    });
    if (recordError) {
      console.error("Error registrando intento de entrega Push:", recordError);
    }

    if (outcome.ok) {
      const { error: subUpdateError } =
        await notificationsDb.updateSubscriptionAfterPush(
          params.table,
          sub.id,
          {
            failed_count: 0,
            last_error: null,
            last_success_at: new Date().toISOString(),
          },
          params.restaurantId,
        );
      if (subUpdateError) {
        console.error("Error actualizando suscripción Push:", subUpdateError);
      }
    } else if (outcome.status === "EXPIRED") {
      const { error: subUpdateError } =
        await notificationsDb.updateSubscriptionAfterPush(
          params.table,
          sub.id,
          {
            is_active: false,
            last_error: outcome.error,
          },
          params.restaurantId,
        );
      if (subUpdateError) {
        console.error("Error desactivando suscripción Push expirada:", subUpdateError);
      }
    } else {
      const nextFailedCount = (sub.failed_count ?? 0) + 1;
      const { error: subUpdateError } =
        await notificationsDb.updateSubscriptionAfterPush(
          params.table,
          sub.id,
          {
            failed_count: nextFailedCount,
            last_error: outcome.error,
            ...(nextFailedCount >= 10 ? { is_active: false } : {}),
          },
          params.restaurantId,
        );
      if (subUpdateError) {
        console.error("Error actualizando contador de fallos Push:", subUpdateError);
      }
      if (outcome.retryable) {
        retryableFailures += 1;
        lastError = outcome.error;
      }
    }
  }

  return { retryableFailures, lastError };
}

export async function processSingleNotificationEvent(
  event: OutboxEventRow,
): Promise<"processed" | "failed"> {
  if (event.status !== "PROCESSING") {
    return "failed";
  }

  if (inFlightEventIds.has(event.id)) {
    return "failed";
  }

  inFlightEventIds.add(event.id);
  const payload = event.payload ?? {};
  const publicOrderCode = getPayloadString(payload, "public_order_code");
  let retryableFailures = 0;
  let lastError: string | null = null;

  try {
    // 1. Notificaciones internas + Push del restaurante (staff)
    let staffCopy = buildStaffNotificationCopy(event);
    if (
      staffCopy &&
      event.event_type === "ORDER_STATUS_CHANGED" &&
      getPayloadString(payload, "new_status") === "CANCELLED" &&
      event.order_id
    ) {
      // Evitar duplicar la notificación del restaurante cuando el cliente canceló públicamente
      // (ya existe el evento específico PUBLIC_ORDER_CANCELLED para el mismo pedido).
      const alreadyNotifiedAsPublicCancel =
        await notificationsDb.hasPublicCancellationEvent(event.order_id);
      if (alreadyNotifiedAsPublicCancel) {
        staffCopy = null;
      }
    }
    if (staffCopy) {
      const { data: members, error: membersError } =
        await notificationsDb.getActiveMembers(event.restaurant_id);
      if (membersError) throw membersError;

      const recipientIds = ((members ?? []) as StaffMemberRow[])
        .filter(
          (member) =>
            hasPermission(member.role, "orders.view") &&
            member.user_id !== event.actor_user_id,
        )
        .map((member) => member.user_id);

      if (recipientIds.length > 0) {
        const rows = recipientIds.map((userId) => ({
          restaurant_id: event.restaurant_id,
          user_id: userId,
          order_id: event.order_id,
          public_order_code: publicOrderCode,
          event_key: event.idempotency_key,
          title: staffCopy.title,
          message: staffCopy.message,
          type: event.event_type,
          is_read: false,
          metadata: payload,
        }));

        const { error: insertError } =
          await notificationsDb.upsertInternalNotifications(rows);
        if (insertError) throw insertError;

        if (isWebPushConfigured()) {
          const { data: staffSubs, error: subsError } =
            await notificationsDb.getStaffPushSubscriptions(
              event.restaurant_id,
              recipientIds,
            );
          if (subsError) throw subsError;

          const staffUrl = event.order_id
            ? `/orders?orderId=${encodeURIComponent(event.order_id)}`
            : "/notifications";

          const batchResult = await deliverPushBatch({
            eventId: event.id,
            restaurantId: event.restaurant_id,
            kind: "STAFF",
            table: "staff_push_subscriptions",
            subscriptions: (staffSubs ?? []) as PushSubRow[],
            payload: {
              title: staffCopy.title,
              body: staffCopy.message,
              url: staffUrl,
              tag: `staff:${event.idempotency_key}`,
              eventType: event.event_type,
              orderId: event.order_id,
              orderCode: publicOrderCode,
            },
          });

          retryableFailures += batchResult.retryableFailures;
          lastError = batchResult.lastError ?? lastError;
        }
      }
    }

    // 2. Push del cliente (suscripciones asociadas al pedido con token verificado)
    const customerCopy = buildCustomerPushCopy(event);
    if (customerCopy && event.order_id && isWebPushConfigured()) {
      const { data: orderSubs, error: orderSubsError } =
        await notificationsDb.getOrderPushSubscriptions(
          event.restaurant_id,
          event.order_id,
        );
      if (orderSubsError) throw orderSubsError;

      const subs = (orderSubs ?? []) as PushSubRow[];
      if (subs.length > 0) {
        const { data: restaurant } = await notificationsDb.getRestaurantSlug(
          event.restaurant_id,
        );
        const restaurantRow = restaurant as {
          slug?: string | null;
          status?: string | null;
        } | null;
        if (restaurantRow?.status === "suspended") {
          // Defensa en profundidad adicional al filtro de claim_notification_events (M2).
          // No emitir Web Push para restaurantes suspendidos.
        } else {
          const slug =
            restaurantRow && typeof restaurantRow.slug === "string"
              ? restaurantRow.slug
              : null;
          const clientUrl =
            slug && publicOrderCode
              ? `/${encodeURIComponent(slug)}/order/${encodeURIComponent(publicOrderCode)}`
              : publicOrderCode
                ? `/order/${encodeURIComponent(publicOrderCode)}`
                : "/order";

          const batchResult = await deliverPushBatch({
            eventId: event.id,
            restaurantId: event.restaurant_id,
            kind: "ORDER",
            table: "order_push_subscriptions",
            subscriptions: subs,
            payload: {
              title: customerCopy.title,
              body: customerCopy.body,
              url: clientUrl,
              tag: `order:${event.idempotency_key}`,
              eventType: event.event_type,
              orderId: event.order_id,
              orderCode: publicOrderCode,
            },
          });

          retryableFailures += batchResult.retryableFailures;
          lastError = batchResult.lastError ?? lastError;
        }
      }
    }

    const nextAttempts = event.attempts + 1;
    if (retryableFailures > 0) {
      const exhausted = nextAttempts >= event.max_attempts;
      await notificationsDb.updateOutboxEvent(event.id, {
        status: exhausted ? "DEAD" : "FAILED",
        attempts: nextAttempts,
        last_error: lastError ?? "Fallo transitorio entregando Web Push",
        next_attempt_at: nextRetryTimestamp(nextAttempts),
      });
      return "failed";
    }

    await notificationsDb.updateOutboxEvent(event.id, {
      status: "PROCESSED",
      attempts: nextAttempts,
      processed_at: new Date().toISOString(),
      last_error: null,
    });
    return "processed";
  } catch (error: unknown) {
    const nextAttempts = event.attempts + 1;
    const exhausted = nextAttempts >= event.max_attempts;
    const message =
      error instanceof Error
        ? error.message.slice(0, 300)
        : "Error procesando evento de notificación";

    await notificationsDb
      .updateOutboxEvent(event.id, {
        status: exhausted ? "DEAD" : "FAILED",
        attempts: nextAttempts,
        last_error: message,
        next_attempt_at: nextRetryTimestamp(nextAttempts),
      })
      .catch(() => {
        // Evitar ocultar el error original si el outbox no responde.
      });

    return "failed";
  } finally {
    inFlightEventIds.delete(event.id);
  }
}

export async function processPendingNotificationEvents(options?: {
  limit?: number;
  orderId?: string;
}): Promise<ProcessOutboxSummary> {
  const limit = Math.max(1, Math.min(options?.limit ?? 20, 100));
  const { data, error } = await notificationsDb.claimEvents(
    limit,
    options?.orderId,
  );

  if (error) {
    if (isNotificationsSchemaMissing(error)) {
      return {
        claimed: 0,
        processed: 0,
        failed: 0,
        skippedSchemaMissing: true,
      };
    }
    throw error;
  }

  const events = (data ?? []) as OutboxEventRow[];
  let processed = 0;
  let failed = 0;

  for (const event of events) {
    const outcome = await processSingleNotificationEvent(event);
    if (outcome === "processed") processed += 1;
    else failed += 1;
  }

  return {
    claimed: events.length,
    processed,
    failed,
    skippedSchemaMissing: false,
  };
}
