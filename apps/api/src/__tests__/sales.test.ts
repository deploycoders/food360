process.env.SUPABASE_URL =
  process.env.SUPABASE_URL || "https://mock.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";

import express, { type Express } from "express";
import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import supertest from "supertest";
import {
  hasPermission,
  UNSPECIFIED_CURRENCY_KEY,
  type AppRole,
} from "@food360/types";
import {
  buildSalesCsv,
  buildSalesOverview,
  filterAndPaginateSales,
  mapSaleDetail,
  normalizeCompletedSales,
  resolveDateWindow,
  type RawSaleOrderRow,
} from "../lib/sales.service.js";
import { salesDb, salesRouter } from "../routes/sales.routes.js";
import { createServer } from "../server.js";

const RESTAURANT_A = "11111111-1111-4111-8111-111111111111";
const RESTAURANT_B = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const SALE_1_ID = "44444444-4444-4444-8444-444444444401";
const SALE_2_ID = "44444444-4444-4444-8444-444444444402";
const SALE_3_ID = "44444444-4444-4444-8444-444444444403";
const SALE_4_ID = "44444444-4444-4444-8444-444444444404";
const SALE_B_ID = "55555555-5555-4555-8555-555555555501";

function makeOrderRow(overrides: Partial<RawSaleOrderRow> = {}): RawSaleOrderRow {
  return {
    id: SALE_1_ID,
    restaurant_id: RESTAURANT_A,
    public_order_code: "F360-000101",
    origin: "DINE_IN",
    status: "COMPLETED",
    total_amount: 25,
    currency_snapshot: "USD",
    payment_method: null,
    payment_receipt_url: null,
    customer_name_snapshot: "Ana Pérez",
    customer_phone_snapshot: "+584141234567",
    delivery_address: null,
    delivery_instructions: null,
    created_at: "2026-12-10T15:00:00.000Z",
    completed_at: "2026-12-10T15:30:00.000Z",
    updated_at: "2026-12-10T15:30:00.000Z",
    customers: null,
    tables: { table_number: 4 },
    order_items: [
      {
        id: "item-1",
        product_id: "prod-burger",
        product_name: "Hamburguesa Clásica",
        quantity: 2,
        unit_price: 10,
      },
      {
        id: "item-2",
        product_id: "prod-soda",
        product_name: "Refresco",
        quantity: 1,
        unit_price: 5,
      },
    ],
    ...overrides,
  };
}

function buildAuthedTestApp(ctx: {
  userId?: string;
  restaurantId?: string;
  userRole?: AppRole;
}): Express {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (ctx.userId) {
      req.user = {
        id: ctx.userId,
        app_metadata: {},
        user_metadata: {},
        aud: "authenticated",
        created_at: "2026-01-01T00:00:00.000Z",
      };
    }
    if (ctx.restaurantId) req.restaurantId = ctx.restaurantId;
    if (ctx.userRole) req.userRole = ctx.userRole;
    next();
  });
  app.use("/api/v1/sales", salesRouter);
  return app;
}

describe("Permisos de Ventas (@food360/types)", () => {
  it("concede sales.view únicamente a owner, admin y cashier", () => {
    expect(hasPermission("owner", "sales.view")).toBe(true);
    expect(hasPermission("admin", "sales.view")).toBe(true);
    expect(hasPermission("cashier", "sales.view")).toBe(true);
    expect(hasPermission("waiter", "sales.view")).toBe(false);
    expect(hasPermission("chef", "sales.view")).toBe(false);
  });
});

