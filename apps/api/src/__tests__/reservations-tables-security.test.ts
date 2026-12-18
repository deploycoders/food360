process.env.SUPABASE_URL =
  process.env.SUPABASE_URL || "https://mock.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY || "mock-service-role-key";

import express, { type Express } from "express";
import { describe, it, expect, beforeEach, jest } from "@jest/globals";
import supertest from "supertest";
import type { AppRole } from "@food360/types";
import {
  reservationsDb,
  reservationsRouter,
} from "../routes/reservations.routes.js";
import { tablesDb, tablesRouter } from "../routes/tables.routes.js";

const RESTAURANT_A = "11111111-1111-4111-8111-111111111111";
const RESTAURANT_B = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

const CUSTOMER_A = "44444444-4444-4444-8444-444444444401";
const CUSTOMER_B = "44444444-4444-4444-8444-444444444402";
const TABLE_A = "55555555-5555-4555-8555-555555555501";
const TABLE_B = "55555555-5555-4555-8555-555555555502";
const RESERVATION_A = "66666666-6666-4666-8666-666666666601";
const RESERVATION_B = "66666666-6666-4666-8666-666666666602";

function buildAuthedTestApp(ctx: {
  restaurantId: string;
  userRole: AppRole;
}): Express {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = {
      id: USER_ID,
      app_metadata: {},
      user_metadata: {},
      aud: "authenticated",
      created_at: "2026-01-01T00:00:00.000Z",
    };
    req.restaurantId = ctx.restaurantId;
    req.userRole = ctx.userRole;
    next();
  });
  app.use("/api/v1/reservations", reservationsRouter);
  app.use("/api/v1/tables", tablesRouter);
  return app;
}

