import { Router, type Request, type Response } from "express";
import type { User } from "@supabase/supabase-js";
import { supabaseAdmin } from "@food360/database";
import {
  normalizeCurrencyCode,
  RESTAURANT_STATUSES,
  type AppRole,
  type RestaurantStatus,
  type UserRestaurantMembershipSummary,
} from "@food360/types";

import { receiveImage } from "../lib/image-upload.js";
import { uploadImageToCloudinary } from "../lib/cloudinary.js";

export const profileRouter: Router = Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface UpdateProfileBody {
  fullName?: unknown;
  phone?: unknown;
}

interface UpdateActiveRestaurantBody {
  restaurantId?: unknown;
}

interface RawProfileRow {
  id: string;
  email: string;
  full_name: string | null;
  phone: string | null;
  avatar_url: string | null;
  active_restaurant_id?: string | null;
}

interface RawMembershipWithRestaurant {
  restaurant_id: string;
  role: string;
  restaurants:
    | {
        id: string;
        name: string;
        slug: string;
        status?: string | null;
        currency?: string | null;
      }
    | Array<{
        id: string;
        name: string;
        slug: string;
        status?: string | null;
        currency?: string | null;
      }>
    | null;
}

function normalizeRestaurantStatus(value: unknown): RestaurantStatus {
  if (
    typeof value === "string" &&
    (RESTAURANT_STATUSES as readonly string[]).includes(value)
  ) {
    return value as RestaurantStatus;
  }
  return "active";
}

