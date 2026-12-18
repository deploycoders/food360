import { supabaseAdmin } from "@food360/database";
import { normalizeModel3DCalibration } from "@food360/types";
import { Router } from "express";

import {
  findPublishedRestaurant,
  isSchemaNotReady,
  sendSchemaError,
  toPublicResponse,
} from "../lib/public-restaurant.js";
import { createRateLimiter, resolveClientIp } from "../lib/rate-limiter.js";

export const publicRestaurantsRouter: Router = Router();

const publicReadRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 120,
  message: "Demasiadas consultas públicas. Inténtalo en unos segundos.",
  keyGenerator: (req) => `public-restaurants:${resolveClientIp(req)}`,
});

publicRestaurantsRouter.use(publicReadRateLimiter);

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;
const RESERVED_SLUGS = new Set(["menu", "cart", "order", "r"]);
const PUBLIC_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

publicRestaurantsRouter.get("/id/:publicId", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const publicId = req.params.publicId;

  if (typeof publicId !== "string" || !PUBLIC_ID_PATTERN.test(publicId)) {
    return res
      .status(400)
      .json({ success: false, error: "El identificador no es válido" });
  }

  try {
    const { data, error } = await findPublishedRestaurant(
      "public_id",
      publicId,
    );
    if (error) {
      console.error("Error consultando identificador público:", error.code);
      if (isSchemaNotReady(error.code)) return sendSchemaError(res);
      return res
        .status(500)
        .json({ success: false, error: "No se pudo cargar el restaurante" });
    }
    if (!data) {
      return res.status(404).json({
        success: false,
        error: "No se encontró el restaurante publicado",
      });
    }
    return res.json(toPublicResponse(data));
  } catch (error) {
    console.error(
      "Error en GET /api/v1/public/restaurants/id/:publicId:",
      error,
    );
    return res
      .status(500)
      .json({ success: false, error: "No se pudo cargar el restaurante" });
  }
});

// GET /api/v1/public/restaurants/:slug
// Devuelve únicamente los datos permitidos de una página publicada.

