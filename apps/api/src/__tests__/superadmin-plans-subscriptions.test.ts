process.env.SUPABASE_URL =
  process.env.SUPABASE_URL || "https://mock.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";
process.env.NEXT_PUBLIC_SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://mock.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "mock-anon-key";

import { randomUUID } from "node:crypto";
import express, { type Express } from "express";
import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import supertest from "supertest";
import type { User } from "@supabase/supabase-js";

import {
  authMiddlewareDb,
  blockSuspendedMutations,
  verifyAuth,
} from "../../auth.middleware.js";
import { superadminAuthDb } from "../middlewares/superadmin.middleware.js";
import { superadminDb } from "../lib/superadmin.service.js";
import {
  superadminPlansDb,
  type RawPlanRow,
} from "../lib/superadmin-plans.service.js";
import {
  computeSubscriptionEffectiveState,
  superadminSubscriptionsDb,
  type RawRestaurantSubscriptionRow,
} from "../lib/superadmin-subscriptions.service.js";
import {
  superadminRateLimiter,
  superadminRouter,
} from "../routes/superadmin.routes.js";

const RESTAURANT_A = "11111111-1111-4111-8111-111111111111";
const RESTAURANT_B = "22222222-2222-4222-8222-222222222222";
const PLAN_1 = "55555555-5555-4555-8555-555555555501";
const PLAN_2 = "55555555-5555-4555-8555-555555555502";
const USER_SUPERADMIN = "33333333-3333-4333-8333-333333333301";
const USER_NORMAL_OWNER = "33333333-3333-4333-8333-333333333303";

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

/**
 * Simulador transaccional en memoria de las RPC SQL de M4 para verificar
 * semántica de snapshots inmutables, historial, unicidad de is_current,
 * renovaciones, cancelaciones y auditoría atómica sin depender de Supabase.
 */
