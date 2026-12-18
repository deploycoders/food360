import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "@food360/database";
import {
  hasPermission,
  normalizeCurrencyCode,
  UNSPECIFIED_CURRENCY_KEY,
  type SalesGranularity,
  type SalesOriginFilter,
  type SalesPeriodPreset,
  type SalesSortBy,
  type SalesSortDir,
  type SalesTopProductsSort,
} from "@food360/types";
import {
  buildSalesCsv,
  buildSalesOverview,
  filterAndPaginateSales,
  mapSaleDetail,
  resolveDateWindow,
  safeTimezone,
  type RawSaleOrderRow,
} from "../lib/sales.service.js";

export const salesRouter: Router = Router();

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_PERIODS = new Set<SalesPeriodPreset>([
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "this_month",
  "previous_month",
  "custom",
]);

const ALLOWED_GRANULARITIES = new Set<SalesGranularity>([
  "day",
  "week",
  "month",
]);

const ALLOWED_ORIGINS = new Set<SalesOriginFilter>([
  "ALL",
  "DINE_IN",
  "TAKEAWAY",
  "DELIVERY",
]);

const ALLOWED_SORT_BY = new Set<SalesSortBy>(["date", "total", "items"]);
const ALLOWED_SORT_DIR = new Set<SalesSortDir>(["asc", "desc"]);
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_EXPORT_ROWS = 10_000;

const SALES_FULL_SELECT = `
  id,
  restaurant_id,
  public_order_code,
  origin,
  status,
  total_amount,
  currency_snapshot,
  payment_method,
  payment_receipt_url,
  customer_name_snapshot,
  customer_phone_snapshot,
  delivery_address,
  delivery_instructions,
  created_at,
  completed_at,
  updated_at,
  customers ( full_name, phone ),
  tables ( table_number ),
  order_items (
    id,
    product_id,
    product_name,
    quantity,
    unit_price
  )
`;

const SALES_COMPAT_SELECT_NO_COMPLETED_AT = `
  id,
  restaurant_id,
  public_order_code,
  origin,
  status,
  total_amount,
  currency_snapshot,
  payment_method,
  payment_receipt_url,
  customer_name_snapshot,
  customer_phone_snapshot,
  delivery_address,
  delivery_instructions,
  created_at,
  updated_at,
  customers ( full_name, phone ),
  tables ( table_number ),
  order_items (
    id,
    product_id,
    product_name,
    quantity,
    unit_price
  )
`;

const SALES_COMPAT_SELECT_LEGACY = `
  id,
  restaurant_id,
  origin,
  status,
  total_amount,
  payment_method,
  payment_receipt_url,
  created_at,
  updated_at,
  customers ( full_name, phone ),
  tables ( table_number ),
  order_items (
    id,
    product_id,
    product_name,
    quantity,
    unit_price
  )
`;

function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42703" || /column .* does not exist/i.test(error.message ?? "");
}