publicRestaurantsRouter.get("/:slug/menu", async (req, res) => {
  res.set("Cache-Control", "no-store");

  const rawSlug = req.params.slug;
  const slug = typeof rawSlug === "string" ? rawSlug : "";

  if (!slug || !SLUG_PATTERN.test(slug) || RESERVED_SLUGS.has(slug)) {
    return res.status(400).json({
      success: false,
      error: "El slug no es válido",
    });
  }

  try {
    // 1. Buscar el restaurante por su slug actual.
    const { data: currentRestaurant, error: restaurantError } =
      await supabaseAdmin
        .from("restaurants")
        .select("id")
        .eq("slug", slug)
        .eq("public_page_published", true)
        .maybeSingle();

    if (restaurantError) {
      console.error(
        "Error buscando restaurante para menú público:",
        restaurantError.code,
      );

      if (isSchemaNotReady(restaurantError.code)) {
        return sendSchemaError(res);
      }

      return res.status(500).json({
        success: false,
        error: "No se pudo cargar la carta",
      });
    }

    let restaurantId = currentRestaurant?.id ?? null;

    // 2. Si el slug es antiguo, resolver el alias.
    if (!restaurantId) {
      const { data: alias, error: aliasError } = await supabaseAdmin
        .from("restaurant_slug_aliases")
        .select("restaurant_id")
        .eq("slug", slug)
        .maybeSingle();

      if (aliasError) {
        console.error(
          "Error buscando alias para menú público:",
          aliasError.code,
        );

        if (isSchemaNotReady(aliasError.code)) {
          return sendSchemaError(res);
        }

        return res.status(500).json({
          success: false,
          error: "No se pudo resolver la carta",
        });
      }

      if (alias) {
        const { data: aliasedRestaurant, error: aliasedRestaurantError } =
          await supabaseAdmin
            .from("restaurants")
            .select("id")
            .eq("id", alias.restaurant_id)
            .eq("public_page_published", true)
            .maybeSingle();

        if (aliasedRestaurantError) {
          console.error(
            "Error buscando restaurante por alias:",
            aliasedRestaurantError.code,
          );

          return res
            .status(isSchemaNotReady(aliasedRestaurantError.code) ? 503 : 500)
            .json({
              success: false,
              error: "No se pudo cargar la carta",
            });
        }

        restaurantId = aliasedRestaurant?.id ?? null;
      }
    }

    if (!restaurantId) {
      return res.status(404).json({
        success: false,
        error: "No se encontró la carta de un restaurante publicado",
      });
    }

    // 3. Obtener las categorías activas del restaurante.
    const { data: categories, error: categoriesError } = await supabaseAdmin
      .from("categories")
      .select("id, name, sort_order")
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });

    if (categoriesError) {
      console.error(
        "Error consultando categorías públicas:",
        categoriesError.code,
      );

      if (isSchemaNotReady(categoriesError.code)) {
        return sendSchemaError(res);
      }

      return res.status(500).json({
        success: false,
        error: "No se pudieron cargar las categorías",
      });
    }

    // 4. Obtener productos activos que pertenecen a categorías activas.
    // Los productos agotados se incluyen para que Client pueda indicarlo.
    // Si las columnas opcionales de calibración 3D aún no se migraron en Supabase,
    // hacemos fallback automático a las columnas base para mantener retrocompatibilidad.
    const baseProductColumns = `
      id,
      category_id,
      name,
      description,
      price,
      image_url,
      is_out_of_stock,
      model_3d_enabled,
      model_3d_url,
      usdz_url,
      category:categories!inner (
        id,
        is_active
      )
    `;
    const calibratedProductColumns = `
      id,
      category_id,
      name,
      description,
      price,
      image_url,
      is_out_of_stock,
      model_3d_enabled,
      model_3d_url,
      usdz_url,
      model_3d_width_cm,
      model_3d_depth_cm,
      model_3d_height_cm,
      model_3d_calibration_status,
      model_3d_scale_factor,
      category:categories!inner (
        id,
        is_active
      )
    `;

    let { data: products, error: productsError } = await supabaseAdmin
      .from("products")
      .select(calibratedProductColumns)
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true)
      .eq("categories.is_active", true)
      .order("name", { ascending: true });

    if (productsError?.code === "42703" || productsError?.code === "PGRST204") {
      const fallbackResult = await supabaseAdmin
        .from("products")
        .select(baseProductColumns)
        .eq("restaurant_id", restaurantId)
        .eq("is_active", true)
        .eq("categories.is_active", true)
        .order("name", { ascending: true });

      products = fallbackResult.data as typeof products;
      productsError = fallbackResult.error;
    }

    if (productsError) {
      console.error(
        "Error consultando productos públicos:",
        productsError.code,
      );

      if (isSchemaNotReady(productsError.code)) {
        return sendSchemaError(res);
      }

      return res.status(500).json({
        success: false,
        error: "No se pudieron cargar los productos",
      });
    }

    // 5. Devolver únicamente los campos que necesita la carta pública.
    return res.json({
      success: true,
      data: {
        categories: (categories ?? []).map((category) => ({
          id: category.id,
          label: category.name,
          sortOrder: category.sort_order,
        })),

        products: (products ?? []).map((product) => {
          const row = product as Record<string, unknown>;
          const model3DUrl =
            typeof row.model_3d_url === "string" && row.model_3d_url.trim()
              ? row.model_3d_url.trim()
              : null;
          const has3DModel = Boolean(row.model_3d_enabled && model3DUrl);
          const usdzUrl =
            has3DModel &&
            typeof row.usdz_url === "string" &&
            row.usdz_url.trim()
              ? row.usdz_url.trim()
              : null;

          return {
            id: String(row.id),
            categoryId: String(row.category_id),
            name: String(row.name),
            description:
              typeof row.description === "string" ? row.description : "",
            price: Number(row.price),
            image: typeof row.image_url === "string" ? row.image_url : "",
            available: !row.is_out_of_stock,
            model3DEnabled: has3DModel,
            model3DUrl: has3DModel ? model3DUrl : null,
            model3DUsdzUrl: usdzUrl,
            model3DCalibration: has3DModel
              ? normalizeModel3DCalibration(row)
              : null,
          };
        }),
      },
    });
  } catch (error) {
    console.error("Error en GET /public/restaurants/:slug/menu:", error);

    return res.status(500).json({
      success: false,
      error: "No se pudo cargar la carta",
    });
  }
});

// GET /api/v1/public/restaurants/:slug/schedule
// Devuelve los horarios públicos del restaurante.

