import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "@food360/database";
import { createRateLimiter, resolveClientIp } from "../lib/rate-limiter.js";

export const teamInvitationAcceptRouter: Router = Router();

interface AcceptInvitationBody {
  token?: unknown;
  password?: unknown;
}

interface AcceptExistingInvitationBody {
  token?: unknown;
}

interface ValidateInvitationBody {
  token?: unknown;
}

const TEAM_ASSIGNABLE_ROLES = ["admin", "chef", "waiter", "cashier"] as const;
type TeamAssignableRole = (typeof TEAM_ASSIGNABLE_ROLES)[number];
type AcceptedInvitationRole = TeamAssignableRole | "owner";
type InvitationScopeValue = "restaurant_team" | "platform_owner";

const INVITATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,256}$/;

export const invitationValidateRateLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 20,
  message:
    "Demasiados intentos de validación. Intenta nuevamente en unos minutos.",
  keyGenerator: (req) => `invite-validate:${resolveClientIp(req)}`,
});

export const invitationAcceptRateLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 10,
  message:
    "Demasiados intentos de aceptación. Intenta nuevamente en unos minutos.",
  keyGenerator: (req) => `invite-accept:${resolveClientIp(req)}`,
});

function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isValidToken(value: unknown): value is string {
  return typeof value === "string" && INVITATION_TOKEN_PATTERN.test(value.trim());
}

function resolveInvitationScope(
  value: string | null | undefined,
): InvitationScopeValue {
  return value === "platform_owner" ? "platform_owner" : "restaurant_team";
}

function isAllowedRoleForScope(
  role: string,
  scope: InvitationScopeValue,
): role is AcceptedInvitationRole {
  if (scope === "platform_owner") {
    return role === "owner";
  }
  return TEAM_ASSIGNABLE_ROLES.some((item) => item === role);
}

function isDuplicateAuthError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  const message = error.message.toLowerCase();

  return (
    message.includes("already registered") ||
    message.includes("already been registered") ||
    message.includes("already exists") ||
    message.includes("user already")
  );
}

export interface InvitationRecord {
  id: string;
  restaurant_id: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: string;
  invitation_scope?: string | null;
  status: string;
  expires_at: string;
  accepted_user_id: string | null;
  token_hash: string;
}

export interface AuthenticatedInviteUser {
  id: string;
  email: string | null;
  emailConfirmedAt: string | null;
}

