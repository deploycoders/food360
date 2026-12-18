import { supabaseAdmin } from "@food360/database";
import {
  RESTAURANT_STATUSES,
  type AppRole,
  type RestaurantStatus,
  type RestaurantSubscriptionSummary,
  type SuperadminDashboardMetrics,
  type SuperadminRestaurantDetail,
  type SuperadminRestaurantListItem,
  type SuperadminRestaurantMemberSummary,
  type SuperadminRestaurantOwnerSummary,
  type SuperadminRestaurantsPage,
} from "@food360/types";

import {
  listPlatformAuditLogs,
  recordPlatformAuditLog,
} from "./platform-audit.service.js";
import {
  getCurrentSubscriptionsMapForRestaurants,
  getSubscriptionsOverviewCounts,
} from "./superadmin-subscriptions.service.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class SuperadminServiceError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface RawRestaurantRow {
  id: string;
  public_id: string;
  name: string;
  slug: string;
  status: string | null;
  currency: string | null;
  timezone: string | null;
  public_page_published: boolean;
  created_at: string;
  updated_at?: string | null;
  suspended_at?: string | null;
  suspended_reason?: string | null;
  legal_name?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
}

export interface RawMemberRow {
  id: string;
  restaurant_id: string;
  user_id: string;
  role: string;
  is_active: boolean;
  created_at: string;
}

export interface RawProfileRow {
  id: string;
  email: string;
  full_name: string | null;
}

export function normalizeRestaurantStatus(value: unknown): RestaurantStatus {
  if (
    typeof value === "string" &&
    (RESTAURANT_STATUSES as readonly string[]).includes(value)
  ) {
    return value as RestaurantStatus;
  }
  return "active";
}

export function isValidRestaurantStatus(
  value: unknown,
): value is RestaurantStatus {
  return (
    typeof value === "string" &&
    (RESTAURANT_STATUSES as readonly string[]).includes(value)
  );
}

function sanitizeSearchFilter(raw: string): string {
  // Evita romper la sintaxis `.or(...)` de PostgREST con comas o paréntesis.
  return raw.trim().replace(/[,()%*\\]/g, " ").replace(/\s+/g, " ").trim();
}

export const superadminDb = {
  listRestaurantStatuses: async () =>
    supabaseAdmin.from("restaurants").select("status"),

  listRestaurants: async (params: {
    search?: string;
    status?: RestaurantStatus;
    from: number;
    to: number;
  }) => {
    let query = supabaseAdmin
      .from("restaurants")
      .select(
        "id, public_id, name, slug, status, currency, timezone, public_page_published, created_at, updated_at, suspended_at, suspended_reason",
        { count: "exact" },
      );

    if (params.status) {
      query = query.eq("status", params.status);
    }

    if (params.search) {
      const cleaned = sanitizeSearchFilter(params.search);
      if (cleaned) {
        if (UUID_PATTERN.test(cleaned)) {
          query = query.or(`id.eq.${cleaned},public_id.eq.${cleaned}`);
        } else {
          query = query.or(`name.ilike.%${cleaned}%,slug.ilike.%${cleaned}%`);
        }
      }
    }

    return query
      .order("created_at", { ascending: false })
      .range(params.from, params.to);
  },

  getRestaurantById: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurants")
      .select(
        "id, public_id, name, slug, status, currency, timezone, public_page_published, created_at, updated_at, suspended_at, suspended_reason, legal_name, phone, email, address",
      )
      .eq("id", restaurantId)
      .maybeSingle(),

  listMembersByRestaurantIds: async (restaurantIds: string[]) =>
    supabaseAdmin
      .from("restaurant_members")
      .select("id, restaurant_id, user_id, role, is_active, created_at")
      .in("restaurant_id", restaurantIds)
      .order("created_at", { ascending: true }),

  getProfilesByIds: async (userIds: string[]) =>
    supabaseAdmin
      .from("profiles")
      .select("id, email, full_name")
      .in("id", userIds),

  updateRestaurantStatus: async (
    restaurantId: string,
    patch: {
      status: RestaurantStatus;
      suspended_at: string | null;
      suspended_reason: string | null;
      updated_at: string;
    },
  ) =>
    supabaseAdmin
      .from("restaurants")
      .update(patch)
      .eq("id", restaurantId)
      .select(
        "id, public_id, name, slug, status, currency, timezone, public_page_published, created_at, updated_at, suspended_at, suspended_reason, legal_name, phone, email, address",
      )
      .single(),
};

function resolveOwnerSummary(
  members: RawMemberRow[],
  profilesById: Map<string, RawProfileRow>,
): SuperadminRestaurantOwnerSummary | null {
  const ownerMember =
    members.find((member) => member.role === "owner" && member.is_active) ??
    members.find((member) => member.role === "owner") ??
    null;

  if (!ownerMember) return null;
  const profile = profilesById.get(ownerMember.user_id);

  return {
    userId: ownerMember.user_id,
    email: profile?.email ?? "",
    fullName: profile?.full_name ?? null,
  };
}