function unwrapJoinedRestaurant(
  value: RawMembershipWithRestaurant["restaurants"],
) {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export const profileDb = {
  getAuthenticatedUser: async (token: string): Promise<User | null> => {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (error) return null;
    return data.user ?? null;
  },

  getProfile: async (userId: string) =>
    supabaseAdmin
      .from("profiles")
      .select("id, email, full_name, phone, avatar_url, active_restaurant_id")
      .eq("id", userId)
      .maybeSingle(),

  listActiveMembershipsWithRestaurants: async (userId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .select(
        `
          restaurant_id,
          role,
          restaurants (
            id,
            name,
            slug,
            status,
            currency
          )
        `,
      )
      .eq("user_id", userId)
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),

  findActiveMembership: async (userId: string, restaurantId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .select(
        `
          restaurant_id,
          role,
          restaurants (
            id,
            name,
            slug,
            status,
            currency
          )
        `,
      )
      .eq("user_id", userId)
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true)
      .maybeSingle(),

  findPlatformAdmin: async (userId: string) =>
    supabaseAdmin
      .from("platform_admins")
      .select("user_id, role, is_active")
      .eq("user_id", userId)
      .maybeSingle(),

  upsertProfile: async (payload: {
    id: string;
    email: string;
    full_name: string;
    phone: string | null;
    avatar_url: string | null;
    active_restaurant_id?: string | null;
  }) =>
    supabaseAdmin
      .from("profiles")
      .upsert(payload, { onConflict: "id" })
      .select("id, email, full_name, phone, avatar_url, active_restaurant_id")
      .single(),

  setProfileActiveRestaurant: async (
    userId: string,
    email: string,
    fullName: string,
    restaurantId: string,
  ) =>
    supabaseAdmin
      .from("profiles")
      .upsert(
        {
          id: userId,
          email,
          full_name: fullName,
          active_restaurant_id: restaurantId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" },
      )
      .select("id, active_restaurant_id")
      .single(),

  updateAuthUserMetadata: async (
    userId: string,
    userMetadata: Record<string, unknown>,
  ) =>
    supabaseAdmin.auth.admin.updateUserById(userId, {
      user_metadata: userMetadata,
    }),
};

async function getAuthenticatedUser(req: Request): Promise<User | null> {
  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();

  if (!token) return null;

  return profileDb.getAuthenticatedUser(token);
}

function getMetadataString(
  metadata: Record<string, unknown> | undefined,
  key: string,
): string | null {
  const value = metadata?.[key];

  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function mapMemberships(
  rows: RawMembershipWithRestaurant[],
): UserRestaurantMembershipSummary[] {
  const seen = new Set<string>();
  const result: UserRestaurantMembershipSummary[] = [];

  for (const row of rows) {
    const restaurant = unwrapJoinedRestaurant(row.restaurants);
    if (!restaurant || seen.has(restaurant.id)) continue;
    seen.add(restaurant.id);
    result.push({
      restaurantId: restaurant.id,
      restaurantName: restaurant.name,
      restaurantSlug: restaurant.slug,
      restaurantStatus: normalizeRestaurantStatus(restaurant.status),
      currency: normalizeCurrencyCode(restaurant.currency ?? null),
      role: row.role as AppRole,
    });
  }

  return result;
}

function resolveActiveMembership(
  memberships: UserRestaurantMembershipSummary[],
  profileActiveRestaurantId: string | null | undefined,
): UserRestaurantMembershipSummary | null {
  if (memberships.length === 0) return null;

  if (profileActiveRestaurantId) {
    const matched = memberships.find(
      (item) => item.restaurantId === profileActiveRestaurantId,
    );
    if (matched) return matched;
  }

  return memberships[0] ?? null;
}

function toProfile(
  profile: RawProfileRow | null,
  user: User,
  options: {
    role: AppRole | null;
    activeRestaurantId: string | null;
    memberships: UserRestaurantMembershipSummary[];
    isSuperadmin: boolean;
  },
) {
  return {
    id: user.id,
    email: user.email ?? profile?.email ?? "",
    fullName:
      profile?.full_name ??
      getMetadataString(user.user_metadata, "full_name") ??
      user.email?.split("@")[0] ??
      "",
    phone: profile?.phone ?? getMetadataString(user.user_metadata, "phone"),
    avatarUrl:
      profile?.avatar_url ??
      getMetadataString(user.user_metadata, "avatar_url"),
    role: options.role,
    activeRestaurantId: options.activeRestaurantId,
    memberships: options.memberships,
    isSuperadmin: options.isSuperadmin,
  };
}

async function loadUserContext(user: User) {
  const [profileRes, membershipsRes, platformAdminRes] = await Promise.all([
    profileDb.getProfile(user.id),
    profileDb.listActiveMembershipsWithRestaurants(user.id),
    profileDb.findPlatformAdmin(user.id),
  ]);

  if (profileRes.error) throw profileRes.error;
  if (membershipsRes.error) throw membershipsRes.error;

  // Si platform_admins falla por un error inesperado, no otorgar privilegios.
  const isSuperadmin = Boolean(
    !platformAdminRes.error &&
      platformAdminRes.data &&
      platformAdminRes.data.is_active === true &&
      platformAdminRes.data.role === "superadmin",
  );

  const profile = (profileRes.data ?? null) as RawProfileRow | null;
  const memberships = mapMemberships(
    (membershipsRes.data ?? []) as unknown as RawMembershipWithRestaurant[],
  );
  const activeMembership = resolveActiveMembership(
    memberships,
    profile?.active_restaurant_id,
  );

  return {
    profile,
    memberships,
    activeMembership,
    isSuperadmin,
  };
}

// GET /api/v1/profile/me
// Funciona para usuarios de restaurante (incluso en restaurante suspendido)
// y para Superadmins sin membresías de restaurante.
profileRouter.get("/me", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");

  const user = await getAuthenticatedUser(req);

  if (!user) {
    return res.status(401).json({
      success: false,
      error: "Tu sesión no es válida. Inicia sesión de nuevo.",
    });
  }

  try {
    const context = await loadUserContext(user);

    return res.json({
      success: true,
      data: toProfile(context.profile, user, {
        role: context.activeMembership?.role ?? null,
        activeRestaurantId: context.activeMembership?.restaurantId ?? null,
        memberships: context.memberships,
        isSuperadmin: context.isSuperadmin,
      }),
    });
  } catch (error) {
    console.error("GET /profile/me failed:", error);

    return res.status(500).json({
      success: false,
      error: "No se pudo cargar tu perfil.",
    });
  }
});

// PUT /api/v1/profile/active-restaurant
// Cambia y persiste `profiles.active_restaurant_id` validando membresía activa.
profileRouter.put(
  "/active-restaurant",
  async (
    req: Request<Record<string, string>, unknown, UpdateActiveRestaurantBody>,
    res: Response,
  ) => {
    res.set("Cache-Control", "no-store");

    const user = await getAuthenticatedUser(req);

    if (!user) {
      return res.status(401).json({
        success: false,
        error: "Tu sesión no es válida. Inicia sesión de nuevo.",
      });
    }

    const body =
      req.body && typeof req.body === "object"
        ? (req.body as UpdateActiveRestaurantBody)
        : {};
    const restaurantId =
      typeof body.restaurantId === "string" ? body.restaurantId.trim() : "";

    if (!UUID_PATTERN.test(restaurantId)) {
      return res.status(400).json({
        success: false,
        error: "El identificador de restaurante no es válido.",
      });
    }

    try {
      const { data: membershipData, error: membershipError } =
        await profileDb.findActiveMembership(user.id, restaurantId);

      if (membershipError) throw membershipError;

      const membership = membershipData as unknown as
        | RawMembershipWithRestaurant
        | null;
      const restaurant = membership
        ? unwrapJoinedRestaurant(membership.restaurants)
        : null;

      if (!membership || !restaurant) {
        return res.status(403).json({
          success: false,
          error: "No tienes una membresía activa en el restaurante seleccionado.",
        });
      }

      const { data: currentProfile, error: profileError } =
        await profileDb.getProfile(user.id);
      if (profileError) throw profileError;

      const email = user.email ?? currentProfile?.email ?? "";
      if (!email) {
        return res.status(400).json({
          success: false,
          error: "Tu cuenta no tiene un correo electrónico disponible.",
        });
      }

      const fullName =
        currentProfile?.full_name ??
        getMetadataString(user.user_metadata, "full_name") ??
        email.split("@")[0] ??
        "";

      const { error: persistError } =
        await profileDb.setProfileActiveRestaurant(
          user.id,
          email,
          fullName,
          restaurant.id,
        );

      if (persistError) throw persistError;

      return res.json({
        success: true,
        data: {
          activeRestaurantId: restaurant.id,
          role: membership.role as AppRole,
          restaurant: {
            id: restaurant.id,
            name: restaurant.name,
            slug: restaurant.slug,
            status: normalizeRestaurantStatus(restaurant.status),
            currency: normalizeCurrencyCode(restaurant.currency ?? null),
          },
        },
      });
    } catch (error) {
      console.error("PUT /profile/active-restaurant failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo cambiar el restaurante activo.",
      });
    }
  },
);

// PATCH /api/v1/profile/me
profileRouter.patch(
  "/me",
  async (
    req: Request<Record<string, string>, unknown, UpdateProfileBody>,
    res: Response,
  ) => {
    res.set("Cache-Control", "no-store");

    const user = await getAuthenticatedUser(req);

    if (!user) {
      return res.status(401).json({
        success: false,
        error: "Tu sesión no es válida. Inicia sesión de nuevo.",
      });
    }

    const body =
      req.body && typeof req.body === "object"
        ? (req.body as UpdateProfileBody)
        : {};

    if (body.fullName === undefined && body.phone === undefined) {
      return res.status(400).json({
        success: false,
        error: "No hay cambios que guardar.",
      });
    }

    if (
      body.fullName !== undefined &&
      (typeof body.fullName !== "string" ||
        !body.fullName.trim() ||
        body.fullName.trim().length > 120)
    ) {
      return res.status(400).json({
        success: false,
        error: "El nombre es obligatorio y no puede superar 120 caracteres.",
      });
    }

    if (
      body.phone !== undefined &&
      body.phone !== null &&
      (typeof body.phone !== "string" || body.phone.trim().length > 40)
    ) {
      return res.status(400).json({
        success: false,
        error: "El teléfono no puede superar 40 caracteres.",
      });
    }

    try {
      const context = await loadUserContext(user);
      const currentProfile = context.profile;

      const fullName =
        typeof body.fullName === "string"
          ? body.fullName.trim()
          : (currentProfile?.full_name ??
            getMetadataString(user.user_metadata, "full_name") ??
            user.email?.split("@")[0] ??
            "");

      const phone =
        body.phone === undefined
          ? (currentProfile?.phone ??
            getMetadataString(user.user_metadata, "phone"))
          : typeof body.phone === "string" && body.phone.trim()
            ? body.phone.trim()
            : null;

      const email = user.email ?? currentProfile?.email ?? "";

      if (!email) {
        return res.status(400).json({
          success: false,
          error: "Tu cuenta no tiene un correo electrónico disponible.",
        });
      }

      const { data: savedProfile, error: saveError } =
        await profileDb.upsertProfile({
          id: user.id,
          email,
          full_name: fullName,
          phone,
          avatar_url:
            currentProfile?.avatar_url ??
            getMetadataString(user.user_metadata, "avatar_url"),
          active_restaurant_id: currentProfile?.active_restaurant_id ?? null,
        });

      if (saveError) throw saveError;

      const { error: metadataError } = await profileDb.updateAuthUserMetadata(
        user.id,
        {
          ...user.user_metadata,
          full_name: fullName,
          phone,
        },
      );

      if (metadataError) {
        console.error(
          "Profile saved, but auth metadata could not be synchronized:",
          metadataError,
        );
      }

      return res.json({
        success: true,
        data: toProfile(savedProfile as RawProfileRow, user, {
          role: context.activeMembership?.role ?? null,
          activeRestaurantId: context.activeMembership?.restaurantId ?? null,
          memberships: context.memberships,
          isSuperadmin: context.isSuperadmin,
        }),
      });
    } catch (error) {
      console.error("PATCH /profile/me failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo guardar tu perfil.",
      });
    }
  },
);