export const teamInvitationAcceptDb = {
  findByTokenHash: async (tokenHash: string) =>
    supabaseAdmin
      .from("team_invitations")
      .select(
        "id, restaurant_id, email, full_name, phone, role, invitation_scope, status, expires_at, accepted_user_id, token_hash",
      )
      .eq("token_hash", tokenHash)
      .maybeSingle(),

  getAuthenticatedUser: async (
    accessToken: string,
  ): Promise<AuthenticatedInviteUser | null> => {
    const { data, error } = await supabaseAdmin.auth.getUser(accessToken);
    if (error || !data.user) return null;
    return {
      id: data.user.id,
      email: data.user.email ?? null,
      emailConfirmedAt: data.user.email_confirmed_at ?? null,
    };
  },

  /**
   * Registro seguro para cuentas nuevas SIN `email_confirm: true`.
   * Utiliza `auth.signUp` con `emailRedirectTo` para que Supabase envíe
   * el correo de verificación y no permita saltar la confirmación de correo.
   */
  signUpInvitedUser: async (params: {
    email: string;
    password: string;
    fullName: string;
    phone: string | null;
    emailRedirectTo?: string;
  }): Promise<{
    alreadyRegistered: boolean;
    error: Error | null;
  }> => {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseAnonKey) {
      return {
        alreadyRegistered: false,
        error: new Error("Configuración de autenticación incompleta."),
      };
    }

    const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const { data, error } = await anonClient.auth.signUp({
      email: params.email,
      password: params.password,
      options: {
        emailRedirectTo: params.emailRedirectTo,
        data: {
          full_name: params.fullName,
          phone: params.phone,
        },
      },
    });

    if (error) {
      if (isDuplicateAuthError(error)) {
        return { alreadyRegistered: true, error: null };
      }
      return { alreadyRegistered: false, error };
    }

    // Supabase devuelve identities vacío cuando el correo ya está registrado
    // con confirmación activada para evitar enumeración directa.
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return { alreadyRegistered: true, error: null };
    }

    return { alreadyRegistered: false, error: null };
  },

  /**
   * Claim condicional optimista sobre la invitación pendiente mediante UPDATE
   * con filtro `status = 'pending'`. Solo una solicitud concurrente puede ganar
   * el claim; no constituye una transacción PostgreSQL multi-sentencia (la
   * escritura de perfil/membresía utiliza rollback compensatorio en caso de error).
   */
  claimPendingInvitation: async (params: {
    invitationId: string;
    restaurantId: string;
    tokenHash: string;
    userId: string;
    nowIso: string;
  }) =>
    supabaseAdmin
      .from("team_invitations")
      .update({
        status: "accepted",
        accepted_at: params.nowIso,
        accepted_user_id: params.userId,
        updated_at: params.nowIso,
      })
      .eq("id", params.invitationId)
      .eq("restaurant_id", params.restaurantId)
      .eq("token_hash", params.tokenHash)
      .eq("status", "pending")
      .gt("expires_at", params.nowIso)
      .select("id")
      .maybeSingle(),

  revertClaimedInvitation: async (params: {
    invitationId: string;
    restaurantId: string;
    userId: string;
    nowIso: string;
  }) =>
    supabaseAdmin
      .from("team_invitations")
      .update({
        status: "pending",
        accepted_at: null,
        accepted_user_id: null,
        updated_at: params.nowIso,
      })
      .eq("id", params.invitationId)
      .eq("restaurant_id", params.restaurantId)
      .eq("status", "accepted")
      .eq("accepted_user_id", params.userId),

  upsertProfile: async (params: {
    id: string;
    email: string;
    full_name: string;
    phone: string | null;
  }) =>
    supabaseAdmin.from("profiles").upsert(params, { onConflict: "id" }),

  findMembership: async (restaurantId: string, userId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .select("id, role, is_active")
      .eq("restaurant_id", restaurantId)
      .eq("user_id", userId)
      .maybeSingle(),

  updateMembership: async (
    membershipId: string,
    restaurantId: string,
    patch: { role?: string; is_active: boolean; updated_at: string },
  ) =>
    supabaseAdmin
      .from("restaurant_members")
      .update(patch)
      .eq("id", membershipId)
      .eq("restaurant_id", restaurantId)
      .select("id, role")
      .single(),

  insertMembership: async (payload: {
    restaurant_id: string;
    user_id: string;
    role: AcceptedInvitationRole;
    is_active: true;
  }) =>
    supabaseAdmin
      .from("restaurant_members")
      .insert(payload)
      .select("id, role")
      .single(),
};

// ─────────────────────────────────────────────
// POST /api/v1/team/invitations/accept/validate
// Validar enlace de invitación (solo lectura, sin mutaciones)
// ─────────────────────────────────────────────

