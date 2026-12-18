process.env.SUPABASE_URL =
  process.env.SUPABASE_URL || "https://mock.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";
process.env.NEXT_PUBLIC_SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://mock.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "mock-anon-key";
process.env.FOOD360_ADMIN_URL = "https://admin.food360.test";

import { createHash } from "node:crypto";
import express, { type Express } from "express";
import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import supertest from "supertest";
import type { User } from "@supabase/supabase-js";

import { authMiddlewareDb, verifyAuth } from "../../auth.middleware.js";
import { superadminAuthDb } from "../middlewares/superadmin.middleware.js";
import { platformAuditDb } from "../lib/platform-audit.service.js";
import { superadminOwnerInvitationDb } from "../lib/superadmin-owner-invitations.service.js";
import {
  superadminRateLimiter,
  superadminRouter,
} from "../routes/superadmin.routes.js";
import {
  invitationAcceptRateLimiter,
  invitationValidateRateLimiter,
  teamInvitationAcceptDb,
  teamInvitationAcceptRouter,
} from "../routes/team-invitations-public.routes.js";
import { teamDb, teamRouter } from "../routes/team.routes.js";

const RESTAURANT_A = "11111111-1111-4111-8111-111111111111";
const RESTAURANT_B = "22222222-2222-4222-8222-222222222222";
const INVITATION_1 = "44444444-4444-4444-8444-444444444401";
const INVITATION_2 = "44444444-4444-4444-8444-444444444402";
const USER_SUPERADMIN = "33333333-3333-4333-8333-333333333301";
const USER_NORMAL_OWNER = "33333333-3333-4333-8333-333333333303";
const USER_INVITED_OWNER = "33333333-3333-4333-8333-333333333309";
const USER_OTHER = "33333333-3333-4333-8333-333333333310";

const FUTURE_ISO = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
const PAST_ISO = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
const NOW_ISO = new Date().toISOString();

function makeMockUser(id: string, email: string, fullName?: string): User {
  return {
    id,
    email,
    app_metadata: {},
    user_metadata: fullName ? { full_name: fullName } : {},
    aud: "authenticated",
    created_at: "2026-01-01T00:00:00.000Z",
  };
}