export const salesDb = {
  verifyActiveMembership: async (userId: string, restaurantId: string) =>
    supabaseAdmin
      .from("restaurant_members")
      .select("user_id, role")
      .eq("user_id", userId)
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true)
      .maybeSingle(),

  getRestaurantMeta: async (restaurantId: string) =>
    supabaseAdmin
      .from("restaurants")
      .select("currency, timezone")
      .eq("id", restaurantId)
      .maybeSingle(),

  fetchCompletedOrdersInWindow: async (
    restaurantId: string,
    dbQueryStartIso: string,
    dbQueryEndIso: string,
  ): Promise<{ data: RawSaleOrderRow[]; error: { code?: string; message?: string } | null }> => {
    // 1. Intentar con completed_at y currency_snapshot (esquema completo)
    const primary = await supabaseAdmin
      .from("orders")
      .select(SALES_FULL_SELECT)
      .eq("restaurant_id", restaurantId)
      .eq("status", "COMPLETED")
      .or(
        `and(completed_at.gte.${dbQueryStartIso},completed_at.lte.${dbQueryEndIso}),and(completed_at.is.null,created_at.gte.${dbQueryStartIso},created_at.lte.${dbQueryEndIso})`,
      )
      .order("created_at", { ascending: false })
      .limit(MAX_EXPORT_ROWS);

    if (!primary.error) {
      return {
        data: (primary.data ?? []) as unknown as RawSaleOrderRow[],
        error: null,
      };
    }

    if (!isMissingColumnError(primary.error)) {
      return { data: [], error: primary.error };
    }

    // 2. Fallback automático cuando la migración 20261215_01 (completed_at) aún no se aplicó
    const compat = await supabaseAdmin
      .from("orders")
      .select(SALES_COMPAT_SELECT_NO_COMPLETED_AT)
      .eq("restaurant_id", restaurantId)
      .eq("status", "COMPLETED")
      .gte("created_at", dbQueryStartIso)
      .lte("created_at", dbQueryEndIso)
      .order("created_at", { ascending: false })
      .limit(MAX_EXPORT_ROWS);

    if (!compat.error) {
      return {
        data: (compat.data ?? []) as unknown as RawSaleOrderRow[],
        error: null,
      };
    }

    if (!isMissingColumnError(compat.error)) {
      return { data: [], error: compat.error };
    }

    // 3. Fallback mínimo para entornos sin snapshots recientes
    const legacy = await supabaseAdmin
      .from("orders")
      .select(SALES_COMPAT_SELECT_LEGACY)
      .eq("restaurant_id", restaurantId)
      .eq("status", "COMPLETED")
      .gte("created_at", dbQueryStartIso)
      .lte("created_at", dbQueryEndIso)
      .order("created_at", { ascending: false })
      .limit(MAX_EXPORT_ROWS);

    return {
      data: (legacy.data ?? []) as unknown as RawSaleOrderRow[],
      error: legacy.error,
    };
  },

  fetchCompletedOrderById: async (
    restaurantId: string,
    orderId: string,
  ): Promise<{ data: RawSaleOrderRow | null; error: { code?: string; message?: string } | null }> => {
    const primary = await supabaseAdmin
      .from("orders")
      .select(SALES_FULL_SELECT)
      .eq("restaurant_id", restaurantId)
      .eq("id", orderId)
      .eq("status", "COMPLETED")
      .maybeSingle();

    if (!primary.error) {
      return { data: primary.data as unknown as RawSaleOrderRow | null, error: null };
    }

    if (!isMissingColumnError(primary.error)) {
      return { data: null, error: primary.error };
    }

    const compat = await supabaseAdmin
      .from("orders")
      .select(SALES_COMPAT_SELECT_NO_COMPLETED_AT)
      .eq("restaurant_id", restaurantId)
      .eq("id", orderId)
      .eq("status", "COMPLETED")
      .maybeSingle();

    if (!compat.error) {
      return { data: compat.data as unknown as RawSaleOrderRow | null, error: null };
    }

    if (!isMissingColumnError(compat.error)) {
      return { data: null, error: compat.error };
    }

    const legacy = await supabaseAdmin
      .from("orders")
      .select(SALES_COMPAT_SELECT_LEGACY)
      .eq("restaurant_id", restaurantId)
      .eq("id", orderId)
      .eq("status", "COMPLETED")
      .maybeSingle();

    return {
      data: legacy.data as unknown as RawSaleOrderRow | null,
      error: legacy.error,
    };
  },
};

function sendError(res: Response, status: number, error: string) {
  return res.status(status).json({ success: false, error });
}