function createTransactionalStore() {
  const restaurants = new Map<
    string,
    { id: string; name: string; slug: string; status: string }
  >([
    [
      RESTAURANT_A,
      {
        id: RESTAURANT_A,
        name: "Bistró Central",
        slug: "bistro-central",
        status: "active",
      },
    ],
    [
      RESTAURANT_B,
      {
        id: RESTAURANT_B,
        name: "Café Norte",
        slug: "cafe-norte",
        status: "active",
      },
    ],
  ]);

  const plans = new Map<string, RawPlanRow>();
  const subscriptions: RawRestaurantSubscriptionRow[] = [];
  const auditLogs: Array<{
    action: string;
    targetType: string;
    targetId: string;
    restaurantId: string | null;
    beforeState: unknown;
    afterState: unknown;
    actorUserId: string;
  }> = [];

  jest
    .spyOn(superadminPlansDb, "listPlans")
    .mockImplementation(async (includeInactive) => {
      const items = Array.from(plans.values()).filter(
        (plan) => includeInactive || plan.is_active,
      );
      return { data: items, error: null } as never;
    });

  jest
    .spyOn(superadminPlansDb, "getPlanById")
    .mockImplementation(async (planId) => {
      return { data: plans.get(planId) ?? null, error: null } as never;
    });

  jest
    .spyOn(superadminPlansDb, "listCurrentSubscriptionPlanIds")
    .mockImplementation(async () => {
      const rows = subscriptions
        .filter((item) => item.is_current)
        .map((item) => ({ plan_id: item.plan_id }));
      return { data: rows, error: null } as never;
    });

  jest
    .spyOn(superadminPlansDb, "createPlanRpc")
    .mockImplementation(async (params) => {
      const duplicate = Array.from(plans.values()).find(
        (item) => item.code === params.p_code,
      );
      if (duplicate) {
        return {
          data: null,
          error: { code: "23505", message: "plans_code_unique" },
        } as never;
      }

      const now = new Date().toISOString();
      const row: RawPlanRow = {
        id: plans.size === 0 ? PLAN_1 : plans.size === 1 ? PLAN_2 : randomUUID(),
        code: params.p_code,
        name: params.p_name,
        description: params.p_description,
        price_amount: params.p_price_amount,
        currency: params.p_currency,
        billing_period: params.p_billing_period,
        limits: { ...(params.p_limits as Record<string, unknown>) },
        features: { ...(params.p_features as Record<string, unknown>) },
        is_active: params.p_is_active,
        sort_order: params.p_sort_order,
        created_by: params.p_actor_user_id,
        created_at: now,
        updated_at: now,
      };
      plans.set(row.id, row);
      auditLogs.push({
        action: "PLAN_CREATED",
        targetType: "plan",
        targetId: row.id,
        restaurantId: null,
        beforeState: null,
        afterState: { code: row.code, priceAmount: row.price_amount },
        actorUserId: params.p_actor_user_id,
      });

      return { data: row, error: null } as never;
    });

  jest
    .spyOn(superadminPlansDb, "updatePlanRpc")
    .mockImplementation(async (params) => {
      const existing = plans.get(params.p_plan_id);
      if (!existing) {
        return {
          data: null,
          error: { code: "P0002", message: "PLAN_NOT_FOUND" },
        } as never;
      }

      const next: RawPlanRow = {
        ...existing,
        name: params.p_name ?? existing.name,
        description: params.p_has_description
          ? params.p_description
          : existing.description,
        price_amount: params.p_price_amount ?? existing.price_amount,
        currency: params.p_currency ?? existing.currency,
        billing_period: params.p_billing_period ?? existing.billing_period,
        limits: params.p_limits
          ? { ...(params.p_limits as Record<string, unknown>) }
          : existing.limits,
        features: params.p_features
          ? { ...(params.p_features as Record<string, unknown>) }
          : existing.features,
        is_active: params.p_is_active ?? existing.is_active,
        sort_order: params.p_sort_order ?? existing.sort_order,
        updated_at: new Date().toISOString(),
      };

      const onlyActiveChanged =
        next.is_active !== existing.is_active &&
        next.name === existing.name &&
        next.price_amount === existing.price_amount &&
        next.currency === existing.currency &&
        next.billing_period === existing.billing_period &&
        JSON.stringify(next.limits) === JSON.stringify(existing.limits) &&
        JSON.stringify(next.features) === JSON.stringify(existing.features);

      plans.set(next.id, next);
      auditLogs.push({
        action: onlyActiveChanged
          ? next.is_active
            ? "PLAN_ACTIVATED"
            : "PLAN_DEACTIVATED"
          : "PLAN_UPDATED",
        targetType: "plan",
        targetId: next.id,
        restaurantId: null,
        beforeState: {
          priceAmount: existing.price_amount,
          isActive: existing.is_active,
        },
        afterState: {
          priceAmount: next.price_amount,
          isActive: next.is_active,
        },
        actorUserId: params.p_actor_user_id,
      });

      return { data: next, error: null } as never;
    });

  jest
    .spyOn(superadminSubscriptionsDb, "getRestaurantById")
    .mockImplementation(async (restaurantId) => {
      const rest = restaurants.get(restaurantId);
      return {
        data: rest ? { id: rest.id, name: rest.name, slug: rest.slug } : null,
        error: null,
      } as never;
    });

  jest
    .spyOn(superadminSubscriptionsDb, "getRestaurantsByIds")
    .mockImplementation(async (ids) => {
      const list = ids
        .map((id) => restaurants.get(id))
        .filter((item): item is NonNullable<typeof item> => Boolean(item))
        .map((item) => ({ id: item.id, name: item.name, slug: item.slug }));
      return { data: list, error: null } as never;
    });

  jest
    .spyOn(superadminSubscriptionsDb, "listSubscriptionsByRestaurant")
    .mockImplementation(async (restaurantId) => {
      const rows = subscriptions
        .filter((item) => item.restaurant_id === restaurantId)
        .sort((a, b) => {
          if (a.is_current !== b.is_current) return a.is_current ? -1 : 1;
          return b.created_at.localeCompare(a.created_at);
        });
      return { data: rows, error: null } as never;
    });

  jest
    .spyOn(superadminSubscriptionsDb, "listCurrentSubscriptionsByRestaurantIds")
    .mockImplementation(async (ids) => {
      const set = new Set(ids);
      const rows = subscriptions.filter(
        (item) => item.is_current && set.has(item.restaurant_id),
      );
      return { data: rows, error: null } as never;
    });

  jest
    .spyOn(superadminSubscriptionsDb, "listAllCurrentSubscriptionsOverview")
    .mockImplementation(async () => {
      const rows = subscriptions
        .filter((item) => item.is_current)
        .map((item) => ({
          restaurant_id: item.restaurant_id,
          status: item.status,
          ends_at: item.ends_at,
        }));
      return { data: rows, error: null } as never;
    });

  jest
    .spyOn(superadminSubscriptionsDb, "assignSubscriptionRpc")
    .mockImplementation(async (params) => {
      if (!restaurants.has(params.p_restaurant_id)) {
        return {
          data: null,
          error: { code: "P0002", message: "RESTAURANT_NOT_FOUND" },
        } as never;
      }
      const plan = plans.get(params.p_plan_id);
      if (!plan) {
        return {
          data: null,
          error: { code: "P0002", message: "PLAN_NOT_FOUND" },
        } as never;
      }
      if (!plan.is_active) {
        return {
          data: null,
          error: { code: "22023", message: "PLAN_INACTIVE" },
        } as never;
      }

      const now = new Date().toISOString();
      const prev = subscriptions.find(
        (item) =>
          item.restaurant_id === params.p_restaurant_id && item.is_current,
      );
      if (prev) {
        prev.is_current = false;
        prev.superseded_at = now;
        prev.updated_at = now;
      }

      const created: RawRestaurantSubscriptionRow = {
        id: randomUUID(),
        restaurant_id: params.p_restaurant_id,
        plan_id: plan.id,
        status: params.p_status,
        is_current: true,
        starts_at: params.p_starts_at,
        ends_at: params.p_ends_at,
        plan_code_snapshot: plan.code,
        plan_name_snapshot: plan.name,
        price_amount_snapshot: plan.price_amount,
        currency_snapshot: plan.currency,
        billing_period_snapshot: plan.billing_period,
        limits_snapshot: { ...(plan.limits ?? {}) },
        features_snapshot: { ...(plan.features ?? {}) },
        notes: params.p_notes,
        assigned_by: params.p_actor_user_id,
        superseded_at: null,
        cancelled_at: null,
        cancellation_reason: null,
        created_at: now,
        updated_at: now,
      };
      subscriptions.push(created);

      auditLogs.push({
        action: prev ? "SUBSCRIPTION_PLAN_CHANGED" : "SUBSCRIPTION_ASSIGNED",
        targetType: "restaurant_subscription",
        targetId: created.id,
        restaurantId: params.p_restaurant_id,
        beforeState: prev ? { planCode: prev.plan_code_snapshot } : null,
        afterState: {
          planCode: created.plan_code_snapshot,
          priceAmount: created.price_amount_snapshot,
        },
        actorUserId: params.p_actor_user_id,
      });

      return { data: created, error: null } as never;
    });

  jest
    .spyOn(superadminSubscriptionsDb, "renewSubscriptionRpc")
    .mockImplementation(async (params) => {
      if (!restaurants.has(params.p_restaurant_id)) {
        return {
          data: null,
          error: { code: "P0002", message: "RESTAURANT_NOT_FOUND" },
        } as never;
      }
      const current = subscriptions.find(
        (item) =>
          item.restaurant_id === params.p_restaurant_id && item.is_current,
      );
      if (!current) {
        return {
          data: null,
          error: { code: "P0002", message: "SUBSCRIPTION_NOT_FOUND" },
        } as never;
      }
      if (current.status === "cancelled") {
        return {
          data: null,
          error: {
            code: "22023",
            message: "SUBSCRIPTION_CANCELLED_NOT_RENEWABLE",
          },
        } as never;
      }
      if (
        Date.parse(params.p_new_ends_at) <= Date.parse(current.starts_at) ||
        Date.parse(params.p_new_ends_at) <= Date.parse(current.ends_at)
      ) {
        return {
          data: null,
          error: { code: "22023", message: "INVALID_RENEWAL_DATE" },
        } as never;
      }

      const prevEndsAt = current.ends_at;
      const prevStatus = current.status;
      current.ends_at = params.p_new_ends_at;
      if (
        (current.status === "past_due" || current.status === "expired") &&
        params.p_reactivate_to_active
      ) {
        current.status = "active";
      }
      if (params.p_has_notes) {
        current.notes = params.p_notes;
      }
      current.updated_at = new Date().toISOString();

      auditLogs.push({
        action: "SUBSCRIPTION_RENEWED",
        targetType: "restaurant_subscription",
        targetId: current.id,
        restaurantId: params.p_restaurant_id,
        beforeState: { status: prevStatus, endsAt: prevEndsAt },
        afterState: { status: current.status, endsAt: current.ends_at },
        actorUserId: params.p_actor_user_id,
      });

      return { data: { ...current }, error: null } as never;
    });

  jest
    .spyOn(superadminSubscriptionsDb, "updateSubscriptionRpc")
    .mockImplementation(async (params) => {
      if (!restaurants.has(params.p_restaurant_id)) {
        return {
          data: null,
          error: { code: "P0002", message: "RESTAURANT_NOT_FOUND" },
        } as never;
      }
      const current = subscriptions.find(
        (item) =>
          item.restaurant_id === params.p_restaurant_id && item.is_current,
      );
      if (!current) {
        return {
          data: null,
          error: { code: "P0002", message: "SUBSCRIPTION_NOT_FOUND" },
        } as never;
      }

      const nextStatus = params.p_status ?? current.status;
      if (
        current.status === "cancelled" &&
        (nextStatus !== "cancelled" ||
          (params.p_starts_at && params.p_starts_at !== current.starts_at) ||
          (params.p_ends_at && params.p_ends_at !== current.ends_at))
      ) {
        return {
          data: null,
          error: { code: "22023", message: "SUBSCRIPTION_CANCELLED_IMMUTABLE" },
        } as never;
      }

      const prevStatus = current.status;
      current.status = nextStatus;
      if (params.p_starts_at) current.starts_at = params.p_starts_at;
      if (params.p_ends_at) current.ends_at = params.p_ends_at;
      if (params.p_has_notes) current.notes = params.p_notes;
      if (nextStatus === "cancelled") {
        current.cancelled_at = current.cancelled_at ?? new Date().toISOString();
        current.cancellation_reason =
          params.p_cancellation_reason ??
          params.p_reason ??
          current.cancellation_reason;
      }
      current.updated_at = new Date().toISOString();

      auditLogs.push({
        action:
          prevStatus !== "cancelled" && nextStatus === "cancelled"
            ? "SUBSCRIPTION_CANCELLED"
            : "SUBSCRIPTION_UPDATED",
        targetType: "restaurant_subscription",
        targetId: current.id,
        restaurantId: params.p_restaurant_id,
        beforeState: { status: prevStatus },
        afterState: { status: current.status },
        actorUserId: params.p_actor_user_id,
      });

      return { data: { ...current }, error: null } as never;
    });

  return { restaurants, plans, subscriptions, auditLogs };
}

