import { Router, type Request, type Response } from "express";

import { supabaseAdmin } from "@food360/database";
import { hasPermission } from "@food360/types";
import { requireRole } from "../../auth.middleware.js";

export const reservationsRouter: Router = Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}

function parseOptionalUuidReference(
  value: unknown,
): { valid: true; value: string | null } | { valid: false } {
  if (value === null || value === undefined) {
    return { valid: true, value: null };
  }
  if (!isValidUuid(value)) {
    return { valid: false };
  }
  return { valid: true, value: value.trim() };
}

function isValidReservationDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return !Number.isNaN(Date.parse(trimmed));
}

export const reservationsDb = {
  listByRestaurant: async (restaurantId: string) =>
    supabaseAdmin
      .from("reservations")
      .select("*")
      .eq("restaurant_id", restaurantId)
      .order("reservation_date", { ascending: true }),

  findByIdInRestaurant: async (id: string, restaurantId: string) =>
    supabaseAdmin
      .from("reservations")
      .select("*")
      .eq("id", id)
      .eq("restaurant_id", restaurantId)
      .maybeSingle(),

  customerBelongsToRestaurant: async (
    customerId: string,
    restaurantId: string,
  ) =>
    supabaseAdmin
      .from("customers")
      .select("id")
      .eq("id", customerId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle(),

  tableBelongsToRestaurant: async (tableId: string, restaurantId: string) =>
    supabaseAdmin
      .from("tables")
      .select("id")
      .eq("id", tableId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle(),

  create: async (payload: {
    restaurant_id: string;
    customer_id: string | null;
    table_id: string | null;
    reservation_date: string;
    party_size: number;
    status: string;
  }) =>
    supabaseAdmin.from("reservations").insert(payload).select("*").single(),

  updateInRestaurant: async (
    id: string,
    restaurantId: string,
    updates: Record<string, unknown>,
  ) =>
    supabaseAdmin
      .from("reservations")
      .update(updates)
      .eq("id", id)
      .eq("restaurant_id", restaurantId)
      .select("*")
      .maybeSingle(),
};

reservationsRouter.get("/", async (req: Request, res: Response) => {
  if (!hasPermission(req.userRole, "reservations.view")) {
    return res.status(403).json({
      success: false,
      error: "No tienes permisos para consultar reservas",
    });
  }

  const restaurant_id = req.restaurantId;

  try {
    const { data: reservations, error } =
      await reservationsDb.listByRestaurant(restaurant_id);

    if (error) throw error;

    return res.json({
      success: true,
      data: reservations ?? [],
    });
  } catch (error: unknown) {
    console.error("Error obteniendo reservas:", error);

    return res.status(500).json({
      success: false,
      error: "No se pudieron obtener las reservas",
    });
  }
});

reservationsRouter.get("/:id", async (req: Request, res: Response) => {
  if (!hasPermission(req.userRole, "reservations.view")) {
    return res.status(403).json({
      success: false,
      error: "No tienes permisos para consultar reservas",
    });
  }

  const restaurant_id = req.restaurantId;
  const { id } = req.params;

  if (!isValidUuid(id)) {
    return res.status(400).json({
      success: false,
      error: "Identificador de reserva no válido",
    });
  }

  try {
    const { data: reservation, error } =
      await reservationsDb.findByIdInRestaurant(id.trim(), restaurant_id);

    if (error) throw error;

    if (!reservation) {
      return res.status(404).json({
        success: false,
        error: "Reserva no encontrada",
      });
    }

    return res.json({
      success: true,
      data: reservation,
    });
  } catch (error: unknown) {
    console.error("Error obteniendo reserva:", error);

    return res.status(500).json({
      success: false,
      error: "No se pudo obtener la reserva",
    });
  }
});

reservationsRouter.post(
  "/",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const body =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};

    const { customer_id, table_id, reservation_date, party_size } = body;

    if (!isValidReservationDate(reservation_date)) {
      return res.status(400).json({
        success: false,
        error: "reservation_date must be a valid date string",
      });
    }

    if (
      typeof party_size !== "number" ||
      !Number.isInteger(party_size) ||
      party_size <= 0
    ) {
      return res.status(400).json({
        success: false,
        error: "party_size must be a positive integer",
      });
    }

    const parsedCustomer = parseOptionalUuidReference(customer_id);
    if (!parsedCustomer.valid) {
      return res.status(400).json({
        success: false,
        error: "customer_id no es válido",
      });
    }

    const parsedTable = parseOptionalUuidReference(table_id);
    if (!parsedTable.valid) {
      return res.status(400).json({
        success: false,
        error: "table_id no es válido",
      });
    }

    try {
      if (parsedCustomer.value) {
        const { data: customer, error: customerError } =
          await reservationsDb.customerBelongsToRestaurant(
            parsedCustomer.value,
            restaurant_id,
          );

        if (customerError) throw customerError;

        if (!customer) {
          return res.status(400).json({
            success: false,
            error: "El cliente indicado no es válido para este restaurante",
          });
        }
      }

      if (parsedTable.value) {
        const { data: table, error: tableError } =
          await reservationsDb.tableBelongsToRestaurant(
            parsedTable.value,
            restaurant_id,
          );

        if (tableError) throw tableError;

        if (!table) {
          return res.status(400).json({
            success: false,
            error: "La mesa indicada no es válida para este restaurante",
          });
        }
      }

      const { data: reservation, error } = await reservationsDb.create({
        restaurant_id,
        customer_id: parsedCustomer.value,
        table_id: parsedTable.value,
        reservation_date: reservation_date.trim(),
        party_size,
        status: "REQUESTED",
      });

      if (error) throw error;

      return res.status(201).json({
        success: true,
        data: reservation,
      });
    } catch (error: unknown) {
      console.error("Error creando reserva:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo crear la reserva",
      });
    }
  },
);