teamInvitationAcceptRouter.post(
  "/validate",
  invitationValidateRateLimiter,
  async (
    req: Request<Record<string, string>, unknown, ValidateInvitationBody>,
    res: Response,
  ) => {
    res.set("Cache-Control", "no-store");

    const rawToken =
      req.body && typeof req.body === "object" ? req.body.token : undefined;

    if (!isValidToken(rawToken)) {
      return res.status(400).json({
        success: false,
        error: "El enlace de invitación no es válido.",
      });
    }

    const token = rawToken.trim();

    try {
      const { data: invitation, error } =
        await teamInvitationAcceptDb.findByTokenHash(hashInvitationToken(token));
      if (error) throw error;

      const record = invitation as InvitationRecord | null;

      if (!record) {
        return res.status(410).json({
          success: false,
          error: "El enlace de invitación no es válido o ya no está disponible.",
        });
      }

      if (record.status === "revoked") {
        return res.status(410).json({
          success: false,
          error:
            "Esta invitación fue revocada. Solicita un enlace nuevo al administrador.",
        });
      }

      if (record.status === "accepted") {
        return res.status(410).json({
          success: false,
          error: "Esta invitación ya fue utilizada.",
        });
      }

      if (
        record.status !== "pending" ||
        new Date(record.expires_at).getTime() <= Date.now()
      ) {
        return res.status(410).json({
          success: false,
          error: "La invitación ha caducado. Solicita un enlace nuevo.",
        });
      }

      const scope = resolveInvitationScope(record.invitation_scope);
      if (!isAllowedRoleForScope(record.role, scope)) {
        return res.status(400).json({
          success: false,
          error: "El rol de la invitación no es válido.",
        });
      }

      return res.json({
        success: true,
        data: {
          email: record.email,
          name: record.full_name,
          role: record.role,
          invitationScope: scope,
          expiresAt: record.expires_at,
        },
      });
    } catch (error) {
      console.error("POST /team/invitations/accept/validate failed:", error);
      return res.status(500).json({
        success: false,
        error: "No se pudo validar la invitación. Inténtalo de nuevo.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// POST /api/v1/team/invitations/accept/existing
// Aceptación explícita con sesión autenticada y correo verificado
// (cubre cuentas existentes y cuentas nuevas ya verificadas por correo)
// ─────────────────────────────────────────────

teamInvitationAcceptRouter.post(
  "/existing",
  invitationAcceptRateLimiter,
  async (
    req: Request<Record<string, string>, unknown, AcceptExistingInvitationBody>,
    res: Response,
  ) => {
    res.set("Cache-Control", "no-store");

    const authorization = req.headers.authorization;
    const accessToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();

    if (!accessToken) {
      return res.status(401).json({
        success: false,
        error: "Debes iniciar sesión para aceptar esta invitación.",
      });
    }

    const rawToken =
      req.body && typeof req.body === "object" ? req.body.token : undefined;

    if (!isValidToken(rawToken)) {
      return res.status(400).json({
        success: false,
        error: "El enlace de invitación no es válido.",
      });
    }

    const token = rawToken.trim();
    const tokenHash = hashInvitationToken(token);

    let claimedInvitation = false;
    let claimedInvitationId: string | null = null;
    let claimedRestaurantId: string | null = null;
    let claimedUserId: string | null = null;

    try {
      const sessionUser =
        await teamInvitationAcceptDb.getAuthenticatedUser(accessToken);

      if (!sessionUser) {
        return res.status(401).json({
          success: false,
          error: "Tu sesión no es válida o ha expirado. Inicia sesión nuevamente.",
        });
      }

      if (!sessionUser.emailConfirmedAt) {
        return res.status(403).json({
          success: false,
          error:
            "Debes verificar tu correo electrónico antes de aceptar la invitación.",
        });
      }

      const sessionEmail = normalizeEmail(sessionUser.email);

      const { data: rawInvitation, error: lookupError } =
        await teamInvitationAcceptDb.findByTokenHash(tokenHash);
      if (lookupError) throw lookupError;

      const invitation = rawInvitation as InvitationRecord | null;

      if (!invitation) {
        return res.status(400).json({
          success: false,
          error: "El enlace es inválido o ya no está disponible.",
        });
      }

      const invitationEmail = normalizeEmail(invitation.email);
      if (!sessionEmail || sessionEmail !== invitationEmail) {
        return res.status(403).json({
          success: false,
          error:
            "Debes iniciar sesión con el correo destinatario de la invitación.",
        });
      }

      const scope = resolveInvitationScope(invitation.invitation_scope);
      if (!isAllowedRoleForScope(invitation.role, scope)) {
        return res.status(400).json({
          success: false,
          error: "El rol de la invitación no es válido.",
        });
      }

      // Idempotencia para reintentos del mismo usuario ya aceptado
      if (invitation.status === "accepted") {
        if (invitation.accepted_user_id === sessionUser.id) {
          const { data: existingMembership, error: memberCheckError } =
            await teamInvitationAcceptDb.findMembership(
              invitation.restaurant_id,
              sessionUser.id,
            );
          if (memberCheckError) throw memberCheckError;

          if (existingMembership?.is_active) {
            return res.status(200).json({
              success: true,
              data: {
                email: invitationEmail,
                name: invitation.full_name,
                restaurantId: invitation.restaurant_id,
                role:
                  scope === "platform_owner"
                    ? "owner"
                    : existingMembership.role === "owner"
                      ? invitation.role
                      : existingMembership.role,
                invitationScope: scope,
                alreadyAccepted: true,
              },
            });
          }
        }

        return res.status(410).json({
          success: false,
          error: "Esta invitación ya fue utilizada.",
        });
      }

      if (invitation.status === "revoked") {
        return res.status(410).json({
          success: false,
          error: "Esta invitación fue revocada.",
        });
      }

      const nowIso = new Date().toISOString();
      if (
        invitation.status !== "pending" ||
        new Date(invitation.expires_at).getTime() <= Date.now()
      ) {
        return res.status(410).json({
          success: false,
          error: "La invitación ha caducado. Solicita un enlace nuevo.",
        });
      }

      // 1. Claim condicional sobre la invitación ANTES de escribir la membresía.
      // Evita que dos solicitudes concurrentes consuman el mismo token; si falla
      // un paso posterior se ejecuta rollback compensatorio (no es transacción SQL).
      const { data: claimed, error: claimError } =
        await teamInvitationAcceptDb.claimPendingInvitation({
          invitationId: invitation.id,
          restaurantId: invitation.restaurant_id,
          tokenHash,
          userId: sessionUser.id,
          nowIso,
        });

      if (claimError) throw claimError;

      if (!claimed) {
        const { data: refreshed } =
          await teamInvitationAcceptDb.findByTokenHash(tokenHash);
        const latest = refreshed as InvitationRecord | null;

        if (
          latest?.status === "accepted" &&
          latest.accepted_user_id === sessionUser.id
        ) {
          const { data: existingMembership, error: memberCheckError } =
            await teamInvitationAcceptDb.findMembership(
              invitation.restaurant_id,
              sessionUser.id,
            );
          if (memberCheckError) throw memberCheckError;

          if (existingMembership?.is_active) {
            return res.status(200).json({
              success: true,
              data: {
                email: invitationEmail,
                name: invitation.full_name,
                restaurantId: invitation.restaurant_id,
                role:
                  scope === "platform_owner"
                    ? "owner"
                    : existingMembership.role === "owner"
                      ? invitation.role
                      : existingMembership.role,
                invitationScope: scope,
                alreadyAccepted: true,
              },
            });
          }
        }

        return res.status(409).json({
          success: false,
          error: "Esta invitación ya fue utilizada o cambió de estado.",
        });
      }

      claimedInvitation = true;
      claimedInvitationId = invitation.id;
      claimedRestaurantId = invitation.restaurant_id;
      claimedUserId = sessionUser.id;

      // 2. Asegurar perfil del usuario autenticado.
      const { error: profileError } = await teamInvitationAcceptDb.upsertProfile({
        id: sessionUser.id,
        email: invitationEmail,
        full_name: invitation.full_name,
        phone: invitation.phone,
      });
      if (profileError) throw profileError;

      // 3. Crear o reactivar membresía en ESTE restaurante únicamente,
      // sin duplicar (restaurant_id, user_id) ni degradar a un propietario existente
      // ni alterar permisos en otros restaurantes.
      const { data: existingMembership, error: membershipLookupError } =
        await teamInvitationAcceptDb.findMembership(
          invitation.restaurant_id,
          sessionUser.id,
        );
      if (membershipLookupError) throw membershipLookupError;

      let effectiveRole: AcceptedInvitationRole = invitation.role;
      if (existingMembership) {
        const nextRole: AcceptedInvitationRole =
          scope === "platform_owner"
            ? "owner"
            : existingMembership.role === "owner"
              ? "owner"
              : invitation.role;
        const { error: updateMembershipError } =
          await teamInvitationAcceptDb.updateMembership(
            existingMembership.id,
            invitation.restaurant_id,
            {
              role: nextRole,
              is_active: true,
              updated_at: nowIso,
            },
          );
        if (updateMembershipError) throw updateMembershipError;
        effectiveRole = nextRole;
      } else {
        const { error: insertMembershipError } =
          await teamInvitationAcceptDb.insertMembership({
            restaurant_id: invitation.restaurant_id,
            user_id: sessionUser.id,
            role: invitation.role,
            is_active: true,
          });
        if (insertMembershipError) throw insertMembershipError;
      }

      return res.status(200).json({
        success: true,
        data: {
          email: invitationEmail,
          name: invitation.full_name,
          restaurantId: invitation.restaurant_id,
          role: effectiveRole,
          invitationScope: scope,
        },
      });
    } catch (error) {
      console.error("POST /team/invitations/accept/existing failed:", error);

      if (
        claimedInvitation &&
        claimedInvitationId &&
        claimedRestaurantId &&
        claimedUserId
      ) {
        await teamInvitationAcceptDb
          .revertClaimedInvitation({
            invitationId: claimedInvitationId,
            restaurantId: claimedRestaurantId,
            userId: claimedUserId,
            nowIso: new Date().toISOString(),
          })
          .catch((rollbackError) => {
            console.error(
              "Could not roll back claimed invitation:",
              rollbackError,
            );
          });
      }

      return res.status(500).json({
        success: false,
        error: "No se pudo completar la aceptación de la invitación.",
      });
    }
  },
);

// ─────────────────────────────────────────────
// POST /api/v1/team/invitations/accept
// Registro de usuario nuevo SIN saltar la verificación de correo (`email_confirm: true` eliminado).
// No crea membresía ni consume la invitación hasta completar verificación + POST /existing.
// ─────────────────────────────────────────────

teamInvitationAcceptRouter.post(
  "/",
  invitationAcceptRateLimiter,
  async (
    req: Request<Record<string, string>, unknown, AcceptInvitationBody>,
    res: Response,
  ) => {
    res.set("Cache-Control", "no-store");

    const rawToken =
      req.body && typeof req.body === "object" ? req.body.token : undefined;
    const password =
      req.body && typeof req.body === "object" && typeof req.body.password === "string"
        ? req.body.password
        : "";

    if (!isValidToken(rawToken)) {
      return res.status(400).json({
        success: false,
        error: "El enlace de invitación no es válido.",
      });
    }

    if (password.length < 10 || password.length > 128) {
      return res.status(400).json({
        success: false,
        error: "La contraseña debe tener entre 10 y 128 caracteres.",
      });
    }

    const token = rawToken.trim();

    try {
      const tokenHash = hashInvitationToken(token);

      const { data: rawInvitation, error: lookupError } =
        await teamInvitationAcceptDb.findByTokenHash(tokenHash);

      if (lookupError) throw lookupError;

      const invitation = rawInvitation as InvitationRecord | null;

      if (!invitation) {
        return res.status(400).json({
          success: false,
          error: "El enlace es inválido o ya no está disponible.",
        });
      }

      if (invitation.status === "revoked") {
        return res.status(410).json({
          success: false,
          error: "Esta invitación fue revocada.",
        });
      }

      if (invitation.status === "accepted") {
        return res.status(410).json({
          success: false,
          error: "Esta invitación ya fue utilizada.",
        });
      }

      if (
        invitation.status !== "pending" ||
        new Date(invitation.expires_at).getTime() <= Date.now()
      ) {
        return res.status(410).json({
          success: false,
          error: "La invitación ha caducado. Solicita un enlace nuevo.",
        });
      }

      const scope = resolveInvitationScope(invitation.invitation_scope);
      if (!isAllowedRoleForScope(invitation.role, scope)) {
        return res.status(400).json({
          success: false,
          error: "El rol de la invitación no es válido.",
        });
      }

      const adminBaseUrl = process.env.FOOD360_ADMIN_URL?.replace(/\/+$/, "");
      const emailRedirectTo = adminBaseUrl
        ? `${adminBaseUrl}/invite/${encodeURIComponent(token)}`
        : undefined;

      const signUpResult = await teamInvitationAcceptDb.signUpInvitedUser({
        email: normalizeEmail(invitation.email),
        password,
        fullName: invitation.full_name,
        phone: invitation.phone,
        emailRedirectTo,
      });

      if (signUpResult.alreadyRegistered) {
        return res.status(409).json({
          success: false,
          error:
            "Ya existe una cuenta con este correo. Inicia sesión con esa cuenta para aceptar la invitación.",
        });
      }

      if (signUpResult.error) {
        throw signUpResult.error;
      }

      return res.status(202).json({
        success: true,
        data: {
          email: normalizeEmail(invitation.email),
          name: invitation.full_name,
          restaurantId: null,
          role: invitation.role,
          requiresEmailVerification: true,
        },
      });
    } catch (error) {
      console.error("POST /team/invitations/accept failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo completar el registro de la invitación.",
      });
    }
  },
);