publicRestaurantsRouter.get("/:slug/schedule", async (req, res) => {
  res.set("Cache-Control", "no-store");

  const rawSlug = req.params.slug;
  const slug = typeof rawSlug === "string" ? rawSlug : "";

  if (!slug || !SLUG_PATTERN.test(slug) || RESERVED_SLUGS.has(slug)) {
    return res.status(400).json({
      success: false,
      error: "El slug no es válido",
    });
  }

  try {
    // 1. Buscar restaurante publicado por slug actual.
    const { data: currentRestaurant, error: restaurantError } =
      await supabaseAdmin
        .from("restaurants")
        .select("id, timezone")
        .eq("slug", slug)
        .eq("public_page_published", true)
        .maybeSingle();

    if (restaurantError) {
      console.error(
        "Error consultando restaurante para horarios públicos:",
        restaurantError.code,
      );

      if (isSchemaNotReady(restaurantError.code)) {
        return sendSchemaError(res);
      }

      return res.status(500).json({
        success: false,
        error: "No se pudieron consultar los horarios",
      });
    }

    let restaurantId = currentRestaurant?.id ?? null;
    let timezone = currentRestaurant?.timezone ?? null;

    // 2. Resolver slug anterior mediante alias.
    if (!restaurantId) {
      const { data: alias, error: aliasError } = await supabaseAdmin
        .from("restaurant_slug_aliases")
        .select("restaurant_id")
        .eq("slug", slug)
        .maybeSingle();

      if (aliasError) {
        console.error(
          "Error consultando alias para horarios públicos:",
          aliasError.code,
        );

        if (isSchemaNotReady(aliasError.code)) {
          return sendSchemaError(res);
        }

        return res.status(500).json({
          success: false,
          error: "No se pudieron resolver los horarios",
        });
      }

      if (alias) {
        const { data: aliasedRestaurant, error: aliasedError } =
          await supabaseAdmin
            .from("restaurants")
            .select("id, timezone")
            .eq("id", alias.restaurant_id)
            .eq("public_page_published", true)
            .maybeSingle();

        if (aliasedError) {
          console.error(
            "Error consultando restaurante por alias:",
            aliasedError.code,
          );

          if (isSchemaNotReady(aliasedError.code)) {
            return sendSchemaError(res);
          }

          return res.status(500).json({
            success: false,
            error: "No se pudieron cargar los horarios",
          });
        }

        restaurantId = aliasedRestaurant?.id ?? null;
        timezone = aliasedRestaurant?.timezone ?? null;
      }
    }

    if (!restaurantId) {
      return res.status(404).json({
        success: false,
        error: "No se encontró el restaurante publicado",
      });
    }

    // 3. Consultar únicamente los horarios públicos.
    const { data: schedules, error: schedulesError } = await supabaseAdmin
      .from("restaurant_schedules")
      .select(
        [
          "day_of_week",
          "is_open",
          "open_time",
          "close_time",
          "closes_next_day",
        ].join(", "),
      )
      .eq("restaurant_id", restaurantId)
      .order("day_of_week", { ascending: true });

    if (schedulesError) {
      console.error(
        "Error consultando horarios públicos:",
        schedulesError.code,
      );

      if (isSchemaNotReady(schedulesError.code)) {
        return sendSchemaError(res);
      }

      return res.status(500).json({
        success: false,
        error: "No se pudieron cargar los horarios",
      });
    }

    return res.json({
      success: true,
      data: {
        timezone,
        schedules: schedules ?? [],
      },
    });
  } catch (error) {
    console.error("Error en GET /public/restaurants/:slug/schedule:", error);

    return res.status(500).json({
      success: false,
      error: "No se pudieron cargar los horarios del restaurante",
    });
  }
});

publicRestaurantsRouter.get("/:slug", async (req, res) => {
  res.set("Cache-Control", "no-store");

  const rawSlug = req.params.slug;
  const slug = typeof rawSlug === "string" ? rawSlug : "";

  if (!slug || !SLUG_PATTERN.test(slug) || RESERVED_SLUGS.has(slug)) {
    return res.status(400).json({
      success: false,
      error: "El slug no es válido",
    });
  }

  try {
    let { data, error } = await findPublishedRestaurant("slug", slug);

    if (error) {
      console.error(
        "Error consultando el perfil público del restaurante:",
        error.code,
      );

      if (isSchemaNotReady(error.code)) return sendSchemaError(res);
      return res
        .status(500)
        .json({ success: false, error: "No se pudo cargar el restaurante" });
    }

    if (!data) {
      const { data: alias, error: aliasError } = await supabaseAdmin
        .from("restaurant_slug_aliases")
        .select("restaurant_id")
        .eq("slug", slug)
        .maybeSingle();

      if (aliasError) {
        console.error("Error consultando alias público:", aliasError.code);
        if (isSchemaNotReady(aliasError.code)) return sendSchemaError(res);
        return res
          .status(500)
          .json({ success: false, error: "No se pudo cargar el restaurante" });
      }

      if (alias) {
        const restaurantResult = await findPublishedRestaurant(
          "id",
          alias.restaurant_id,
        );
        data = restaurantResult.data;
        error = restaurantResult.error;
      }
    }

    if (error) {
      console.error("Error resolviendo perfil público:", error.code);
      if (isSchemaNotReady(error.code)) return sendSchemaError(res);
      return res
        .status(500)
        .json({ success: false, error: "No se pudo cargar el restaurante" });
    }

    // Un restaurante inexistente o no publicado no se expone públicamente.
    if (!data) {
      return res.status(404).json({
        success: false,
        error: "No se encontró el restaurante publicado",
      });
    }

    return res.json(toPublicResponse(data));
  } catch (error) {
    console.error("Error en GET /api/v1/public/restaurants/:slug:", error);

    return res.status(500).json({
      success: false,
      error: "No se pudo cargar el restaurante",
    });
  }
});