describe("Superadmin Fase 4 — Planes y suscripciones comerciales", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    superadminRateLimiter.reset();
  });

  // ─────────────────────────────────────────────
  // 1. Aislamiento de Superadmin y rechazo de usuarios normales
  // ─────────────────────────────────────────────

  it("bloquea con 401 sin token y con 403 a usuarios normales en todos los endpoints de planes y suscripciones", async () => {
    const app = buildTestApp();

    expect((await supertest(app).get("/api/v1/superadmin/plans")).status).toBe(
      401,
    );
    expect(
      (await supertest(app).get("/api/v1/superadmin/subscriptions")).status,
    ).toBe(401);

    jest.spyOn(superadminAuthDb, "getUserByToken").mockResolvedValue({
      user: makeMockUser(USER_NORMAL_OWNER, "owner@bistro.com", "Owner Local"),
      error: null,
    });
    jest.spyOn(superadminAuthDb, "findPlatformAdmin").mockResolvedValue({
      data: null,
      error: null,
    } as never);

    expect(
      (
        await supertest(app)
          .get("/api/v1/superadmin/plans")
          .set("Authorization", "Bearer local-owner-jwt")
      ).status,
    ).toBe(403);

    expect(
      (
        await supertest(app)
          .post("/api/v1/superadmin/plans")
          .set("Authorization", "Bearer local-owner-jwt")
          .send({
            code: "test_plan",
            name: "Plan Test",
            priceAmount: 0,
            currency: "USD",
            billingPeriod: "monthly",
          })
      ).status,
    ).toBe(403);

    expect(
      (
        await supertest(app)
          .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
          .set("Authorization", "Bearer local-owner-jwt")
          .send({
            planId: PLAN_1,
            startsAt: "2026-12-01T00:00:00.000Z",
            endsAt: "2027-01-01T00:00:00.000Z",
            status: "active",
          })
      ).status,
    ).toBe(403);

    expect(
      (
        await supertest(app)
          .post(
            `/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription/renew`,
          )
          .set("Authorization", "Bearer local-owner-jwt")
          .send({ endsAt: "2027-02-01T00:00:00.000Z" })
      ).status,
    ).toBe(403);
  });

  // ─────────────────────────────────────────────
  // 2. Creación, edición, código inmutable, catálogo controlado y desactivación
  // ─────────────────────────────────────────────

  it("crea y edita planes con catálogo controlado, permite precio cero, bloquea mutación de code y audita activación/desactivación", async () => {
    const app = buildTestApp();
    mockSuperadminSession();
    const store = createTransactionalStore();

    // Rechaza clave desconocida en limits -> 400
    const unknownLimitRes = await supertest(app)
      .post("/api/v1/superadmin/plans")
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        code: "plan_alpha",
        name: "Plan Alpha",
        priceAmount: 0,
        currency: "USD",
        billingPeriod: "monthly",
        limits: { max_drones: 5 },
      });
    expect(unknownLimitRes.status).toBe(400);
    expect(unknownLimitRes.body.code).toBe("INVALID_PLAN_LIMITS");

    // Rechaza clave desconocida en features -> 400
    const unknownFeatureRes = await supertest(app)
      .post("/api/v1/superadmin/plans")
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        code: "plan_alpha",
        name: "Plan Alpha",
        priceAmount: 0,
        currency: "USD",
        billingPeriod: "monthly",
        features: { crypto_checkout: true },
      });
    expect(unknownFeatureRes.status).toBe(400);
    expect(unknownFeatureRes.body.code).toBe("INVALID_PLAN_FEATURES");

    // Rechaza moneda no admitida -> 400
    const badCurrencyRes = await supertest(app)
      .post("/api/v1/superadmin/plans")
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        code: "plan_alpha",
        name: "Plan Alpha",
        priceAmount: 0,
        currency: "ZZZ",
        billingPeriod: "monthly",
      });
    expect(badCurrencyRes.status).toBe(400);
    expect(badCurrencyRes.body.code).toBe("INVALID_PLAN_CURRENCY");

    // Creación válida con precio cero y límites incluyendo null (ilimitado)
    const createRes = await supertest(app)
      .post("/api/v1/superadmin/plans")
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        code: "plan_alpha",
        name: "Plan Alpha",
        description: "Condiciones acordadas",
        priceAmount: 0,
        currency: "USD",
        billingPeriod: "monthly",
        limits: { max_products: 50, max_tables: null },
        features: { public_orders: true, kds: false },
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data).toMatchObject({
      id: PLAN_1,
      code: "plan_alpha",
      priceAmount: 0,
      currency: "USD",
      isActive: true,
    });
    expect(store.auditLogs.at(-1)?.action).toBe("PLAN_CREATED");

    // Código duplicado -> 409
    const duplicateRes = await supertest(app)
      .post("/api/v1/superadmin/plans")
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        code: "plan_alpha",
        name: "Otro Plan",
        priceAmount: 10,
        currency: "USD",
        billingPeriod: "monthly",
      });
    expect(duplicateRes.status).toBe(409);
    expect(duplicateRes.body.code).toBe("PLAN_CODE_ALREADY_EXISTS");

    // Intentar modificar code -> 400 PLAN_CODE_IMMUTABLE
    const mutateCodeRes = await supertest(app)
      .patch(`/api/v1/superadmin/plans/${PLAN_1}`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ code: "plan_beta", name: "Editado" });
    expect(mutateCodeRes.status).toBe(400);
    expect(mutateCodeRes.body.code).toBe("PLAN_CODE_IMMUTABLE");

    // Desactivar plan -> PLAN_DEACTIVATED
    const deactivateRes = await supertest(app)
      .patch(`/api/v1/superadmin/plans/${PLAN_1}`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ isActive: false });
    expect(deactivateRes.status).toBe(200);
    expect(deactivateRes.body.data.isActive).toBe(false);
    expect(store.auditLogs.at(-1)?.action).toBe("PLAN_DEACTIVATED");

    // Intentar asignar plan inactivo -> 409 PLAN_INACTIVE
    const assignInactiveRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        planId: PLAN_1,
        startsAt: "2026-12-01T00:00:00.000Z",
        endsAt: "2027-01-01T00:00:00.000Z",
        status: "active",
      });
    expect(assignInactiveRes.status).toBe(409);
    expect(assignInactiveRes.body.code).toBe("PLAN_INACTIVE");

    // Reactivar plan -> PLAN_ACTIVATED
    const reactivateRes = await supertest(app)
      .patch(`/api/v1/superadmin/plans/${PLAN_1}`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ isActive: true });
    expect(reactivateRes.status).toBe(200);
    expect(reactivateRes.body.data.isActive).toBe(true);
    expect(store.auditLogs.at(-1)?.action).toBe("PLAN_ACTIVATED");
  });

  // ─────────────────────────────────────────────
  // 3. Snapshots inmutables, asignación inicial, cambio de plan e historial único
  // ─────────────────────────────────────────────

  it("preserva snapshots ante cambios del catálogo, cierra suscripción previa al cambiar de plan e ignora snapshots/assigned_by enviados por cliente", async () => {
    const app = buildTestApp();
    mockSuperadminSession();
    const store = createTransactionalStore();

    // Crear dos planes
    await supertest(app)
      .post("/api/v1/superadmin/plans")
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        code: "plan_one",
        name: "Plan Uno",
        priceAmount: 25,
        currency: "USD",
        billingPeriod: "monthly",
        limits: { max_products: 40 },
        features: { public_orders: true, kds: false },
      });

    await supertest(app)
      .post("/api/v1/superadmin/plans")
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        code: "plan_two",
        name: "Plan Dos",
        priceAmount: 75,
        currency: "EUR",
        billingPeriod: "annual",
        limits: { max_products: null },
        features: { public_orders: true, kds: true, sales_module: true },
      });

    // Asignación inicial intentando falsificar snapshots y assigned_by
    const assignRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        planId: PLAN_1,
        startsAt: "2026-12-01T00:00:00.000Z",
        endsAt: "2027-01-01T00:00:00.000Z",
        status: "trial",
        assignedBy: USER_NORMAL_OWNER,
        assigned_by: USER_NORMAL_OWNER,
        priceAmountSnapshot: 0,
        planSnapshot: { code: "hacked", priceAmount: 0 },
      });

    expect(assignRes.status).toBe(201);
    expect(assignRes.body.data.assignedBy).toBe(USER_SUPERADMIN);
    expect(assignRes.body.data.planSnapshot).toEqual({
      code: "plan_one",
      name: "Plan Uno",
      priceAmount: 25,
      currency: "USD",
      billingPeriod: "monthly",
      limits: { max_products: 40 },
      features: { public_orders: true, kds: false },
    });
    expect(store.auditLogs.at(-1)?.action).toBe("SUBSCRIPTION_ASSIGNED");

    // Modificar el catálogo de PLAN_1 NO debe alterar el snapshot de la suscripción ya asignada
    const editPlanRes = await supertest(app)
      .patch(`/api/v1/superadmin/plans/${PLAN_1}`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        name: "Plan Uno Reajustado",
        priceAmount: 99,
        limits: { max_products: 10 },
      });
    expect(editPlanRes.status).toBe(200);
    expect(store.auditLogs.at(-1)?.action).toBe("PLAN_UPDATED");

    const subAfterEditRes = await supertest(app)
      .get(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt");
    expect(subAfterEditRes.status).toBe(200);
    expect(subAfterEditRes.body.data.current.planSnapshot).toMatchObject({
      code: "plan_one",
      name: "Plan Uno",
      priceAmount: 25,
      limits: { max_products: 40 },
    });

    // Cambiar de plan -> cierra la suscripción previa (is_current=false) y crea nueva (is_current=true)
    const changeRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        planId: PLAN_2,
        startsAt: "2026-12-16T00:00:00.000Z",
        endsAt: "2027-12-16T00:00:00.000Z",
        status: "active",
        reason: "Cambio acordado por cliente",
      });
    expect(changeRes.status).toBe(201);
    expect(store.auditLogs.at(-1)?.action).toBe("SUBSCRIPTION_PLAN_CHANGED");

    // Verificar historial completo y unicidad de is_current=true
    const detailRes = await supertest(app)
      .get(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt");
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.history).toHaveLength(2);

    const currentRows = store.subscriptions.filter(
      (item) => item.restaurant_id === RESTAURANT_A && item.is_current,
    );
    expect(currentRows).toHaveLength(1);
    expect(currentRows[0]?.plan_id).toBe(PLAN_2);

    const previousRow = store.subscriptions.find(
      (item) => item.restaurant_id === RESTAURANT_A && !item.is_current,
    );
    expect(previousRow?.superseded_at).not.toBeNull();
    expect(previousRow?.plan_code_snapshot).toBe("plan_one");
    expect(previousRow?.price_amount_snapshot).toBe(25);
  });

  // ─────────────────────────────────────────────
  // 4. Renovación, cancelación e independencia respecto a restaurants.status
  // ─────────────────────────────────────────────

  it("renueva sin crear nueva fila, exige decisión explícita para reactivar past_due/expired, rechaza cancelar->renovar y mantiene restaurants.status independiente", async () => {
    const app = buildTestApp();
    mockSuperadminSession();
    const store = createTransactionalStore();

    await supertest(app)
      .post("/api/v1/superadmin/plans")
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        code: "plan_std",
        name: "Plan Estándar",
        priceAmount: 30,
        currency: "USD",
        billingPeriod: "monthly",
      });

    await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        planId: PLAN_1,
        startsAt: "2026-10-01T00:00:00.000Z",
        endsAt: "2026-11-01T00:00:00.000Z",
        status: "active",
      });

    // GET devuelve effectiveStatus=expired e isExpiredByDate=true SIN mutar el estado almacenado
    const beforeRenewRes = await supertest(app)
      .get(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt");
    expect(beforeRenewRes.status).toBe(200);
    expect(beforeRenewRes.body.data.current.status).toBe("active");
    expect(beforeRenewRes.body.data.current.effectiveStatus).toBe("expired");
    expect(beforeRenewRes.body.data.current.isExpiredByDate).toBe(true);
    expect(store.subscriptions[0]?.status).toBe("active");

    // Marcar como past_due manualmente
    const pastDueRes = await supertest(app)
      .patch(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ status: "past_due", notes: "Seguimiento administrativo" });
    expect(pastDueRes.status).toBe(200);
    expect(pastDueRes.body.data.status).toBe("past_due");
    expect(pastDueRes.body.data.effectiveStatus).toBe("past_due");
    expect(store.auditLogs.at(-1)?.action).toBe("SUBSCRIPTION_UPDATED");

    // Renovar con fecha anterior o igual al vencimiento actual -> 400
    const badRenewDateRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription/renew`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ endsAt: "2026-11-01T00:00:00.000Z" });
    expect(badRenewDateRes.status).toBe(400);
    expect(badRenewDateRes.body.code).toBe("INVALID_RENEWAL_DATE");

    // Renovar past_due SIN reactivateToActive => conserva past_due y no crea nueva fila
    const renewKeepStatusRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription/renew`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        endsAt: "2027-02-01T00:00:00.000Z",
        notes: "Prórroga acordada",
      });
    expect(renewKeepStatusRes.status).toBe(200);
    expect(renewKeepStatusRes.body.data.status).toBe("past_due");
    expect(store.subscriptions).toHaveLength(1);
    expect(store.auditLogs.at(-1)?.action).toBe("SUBSCRIPTION_RENEWED");

    // Renovar past_due CON reactivateToActive: true => reactiva explícitamente a active
    const renewReactivateRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription/renew`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        endsAt: "2027-03-01T00:00:00.000Z",
        reactivateToActive: true,
      });
    expect(renewReactivateRes.status).toBe(200);
    expect(renewReactivateRes.body.data.status).toBe("active");
    expect(store.subscriptions).toHaveLength(1);

    // Cancelar suscripción -> permanece is_current=true, audita SUBSCRIPTION_CANCELLED y NO suspende el restaurante
    const cancelRes = await supertest(app)
      .patch(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        status: "cancelled",
        cancellationReason: "Solicitud del comercio",
      });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe("cancelled");
    expect(cancelRes.body.data.isCurrent).toBe(true);
    expect(cancelRes.body.data.cancellationReason).toBe(
      "Solicitud del comercio",
    );
    expect(store.auditLogs.at(-1)?.action).toBe("SUBSCRIPTION_CANCELLED");

    // Renovar una suscripción cancelada -> 409
    const renewCancelledRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription/renew`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ endsAt: "2027-06-01T00:00:00.000Z" });
    expect(renewCancelledRes.status).toBe(409);
    expect(renewCancelledRes.body.code).toBe(
      "SUBSCRIPTION_CANCELLED_NOT_RENEWABLE",
    );

    // Intentar reactivar vía PATCH una cancelada -> 409
    const patchCancelledRes = await supertest(app)
      .patch(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({ status: "active" });
    expect(patchCancelledRes.status).toBe(409);
    expect(patchCancelledRes.body.code).toBe("SUBSCRIPTION_CANCELLED_IMMUTABLE");

    // Verificar independencia respecto a restaurants.status: el restaurante sigue active y operativo
    expect(store.restaurants.get(RESTAURANT_A)?.status).toBe("active");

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
          restaurant_id: RESTAURANT_A,
          role: "owner",
        },
      ],
      error: null,
    } as never);
    jest.spyOn(authMiddlewareDb, "getRestaurantStatus").mockResolvedValue({
      data: { status: "active" },
      error: null,
    } as never);

    const tenantMutateRes = await supertest(app)
      .patch("/api/v1/test-tenant/mutate")
      .set("Authorization", "Bearer owner-jwt");
    expect(tenantMutateRes.status).toBe(200);
    expect(tenantMutateRes.body.restaurantStatus).toBe("active");
  });

  // ─────────────────────────────────────────────
  // 5. Cálculo de estados efectivos en todos los casos
  // ─────────────────────────────────────────────

  it("calcula effectiveStatus e isExpiredByDate exactamente según las reglas aprobadas", () => {
    const now = Date.parse("2026-12-16T12:00:00.000Z");
    const past = "2026-12-15T12:00:00.000Z";
    const future = "2027-01-16T12:00:00.000Z";

    expect(computeSubscriptionEffectiveState("trial", past, now)).toEqual({
      effectiveStatus: "expired",
      isExpiredByDate: true,
    });
    expect(computeSubscriptionEffectiveState("trial", future, now)).toEqual({
      effectiveStatus: "trial",
      isExpiredByDate: false,
    });
    expect(computeSubscriptionEffectiveState("active", past, now)).toEqual({
      effectiveStatus: "expired",
      isExpiredByDate: true,
    });
    expect(computeSubscriptionEffectiveState("active", future, now)).toEqual({
      effectiveStatus: "active",
      isExpiredByDate: false,
    });
    expect(computeSubscriptionEffectiveState("past_due", past, now)).toEqual({
      effectiveStatus: "past_due",
      isExpiredByDate: true,
    });
    expect(computeSubscriptionEffectiveState("expired", future, now)).toEqual({
      effectiveStatus: "expired",
      isExpiredByDate: false,
    });
    expect(computeSubscriptionEffectiveState("cancelled", past, now)).toEqual({
      effectiveStatus: "cancelled",
      isExpiredByDate: true,
    });
  });

  // ─────────────────────────────────────────────
  // 6. Concurrencia, auditoría atómica y compatibilidad con endpoints existentes
  // ─────────────────────────────────────────────

  it("maneja conflicto de concurrencia (23505 -> 409) y rollback atómico sin fugar errores SQL crudos", async () => {
    const app = buildTestApp();
    mockSuperadminSession();

    jest
      .spyOn(superadminSubscriptionsDb, "assignSubscriptionRpc")
      .mockResolvedValueOnce({
        data: null,
        error: {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "restaurant_subscriptions_one_current_per_restaurant_unique"',
        },
      } as never);

    const conflictRes = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        planId: PLAN_1,
        startsAt: "2026-12-01T00:00:00.000Z",
        endsAt: "2027-01-01T00:00:00.000Z",
        status: "active",
      });

    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.code).toBe("CONCURRENT_SUBSCRIPTION_UPDATE");
    expect(conflictRes.body.error).not.toContain("unique constraint");
  });

  it("enriquece GET /superadmin/restaurants con currentSubscription en una sola consulta batch (sin N+1) y null para restaurantes sin suscripción", async () => {
    const app = buildTestApp();
    mockSuperadminSession();
    const store = createTransactionalStore();

    await supertest(app)
      .post("/api/v1/superadmin/plans")
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        code: "plan_batch",
        name: "Plan Batch",
        priceAmount: 45,
        currency: "USD",
        billingPeriod: "monthly",
      });

    await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${RESTAURANT_A}/subscription`)
      .set("Authorization", "Bearer superadmin-jwt")
      .send({
        planId: PLAN_1,
        startsAt: "2026-12-01T00:00:00.000Z",
        endsAt: "2027-01-01T00:00:00.000Z",
        status: "active",
      });

    jest.spyOn(superadminDb, "listRestaurants").mockResolvedValue({
      data: [
        {
          id: RESTAURANT_A,
          public_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          name: "Bistró Central",
          slug: "bistro-central",
          status: "active",
          currency: "USD",
          timezone: "America/Caracas",
          public_page_published: true,
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z",
          suspended_at: null,
          suspended_reason: null,
        },
        {
          id: RESTAURANT_B,
          public_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          name: "Café Norte",
          slug: "cafe-norte",
          status: "active",
          currency: "USD",
          timezone: "America/Caracas",
          public_page_published: false,
          created_at: "2026-01-02T00:00:00.000Z",
          updated_at: "2026-01-02T00:00:00.000Z",
          suspended_at: null,
          suspended_reason: null,
        },
      ],
      count: 2,
      error: null,
    } as never);
    jest.spyOn(superadminDb, "listMembersByRestaurantIds").mockResolvedValue({
      data: [],
      error: null,
    } as never);

    const batchSpy = jest.spyOn(
      superadminSubscriptionsDb,
      "listCurrentSubscriptionsByRestaurantIds",
    );

    const listRes = await supertest(app)
      .get("/api/v1/superadmin/restaurants")
      .set("Authorization", "Bearer superadmin-jwt");

    expect(listRes.status).toBe(200);
    expect(batchSpy).toHaveBeenCalledTimes(1);
    expect(listRes.body.data.items).toHaveLength(2);
    expect(listRes.body.data.items[0].currentSubscription).toMatchObject({
      status: "active",
      effectiveStatus: "active",
      planSnapshot: {
        code: "plan_batch",
        name: "Plan Batch",
        priceAmount: 45,
        currency: "USD",
      },
    });
    expect(listRes.body.data.items[1].currentSubscription).toBeNull();
    expect(store.auditLogs.length).toBeGreaterThanOrEqual(2);
  });
});