// PUT /api/v1/profile/me/avatar
profileRouter.put(
  "/me/avatar",
  receiveImage,
  async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");

    const user = await getAuthenticatedUser(req);

    if (!user) {
      return res.status(401).json({
        success: false,
        error: "Tu sesión no es válida. Inicia sesión de nuevo.",
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        error: "No se recibió una imagen válida.",
      });
    }

    try {
      const { secureUrl: avatarUrl } = await uploadImageToCloudinary(
        req.file.buffer,
        {
          folder: `food360/profiles/${user.id}`,
          publicId: "avatar",
        },
      );

      const context = await loadUserContext(user);
      const currentProfile = context.profile;

      const email = user.email ?? currentProfile?.email ?? "";

      if (!email) {
        throw new Error("No se encontró el correo asociado al perfil.");
      }

      const { data: savedProfile, error: profileError } =
        await profileDb.upsertProfile({
          id: user.id,
          email,
          full_name:
            currentProfile?.full_name ??
            getMetadataString(user.user_metadata, "full_name") ??
            "",
          phone:
            currentProfile?.phone ??
            getMetadataString(user.user_metadata, "phone"),
          avatar_url: avatarUrl,
          active_restaurant_id: currentProfile?.active_restaurant_id ?? null,
        });

      if (profileError) throw profileError;

      const { error: metadataError } = await profileDb.updateAuthUserMetadata(
        user.id,
        {
          ...user.user_metadata,
          avatar_url: avatarUrl,
        },
      );

      if (metadataError) {
        console.error(
          "Avatar saved, but auth metadata could not be synchronized:",
          metadataError,
        );
      }

      return res.json({
        success: true,
        data: toProfile(savedProfile as RawProfileRow, user, {
          role: context.activeMembership?.role ?? null,
          activeRestaurantId: context.activeMembership?.restaurantId ?? null,
          memberships: context.memberships,
          isSuperadmin: context.isSuperadmin,
        }),
      });
    } catch (error) {
      console.error("PUT /profile/me/avatar failed:", error);

      return res.status(500).json({
        success: false,
        error: "No se pudo guardar la foto de perfil.",
      });
    }
  },
);
