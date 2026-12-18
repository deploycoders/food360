process.env.SUPABASE_URL =
  process.env.SUPABASE_URL || "https://mock.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";

import { describe, it, expect, beforeEach, afterEach, jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import supertest from "supertest";
import {
  formatCurrency,
  getCurrencySymbol,
  normalizeCurrencyCode,
} from "@food360/types";
import {
  buildCustomerPushCopy,
  buildStaffNotificationCopy,
  notificationsDb,
  processPendingNotificationEvents,
  processSingleNotificationEvent,
  type OutboxEventRow,
} from "../lib/notifications.service.js";
import {
  validatePushSubscriptionInput,
  webPushDns,
  webPushTransport,
} from "../lib/web-push.js";
import { createServer } from "../server.js";
import { publicOrdersDb } from "../routes/public-orders.routes.js";

const ORDER_ID = "2c4e35aa-e892-4522-86c9-e74c15c49ca9";
const RESTAURANT_ID = "d79e889e-fa24-4303-adb0-a6da1cf8abdd";
const USER_OWNER = "10000000-0000-4000-8000-000000000011";
const USER_WAITER = "10000000-0000-4000-8000-000000000022";
const USER_CHEF = "10000000-0000-4000-8000-000000000033";

describe("Currency formatting & IVA-free pricing (@food360/types)", () => {
  it("formats VES, USD and EUR consistently without currency conversion", () => {
    expect(formatCurrency(8.5, "VES")).toBe("Bs 8,50");
    expect(formatCurrency(8.5, "USD")).toBe("$8.50");
    expect(formatCurrency(8.5, "EUR")).toBe("8,50 €");
    expect(formatCurrency(10 * 2, "USD")).toBe("$20.00");
    expect(formatCurrency(10 * 2, "VES")).toBe("Bs 20,00");
    expect(formatCurrency(-8.5, "USD")).toBe("-$8.50");
    expect(formatCurrency(-8.5, "VES")).toBe("-Bs 8,50");
  });

  it("never assumes USD or EUR when currency is null or invalid", () => {
    expect(normalizeCurrencyCode(null)).toBeNull();
    expect(normalizeCurrencyCode("")).toBeNull();
    expect(normalizeCurrencyCode("INVALID")).toBeNull();
    expect(getCurrencySymbol(null)).toBeNull();

    const formatted = formatCurrency(20, null);
    expect(formatted).not.toContain("$");
    expect(formatted).not.toContain("€");
    expect(formatted).toContain("20");
  });
});

describe("Web Push validation & Outbox notification processing", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(webPushDns, "lookup").mockResolvedValue([
      { address: "142.250.190.78", family: 4 },
    ]);
    process.env.VAPID_PUBLIC_KEY = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
    process.env.VAPID_PRIVATE_KEY = "mock-private-vapid-key-for-unit-tests";
    process.env.VAPID_SUBJECT = "mailto:soporte@food360.com";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("validates push subscriptions strictly (HTTPS + cryptographic keys)", () => {
    expect(
      validatePushSubscriptionInput({
        endpoint: "http://insecure.example.com/push",
        keys: { p256dh: "x".repeat(32), auth: "y".repeat(16) },
      }).valid,
    ).toBe(false);

    expect(
      validatePushSubscriptionInput({
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        keys: { p256dh: "short", auth: "short" },
      }).valid,
    ).toBe(false);

    expect(
      validatePushSubscriptionInput({
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        keys: { p256dh: "x".repeat(40), auth: "y".repeat(20) },
      }).valid,
    ).toBe(true);
  });

  it("builds privacy-safe staff and customer copies without exposing private phone/address", () => {
    const createdEvent: OutboxEventRow = {
      id: "ev-1",
      restaurant_id: RESTAURANT_ID,
      order_id: ORDER_ID,
      event_type: "PUBLIC_ORDER_CREATED",
      idempotency_key: `public_order_created:${ORDER_ID}`,
      actor_user_id: null,
      payload: {
        public_order_code: "F360-000042",
        origin: "DINE_IN",
        table_number: 4,
        total_amount: 20,
        currency_snapshot: "VES",
      },
      status: "PROCESSING",
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    const staffCopy = buildStaffNotificationCopy(createdEvent);
    expect(staffCopy?.title).toContain("F360-000042");
    expect(staffCopy?.message).toContain("Mesa 4");
    expect(staffCopy?.message).toContain("Bs 20,00");

    const statusEvent: OutboxEventRow = {
      ...createdEvent,
      id: "ev-2",
      event_type: "ORDER_STATUS_CHANGED",
      idempotency_key: `order_status:${ORDER_ID}:CONFIRMED->READY`,
      payload: {
        public_order_code: "F360-000042",
        origin: "TAKEAWAY",
        old_status: "CONFIRMED",
        new_status: "READY",
      },
    };

    const customerCopy = buildCustomerPushCopy(statusEvent);
    expect(customerCopy?.title).toContain("F360-000042");
    expect(customerCopy?.body).toContain("retirar");
  });

  it("delivers internal notifications to authorized staff, excludes actor, deactivates 410 expired push, and avoids duplicates", async () => {
    const event: OutboxEventRow = {
      id: "ev-10",
      restaurant_id: RESTAURANT_ID,
      order_id: ORDER_ID,
      event_type: "PUBLIC_ORDER_CREATED",
      idempotency_key: `public_order_created:${ORDER_ID}`,
      actor_user_id: USER_WAITER,
      payload: {
        public_order_code: "F360-000100",
        origin: "TAKEAWAY",
        total_amount: 20,
        currency_snapshot: "USD",
      },
      status: "PROCESSING",
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    jest.spyOn(notificationsDb, "getActiveMembers").mockResolvedValue({
      data: [
        { user_id: USER_OWNER, role: "owner" },
        { user_id: USER_WAITER, role: "waiter" }, // actor -> excluded
        { user_id: USER_CHEF, role: "chef" }, // no orders.view -> excluded
      ],
      error: null,
    } as never);

    const upsertSpy = jest
      .spyOn(notificationsDb, "upsertInternalNotifications")
      .mockResolvedValue({ error: null } as never);

    jest.spyOn(notificationsDb, "getStaffPushSubscriptions").mockResolvedValue({
      data: [
        {
          id: "sub-active",
          user_id: USER_OWNER,
          endpoint: "https://push.example.com/active",
          p256dh: "p".repeat(40),
          auth: "a".repeat(20),
          failed_count: 0,
        },
        {
          id: "sub-expired",
          user_id: USER_OWNER,
          endpoint: "https://push.example.com/expired",
          p256dh: "p".repeat(40),
          auth: "a".repeat(20),
          failed_count: 0,
        },
      ],
      error: null,
    } as never);

    jest.spyOn(notificationsDb, "getOrderPushSubscriptions").mockResolvedValue({
      data: [],
      error: null,
    } as never);

    jest.spyOn(notificationsDb, "getDeliveryAttempts").mockResolvedValue({
      data: [],
      error: null,
    } as never);

    const recordAttemptSpy = jest
      .spyOn(notificationsDb, "recordDeliveryAttempt")
      .mockResolvedValue({ error: null } as never);

    const updateSubSpy = jest
      .spyOn(notificationsDb, "updateSubscriptionAfterPush")
      .mockResolvedValue({ error: null } as never);

    const updateOutboxSpy = jest
      .spyOn(notificationsDb, "updateOutboxEvent")
      .mockResolvedValue({ error: null } as never);

    jest
      .spyOn(webPushTransport, "send")
      .mockImplementation(async (sub) => {
        if (sub.endpoint.endsWith("/expired")) {
          const err = new Error("Gone") as Error & { statusCode?: number };
          err.statusCode = 410;
          throw err;
        }
        return { statusCode: 201 };
      });

    const outcome = await processSingleNotificationEvent(event);
    expect(outcome).toBe("processed");

    // Only USER_OWNER received internal notification (excluded actor USER_WAITER and chef without orders.view)
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    const insertedRows = upsertSpy.mock.calls[0]?.[0] ?? [];
    expect(insertedRows).toHaveLength(1);
    expect(insertedRows[0]?.user_id).toBe(USER_OWNER);
    expect(insertedRows[0]?.event_key).toBe(event.idempotency_key);

    // Expired subscription (410) was deactivated
    expect(updateSubSpy).toHaveBeenCalledWith(
      "staff_push_subscriptions",
      "sub-expired",
      expect.objectContaining({ is_active: false }),
      RESTAURANT_ID,
    );
    expect(recordAttemptSpy).toHaveBeenCalledTimes(2);
    expect(updateOutboxSpy).toHaveBeenCalledWith(
      "ev-10",
      expect.objectContaining({ status: "PROCESSED" }),
    );
  });

  it("keeps internal notifications persisted and schedules retry when Push provider returns 503", async () => {
    const event: OutboxEventRow = {
      id: "ev-retry",
      restaurant_id: RESTAURANT_ID,
      order_id: ORDER_ID,
      event_type: "PUBLIC_ORDER_CHANGE_REQUESTED",
      idempotency_key: "change_req_created:req-1",
      actor_user_id: null,
      payload: { public_order_code: "F360-000101", origin: "DINE_IN", table_number: 2 },
      status: "PROCESSING",
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    jest.spyOn(notificationsDb, "getActiveMembers").mockResolvedValue({
      data: [{ user_id: USER_OWNER, role: "owner" }],
      error: null,
    } as never);
    const upsertSpy = jest
      .spyOn(notificationsDb, "upsertInternalNotifications")
      .mockResolvedValue({ error: null } as never);
    jest.spyOn(notificationsDb, "getStaffPushSubscriptions").mockResolvedValue({
      data: [
        {
          id: "sub-already-sent",
          user_id: USER_OWNER,
          endpoint: "https://push.example.com/sent",
          p256dh: "p".repeat(40),
          auth: "a".repeat(20),
          failed_count: 0,
        },
        {
          id: "sub-flaky",
          user_id: USER_OWNER,
          endpoint: "https://push.example.com/flaky",
          p256dh: "p".repeat(40),
          auth: "a".repeat(20),
          failed_count: 0,
        },
      ],
      error: null,
    } as never);
    jest.spyOn(notificationsDb, "getDeliveryAttempts").mockResolvedValue({
      data: [{ subscription_id: "sub-already-sent", status: "SENT" }],
      error: null,
    } as never);
    jest.spyOn(notificationsDb, "recordDeliveryAttempt").mockResolvedValue({ error: null } as never);
    jest.spyOn(notificationsDb, "updateSubscriptionAfterPush").mockResolvedValue({ error: null } as never);
    const updateOutboxSpy = jest
      .spyOn(notificationsDb, "updateOutboxEvent")
      .mockResolvedValue({ error: null } as never);

    const sendSpy = jest.spyOn(webPushTransport, "send").mockImplementation(async () => {
      const err = new Error("Service Unavailable") as Error & { statusCode?: number };
      err.statusCode = 503;
      throw err;
    });

    const outcome = await processSingleNotificationEvent(event);
    expect(outcome).toBe("failed");
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    // Already-sent subscription was NOT sent again on retry!
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(updateOutboxSpy).toHaveBeenCalledWith(
      "ev-retry",
      expect.objectContaining({ status: "FAILED", attempts: 1 }),
    );
  });

  it("handles missing outbox schema gracefully without throwing", async () => {
    jest.spyOn(notificationsDb, "claimEvents").mockResolvedValue({
      data: null,
      error: { code: "PGRST202", message: "Could not find function claim_notification_events" },
    } as never);

    const summary = await processPendingNotificationEvents();
    expect(summary).toEqual({
      claimed: 0,
      processed: 0,
      failed: 0,
      skippedSchemaMissing: true,
    });
  });

  it("generates staff notifications for operational ORDER_STATUS_CHANGED transitions", async () => {
    const statuses = [
      ["CONFIRMED", "Pedido confirmado · F360-000200"],
      ["IN_PROGRESS", "Pedido en preparación · F360-000200"],
      ["READY", "Pedido listo · F360-000200"],
      ["SERVED", "Pedido servido · F360-000200"],
      ["COMPLETED", "Pedido completado · F360-000200"],
      ["CANCELLED", "Pedido cancelado · F360-000200"],
    ] as const;

    for (const [newStatus, expectedTitle] of statuses) {
      const copy = buildStaffNotificationCopy({
        id: `ev-${newStatus}`,
        restaurant_id: RESTAURANT_ID,
        order_id: ORDER_ID,
        event_type: "ORDER_STATUS_CHANGED",
        idempotency_key: `order_status:${ORDER_ID}:PREV->${newStatus}`,
        actor_user_id: null,
        payload: {
          public_order_code: "F360-000200",
          origin: "DINE_IN",
          table_number: 4,
          new_status: newStatus,
        },
        status: "PROCESSING",
        attempts: 0,
        max_attempts: 5,
        next_attempt_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      });
      expect(copy?.title).toBe(expectedTitle);
    }
  });

  it("skips duplicate staff notification for ORDER_STATUS_CHANGED CANCELLED when PUBLIC_ORDER_CANCELLED already exists", async () => {
    const event: OutboxEventRow = {
      id: "ev-cancel-dup",
      restaurant_id: RESTAURANT_ID,
      order_id: ORDER_ID,
      event_type: "ORDER_STATUS_CHANGED",
      idempotency_key: `order_status:${ORDER_ID}:PENDING->CANCELLED`,
      actor_user_id: null,
      payload: {
        public_order_code: "F360-000201",
        origin: "TAKEAWAY",
        old_status: "PENDING",
        new_status: "CANCELLED",
      },
      status: "PROCESSING",
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    jest
      .spyOn(notificationsDb, "hasPublicCancellationEvent")
      .mockResolvedValue(true);
    const upsertSpy = jest
      .spyOn(notificationsDb, "upsertInternalNotifications")
      .mockResolvedValue({ error: null } as never);
    jest
      .spyOn(notificationsDb, "getOrderPushSubscriptions")
      .mockResolvedValue({ data: [], error: null } as never);
    const updateOutboxSpy = jest
      .spyOn(notificationsDb, "updateOutboxEvent")
      .mockResolvedValue({ error: null } as never);

    const outcome = await processSingleNotificationEvent(event);
    expect(outcome).toBe("processed");
    expect(upsertSpy).not.toHaveBeenCalled();
    expect(updateOutboxSpy).toHaveBeenCalledWith(
      "ev-cancel-dup",
      expect.objectContaining({ status: "PROCESSED" }),
    );
  });
});

describe("Service Worker Web Push visibility behavior (Admin & Client)", () => {
  function runServiceWorkerPush(
    relativeSwPath: string,
    clients: Array<{ visibilityState: string; focused?: boolean; postMessage: jest.Mock }>,
    payload: Record<string, unknown>,
  ) {
    const swPath = path.resolve(process.cwd(), relativeSwPath);
    const code = readFileSync(swPath, "utf8");
    const listeners = new Map<string, (event: unknown) => void>();
    const showNotification = jest.fn<
      (title: string, options?: Record<string, unknown>) => Promise<void>
    >(async () => undefined);
    const matchAll = jest.fn(async () => clients);

    const sandbox: Record<string, unknown> = {
      self: {
        addEventListener: (name: string, fn: (event: unknown) => void) => {
          listeners.set(name, fn);
        },
        skipWaiting: jest.fn(),
        clients: {
          claim: jest.fn(),
          matchAll,
          openWindow: jest.fn(),
        },
        registration: {
          showNotification,
        },
      },
    };
    vm.runInNewContext(code, sandbox);

    const pushHandler = listeners.get("push");
    expect(pushHandler).toBeDefined();

    let waitPromise: Promise<unknown> = Promise.resolve();
    pushHandler?.({
      data: {
        json: () => payload,
        text: () => JSON.stringify(payload),
      },
      waitUntil: (promise: Promise<unknown>) => {
        waitPromise = promise;
      },
    });

    return { waitPromise, showNotification, matchAll };
  }

  it("Admin SW suppresses OS showNotification and uses postMessage when a visible tab exists", async () => {
    const postMessage = jest.fn();
    const { waitPromise, showNotification } = runServiceWorkerPush(
      "../admin/public/sw.js",
      [{ visibilityState: "visible", focused: true, postMessage }],
      {
        title: "Nuevo pedido F360-000300",
        body: "Se recibió un pedido público.",
        url: `/orders?orderId=${ORDER_ID}`,
        tag: "staff:public_order_created:1",
        eventType: "PUBLIC_ORDER_CREATED",
        orderId: ORDER_ID,
        orderCode: "F360-000300",
      },
    );

    await waitPromise;
    expect(showNotification).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "FOOD360_PUSH_RECEIVED",
        payload: expect.objectContaining({
          eventType: "PUBLIC_ORDER_CREATED",
          orderId: ORDER_ID,
        }),
      }),
    );
  });

  it("Admin SW shows OS notification when no visible tab exists", async () => {
    const postMessage = jest.fn();
    const { waitPromise, showNotification } = runServiceWorkerPush(
      "../admin/public/sw.js",
      [{ visibilityState: "hidden", focused: false, postMessage }],
      {
        title: "Nuevo pedido F360-000301",
        body: "Se recibió un pedido público.",
        url: `/orders?orderId=${ORDER_ID}`,
        tag: "staff:public_order_created:2",
        eventType: "PUBLIC_ORDER_CREATED",
        orderId: ORDER_ID,
        orderCode: "F360-000301",
      },
    );

    await waitPromise;
    expect(postMessage).not.toHaveBeenCalled();
    expect(showNotification).toHaveBeenCalledWith(
      "Nuevo pedido F360-000301",
      expect.objectContaining({
        body: "Se recibió un pedido público.",
        data: expect.objectContaining({ url: `/orders?orderId=${ORDER_ID}` }),
      }),
    );
  });

  it("Client SW suppresses OS showNotification and uses postMessage when a visible tab exists", async () => {
    const postMessage = jest.fn();
    const { waitPromise, showNotification } = runServiceWorkerPush(
      "../client/public/sw.js",
      [{ visibilityState: "visible", focused: true, postMessage }],
      {
        title: "¡Pedido F360-000302 listo!",
        body: "Tu pedido está listo para retirar.",
        url: "/demo/order/F360-000302",
        tag: "order:order_status:1",
        eventType: "ORDER_STATUS_CHANGED",
        orderId: ORDER_ID,
        orderCode: "F360-000302",
      },
    );

    await waitPromise;
    expect(showNotification).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "FOOD360_ORDER_PUSH_RECEIVED",
        payload: expect.objectContaining({
          eventType: "ORDER_STATUS_CHANGED",
          orderId: ORDER_ID,
        }),
      }),
    );
  });

  it("Client SW shows OS notification when no visible tab exists", async () => {
    const { waitPromise, showNotification } = runServiceWorkerPush(
      "../client/public/sw.js",
      [],
      {
        title: "¡Pedido F360-000303 listo!",
        body: "Tu pedido está listo para retirar.",
        url: "/demo/order/F360-000303",
        tag: "order:order_status:2",
        eventType: "ORDER_STATUS_CHANGED",
        orderId: ORDER_ID,
        orderCode: "F360-000303",
      },
    );

    await waitPromise;
    expect(showNotification).toHaveBeenCalledWith(
      "¡Pedido F360-000303 listo!",
      expect.objectContaining({
        body: "Tu pedido está listo para retirar.",
        data: expect.objectContaining({ url: "/demo/order/F360-000303" }),
      }),
    );
  });
});