describe("Lógica de negocio de Ventas (sales.service)", () => {
  it("contabiliza solo pedidos COMPLETED y excluye pendientes, servidos, cancelados y duplicados", () => {
    const rows: RawSaleOrderRow[] = [
      makeOrderRow({ id: SALE_1_ID, status: "COMPLETED", total_amount: 25 }),
      // Duplicado del mismo pedido: no debe sumarse dos veces
      makeOrderRow({ id: SALE_1_ID, status: "COMPLETED", total_amount: 25 }),
      makeOrderRow({ id: SALE_2_ID, status: "PENDING", total_amount: 99 }),
      makeOrderRow({ id: SALE_3_ID, status: "SERVED", total_amount: 50 }),
      makeOrderRow({ id: SALE_4_ID, status: "CANCELLED", total_amount: 40 }),
    ];

    const normalized = normalizeCompletedSales(rows, "UTC");
    expect(normalized).toHaveLength(1);
    expect(normalized[0].id).toBe(SALE_1_ID);
    expect(normalized[0].totalAmount).toBe(25);
  });

  it("respeta zona horaria del restaurante y usa completed_at como fecha efectiva con fallback histórico", () => {
    // 02:30 UTC del 10 de diciembre corresponde al 09 de diciembre 22:30 en America/Caracas (UTC-4)
    const lateNightSale = makeOrderRow({
      id: SALE_1_ID,
      created_at: "2026-12-10T01:45:00.000Z",
      completed_at: "2026-12-10T02:30:00.000Z",
    });
    const legacySale = makeOrderRow({
      id: SALE_2_ID,
      created_at: "2026-12-09T18:00:00.000Z",
      completed_at: null,
    });

    const caracasSales = normalizeCompletedSales(
      [lateNightSale, legacySale],
      "America/Caracas",
    );
    expect(caracasSales[0].effectiveDateKey).toBe("2026-12-09");
    expect(caracasSales[0].dateBasis).toBe("completed_at");
    expect(caracasSales[1].effectiveDateKey).toBe("2026-12-09");
    expect(caracasSales[1].dateBasis).toBe("created_at");

    const utcSales = normalizeCompletedSales([lateNightSale], "UTC");
    expect(utcSales[0].effectiveDateKey).toBe("2026-12-10");
  });

  it("nunca suma monedas distintas y preserva snapshots históricos de productos eliminados", () => {
    const window = resolveDateWindow({
      period: "custom",
      startDate: "2026-12-08",
      endDate: "2026-12-12",
      timezone: "UTC",
    });

    const rows: RawSaleOrderRow[] = [
      makeOrderRow({
        id: SALE_1_ID,
        currency_snapshot: "USD",
        total_amount: 30,
        origin: "DINE_IN",
        completed_at: "2026-12-10T12:00:00.000Z",
        order_items: [
          {
            id: "i-1",
            product_id: null, // Producto eliminado del catálogo actual
            product_name: "Plato Especial Histórico",
            quantity: 2,
            unit_price: 15,
          },
        ],
      }),
      makeOrderRow({
        id: SALE_2_ID,
        currency_snapshot: "VES",
        total_amount: 1200,
        origin: "DELIVERY",
        completed_at: "2026-12-10T14:00:00.000Z",
        order_items: [
          {
            id: "i-2",
            product_id: "prod-2",
            product_name: "Arepa Reina",
            quantity: 4,
            unit_price: 300,
          },
        ],
      }),
      makeOrderRow({
        id: SALE_3_ID,
        currency_snapshot: null, // Venta histórica anterior al snapshot de moneda
        total_amount: 18,
        origin: "TAKEAWAY",
        completed_at: null,
        created_at: "2026-12-10T16:00:00.000Z",
        order_items: [
          {
            id: "i-3",
            product_id: "prod-3",
            product_name: "Empanada",
            quantity: 3,
            unit_price: 6,
          },
        ],
      }),
    ];

    const overview = buildSalesOverview({
      allRows: rows,
      restaurantCurrency: "USD",
      timezone: "UTC",
      window,
      granularity: "day",
      origin: "ALL",
      selectedCurrency: null,
      topProductsSort: "revenue",
    });

    expect(overview.meta.hasMixedCurrencies).toBe(true);
    expect(overview.meta.hasLegacyWithoutCompletedAt).toBe(true);
    expect(overview.meta.hasLegacyWithoutCurrency).toBe(true);
    // El resumen se limita estrictamente a USD (no suma 30 + 1200 + 18)
    expect(overview.meta.effectiveCurrency).toBe("USD");
    expect(overview.summary.currency).toBe("USD");
    expect(overview.summary.revenue).toBe(30);
    expect(overview.summary.salesCount).toBe(1);
    expect(overview.summary.averageTicket).toBe(30);
    expect(overview.summary.unitsSold).toBe(2);

    // Las tres monedas se reportan por separado en totalsByCurrency
    expect(overview.totalsByCurrency).toHaveLength(3);
    const vesGroup = overview.totalsByCurrency.find((g) => g.currency === "VES");
    const unspecifiedGroup = overview.totalsByCurrency.find(
      (g) => g.currency === UNSPECIFIED_CURRENCY_KEY,
    );
    expect(vesGroup?.revenue).toBe(1200);
    expect(unspecifiedGroup?.isUnspecified).toBe(true);
    expect(unspecifiedGroup?.revenue).toBe(18);

    // Producto eliminado conserva su nombre e ingresos históricos
    expect(overview.topProducts).toHaveLength(1);
    expect(overview.topProducts[0].productId).toBeNull();
    expect(overview.topProducts[0].productName).toBe("Plato Especial Histórico");
    expect(overview.topProducts[0].revenue).toBe(30);
  });

  it("ordena productos más vendidos por ingresos o por unidades con participación correcta", () => {
    const window = resolveDateWindow({
      period: "custom",
      startDate: "2026-12-10",
      endDate: "2026-12-10",
      timezone: "UTC",
    });

    const rows: RawSaleOrderRow[] = [
      makeOrderRow({
        id: SALE_1_ID,
        total_amount: 110,
        order_items: [
          {
            id: "a",
            product_id: "p-steak",
            product_name: "Parrilla Premium",
            quantity: 2,
            unit_price: 50, // 100 ingresos, 2 unidades
          },
          {
            id: "b",
            product_id: "p-water",
            product_name: "Agua Mineral",
            quantity: 10,
            unit_price: 1, // 10 ingresos, 10 unidades
          },
        ],
      }),
    ];

    const byRevenue = buildSalesOverview({
      allRows: rows,
      restaurantCurrency: "USD",
      timezone: "UTC",
      window,
      granularity: "day",
      origin: "ALL",
      selectedCurrency: "USD",
      topProductsSort: "revenue",
    });
    expect(byRevenue.topProducts[0].productName).toBe("Parrilla Premium");
    expect(byRevenue.topProducts[0].sharePercent).toBeCloseTo(90.9, 1);

    const byUnits = buildSalesOverview({
      allRows: rows,
      restaurantCurrency: "USD",
      timezone: "UTC",
      window,
      granularity: "day",
      origin: "ALL",
      selectedCurrency: "USD",
      topProductsSort: "units",
    });
    expect(byUnits.topProducts[0].productName).toBe("Agua Mineral");
    expect(byUnits.topProducts[0].unitsSold).toBe(10);
  });

  it("genera CSV seguro con BOM UTF-8 y neutralización de inyección de fórmulas", () => {
    const normalized = normalizeCompletedSales(
      [
        makeOrderRow({
          customer_name_snapshot: "=CMD|' /C calc'!A0",
          payment_method: "Efectivo",
        }),
      ],
      "UTC",
    );

    const csv = buildSalesCsv(normalized, "UTC");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("\"'=CMD|' /C calc'!A0\"");
    expect(csv).toContain("\"USD\"");
    expect(csv).toContain("\"Completada\"");
  });

  it("mapSaleDetail devuelve null si el pedido no está COMPLETED y preserva solo pagos existentes", () => {
    expect(
      mapSaleDetail(makeOrderRow({ status: "SERVED" }), "UTC"),
    ).toBeNull();

    const detailWithoutPayment = mapSaleDetail(
      makeOrderRow({ payment_method: null, payment_receipt_url: null }),
      "UTC",
    );
    expect(detailWithoutPayment?.paymentMethod).toBeNull();
    expect(detailWithoutPayment?.paymentReceiptUrl).toBeNull();

    const detailWithPayment = mapSaleDetail(
      makeOrderRow({
        payment_method: "Pago Móvil",
        payment_receipt_url: "https://example.com/receipt.jpg",
      }),
      "UTC",
    );
    expect(detailWithPayment?.paymentMethod).toBe("Pago Móvil");
    expect(detailWithPayment?.paymentReceiptUrl).toBe(
      "https://example.com/receipt.jpg",
    );
  });
});