function sha256Hex(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function mockSuperadminSession() {
  jest.spyOn(superadminAuthDb, "getUserByToken").mockResolvedValue({
    user: makeMockUser(USER_SUPERADMIN, "platform@food360.com", "Platform Admin"),
    error: null,
  });
  jest.spyOn(superadminAuthDb, "findPlatformAdmin").mockResolvedValue({
    data: {
      user_id: USER_SUPERADMIN,
      role: "superadmin",
      is_active: true,
    },
    error: null,
  } as never);
}

function buildTestApp(): Express {
  const app = express();
  app.set("trust proxy", false);
  app.use(express.json());
  app.use("/api/v1/superadmin", superadminRouter);
  app.use("/api/v1/team/invitations/accept", teamInvitationAcceptRouter);
  app.use("/api/v1/team", verifyAuth, teamRouter);
  return app;
}

describe("Superadmin Fase 3 — Invitaciones y gestión de propietarios (platform_owner)", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    superadminRateLimiter.reset();
    invitationValidateRateLimiter.reset();
    invitationAcceptRateLimiter.reset();
    process.env.FOOD360_ADMIN_URL = "https://admin.food360.test";
  });

  // ─────────────────────────────────────────────
  // 1. Autorización estricta de Superadmin
  // ─────────────────────────────────────────────

  it("bloquea con 401 sin token y con 403 a usuarios normales (incluyendo owner local) en endpoints de owner-invitations", async () => {
    const app = buildTestApp();

    const unauthRes = await supertest(app).get(
      "/api/v1/superadmin/owner-invitations",
    );
    expect(unauthRes.status).toBe(401);

    jest.spyOn(superadminAuthDb, "getUserByToken").mockResolvedValue({
      user: makeMockUser(USER_NORMAL_OWNER, "local-owner@rest.com", "Local Owner"),
      error: null,
    });
    jest.spyOn(superadminAuthDb, "findPlatformAdmin").mockResolvedValue({
      data: null,
      error: null,
    } as never);

    const listRes = await supertest(app)
      .get("/api/v1/superadmin/owner-invitations")
      .set("Authorization", "Bearer local-owner-jwt");
    expect(listRes.status).toBe(403);

    const createRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations`)
      .set("Authorization", "Bearer local-owner-jwt")
      .send({ name: "Nuevo Dueño", email: "dueno@bistro.com" });
    expect(createRes.status).toBe(403);

    const revokeRes = await supertest(app)
      .post(
        `/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations/${INVITATION_1}/revoke`,
      )
      .set("Authorization", "Bearer local-owner-jwt");
    expect(revokeRes.status).toBe(403);
  });

  // ─────────────────────────────────────────────
  // 2. Creación de invitación de propietario + auditoría + enlace seguro
  // ─────────────────────────────────────────────

  it("crea invitación platform_owner con rol fijo owner, almacena solo token_hash, devuelve inviteUrl y audita sin secretos", async () => {
    const app = buildTestApp();
    mockSuperadminSession();

    jest
      .spyOn(superadminOwnerInvitationDb, "getRestaurantById")
      .mockResolvedValue({
        data: {
          id: RESTAURANT_A,
          name: "Bistró Central",
          slug: "bistro-central",
          status: "active",
        },
        error: null,
      } as never);

    jest
      .spyOn(superadminOwnerInvitationDb, "findActiveOwnerMembership")
      .mockResolvedValue({ data: null, error: null } as never);

    jest
      .spyOn(superadminOwnerInvitationDb, "findPendingOwnerInvitation")
      .mockResolvedValue({ data: null, error: null } as never);

    jest
      .spyOn(
        superadminOwnerInvitationDb,
        "findPendingInvitationByRestaurantAndEmail",
      )
      .mockResolvedValue({ data: null, error: null } as never);

    let capturedInsertPayload: Record<string, unknown> | null = null;
    jest
      .spyOn(superadminOwnerInvitationDb, "createOwnerInvitation")
      .mockImplementation(async (payload) => {
        capturedInsertPayload = payload as unknown as Record<string, unknown>;
        return {
          data: {
            id: INVITATION_1,
            restaurant_id: payload.restaurant_id,
            invited_by: payload.invited_by,
            email: payload.email,
            full_name: payload.full_name,
            phone: payload.phone,
            role: payload.role,
            invitation_scope: payload.invitation_scope,
            status: payload.status,
            expires_at: payload.expires_at,
            accepted_at: null,
            accepted_user_id: null,
            created_at: NOW_ISO,
            updated_at: NOW_ISO,
          },
          error: null,
        } as never;
      });

    const auditSpy = jest
      .spyOn(platformAuditDb, "insertAuditLog")
      .mockImplementation(async (payload) => ({
        data: {
          id: "audit-1",
          ...payload,
          created_at: NOW_ISO,
        },
        error: null,
      }) as never);

    // El cliente intenta manipular role, invitationScope y restaurantId en el body
    const res = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        name: "  María Propietaria  ",
        email: "  Maria.Owner@Bistro.com ",
        phone: "+58 412 0000000",
        role: "superadmin",
        invitationScope: "restaurant_team",
        invitation_scope: "restaurant_team",
        restaurantId: RESTAURANT_B,
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.invitation).toMatchObject({
      id: INVITATION_1,
      restaurantId: RESTAURANT_A,
      restaurantName: "Bistró Central",
      email: "maria.owner@bistro.com",
      fullName: "María Propietaria",
      role: "owner",
      invitationScope: "platform_owner",
      status: "pending",
    });
    expect(res.body.data.invitation.token_hash).toBeUndefined();

    // Enlace devuelto coincide con el hash almacenado en DB
    const inviteUrl: string = res.body.data.inviteUrl;
    expect(inviteUrl).toMatch(
      /^https:\/\/admin\.food360\.test\/invite\/[A-Za-z0-9_-]{32,}$/,
    );
    const rawToken = inviteUrl.split("/invite/")[1]!;

    expect(capturedInsertPayload).not.toBeNull();
    expect(capturedInsertPayload).toMatchObject({
      restaurant_id: RESTAURANT_A,
      invited_by: USER_SUPERADMIN,
      email: "maria.owner@bistro.com",
      full_name: "María Propietaria",
      role: "owner",
      invitation_scope: "platform_owner",
      status: "pending",
    });
    expect(capturedInsertPayload!["token_hash"]).toBe(sha256Hex(rawToken));
    expect(capturedInsertPayload!["token_hash"]).not.toBe(rawToken);

    // Auditoría registrada sin token, hash ni URL
    expect(auditSpy).toHaveBeenCalledTimes(1);
    const auditArg = auditSpy.mock.calls[0]![0];
    expect(auditArg.action).toBe("OWNER_INVITATION_CREATED");
    expect(auditArg.actor_user_id).toBe(USER_SUPERADMIN);
    expect(auditArg.restaurant_id).toBe(RESTAURANT_A);
    expect(auditArg.target_type).toBe("team_invitation");
    expect(auditArg.target_id).toBe(INVITATION_1);

    const serializedAudit = JSON.stringify(auditArg);
    expect(serializedAudit).not.toContain(rawToken);
    expect(serializedAudit).not.toContain(inviteUrl);
    expect(serializedAudit).not.toContain(sha256Hex(rawToken));
  });

  // ─────────────────────────────────────────────
  // 3. Validaciones de negocio en creación
  // ─────────────────────────────────────────────

  it("rechaza creación cuando el restaurante no existe (404), está suspendido (409), ya tiene owner (409) o hay invitación pendiente (409)", async () => {
    const app = buildTestApp();
    mockSuperadminSession();

    // Input inválido -> 400
    const badEmailRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ name: "Owner", email: "bad%email@test.com" });
    expect(badEmailRes.status).toBe(400);

    // Restaurante inexistente -> 404
    jest
      .spyOn(superadminOwnerInvitationDb, "getRestaurantById")
      .mockResolvedValueOnce({ data: null, error: null } as never);
    const notFoundRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ name: "Owner", email: "owner@test.com" });
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.code).toBe("RESTAURANT_NOT_FOUND");

    // Restaurante suspendido -> 409
    jest
      .spyOn(superadminOwnerInvitationDb, "getRestaurantById")
      .mockResolvedValueOnce({
        data: {
          id: RESTAURANT_A,
          name: "Suspendido",
          slug: "suspendido",
          status: "suspended",
        },
        error: null,
      } as never);
    const suspendedRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ name: "Owner", email: "owner@test.com" });
    expect(suspendedRes.status).toBe(409);
    expect(suspendedRes.body.code).toBe("RESTAURANT_SUSPENDED");

    // Ya tiene owner activo -> 409
    jest
      .spyOn(superadminOwnerInvitationDb, "getRestaurantById")
      .mockResolvedValue({
        data: {
          id: RESTAURANT_A,
          name: "Activo",
          slug: "activo",
          status: "active",
        },
        error: null,
      } as never);
    jest
      .spyOn(superadminOwnerInvitationDb, "findActiveOwnerMembership")
      .mockResolvedValueOnce({
        data: { id: "mem-1", user_id: USER_NORMAL_OWNER },
        error: null,
      } as never);
    const hasOwnerRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ name: "Owner", email: "owner@test.com" });
    expect(hasOwnerRes.status).toBe(409);
    expect(hasOwnerRes.body.code).toBe("OWNER_ALREADY_EXISTS");

    // Ya existe invitación pendiente de propietario -> 409
    jest
      .spyOn(superadminOwnerInvitationDb, "findActiveOwnerMembership")
      .mockResolvedValue({ data: null, error: null } as never);
    jest
      .spyOn(
        superadminOwnerInvitationDb,
        "findPendingInvitationByRestaurantAndEmail",
      )
      .mockResolvedValue({ data: null, error: null } as never);
    jest
      .spyOn(superadminOwnerInvitationDb, "findPendingOwnerInvitation")
      .mockResolvedValueOnce({
        data: { id: INVITATION_1, email: "other@test.com", expires_at: FUTURE_ISO },
        error: null,
      } as never);
    const duplicateOwnerInviteRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ name: "Owner", email: "owner@test.com" });
    expect(duplicateOwnerInviteRes.status).toBe(409);
    expect(duplicateOwnerInviteRes.body.code).toBe(
      "PENDING_OWNER_INVITATION_EXISTS",
    );

    // Ya existe invitación pendiente para ese email en el restaurante -> 409
    jest
      .spyOn(superadminOwnerInvitationDb, "findPendingOwnerInvitation")
      .mockResolvedValue({ data: null, error: null } as never);
    jest
      .spyOn(
        superadminOwnerInvitationDb,
        "findPendingInvitationByRestaurantAndEmail",
      )
      .mockResolvedValueOnce({
        data: { id: INVITATION_2, invitation_scope: "restaurant_team" },
        error: null,
      } as never);
    const duplicateEmailRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ name: "Owner", email: "owner@test.com" });
    expect(duplicateEmailRes.status).toBe(409);
    expect(duplicateEmailRes.body.code).toBe(
      "PENDING_INVITATION_EXISTS",
    );
  });

  // ─────────────────────────────────────────────
  // 4. Consultas de invitaciones (restaurante, pendientes globales, detalle)
  // ─────────────────────────────────────────────

  it("consulta invitaciones de un restaurante, pendientes globales y detalle individual sin exponer token_hash ni inviteUrl", async () => {
    const app = buildTestApp();
    mockSuperadminSession();

    const pendingRow = {
      id: INVITATION_1,
      restaurant_id: RESTAURANT_A,
      invited_by: USER_SUPERADMIN,
      email: "owner1@bistro.com",
      full_name: "Owner Uno",
      phone: null,
      role: "owner",
      invitation_scope: "platform_owner",
      status: "pending",
      expires_at: FUTURE_ISO,
      accepted_at: null,
      accepted_user_id: null,
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    };

    const expiredPendingRow = {
      ...pendingRow,
      id: INVITATION_2,
      email: "expired@bistro.com",
      expires_at: PAST_ISO,
    };

    jest
      .spyOn(superadminOwnerInvitationDb, "getRestaurantById")
      .mockResolvedValue({
        data: {
          id: RESTAURANT_A,
          name: "Bistró Central",
          slug: "bistro-central",
          status: "active",
        },
        error: null,
      } as never);

    jest
      .spyOn(superadminOwnerInvitationDb, "listOwnerInvitationsByRestaurant")
      .mockResolvedValue({
        data: [pendingRow, expiredPendingRow],
        error: null,
      } as never);

    const byRestRes = await supertest(app)
      .get(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations`)
      .set("Authorization", "Bearer superadmin-jwt");

    expect(byRestRes.status).toBe(200);
    expect(byRestRes.body.data).toHaveLength(2);
    expect(byRestRes.body.data[0].status).toBe("pending");
    expect(byRestRes.body.data[1].status).toBe("expired");
    expect(byRestRes.body.data[0].token_hash).toBeUndefined();
    expect(byRestRes.body.data[0].inviteUrl).toBeUndefined();

    // Global pending list
    const listPlatformSpy = jest
      .spyOn(superadminOwnerInvitationDb, "listPlatformOwnerInvitations")
      .mockResolvedValue({
        data: [pendingRow],
        count: 1,
        error: null,
      } as never);

    jest
      .spyOn(superadminOwnerInvitationDb, "getRestaurantsByIds")
      .mockResolvedValue({
        data: [
          {
            id: RESTAURANT_A,
            name: "Bistró Central",
            slug: "bistro-central",
            status: "active",
          },
        ],
        error: null,
      } as never);

    const globalRes = await supertest(app)
      .get("/api/v1/superadmin/owner-invitations")
      .set("Authorization", "Bearer superadmin-jwt");

    expect(globalRes.status).toBe(200);
    expect(listPlatformSpy).toHaveBeenCalledWith(
      expect.objectContaining({ status: "pending" }),
    );
    expect(globalRes.body.data.pagination.total).toBe(1);
    expect(globalRes.body.data.items[0]).toMatchObject({
      id: INVITATION_1,
      restaurantName: "Bistró Central",
      status: "pending",
    });

    // Filtro inválido -> 400
    const badStatusRes = await supertest(app)
      .get("/api/v1/superadmin/owner-invitations?status=unknown")
      .set("Authorization", "Bearer superadmin-jwt");
    expect(badStatusRes.status).toBe(400);

    // Detalle por ID
    jest
      .spyOn(superadminOwnerInvitationDb, "findOwnerInvitationById")
      .mockResolvedValueOnce({ data: pendingRow, error: null } as never);

    const detailRes = await supertest(app)
      .get(`/api/v1/superadmin/owner-invitations/${INVITATION_1}`)
      .set("Authorization", "Bearer superadmin-jwt");
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.id).toBe(INVITATION_1);
    expect(detailRes.body.data.invitationScope).toBe("platform_owner");
    expect(detailRes.body.data.inviteUrl).toBeUndefined();
  });

  // ─────────────────────────────────────────────
  // 5. Renovación de enlace y revocación + auditoría
  // ─────────────────────────────────────────────

  it("renueva enlace rotando token_hash y revoca invitaciones pendientes registrando auditoría", async () => {
    const app = buildTestApp();
    mockSuperadminSession();

    const baseRow = {
      id: INVITATION_1,
      restaurant_id: RESTAURANT_A,
      invited_by: USER_SUPERADMIN,
      email: "owner1@bistro.com",
      full_name: "Owner Uno",
      phone: null,
      role: "owner",
      invitation_scope: "platform_owner",
      status: "pending",
      expires_at: FUTURE_ISO,
      accepted_at: null,
      accepted_user_id: null,
      created_at: NOW_ISO,
      updated_at: NOW_ISO,
    };

    jest
      .spyOn(superadminOwnerInvitationDb, "getRestaurantById")
      .mockResolvedValue({
        data: {
          id: RESTAURANT_A,
          name: "Bistró Central",
          slug: "bistro-central",
          status: "active",
        },
        error: null,
      } as never);

    jest
      .spyOn(superadminOwnerInvitationDb, "findOwnerInvitationInRestaurant")
      .mockResolvedValue({ data: baseRow, error: null } as never);

    jest
      .spyOn(superadminOwnerInvitationDb, "findActiveOwnerMembership")
      .mockResolvedValue({ data: null, error: null } as never);

    let rotatedHash: string | null = null;
    jest
      .spyOn(superadminOwnerInvitationDb, "renewOwnerInvitationInRestaurant")
      .mockImplementation(async (_invId, _restId, patch) => {
        rotatedHash = patch.token_hash;
        return {
          data: {
            id: INVITATION_1,
            restaurant_id: RESTAURANT_A,
            expires_at: patch.expires_at,
            status: "pending",
          },
          error: null,
        } as never;
      });

    const auditSpy = jest
      .spyOn(platformAuditDb, "insertAuditLog")
      .mockImplementation(async (payload) => ({
        data: {
          id: "audit-1",
          ...payload,
          created_at: NOW_ISO,
        },
        error: null,
      }) as never);

    const renewRes = await supertest(app)
      .post(
        `/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations/${INVITATION_1}/link`,
      )
      .set("Authorization", "Bearer superadmin-jwt");

    expect(renewRes.status).toBe(200);
    const renewedUrl: string = renewRes.body.data.inviteUrl;
    const renewedToken = renewedUrl.split("/invite/")[1]!;
    expect(rotatedHash).toBe(sha256Hex(renewedToken));
    expect(auditSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "OWNER_INVITATION_RENEWED",
        restaurant_id: RESTAURANT_A,
        target_id: INVITATION_1,
      }),
    );
    expect(JSON.stringify(auditSpy.mock.calls[0]![0])).not.toContain(
      renewedToken,
    );

    // Revocación
    jest
      .spyOn(superadminOwnerInvitationDb, "revokeOwnerInvitationInRestaurant")
      .mockResolvedValue({
        data: { ...baseRow, status: "revoked" },
        error: null,
      } as never);

    const revokeRes = await supertest(app)
      .post(
        `/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations/${INVITATION_1}/revoke`,
      )
      .set("Authorization", "Bearer superadmin-jwt");

    expect(revokeRes.status).toBe(200);
    expect(revokeRes.body.data.status).toBe("revoked");
    expect(auditSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: "OWNER_INVITATION_REVOKED",
        restaurant_id: RESTAURANT_A,
        target_id: INVITATION_1,
      }),
    );

    // Revocar invitación ya aceptada -> 409
    jest
      .spyOn(superadminOwnerInvitationDb, "findOwnerInvitationInRestaurant")
      .mockResolvedValueOnce({
        data: { ...baseRow, status: "accepted" },
        error: null,
      } as never);

    const revokeAcceptedRes = await supertest(app)
      .post(
        `/api/v1/superadmin/restaurants/${RESTAURANT_A}/owner-invitations/${INVITATION_1}/revoke`,
      )
      .set("Authorization", "Bearer superadmin-jwt");

    expect(revokeAcceptedRes.status).toBe(409);
    expect(revokeAcceptedRes.body.code).toBe("INVITATION_NOT_REVOCABLE");
  });

  // ─────────────────────────────────────────────
  // 6. Aceptación de invitación platform_owner y protección de scopes
  // ─────────────────────────────────────────────

  it("valida y acepta invitación platform_owner asignando exclusivamente role owner en el restaurante indicado, con idempotencia y protección anti-escalada", async () => {
    const app = buildTestApp();
    const rawToken = "platform_owner_valid_token_1234567890abcdef";
    const tokenHash = sha256Hex(rawToken);

    const ownerInviteRecord = {
      id: INVITATION_1,
      restaurant_id: RESTAURANT_A,
      email: "owner@bistro.com",
      full_name: "Propietario Nuevo",
      phone: "+584121234567",
      role: "owner",
      invitation_scope: "platform_owner",
      status: "pending",
      expires_at: FUTURE_ISO,
      accepted_user_id: null,
      token_hash: tokenHash,
    };

    // 6a. Validate devuelve role=owner e invitationScope=platform_owner
    jest
      .spyOn(teamInvitationAcceptDb, "findByTokenHash")
      .mockResolvedValue({ data: ownerInviteRecord, error: null } as never);

    const validateRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/validate")
      .send({ token: rawToken });

    expect(validateRes.status).toBe(200);
    expect(validateRes.body.data).toMatchObject({
      email: "owner@bistro.com",
      name: "Propietario Nuevo",
      role: "owner",
      invitationScope: "platform_owner",
    });

    // 6b. Usuario autenticado con otro correo -> 403
    jest
      .spyOn(teamInvitationAcceptDb, "getAuthenticatedUser")
      .mockResolvedValueOnce({
        id: USER_OTHER,
        email: "attacker@evil.com",
        emailConfirmedAt: NOW_ISO,
      });

    const wrongUserRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer attacker-jwt")
      .send({ token: rawToken });
    expect(wrongUserRes.status).toBe(403);

    // 6c. Usuario autenticado con el correo invitado y verificado -> acepta y obtiene owner SOLO en RESTAURANT_A
    jest
      .spyOn(teamInvitationAcceptDb, "getAuthenticatedUser")
      .mockResolvedValue({
        id: USER_INVITED_OWNER,
        email: "owner@bistro.com",
        emailConfirmedAt: NOW_ISO,
      });

    jest
      .spyOn(teamInvitationAcceptDb, "claimPendingInvitation")
      .mockResolvedValue({ data: { id: INVITATION_1 }, error: null } as never);

    jest
      .spyOn(teamInvitationAcceptDb, "upsertProfile")
      .mockResolvedValue({ error: null } as never);

    jest
      .spyOn(teamInvitationAcceptDb, "findMembership")
      .mockResolvedValueOnce({ data: null, error: null } as never);

    const insertMembershipSpy = jest
      .spyOn(teamInvitationAcceptDb, "insertMembership")
      .mockResolvedValue({
        data: { id: "membership-owner-1", role: "owner" },
        error: null,
      } as never);

    const acceptRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer invited-owner-jwt")
      .send({ token: rawToken });

    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data).toEqual({
      email: "owner@bistro.com",
      name: "Propietario Nuevo",
      restaurantId: RESTAURANT_A,
      role: "owner",
      invitationScope: "platform_owner",
    });
    expect(insertMembershipSpy).toHaveBeenCalledWith({
      restaurant_id: RESTAURANT_A,
      user_id: USER_INVITED_OWNER,
      role: "owner",
      is_active: true,
    });

    // 6d. Reintento idempotente por el mismo usuario ya aceptado -> 200 alreadyAccepted: true
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValueOnce({
      data: {
        ...ownerInviteRecord,
        status: "accepted",
        accepted_user_id: USER_INVITED_OWNER,
      },
      error: null,
    } as never);
    jest.spyOn(teamInvitationAcceptDb, "findMembership").mockResolvedValueOnce({
      data: { id: "membership-owner-1", role: "owner", is_active: true },
      error: null,
    } as never);

    const retryRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer invited-owner-jwt")
      .send({ token: rawToken });
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.data).toMatchObject({
      restaurantId: RESTAURANT_A,
      role: "owner",
      invitationScope: "platform_owner",
      alreadyAccepted: true,
    });

    // 6e. Seguridad: una invitación restaurant_team con role='owner' es rechazada (400)
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValue({
      data: {
        ...ownerInviteRecord,
        invitation_scope: "restaurant_team",
        role: "owner",
      },
      error: null,
    } as never);

    const forgedValidateRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/validate")
      .send({ token: rawToken });
    expect(forgedValidateRes.status).toBe(400);

    const forgedAcceptRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer invited-owner-jwt")
      .send({ token: rawToken });
    expect(forgedAcceptRes.status).toBe(400);

    // 6f. Regresión: invitación restaurant_team normal (waiter) sigue funcionando
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValueOnce({
      data: {
        ...ownerInviteRecord,
        role: "waiter",
        invitation_scope: "restaurant_team",
      },
      error: null,
    } as never);

    const teamValidateRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/validate")
      .send({ token: rawToken });
    expect(teamValidateRes.status).toBe(200);
    expect(teamValidateRes.body.data).toMatchObject({
      role: "waiter",
      invitationScope: "restaurant_team",
    });
  });

  it("actualiza membresía existente en el mismo restaurante a owner al aceptar platform_owner sin duplicar (restaurant_id, user_id)", async () => {
    const app = buildTestApp();
    const rawToken = "platform_owner_upgrade_token_1234567890abcd";

    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValue({
      data: {
        id: INVITATION_2,
        restaurant_id: RESTAURANT_A,
        email: "existing.staff@bistro.com",
        full_name: "Staff Promovido",
        phone: null,
        role: "owner",
        invitation_scope: "platform_owner",
        status: "pending",
        expires_at: FUTURE_ISO,
        accepted_user_id: null,
        token_hash: sha256Hex(rawToken),
      },
      error: null,
    } as never);

    jest
      .spyOn(teamInvitationAcceptDb, "getAuthenticatedUser")
      .mockResolvedValue({
        id: USER_INVITED_OWNER,
        email: "existing.staff@bistro.com",
        emailConfirmedAt: NOW_ISO,
      });

    jest
      .spyOn(teamInvitationAcceptDb, "claimPendingInvitation")
      .mockResolvedValue({ data: { id: INVITATION_2 }, error: null } as never);

    jest
      .spyOn(teamInvitationAcceptDb, "upsertProfile")
      .mockResolvedValue({ error: null } as never);

    jest.spyOn(teamInvitationAcceptDb, "findMembership").mockResolvedValue({
      data: { id: "existing-mem-1", role: "admin", is_active: true },
      error: null,
    } as never);

    const updateMembershipSpy = jest
      .spyOn(teamInvitationAcceptDb, "updateMembership")
      .mockResolvedValue({
        data: { id: "existing-mem-1", role: "owner" },
        error: null,
      } as never);

    const insertMembershipSpy = jest.spyOn(
      teamInvitationAcceptDb,
      "insertMembership",
    );

    const res = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer existing-staff-jwt")
      .send({ token: rawToken });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      restaurantId: RESTAURANT_A,
      role: "owner",
      invitationScope: "platform_owner",
    });
    expect(insertMembershipSpy).not.toHaveBeenCalled();
    expect(updateMembershipSpy).toHaveBeenCalledWith(
      "existing-mem-1",
      RESTAURANT_A,
      expect.objectContaining({
        role: "owner",
        is_active: true,
      }),
    );
  });

  // ─────────────────────────────────────────────
  // 7. Aislamiento del panel de equipo del restaurante
  // ─────────────────────────────────────────────

  it("impide que el panel de equipo del restaurante revoque o renueve invitaciones de rol owner", async () => {
    const app = buildTestApp();

    jest.spyOn(authMiddlewareDb, "getAuthenticatedUser").mockResolvedValue({
      data: {
        user: makeMockUser(USER_NORMAL_OWNER, "owner@bistro.com", "Owner"),
      },
      error: null,
    } as never);
    jest
      .spyOn(authMiddlewareDb, "getProfileActiveRestaurantId")
      .mockResolvedValue({
        data: { active_restaurant_id: RESTAURANT_A },
        error: null,
      } as never);
    jest.spyOn(authMiddlewareDb, "listActiveMemberships").mockResolvedValue({
      data: [
        {
          id: "mem-owner",
          restaurant_id: RESTAURANT_A,
          role: "owner",
          is_active: true,
          created_at: NOW_ISO,
        },
      ],
      error: null,
    } as never);
    jest.spyOn(authMiddlewareDb, "getRestaurantStatus").mockResolvedValue({
      data: { id: RESTAURANT_A, status: "active" },
      error: null,
    } as never);

    jest.spyOn(teamDb, "findInvitationInRestaurant").mockResolvedValue({
      data: {
        id: INVITATION_1,
        restaurant_id: RESTAURANT_A,
        status: "pending",
        email: "newowner@bistro.com",
        full_name: "Nuevo Owner",
        role: "owner",
        expires_at: FUTURE_ISO,
      },
      error: null,
    } as never);

    const revokeRes = await supertest(app)
      .post(`/api/v1/team/invitations/${INVITATION_1}/revoke`)
      .set("Authorization", "Bearer local-owner-jwt");
    expect(revokeRes.status).toBe(403);

    const linkRes = await supertest(app)
      .post(`/api/v1/team/invitations/${INVITATION_1}/link`)
      .set("Authorization", "Bearer local-owner-jwt");
    expect(linkRes.status).toBe(403);
  });
});