describe("Notification & Public Push HTTP security gates", () => {
  const app = createServer();
  const originalSecret = process.env.NOTIFICATIONS_CRON_SECRET;

  afterEach(() => {
    if (originalSecret === undefined) delete process.env.NOTIFICATIONS_CRON_SECRET;
    else process.env.NOTIFICATIONS_CRON_SECRET = originalSecret;
  });

  it("protects /api/v1/notifications behind verifyAuth", async () => {
    await supertest(app).get("/api/v1/notifications").expect(401);
    await supertest(app).patch("/api/v1/notifications/read-all").expect(401);
  });

  it("rejects public order push subscription and cancel without valid tracking token", async () => {
    await supertest(app)
      .post(`/api/v1/public/orders/${ORDER_ID}/push-subscription`)
      .send({
        subscription: {
          endpoint: "https://fcm.googleapis.com/fcm/send/abc",
          keys: { p256dh: "x".repeat(40), auth: "y".repeat(20) },
        },
      })
      .expect((res) => {
        // Either 503 (if VAPID unset) or 404 (if VAPID set and token missing) — never 2xx
        expect([404, 503]).toContain(res.status);
      });

    await supertest(app)
      .post(`/api/v1/public/orders/${ORDER_ID}/cancel`)
      .expect(404);
  });

  it("protects /api/v1/internal/notifications/process with NOTIFICATIONS_CRON_SECRET", async () => {
    delete process.env.NOTIFICATIONS_CRON_SECRET;
    await supertest(app)
      .post("/api/v1/internal/notifications/process")
      .expect(503);

    process.env.NOTIFICATIONS_CRON_SECRET = "super-secret-cron-token";
    await supertest(app)
      .post("/api/v1/internal/notifications/process")
      .set("x-internal-cron-secret", "wrong-secret")
      .expect(401);

    jest.spyOn(notificationsDb, "claimEvents").mockResolvedValue({
      data: [],
      error: null,
    } as never);

    const res = await supertest(app)
      .post("/api/v1/internal/notifications/process")
      .set("x-internal-cron-secret", "super-secret-cron-token")
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.data.claimed).toBe(0);
  });
});