describe("Seguridad y endpoints HTTP de Ventas (/api/v1/sales)", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it("bloquea peticiones sin autenticación con 401 en todas las rutas", async () => {
    const app = createServer();
    const resOverview = await supertest(app).get("/api/v1/sales/overview");
    const resList = await supertest(app).get("/api/v1/sales");
    const resExport = await supertest(app).get("/api/v1/sales/export");
    const resDetail = await supertest(app).get(`/api/v1/sales/${SALE_1_ID}`);

    expect(resOverview.status).toBe(401);
    expect(resList.status).toBe(401);
    expect(resExport.status).toBe(401);
    expect(resDetail.status).toBe(401);
  });

  it("bloquea roles sin permiso sales.view (waiter y chef) con 403", async () => {
    for (const forbiddenRole of ["waiter", "chef"] as AppRole[]) {
      jest.spyOn(salesDb, "verifyActiveMembership").mockResolvedValue({
        data: { user_id: USER_ID, role: forbiddenRole },
        error: null,
      } as never);

      const app = buildAuthedTestApp({
        userId: USER_ID,
        restaurantId: RESTAURANT_A,
        userRole: forbiddenRole,
      });

      const overviewRes = await supertest(app).get("/api/v1/sales/overview");
      const listRes = await supertest(app).get("/api/v1/sales");
      const exportRes = await supertest(app).get("/api/v1/sales/export");

      expect(overviewRes.status).toBe(403);
      expect(listRes.status).toBe(403);
      expect(exportRes.status).toBe(403);
    }
  });

  it("bloquea usuarios cuya membresía en el restaurante esté inactiva", async () => {
    jest.spyOn(salesDb, "verifyActiveMembership").mockResolvedValue({
      data: null,
      error: null,
    } as never);

    const app = buildAuthedTestApp({
      userId: USER_ID,
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    const res = await supertest(app).get("/api/v1/sales/overview");
    expect(res.status).toBe(403);
  });

  it("permite acceso a owner, admin y cashier y aplica aislamiento estricto por restaurant_id", async () => {
    const fetchByIdSpy = jest
      .spyOn(salesDb, "fetchCompletedOrderById")
      .mockImplementation(async (restaurantId, orderId) => {
        if (restaurantId === RESTAURANT_A && orderId === SALE_1_ID) {
          return { data: makeOrderRow({ id: SALE_1_ID, restaurant_id: RESTAURANT_A }), error: null };
        }
        if (restaurantId === RESTAURANT_B && orderId === SALE_B_ID) {
          return { data: makeOrderRow({ id: SALE_B_ID, restaurant_id: RESTAURANT_B }), error: null };
        }
        return { data: null, error: null };
      });

    jest.spyOn(salesDb, "getRestaurantMeta").mockResolvedValue({
      data: { currency: "USD", timezone: "America/Caracas" },
      error: null,
    } as never);

    for (const allowedRole of ["owner", "admin", "cashier"] as AppRole[]) {
      jest.spyOn(salesDb, "verifyActiveMembership").mockResolvedValue({
        data: { user_id: USER_ID, role: allowedRole },
        error: null,
      } as never);

      const app = buildAuthedTestApp({
        userId: USER_ID,
        restaurantId: RESTAURANT_A,
        userRole: allowedRole,
      });

      const ownRes = await supertest(app).get(`/api/v1/sales/${SALE_1_ID}`);
      expect(ownRes.status).toBe(200);
      expect(ownRes.body.data.id).toBe(SALE_1_ID);

      // Intento de leer venta de otro restaurante -> 404
      const foreignRes = await supertest(app).get(`/api/v1/sales/${SALE_B_ID}`);
      expect(foreignRes.status).toBe(404);
      expect(fetchByIdSpy).toHaveBeenCalledWith(RESTAURANT_A, SALE_B_ID);
    }
  });

  it("impide exportar CSV con monedas mezcladas (409) y exporta sin truncar por paginación al filtrar una moneda", async () => {
    jest.spyOn(salesDb, "verifyActiveMembership").mockResolvedValue({
      data: { user_id: USER_ID, role: "owner" },
      error: null,
    } as never);
    jest.spyOn(salesDb, "getRestaurantMeta").mockResolvedValue({
      data: { currency: "USD", timezone: "UTC" },
      error: null,
    } as never);

    const mixedRows: RawSaleOrderRow[] = [
      makeOrderRow({ id: SALE_1_ID, currency_snapshot: "USD", total_amount: 10 }),
      makeOrderRow({ id: SALE_2_ID, currency_snapshot: "VES", total_amount: 500 }),
      makeOrderRow({ id: SALE_3_ID, currency_snapshot: "USD", total_amount: 20 }),
    ];

    jest.spyOn(salesDb, "fetchCompletedOrdersInWindow").mockResolvedValue({
      data: mixedRows,
      error: null,
    });

    const app = buildAuthedTestApp({
      userId: USER_ID,
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    // Sin filtro de moneda con USD + VES -> 409 Conflict
    const conflictRes = await supertest(app).get(
      "/api/v1/sales/export?period=custom&startDate=2026-12-09&endDate=2026-12-11",
    );
    expect(conflictRes.status).toBe(409);

    // Con filtro currency=USD -> 200 CSV con ambas filas USD
    const csvRes = await supertest(app).get(
      "/api/v1/sales/export?period=custom&startDate=2026-12-09&endDate=2026-12-11&currency=USD",
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.text).toContain("10.00");
    expect(csvRes.text).toContain("20.00");
    expect(csvRes.text).not.toContain("500.00");
  });

  it("valida parámetros de consulta y paginación en GET /api/v1/sales", async () => {
    jest.spyOn(salesDb, "verifyActiveMembership").mockResolvedValue({
      data: { user_id: USER_ID, role: "admin" },
      error: null,
    } as never);
    jest.spyOn(salesDb, "getRestaurantMeta").mockResolvedValue({
      data: { currency: "USD", timezone: "UTC" },
      error: null,
    } as never);
    jest.spyOn(salesDb, "fetchCompletedOrdersInWindow").mockResolvedValue({
      data: [
        makeOrderRow({ id: SALE_1_ID, public_order_code: "F360-001", total_amount: 10 }),
        makeOrderRow({ id: SALE_2_ID, public_order_code: "F360-002", total_amount: 45 }),
        makeOrderRow({ id: SALE_3_ID, public_order_code: "F360-003", total_amount: 25 }),
      ],
      error: null,
    });

    const app = buildAuthedTestApp({
      userId: USER_ID,
      restaurantId: RESTAURANT_A,
      userRole: "admin",
    });

    const badPeriod = await supertest(app).get("/api/v1/sales?period=invalid");
    expect(badPeriod.status).toBe(400);

    const badRange = await supertest(app).get(
      "/api/v1/sales?period=custom&startDate=2026-12-15&endDate=2026-12-10",
    );
    expect(badRange.status).toBe(400);

    const badUuid = await supertest(app).get("/api/v1/sales/not-a-uuid");
    expect(badUuid.status).toBe(400);

    const sortedPage = await supertest(app).get(
      "/api/v1/sales?period=custom&startDate=2026-12-09&endDate=2026-12-11&sortBy=total&sortDir=desc&page=1&pageSize=2",
    );
    expect(sortedPage.status).toBe(200);
    expect(sortedPage.body.data).toHaveLength(2);
    expect(sortedPage.body.data[0].totalAmount).toBe(45);
    expect(sortedPage.body.data[1].totalAmount).toBe(25);
    expect(sortedPage.body.pagination).toEqual({
      page: 1,
      pageSize: 2,
      total: 3,
      totalPages: 2,
    });
  });

  it("filtra correctamente en filterAndPaginateSales por código, cliente o nombre de producto", () => {
    const window = resolveDateWindow({
      period: "custom",
      startDate: "2026-12-09",
      endDate: "2026-12-11",
      timezone: "UTC",
    });

    const rows = [
      makeOrderRow({
        id: SALE_1_ID,
        public_order_code: "F360-ALPHA",
        customer_name_snapshot: "Carlos Ruiz",
      }),
      makeOrderRow({
        id: SALE_2_ID,
        public_order_code: "F360-BETA",
        customer_name_snapshot: "María Gómez",
        order_items: [
          {
            id: "i-pizza",
            product_id: "p-pizza",
            product_name: "Pizza Margarita",
            quantity: 1,
            unit_price: 14,
          },
        ],
      }),
    ];

    const byProduct = filterAndPaginateSales({
      allRows: rows,
      timezone: "UTC",
      window,
      origin: "ALL",
      currency: null,
      search: "margarita",
      sortBy: "date",
      sortDir: "desc",
      page: 1,
      pageSize: 10,
    });
    expect(byProduct.data).toHaveLength(1);
    expect(byProduct.data[0].publicOrderCode).toBe("F360-BETA");

    const byCustomer = filterAndPaginateSales({
      allRows: rows,
      timezone: "UTC",
      window,
      origin: "ALL",
      currency: null,
      search: "carlos",
      sortBy: "date",
      sortDir: "desc",
      page: 1,
      pageSize: 10,
    });
    expect(byCustomer.data).toHaveLength(1);
    expect(byCustomer.data[0].publicOrderCode).toBe("F360-ALPHA");
  });
});
