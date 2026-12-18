import { Router, type Request, type Response } from "express";
import { createHash, randomBytes } from "node:crypto";

import { supabaseAdmin } from "@food360/database";
import { hasPermission, type AppRole, type Permission } from "@food360/types";

import { createRateLimiter, resolveClientIp } from "../lib/rate-limiter.js";

export const teamRouter: Router = Router();

// ─────────────────────────────────────────────
// Types locales del router
// ─────────────────────────────────────────────

const ASSIGNABLE_TEAM_ROLES = ["admin", "chef", "waiter", "cashier"] as const;

type AssignableTeamRole = (typeof ASSIGNABLE_TEAM_ROLES)[number];

interface CreateTeamInvitationBody {
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  role?: unknown;
}

interface UpdateTeamMemberStatusBody {
  isActive?: unknown;
}

interface UpdateTeamMemberRoleBody {
  role?: unknown;
}

const INVITATION_EXPIRY_DAYS = 7;

// Formato estricto de correo: sin espacios ni comodines SQL (%, _ en dominios) ni caracteres de control.
const STRICT_EMAIL_REGEX =
  /^[a-z0-9.!#$&'*+/=?^`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export const teamInvitationMutationLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 20,
  message:
    "Demasiadas operaciones de invitación. Espera unos minutos antes de intentar nuevamente.",
  keyGenerator: (req) =>
    `team-invite:${req.restaurantId ?? "none"}:${req.user?.id ?? resolveClientIp(req)}`,
});

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────

function getRestaurantId(req: Request): string | null {
  return req.restaurantId ?? null;
}

function requirePermission(
  req: Request,
  res: Response,
  permission: Permission,
): boolean {
  const role = req.userRole as AppRole | undefined;

  if (!role || !hasPermission(role, permission)) {
    res.status(403).json({
      success: false,
      error: "No tienes permisos para realizar esta acción.",
    });

    return false;
  }

  return true;
}

