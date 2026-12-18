process.env.SUPABASE_URL =
  process.env.SUPABASE_URL || "https://mock.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";
process.env.FOOD360_ADMIN_URL =
  process.env.FOOD360_ADMIN_URL || "https://admin.food360.test";

import { createHash } from "node:crypto";
import express, { type Express } from "express";
import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import supertest from "supertest";
import type { AppRole } from "@food360/types";

import {
  teamDb,
  teamInvitationMutationLimiter,
  teamRouter,
} from "../routes/team.routes.js";
import {
  invitationAcceptRateLimiter,
  invitationValidateRateLimiter,
  teamInvitationAcceptDb,
  teamInvitationAcceptRouter,
} from "../routes/team-invitations-public.routes.js";
import {
  notificationsRouter,
  notificationsRoutesDb,
  staffPushRateLimiter,
} from "../routes/notifications.routes.js";
import {
  internalCronRateLimiter,
  internalNotificationsRouter,
} from "../routes/internal-notifications.routes.js";
import {
  notificationsDb,
  processSingleNotificationEvent,
  type OutboxEventRow,
} from "../lib/notifications.service.js";
import {
  sendWebPushNotification,
  validatePushEndpointDestination,
  validatePushSubscriptionInput,
  webPushDns,
  webPushTransport,
} from "../lib/web-push.js";
import { createRateLimiter } from "../lib/rate-limiter.js";
import { uploadsRateLimiter, uploadsRouter } from "../routes/uploads.routes.js";
import { ordersRouter } from "../routes/orders.routes.js";

const RESTAURANT_A = "11111111-1111-4111-8111-111111111111";
const USER_OWNER = "33333333-3333-4333-8333-333333333301";
const USER_ADMIN = "33333333-3333-4333-8333-333333333302";
const USER_CHEF = "33333333-3333-4333-8333-333333333303";
const USER_INVITED = "33333333-3333-4333-8333-333333333304";
const USER_OTHER = "33333333-3333-4333-8333-333333333305";

const MEMBER_ADMIN_ID = "44444444-4444-4444-8444-444444444401";
const MEMBER_OWNER_ID = "44444444-4444-4444-8444-444444444402";
const MEMBER_WAITER_ID = "44444444-4444-4444-8444-444444444403";
const INVITE_ID = "55555555-5555-4555-8555-555555555501";
const INVITE_FOREIGN_ID = "55555555-5555-4555-8555-555555555502";
const ORDER_ID = "66666666-6666-4666-8666-666666666601";
const PROD_1 = "77777777-7777-4777-8777-777777777701";

const VALID_TOKEN = "a".repeat(43);

function buildAuthedApp(ctx: {
  userId: string;
  restaurantId: string;
  userRole: AppRole;
}): Express {
  const app = express();
  app.set("trust proxy", false);
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = {
      id: ctx.userId,
      app_metadata: {},
      user_metadata: {},
      aud: "authenticated",
      created_at: "2026-01-01T00:00:00.000Z",
    };
    req.restaurantId = ctx.restaurantId;
    req.userRole = ctx.userRole;
    next();
  });
  app.use("/api/v1/team", teamRouter);
  app.use("/api/v1/notifications", notificationsRouter);
  app.use("/api/v1/uploads", uploadsRouter);
  app.use("/api/v1/orders", ordersRouter);
  return app;
}

function buildPublicApp(): Express {
  const app = express();
  app.set("trust proxy", false);
  app.use(express.json());
  app.use("/api/v1/team/invitations/accept", teamInvitationAcceptRouter);
  app.use("/api/v1/internal/notifications", internalNotificationsRouter);
  return app;
}