describe("Fase A1 — Aislamiento multi-tenant en reservas", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => undefined);

    jest
      .spyOn(reservationsDb, "customerBelongsToRestaurant")
      .mockImplementation(async (customerId, restaurantId) => {
        if (customerId === CUSTOMER_A && restaurantId === RESTAURANT_A) {
          return { data: { id: CUSTOMER_A }, error: null } as never;
        }
        if (customerId === CUSTOMER_B && restaurantId === RESTAURANT_B) {
          return { data: { id: CUSTOMER_B }, error: null } as never;
        }
        return { data: null, error: null } as never;
      });

    jest
      .spyOn(reservationsDb, "tableBelongsToRestaurant")
      .mockImplementation(async (tableId, restaurantId) => {
        if (tableId === TABLE_A && restaurantId === RESTAURANT_A) {
          return { data: { id: TABLE_A }, error: null } as never;
        }
        if (tableId === TABLE_B && restaurantId === RESTAURANT_B) {
          return { data: { id: TABLE_B }, error: null } as never;
        }
        return { data: null, error: null } as never;
      });

    jest
      .spyOn(reservationsDb, "findByIdInRestaurant")
      .mockImplementation(async (id, restaurantId) => {
        if (id === RESERVATION_A && restaurantId === RESTAURANT_A) {
          return {
            data: {
              id: RESERVATION_A,
              restaurant_id: RESTAURANT_A,
              customer_id: CUSTOMER_A,
              table_id: TABLE_A,
              reservation_date: "2026-12-20T20:00:00.000Z",
              party_size: 4,
              status: "REQUESTED",
            },
            error: null,
          } as never;
        }
        if (id === RESERVATION_B && restaurantId === RESTAURANT_B) {
          return {
            data: {
              id: RESERVATION_B,
              restaurant_id: RESTAURANT_B,
              customer_id: CUSTOMER_B,
              table_id: TABLE_B,
              reservation_date: "2026-12-20T21:00:00.000Z",
              party_size: 2,
              status: "REQUESTED",
            },
            error: null,
          } as never;
        }
        return { data: null, error: null } as never;
      });
  });

  it("permite crear una reserva con customer del mismo restaurante", async () => {
    const createSpy = jest.spyOn(reservationsDb, "create").mockResolvedValue({
      data: {
        id: RESERVATION_A,
        restaurant_id: RESTAURANT_A,
        customer_id: CUSTOMER_A,
        table_id: null,
        reservation_date: "2026-12-20T20:00:00.000Z",
        party_size: 4,
        status: "REQUESTED",
      },
      error: null,
    } as never);

    const app = buildAuthedTestApp({
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    const res = await supertest(app).post("/api/v1/reservations").send({
      restaurant_id: RESTAURANT_B, // debe ignorarse completamente
      customer_id: CUSTOMER_A,
      reservation_date: "2026-12-20T20:00:00.000Z",
      party_size: 4,
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(createSpy).toHaveBeenCalledWith({
      restaurant_id: RESTAURANT_A,
      customer_id: CUSTOMER_A,
      table_id: null,
      reservation_date: "2026-12-20T20:00:00.000Z",
      party_size: 4,
      status: "REQUESTED",
    });
  });

  it("permite crear una reserva con mesa del mismo restaurante", async () => {
    const createSpy = jest.spyOn(reservationsDb, "create").mockResolvedValue({
      data: {
        id: RESERVATION_A,
        restaurant_id: RESTAURANT_A,
        customer_id: null,
        table_id: TABLE_A,
        reservation_date: "2026-12-20T20:00:00.000Z",
        party_size: 2,
        status: "REQUESTED",
      },
      error: null,
    } as never);

    const app = buildAuthedTestApp({
      restaurantId: RESTAURANT_A,
      userRole: "admin",
    });

    const res = await supertest(app).post("/api/v1/reservations").send({
      table_id: TABLE_A,
      reservation_date: "2026-12-20T20:00:00.000Z",
      party_size: 2,
    });

    expect(res.status).toBe(201);
    expect(createSpy).toHaveBeenCalledWith({
      restaurant_id: RESTAURANT_A,
      customer_id: null,
      table_id: TABLE_A,
      reservation_date: "2026-12-20T20:00:00.000Z",
      party_size: 2,
      status: "REQUESTED",
    });
  });

  it("rechaza crear una reserva con customer de otro restaurante sin escribir en BD", async () => {
    const createSpy = jest.spyOn(reservationsDb, "create");
    const app = buildAuthedTestApp({
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    const res = await supertest(app).post("/api/v1/reservations").send({
      customer_id: CUSTOMER_B,
      table_id: TABLE_A,
      reservation_date: "2026-12-20T20:00:00.000Z",
      party_size: 3,
    });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe(
      "El cliente indicado no es válido para este restaurante",
    );
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("rechaza crear una reserva con mesa de otro restaurante sin escribir en BD", async () => {
    const createSpy = jest.spyOn(reservationsDb, "create");
    const app = buildAuthedTestApp({
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    const res = await supertest(app).post("/api/v1/reservations").send({
      customer_id: CUSTOMER_A,
      table_id: TABLE_B,
      reservation_date: "2026-12-20T20:00:00.000Z",
      party_size: 3,
    });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe(
      "La mesa indicada no es válida para este restaurante",
    );
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("rechaza actualizar una reserva inexistente o perteneciente a otro restaurante con 404 seguro", async () => {
    const updateSpy = jest.spyOn(reservationsDb, "updateInRestaurant");
    const customerSpy = jest.spyOn(
      reservationsDb,
      "customerBelongsToRestaurant",
    );

    const app = buildAuthedTestApp({
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    // RESERVATION_B pertenece a RESTAURANT_B
    const res = await supertest(app)
      .patch(`/api/v1/reservations/${RESERVATION_B}`)
      .send({
        party_size: 6,
        customer_id: CUSTOMER_A,
      });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      error: "Reserva no encontrada",
    });
    expect(customerSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("rechaza cambiar customer_id o table_id hacia otro tenant sin realizar actualizaciones parciales", async () => {
    const updateSpy = jest.spyOn(reservationsDb, "updateInRestaurant");
    const app = buildAuthedTestApp({
      restaurantId: RESTAURANT_A,
      userRole: "admin",
    });

    const badCustomerRes = await supertest(app)
      .patch(`/api/v1/reservations/${RESERVATION_A}`)
      .send({
        party_size: 8, // aunque este campo es válido, no debe aplicarse parcialmente
        customer_id: CUSTOMER_B,
      });

    expect(badCustomerRes.status).toBe(400);
    expect(badCustomerRes.body.error).toBe(
      "El cliente indicado no es válido para este restaurante",
    );
    expect(updateSpy).not.toHaveBeenCalled();

    const badTableRes = await supertest(app)
      .patch(`/api/v1/reservations/${RESERVATION_A}`)
      .send({
        party_size: 8,
        table_id: TABLE_B,
      });

    expect(badTableRes.status).toBe(400);
    expect(badTableRes.body.error).toBe(
      "La mesa indicada no es válida para este restaurante",
    );
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("permite actualizar una reserva propia con referencias del mismo restaurante", async () => {
    const updateSpy = jest
      .spyOn(reservationsDb, "updateInRestaurant")
      .mockResolvedValue({
        data: {
          id: RESERVATION_A,
          restaurant_id: RESTAURANT_A,
          customer_id: CUSTOMER_A,
          table_id: TABLE_A,
          party_size: 5,
        },
        error: null,
      } as never);

    const app = buildAuthedTestApp({
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    const res = await supertest(app)
      .patch(`/api/v1/reservations/${RESERVATION_A}`)
      .send({
        customer_id: CUSTOMER_A,
        table_id: TABLE_A,
        party_size: 5,
      });

    expect(res.status).toBe(200);
    expect(updateSpy).toHaveBeenCalledWith(RESERVATION_A, RESTAURANT_A, {
      customer_id: CUSTOMER_A,
      table_id: TABLE_A,
      party_size: 5,
    });
  });

  it("no filtra mensajes crudos de PostgreSQL/Supabase ante errores internos", async () => {
    jest
      .spyOn(reservationsDb, "create")
      .mockResolvedValue({
        data: null,
        error: new Error(
          'insert or update on table "reservations" violates foreign key constraint "reservations_customer_id_fkey"',
        ),
      } as never);

    const app = buildAuthedTestApp({
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    const res = await supertest(app).post("/api/v1/reservations").send({
      customer_id: CUSTOMER_A,
      reservation_date: "2026-12-20T20:00:00.000Z",
      party_size: 2,
    });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      error: "No se pudo crear la reserva",
    });
    expect(JSON.stringify(res.body)).not.toContain("foreign key");
    expect(JSON.stringify(res.body)).not.toContain("reservations_customer_id_fkey");
  });
});

describe("Fase A1 — Permisos RBAC de lectura en mesas y reservas", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("permite GET /tables a roles con tables.view (owner, admin, cashier, waiter) y bloquea a chef con 403", async () => {
    const listTablesSpy = jest
      .spyOn(tablesDb, "listTablesByRestaurant")
      .mockResolvedValue({
        data: [{ id: TABLE_A, restaurant_id: RESTAURANT_A, table_number: 1 }],
        error: null,
      } as never);
    jest
      .spyOn(tablesDb, "listOpenSessionsByRestaurant")
      .mockResolvedValue({ data: [], error: null } as never);

    for (const allowedRole of ["owner", "admin", "cashier", "waiter"] as AppRole[]) {
      const app = buildAuthedTestApp({
        restaurantId: RESTAURANT_A,
        userRole: allowedRole,
      });
      const res = await supertest(app).get("/api/v1/tables");
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    }

    listTablesSpy.mockClear();

    const chefApp = buildAuthedTestApp({
      restaurantId: RESTAURANT_A,
      userRole: "chef",
    });
    const forbiddenRes = await supertest(chefApp).get("/api/v1/tables");
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.body.success).toBe(false);
    expect(listTablesSpy).not.toHaveBeenCalled();
  });

  it("permite GET /reservations y GET /reservations/:id a roles con reservations.view (owner, admin, waiter) y bloquea a cashier y chef con 403", async () => {
    const listSpy = jest
      .spyOn(reservationsDb, "listByRestaurant")
      .mockResolvedValue({ data: [], error: null } as never);
    const findSpy = jest
      .spyOn(reservationsDb, "findByIdInRestaurant")
      .mockResolvedValue({
        data: { id: RESERVATION_A, restaurant_id: RESTAURANT_A },
        error: null,
      } as never);

    for (const allowedRole of ["owner", "admin", "waiter"] as AppRole[]) {
      const app = buildAuthedTestApp({
        restaurantId: RESTAURANT_A,
        userRole: allowedRole,
      });

      const listRes = await supertest(app).get("/api/v1/reservations");
      expect(listRes.status).toBe(200);

      const getRes = await supertest(app).get(
        `/api/v1/reservations/${RESERVATION_A}`,
      );
      expect(getRes.status).toBe(200);
    }

    listSpy.mockClear();
    findSpy.mockClear();

    for (const deniedRole of ["cashier", "chef"] as AppRole[]) {
      const app = buildAuthedTestApp({
        restaurantId: RESTAURANT_A,
        userRole: deniedRole,
      });

      const listRes = await supertest(app).get("/api/v1/reservations");
      expect(listRes.status).toBe(403);
      expect(listRes.body.success).toBe(false);

      const getRes = await supertest(app).get(
        `/api/v1/reservations/${RESERVATION_A}`,
      );
      expect(getRes.status).toBe(403);
      expect(getRes.body.success).toBe(false);
    }

    expect(listSpy).not.toHaveBeenCalled();
    expect(findSpy).not.toHaveBeenCalled();
  });

  it("maneja 404 y errores internos seguros en tables.routes sin filtrar mensajes de Postgres/PostgREST", async () => {
    jest
      .spyOn(tablesDb, "updateTableNumber")
      .mockResolvedValue({ data: null, error: null } as never);

    const app = buildAuthedTestApp({
      restaurantId: RESTAURANT_A,
      userRole: "owner",
    });

    // Mesa perteneciente a otro restaurante -> 404 seguro
    const notFoundRes = await supertest(app)
      .patch(`/api/v1/tables/${TABLE_B}`)
      .send({ table_number: 9 });
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body).toEqual({
      success: false,
      error: "Mesa no encontrada",
    });

    // Error crudo en GET /tables -> 500 genérico sin detalles de SQL
    jest.spyOn(tablesDb, "listTablesByRestaurant").mockResolvedValue({
      data: null,
      error: { message: 'relation "public.tables" permission denied for role' },
    } as never);

    const dbErrRes = await supertest(app).get("/api/v1/tables");
    expect(dbErrRes.status).toBe(500);
    expect(dbErrRes.body).toEqual({
      success: false,
      error: "No se pudieron obtener las mesas",
    });
    expect(JSON.stringify(dbErrRes.body)).not.toContain("permission denied");
  });
});