reservationsRouter.post(
  "/:id/arrive",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const { id } = req.params;

    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de reserva no válido",
      });
    }

    try {
      const { data: reservation, error: findError } =
        await reservationsDb.findByIdInRestaurant(id.trim(), restaurant_id);

      if (findError) throw findError;

      if (!reservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      if (reservation.status !== "CONFIRMED") {
        return res.status(409).json({
          success: false,
          error: `No se puede marcar como llegada una reserva con estado ${reservation.status}`,
        });
      }

      const { data: updatedReservation, error: updateError } =
        await reservationsDb.updateInRestaurant(id.trim(), restaurant_id, {
          status: "ARRIVED",
          arrived_at: new Date().toISOString(),
        });

      if (updateError) throw updateError;
      if (!updatedReservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      return res.json({
        success: true,
        data: updatedReservation,
      });
    } catch (error: unknown) {
      console.error("Error marcando llegada de reserva:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo marcar la llegada de la reserva",
      });
    }
  },
);

reservationsRouter.post(
  "/:id/seat",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const { id } = req.params;

    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de reserva no válido",
      });
    }

    try {
      const { data: reservation, error: findError } =
        await reservationsDb.findByIdInRestaurant(id.trim(), restaurant_id);

      if (findError) throw findError;

      if (!reservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      if (reservation.status !== "ARRIVED") {
        return res.status(409).json({
          success: false,
          error: `No se puede sentar una reserva con estado ${reservation.status}`,
        });
      }

      const { data: updatedReservation, error: updateError } =
        await reservationsDb.updateInRestaurant(id.trim(), restaurant_id, {
          status: "SEATED",
          seated_at: new Date().toISOString(),
        });

      if (updateError) throw updateError;
      if (!updatedReservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      return res.json({
        success: true,
        data: updatedReservation,
      });
    } catch (error: unknown) {
      console.error("Error sentando reserva:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo sentar la reserva",
      });
    }
  },
);

reservationsRouter.post(
  "/:id/confirm",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const { id } = req.params;

    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de reserva no válido",
      });
    }

    try {
      const { data: reservation, error: findError } =
        await reservationsDb.findByIdInRestaurant(id.trim(), restaurant_id);

      if (findError) throw findError;

      if (!reservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      if (reservation.status !== "REQUESTED") {
        return res.status(409).json({
          success: false,
          error: `No se puede confirmar una reserva con estado ${reservation.status}`,
        });
      }

      const { data: updatedReservation, error: updateError } =
        await reservationsDb.updateInRestaurant(id.trim(), restaurant_id, {
          status: "CONFIRMED",
        });

      if (updateError) throw updateError;
      if (!updatedReservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      return res.json({
        success: true,
        data: updatedReservation,
      });
    } catch (error: unknown) {
      console.error("Error confirmando reserva:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo confirmar la reserva",
      });
    }
  },
);

reservationsRouter.post(
  "/:id/complete",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const { id } = req.params;

    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de reserva no válido",
      });
    }

    try {
      const { data: reservation, error: findError } =
        await reservationsDb.findByIdInRestaurant(id.trim(), restaurant_id);

      if (findError) throw findError;

      if (!reservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      if (reservation.status !== "SEATED") {
        return res.status(409).json({
          success: false,
          error: `No se puede completar una reserva con estado ${reservation.status}`,
        });
      }

      const { data: updatedReservation, error: updateError } =
        await reservationsDb.updateInRestaurant(id.trim(), restaurant_id, {
          status: "COMPLETED",
        });

      if (updateError) throw updateError;
      if (!updatedReservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      return res.json({
        success: true,
        data: updatedReservation,
      });
    } catch (error: unknown) {
      console.error("Error completando reserva:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo completar la reserva",
      });
    }
  },
);