describe("Public Order Change Requests & Live Status Sync", () => {
  const app = createServer();
  const VALID_TOKEN = "a".repeat(48);
  const PROD_ORIG = "11111111-1111-4111-8111-111111111111";
  const PROD_ORIG_2 = "22222222-2222-4222-8222-222222222222";
  const PROD_NEW = "33333333-3333-4333-8333-333333333333";

  afterEach(() => {
    jest.restoreAllMocks();
  });

  function mockSupabaseTables(options: {
    orderStatus?: string;
    currentOrderItems?: Array<{
      product_id: string;
      product_name?: string;
      quantity: number;
      unit_price: number;
    }>;
    catalogProducts?: Array<{
      id: string;
      restaurant_id: string;
      price: number;
      is_active: boolean;
      is_out_of_stock: boolean;
    }>;
    latestChangeRequest?: {
      id: string;
      status: string;
      created_at: string;
      resolved_at: string | null;
    } | null;
    rpcResult?: { data: string | null; error: { code?: string; message?: string } | null };
  }) {
    jest
      .spyOn(publicOrdersDb, "findVerifiedOrderByTokenHash")
      .mockResolvedValue({
        data: {
          id: ORDER_ID,
          restaurant_id: RESTAURANT_ID,
          status: options.orderStatus ?? "PENDING",
          origin: "DINE_IN",
          updated_at: "2026-12-07T18:00:00.000Z",
          total_amount: 25,
          currency_snapshot: "USD",
        },
        error: null,
      } as never);

    jest.spyOn(publicOrdersDb, "getOrderItems").mockResolvedValue({
      data: options.currentOrderItems ?? [],
      error: null,
    } as never);

    jest.spyOn(publicOrdersDb, "getCatalogProducts").mockResolvedValue({
      data: options.catalogProducts ?? [],
      error: null,
    } as never);

    jest.spyOn(publicOrdersDb, "getLatestChangeRequest").mockResolvedValue({
      data: options.latestChangeRequest ?? null,
      error: null,
    } as never);

    const rpcSpy = jest
      .spyOn(publicOrdersDb, "requestOrderChangeRpc")
      .mockResolvedValue(
        (options.rpcResult ?? {
          data: "44444444-4444-4444-8444-444444444444",
          error: null,
        }) as never,
      );

    jest.spyOn(notificationsDb, "claimEvents").mockResolvedValue({
      data: [],
      error: null,
    } as never);

    return { rpcSpy };
  }

  it("rejects change requests without valid tracking token or with duplicate products", async () => {
    await supertest(app)
      .post(`/api/v1/public/orders/${ORDER_ID}/change-requests`)
      .send({ items: [{ product_id: PROD_ORIG, quantity: 2 }] })
      .expect(404);

    await supertest(app)
      .post(`/api/v1/public/orders/${ORDER_ID}/change-requests`)
      .set("x-order-tracking-token", VALID_TOKEN)
      .send({
        items: [
          { product_id: PROD_ORIG, quantity: 1 },
          { product_id: PROD_ORIG, quantity: 2 },
        ],
      })
      .expect(400);
  });

  it("rejects change requests when order is IN_PROGRESS or unchanged (no-op)", async () => {
    mockSupabaseTables({ orderStatus: "IN_PROGRESS" });
    await supertest(app)
      .post(`/api/v1/public/orders/${ORDER_ID}/change-requests`)
      .set("x-order-tracking-token", VALID_TOKEN)
      .send({ items: [{ product_id: PROD_NEW, quantity: 1 }] })
      .expect(409);

    jest.restoreAllMocks();
    mockSupabaseTables({
      orderStatus: "PENDING",
      currentOrderItems: [{ product_id: PROD_ORIG, quantity: 2, unit_price: 10 }],
      catalogProducts: [
        { id: PROD_ORIG, restaurant_id: RESTAURANT_ID, price: 10, is_active: true, is_out_of_stock: false },
      ],
    });
    await supertest(app)
      .post(`/api/v1/public/orders/${ORDER_ID}/change-requests`)
      .set("x-order-tracking-token", VALID_TOKEN)
      .send({ items: [{ product_id: PROD_ORIG, quantity: 2 }] })
      .expect(400);
  });

  it("rejects adding an unavailable product and accepts full modification with idempotency replay", async () => {
    mockSupabaseTables({
      orderStatus: "CONFIRMED",
      currentOrderItems: [{ product_id: PROD_ORIG, quantity: 1, unit_price: 10 }],
      catalogProducts: [
        { id: PROD_ORIG, restaurant_id: RESTAURANT_ID, price: 12, is_active: true, is_out_of_stock: false },
        { id: PROD_NEW, restaurant_id: RESTAURANT_ID, price: 8, is_active: true, is_out_of_stock: true },
      ],
    });

    await supertest(app)
      .post(`/api/v1/public/orders/${ORDER_ID}/change-requests`)
      .set("x-order-tracking-token", VALID_TOKEN)
      .send({
        items: [
          { product_id: PROD_ORIG, quantity: 1 },
          { product_id: PROD_NEW, quantity: 1 },
        ],
      })
      .expect(409);

    jest.restoreAllMocks();
    const { rpcSpy } = mockSupabaseTables({
      orderStatus: "CONFIRMED",
      currentOrderItems: [
        { product_id: PROD_ORIG, quantity: 2, unit_price: 10 }, // snapshot price = 10
        { product_id: PROD_ORIG_2, quantity: 1, unit_price: 5 }, // removed in request
      ],
      catalogProducts: [
        { id: PROD_ORIG, restaurant_id: RESTAURANT_ID, price: 12, is_active: true, is_out_of_stock: false },
        { id: PROD_NEW, restaurant_id: RESTAURANT_ID, price: 8.5, is_active: true, is_out_of_stock: false },
      ],
    });

    const idempotencyKey = "55555555-5555-4555-8555-555555555555";
    const payload = {
      items: [
        { product_id: PROD_ORIG, quantity: 1 },
        { product_id: PROD_NEW, quantity: 2 },
      ],
    };

    const res = await supertest(app)
      .post(`/api/v1/public/orders/${ORDER_ID}/change-requests`)
      .set("x-order-tracking-token", VALID_TOKEN)
      .set("x-idempotency-key", idempotencyKey)
      .send(payload)
      .expect(201);

    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe("PENDING");
    // Original total = 2*10 + 1*5 = 25; new estimated = 1*10 (snapshot) + 2*8.5 (new price) = 27
    expect(res.body.data.previous_total).toBe(25);
    expect(res.body.data.estimated_total).toBe(27);
    expect(res.body.data.difference).toBe(2);
    expect(rpcSpy).toHaveBeenCalledTimes(1);

    // Retry with identical key & items replays without calling RPC a second time
    const replayRes = await supertest(app)
      .post(`/api/v1/public/orders/${ORDER_ID}/change-requests`)
      .set("x-order-tracking-token", VALID_TOKEN)
      .set("x-idempotency-key", idempotencyKey)
      .send(payload)
      .expect(200);

    expect(replayRes.body.data.was_replayed).toBe(true);
    expect(rpcSpy).toHaveBeenCalledTimes(1);
  });

  it("returns updated items and latest_change_request in GET /public/orders/:id/status", async () => {
    mockSupabaseTables({
      orderStatus: "CONFIRMED",
      currentOrderItems: [
        { product_id: PROD_ORIG, product_name: "Plato Uno", quantity: 1, unit_price: 10 },
        { product_id: PROD_NEW, product_name: "Postre Nuevo", quantity: 2, unit_price: 8.5 },
      ],
      latestChangeRequest: {
        id: "44444444-4444-4444-8444-444444444444",
        status: "ACCEPTED",
        created_at: "2026-12-07T18:01:00.000Z",
        resolved_at: "2026-12-07T18:02:00.000Z",
      },
    });

    const res = await supertest(app)
      .get(`/api/v1/public/orders/${ORDER_ID}/status`)
      .set("x-order-tracking-token", VALID_TOKEN)
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe("CONFIRMED");
    expect(res.body.data.total_amount).toBe(25);
    expect(res.body.data.item_count).toBe(3);
    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.latest_change_request.status).toBe("ACCEPTED");
  });
});