async function verifySalesAccess(
  req: Request,
  res: Response,
): Promise<{ restaurantId: string; userId: string } | null> {
  const restaurantId = req.restaurantId;
  if (!restaurantId) {
    sendError(res, 401, "Restaurante no encontrado en la sesión autenticada");
    return null;
  }

  if (!hasPermission(req.userRole, "sales.view")) {
    sendError(res, 403, "No tienes permiso para consultar el módulo de ventas");
    return null;
  }

  try {
    const { data: membership, error } = await salesDb.verifyActiveMembership(
      req.user.id,
      restaurantId,
    );
    if (error) throw error;
    if (!membership) {
      sendError(res, 403, "El usuario no es miembro activo de este restaurante");
      return null;
    }
    return { restaurantId, userId: req.user.id };
  } catch (error) {
    console.error("Error verificando acceso a ventas:", error);
    sendError(res, 500, "No se pudo verificar el acceso al módulo de ventas");
    return null;
  }
}

function parseCommonQueryParams(
  req: Request,
):
  | {
      ok: true;
      period: SalesPeriodPreset;
      startDate: string | null;
      endDate: string | null;
      granularity: SalesGranularity;
      origin: SalesOriginFilter;
      currency: string | null;
    }
  | { ok: false; error: string } {
  const rawPeriod =
    typeof req.query.period === "string" && req.query.period.trim()
      ? req.query.period.trim().toLowerCase()
      : "last_7_days";
  if (!ALLOWED_PERIODS.has(rawPeriod as SalesPeriodPreset)) {
    return { ok: false, error: "Período de consulta no válido" };
  }
  const period = rawPeriod as SalesPeriodPreset;

  const startDate =
    typeof req.query.startDate === "string" && req.query.startDate.trim()
      ? req.query.startDate.trim()
      : null;
  const endDate =
    typeof req.query.endDate === "string" && req.query.endDate.trim()
      ? req.query.endDate.trim()
      : null;

  if (period === "custom") {
    if (
      !startDate ||
      !endDate ||
      !DATE_KEY_PATTERN.test(startDate) ||
      !DATE_KEY_PATTERN.test(endDate)
    ) {
      return {
        ok: false,
        error: "Debes indicar fechas válidas (YYYY-MM-DD) para el rango personalizado",
      };
    }
    if (startDate > endDate) {
      return {
        ok: false,
        error: "La fecha inicial no puede ser posterior a la fecha final",
      };
    }
  }

  const rawGranularity =
    typeof req.query.granularity === "string" && req.query.granularity.trim()
      ? req.query.granularity.trim().toLowerCase()
      : "day";
  if (!ALLOWED_GRANULARITIES.has(rawGranularity as SalesGranularity)) {
    return { ok: false, error: "Agrupación temporal no válida (day, week, month)" };
  }

  const rawOrigin =
    typeof req.query.origin === "string" && req.query.origin.trim()
      ? req.query.origin.trim().toUpperCase()
      : "ALL";
  if (!ALLOWED_ORIGINS.has(rawOrigin as SalesOriginFilter)) {
    return { ok: false, error: "Origen de pedido no válido" };
  }

  let currency: string | null = null;
  if (typeof req.query.currency === "string" && req.query.currency.trim()) {
    const upper = req.query.currency.trim().toUpperCase();
    if (upper === "ALL") {
      currency = null;
    } else if (upper === UNSPECIFIED_CURRENCY_KEY) {
      currency = UNSPECIFIED_CURRENCY_KEY;
    } else {
      const normalized = normalizeCurrencyCode(upper);
      if (!normalized) {
        return { ok: false, error: "Código de moneda ISO no válido" };
      }
      currency = normalized;
    }
  }

  return {
    ok: true,
    period,
    startDate,
    endDate,
    granularity: rawGranularity as SalesGranularity,
    origin: rawOrigin as SalesOriginFilter,
    currency,
  };
}

/**
 * GET /api/v1/sales/overview
 * Resumen comercial, serie temporal, desglose por origen y productos más vendidos.
 */
