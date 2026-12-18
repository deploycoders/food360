import type { NextFunction, Request, Response } from "express";
import type { User } from "@supabase/supabase-js";
import { supabaseAdmin } from "@food360/database";
import type { PlatformAdminRole, RestaurantStatus } from "@food360/types";

export interface PlatformAdminContext {
  userId: string;
  role: PlatformAdminRole;
  isActive: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      platformAdmin?: PlatformAdminContext;
      restaurantStatus?: RestaurantStatus;
    }
  }
}

export const SUPERADMIN_CAPABILITIES = [
  "platform.overview.view",
  "platform.restaurants.view",
  "platform.restaurants.status.update",
  "platform.plans.view",
  "platform.plans.manage",
  "platform.subscriptions.view",
  "platform.subscriptions.manage",
  "platform.audit_logs.view",
] as const;

export const superadminAuthDb = {
  getUserByToken: async (
    token: string,
  ): Promise<{ user: User | null; error: unknown }> => {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    return { user: data?.user ?? null, error };
  },

  findPlatformAdmin: async (userId: string) =>
    supabaseAdmin
      .from("platform_admins")
      .select("user_id, role, is_active")
      .eq("user_id", userId)
      .maybeSingle(),
};

/**
 * Middleware independiente de autorización de plataforma.
 * - Valida el JWT Bearer mediante Supabase Auth.
 * - Consulta `public.platform_admins` usando `supabaseAdmin` (`service_role`).
 * - Exige `is_active = true` y `role = 'superadmin'`.
 * - No depende de `restaurant_members` ni de `X-Food360-Restaurant-Id`.
 * - Distingue 401 (autenticación inválida/ausente) de 403 (sin rol de plataforma).
 */
export async function verifySuperadmin(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  res.set("Cache-Control", "no-store");

  try {
    const authorization = req.headers.authorization;
    const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();

    if (!token) {
      return res.status(401).json({
        success: false,
        error: "Token de acceso requerido",
      });
    }

    const { user, error: userError } =
      await superadminAuthDb.getUserByToken(token);

    if (userError || !user) {
      return res.status(401).json({
        success: false,
        error: "Sesión inválida o expirada",
      });
    }

    const { data: adminRow, error: adminError } =
      await superadminAuthDb.findPlatformAdmin(user.id);

    if (adminError) {
      console.error("Error verificando platform_admins:", adminError);
      return res.status(500).json({
        success: false,
        error: "No se pudo verificar el acceso de plataforma",
      });
    }

    if (
      !adminRow ||
      adminRow.is_active !== true ||
      adminRow.role !== "superadmin"
    ) {
      return res.status(403).json({
        success: false,
        error: "Acceso restringido a administradores de plataforma",
      });
    }

    req.user = user;
    req.platformAdmin = {
      userId: user.id,
      role: "superadmin",
      isActive: true,
    };

    return next();
  } catch (error) {
    console.error("Error inesperado en verifySuperadmin:", error);
    return res.status(500).json({
      success: false,
      error: "Error interno de autenticación de plataforma",
    });
  }
}
