process.env.SUPABASE_URL =
  process.env.SUPABASE_URL || "https://mock.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";
process.env.NEXT_PUBLIC_SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://mock.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "mock-anon-key";

import express, { type Express } from "express";
import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import supertest from "supertest";
import type { User } from "@supabase/supabase-js";

import {
  authMiddlewareDb,
  blockSuspendedMutations,
  verifyAuth,
} from "../../auth.middleware.js";
import {
  superadminAuthDb,
} from "../middlewares/superadmin.middleware.js";
import {
  platformAuditDb,
  sanitizeAuditObject,
} from "../lib/platform-audit.service.js";
import { superadminDb } from "../lib/superadmin.service.js";
import { superadminSubscriptionsDb } from "../lib/superadmin-subscriptions.service.js";
import {
  superadminRateLimiter,
  superadminRouter,
} from "../routes/superadmin.routes.js";
import { profileDb, profileRouter } from "../routes/profile.routes.js";
import { ordersRouter } from "../routes/orders.routes.js";

const RESTAURANT_A = "11111111-1111-4111-8111-111111111111";
const RESTAURANT_B = "22222222-2222-4222-8222-222222222222";
const RESTAURANT_FOREIGN = "99999999-9999-4999-8999-999999999999";

const USER_SUPERADMIN = "33333333-3333-4333-8333-333333333301";
const USER_INACTIVE_SUPERADMIN = "33333333-3333-4333-8333-333333333302";
const USER_NORMAL_OWNER = "33333333-3333-4333-8333-333333333303";
const USER_MULTI_TENANT = "33333333-3333-4333-8333-333333333304";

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

function buildTestApp(): Express {
  const app = express();
  app.set("trust proxy", false);
  app.use(express.json());
  app.use("/api/v1/superadmin", superadminRouter);
  app.use("/api/v1/profile", profileRouter);
  app.use("/api/v1/orders", verifyAuth, blockSuspendedMutations, ordersRouter);
  app.get(
    "/api/v1/test-tenant/context",
    verifyAuth,
    blockSuspendedMutations,
    (req, res) => {
      res.json({
        success: true,
        restaurantId: req.restaurantId,
        userRole: req.userRole,
        restaurantStatus: req.restaurantStatus,
      });
    },
  );
  app.patch(
    "/api/v1/test-tenant/mutate",
    verifyAuth,
    blockSuspendedMutations,
    (req, res) => {
      res.json({
        success: true,
        restaurantId: req.restaurantId,
        restaurantStatus: req.restaurantStatus,
      });
    },
  );
  return app;
}

