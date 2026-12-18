import { createClient, type User } from "@supabase/supabase-js";
import type { NextFunction, Request, Response } from "express";

import { supabaseAdmin } from "@food360/database";
import {
  RESTAURANT_STATUSES,
  type AppRole,
  type RestaurantStatus,
} from "@food360/types";

// ============================================================
// Express Request Context
// ============================================================

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user: User;
      restaurantId: string;
      userRole: AppRole;
      restaurantStatus?: RestaurantStatus;
    }
  }
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeRestaurantStatus(value: unknown): RestaurantStatus {
  if (
    typeof value === "string" &&
    (RESTAURANT_STATUSES as readonly string[]).includes(value)
  ) {
    return value as RestaurantStatus;
  }
  return "active";
}

export interface AuthMembershipRow {
  restaurant_id: string;
  role: string;
}

export const authMiddlewareDb = {
  getAuthenticatedUser: async (token: string) => {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        global: {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    );
    return supabase.auth.getUser();
  },

  listActiveMemberships: async (userId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .select("restaurant_id, role")
      .eq("user_id", userId)
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),

  getProfileActiveRestaurantId: async (userId: string) =>
    supabaseAdmin
      .from("profiles")
      .select("active_restaurant_id")
      .eq("id", userId)
      .maybeSingle(),

  getRestaurantStatus: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurants")
      .select("status")
      .eq("id", restaurantId)
      .maybeSingle(),
};

// ============================================================
// Auth Middleware
// ============================================================

export async function verifyAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const authorization = req.headers.authorization;

    if (!authorization?.startsWith("Bearer ")) {
      return res.status(401).json({
        error: "Token de acceso requerido",
      });
    }

    const token = authorization.substring("Bearer ".length).trim();

    if (!token) {
      return res.status(401).json({
        error: "Token de acceso requerido",
      });
    }

    // ----------------------------------------------------------
    // 1. Verificar usuario
    // ----------------------------------------------------------

    const {
      data: { user },
      error: userError,
    } = await authMiddlewareDb.getAuthenticatedUser(token);

    if (userError || !user) {
      return res.status(401).json({
        error: "Sesión inválida o expirada",
      });
    }

    // ----------------------------------------------------------
    // 2. Resolver restaurante activo con validación de membresía
    //    Orden: X-Food360-Restaurant-Id (validado) ->
    //           profiles.active_restaurant_id (validado) ->
    //           primera membresía activa determinística.
    // ----------------------------------------------------------

    const selectedRestaurantId = req.header("x-food360-restaurant-id")?.trim();

    if (selectedRestaurantId && !UUID_PATTERN.test(selectedRestaurantId)) {
      return res
        .status(400)
        .json({ error: "El restaurante seleccionado no es válido" });
    }

    const [membershipsResult, profileResult] = await Promise.all([
      authMiddlewareDb.listActiveMemberships(user.id),
      selectedRestaurantId
        ? Promise.resolve({ data: null, error: null })
        : authMiddlewareDb.getProfileActiveRestaurantId(user.id),
    ]);

    if (membershipsResult.error) {
      console.error("Error obteniendo membresías:", membershipsResult.error);

      return res.status(500).json({
        error: "No se pudo verificar la membresía del usuario",
      });
    }

    const activeMemberships = (membershipsResult.data ??
      []) as AuthMembershipRow[];

    if (activeMemberships.length === 0) {
      return res.status(403).json({
        error: "El usuario no pertenece a ningún restaurante",
      });
    }

    let resolvedMembership: AuthMembershipRow | undefined;

    if (selectedRestaurantId) {
      resolvedMembership = activeMemberships.find(
        (item) => item.restaurant_id === selectedRestaurantId,
      );

      if (!resolvedMembership) {
        return res.status(403).json({
          error: "No tienes acceso al restaurante seleccionado",
        });
      }
    } else {
      const profileRestaurantId =
        !profileResult.error &&
        profileResult.data &&
        typeof profileResult.data.active_restaurant_id === "string"
          ? profileResult.data.active_restaurant_id
          : null;

      resolvedMembership =
        (profileRestaurantId
          ? activeMemberships.find(
              (item) => item.restaurant_id === profileRestaurantId,
            )
          : undefined) ?? activeMemberships[0];
    }

    if (!resolvedMembership) {
      return res.status(403).json({
        error: "El usuario no pertenece a ningún restaurante",
      });
    }

    // ----------------------------------------------------------
    // 3. Cargar estado operativo del restaurante
    // ----------------------------------------------------------

    const { data: restaurantRow, error: statusError } =
      await authMiddlewareDb.getRestaurantStatus(
        resolvedMembership.restaurant_id,
      );

    if (statusError) {
      console.error("Error obteniendo estado del restaurante:", statusError);
      return res.status(500).json({
        error: "No se pudo verificar el estado del restaurante",
      });
    }

    // ----------------------------------------------------------
    // 4. Construir contexto autenticado
    // ----------------------------------------------------------

    req.user = user;
    req.restaurantId = resolvedMembership.restaurant_id;
    req.userRole = resolvedMembership.role as AppRole;
    req.restaurantStatus = normalizeRestaurantStatus(restaurantRow?.status);

    return next();
  } catch (error) {
    console.error("Error en verifyAuth:", error);

    return res.status(500).json({
      error: "Error interno de autenticación",
    });
  }
}

// ============================================================
// Restaurant Status Middleware
// ============================================================

const SAFE_READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Bloquea mutaciones operativas cuando el restaurante está en estado `suspended`.
 * Permite consultas de lectura (`GET`) para que pedidos históricos, ventas e
 * información del restaurante sigan siendo consultables.
 */
export function blockSuspendedMutations(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (
    req.restaurantStatus === "suspended" &&
    !SAFE_READ_METHODS.has(req.method.toUpperCase())
  ) {
    return res.status(403).json({
      success: false,
      code: "RESTAURANT_SUSPENDED",
      error:
        "Este restaurante está suspendido. Las operaciones comerciales están bloqueadas temporalmente.",
    });
  }

  return next();
}

// ============================================================
// Role Middleware
// ============================================================

export function requireRole(allowedRoles: AppRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!allowedRoles.includes(req.userRole)) {
      return res.status(403).json({
        error: "No tienes permisos para realizar esta acción",
      });
    }

    return next();
  };
}