function mapRestaurantListItem(
  row: RawRestaurantRow,
  members: RawMemberRow[],
  profilesById: Map<string, RawProfileRow>,
  currentSubscription: RestaurantSubscriptionSummary | null,
): SuperadminRestaurantListItem {
  return {
    id: row.id,
    publicId: row.public_id,
    name: row.name,
    slug: row.slug,
    status: normalizeRestaurantStatus(row.status),
    currency: row.currency ?? null,
    timezone: row.timezone ?? null,
    publicPagePublished: Boolean(row.public_page_published),
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? null,
    suspendedAt: row.suspended_at ?? null,
    suspendedReason: row.suspended_reason ?? null,
    owner: resolveOwnerSummary(members, profilesById),
    membersCount: members.filter((member) => member.is_active).length,
    currentSubscription,
  };
}

export async function getSuperadminOverview(): Promise<SuperadminDashboardMetrics> {
  const [{ data: statusRows, error: statusError }, recentAuditPage] =
    await Promise.all([
      superadminDb.listRestaurantStatuses(),
      listPlatformAuditLogs({ page: 1, limit: 10 }),
    ]);

  if (statusError) throw statusError;

  const rows = (statusRows ?? []) as Array<{ status: string | null }>;
  let activeRestaurants = 0;
  let inactiveRestaurants = 0;
  let suspendedRestaurants = 0;

  for (const row of rows) {
    const status = normalizeRestaurantStatus(row.status);
    if (status === "active") activeRestaurants += 1;
    else if (status === "inactive") inactiveRestaurants += 1;
    else if (status === "suspended") suspendedRestaurants += 1;
  }

  const subscriptions = await getSubscriptionsOverviewCounts(rows.length);

  return {
    totalRestaurants: rows.length,
    activeRestaurants,
    inactiveRestaurants,
    suspendedRestaurants,
    subscriptions,
    recentActivity: recentAuditPage.items,
  };
}

export async function listSuperadminRestaurants(params: {
  search?: string;
  status?: RestaurantStatus;
  page?: number;
  limit?: number;
}): Promise<SuperadminRestaurantsPage> {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.max(1, Math.min(Math.floor(params.limit ?? 20), 100));
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  const { data, count, error } = await superadminDb.listRestaurants({
    search: params.search,
    status: params.status,
    from,
    to,
  });

  if (error) throw error;

  const restaurants = (data ?? []) as RawRestaurantRow[];
  const restaurantIds = restaurants.map((restaurant) => restaurant.id);

  let members: RawMemberRow[] = [];
  let subscriptionsByRestaurant = new Map<string, RestaurantSubscriptionSummary>();
  if (restaurantIds.length > 0) {
    const [membersRes, subsMap] = await Promise.all([
      superadminDb.listMembersByRestaurantIds(restaurantIds),
      getCurrentSubscriptionsMapForRestaurants(restaurantIds),
    ]);
    if (membersRes.error) throw membersRes.error;
    members = (membersRes.data ?? []) as RawMemberRow[];
    subscriptionsByRestaurant = subsMap;
  }

  const ownerUserIds = Array.from(
    new Set(
      members
        .filter((member) => member.role === "owner")
        .map((member) => member.user_id),
    ),
  );

  let profiles: RawProfileRow[] = [];
  if (ownerUserIds.length > 0) {
    const { data: profileRows, error: profilesError } =
      await superadminDb.getProfilesByIds(ownerUserIds);
    if (profilesError) throw profilesError;
    profiles = (profileRows ?? []) as RawProfileRow[];
  }

  const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));
  const membersByRestaurant = new Map<string, RawMemberRow[]>();
  for (const member of members) {
    const list = membersByRestaurant.get(member.restaurant_id) ?? [];
    list.push(member);
    membersByRestaurant.set(member.restaurant_id, list);
  }

  const items = restaurants.map((restaurant) =>
    mapRestaurantListItem(
      restaurant,
      membersByRestaurant.get(restaurant.id) ?? [],
      profilesById,
      subscriptionsByRestaurant.get(restaurant.id) ?? null,
    ),
  );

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

