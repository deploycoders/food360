import { supabaseAdmin } from "@food360/database";
import {
  isInitialSubscriptionStatus,
  isPlanBillingPeriod,
  isSubscriptionStatus,
  type InitialSubscriptionStatus,
  type PlanBillingPeriod,
  type PlanFeatures,
  type PlanLimits,
  type RestaurantSubscriptionDetail,
  type RestaurantSubscriptionItem,
  type RestaurantSubscriptionSummary,
  type SubscriptionStatus,
  type SuperadminSubscriptionsOverview,
  type SuperadminSubscriptionsPage,
} from "@food360/types";

import { SuperadminServiceError } from "./superadmin.service.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Exige desplazamiento horario explícito (Z o ±HH:MM) para evitar fechas ambiguas.
const ISO_UTC_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/;

const EXPIRING_SOON_DAYS = 7;

export interface RawRestaurantSubscriptionRow {
  id: string;
  restaurant_id: string;
  plan_id: string;
  status: string;
  is_current: boolean;
  starts_at: string;
  ends_at: string;
  plan_code_snapshot: string;
  plan_name_snapshot: string;
  price_amount_snapshot: number | string;
  currency_snapshot: string;
  billing_period_snapshot: string;
  limits_snapshot: Record<string, unknown> | null;
  features_snapshot: Record<string, unknown> | null;
  notes: string | null;
  assigned_by: string;
  superseded_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface RawSubscriptionRestaurantLite {
  id: string;
  name: string;
  slug: string;
}

const SUBSCRIPTION_SELECT =
  "id, restaurant_id, plan_id, status, is_current, starts_at, ends_at, plan_code_snapshot, plan_name_snapshot, price_amount_snapshot, currency_snapshot, billing_period_snapshot, limits_snapshot, features_snapshot, notes, assigned_by, superseded_at, cancelled_at, cancellation_reason, created_at, updated_at";

export function parseUtcIsoTimestamp(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!ISO_UTC_TIMESTAMP_PATTERN.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

/**
 * Calcula `effectiveStatus` y `isExpiredByDate` sin mutar el estado almacenado.
 * Reglas aprobadas:
 *   - trial vencida => effectiveStatus = expired
 *   - active vencida => effectiveStatus = expired
 *   - past_due permanece past_due
 *   - expired permanece expired
 *   - cancelled permanece cancelled
 */
export function computeSubscriptionEffectiveState(
  status: SubscriptionStatus,
  endsAt: string,
  nowMs = Date.now(),
): { effectiveStatus: SubscriptionStatus; isExpiredByDate: boolean } {
  const endsAtMs = Date.parse(endsAt);
  const isExpiredByDate = Number.isFinite(endsAtMs) && endsAtMs <= nowMs;

  if (status === "past_due") {
    return { effectiveStatus: "past_due", isExpiredByDate };
  }
  if (status === "expired") {
    return { effectiveStatus: "expired", isExpiredByDate };
  }
  if (status === "cancelled") {
    return { effectiveStatus: "cancelled", isExpiredByDate };
  }
  if ((status === "trial" || status === "active") && isExpiredByDate) {
    return { effectiveStatus: "expired", isExpiredByDate: true };
  }

  return { effectiveStatus: status, isExpiredByDate };
}

function normalizeStoredStatus(value: string): SubscriptionStatus {
  return isSubscriptionStatus(value) ? value : "expired";
}

function normalizeSnapshotBillingPeriod(value: string): PlanBillingPeriod {
  return isPlanBillingPeriod(value) ? value : "monthly";
}

export function mapSubscriptionSummary(
  row: RawRestaurantSubscriptionRow,
  nowMs = Date.now(),
): RestaurantSubscriptionSummary {
  const status = normalizeStoredStatus(row.status);
  const { effectiveStatus, isExpiredByDate } = computeSubscriptionEffectiveState(
    status,
    row.ends_at,
    nowMs,
  );
  const numericPrice =
    typeof row.price_amount_snapshot === "number"
      ? row.price_amount_snapshot
      : Number(row.price_amount_snapshot);

  return {
    id: row.id,
    planId: row.plan_id,
    status,
    effectiveStatus,
    isExpiredByDate,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    planSnapshot: {
      code: row.plan_code_snapshot,
      name: row.plan_name_snapshot,
      priceAmount: Number.isFinite(numericPrice) ? numericPrice : 0,
      currency: row.currency_snapshot,
      billingPeriod: normalizeSnapshotBillingPeriod(
        row.billing_period_snapshot,
      ),
      limits: (row.limits_snapshot ?? {}) as PlanLimits,
      features: (row.features_snapshot ?? {}) as PlanFeatures,
    },
  };
}

export function mapSubscriptionItem(
  row: RawRestaurantSubscriptionRow,
  restaurant?: RawSubscriptionRestaurantLite | null,
  nowMs = Date.now(),
): RestaurantSubscriptionItem {
  return {
    ...mapSubscriptionSummary(row, nowMs),
    restaurantId: row.restaurant_id,
    ...(restaurant !== undefined
      ? {
          restaurantName: restaurant?.name ?? null,
          restaurantSlug: restaurant?.slug ?? null,
        }
      : {}),
    isCurrent: Boolean(row.is_current),
    notes: row.notes ?? null,
    assignedBy: row.assigned_by,
    supersededAt: row.superseded_at ?? null,
    cancelledAt: row.cancelled_at ?? null,
    cancellationReason: row.cancellation_reason ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function unwrapSingleRpcRow<T>(data: unknown): T | null {
  if (!data) return null;
  if (Array.isArray(data)) {
    return (data[0] as T | undefined) ?? null;
  }
  return data as T;
}

function mapSubscriptionRpcError(error: unknown): never {
  const pgError = error as { code?: string; message?: string };
  const code = pgError?.code ?? "";
  const message = pgError?.message ?? "";

  if (message.includes("RESTAURANT_NOT_FOUND")) {
    throw new SuperadminServiceError(
      404,
      "RESTAURANT_NOT_FOUND",
      "No se encontró el restaurante solicitado.",
    );
  }
  if (message.includes("PLAN_NOT_FOUND")) {
    throw new SuperadminServiceError(
      404,
      "PLAN_NOT_FOUND",
      "No se encontró el plan solicitado.",
    );
  }
  if (message.includes("SUBSCRIPTION_NOT_FOUND")) {
    throw new SuperadminServiceError(
      404,
      "SUBSCRIPTION_NOT_FOUND",
      "El restaurante no tiene una suscripción actual registrada.",
    );
  }
  if (message.includes("PLAN_INACTIVE")) {
    throw new SuperadminServiceError(
      409,
      "PLAN_INACTIVE",
      "No se puede asignar un plan inactivo a una suscripción.",
    );
  }
  if (message.includes("SUBSCRIPTION_CANCELLED_NOT_RENEWABLE")) {
    throw new SuperadminServiceError(
      409,
      "SUBSCRIPTION_CANCELLED_NOT_RENEWABLE",
      "Una suscripción cancelada no se puede renovar. Asigna un nuevo plan si deseas reactivar el servicio comercial.",
    );
  }
  if (message.includes("SUBSCRIPTION_CANCELLED_IMMUTABLE")) {
    throw new SuperadminServiceError(
      409,
      "SUBSCRIPTION_CANCELLED_IMMUTABLE",
      "Una suscripción cancelada no puede reactivarse ni cambiar de fechas. Asigna un nuevo plan.",
    );
  }
  if (message.includes("INVALID_RENEWAL_DATE")) {
    throw new SuperadminServiceError(
      400,
      "INVALID_RENEWAL_DATE",
      "La nueva fecha de vencimiento debe ser posterior a la fecha de inicio y al vencimiento actual.",
    );
  }
  if (message.includes("INVALID_SUBSCRIPTION_DATES")) {
    throw new SuperadminServiceError(
      400,
      "INVALID_SUBSCRIPTION_DATES",
      "La fecha de vencimiento debe ser posterior a la fecha de inicio.",
    );
  }
  if (message.includes("INVALID_INITIAL_SUBSCRIPTION_STATUS")) {
    throw new SuperadminServiceError(
      400,
      "INVALID_INITIAL_SUBSCRIPTION_STATUS",
      "El estado inicial de una suscripción debe ser trial o active.",
    );
  }
  if (code === "23505") {
    throw new SuperadminServiceError(
      409,
      "CONCURRENT_SUBSCRIPTION_UPDATE",
      "Se detectó una actualización concurrente sobre la suscripción del restaurante. Intenta nuevamente.",
    );
  }
  if (code === "42501" || message.includes("SUPERADMIN_REQUIRED")) {
    throw new SuperadminServiceError(
      403,
      "SUPERADMIN_REQUIRED",
      "No tienes permisos de plataforma para administrar suscripciones.",
    );
  }
  if (code === "22023") {
    throw new SuperadminServiceError(
      400,
      "INVALID_SUBSCRIPTION_INPUT",
      "Los datos de la suscripción no son válidos.",
    );
  }

  throw error;
}

export const superadminSubscriptionsDb = {
  getRestaurantById: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurants")
      .select("id, name, slug")
      .eq("id", restaurantId)
      .maybeSingle(),

  getRestaurantsByIds: async (restaurantIds: string[]) =>
    supabaseAdmin
      .from("restaurants")
      .select("id, name, slug")
      .in("id", restaurantIds),

  listSubscriptionsByRestaurant: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurant_subscriptions")
      .select(SUBSCRIPTION_SELECT)
      .eq("restaurant_id", restaurantId)
      .order("is_current", { ascending: false })
      .order("created_at", { ascending: false }),

  listCurrentSubscriptionsByRestaurantIds: async (restaurantIds: string[]) =>
    supabaseAdmin
      .from("restaurant_subscriptions")
      .select(SUBSCRIPTION_SELECT)
      .in("restaurant_id", restaurantIds)
      .eq("is_current", true),

  listAllCurrentSubscriptionsOverview: async () =>
    supabaseAdmin
      .from("restaurant_subscriptions")
      .select("restaurant_id, status, ends_at")
      .eq("is_current", true),

  listCurrentSubscriptionsFiltered: async (params: {
    planId?: string;
    status?: SubscriptionStatus;
    expiringInDays?: number;
    nowIso: string;
    horizonIso?: string;
    from: number;
    to: number;
  }) => {
    let query = supabaseAdmin
      .from("restaurant_subscriptions")
      .select(SUBSCRIPTION_SELECT, { count: "exact" })
      .eq("is_current", true);

    if (params.planId) {
      query = query.eq("plan_id", params.planId);
    }

    if (params.status === "active") {
      query = query.eq("status", "active").gt("ends_at", params.nowIso);
    } else if (params.status === "trial") {
      query = query.eq("status", "trial").gt("ends_at", params.nowIso);
    } else if (params.status === "expired") {
      query = query.or(
        `status.eq.expired,and(status.in.(active,trial),ends_at.lte.${params.nowIso})`,
      );
    } else if (params.status === "past_due") {
      query = query.eq("status", "past_due");
    } else if (params.status === "cancelled") {
      query = query.eq("status", "cancelled");
    }

    if (params.expiringInDays && params.horizonIso) {
      query = query
        .in("status", ["active", "trial"])
        .gt("ends_at", params.nowIso)
        .lte("ends_at", params.horizonIso);
    }

    return query
      .order("ends_at", { ascending: true })
      .range(params.from, params.to);
  },

  assignSubscriptionRpc: async (params: {
    p_actor_user_id: string;
    p_restaurant_id: string;
    p_plan_id: string;
    p_starts_at: string;
    p_ends_at: string;
    p_status: InitialSubscriptionStatus;
    p_notes: string | null;
    p_reason: string | null;
    p_ip_address: string | null;
  }) => supabaseAdmin.rpc("assign_restaurant_subscription", params),

  renewSubscriptionRpc: async (params: {
    p_actor_user_id: string;
    p_restaurant_id: string;
    p_new_ends_at: string;
    p_reactivate_to_active: boolean;
    p_has_notes: boolean;
    p_notes: string | null;
    p_reason: string | null;
    p_ip_address: string | null;
  }) => supabaseAdmin.rpc("renew_restaurant_subscription", params),

  updateSubscriptionRpc: async (params: {
    p_actor_user_id: string;
    p_restaurant_id: string;
    p_status: SubscriptionStatus | null;
    p_starts_at: string | null;
    p_ends_at: string | null;
    p_has_notes: boolean;
    p_notes: string | null;
    p_cancellation_reason: string | null;
    p_reason: string | null;
    p_ip_address: string | null;
  }) => supabaseAdmin.rpc("update_restaurant_subscription", params),
};

export async function getCurrentSubscriptionsMapForRestaurants(
  restaurantIds: string[],
  nowMs = Date.now(),
): Promise<Map<string, RestaurantSubscriptionSummary>> {
  const map = new Map<string, RestaurantSubscriptionSummary>();
  if (restaurantIds.length === 0) return map;

  const { data, error } =
    await superadminSubscriptionsDb.listCurrentSubscriptionsByRestaurantIds(
      restaurantIds,
    );
  if (error) throw error;

  for (const row of (data ?? []) as RawRestaurantSubscriptionRow[]) {
    map.set(row.restaurant_id, mapSubscriptionSummary(row, nowMs));
  }
  return map;
}

export async function getSubscriptionsOverviewCounts(
  totalRestaurants: number,
  nowMs = Date.now(),
): Promise<SuperadminSubscriptionsOverview> {
  const { data, error } =
    await superadminSubscriptionsDb.listAllCurrentSubscriptionsOverview();
  if (error) throw error;

  const rows = (data ?? []) as Array<{
    restaurant_id: string;
    status: string;
    ends_at: string;
  }>;

  const soonHorizonMs = nowMs + EXPIRING_SOON_DAYS * 24 * 60 * 60 * 1000;

  let active = 0;
  let trial = 0;
  let pastDue = 0;
  let expired = 0;
  let cancelled = 0;
  let expiringSoon = 0;

  for (const row of rows) {
    const stored = normalizeStoredStatus(row.status);
    const { effectiveStatus } = computeSubscriptionEffectiveState(
      stored,
      row.ends_at,
      nowMs,
    );

    if (effectiveStatus === "active") active += 1;
    else if (effectiveStatus === "trial") trial += 1;
    else if (effectiveStatus === "past_due") pastDue += 1;
    else if (effectiveStatus === "expired") expired += 1;
    else if (effectiveStatus === "cancelled") cancelled += 1;

    if (effectiveStatus === "active" || effectiveStatus === "trial") {
      const endsMs = Date.parse(row.ends_at);
      if (Number.isFinite(endsMs) && endsMs > nowMs && endsMs <= soonHorizonMs) {
        expiringSoon += 1;
      }
    }
  }

  return {
    active,
    trial,
    pastDue,
    expired,
    cancelled,
    withoutSubscription: Math.max(0, totalRestaurants - rows.length),
    expiringSoon,
  };
}

export async function getRestaurantSubscriptionDetail(
  restaurantId: string,
): Promise<RestaurantSubscriptionDetail> {
  const { data: restaurant, error: restError } =
    await superadminSubscriptionsDb.getRestaurantById(restaurantId);
  if (restError) throw restError;
  if (!restaurant) {
    throw new SuperadminServiceError(
      404,
      "RESTAURANT_NOT_FOUND",
      "No se encontró el restaurante solicitado.",
    );
  }

  const { data, error } =
    await superadminSubscriptionsDb.listSubscriptionsByRestaurant(restaurantId);
  if (error) throw error;

  const nowMs = Date.now();
  const restLite = restaurant as RawSubscriptionRestaurantLite;
  const rows = (data ?? []) as RawRestaurantSubscriptionRow[];
  const mapped = rows.map((row) => mapSubscriptionItem(row, restLite, nowMs));

  const current = mapped.find((item) => item.isCurrent) ?? null;

  return {
    restaurantId,
    current,
    history: mapped,
  };
}

export async function listSuperadminSubscriptions(params: {
  planId?: string;
  status?: SubscriptionStatus;
  expiringInDays?: number;
  page?: number;
  limit?: number;
}): Promise<SuperadminSubscriptionsPage> {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.max(1, Math.min(Math.floor(params.limit ?? 20), 100));
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const horizonIso = params.expiringInDays
    ? new Date(
        nowMs + params.expiringInDays * 24 * 60 * 60 * 1000,
      ).toISOString()
    : undefined;

  const { data, count, error } =
    await superadminSubscriptionsDb.listCurrentSubscriptionsFiltered({
      planId: params.planId,
      status: params.status,
      expiringInDays: params.expiringInDays,
      nowIso,
      horizonIso,
      from,
      to,
    });

  if (error) throw error;

  const rows = (data ?? []) as RawRestaurantSubscriptionRow[];
  const restaurantIds = Array.from(
    new Set(rows.map((row) => row.restaurant_id)),
  );

  const restaurantMap = new Map<string, RawSubscriptionRestaurantLite>();
  if (restaurantIds.length > 0) {
    const { data: restRows, error: restError } =
      await superadminSubscriptionsDb.getRestaurantsByIds(restaurantIds);
    if (restError) throw restError;
    for (const item of (restRows ?? []) as RawSubscriptionRestaurantLite[]) {
      restaurantMap.set(item.id, item);
    }
  }

  const items = rows.map((row) =>
    mapSubscriptionItem(row, restaurantMap.get(row.restaurant_id) ?? null, nowMs),
  );
  const total = typeof count === "number" ? count : items.length;

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function assignRestaurantSubscription(params: {
  actorUserId: string;
  restaurantId: string;
  planId: unknown;
  startsAt: unknown;
  endsAt: unknown;
  status: unknown;
  notes?: unknown;
  reason?: unknown;
  ipAddress?: string | null;
}): Promise<RestaurantSubscriptionItem> {
  if (typeof params.planId !== "string" || !UUID_PATTERN.test(params.planId.trim())) {
    throw new SuperadminServiceError(
      400,
      "INVALID_PLAN_ID",
      "Debes seleccionar un identificador de plan válido.",
    );
  }

  const startsAt = parseUtcIsoTimestamp(params.startsAt);
  const endsAt = parseUtcIsoTimestamp(params.endsAt);
  if (!startsAt || !endsAt) {
    throw new SuperadminServiceError(
      400,
      "INVALID_SUBSCRIPTION_DATES",
      "Las fechas de inicio y vencimiento deben estar en formato ISO 8601 UTC válido.",
    );
  }

  if (Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw new SuperadminServiceError(
      400,
      "INVALID_SUBSCRIPTION_DATES",
      "La fecha de vencimiento debe ser posterior a la fecha de inicio.",
    );
  }

  if (!isInitialSubscriptionStatus(params.status)) {
    throw new SuperadminServiceError(
      400,
      "INVALID_INITIAL_SUBSCRIPTION_STATUS",
      "El estado inicial debe ser trial o active.",
    );
  }

  let notes: string | null = null;
  if (params.notes !== undefined && params.notes !== null) {
    if (typeof params.notes !== "string") {
      throw new SuperadminServiceError(
        400,
        "INVALID_SUBSCRIPTION_NOTES",
        "Las notas deben ser texto.",
      );
    }
    const trimmed = params.notes.trim();
    if (trimmed.length > 1000) {
      throw new SuperadminServiceError(
        400,
        "INVALID_SUBSCRIPTION_NOTES",
        "Las notas no pueden superar los 1000 caracteres.",
      );
    }
    notes = trimmed || null;
  }

  let reason: string | null = null;
  if (params.reason !== undefined && params.reason !== null) {
    if (typeof params.reason !== "string") {
      throw new SuperadminServiceError(
        400,
        "INVALID_REASON",
        "El motivo debe ser texto.",
      );
    }
    const trimmed = params.reason.trim();
    if (trimmed.length > 500) {
      throw new SuperadminServiceError(
        400,
        "REASON_TOO_LONG",
        "El motivo no puede superar los 500 caracteres.",
      );
    }
    reason = trimmed || null;
  }

  // Nunca aceptamos snapshots, precios, moneda ni assigned_by desde el cliente;
  // la función SQL transaccional los toma directamente de public.plans y del actor verificado.
  const { data, error } = await superadminSubscriptionsDb.assignSubscriptionRpc({
    p_actor_user_id: params.actorUserId,
    p_restaurant_id: params.restaurantId,
    p_plan_id: params.planId.trim(),
    p_starts_at: startsAt,
    p_ends_at: endsAt,
    p_status: params.status,
    p_notes: notes,
    p_reason: reason,
    p_ip_address: params.ipAddress ?? null,
  });

  if (error) {
    mapSubscriptionRpcError(error);
  }

  const created = unwrapSingleRpcRow<RawRestaurantSubscriptionRow>(data);
  if (!created) {
    throw new Error("No se recibió la suscripción creada desde la base de datos.");
  }

  return mapSubscriptionItem(created);
}

export async function renewRestaurantSubscription(params: {
  actorUserId: string;
  restaurantId: string;
  endsAt: unknown;
  reactivateToActive?: unknown;
  hasNotes: boolean;
  notes?: unknown;
  reason?: unknown;
  ipAddress?: string | null;
}): Promise<RestaurantSubscriptionItem> {
  const newEndsAt = parseUtcIsoTimestamp(params.endsAt);
  if (!newEndsAt) {
    throw new SuperadminServiceError(
      400,
      "INVALID_RENEWAL_DATE",
      "La nueva fecha de vencimiento debe estar en formato ISO 8601 UTC válido.",
    );
  }

  if (
    params.reactivateToActive !== undefined &&
    typeof params.reactivateToActive !== "boolean"
  ) {
    throw new SuperadminServiceError(
      400,
      "INVALID_REACTIVATE_FLAG",
      "El parámetro reactivateToActive debe ser booleano.",
    );
  }

  let notes: string | null = null;
  if (params.hasNotes) {
    if (params.notes === null) {
      notes = null;
    } else if (typeof params.notes === "string") {
      const trimmed = params.notes.trim();
      if (trimmed.length > 1000) {
        throw new SuperadminServiceError(
          400,
          "INVALID_SUBSCRIPTION_NOTES",
          "Las notas no pueden superar los 1000 caracteres.",
        );
      }
      notes = trimmed || null;
    } else {
      throw new SuperadminServiceError(
        400,
        "INVALID_SUBSCRIPTION_NOTES",
        "Las notas deben ser texto o null.",
      );
    }
  }

  let reason: string | null = null;
  if (params.reason !== undefined && params.reason !== null) {
    if (typeof params.reason !== "string") {
      throw new SuperadminServiceError(
        400,
        "INVALID_REASON",
        "El motivo debe ser texto.",
      );
    }
    const trimmed = params.reason.trim();
    if (trimmed.length > 500) {
      throw new SuperadminServiceError(
        400,
        "REASON_TOO_LONG",
        "El motivo no puede superar los 500 caracteres.",
      );
    }
    reason = trimmed || null;
  }

  const { data, error } = await superadminSubscriptionsDb.renewSubscriptionRpc({
    p_actor_user_id: params.actorUserId,
    p_restaurant_id: params.restaurantId,
    p_new_ends_at: newEndsAt,
    p_reactivate_to_active: params.reactivateToActive ?? false,
    p_has_notes: params.hasNotes,
    p_notes: notes,
    p_reason: reason,
    p_ip_address: params.ipAddress ?? null,
  });

  if (error) {
    mapSubscriptionRpcError(error);
  }

  const updated = unwrapSingleRpcRow<RawRestaurantSubscriptionRow>(data);
  if (!updated) {
    throw new Error("No se recibió la suscripción renovada desde la base de datos.");
  }

  return mapSubscriptionItem(updated);
}

export async function updateRestaurantSubscription(params: {
  actorUserId: string;
  restaurantId: string;
  body: Record<string, unknown>;
  ipAddress?: string | null;
}): Promise<RestaurantSubscriptionItem> {
  const { body } = params;

  let status: SubscriptionStatus | null = null;
  if (body.status !== undefined) {
    if (!isSubscriptionStatus(body.status)) {
      throw new SuperadminServiceError(
        400,
        "INVALID_SUBSCRIPTION_STATUS",
        "El estado debe ser trial, active, past_due, expired o cancelled.",
      );
    }
    status = body.status;
  }

  let startsAt: string | null = null;
  if (body.startsAt !== undefined) {
    const parsed = parseUtcIsoTimestamp(body.startsAt);
    if (!parsed) {
      throw new SuperadminServiceError(
        400,
        "INVALID_SUBSCRIPTION_DATES",
        "La fecha de inicio debe estar en formato ISO 8601 UTC válido.",
      );
    }
    startsAt = parsed;
  }

  let endsAt: string | null = null;
  if (body.endsAt !== undefined) {
    const parsed = parseUtcIsoTimestamp(body.endsAt);
    if (!parsed) {
      throw new SuperadminServiceError(
        400,
        "INVALID_SUBSCRIPTION_DATES",
        "La fecha de vencimiento debe estar en formato ISO 8601 UTC válido.",
      );
    }
    endsAt = parsed;
  }

  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
    throw new SuperadminServiceError(
      400,
      "INVALID_SUBSCRIPTION_DATES",
      "La fecha de vencimiento debe ser posterior a la fecha de inicio.",
    );
  }

  let hasNotes = false;
  let notes: string | null = null;
  if (Object.prototype.hasOwnProperty.call(body, "notes")) {
    hasNotes = true;
    if (body.notes === null) {
      notes = null;
    } else if (typeof body.notes === "string") {
      const trimmed = body.notes.trim();
      if (trimmed.length > 1000) {
        throw new SuperadminServiceError(
          400,
          "INVALID_SUBSCRIPTION_NOTES",
          "Las notas no pueden superar los 1000 caracteres.",
        );
      }
      notes = trimmed || null;
    } else {
      throw new SuperadminServiceError(
        400,
        "INVALID_SUBSCRIPTION_NOTES",
        "Las notas deben ser texto o null.",
      );
    }
  }

  let cancellationReason: string | null = null;
  if (body.cancellationReason !== undefined && body.cancellationReason !== null) {
    if (typeof body.cancellationReason !== "string") {
      throw new SuperadminServiceError(
        400,
        "INVALID_CANCELLATION_REASON",
        "El motivo de cancelación debe ser texto.",
      );
    }
    const trimmed = body.cancellationReason.trim();
    if (trimmed.length > 500) {
      throw new SuperadminServiceError(
        400,
        "REASON_TOO_LONG",
        "El motivo de cancelación no puede superar los 500 caracteres.",
      );
    }
    cancellationReason = trimmed || null;
  }

  let reason: string | null = null;
  if (body.reason !== undefined && body.reason !== null) {
    if (typeof body.reason !== "string") {
      throw new SuperadminServiceError(
        400,
        "INVALID_REASON",
        "El motivo debe ser texto.",
      );
    }
    const trimmed = body.reason.trim();
    if (trimmed.length > 500) {
      throw new SuperadminServiceError(
        400,
        "REASON_TOO_LONG",
        "El motivo no puede superar los 500 caracteres.",
      );
    }
    reason = trimmed || null;
  }

  const hasAnyMutation =
    status !== null || startsAt !== null || endsAt !== null || hasNotes;

  if (!hasAnyMutation) {
    throw new SuperadminServiceError(
      400,
      "EMPTY_SUBSCRIPTION_UPDATE",
      "Debes enviar al menos un campo válido para actualizar la suscripción.",
    );
  }

  const { data, error } = await superadminSubscriptionsDb.updateSubscriptionRpc({
    p_actor_user_id: params.actorUserId,
    p_restaurant_id: params.restaurantId,
    p_status: status,
    p_starts_at: startsAt,
    p_ends_at: endsAt,
    p_has_notes: hasNotes,
    p_notes: notes,
    p_cancellation_reason: cancellationReason,
    p_reason: reason,
    p_ip_address: params.ipAddress ?? null,
  });

  if (error) {
    mapSubscriptionRpcError(error);
  }

  const updated = unwrapSingleRpcRow<RawRestaurantSubscriptionRow>(data);
  if (!updated) {
    throw new SuperadminServiceError(
      404,
      "SUBSCRIPTION_NOT_FOUND",
      "No se encontró una suscripción actual para este restaurante.",
    );
  }

  return mapSubscriptionItem(updated);
}