function isAssignableRole(value: unknown): value is AssignableTeamRole {
  return (
    typeof value === "string" &&
    ASSIGNABLE_TEAM_ROLES.some((role) => role === value)
  );
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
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

function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function createInvitationToken(): string {
  return randomBytes(32).toString("base64url");
}

function getInvitationUrl(token: string): string {
  const baseUrl = process.env.FOOD360_ADMIN_URL;

  if (!baseUrl) {
    throw new Error("Falta configurar FOOD360_ADMIN_URL.");
  }

  return `${baseUrl.replace(/\/+$/, "")}/invite/${token}`;
}

function canManageInvitationRole(
  actorRole: AppRole,
  targetRole: string,
): boolean {
  if (targetRole === "owner") return false;
  if (targetRole === "admin") return actorRole === "owner";
  return isAssignableRole(targetRole);
}

export const teamDb = {
  listMembersByRestaurant: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .select(
        `
          id,
          restaurant_id,
          user_id,
          role,
          is_active,
          last_seen_at,
          created_at,
          updated_at
        `,
      )
      .eq("restaurant_id", restaurantId)
      .order("created_at", { ascending: true }),

  listActiveMemberUserIds: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .select("user_id")
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true),

  getProfilesByIds: async (userIds: string[]) =>
    supabaseAdmin
      .from("profiles")
      .select("id, email, full_name, phone, avatar_url")
      .in("id", userIds),

  getProfileEmailsByIds: async (userIds: string[]) =>
    supabaseAdmin.from("profiles").select("id, email").in("id", userIds),

  listInvitationsByRestaurant: async (restaurantId: string) =>
    supabaseAdmin
      .from("team_invitations")
      .select(
        "id, restaurant_id, email, full_name, phone, role, status, expires_at, accepted_at, accepted_user_id, created_at, updated_at",
      )
      .eq("restaurant_id", restaurantId)
      .neq("role", "owner")
      .order("created_at", { ascending: false }),

  findPendingInvitationByEmail: async (
    restaurantId: string,
    email: string,
    nowIso: string,
  ) =>
    supabaseAdmin
      .from("team_invitations")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("email", email)
      .eq("status", "pending")
      .gt("expires_at", nowIso)
      .maybeSingle(),

  createInvitation: async (payload: {
    restaurant_id: string;
    invited_by: string;
    email: string;
    full_name: string;
    phone: string | null;
    role: AssignableTeamRole;
    token_hash: string;
    status: "pending";
    expires_at: string;
  }) =>
    supabaseAdmin
      .from("team_invitations")
      .insert(payload)
      .select("id, created_at, expires_at, status")
      .single(),

  findInvitationInRestaurant: async (
    invitationId: string,
    restaurantId: string,
  ) =>
    supabaseAdmin
      .from("team_invitations")
      .select("id, restaurant_id, status, email, full_name, role, expires_at")
      .eq("id", invitationId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle(),

  renewInvitationInRestaurant: async (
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
      .in("status", ["pending", "expired"])
      .select("id, expires_at, status")
      .maybeSingle(),

  revokeInvitationInRestaurant: async (
    invitationId: string,
    restaurantId: string,
    updatedAt: string,
  ) =>
    supabaseAdmin
      .from("team_invitations")
      .update({ status: "revoked", updated_at: updatedAt })
      .eq("id", invitationId)
      .eq("restaurant_id", restaurantId)
      .in("status", ["pending", "expired"])
      .select("id, status")
      .maybeSingle(),

  findMemberInRestaurant: async (memberId: string, restaurantId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .select("id, user_id, role, is_active")
      .eq("id", memberId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle(),

  updateMemberStatusInRestaurant: async (
    memberId: string,
    restaurantId: string,
    isActive: boolean,
    updatedAt: string,
  ) =>
    supabaseAdmin
      .from("restaurant_members")
      .update({ is_active: isActive, updated_at: updatedAt })
      .eq("id", memberId)
      .eq("restaurant_id", restaurantId)
      .select("id, is_active")
      .maybeSingle(),

  updateMemberRoleInRestaurant: async (
    memberId: string,
    restaurantId: string,
    role: AssignableTeamRole,
    updatedAt: string,
  ) =>
    supabaseAdmin
      .from("restaurant_members")
      .update({ role, updated_at: updatedAt })
      .eq("id", memberId)
      .eq("restaurant_id", restaurantId)
      .select("id, role")
      .maybeSingle(),

  deleteMemberInRestaurant: async (memberId: string, restaurantId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .delete()
      .eq("id", memberId)
      .eq("restaurant_id", restaurantId),
};

// ─────────────────────────────────────────────
// GET /api/v1/team
// Listar miembros del restaurante
// ─────────────────────────────────────────────

teamRouter.get("/", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!requirePermission(req, res, "team.view")) return;

  const restaurantId = getRestaurantId(req);

  if (!restaurantId) {
    return res.status(401).json({
      success: false,
      error: "No se pudo identificar el restaurante.",
    });
  }

  try {
    const { data: memberships, error: membersError } =
      await teamDb.listMembersByRestaurant(restaurantId);

    if (membersError) throw membersError;

    if (!memberships?.length) {
      return res.json({
        success: true,
        data: [],
      });
    }

    const userIds = Array.from(
      new Set(memberships.map((member) => member.user_id)),
    );

    const { data: profiles, error: profilesError } =
      await teamDb.getProfilesByIds(userIds);

    if (profilesError) throw profilesError;

    const profilesById = new Map(
      (profiles ?? []).map((profile) => [profile.id, profile]),
    );

    const members = memberships.map((member) => ({
      ...member,
      profile: profilesById.get(member.user_id) ?? null,
    }));

    return res.json({
      success: true,
      data: members,
    });
  } catch (error) {
    console.error("GET /team failed:", error);

    return res.status(500).json({
      success: false,
      error: "No se pudo cargar el equipo.",
    });
  }
});

// ─────────────────────────────────────────────
// GET /api/v1/team/invitations
// Listar invitaciones del restaurante (solo lectura)
// ─────────────────────────────────────────────

teamRouter.get("/invitations", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  if (!requirePermission(req, res, "team.view")) return;

  const restaurantId = getRestaurantId(req);

  if (!restaurantId) {
    return res.status(401).json({
      success: false,
      error: "No se pudo identificar el restaurante.",
    });
  }

  try {
    const nowMs = Date.now();
    const { data, error } =
      await teamDb.listInvitationsByRestaurant(restaurantId);

    if (error) throw error;

    const normalized = (data ?? []).map((item) => {
      const expiresAtMs = new Date(item.expires_at).getTime();
      const effectiveStatus =
        item.status === "pending" &&
        Number.isFinite(expiresAtMs) &&
        expiresAtMs <= nowMs
          ? "expired"
          : item.status;

      return {
        ...item,
        status: effectiveStatus,
      };
    });

    return res.json({
      success: true,
      data: normalized,
    });
  } catch (error) {
    console.error("GET /team/invitations failed:", error);

    return res.status(500).json({
      success: false,
      error: "No se pudieron cargar las invitaciones.",
    });
  }
});

// ─────────────────────────────────────────────
// POST /api/v1/team/invitations
// Crear invitación mediante enlace compartible (almacena únicamente token_hash)
// ─────────────────────────────────────────────

teamRouter.post(
  "/invitations",
  teamInvitationMutationLimiter,
  async (
    req: Request<Record<string, string>, unknown, CreateTeamInvitationBody>,
    res: Response,
  ) => {
    res.set("Cache-Control", "no-store");
    if (!requirePermission(req, res, "team.invite")) return;

    const restaurantId = getRestaurantId(req);
    const invitedBy = req.user?.id;

    if (!restaurantId || !invitedBy) {
      return res.status(401).json({
        success: false,
        error: "No se pudo identificar el restaurante o el usuario.",
      });
    }

    const body =
      req.body && typeof req.body === "object"
        ? (req.body as CreateTeamInvitationBody)
        : {};

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = normalizeEmail(body.email);
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const role = body.role;

    if (
      !name ||
      name.length > 120 ||
      !isValidEmail(email) ||
      phone.length > 40 ||
      !isAssignableRole(role)
    ) {
      return res.status(400).json({
        success: false,
        error: "Revisa el nombre, correo, teléfono y rol.",
      });
    }

    if (role === "admin" && req.userRole !== "owner") {
      return res.status(403).json({
        success: false,
        error: "Solo el propietario puede invitar administradores.",
      });
    }

    if (!process.env.FOOD360_ADMIN_URL) {
      return res.status(500).json({
        success: false,
        error: "El servicio de invitaciones no está configurado correctamente.",
      });
    }

    try {
      const now = new Date().toISOString();

      // 1. Verificar únicamente dentro de ESTE restaurante si ya es miembro activo.
      // Nunca se consulta globalmente profiles ni se revela si el correo existe en Food360.
      const { data: activeMembers, error: activeMembersError } =
        await teamDb.listActiveMemberUserIds(restaurantId);
      if (activeMembersError) throw activeMembersError;

      const activeUserIds = Array.from(
        new Set((activeMembers ?? []).map((member) => member.user_id)),
      );

      if (activeUserIds.length > 0) {
        const { data: memberProfiles, error: memberProfilesError } =
          await teamDb.getProfileEmailsByIds(activeUserIds);
        if (memberProfilesError) throw memberProfilesError;

        const alreadyActiveMember = (memberProfiles ?? []).some(
          (profile) => normalizeEmail(profile.email) === email,
        );

        if (alreadyActiveMember) {
          return res.status(409).json({
            success: false,
            error: "Esta persona ya pertenece a este restaurante.",
          });
        }
      }

      // 2. Evitar invitaciones pendientes duplicadas para el mismo correo en este restaurante.
      const { data: pending, error: pendingError } =
        await teamDb.findPendingInvitationByEmail(restaurantId, email, now);

      if (pendingError) throw pendingError;

      if (pending) {
        return res.status(409).json({
          success: false,
          error:
            "Ya hay una invitación pendiente para este correo. Puedes generar un nuevo enlace desde la lista de invitaciones.",
        });
      }

      // 3. Generar token criptográfico y persistir exclusivamente su hash SHA-256.
      const token = createInvitationToken();
      const tokenHash = hashInvitationToken(token);
      const inviteUrl = getInvitationUrl(token);

      const expiresAt = new Date(
        Date.now() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString();

      const { data: invitation, error: insertError } =
        await teamDb.createInvitation({
          restaurant_id: restaurantId,
          invited_by: invitedBy,
          email,
          full_name: name,
          phone: phone || null,
          role,
          token_hash: tokenHash,
          status: "pending",
          expires_at: expiresAt,
        });

      if (insertError) throw insertError;

      // 4. Devolver el enlace únicamente en esta respuesta de creación para compartirlo manualmente.
      return res.status(201).json({
        success: true,
        data: {
          invitationId: invitation.id,
          memberId: null,
          email,
          name,
          role,
          accountAlreadyExists: false,
          inviteUrl,
          expiresAt: invitation.expires_at,
          status: invitation.status,
        },
      });
    } catch (error) {
      console.error("POST /team/invitations failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo crear la invitación.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// POST /api/v1/team/invitations/:id/link
// Rotar token y devolver nuevo enlace compartible (invalida el enlace anterior)
// ─────────────────────────────────────────────

teamRouter.post(
  "/invitations/:id/link",
  teamInvitationMutationLimiter,
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (!requirePermission(req, res, "team.invite")) return;

    const restaurantId = getRestaurantId(req);
    const { id } = req.params;

    if (!restaurantId || !isUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "El restaurante o la invitación no son válidos.",
      });
    }

    if (!process.env.FOOD360_ADMIN_URL) {
      return res.status(500).json({
        success: false,
        error: "El servicio de invitaciones no está configurado correctamente.",
      });
    }

    try {
      const { data: invitation, error: lookupError } =
        await teamDb.findInvitationInRestaurant(id, restaurantId);

      if (lookupError) throw lookupError;

      if (!invitation) {
        return res.status(404).json({
          success: false,
          error: "No se encontró la invitación.",
        });
      }

      if (!canManageInvitationRole(req.userRole, invitation.role)) {
        return res.status(403).json({
          success: false,
          error: "No tienes permisos para gestionar esta invitación.",
        });
      }

      if (!["pending", "expired"].includes(invitation.status)) {
        return res.status(409).json({
          success: false,
          error: "Esta invitación ya no se puede renovar.",
        });
      }

      if (!isAssignableRole(invitation.role)) {
        return res.status(409).json({
          success: false,
          error: "El rol almacenado en la invitación no es válido.",
        });
      }

      const token = createInvitationToken();
      const tokenHash = hashInvitationToken(token);
      const inviteUrl = getInvitationUrl(token);

      const expiresAt = new Date(
        Date.now() + INVITATION_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString();

      const { data, error: updateError } =
        await teamDb.renewInvitationInRestaurant(id, restaurantId, {
          token_hash: tokenHash,
          expires_at: expiresAt,
          status: "pending",
          updated_at: new Date().toISOString(),
        });

      if (updateError) throw updateError;

      if (!data) {
        return res.status(409).json({
          success: false,
          error: "La invitación cambió de estado. Actualiza la lista.",
        });
      }

      return res.json({
        success: true,
        data: {
          invitationId: data.id,
          inviteUrl,
          expiresAt: data.expires_at,
          status: "pending" as const,
        },
      });
    } catch (error) {
      console.error("POST /team/invitations/:id/link failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo generar un nuevo enlace de invitación.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// POST /api/v1/team/invitations/:id/revoke
// Revocar invitación
// ─────────────────────────────────────────────

teamRouter.post(
  "/invitations/:id/revoke",
  teamInvitationMutationLimiter,
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (!requirePermission(req, res, "team.invite")) return;

    const restaurantId = getRestaurantId(req);
    const { id } = req.params;

    if (!restaurantId || !isUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "El restaurante o la invitación no son válidos.",
      });
    }

    try {
      const { data: invitation, error: lookupError } =
        await teamDb.findInvitationInRestaurant(id, restaurantId);

      if (lookupError) throw lookupError;

      if (!invitation) {
        return res.status(404).json({
          success: false,
          error: "No se encontró la invitación.",
        });
      }

      if (!canManageInvitationRole(req.userRole, invitation.role)) {
        return res.status(403).json({
          success: false,
          error: "No tienes permisos para revocar esta invitación.",
        });
      }

      const { data, error } = await teamDb.revokeInvitationInRestaurant(
        id,
        restaurantId,
        new Date().toISOString(),
      );

      if (error) throw error;

      if (!data) {
        return res.status(409).json({
          success: false,
          error: "La invitación no existe o ya no se puede revocar.",
        });
      }

      return res.json({
        success: true,
        data,
      });
    } catch (error) {
      console.error("POST /team/invitations/:id/revoke failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo revocar la invitación.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// PATCH /api/v1/team/:id/status
// Activar o desactivar un miembro (solo owner; no puede modificarse a sí mismo ni al owner)
// ─────────────────────────────────────────────

teamRouter.patch(
  "/:id/status",
  async (
    req: Request<{ id: string }, unknown, UpdateTeamMemberStatusBody>,
    res: Response,
  ) => {
    res.set("Cache-Control", "no-store");
    if (req.userRole !== "owner") {
      return res.status(403).json({
        success: false,
        error: "Solo el propietario puede cambiar el estado de los miembros.",
      });
    }

    const restaurantId = getRestaurantId(req);
    const { id } = req.params;
    const isActive =
      req.body && typeof req.body === "object" ? req.body.isActive : undefined;

    if (!restaurantId) {
      return res.status(401).json({
        success: false,
        error: "No se pudo identificar el restaurante.",
      });
    }

    if (!isUuid(id) || typeof isActive !== "boolean") {
      return res.status(400).json({
        success: false,
        error: "El identificador o el estado no es válido.",
      });
    }

    try {
      const { data: member, error: memberError } =
        await teamDb.findMemberInRestaurant(id, restaurantId);

      if (memberError) throw memberError;

      if (!member) {
        return res.status(404).json({
          success: false,
          error: "No se encontró el miembro en este restaurante.",
        });
      }

      if (member.role === "owner" || member.user_id === req.user.id) {
        return res.status(403).json({
          success: false,
          error: "No se puede modificar el estado del propietario ni tu propio acceso.",
        });
      }

      const { data, error: updateError } =
        await teamDb.updateMemberStatusInRestaurant(
          id,
          restaurantId,
          isActive,
          new Date().toISOString(),
        );

      if (updateError) throw updateError;

      if (!data) {
        return res.status(404).json({
          success: false,
          error: "No se pudo actualizar el miembro.",
        });
      }

      return res.json({
        success: true,
        data,
      });
    } catch (error) {
      console.error("PATCH /team/:id/status failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo actualizar el estado del miembro.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// PATCH /api/v1/team/:id/role
// Modificar el rol de un miembro (respeta jerarquía y prohíbe auto-cambio)
// ─────────────────────────────────────────────

teamRouter.patch(
  "/:id/role",
  async (
    req: Request<{ id: string }, unknown, UpdateTeamMemberRoleBody>,
    res: Response,
  ) => {
    res.set("Cache-Control", "no-store");
    if (!requirePermission(req, res, "team.update_role")) return;

    const restaurantId = getRestaurantId(req);
    const { id } = req.params;
    const role = req.body && typeof req.body === "object" ? req.body.role : undefined;

    if (!restaurantId) {
      return res.status(401).json({
        success: false,
        error: "No se pudo identificar el restaurante.",
      });
    }

    if (!isUuid(id) || !isAssignableRole(role)) {
      return res.status(400).json({
        success: false,
        error: "El identificador o el rol no es válido.",
      });
    }

    if (role === "admin" && req.userRole !== "owner") {
      return res.status(403).json({
        success: false,
        error: "Solo el propietario puede asignar el rol admin.",
      });
    }

    try {
      const { data: member, error: memberError } =
        await teamDb.findMemberInRestaurant(id, restaurantId);

      if (memberError) throw memberError;

      if (!member) {
        return res.status(404).json({
          success: false,
          error: "No se encontró el miembro en este restaurante.",
        });
      }

      if (member.user_id === req.user.id) {
        return res.status(403).json({
          success: false,
          error: "No puedes modificar tu propio rol.",
        });
      }

      if (member.role === "owner") {
        return res.status(403).json({
          success: false,
          error: "No se puede cambiar el rol del propietario.",
        });
      }

      if (member.role === "admin" && req.userRole !== "owner") {
        return res.status(403).json({
          success: false,
          error: "Solo el propietario puede modificar el rol de un administrador.",
        });
      }

      const { data, error: updateError } =
        await teamDb.updateMemberRoleInRestaurant(
          id,
          restaurantId,
          role,
          new Date().toISOString(),
        );

      if (updateError) throw updateError;

      if (!data) {
        return res.status(404).json({
          success: false,
          error: "No se pudo actualizar el rol del miembro.",
        });
      }

      return res.json({
        success: true,
        data,
      });
    } catch (error) {
      console.error("PATCH /team/:id/role failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo actualizar el rol del miembro.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// DELETE /api/v1/team/:id
// Eliminar pertenencia al restaurante (solo owner; no puede eliminarse a sí mismo ni al owner)
// ─────────────────────────────────────────────

teamRouter.delete(
  "/:id",
  async (req: Request<{ id: string }>, res: Response) => {
    res.set("Cache-Control", "no-store");
    if (!requirePermission(req, res, "team.remove")) return;

    const restaurantId = getRestaurantId(req);
    const { id } = req.params;

    if (!restaurantId) {
      return res.status(401).json({
        success: false,
        error: "No se pudo identificar el restaurante.",
      });
    }

    if (!isUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "El identificador del miembro no es válido.",
      });
    }

    try {
      const { data: member, error: memberError } =
        await teamDb.findMemberInRestaurant(id, restaurantId);

      if (memberError) throw memberError;

      if (!member) {
        return res.status(404).json({
          success: false,
          error: "No se encontró el miembro en este restaurante.",
        });
      }

      if (member.role === "owner" || member.user_id === req.user.id) {
        return res.status(403).json({
          success: false,
          error: "No se puede eliminar la pertenencia del propietario.",
        });
      }

      const { error: deleteError } = await teamDb.deleteMemberInRestaurant(
        id,
        restaurantId,
      );

      if (deleteError) throw deleteError;

      return res.json({
        success: true,
        data: { id },
      });
    } catch (error) {
      console.error("DELETE /team/:id failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo eliminar la pertenencia del miembro.",
      });
    }
  },
);