salesRouter.get("/overview", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  const access = await verifySalesAccess(req, res);
  if (!access) return;

  const parsed = parseCommonQueryParams(req);
  if (!parsed.ok) return sendError(res, 400, parsed.error);

  const rawTopSort =
    typeof req.query.topSort === "string" && req.query.topSort.trim()
      ? req.query.topSort.trim().toLowerCase()
      : "revenue";
  const topProductsSort: SalesTopProductsSort =
    rawTopSort === "units" ? "units" : "revenue";

  try {
    const { data: restaurant, error: restError } =
      await salesDb.getRestaurantMeta(access.restaurantId);
    if (restError) throw restError;

    const timezone = safeTimezone(restaurant?.timezone);
    const restaurantCurrency = normalizeCurrencyCode(restaurant?.currency);
    const window = resolveDateWindow({
      period: parsed.period,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      timezone,
    });

    const { data: rows, error: ordersError } =
      await salesDb.fetchCompletedOrdersInWindow(
        access.restaurantId,
        window.dbQueryStartIso,
        window.dbQueryEndIso,
      );
    if (ordersError) throw ordersError;

    const overview = buildSalesOverview({
      allRows: rows,
      restaurantCurrency,
      timezone,
      window,
      granularity: parsed.granularity,
      origin: parsed.origin,
      selectedCurrency: parsed.currency,
      topProductsSort,
    });

    return res.json({ success: true, data: overview });
  } catch (error) {
    console.error("Error obteniendo resumen de ventas:", error);
    return sendError(res, 500, "No se pudo cargar el resumen de ventas");
  }
});

/**
 * GET /api/v1/sales/export
 * Exportación CSV del historial filtrado (sin límite de paginación, sin mezclar monedas).
 */
salesRouter.get("/export", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  const access = await verifySalesAccess(req, res);
  if (!access) return;

  const parsed = parseCommonQueryParams(req);
  if (!parsed.ok) return sendError(res, 400, parsed.error);

  const search = typeof req.query.search === "string" ? req.query.search.slice(0, 100) : "";
  const rawSortBy =
    typeof req.query.sortBy === "string" ? req.query.sortBy.trim().toLowerCase() : "date";
  const rawSortDir =
    typeof req.query.sortDir === "string" ? req.query.sortDir.trim().toLowerCase() : "desc";

  const sortBy: SalesSortBy = ALLOWED_SORT_BY.has(rawSortBy as SalesSortBy)
    ? (rawSortBy as SalesSortBy)
    : "date";
  const sortDir: SalesSortDir = ALLOWED_SORT_DIR.has(rawSortDir as SalesSortDir)
    ? (rawSortDir as SalesSortDir)
    : "desc";

  try {
    const { data: restaurant, error: restError } =
      await salesDb.getRestaurantMeta(access.restaurantId);
    if (restError) throw restError;

    const timezone = safeTimezone(restaurant?.timezone);
    const window = resolveDateWindow({
      period: parsed.period,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      timezone,
    });

    const { data: rows, error: ordersError } =
      await salesDb.fetchCompletedOrdersInWindow(
        access.restaurantId,
        window.dbQueryStartIso,
        window.dbQueryEndIso,
      );
    if (ordersError) throw ordersError;

    const result = filterAndPaginateSales({
      allRows: rows,
      timezone,
      window,
      origin: parsed.origin,
      currency: parsed.currency,
      search,
      sortBy,
      sortDir,
      page: 1,
      pageSize: MAX_EXPORT_ROWS,
    });

    // No mezclar monedas diferentes en una exportación CSV
    const currenciesInExport = Array.from(
      new Set(result.filteredAll.map((s) => s.currencyKey)),
    );
    if (currenciesInExport.length > 1) {
      return sendError(
        res,
        409,
        "Los resultados contienen varias monedas. Selecciona una moneda específica antes de exportar el CSV.",
      );
    }

    const csv = buildSalesCsv(result.filteredAll, timezone);
    const currencySuffix =
      currenciesInExport.length === 1 ? `_${currenciesInExport[0]}` : "";
    const fileName = `ventas_${window.startDate}_${window.endDate}${currencySuffix}.csv`;

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    return res.status(200).send(csv);
  } catch (error) {
    console.error("Error exportando CSV de ventas:", error);
    return sendError(res, 500, "No se pudo exportar el historial de ventas");
  }
});

