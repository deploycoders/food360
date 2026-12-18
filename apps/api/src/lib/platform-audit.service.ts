import { supabaseAdmin } from "@food360/database";
import type {
  PlatformAuditLogItem,
  PlatformAuditLogsPage,
} from "@food360/types";

const FORBIDDEN_AUDIT_KEY_PATTERN =
  /(token|secret|password|passwd|authorization|cookie|hash|vapid|service_role|private_key|api_key|bearer|jwt|p256dh|auth_key)/i;

const MAX_AUDIT_DEPTH = 4;
const MAX_STRING_LENGTH = 500;

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean" || typeof value === "number") {
    return Number.isFinite(value as number) || typeof value === "boolean"
      ? value
      : null;
  }
  if (typeof value === "string") {
    return value.slice(0, MAX_STRING_LENGTH);
  }
  if (depth >= MAX_AUDIT_DEPTH) {
    return "[truncated]";
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const sanitized: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (FORBIDDEN_AUDIT_KEY_PATTERN.test(key)) continue;
      sanitized[key] = sanitizeValue(entry, depth + 1);
    }
    return sanitized;
  }
  return null;
}

export function sanitizeAuditObject(
  input: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }
  return sanitizeValue(input, 0) as Record<string, unknown>;
}

export interface RawPlatformAuditLogRow {
  id: string;
  actor_user_id: string;
  action: string;
  target_type: string;
  target_id: string;
  restaurant_id: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  reason: string | null;
  ip_address: string | null;
  created_at: string;
}

export interface RecordPlatformAuditInput {
  actorUserId: string;
  action: string;
  targetType: string;
  targetId: string;
  restaurantId?: string | null;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  metadata?: Record<string, unknown> | null;
  reason?: string | null;
  ipAddress?: string | null;
}

export const platformAuditDb = {
  insertAuditLog: async (payload: {
    actor_user_id: string;
    action: string;
    target_type: string;
    target_id: string;
    restaurant_id: string | null;
    before_state: Record<string, unknown> | null;
    after_state: Record<string, unknown> | null;
    metadata: Record<string, unknown>;
    reason: string | null;
    ip_address: string | null;
  }) =>
    supabaseAdmin
      .from("platform_audit_logs")
      .insert(payload)
      .select(
        "id, actor_user_id, action, target_type, target_id, restaurant_id, before_state, after_state, metadata, reason, ip_address, created_at",
      )
      .single(),

  listAuditLogs: async (params: {
    restaurantId?: string;
    action?: string;
    from: number;
    to: number;
  }) => {
    let query = supabaseAdmin
      .from("platform_audit_logs")
      .select(
        "id, actor_user_id, action, target_type, target_id, restaurant_id, before_state, after_state, metadata, reason, ip_address, created_at",
        { count: "exact" },
      );

    if (params.restaurantId) {
      query = query.eq("restaurant_id", params.restaurantId);
    }
    if (params.action) {
      query = query.eq("action", params.action);
    }

    return query
      .order("created_at", { ascending: false })
      .range(params.from, params.to);
  },

  getProfilesByIds: async (userIds: string[]) =>
    supabaseAdmin
      .from("profiles")
      .select("id, email, full_name")
      .in("id", userIds),

  getRestaurantsByIds: async (restaurantIds: string[]) =>
    supabaseAdmin
      .from("restaurants")
      .select("id, name")
      .in("id", restaurantIds),
};

export async function recordPlatformAuditLog(
  input: RecordPlatformAuditInput,
): Promise<RawPlatformAuditLogRow> {
  const cleanReason =
    typeof input.reason === "string" && input.reason.trim()
      ? input.reason.trim().slice(0, 500)
      : null;

  const cleanIp =
    typeof input.ipAddress === "string" && input.ipAddress.trim()
      ? input.ipAddress.trim().slice(0, 64)
      : null;

  const { data, error } = await platformAuditDb.insertAuditLog({
    actor_user_id: input.actorUserId,
    action: input.action.trim().slice(0, 120),
    target_type: input.targetType.trim().slice(0, 80),
    target_id: input.targetId.trim().slice(0, 120),
    restaurant_id: input.restaurantId ?? null,
    before_state: sanitizeAuditObject(input.beforeState),
    after_state: sanitizeAuditObject(input.afterState),
    metadata: sanitizeAuditObject(input.metadata) ?? {},
    reason: cleanReason,
    ip_address: cleanIp,
  });

  if (error || !data) {
    throw error ?? new Error("No se pudo registrar el evento de auditoría");
  }

  return data as RawPlatformAuditLogRow;
}

export async function listPlatformAuditLogs(params: {
  restaurantId?: string;
  action?: string;
  page?: number;
  limit?: number;
}): Promise<PlatformAuditLogsPage> {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.max(1, Math.min(Math.floor(params.limit ?? 20), 100));
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  const { data, count, error } = await platformAuditDb.listAuditLogs({
    restaurantId: params.restaurantId,
    action: params.action,
    from,
    to,
  });

  if (error) throw error;

  const rows = (data ?? []) as RawPlatformAuditLogRow[];
  const actorIds = Array.from(new Set(rows.map((row) => row.actor_user_id)));
  const restaurantIds = Array.from(
    new Set(
      rows
        .map((row) => row.restaurant_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  );

  const [profilesRes, restaurantsRes] = await Promise.all([
    actorIds.length > 0
      ? platformAuditDb.getProfilesByIds(actorIds)
      : Promise.resolve({ data: [], error: null }),
    restaurantIds.length > 0
      ? platformAuditDb.getRestaurantsByIds(restaurantIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (profilesRes.error) {
    console.error("No se pudieron enriquecer actores de auditoría:", profilesRes.error);
  }
  if (restaurantsRes.error) {
    console.error(
      "No se pudieron enriquecer restaurantes de auditoría:",
      restaurantsRes.error,
    );
  }

  const profileMap = new Map(
    ((profilesRes.data ?? []) as Array<{
      id: string;
      email: string | null;
      full_name: string | null;
    }>).map((profile) => [profile.id, profile]),
  );

  const restaurantMap = new Map(
    ((restaurantsRes.data ?? []) as Array<{ id: string; name: string }>).map(
      (restaurant) => [restaurant.id, restaurant.name],
    ),
  );

  const items: PlatformAuditLogItem[] = rows.map((row) => {
    const actor = profileMap.get(row.actor_user_id);
    return {
      id: row.id,
      actorUserId: row.actor_user_id,
      actorEmail: actor?.email ?? null,
      actorName: actor?.full_name ?? null,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      restaurantId: row.restaurant_id,
      restaurantName: row.restaurant_id
        ? (restaurantMap.get(row.restaurant_id) ?? null)
        : null,
      beforeState: row.before_state ?? null,
      afterState: row.after_state ?? null,
      metadata: row.metadata ?? {},
      reason: row.reason ?? null,
      ipAddress: row.ip_address ?? null,
      createdAt: row.created_at,
    };
  });

  const total = typeof count === "number" ? count : items.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}