describe("Bloque 1 & 2 — Invitaciones seguras, cuentas y jerarquía de roles", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    teamInvitationMutationLimiter.reset();
    invitationValidateRateLimiter.reset();
    invitationAcceptRateLimiter.reset();
  });

  it("genera enlace compartible de alta entropía, persiste solo token_hash, ignora restaurant_id del cliente, rota token en /link y no expone secretos en GET", async () => {
    jest.spyOn(teamDb, "listActiveMemberUserIds").mockResolvedValue({
      data: [],
      error: null,
    } as never);
    jest.spyOn(teamDb, "findPendingInvitationByEmail").mockResolvedValue({
      data: null,
      error: null,
    } as never);

    let persistedPayload: Record<string, unknown> | null = null;
    jest.spyOn(teamDb, "createInvitation").mockImplementation(async (payload) => {
      persistedPayload = payload;
      return {
        data: {
          id: INVITE_ID,
          created_at: new Date().toISOString(),
          expires_at: payload.expires_at,
          status: "pending",
        },
        error: null,
      } as never;
    });

    const app = buildAuthedApp({
      userId: USER_OWNER,
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    const res = await supertest(app).post("/api/v1/team/invitations").send({
      name: "Usuario Existente",
      email: "  EXISTENTE@Example.com ",
      phone: "04141234567",
      role: "waiter",
      restaurant_id: "99999999-9999-4999-8999-999999999999",
      restaurantId: "99999999-9999-4999-8999-999999999999",
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(typeof res.body.data.inviteUrl).toBe("string");
    expect(res.body.data.inviteUrl).toMatch(
      /^https:\/\/admin\.food360\.test\/invite\/[A-Za-z0-9_-]{43}$/,
    );
    expect(res.body.data.emailSent).toBeUndefined();
    expect(res.body.data.accountAlreadyExists).toBe(false);
    expect(res.body.data.status).toBe("pending");
    expect(res.body.data.memberId).toBeNull();
    expect(res.headers["cache-control"]).toBe("no-store");

    const generatedToken = (res.body.data.inviteUrl as string).split("/invite/")[1]!;
    const expectedHash = createHash("sha256").update(generatedToken).digest("hex");
    expect(persistedPayload).not.toBeNull();
    expect(persistedPayload!["token_hash"]).toBe(expectedHash);
    expect(persistedPayload!["restaurant_id"]).toBe(RESTAURANT_A);

    // GET /invitations no expone token ni hash ni inviteUrl
    jest.spyOn(teamDb, "listInvitationsByRestaurant").mockResolvedValue({
      data: [
        {
          id: INVITE_ID,
          restaurant_id: RESTAURANT_A,
          email: "existente@example.com",
          full_name: "Usuario Existente",
          phone: "04141234567",
          role: "waiter",
          status: "pending",
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
          accepted_at: null,
          accepted_user_id: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
      error: null,
    } as never);

    const listRes = await supertest(app).get("/api/v1/team/invitations");
    expect(listRes.status).toBe(200);
    expect(listRes.body.data[0].token_hash).toBeUndefined();
    expect(listRes.body.data[0].inviteUrl).toBeUndefined();

    // POST /invitations/:id/link rota el hash y devuelve un nuevo enlace no nulo
    let renewedHash = "";
    jest.spyOn(teamDb, "findInvitationInRestaurant").mockResolvedValue({
      data: {
        id: INVITE_ID,
        restaurant_id: RESTAURANT_A,
        status: "pending",
        email: "existente@example.com",
        full_name: "Usuario Existente",
        role: "waiter",
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
      },
      error: null,
    } as never);
    jest
      .spyOn(teamDb, "renewInvitationInRestaurant")
      .mockImplementation(async (_id, _rid, patch) => {
        renewedHash = patch.token_hash;
        return {
          data: {
            id: INVITE_ID,
            expires_at: patch.expires_at,
            status: "pending",
          },
          error: null,
        } as never;
      });

    const renewRes = await supertest(app).post(
      `/api/v1/team/invitations/${INVITE_ID}/link`,
    );
    expect(renewRes.status).toBe(200);
    expect(renewRes.body.data.inviteUrl).toMatch(
      /^https:\/\/admin\.food360\.test\/invite\/[A-Za-z0-9_-]{43}$/,
    );
    expect(renewRes.body.data.inviteUrl).not.toBe(res.body.data.inviteUrl);
    const renewedToken = (renewRes.body.data.inviteUrl as string).split("/invite/")[1]!;
    expect(renewedHash).toBe(
      createHash("sha256").update(renewedToken).digest("hex"),
    );
    expect(renewedHash).not.toBe(expectedHash);
  });

  it("valida enlaces en /validate distinguiendo estado válido, expirado, revocado y ya utilizado sin exponer hash", async () => {
    const app = buildPublicApp();
    const baseInvite = {
      id: INVITE_ID,
      restaurant_id: RESTAURANT_A,
      email: "invitado@example.com",
      full_name: "Invitado Real",
      phone: null,
      role: "waiter",
      status: "pending",
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      accepted_user_id: null,
      token_hash: createHash("sha256").update(VALID_TOKEN).digest("hex"),
    };

    // Válida
    jest
      .spyOn(teamInvitationAcceptDb, "findByTokenHash")
      .mockResolvedValue({ data: baseInvite, error: null } as never);
    const okRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/validate")
      .send({ token: VALID_TOKEN });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data).toEqual({
      email: "invitado@example.com",
      name: "Invitado Real",
      role: "waiter",
      invitationScope: "restaurant_team",
      expiresAt: baseInvite.expires_at,
    });
    expect(okRes.body.data.token_hash).toBeUndefined();
    expect(okRes.body.data.restaurant_id).toBeUndefined();

    // Expirada
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValue({
      data: { ...baseInvite, expires_at: new Date(Date.now() - 1000).toISOString() },
      error: null,
    } as never);
    const expRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/validate")
      .send({ token: VALID_TOKEN });
    expect(expRes.status).toBe(410);
    expect(expRes.body.error).toMatch(/caducado/i);

    // Revocada
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValue({
      data: { ...baseInvite, status: "revoked" },
      error: null,
    } as never);
    const revRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/validate")
      .send({ token: VALID_TOKEN });
    expect(revRes.status).toBe(410);
    expect(revRes.body.error).toMatch(/revocada/i);

    // Ya utilizada
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValue({
      data: { ...baseInvite, status: "accepted", accepted_user_id: USER_INVITED },
      error: null,
    } as never);
    const usedRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/validate")
      .send({ token: VALID_TOKEN });
    expect(usedRes.status).toBe(410);
    expect(usedRes.body.error).toMatch(/utilizada/i);
  });

  it("rechaza correos con comodines SQL (%) en POST /team/invitations", async () => {
    const app = buildAuthedApp({
      userId: USER_OWNER,
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    const res = await supertest(app).post("/api/v1/team/invitations").send({
      name: "Wildcard",
      email: "%@gmail.com",
      role: "waiter",
    });

    expect(res.status).toBe(400);
  });

  it("bloquea que un admin gestione invitaciones de otro admin o de otro restaurante, y bloquea auto-modificación de rol", async () => {
    jest
      .spyOn(teamDb, "findInvitationInRestaurant")
      .mockImplementation(async (id, restaurantId) => {
        if (id === INVITE_ID && restaurantId === RESTAURANT_A) {
          return {
            data: {
              id: INVITE_ID,
              restaurant_id: RESTAURANT_A,
              status: "pending",
              email: "other-admin@example.com",
              full_name: "Otro Admin",
              role: "admin",
              expires_at: new Date(Date.now() + 3600_000).toISOString(),
            },
            error: null,
          } as never;
        }
        return { data: null, error: null } as never;
      });

    jest
      .spyOn(teamDb, "findMemberInRestaurant")
      .mockImplementation(async (memberId, restaurantId) => {
        if (restaurantId !== RESTAURANT_A) {
          return { data: null, error: null } as never;
        }
        if (memberId === MEMBER_OWNER_ID) {
          return {
            data: { id: MEMBER_OWNER_ID, user_id: USER_OWNER, role: "owner", is_active: true },
            error: null,
          } as never;
        }
        if (memberId === MEMBER_ADMIN_ID) {
          return {
            data: { id: MEMBER_ADMIN_ID, user_id: USER_OTHER, role: "admin", is_active: true },
            error: null,
          } as never;
        }
        if (memberId === MEMBER_WAITER_ID) {
          return {
            data: { id: MEMBER_WAITER_ID, user_id: USER_ADMIN, role: "admin", is_active: true },
            error: null,
          } as never;
        }
        return { data: null, error: null } as never;
      });

    const adminApp = buildAuthedApp({
      userId: USER_ADMIN,
      restaurantId: RESTAURANT_A,
      userRole: "admin",
    });

    // Admin NO puede renovar ni revocar invitación de rol admin
    const renewAdminInvite = await supertest(adminApp).post(
      `/api/v1/team/invitations/${INVITE_ID}/link`,
    );
    expect(renewAdminInvite.status).toBe(403);

    const revokeAdminInvite = await supertest(adminApp).post(
      `/api/v1/team/invitations/${INVITE_ID}/revoke`,
    );
    expect(revokeAdminInvite.status).toBe(403);

    // Invitación de otro restaurante -> 404
    const foreignInvite = await supertest(adminApp).post(
      `/api/v1/team/invitations/${INVITE_FOREIGN_ID}/revoke`,
    );
    expect(foreignInvite.status).toBe(404);

    // Admin NO puede modificar al owner
    const editOwner = await supertest(adminApp)
      .patch(`/api/v1/team/${MEMBER_OWNER_ID}/role`)
      .send({ role: "waiter" });
    expect(editOwner.status).toBe(403);

    // Admin NO puede degradar a otro admin
    const demoteOtherAdmin = await supertest(adminApp)
      .patch(`/api/v1/team/${MEMBER_ADMIN_ID}/role`)
      .send({ role: "waiter" });
    expect(demoteOtherAdmin.status).toBe(403);

    // Usuario NO puede cambiar su propio rol
    const selfChange = await supertest(adminApp)
      .patch(`/api/v1/team/${MEMBER_WAITER_ID}/role`)
      .send({ role: "waiter" });
    expect(selfChange.status).toBe(403);

    // Admin NO puede asignar rol admin ni eliminar miembros
    const promoteToAdmin = await supertest(adminApp)
      .patch(`/api/v1/team/${MEMBER_ADMIN_ID}/role`)
      .send({ role: "admin" });
    expect(promoteToAdmin.status).toBe(403);

    const deleteMember = await supertest(adminApp).delete(
      `/api/v1/team/${MEMBER_ADMIN_ID}`,
    );
    expect(deleteMember.status).toBe(403);
  });

  it("acepta invitación con usuario existente autenticado y rechaza correo diferente, no verificado, revocado o expirado", async () => {
    const validInvitation = {
      id: INVITE_ID,
      restaurant_id: RESTAURANT_A,
      email: "invitado@example.com",
      full_name: "Invitado Real",
      phone: null,
      role: "waiter",
      status: "pending",
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      accepted_user_id: null,
      token_hash: "ignored",
    };

    const app = buildPublicApp();

    // 1. Token inválido -> 400
    const badTokenRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer valid-jwt")
      .send({ token: "short" });
    expect(badTokenRes.status).toBe(400);

    // 2. Usuario no verificado -> 403
    jest
      .spyOn(teamInvitationAcceptDb, "getAuthenticatedUser")
      .mockResolvedValue({
        id: USER_INVITED,
        email: "invitado@example.com",
        emailConfirmedAt: null,
      });
    const unverifiedRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer unverified-jwt")
      .send({ token: VALID_TOKEN });
    expect(unverifiedRes.status).toBe(403);

    // 3. Correo autenticado diferente -> 403
    jest
      .spyOn(teamInvitationAcceptDb, "getAuthenticatedUser")
      .mockResolvedValue({
        id: USER_OTHER,
        email: "otro@example.com",
        emailConfirmedAt: "2026-01-01T00:00:00.000Z",
      });
    jest
      .spyOn(teamInvitationAcceptDb, "findByTokenHash")
      .mockResolvedValue({ data: validInvitation, error: null } as never);
    const mismatchRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer other-jwt")
      .send({ token: VALID_TOKEN });
    expect(mismatchRes.status).toBe(403);

    // 4. Invitación revocada -> 410
    jest
      .spyOn(teamInvitationAcceptDb, "getAuthenticatedUser")
      .mockResolvedValue({
        id: USER_INVITED,
        email: "INVITADO@example.com",
        emailConfirmedAt: "2026-01-01T00:00:00.000Z",
      });
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValue({
      data: { ...validInvitation, status: "revoked" },
      error: null,
    } as never);
    const revokedRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer valid-jwt")
      .send({ token: VALID_TOKEN });
    expect(revokedRes.status).toBe(410);

    // 5. Invitación expirada -> 410
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValue({
      data: {
        ...validInvitation,
        expires_at: new Date(Date.now() - 1000).toISOString(),
      },
      error: null,
    } as never);
    const expiredRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer valid-jwt")
      .send({ token: VALID_TOKEN });
    expect(expiredRes.status).toBe(410);

    // 6. Aceptación válida de usuario existente sin duplicar membresía
    jest
      .spyOn(teamInvitationAcceptDb, "findByTokenHash")
      .mockResolvedValue({ data: validInvitation, error: null } as never);
    jest
      .spyOn(teamInvitationAcceptDb, "claimPendingInvitation")
      .mockResolvedValue({ data: { id: INVITE_ID }, error: null } as never);
    jest
      .spyOn(teamInvitationAcceptDb, "upsertProfile")
      .mockResolvedValue({ error: null } as never);
    jest
      .spyOn(teamInvitationAcceptDb, "findMembership")
      .mockResolvedValue({
        data: { id: MEMBER_WAITER_ID, role: "cashier", is_active: false },
        error: null,
      } as never);
    const updateMembershipSpy = jest
      .spyOn(teamInvitationAcceptDb, "updateMembership")
      .mockResolvedValue({
        data: { id: MEMBER_WAITER_ID, role: "waiter" },
        error: null,
      } as never);
    const insertMembershipSpy = jest.spyOn(
      teamInvitationAcceptDb,
      "insertMembership",
    );

    const okRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer valid-jwt")
      .send({
        token: VALID_TOKEN,
        // Intentos de manipulación de rol/restaurante desde el cliente deben ser ignorados
        role: "owner",
        restaurantId: "99999999-9999-4999-8999-999999999999",
        restaurant_id: "99999999-9999-4999-8999-999999999999",
      });

    expect(okRes.status).toBe(200);
    expect(okRes.body.data.restaurantId).toBe(RESTAURANT_A);
    expect(okRes.body.data.role).toBe("waiter");
    expect(updateMembershipSpy).toHaveBeenCalledWith(
      MEMBER_WAITER_ID,
      RESTAURANT_A,
      expect.objectContaining({ role: "waiter", is_active: true }),
    );
    expect(insertMembershipSpy).not.toHaveBeenCalled();

    // 7. Idempotencia exclusiva para el mismo usuario que aceptó
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValue({
      data: {
        ...validInvitation,
        status: "accepted",
        accepted_user_id: USER_INVITED,
      },
      error: null,
    } as never);
    jest.spyOn(teamInvitationAcceptDb, "findMembership").mockResolvedValue({
      data: { id: MEMBER_WAITER_ID, role: "waiter", is_active: true },
      error: null,
    } as never);
    const idempotentRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer valid-jwt")
      .send({ token: VALID_TOKEN });
    expect(idempotentRes.status).toBe(200);
    expect(idempotentRes.body.data.alreadyAccepted).toBe(true);

    // 8. Invitación ya utilizada rechazada para otro userId aunque compartiera correo (consumo único)
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValue({
      data: {
        ...validInvitation,
        status: "accepted",
        accepted_user_id: USER_OTHER,
      },
      error: null,
    } as never);
    const otherAcceptorRes = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer valid-jwt")
      .send({ token: VALID_TOKEN });
    expect(otherAcceptorRes.status).toBe(410);
  });

  it("ejecuta rollback compensatorio si falla la creación de membresía tras el claim condicional", async () => {
    const validInvitation = {
      id: INVITE_ID,
      restaurant_id: RESTAURANT_A,
      email: "rollback@example.com",
      full_name: "Rollback User",
      phone: null,
      role: "waiter",
      status: "pending",
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      accepted_user_id: null,
      token_hash: "hash",
    };

    jest
      .spyOn(teamInvitationAcceptDb, "getAuthenticatedUser")
      .mockResolvedValue({
        id: USER_INVITED,
        email: "rollback@example.com",
        emailConfirmedAt: "2026-01-01T00:00:00.000Z",
      });
    jest
      .spyOn(teamInvitationAcceptDb, "findByTokenHash")
      .mockResolvedValue({ data: validInvitation, error: null } as never);
    jest
      .spyOn(teamInvitationAcceptDb, "claimPendingInvitation")
      .mockResolvedValue({ data: { id: INVITE_ID }, error: null } as never);
    jest
      .spyOn(teamInvitationAcceptDb, "upsertProfile")
      .mockResolvedValue({ error: null } as never);
    jest
      .spyOn(teamInvitationAcceptDb, "findMembership")
      .mockResolvedValue({ data: null, error: null } as never);
    jest
      .spyOn(teamInvitationAcceptDb, "insertMembership")
      .mockResolvedValue({
        data: null,
        error: new Error("simulated membership write failure"),
      } as never);
    const revertSpy = jest
      .spyOn(teamInvitationAcceptDb, "revertClaimedInvitation")
      .mockResolvedValue({ error: null } as never);

    const app = buildPublicApp();
    const res = await supertest(app)
      .post("/api/v1/team/invitations/accept/existing")
      .set("Authorization", "Bearer valid-jwt")
      .send({ token: VALID_TOKEN });

    expect(res.status).toBe(500);
    expect(revertSpy).toHaveBeenCalledTimes(1);
    expect(revertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        invitationId: INVITE_ID,
        restaurantId: RESTAURANT_A,
        userId: USER_INVITED,
      }),
    );
  });

  it("maneja dos aceptaciones concurrentes sin crear doble membresía", async () => {
    const pendingInvite = {
      id: INVITE_ID,
      restaurant_id: RESTAURANT_A,
      email: "concurrent@example.com",
      full_name: "Concurrent",
      phone: null,
      role: "waiter",
      status: "pending",
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      accepted_user_id: null,
      token_hash: "hash",
    };

    let claimed = false;
    let lookupCalls = 0;
    jest
      .spyOn(teamInvitationAcceptDb, "getAuthenticatedUser")
      .mockResolvedValue({
        id: USER_INVITED,
        email: "concurrent@example.com",
        emailConfirmedAt: "2026-01-01T00:00:00.000Z",
      });
    jest
      .spyOn(teamInvitationAcceptDb, "findByTokenHash")
      .mockImplementation(async () => {
        lookupCalls += 1;
        // Ambas solicitudes concurrentes leen `pending` antes de disputar el claim atómico;
        // la 3ª lectura (re-consulta tras perder el claim) observa `accepted` por otro usuario.
        return {
          data:
            lookupCalls <= 2
              ? pendingInvite
              : {
                  ...pendingInvite,
                  status: "accepted",
                  accepted_user_id: USER_OTHER,
                },
          error: null,
        } as never;
      });
    jest
      .spyOn(teamInvitationAcceptDb, "claimPendingInvitation")
      .mockImplementation(async () => {
        if (claimed) return { data: null, error: null } as never;
        claimed = true;
        return { data: { id: INVITE_ID }, error: null } as never;
      });
    jest
      .spyOn(teamInvitationAcceptDb, "upsertProfile")
      .mockResolvedValue({ error: null } as never);
    jest
      .spyOn(teamInvitationAcceptDb, "findMembership")
      .mockResolvedValue({ data: null, error: null } as never);
    const insertSpy = jest
      .spyOn(teamInvitationAcceptDb, "insertMembership")
      .mockResolvedValue({
        data: { id: MEMBER_WAITER_ID, role: "waiter" },
        error: null,
      } as never);

    const app = buildPublicApp();
    const [r1, r2] = await Promise.all([
      supertest(app)
        .post("/api/v1/team/invitations/accept/existing")
        .set("Authorization", "Bearer jwt-1")
        .send({ token: VALID_TOKEN }),
      supertest(app)
        .post("/api/v1/team/invitations/accept/existing")
        .set("Authorization", "Bearer jwt-2")
        .send({ token: VALID_TOKEN }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    expect(insertSpy).toHaveBeenCalledTimes(1);
  });

  it("usuario nuevo en POST /accept exige verificación de correo y no crea membresía antes de verificar", async () => {
    jest.spyOn(teamInvitationAcceptDb, "findByTokenHash").mockResolvedValue({
      data: {
        id: INVITE_ID,
        restaurant_id: RESTAURANT_A,
        email: "nuevo@example.com",
        full_name: "Nuevo",
        phone: null,
        role: "chef",
        status: "pending",
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        accepted_user_id: null,
        token_hash: "hash",
      },
      error: null,
    } as never);
    const signUpSpy = jest
      .spyOn(teamInvitationAcceptDb, "signUpInvitedUser")
      .mockResolvedValue({ alreadyRegistered: false, error: null });
    const insertMemberSpy = jest.spyOn(
      teamInvitationAcceptDb,
      "insertMembership",
    );
    const claimSpy = jest.spyOn(
      teamInvitationAcceptDb,
      "claimPendingInvitation",
    );

    const app = buildPublicApp();
    const res = await supertest(app)
      .post("/api/v1/team/invitations/accept")
      .send({
        token: VALID_TOKEN,
        password: "PasswordSegura123!",
        role: "owner",
        restaurant_id: "99999999-9999-4999-8999-999999999999",
      });

    expect(res.status).toBe(202);
    expect(res.body.data.requiresEmailVerification).toBe(true);
    expect(res.body.data.role).toBe("chef");
    expect(signUpSpy).toHaveBeenCalledTimes(1);
    expect(signUpSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "nuevo@example.com",
        emailRedirectTo: `https://admin.food360.test/invite/${VALID_TOKEN}`,
      }),
    );
    expect(insertMemberSpy).not.toHaveBeenCalled();
    expect(claimSpy).not.toHaveBeenCalled();

    // Si el correo ya estaba registrado en Supabase -> 409 pidiendo iniciar sesión
    signUpSpy.mockResolvedValueOnce({ alreadyRegistered: true, error: null });
    const existingAccountRes = await supertest(app)
      .post("/api/v1/team/invitations/accept")
      .send({ token: VALID_TOKEN, password: "PasswordSegura123!" });
    expect(existingAccountRes.status).toBe(409);
  });
});

describe("Bloque 3 — Notificaciones, Outbox y protección SSRF de Web Push", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    staffPushRateLimiter.reset();
    internalCronRateLimiter.reset();
    process.env.VAPID_PUBLIC_KEY =
      "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
    process.env.VAPID_PRIVATE_KEY = "mock-private-vapid-key";
    process.env.VAPID_SUBJECT = "mailto:soporte@food360.com";
  });

  it("bloquea a roles sin orders.view (chef) en todos los endpoints administrativos de notificaciones", async () => {
    const listSpy = jest.spyOn(notificationsRoutesDb, "listNotifications");
    const chefApp = buildAuthedApp({
      userId: USER_CHEF,
      restaurantId: RESTAURANT_A,
      userRole: "chef",
    });

    expect((await supertest(chefApp).get("/api/v1/notifications")).status).toBe(403);
    expect(
      (await supertest(chefApp).get("/api/v1/notifications/unread-count")).status,
    ).toBe(403);
    expect(
      (await supertest(chefApp).patch("/api/v1/notifications/read-all")).status,
    ).toBe(403);
    expect(
      (await supertest(chefApp).get("/api/v1/notifications/push/status")).status,
    ).toBe(403);
    expect(
      (
        await supertest(chefApp)
          .post("/api/v1/notifications/push/subscribe")
          .send({})
      ).status,
    ).toBe(403);
    expect(listSpy).not.toHaveBeenCalled();
  });

  it("valida protección SSRF estricta: rechaza localhost, IPs privadas, metadata cloud, DNS privado, credenciales, puertos y redirecciones", async () => {
    const keys = { p256dh: "p".repeat(40), auth: "a".repeat(20) };

    const blockedUrls = [
      "http://localhost:3000/push",
      "https://localhost/push",
      "https://127.0.0.1/push",
      "https://[::1]/push",
      "https://[::ffff:127.0.0.1]/push",
      "https://10.0.0.1/push",
      "https://172.16.0.5/push",
      "https://192.168.1.10/push",
      "https://169.254.169.254/latest/meta-data/",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://user:pass@fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
    ];

    for (const endpoint of blockedUrls) {
      expect(
        validatePushSubscriptionInput({ endpoint, keys }).valid,
      ).toBe(false);
    }

    // Endpoint legítimo pasa validación sintáctica
    const legit = "https://fcm.googleapis.com/fcm/send/token-123";
    expect(validatePushSubscriptionInput({ endpoint: legit, keys }).valid).toBe(
      true,
    );

    // DNS que resuelve a metadata cloud o IP privada es rechazado
    jest
      .spyOn(webPushDns, "lookup")
      .mockResolvedValue([{ address: "169.254.169.254", family: 4 }]);
    expect((await validatePushEndpointDestination(legit)).valid).toBe(false);

    // DNS público pasa
    jest
      .spyOn(webPushDns, "lookup")
      .mockResolvedValue([{ address: "142.250.190.78", family: 4 }]);
    expect((await validatePushEndpointDestination(legit)).valid).toBe(true);

    // Redirección 302 en respuesta Push se trata como FAILED no reintentable
    jest.spyOn(webPushTransport, "send").mockResolvedValue({ statusCode: 302 });
    const outcome = await sendWebPushNotification(
      { endpoint: legit, p256dh: keys.p256dh, auth: keys.auth },
      {
        title: "Test",
        body: "Body",
        url: "/orders",
        tag: "t",
        eventType: "PUBLIC_ORDER_CREATED",
      },
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.retryable).toBe(false);
      expect(outcome.httpStatus).toBe(302);
    }
  });

  it("impide procesar eventos fuera de PROCESSING, evita doble ejecución simultánea y filtra order_push_subscriptions por restaurant_id", async () => {
    const nonProcessingEvent: OutboxEventRow = {
      id: "ev-done",
      restaurant_id: RESTAURANT_A,
      order_id: ORDER_ID,
      event_type: "ORDER_STATUS_CHANGED",
      idempotency_key: "order_status:1",
      actor_user_id: null,
      payload: { new_status: "READY", public_order_code: "F360-1" },
      status: "PROCESSED",
      attempts: 1,
      max_attempts: 5,
      next_attempt_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
    const updateSpy = jest.spyOn(notificationsDb, "updateOutboxEvent");
    expect(await processSingleNotificationEvent(nonProcessingEvent)).toBe(
      "failed",
    );
    expect(updateSpy).not.toHaveBeenCalled();

    // Verifica que getOrderPushSubscriptions recibe (restaurant_id, order_id)
    const processingEvent: OutboxEventRow = {
      ...nonProcessingEvent,
      id: "ev-live",
      status: "PROCESSING",
      attempts: 0,
    };
    jest
      .spyOn(notificationsDb, "getActiveMembers")
      .mockResolvedValue({ data: [], error: null } as never);
    const getOrderSubsSpy = jest
      .spyOn(notificationsDb, "getOrderPushSubscriptions")
      .mockResolvedValue({ data: [], error: null } as never);
    jest
      .spyOn(notificationsDb, "updateOutboxEvent")
      .mockResolvedValue({ data: { id: "ev-live" }, error: null } as never);

    expect(await processSingleNotificationEvent(processingEvent)).toBe(
      "processed",
    );
    expect(getOrderSubsSpy).toHaveBeenCalledWith(RESTAURANT_A, ORDER_ID);
  });

  it("endpoint interno rechaza secreto en query string y no filtra nombre de variable en 503", async () => {
    const origSecret = process.env.NOTIFICATIONS_CRON_SECRET;
    delete process.env.NOTIFICATIONS_CRON_SECRET;
    const app = buildPublicApp();

    const notConfigured = await supertest(app).post(
      "/api/v1/internal/notifications/process",
    );
    expect(notConfigured.status).toBe(503);
    expect(JSON.stringify(notConfigured.body)).not.toContain(
      "NOTIFICATIONS_CRON_SECRET",
    );

    process.env.NOTIFICATIONS_CRON_SECRET = "super-strong-secret-value";
    const queryAttempt = await supertest(app).post(
      "/api/v1/internal/notifications/process?secret=super-strong-secret-value",
    );
    expect(queryAttempt.status).toBe(401);

    process.env.NOTIFICATIONS_CRON_SECRET = origSecret;
  });
});

describe("Bloque 4 & 5 — Rate limiting anti-spoofing, Uploads, Orders sin hash ni duplicados", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    uploadsRateLimiter.reset();
  });

  it("rate limiter no puede evadirse falsificando X-Forwarded-For cuando trust proxy es false", async () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2 });
    const app = express();
    app.set("trust proxy", false);
    app.get("/ping", limiter, (_req, res) => res.json({ ok: true }));

    const r1 = await supertest(app)
      .get("/ping")
      .set("X-Forwarded-For", "1.1.1.1");
    const r2 = await supertest(app)
      .get("/ping")
      .set("X-Forwarded-For", "2.2.2.2");
    const r3 = await supertest(app)
      .get("/ping")
      .set("X-Forwarded-For", "3.3.3.3");

    limiter.close();

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.headers["retry-after"]).toBeDefined();
  });

  it("uploads rechaza roles sin permiso ANTES de recibir el archivo y orders rechaza product_id duplicados", async () => {
    const chefApp = buildAuthedApp({
      userId: USER_CHEF,
      restaurantId: RESTAURANT_A,
      userRole: "chef",
    });

    const uploadForbidden = await supertest(chefApp).post(
      "/api/v1/uploads/image",
    );
    expect(uploadForbidden.status).toBe(403);

    const ownerApp = buildAuthedApp({
      userId: USER_OWNER,
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    const duplicateItemsRes = await supertest(ownerApp)
      .post("/api/v1/orders")
      .send({
        full_name: "Cliente Test",
        phone: "04141234567",
        origin: "TAKEAWAY",
        items: [
          { product_id: PROD_1, quantity: 1 },
          { product_id: PROD_1, quantity: 2 },
        ],
      });
    expect(duplicateItemsRes.status).toBe(400);

    const badOrderUuidRes = await supertest(ownerApp).get(
      "/api/v1/orders/not-a-uuid",
    );
    expect(badOrderUuidRes.status).toBe(400);
  });
});