/**
 * GET /api/v1/sales
 * Historial paginado y filtrable de ventas realizadas (pedidos COMPLETED).
 */
salesRouter.get("/", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  const access = await verifySalesAccess(req, res);
  if (!access) return;

  const parsed = parseCommonQueryParams(req);
  if (!parsed.ok) return sendError(res, 400, parsed.error);

  const pageParam = Number(req.query.page ?? 1);
  const pageSizeParam = Number(req.query.pageSize ?? 15);
  const page = Number.isFinite(pageParam) ? Math.max(1, Math.trunc(pageParam)) : 1;
  const pageSize = Number.isFinite(pageSizeParam)
    ? Math.max(1, Math.min(Math.trunc(pageSizeParam), 50))
    : 15;

  const search = typeof req.query.search === "string" ? req.query.search.slice(0, 100) : "";
  const rawSortBy =
    typeof req.query.sortBy === "string" ? req.query.sortBy.trim().toLowerCase() : "date";
  const rawSortDir =
    typeof req.query.sortDir === "string" ? req.query.sortDir.trim().toLowerCase() : "desc";

  if (!ALLOWED_SORT_BY.has(rawSortBy as SalesSortBy)) {
    return sendError(res, 400, "Campo de ordenamiento no válido");
  }
  if (!ALLOWED_SORT_DIR.has(rawSortDir as SalesSortDir)) {
    return sendError(res, 400, "Dirección de ordenamiento no válida");
  }

  try {
    const { data: restaurant, error: restError } =
      await salesDb.getRestaurantMeta(access.restaurantId);
    if (restError) throw restError;

    const timezone = safeTimezone(restaurant?.timezone);
    const window = resolveDateWindow({
      period: parsed.period,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      timezone,
    });

    const { data: rows, error: ordersError } =
      await salesDb.fetchCompletedOrdersInWindow(
        access.restaurantId,
        window.dbQueryStartIso,
        window.dbQueryEndIso,
      );
    if (ordersError) throw ordersError;

    const listed = filterAndPaginateSales({
      allRows: rows,
      timezone,
      window,
      origin: parsed.origin,
      currency: parsed.currency,
      search,
      sortBy: rawSortBy as SalesSortBy,
      sortDir: rawSortDir as SalesSortDir,
      page,
      pageSize,
    });

    return res.json({
      success: true,
      data: listed.data,
      pagination: listed.pagination,
      availableCurrencies: listed.availableCurrencies,
    });
  } catch (error) {
    console.error("Error listando historial de ventas:", error);
    return sendError(res, 500, "No se pudo cargar el historial de ventas");
  }
});

/**
 * GET /api/v1/sales/:id
 * Detalle individual histórico (solo lectura) de una venta completada.
 */
salesRouter.get("/:id", async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  const access = await verifySalesAccess(req, res);
  if (!access) return;

  const saleId = req.params.id;
  if (!UUID_PATTERN.test(saleId)) {
    return sendError(res, 400, "Identificador de venta no válido");
  }

  try {
    const [restaurantResult, orderResult] = await Promise.all([
      salesDb.getRestaurantMeta(access.restaurantId),
      salesDb.fetchCompletedOrderById(access.restaurantId, saleId),
    ]);

    if (restaurantResult.error) throw restaurantResult.error;
    if (orderResult.error) throw orderResult.error;

    if (!orderResult.data) {
      return sendError(res, 404, "Venta no encontrada");
    }

    const timezone = safeTimezone(restaurantResult.data?.timezone);
    const detail = mapSaleDetail(orderResult.data, timezone);
    if (!detail) {
      return sendError(res, 404, "Venta no encontrada");
    }

    return res.json({ success: true, data: detail });
  } catch (error) {
    console.error("Error consultando detalle de venta:", error);
    return sendError(res, 500, "No se pudo consultar el detalle de la venta");
  }
});