export async function getSuperadminRestaurantDetail(
  restaurantId: string,
): Promise<SuperadminRestaurantDetail | null> {
  const { data: restaurant, error } =
    await superadminDb.getRestaurantById(restaurantId);
  if (error) throw error;
  if (!restaurant) return null;

  const row = restaurant as RawRestaurantRow;

  const [membersRes, subscriptionsMap] = await Promise.all([
    superadminDb.listMembersByRestaurantIds([row.id]),
    getCurrentSubscriptionsMapForRestaurants([row.id]),
  ]);
  if (membersRes.error) throw membersRes.error;

  const members = (membersRes.data ?? []) as RawMemberRow[];
  const userIds = Array.from(new Set(members.map((member) => member.user_id)));

  let profiles: RawProfileRow[] = [];
  if (userIds.length > 0) {
    const { data: profileRows, error: profilesError } =
      await superadminDb.getProfilesByIds(userIds);
    if (profilesError) throw profilesError;
    profiles = (profileRows ?? []) as RawProfileRow[];
  }

  const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));
  const base = mapRestaurantListItem(
    row,
    members,
    profilesById,
    subscriptionsMap.get(row.id) ?? null,
  );

  const memberSummaries: SuperadminRestaurantMemberSummary[] = members.map(
    (member) => {
      const profile = profilesById.get(member.user_id);
      return {
        id: member.id,
        userId: member.user_id,
        role: member.role as AppRole,
        isActive: member.is_active,
        email: profile?.email ?? "",
        fullName: profile?.full_name ?? null,
        createdAt: member.created_at,
      };
    },
  );

  return {
    ...base,
    legalName: row.legal_name ?? null,
    phone: row.phone ?? null,
    email: row.email ?? null,
    address: row.address ?? null,
    members: memberSummaries,
  };
}

function resolveStatusAuditAction(
  previousStatus: RestaurantStatus,
  nextStatus: RestaurantStatus,
): string {
  if (nextStatus === "suspended") return "RESTAURANT_SUSPENDED";
  if (nextStatus === "inactive") return "RESTAURANT_DEACTIVATED";
  if (previousStatus === "suspended") return "RESTAURANT_REACTIVATED";
  return "RESTAURANT_ACTIVATED";
}

export async function updateSuperadminRestaurantStatus(params: {
  restaurantId: string;
  nextStatus: RestaurantStatus;
  reason?: string | null;
  actorUserId: string;
  ipAddress?: string | null;
}): Promise<SuperadminRestaurantDetail> {
  const { data: existing, error: lookupError } =
    await superadminDb.getRestaurantById(params.restaurantId);

  if (lookupError) throw lookupError;
  if (!existing) {
    throw new SuperadminServiceError(
      404,
      "RESTAURANT_NOT_FOUND",
      "No se encontró el restaurante solicitado.",
    );
  }

  const current = existing as RawRestaurantRow;
  const previousStatus = normalizeRestaurantStatus(current.status);

  if (previousStatus === params.nextStatus) {
    throw new SuperadminServiceError(
      409,
      "STATUS_UNCHANGED",
      `El restaurante ya se encuentra en estado ${params.nextStatus}.`,
    );
  }

  const trimmedReason =
    typeof params.reason === "string" ? params.reason.trim() : "";

  if (params.nextStatus === "suspended" && trimmedReason.length < 3) {
    throw new SuperadminServiceError(
      400,
      "SUSPENSION_REASON_REQUIRED",
      "Debes indicar un motivo de al menos 3 caracteres para suspender el restaurante.",
    );
  }

  if (trimmedReason.length > 500) {
    throw new SuperadminServiceError(
      400,
      "REASON_TOO_LONG",
      "El motivo no puede superar los 500 caracteres.",
    );
  }

  const nowIso = new Date().toISOString();
  const nextSuspendedAt = params.nextStatus === "suspended" ? nowIso : null;
  const nextSuspendedReason =
    params.nextStatus === "suspended" ? trimmedReason : null;

  const { data: updated, error: updateError } =
    await superadminDb.updateRestaurantStatus(current.id, {
      status: params.nextStatus,
      suspended_at: nextSuspendedAt,
      suspended_reason: nextSuspendedReason,
      updated_at: nowIso,
    });

  if (updateError || !updated) {
    throw updateError ?? new Error("No se pudo actualizar el estado del restaurante.");
  }

  const action = resolveStatusAuditAction(previousStatus, params.nextStatus);

  await recordPlatformAuditLog({
    actorUserId: params.actorUserId,
    action,
    targetType: "restaurant",
    targetId: current.id,
    restaurantId: current.id,
    beforeState: {
      status: previousStatus,
      suspendedAt: current.suspended_at ?? null,
      suspendedReason: current.suspended_reason ?? null,
    },
    afterState: {
      status: params.nextStatus,
      suspendedAt: nextSuspendedAt,
      suspendedReason: nextSuspendedReason,
    },
    metadata: {
      restaurantSlug: current.slug,
      previousStatus,
      nextStatus: params.nextStatus,
    },
    reason: trimmedReason || null,
    ipAddress: params.ipAddress ?? null,
  });

  const detail = await getSuperadminRestaurantDetail(current.id);
  if (!detail) {
    throw new SuperadminServiceError(
      404,
      "RESTAURANT_NOT_FOUND",
      "No se pudo cargar el detalle actualizado del restaurante.",
    );
  }

  return detail;
}
