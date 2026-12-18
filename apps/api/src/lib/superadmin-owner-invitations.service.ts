import { createHash, randomBytes } from "node:crypto";
import { supabaseAdmin } from "@food360/database";
import type {
  CreateOwnerInvitationResult,
  OwnerInvitationStatus,
  RenewOwnerInvitationResult,
  SuperadminOwnerInvitationItem,
  SuperadminOwnerInvitationsPage,
} from "@food360/types";

import { recordPlatformAuditLog } from "./platform-audit.service.js";
import {
  normalizeRestaurantStatus,
  SuperadminServiceError,
} from "./superadmin.service.js";

const INVITATION_EXPIRY_DAYS = 7;

const STRICT_EMAIL_REGEX =
  /^[a-z0-9.!#$&'*+/=?^`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export const VALID_INVITATION_STATUSES = [
  "pending",
  "accepted",
  "revoked",
  "expired",
] as const;

export interface RawOwnerInvitationRow {
  id: string;
  restaurant_id: string;
  invited_by: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: string;
  invitation_scope: string;
  status: string;
  expires_at: string;
  accepted_at: string | null;
  accepted_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface RawRestaurantLite {
  id: string;
  name: string;
  slug: string;
  status: string | null;
}

function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isValidEmail(email: string): boolean {
  return (
    email.length > 0 &&
    email.length <= 254 &&
    !email.includes("%") &&
    STRICT_EMAIL_REGEX.test(email)
  );
}

function createInvitationToken(): string {
  return randomBytes(32).toString("base64url");
}

function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function getInvitationUrl(token: string): string {
  const baseUrl = process.env.FOOD360_ADMIN_URL;
  if (!baseUrl) {
    throw new SuperadminServiceError(
      500,
      "INVITATIONS_NOT_CONFIGURED",
      "El servicio de invitaciones no está configurado correctamente.",
    );
  }
  return `${baseUrl.replace(/\/+$/, "")}/invite/${token}`;
}

function computeEffectiveStatus(
  status: string,
  expiresAt: string,
): OwnerInvitationStatus {
  const expiresAtMs = new Date(expiresAt).getTime();
  if (
    status === "pending" &&
    Number.isFinite(expiresAtMs) &&
    expiresAtMs <= Date.now()
  ) {
    return "expired";
  }
  if (
    status === "pending" ||
    status === "accepted" ||
    status === "revoked" ||
    status === "expired"
  ) {
    return status;
  }
  return "expired";
}

function mapOwnerInvitation(
  row: RawOwnerInvitationRow,
  restaurant?: RawRestaurantLite | null,
): SuperadminOwnerInvitationItem {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    restaurantName: restaurant?.name ?? null,
    restaurantSlug: restaurant?.slug ?? null,
    email: row.email,
    fullName: row.full_name,
    phone: row.phone ?? null,
    role: "owner",
    invitationScope: "platform_owner",
    status: computeEffectiveStatus(row.status, row.expires_at),
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at ?? null,
    acceptedUserId: row.accepted_user_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function extractEmailDomain(email: string): string {
  const atIndex = email.indexOf("@");
  return atIndex >= 0 ? email.slice(atIndex + 1) : "";
}

const OWNER_INVITATION_SELECT =
  "id, restaurant_id, invited_by, email, full_name, phone, role, invitation_scope, status, expires_at, accepted_at, accepted_user_id, created_at, updated_at";

export const superadminOwnerInvitationDb = {
  getRestaurantById: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurants")
      .select("id, name, slug, status")
      .eq("id", restaurantId)
      .maybeSingle(),

  getRestaurantsByIds: async (restaurantIds: string[]) =>
    supabaseAdmin
      .from("restaurants")
      .select("id, name, slug, status")
      .in("id", restaurantIds),

  findActiveOwnerMembership: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .select("id, user_id")
      .eq("restaurant_id", restaurantId)
      .eq("role", "owner")
      .eq("is_active", true)
      .limit(1)
      .maybeSingle(),

  findPendingOwnerInvitation: async (restaurantId: string, nowIso: string) =>
    supabaseAdmin
      .from("team_invitations")
      .select("id, email, expires_at")
      .eq("restaurant_id", restaurantId)
      .eq("invitation_scope", "platform_owner")
      .eq("status", "pending")
      .gt("expires_at", nowIso)
      .maybeSingle(),

  findPendingInvitationByRestaurantAndEmail: async (
    restaurantId: string,
    email: string,
    nowIso: string,
  ) =>
    supabaseAdmin
      .from("team_invitations")
      .select("id, invitation_scope")
      .eq("restaurant_id", restaurantId)
      .eq("email", email)
      .eq("status", "pending")
      .gt("expires_at", nowIso)
      .maybeSingle(),

  createOwnerInvitation: async (payload: {
    restaurant_id: string;
    invited_by: string;
    email: string;
    full_name: string;
    phone: string | null;
    role: "owner";
    invitation_scope: "platform_owner";
    token_hash: string;
    status: "pending";
    expires_at: string;
  }) =>
    supabaseAdmin
      .from("team_invitations")
      .insert(payload)
      .select(OWNER_INVITATION_SELECT)
      .single(),

  listOwnerInvitationsByRestaurant: async (restaurantId: string) =>
    supabaseAdmin
      .from("team_invitations")
      .select(OWNER_INVITATION_SELECT)
      .eq("restaurant_id", restaurantId)
      .eq("invitation_scope", "platform_owner")
      .order("created_at", { ascending: false }),

  listPlatformOwnerInvitations: async (params: {
    status?: OwnerInvitationStatus;
    restaurantId?: string;
    nowIso: string;
    from: number;
    to: number;
  }) => {
    let query = supabaseAdmin
      .from("team_invitations")
      .select(OWNER_INVITATION_SELECT, { count: "exact" })
      .eq("invitation_scope", "platform_owner");

    if (params.restaurantId) {
      query = query.eq("restaurant_id", params.restaurantId);
    }

    if (params.status === "pending") {
      query = query.eq("status", "pending").gt("expires_at", params.nowIso);
    } else if (params.status === "expired") {
      query = query.or(
        `status.eq.expired,and(status.eq.pending,expires_at.lte.${params.nowIso})`,
      );
    } else if (params.status) {
      query = query.eq("status", params.status);
    }

    return query
      .order("created_at", { ascending: false })
      .range(params.from, params.to);
  },

  findOwnerInvitationById: async (invitationId: string) =>
    supabaseAdmin
      .from("team_invitations")
      .select(OWNER_INVITATION_SELECT)
      .eq("id", invitationId)
      .eq("invitation_scope", "platform_owner")
      .maybeSingle(),

  findOwnerInvitationInRestaurant: async (
    invitationId: string,
    restaurantId: string,
  ) =>
    supabaseAdmin
      .from("team_invitations")
      .select(OWNER_INVITATION_SELECT)
      .eq("id", invitationId)
      .eq("restaurant_id", restaurantId)
      .eq("invitation_scope", "platform_owner")
      .maybeSingle(),

  renewOwnerInvitationInRestaurant: async (
    invitationId: string,
    restaurantId: string,
    patch: {
      token_hash: string;
      expires_at: string;
      status: "pending";
      updated_at: string;
    },
  ) =>
    supabaseAdmin
      .from("team_invitations")
      .update(patch)
      .eq("id", invitationId)
      .eq("restaurant_id", restaurantId)
      .eq("invitation_scope", "platform_owner")
      .in("status", ["pending", "expired"])
      .select("id, restaurant_id, expires_at, status")
      .maybeSingle(),

  revokeOwnerInvitationInRestaurant: async (
    invitationId: string,
    restaurantId: string,
    updatedAt: string,
  ) =>
    supabaseAdmin
      .from("team_invitations")
      .update({ status: "revoked", updated_at: updatedAt })
      .eq("id", invitationId)
      .eq("restaurant_id", restaurantId)
      .eq("invitation_scope", "platform_owner")
      .in("status", ["pending", "expired"])
      .select(OWNER_INVITATION_SELECT)
      .maybeSingle(),
};

export async function createOwnerInvitationForRestaurant(params: {
  restaurantId: string;
  name: unknown;
  email: unknown;
  phone?: unknown;
  actorUserId: string;
  ipAddress?: string | null;
}): Promise<CreateOwnerInvitationResult> {
  const cleanName = typeof params.name === "string" ? params.name.trim() : "";
  const cleanEmail = normalizeEmail(params.email);
  const cleanPhone =
    typeof params.phone === "string" ? params.phone.trim() : "";

  if (
    !cleanName ||
    cleanName.length > 120 ||
    !isValidEmail(cleanEmail) ||
    cleanPhone.length > 40
  ) {
    throw new SuperadminServiceError(
      400,
      "INVALID_INVITATION_INPUT",
      "Revisa el nombre (1-120 caracteres), correo electrónico válido y teléfono (máximo 40 caracteres).",
    );
  }

  const { data: restaurantData, error: restaurantError } =
    await superadminOwnerInvitationDb.getRestaurantById(params.restaurantId);
  if (restaurantError) throw restaurantError;

  const restaurant = restaurantData as RawRestaurantLite | null;
  if (!restaurant) {
    throw new SuperadminServiceError(
      404,
      "RESTAURANT_NOT_FOUND",
      "No se encontró el restaurante solicitado.",
    );
  }

  const restaurantStatus = normalizeRestaurantStatus(restaurant.status);
  if (restaurantStatus === "suspended") {
    throw new SuperadminServiceError(
      409,
      "RESTAURANT_SUSPENDED",
      "No se pueden emitir invitaciones de propietario mientras el restaurante esté suspendido.",
    );
  }

  const { data: activeOwner, error: ownerError } =
    await superadminOwnerInvitationDb.findActiveOwnerMembership(restaurant.id);
  if (ownerError) throw ownerError;

  if (activeOwner) {
    throw new SuperadminServiceError(
      409,
      "OWNER_ALREADY_EXISTS",
      "Este restaurante ya cuenta con un propietario activo.",
    );
  }

  const nowIso = new Date().toISOString();

  const [pendingOwnerRes, pendingEmailRes] = await Promise.all([
    superadminOwnerInvitationDb.findPendingOwnerInvitation(
      restaurant.id,
      nowIso,
    ),
    superadminOwnerInvitationDb.findPendingInvitationByRestaurantAndEmail(
      restaurant.id,
      cleanEmail,
      nowIso,
    ),
  ]);

  if (pendingOwnerRes.error) throw pendingOwnerRes.error;
  if (pendingEmailRes.error) throw pendingEmailRes.error;

  if (pendingOwnerRes.data) {
    throw new SuperadminServiceError(
      409,
      "PENDING_OWNER_INVITATION_EXISTS",
      "Ya existe una invitación de propietario pendiente para este restaurante. Puedes generar un nuevo enlace o revocarla primero.",
    );
  }

  if (pendingEmailRes.data) {
    throw new SuperadminServiceError(
      409,
      "PENDING_INVITATION_EXISTS",
      "Ya existe una invitación pendiente para este correo en este restaurante.",
    );
  }

  // Token criptográfico de 256 bits; en BD se persiste exclusivamente su hash SHA-256.
  const token = createInvitationToken();
  const tokenHash = hashInvitationToken(token);
  const inviteUrl = getInvitationUrl(token);
  const expiresAt = new Date(
    Date.now() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { data: created, error: insertError } =
    await superadminOwnerInvitationDb.createOwnerInvitation({
      restaurant_id: restaurant.id,
      invited_by: params.actorUserId,
      email: cleanEmail,
      full_name: cleanName,
      phone: cleanPhone || null,
      role: "owner",
      invitation_scope: "platform_owner",
      token_hash: tokenHash,
      status: "pending",
      expires_at: expiresAt,
    });

  if (insertError) {
    if ((insertError as { code?: string }).code === "23505") {
      throw new SuperadminServiceError(
        409,
        "PENDING_INVITATION_EXISTS",
        "Ya existe una invitación pendiente conflictiva para este restaurante o correo.",
      );
    }
    throw insertError;
  }

  const row = created as RawOwnerInvitationRow;

  // Auditar sin registrar token, hash ni enlace secreto.
  await recordPlatformAuditLog({
    actorUserId: params.actorUserId,
    action: "OWNER_INVITATION_CREATED",
    targetType: "team_invitation",
    targetId: row.id,
    restaurantId: restaurant.id,
    beforeState: null,
    afterState: {
      invitationId: row.id,
      role: "owner",
      invitationScope: "platform_owner",
      status: "pending",
      expiresAt: row.expires_at,
    },
    metadata: {
      restaurantSlug: restaurant.slug,
      recipientDomain: extractEmailDomain(cleanEmail),
    },
    ipAddress: params.ipAddress ?? null,
  });

  return {
    invitation: mapOwnerInvitation(row, restaurant),
    inviteUrl,
  };
}

export async function listOwnerInvitationsForRestaurant(
  restaurantId: string,
): Promise<SuperadminOwnerInvitationItem[]> {
  const { data: restaurantData, error: restaurantError } =
    await superadminOwnerInvitationDb.getRestaurantById(restaurantId);
  if (restaurantError) throw restaurantError;

  const restaurant = restaurantData as RawRestaurantLite | null;
  if (!restaurant) {
    throw new SuperadminServiceError(
      404,
      "RESTAURANT_NOT_FOUND",
      "No se encontró el restaurante solicitado.",
    );
  }

  const { data, error } =
    await superadminOwnerInvitationDb.listOwnerInvitationsByRestaurant(
      restaurant.id,
    );
  if (error) throw error;

  const rows = (data ?? []) as RawOwnerInvitationRow[];
  return rows.map((row) => mapOwnerInvitation(row, restaurant));
}

export async function listPlatformOwnerInvitations(params: {
  status?: OwnerInvitationStatus;
  restaurantId?: string;
  page?: number;
  limit?: number;
}): Promise<SuperadminOwnerInvitationsPage> {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.max(1, Math.min(Math.floor(params.limit ?? 20), 100));
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  const { data, count, error } =
    await superadminOwnerInvitationDb.listPlatformOwnerInvitations({
      status: params.status,
      restaurantId: params.restaurantId,
      nowIso: new Date().toISOString(),
      from,
      to,
    });
  if (error) throw error;

  const rows = (data ?? []) as RawOwnerInvitationRow[];
  const restaurantIds = Array.from(
    new Set(rows.map((row) => row.restaurant_id)),
  );

  const restaurantMap = new Map<string, RawRestaurantLite>();
  if (restaurantIds.length > 0) {
    const { data: restaurantRows, error: restError } =
      await superadminOwnerInvitationDb.getRestaurantsByIds(restaurantIds);
    if (restError) throw restError;
    for (const item of (restaurantRows ?? []) as RawRestaurantLite[]) {
      restaurantMap.set(item.id, item);
    }
  }

  const items = rows.map((row) =>
    mapOwnerInvitation(row, restaurantMap.get(row.restaurant_id) ?? null),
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

export async function getOwnerInvitationById(
  invitationId: string,
): Promise<SuperadminOwnerInvitationItem | null> {
  const { data, error } =
    await superadminOwnerInvitationDb.findOwnerInvitationById(invitationId);
  if (error) throw error;
  if (!data) return null;

  const row = data as RawOwnerInvitationRow;
  const { data: restaurant } =
    await superadminOwnerInvitationDb.getRestaurantById(row.restaurant_id);

  return mapOwnerInvitation(row, (restaurant as RawRestaurantLite | null) ?? null);
}

export async function renewOwnerInvitationLink(params: {
  restaurantId: string;
  invitationId: string;
  actorUserId: string;
  ipAddress?: string | null;
}): Promise<RenewOwnerInvitationResult> {
  const { data: restaurantData, error: restaurantError } =
    await superadminOwnerInvitationDb.getRestaurantById(params.restaurantId);
  if (restaurantError) throw restaurantError;

  const restaurant = restaurantData as RawRestaurantLite | null;
  if (!restaurant) {
    throw new SuperadminServiceError(
      404,
      "RESTAURANT_NOT_FOUND",
      "No se encontró el restaurante solicitado.",
    );
  }

  if (normalizeRestaurantStatus(restaurant.status) === "suspended") {
    throw new SuperadminServiceError(
      409,
      "RESTAURANT_SUSPENDED",
      "No se puede renovar una invitación de propietario mientras el restaurante esté suspendido.",
    );
  }

  const { data: activeOwner, error: ownerError } =
    await superadminOwnerInvitationDb.findActiveOwnerMembership(restaurant.id);
  if (ownerError) throw ownerError;
  if (activeOwner) {
    throw new SuperadminServiceError(
      409,
      "OWNER_ALREADY_EXISTS",
      "Este restaurante ya cuenta con un propietario activo.",
    );
  }

  const { data: existingData, error: lookupError } =
    await superadminOwnerInvitationDb.findOwnerInvitationInRestaurant(
      params.invitationId,
      restaurant.id,
    );
  if (lookupError) throw lookupError;

  const existing = existingData as RawOwnerInvitationRow | null;
  if (!existing) {
    throw new SuperadminServiceError(
      404,
      "INVITATION_NOT_FOUND",
      "No se encontró la invitación de propietario en este restaurante.",
    );
  }

  if (!["pending", "expired"].includes(existing.status)) {
    throw new SuperadminServiceError(
      409,
      "INVITATION_NOT_RENEWABLE",
      "Esta invitación ya no se puede renovar.",
    );
  }

  const token = createInvitationToken();
  const tokenHash = hashInvitationToken(token);
  const inviteUrl = getInvitationUrl(token);
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(
    Date.now() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { data: updated, error: updateError } =
    await superadminOwnerInvitationDb.renewOwnerInvitationInRestaurant(
      existing.id,
      restaurant.id,
      {
        token_hash: tokenHash,
        expires_at: expiresAt,
        status: "pending",
        updated_at: nowIso,
      },
    );
  if (updateError) throw updateError;
  if (!updated) {
    throw new SuperadminServiceError(
      409,
      "INVITATION_STATE_CHANGED",
      "La invitación cambió de estado. Actualiza la vista.",
    );
  }

  await recordPlatformAuditLog({
    actorUserId: params.actorUserId,
    action: "OWNER_INVITATION_RENEWED",
    targetType: "team_invitation",
    targetId: existing.id,
    restaurantId: restaurant.id,
    beforeState: {
      status: computeEffectiveStatus(existing.status, existing.expires_at),
      expiresAt: existing.expires_at,
    },
    afterState: {
      status: "pending",
      expiresAt: updated.expires_at,
    },
    metadata: {
      restaurantSlug: restaurant.slug,
    },
    ipAddress: params.ipAddress ?? null,
  });

  return {
    invitationId: updated.id,
    restaurantId: restaurant.id,
    inviteUrl,
    expiresAt: updated.expires_at,
    status: "pending",
  };
}

export async function revokeOwnerInvitation(params: {
  restaurantId: string;
  invitationId: string;
  actorUserId: string;
  reason?: string | null;
  ipAddress?: string | null;
}): Promise<SuperadminOwnerInvitationItem> {
  const { data: restaurantData, error: restaurantError } =
    await superadminOwnerInvitationDb.getRestaurantById(params.restaurantId);
  if (restaurantError) throw restaurantError;

  const restaurant = restaurantData as RawRestaurantLite | null;
  if (!restaurant) {
    throw new SuperadminServiceError(
      404,
      "RESTAURANT_NOT_FOUND",
      "No se encontró el restaurante solicitado.",
    );
  }

  const { data: existingData, error: lookupError } =
    await superadminOwnerInvitationDb.findOwnerInvitationInRestaurant(
      params.invitationId,
      restaurant.id,
    );
  if (lookupError) throw lookupError;

  const existing = existingData as RawOwnerInvitationRow | null;
  if (!existing) {
    throw new SuperadminServiceError(
      404,
      "INVITATION_NOT_FOUND",
      "No se encontró la invitación de propietario en este restaurante.",
    );
  }

  if (!["pending", "expired"].includes(existing.status)) {
    throw new SuperadminServiceError(
      409,
      "INVITATION_NOT_REVOCABLE",
      "Esta invitación ya fue aceptada o revocada.",
    );
  }

  const nowIso = new Date().toISOString();
  const { data: revoked, error: revokeError } =
    await superadminOwnerInvitationDb.revokeOwnerInvitationInRestaurant(
      existing.id,
      restaurant.id,
      nowIso,
    );
  if (revokeError) throw revokeError;
  if (!revoked) {
    throw new SuperadminServiceError(
      409,
      "INVITATION_STATE_CHANGED",
      "La invitación cambió de estado y no se pudo revocar.",
    );
  }

  const cleanReason =
    typeof params.reason === "string" && params.reason.trim()
      ? params.reason.trim().slice(0, 500)
      : null;

  await recordPlatformAuditLog({
    actorUserId: params.actorUserId,
    action: "OWNER_INVITATION_REVOKED",
    targetType: "team_invitation",
    targetId: existing.id,
    restaurantId: restaurant.id,
    beforeState: {
      status: computeEffectiveStatus(existing.status, existing.expires_at),
    },
    afterState: {
      status: "revoked",
    },
    metadata: {
      restaurantSlug: restaurant.slug,
    },
    reason: cleanReason,
    ipAddress: params.ipAddress ?? null,
  });

  return mapOwnerInvitation(revoked as RawOwnerInvitationRow, restaurant);
}