describe("Superadmin — Autorización, rutas, auditoría, multi-restaurante y estados", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    superadminRateLimiter.reset();
  });

  // ─────────────────────────────────────────────
  // 1. Autorización Superadmin
  // ─────────────────────────────────────────────

  it("distingue 401 (sin token o inválido) de 403 (usuario normal o Superadmin inactivo) y permite Superadmin sin membership", async () => {
    const app = buildTestApp();

    // Sin token -> 401
    const noTokenRes = await supertest(app).get("/api/v1/superadmin/me");
    expect(noTokenRes.status).toBe(401);

    // Token inválido -> 401
    jest
      .spyOn(superadminAuthDb, "getUserByToken")
      .mockResolvedValue({ user: null, error: new Error("invalid jwt") });
    const badTokenRes = await supertest(app)
      .get("/api/v1/superadmin/me")
      .set("Authorization", "Bearer bad-jwt");
    expect(badTokenRes.status).toBe(401);

    // Usuario normal (owner de restaurante) -> 403 aunque envíe cabeceras falsas
    jest.spyOn(superadminAuthDb, "getUserByToken").mockResolvedValue({
      user: makeMockUser(USER_NORMAL_OWNER, "owner@rest.com", "Owner Local"),
      error: null,
    });
    jest
      .spyOn(superadminAuthDb, "findPlatformAdmin")
      .mockResolvedValue({ data: null, error: null } as never);

    const normalUserRes = await supertest(app)
      .get("/api/v1/superadmin/me")
      .set("Authorization", "Bearer owner-jwt")
      .set("X-Food360-Restaurant-Id", RESTAURANT_A)
      .set("X-Role", "superadmin");
    expect(normalUserRes.status).toBe(403);

    // Superadmin inactivo (`is_active: false`) -> 403
    jest.spyOn(superadminAuthDb, "getUserByToken").mockResolvedValue({
      user: makeMockUser(
        USER_INACTIVE_SUPERADMIN,
        "inactive@food360.com",
        "Ex Admin",
      ),
      error: null,
    });
    jest.spyOn(superadminAuthDb, "findPlatformAdmin").mockResolvedValue({
      data: {
        user_id: USER_INACTIVE_SUPERADMIN,
        role: "superadmin",
        is_active: false,
      },
      error: null,
    } as never);

    const inactiveAdminRes = await supertest(app)
      .get("/api/v1/superadmin/me")
      .set("Authorization", "Bearer inactive-jwt");
    expect(inactiveAdminRes.status).toBe(403);

    // Superadmin activo SIN ninguna membresía en restaurant_members -> 200
    const listMembersSpy = jest.spyOn(authMiddlewareDb, "listActiveMemberships");
    jest.spyOn(superadminAuthDb, "getUserByToken").mockResolvedValue({
      user: makeMockUser(
        USER_SUPERADMIN,
        "platform@food360.com",
        "Admin Plataforma",
      ),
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

    const superadminRes = await supertest(app)
      .get("/api/v1/superadmin/me")
      .set("Authorization", "Bearer superadmin-jwt");
    expect(superadminRes.status).toBe(200);
    expect(superadminRes.body.data).toMatchObject({
      userId: USER_SUPERADMIN,
      email: "platform@food360.com",
      role: "superadmin",
      isActive: true,
    });
    expect(listMembersSpy).not.toHaveBeenCalled();
  });

  // ─────────────────────────────────────────────
  // 2. Dashboard, listado, detalle, cambio de estado y auditoría
  // ─────────────────────────────────────────────

  it("expone overview real, lista/filtra restaurantes y registra auditoría en cambios de estado", async () => {
    const app = buildTestApp();

    jest.spyOn(superadminAuthDb, "getUserByToken").mockResolvedValue({
      user: makeMockUser(USER_SUPERADMIN, "platform@food360.com", "Platform"),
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

    // Overview
    jest.spyOn(superadminDb, "listRestaurantStatuses").mockResolvedValue({
      data: [
        { status: "active" },
        { status: "active" },
        { status: "inactive" },
        { status: "suspended" },
      ],
      error: null,
    } as never);
    jest
      .spyOn(superadminSubscriptionsDb, "listAllCurrentSubscriptionsOverview")
      .mockResolvedValue({
        data: [],
        error: null,
      } as never);
    jest
      .spyOn(superadminSubscriptionsDb, "listCurrentSubscriptionsByRestaurantIds")
      .mockResolvedValue({
        data: [],
        error: null,
      } as never);
    jest.spyOn(platformAuditDb, "listAuditLogs").mockResolvedValue({
      data: [],
      count: 0,
      error: null,
    } as never);

    const overviewRes = await supertest(app)
      .get("/api/v1/superadmin/overview")
      .set("Authorization", "Bearer superadmin-jwt");
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.body.data).toEqual({
      totalRestaurants: 4,
      activeRestaurants: 2,
      inactiveRestaurants: 1,
      suspendedRestaurants: 1,
      subscriptions: {
        active: 0,
        trial: 0,
        pastDue: 0,
        expired: 0,
        cancelled: 0,
        withoutSubscription: 4,
        expiringSoon: 0,
      },
      recentActivity: [],
    });

    // Filtro inválido en GET /restaurants -> 400
    const badFilterRes = await supertest(app)
      .get("/api/v1/superadmin/restaurants?status=deleted")
      .set("Authorization", "Bearer superadmin-jwt");
    expect(badFilterRes.status).toBe(400);

    // Listado paginado
    const baseRestaurant = {
      id: RESTAURANT_A,
      public_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Bistró Central",
      slug: "bistro-central",
      status: "active",
      currency: "USD",
      timezone: "America/Caracas",
      public_page_published: true,
      created_at: "2026-01-10T00:00:00.000Z",
      updated_at: "2026-01-10T00:00:00.000Z",
      suspended_at: null,
      suspended_reason: null,
      legal_name: "Bistró Central C.A.",
      phone: "04141234567",
      email: "hola@bistro.com",
      address: "Av. Principal",
    };

    jest.spyOn(superadminDb, "listRestaurants").mockResolvedValue({
      data: [baseRestaurant],
      count: 1,
      error: null,
    } as never);
    jest.spyOn(superadminDb, "listMembersByRestaurantIds").mockResolvedValue({
      data: [
        {
          id: "44444444-4444-4444-8444-444444444401",
          restaurant_id: RESTAURANT_A,
          user_id: USER_NORMAL_OWNER,
          role: "owner",
          is_active: true,
          created_at: "2026-01-10T00:00:00.000Z",
        },
      ],
      error: null,
    } as never);
    jest.spyOn(superadminDb, "getProfilesByIds").mockResolvedValue({
      data: [
        {
          id: USER_NORMAL_OWNER,
          email: "owner@bistro.com",
          full_name: "Ana Propietaria",
        },
      ],
      error: null,
    } as never);

    const listRes = await supertest(app)
      .get("/api/v1/superadmin/restaurants?status=active&page=1&limit=10")
      .set("Authorization", "Bearer superadmin-jwt");
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.items).toHaveLength(1);
    expect(listRes.body.data.items[0].owner.email).toBe("owner@bistro.com");

    // PATCH /status -> suspender sin motivo exige motivo (400)
    jest.spyOn(superadminDb, "getRestaurantById").mockResolvedValue({
      data: baseRestaurant,
      error: null,
    } as never);

    const noReasonRes = await supertest(app)
      .patch(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/status`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ status: "suspended", reason: "" });
    expect(noReasonRes.status).toBe(400);

    // Transición al mismo estado -> 409
    const sameStatusRes = await supertest(app)
      .patch(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/status`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ status: "active" });
    expect(sameStatusRes.status).toBe(409);

    // Suspensión válida -> actualiza y escribe en platform_audit_logs
    const suspendedRestaurant = {
      ...baseRestaurant,
      status: "suspended",
      suspended_at: "2026-12-16T03:00:00.000Z",
      suspended_reason: "Incumplimiento de términos",
    };

    jest
      .spyOn(superadminDb, "getRestaurantById")
      .mockResolvedValueOnce({ data: baseRestaurant, error: null } as never)
      .mockResolvedValueOnce({
        data: suspendedRestaurant,
        error: null,
      } as never);
    const updateSpy = jest
      .spyOn(superadminDb, "updateRestaurantStatus")
      .mockResolvedValue({ data: suspendedRestaurant, error: null } as never);
    const auditInsertSpy = jest
      .spyOn(platformAuditDb, "insertAuditLog")
      .mockResolvedValue({
        data: {
          id: "77777777-7777-4777-8777-777777777701",
          actor_user_id: USER_SUPERADMIN,
          action: "RESTAURANT_SUSPENDED",
          target_type: "restaurant",
          target_id: RESTAURANT_A,
          restaurant_id: RESTAURANT_A,
          before_state: { status: "active" },
          after_state: { status: "suspended" },
          metadata: {},
          reason: "Incumplimiento de términos",
          ip_address: "127.0.0.1",
          created_at: "2026-12-16T03:00:00.000Z",
        },
        error: null,
      } as never);

    const suspendRes = await supertest(app)
      .patch(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/status`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ status: "suspended", reason: "Incumplimiento de términos" });

    expect(suspendRes.status).toBe(200);
    expect(suspendRes.body.data.status).toBe("suspended");
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(auditInsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        actor_user_id: USER_SUPERADMIN,
        action: "RESTAURANT_SUSPENDED",
        target_type: "restaurant",
        target_id: RESTAURANT_A,
        restaurant_id: RESTAURANT_A,
        reason: "Incumplimiento de términos",
      }),
    );

    // Sanitizador de auditoría elimina secretos y tokens
    const sanitized = sanitizeAuditObject({
      status: "suspended",
      token: "secret-token",
      password: "123",
      nested: { authorization: "Bearer x", safeField: "ok" },
    });
    expect(sanitized).toEqual({
      status: "suspended",
      nested: { safeField: "ok" },
    });
  });

  // ─────────────────────────────────────────────
  // 3. Multi-restaurante, aislamiento y cambio de restaurante activo
  // ─────────────────────────────────────────────

  it("permite a un Superadmin sin membership consultar /profile/me y a un usuario multi-restaurante cambiar de restaurante validando pertenencia", async () => {
    const app = buildTestApp();

    // Superadmin puro sin membresías en GET /api/v1/profile/me -> 200
    jest
      .spyOn(profileDb, "getAuthenticatedUser")
      .mockResolvedValue(
        makeMockUser(USER_SUPERADMIN, "platform@food360.com", "Platform"),
      );
    jest.spyOn(profileDb, "getProfile").mockResolvedValue({
      data: {
        id: USER_SUPERADMIN,
        email: "platform@food360.com",
        full_name: "Platform",
        phone: null,
        avatar_url: null,
        active_restaurant_id: null,
      },
      error: null,
    } as never);
    jest
      .spyOn(profileDb, "listActiveMembershipsWithRestaurants")
      .mockResolvedValue({ data: [], error: null } as never);
    jest.spyOn(profileDb, "findPlatformAdmin").mockResolvedValue({
      data: { user_id: USER_SUPERADMIN, role: "superadmin", is_active: true },
      error: null,
    } as never);

    const superProfileRes = await supertest(app)
      .get("/api/v1/profile/me")
      .set("Authorization", "Bearer super-jwt");
    expect(superProfileRes.status).toBe(200);
    expect(superProfileRes.body.data.isSuperadmin).toBe(true);
    expect(superProfileRes.body.data.memberships).toEqual([]);
    expect(superProfileRes.body.data.activeRestaurantId).toBeNull();

    // Usuario multi-restaurante cambia a un restaurante al que SÍ pertenece -> 200
    jest
      .spyOn(profileDb, "getAuthenticatedUser")
      .mockResolvedValue(
        makeMockUser(USER_MULTI_TENANT, "multi@food360.com", "Multi Owner"),
      );
    jest.spyOn(profileDb, "findActiveMembership").mockResolvedValue({
      data: {
        restaurant_id: RESTAURANT_B,
        role: "waiter",
        restaurants: {
          id: RESTAURANT_B,
          name: "Sucursal Norte",
          slug: "sucursal-norte",
          status: "active",
          currency: "USD",
        },
      },
      error: null,
    } as never);
    jest.spyOn(profileDb, "getProfile").mockResolvedValue({
      data: {
        id: USER_MULTI_TENANT,
        email: "multi@food360.com",
        full_name: "Multi Owner",
        phone: null,
        avatar_url: null,
        active_restaurant_id: RESTAURANT_A,
      },
      error: null,
    } as never);
    const persistSpy = jest
      .spyOn(profileDb, "setProfileActiveRestaurant")
      .mockResolvedValue({
        data: { id: USER_MULTI_TENANT, active_restaurant_id: RESTAURANT_B },
        error: null,
      } as never);

    const switchOkRes = await supertest(app)
      .put("/api/v1/profile/active-restaurant")
      .set("Authorization", "Bearer multi-jwt")
      .send({ restaurantId: RESTAURANT_B });
    expect(switchOkRes.status).toBe(200);
    expect(switchOkRes.body.data.activeRestaurantId).toBe(RESTAURANT_B);
    expect(switchOkRes.body.data.role).toBe("waiter");
    expect(persistSpy).toHaveBeenCalledWith(
      USER_MULTI_TENANT,
      "multi@food360.com",
      "Multi Owner",
      RESTAURANT_B,
    );

    // Intento de cambiar a restaurante ajeno -> 403 (aislamiento entre restaurantes)
    jest
      .spyOn(profileDb, "findActiveMembership")
      .mockResolvedValue({ data: null, error: null } as never);
    const switchForeignRes = await supertest(app)
      .put("/api/v1/profile/active-restaurant")
      .set("Authorization", "Bearer multi-jwt")
      .send({ restaurantId: RESTAURANT_FOREIGN });
    expect(switchForeignRes.status).toBe(403);

    // verifyAuth resuelve profiles.active_restaurant_id y rechaza X-Food360-Restaurant-Id ajeno
    jest.spyOn(authMiddlewareDb, "getAuthenticatedUser").mockResolvedValue({
      data: {
        user: makeMockUser(
          USER_MULTI_TENANT,
          "multi@food360.com",
          "Multi Owner",
        ),
      },
      error: null,
    } as never);
    jest.spyOn(authMiddlewareDb, "listActiveMemberships").mockResolvedValue({
      data: [
        { restaurant_id: RESTAURANT_A, role: "owner" },
        { restaurant_id: RESTAURANT_B, role: "waiter" },
      ],
      error: null,
    } as never);
    jest
      .spyOn(authMiddlewareDb, "getProfileActiveRestaurantId")
      .mockResolvedValue({
        data: { active_restaurant_id: RESTAURANT_B },
        error: null,
      } as never);
    jest.spyOn(authMiddlewareDb, "getRestaurantStatus").mockResolvedValue({
      data: { status: "active" },
      error: null,
    } as never);

    const resolvedFromProfileRes = await supertest(app)
      .get("/api/v1/test-tenant/context")
      .set("Authorization", "Bearer multi-jwt");
    expect(resolvedFromProfileRes.status).toBe(200);
    expect(resolvedFromProfileRes.body).toMatchObject({
      restaurantId: RESTAURANT_B,
      userRole: "waiter",
      restaurantStatus: "active",
    });

    const spoofedHeaderRes = await supertest(app)
      .get("/api/v1/test-tenant/context")
      .set("Authorization", "Bearer multi-jwt")
      .set("X-Food360-Restaurant-Id", RESTAURANT_FOREIGN);
    expect(spoofedHeaderRes.status).toBe(403);
  });

  // ─────────────────────────────────────────────
  // 4. Restricciones por estado de restaurante (active / inactive / suspended)
  // ─────────────────────────────────────────────

  it("aplica restricciones por estado: active normal, inactive bloquea nuevos pedidos, suspended bloquea mutaciones pero permite lecturas", async () => {
    const app = buildTestApp();

    jest.spyOn(authMiddlewareDb, "getAuthenticatedUser").mockResolvedValue({
      data: {
        user: makeMockUser(USER_NORMAL_OWNER, "owner@bistro.com", "Owner"),
      },
      error: null,
    } as never);
    jest.spyOn(authMiddlewareDb, "listActiveMemberships").mockResolvedValue({
      data: [{ restaurant_id: RESTAURANT_A, role: "owner" }],
      error: null,
    } as never);
    jest
      .spyOn(authMiddlewareDb, "getProfileActiveRestaurantId")
      .mockResolvedValue({
        data: { active_restaurant_id: RESTAURANT_A },
        error: null,
      } as never);

    // 1. Restaurante ACTIVE -> mutación permitida
    jest.spyOn(authMiddlewareDb, "getRestaurantStatus").mockResolvedValue({
      data: { status: "active" },
      error: null,
    } as never);
    const activeMutateRes = await supertest(app)
      .patch("/api/v1/test-tenant/mutate")
      .set("Authorization", "Bearer owner-jwt");
    expect(activeMutateRes.status).toBe(200);

    // 2. Restaurante INACTIVE -> bloquea creación de nuevos pedidos (403 RESTAURANT_INACTIVE),
    // pero permite otras operaciones administrativas (cerrar/cancelar/configurar)
    jest.spyOn(authMiddlewareDb, "getRestaurantStatus").mockResolvedValue({
      data: { status: "inactive" },
      error: null,
    } as never);
    const inactiveNewOrderRes = await supertest(app)
      .post("/api/v1/orders")
      .set("Authorization", "Bearer owner-jwt")
      .send({
        full_name: "Cliente",
        phone: "04141234567",
        origin: "TAKEAWAY",
        items: [{ product_id: RESTAURANT_A, quantity: 1 }],
      });
    expect(inactiveNewOrderRes.status).toBe(403);
    expect(inactiveNewOrderRes.body.code).toBe("RESTAURANT_INACTIVE");

    const inactiveAdminOpRes = await supertest(app)
      .patch("/api/v1/test-tenant/mutate")
      .set("Authorization", "Bearer owner-jwt");
    expect(inactiveAdminOpRes.status).toBe(200);

    // 3. Restaurante SUSPENDED -> bloquea mutaciones operativas (403 RESTAURANT_SUSPENDED)
    // pero permite consultas GET históricas
    jest.spyOn(authMiddlewareDb, "getRestaurantStatus").mockResolvedValue({
      data: { status: "suspended" },
      error: null,
    } as never);
    const suspendedMutateRes = await supertest(app)
      .patch("/api/v1/test-tenant/mutate")
      .set("Authorization", "Bearer owner-jwt");
    expect(suspendedMutateRes.status).toBe(403);
    expect(suspendedMutateRes.body.code).toBe("RESTAURANT_SUSPENDED");

    const suspendedNewOrderRes = await supertest(app)
      .post("/api/v1/orders")
      .set("Authorization", "Bearer owner-jwt")
      .send({});
    expect(suspendedNewOrderRes.status).toBe(403);
    expect(suspendedNewOrderRes.body.code).toBe("RESTAURANT_SUSPENDED");

    const suspendedReadRes = await supertest(app)
      .get("/api/v1/test-tenant/context")
      .set("Authorization", "Bearer owner-jwt");
    expect(suspendedReadRes.status).toBe(200);
    expect(suspendedReadRes.body.restaurantStatus).toBe("suspended");
  });
});