reservationsRouter.post(
  "/:id/cancel",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const { id } = req.params;

    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de reserva no válido",
      });
    }

    try {
      const { data: reservation, error: findError } =
        await reservationsDb.findByIdInRestaurant(id.trim(), restaurant_id);

      if (findError) throw findError;

      if (!reservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      const cancellableStatuses = ["REQUESTED", "CONFIRMED", "SEATED"];

      if (!cancellableStatuses.includes(reservation.status)) {
        return res.status(409).json({
          success: false,
          error: `No se puede cancelar una reserva con estado ${reservation.status}`,
        });
      }

      const { data: updatedReservation, error: updateError } =
        await reservationsDb.updateInRestaurant(id.trim(), restaurant_id, {
          status: "CANCELLED",
        });

      if (updateError) throw updateError;
      if (!updatedReservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      return res.json({
        success: true,
        data: updatedReservation,
      });
    } catch (error: unknown) {
      console.error("Error cancelando reserva:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo cancelar la reserva",
      });
    }
  },
);

reservationsRouter.post(
  "/:id/no-show",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const { id } = req.params;

    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de reserva no válido",
      });
    }

    try {
      const { data: reservation, error: findError } =
        await reservationsDb.findByIdInRestaurant(id.trim(), restaurant_id);

      if (findError) throw findError;

      if (!reservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      const noShowStatuses = ["CONFIRMED", "ARRIVED"];

      if (!noShowStatuses.includes(reservation.status)) {
        return res.status(409).json({
          success: false,
          error: `No se puede marcar como no-show una reserva con estado ${reservation.status}`,
        });
      }

      const { data: updatedReservation, error: updateError } =
        await reservationsDb.updateInRestaurant(id.trim(), restaurant_id, {
          status: "NO_SHOW",
        });

      if (updateError) throw updateError;
      if (!updatedReservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      return res.json({
        success: true,
        data: updatedReservation,
      });
    } catch (error: unknown) {
      console.error("Error marcando reserva como no-show:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo marcar la reserva como no-show",
      });
    }
  },
);

reservationsRouter.patch(
  "/:id",
  requireRole(["owner", "admin"]),
  async (req: Request, res: Response) => {
    const restaurant_id = req.restaurantId;
    const { id } = req.params;

    if (!isValidUuid(id)) {
      return res.status(400).json({
        success: false,
        error: "Identificador de reserva no válido",
      });
    }

    const body =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};

    const { customer_id, table_id, reservation_date, party_size } = body;

    const updates: Record<string, unknown> = {};
    let nextCustomerId: string | null = null;
    let nextTableId: string | null = null;

    if (customer_id !== undefined) {
      const parsedCustomer = parseOptionalUuidReference(customer_id);
      if (!parsedCustomer.valid) {
        return res.status(400).json({
          success: false,
          error: "customer_id no es válido",
        });
      }
      nextCustomerId = parsedCustomer.value;
      updates.customer_id = parsedCustomer.value;
    }

    if (table_id !== undefined) {
      const parsedTable = parseOptionalUuidReference(table_id);
      if (!parsedTable.valid) {
        return res.status(400).json({
          success: false,
          error: "table_id no es válido",
        });
      }
      nextTableId = parsedTable.value;
      updates.table_id = parsedTable.value;
    }

    if (reservation_date !== undefined) {
      if (!isValidReservationDate(reservation_date)) {
        return res.status(400).json({
          success: false,
          error: "reservation_date must be a valid date string",
        });
      }

      updates.reservation_date = reservation_date.trim();
    }

    if (party_size !== undefined) {
      if (
        typeof party_size !== "number" ||
        !Number.isInteger(party_size) ||
        party_size <= 0
      ) {
        return res.status(400).json({
          success: false,
          error: "party_size must be a positive integer",
        });
      }

      updates.party_size = party_size;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        error: "No hay campos para actualizar",
      });
    }

    try {
      // 1. Verificar primero que la reserva existe dentro del restaurante autenticado.
      const { data: existingReservation, error: findError } =
        await reservationsDb.findByIdInRestaurant(id.trim(), restaurant_id);

      if (findError) throw findError;

      if (!existingReservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      // 2. Validar pertenencia de referencias relacionadas antes de escribir.
      if (nextCustomerId) {
        const { data: customer, error: customerError } =
          await reservationsDb.customerBelongsToRestaurant(
            nextCustomerId,
            restaurant_id,
          );

        if (customerError) throw customerError;

        if (!customer) {
          return res.status(400).json({
            success: false,
            error: "El cliente indicado no es válido para este restaurante",
          });
        }
      }

      if (nextTableId) {
        const { data: table, error: tableError } =
          await reservationsDb.tableBelongsToRestaurant(
            nextTableId,
            restaurant_id,
          );

        if (tableError) throw tableError;

        if (!table) {
          return res.status(400).json({
            success: false,
            error: "La mesa indicada no es válida para este restaurante",
          });
        }
      }

      // 3. Ejecutar actualización acotada estrictamente al restaurante autenticado.
      const { data: reservation, error } =
        await reservationsDb.updateInRestaurant(
          id.trim(),
          restaurant_id,
          updates,
        );

      if (error) throw error;

      if (!reservation) {
        return res.status(404).json({
          success: false,
          error: "Reserva no encontrada",
        });
      }

      return res.json({
        success: true,
        data: reservation,
      });
    } catch (error: unknown) {
      console.error("Error actualizando reserva:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo actualizar la reserva",
      });
    }
  },
);
