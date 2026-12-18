import {
  normalizeCurrencyCode,
  UNSPECIFIED_CURRENCY_KEY,
  type SaleDetail,
  type SaleListItem,
  type SalesCurrencySummary,
  type SalesGranularity,
  type SalesListResponse,
  type SalesOriginBreakdown,
  type SalesOriginFilter,
  type SalesOverviewResponse,
  type SalesPeriodPreset,
  type SalesSortBy,
  type SalesSortDir,
  type SalesTimeSeriesPoint,
  type SalesTopProduct,
  type SalesTopProductsSort,
} from "@food360/types";

export interface RawSaleOrderItemRow {
  id: string;
  product_id: string | null;
  product_name: string | null;
  quantity: number | string;
  unit_price: number | string;
}

export interface RawSaleOrderRow {
  id: string;
  restaurant_id: string;
  public_order_code?: string | null;
  origin: string | null;
  status: string | null;
  total_amount: number | string;
  currency_snapshot?: string | null;
  payment_method?: string | null;
  payment_receipt_url?: string | null;
  customer_name_snapshot?: string | null;
  customer_phone_snapshot?: string | null;
  delivery_address?: string | null;
  delivery_instructions?: string | null;
  created_at: string;
  completed_at?: string | null;
  updated_at?: string | null;
  customers?:
    | { full_name?: string | null; phone?: string | null }
    | Array<{ full_name?: string | null; phone?: string | null }>
    | null;
  tables?:
    | { table_number?: number | null }
    | Array<{ table_number?: number | null }>
    | null;
  order_items?: RawSaleOrderItemRow[] | null;
}

export interface NormalizedSaleOrder {
  id: string;
  publicOrderCode: string | null;
  createdAt: string;
  completedAt: string | null;
  effectiveDate: string;
  effectiveDateKey: string;
  dateBasis: "completed_at" | "created_at";
  customerName: string | null;
  customerPhone: string | null;
  origin: "DINE_IN" | "TAKEAWAY" | "DELIVERY" | string;
  tableNumber: number | null;
  deliveryAddress: string | null;
  deliveryInstructions: string | null;
  currency: string | null;
  currencyKey: string;
  totalAmount: number;
  unitsSold: number;
  paymentMethod: string | null;
  paymentReceiptUrl: string | null;
  items: Array<{
    id: string;
    productId: string | null;
    productName: string;
    quantity: number;
    unitPrice: number;
    subtotal: number;
  }>;
}

export interface ResolvedDateWindow {
  period: SalesPeriodPreset;
  startDate: string; // YYYY-MM-DD in restaurant timezone
  endDate: string; // YYYY-MM-DD inclusive in restaurant timezone
  previousStartDate: string;
  previousEndDate: string;
  /** Wider UTC bounds (with +/- 2 days buffer) to safely filter DB rows before exact TZ bucketing */
  dbQueryStartIso: string;
  dbQueryEndIso: string;
}

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundPercent(value: number): number {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

function toSafeNumber(value: number | string | null | undefined): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function safeTimezone(value: string | null | undefined): string {
  if (!value || !value.trim()) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: value.trim() });
    return value.trim();
  } catch {
    return "UTC";
  }
}

export function formatDateKeyInTz(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function diffDaysInclusive(startKey: string, endKey: string): number {
  const [sy, sm, sd] = startKey.split("-").map(Number);
  const [ey, em, ed] = endKey.split("-").map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  return Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
}

function daysInMonth(year: number, monthIndexZero: number): number {
  return new Date(Date.UTC(year, monthIndexZero + 1, 0)).getUTCDate();
}

export function resolveDateWindow(params: {
  period: SalesPeriodPreset;
  startDate?: string | null;
  endDate?: string | null;
  timezone: string;
  now?: Date;
}): ResolvedDateWindow {
  const tz = safeTimezone(params.timezone);
  const now = params.now ?? new Date();
  const today = formatDateKeyInTz(now, tz);
  const [ty, tm] = today.split("-").map(Number);

  let startDate = today;
  let endDate = today;
  let previousStartDate = addDaysToDateKey(today, -1);
  let previousEndDate = addDaysToDateKey(today, -1);

  switch (params.period) {
    case "today": {
      startDate = today;
      endDate = today;
      previousStartDate = addDaysToDateKey(today, -1);
      previousEndDate = previousStartDate;
      break;
    }
    case "yesterday": {
      startDate = addDaysToDateKey(today, -1);
      endDate = startDate;
      previousStartDate = addDaysToDateKey(today, -2);
      previousEndDate = previousStartDate;
      break;
    }
    case "last_7_days": {
      startDate = addDaysToDateKey(today, -6);
      endDate = today;
      previousStartDate = addDaysToDateKey(startDate, -7);
      previousEndDate = addDaysToDateKey(startDate, -1);
      break;
    }
    case "last_30_days": {
      startDate = addDaysToDateKey(today, -29);
      endDate = today;
      previousStartDate = addDaysToDateKey(startDate, -30);
      previousEndDate = addDaysToDateKey(startDate, -1);
      break;
    }
    case "this_month": {
      startDate = `${ty}-${String(tm).padStart(2, "0")}-01`;
      endDate = today;
      const span = diffDaysInclusive(startDate, endDate);
      const prevMonthDate = new Date(Date.UTC(ty, tm - 2, 1));
      const py = prevMonthDate.getUTCFullYear();
      const pm = prevMonthDate.getUTCMonth() + 1;
      const prevMaxDay = Math.min(span, daysInMonth(py, pm - 1));
      previousStartDate = `${py}-${String(pm).padStart(2, "0")}-01`;
      previousEndDate = `${py}-${String(pm).padStart(2, "0")}-${String(prevMaxDay).padStart(2, "0")}`;
      break;
    }
    case "previous_month": {
      const prevMonthDate = new Date(Date.UTC(ty, tm - 2, 1));
      const py = prevMonthDate.getUTCFullYear();
      const pm = prevMonthDate.getUTCMonth() + 1;
      startDate = `${py}-${String(pm).padStart(2, "0")}-01`;
      endDate = `${py}-${String(pm).padStart(2, "0")}-${String(daysInMonth(py, pm - 1)).padStart(2, "0")}`;

      const prevPrevDate = new Date(Date.UTC(py, pm - 2, 1));
      const ppy = prevPrevDate.getUTCFullYear();
      const ppm = prevPrevDate.getUTCMonth() + 1;
      previousStartDate = `${ppy}-${String(ppm).padStart(2, "0")}-01`;
      previousEndDate = `${ppy}-${String(ppm).padStart(2, "0")}-${String(daysInMonth(ppy, ppm - 1)).padStart(2, "0")}`;
      break;
    }
    case "custom": {
      const validStart =
        params.startDate && DATE_KEY_PATTERN.test(params.startDate)
          ? params.startDate
          : addDaysToDateKey(today, -29);
      const validEnd =
        params.endDate && DATE_KEY_PATTERN.test(params.endDate)
          ? params.endDate
          : today;
      startDate = validStart <= validEnd ? validStart : validEnd;
      endDate = validStart <= validEnd ? validEnd : validStart;

      const span = diffDaysInclusive(startDate, endDate);
      previousEndDate = addDaysToDateKey(startDate, -1);
      previousStartDate = addDaysToDateKey(startDate, -span);
      break;
    }
  }

  // Buffer +/- 2 days in UTC so timezone offsets never clip boundary sales
  const earliestKey =
    previousStartDate < startDate ? previousStartDate : startDate;
  const dbQueryStartIso = `${addDaysToDateKey(earliestKey, -2)}T00:00:00.000Z`;
  const dbQueryEndIso = `${addDaysToDateKey(endDate, 2)}T23:59:59.999Z`;

  return {
    period: params.period,
    startDate,
    endDate,
    previousStartDate,
    previousEndDate,
    dbQueryStartIso,
    dbQueryEndIso,
  };
}

function pickFirst<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

/**
 * Normalizes raw order rows into completed sales only.
 * Enforces:
 * - Only status === 'COMPLETED' counts as a realized sale.
 * - Strict deduplication by order ID (never double-counted).
 * - Historical unit_price & product_name preserved from order_items.
 * - Historical currency_snapshot preserved (NULL -> UNSPECIFIED, never assumed/converted).
 */
export function normalizeCompletedSales(
  rows: RawSaleOrderRow[],
  timezone: string,
): NormalizedSaleOrder[] {
  const tz = safeTimezone(timezone);
  const seenIds = new Set<string>();
  const result: NormalizedSaleOrder[] = [];

  for (const row of rows) {
    if (!row?.id || seenIds.has(row.id)) continue;
    const status = (row.status ?? "").trim().toUpperCase();
    if (status !== "COMPLETED") continue;
    seenIds.add(row.id);

    const hasCompletedAt = Boolean(
      row.completed_at && !Number.isNaN(new Date(row.completed_at).getTime()),
    );
    const effectiveDate = hasCompletedAt ? row.completed_at! : row.created_at;
    const effectiveDt = new Date(effectiveDate);
    if (Number.isNaN(effectiveDt.getTime())) continue;

    const effectiveDateKey = formatDateKeyInTz(effectiveDt, tz);
    const customer = pickFirst(row.customers);
    const table = pickFirst(row.tables);

    const items = (row.order_items ?? []).map((item) => {
      const quantity = Math.max(0, Math.trunc(toSafeNumber(item.quantity)));
      const unitPrice = roundMoney(toSafeNumber(item.unit_price));
      return {
        id: item.id,
        productId: item.product_id ?? null,
        productName: item.product_name?.trim() || "Producto sin nombre",
        quantity,
        unitPrice,
        subtotal: roundMoney(quantity * unitPrice),
      };
    });

    const unitsSold = items.reduce((sum, item) => sum + item.quantity, 0);
    const currency = normalizeCurrencyCode(row.currency_snapshot);
    const currencyKey = currency ?? UNSPECIFIED_CURRENCY_KEY;
    const rawOrigin = (row.origin ?? "").trim().toUpperCase();

    result.push({
      id: row.id,
      publicOrderCode: row.public_order_code?.trim() || null,
      createdAt: row.created_at,
      completedAt: hasCompletedAt ? row.completed_at! : null,
      effectiveDate,
      effectiveDateKey,
      dateBasis: hasCompletedAt ? "completed_at" : "created_at",
      customerName:
        row.customer_name_snapshot?.trim() ||
        customer?.full_name?.trim() ||
        null,
      customerPhone:
        row.customer_phone_snapshot?.trim() || customer?.phone?.trim() || null,
      origin: rawOrigin || "DINE_IN",
      tableNumber:
        typeof table?.table_number === "number" ? table.table_number : null,
      deliveryAddress: row.delivery_address?.trim() || null,
      deliveryInstructions: row.delivery_instructions?.trim() || null,
      currency,
      currencyKey,
      totalAmount: roundMoney(toSafeNumber(row.total_amount)),
      unitsSold,
      paymentMethod: row.payment_method?.trim() || null,
      paymentReceiptUrl: row.payment_receipt_url?.trim() || null,
      items,
    });
  }

  return result;
}

function filterByOrigin(
  sales: NormalizedSaleOrder[],
  origin: SalesOriginFilter,
): NormalizedSaleOrder[] {
  if (origin === "ALL") return sales;
  return sales.filter((s) => s.origin === origin);
}

function getIsoWeekStart(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  return addDaysToDateKey(dateKey, diffToMonday);
}

function getBucketKey(dateKey: string, granularity: SalesGranularity): string {
  if (granularity === "month") return dateKey.slice(0, 7); // YYYY-MM
  if (granularity === "week") return getIsoWeekStart(dateKey); // Monday YYYY-MM-DD
  return dateKey; // YYYY-MM-DD
}

function formatBucketLabel(key: string, granularity: SalesGranularity): string {
  if (granularity === "month") {
    const [y, m] = key.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, 15));
    return new Intl.DateTimeFormat("es", {
      month: "short",
      year: "2-digit",
      timeZone: "UTC",
    }).format(dt);
  }
  const [y, m, d] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (granularity === "week") {
    const endKey = addDaysToDateKey(key, 6);
    const [, em, ed] = endKey.split("-").map(Number);
    return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}–${String(ed).padStart(2, "0")}/${String(em).padStart(2, "0")}`;
  }
  return new Intl.DateTimeFormat("es", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  }).format(dt);
}

function enumerateBucketKeys(
  startKey: string,
  endKey: string,
  granularity: SalesGranularity,
): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  let cursor = startKey;
  let guard = 0;
  while (cursor <= endKey && guard < 1500) {
    guard += 1;
    const bucket = getBucketKey(cursor, granularity);
    if (!seen.has(bucket)) {
      seen.add(bucket);
      keys.push(bucket);
    }
    cursor = addDaysToDateKey(cursor, 1);
  }
  return keys;
}

function computeDeltaPercent(current: number, previous: number): number | null {
  if (previous <= 0) {
    return current > 0 ? 100 : null;
  }
  return roundPercent(((current - previous) / previous) * 100);
}

export function buildSalesOverview(params: {
  allRows: RawSaleOrderRow[];
  restaurantCurrency: string | null;
  timezone: string;
  window: ResolvedDateWindow;
  granularity: SalesGranularity;
  origin: SalesOriginFilter;
  selectedCurrency: string | null;
  topProductsSort: SalesTopProductsSort;
  topProductsLimit?: number;
}): SalesOverviewResponse {
  const normalizedAll = filterByOrigin(
    normalizeCompletedSales(params.allRows, params.timezone),
    params.origin,
  );

  const inCurrent = normalizedAll.filter(
    (s) =>
      s.effectiveDateKey >= params.window.startDate &&
      s.effectiveDateKey <= params.window.endDate,
  );
  const inPrevious = normalizedAll.filter(
    (s) =>
      s.effectiveDateKey >= params.window.previousStartDate &&
      s.effectiveDateKey <= params.window.previousEndDate,
  );

  const hasLegacyWithoutCompletedAt = inCurrent.some(
    (s) => s.completedAt === null,
  );
  const hasLegacyWithoutCurrency = inCurrent.some((s) => s.currency === null);

  // Totals grouped strictly by currency (never summing distinct currencies together)
  const currencyMap = new Map<string, SalesCurrencySummary>();
  for (const sale of inCurrent) {
    const existing = currencyMap.get(sale.currencyKey) ?? {
      currency: sale.currencyKey,
      isUnspecified: sale.currency === null,
      revenue: 0,
      salesCount: 0,
      averageTicket: 0,
      unitsSold: 0,
    };
    existing.revenue = roundMoney(existing.revenue + sale.totalAmount);
    existing.salesCount += 1;
    existing.unitsSold += sale.unitsSold;
    existing.averageTicket =
      existing.salesCount > 0
        ? roundMoney(existing.revenue / existing.salesCount)
        : 0;
    currencyMap.set(sale.currencyKey, existing);
  }

  const totalsByCurrency = Array.from(currencyMap.values()).sort(
    (a, b) => b.salesCount - a.salesCount || b.revenue - a.revenue,
  );

  const availableCurrencies = totalsByCurrency.map((item) => item.currency);
  const hasMixedCurrencies = availableCurrencies.length > 1;

  // Determine effective currency for KPIs, chart, origin breakdown, and top products
  const normalizedRequestedCurrency =
    params.selectedCurrency === UNSPECIFIED_CURRENCY_KEY
      ? UNSPECIFIED_CURRENCY_KEY
      : normalizeCurrencyCode(params.selectedCurrency);

  const effectiveCurrency: string | null =
    normalizedRequestedCurrency ??
    (availableCurrencies.length === 1
      ? availableCurrencies[0]
      : params.restaurantCurrency &&
          availableCurrencies.includes(params.restaurantCurrency)
        ? params.restaurantCurrency
        : availableCurrencies[0] ?? params.restaurantCurrency ?? null);

  const scopedCurrent = effectiveCurrency
    ? inCurrent.filter((s) => s.currencyKey === effectiveCurrency)
    : [];
  const scopedPrevious = effectiveCurrency
    ? inPrevious.filter((s) => s.currencyKey === effectiveCurrency)
    : [];

  const revenue = roundMoney(
    scopedCurrent.reduce((sum, s) => sum + s.totalAmount, 0),
  );
  const salesCount = scopedCurrent.length;
  const unitsSold = scopedCurrent.reduce((sum, s) => sum + s.unitsSold, 0);
  const averageTicket =
    salesCount > 0 ? roundMoney(revenue / salesCount) : 0;

  const prevRevenue = roundMoney(
    scopedPrevious.reduce((sum, s) => sum + s.totalAmount, 0),
  );
  const prevSalesCount = scopedPrevious.length;
  const prevUnitsSold = scopedPrevious.reduce((sum, s) => sum + s.unitsSold, 0);
  const prevAverageTicket =
    prevSalesCount > 0 ? roundMoney(prevRevenue / prevSalesCount) : 0;

  // Time series (current + aligned previous buckets)
  const currentBuckets = enumerateBucketKeys(
    params.window.startDate,
    params.window.endDate,
    params.granularity,
  );
  const previousBuckets = enumerateBucketKeys(
    params.window.previousStartDate,
    params.window.previousEndDate,
    params.granularity,
  );

  const currentMap = new Map<
    string,
    { revenue: number; salesCount: number; unitsSold: number }
  >(
    currentBuckets.map((k) => [k, { revenue: 0, salesCount: 0, unitsSold: 0 }]),
  );
  for (const sale of scopedCurrent) {
    const bucket = getBucketKey(sale.effectiveDateKey, params.granularity);
    const entry = currentMap.get(bucket) ?? {
      revenue: 0,
      salesCount: 0,
      unitsSold: 0,
    };
    entry.revenue = roundMoney(entry.revenue + sale.totalAmount);
    entry.salesCount += 1;
    entry.unitsSold += sale.unitsSold;
    currentMap.set(bucket, entry);
  }

  const prevMap = new Map<string, number>(previousBuckets.map((k) => [k, 0]));
  for (const sale of scopedPrevious) {
    const bucket = getBucketKey(sale.effectiveDateKey, params.granularity);
    prevMap.set(bucket, roundMoney((prevMap.get(bucket) ?? 0) + sale.totalAmount));
  }

  const series: SalesTimeSeriesPoint[] = currentBuckets.map((key, idx) => {
    const entry = currentMap.get(key) ?? {
      revenue: 0,
      salesCount: 0,
      unitsSold: 0,
    };
    const alignedPrevKey = previousBuckets[idx];
    return {
      key,
      label: formatBucketLabel(key, params.granularity),
      revenue: entry.revenue,
      salesCount: entry.salesCount,
      unitsSold: entry.unitsSold,
      previousRevenue:
        alignedPrevKey !== undefined ? (prevMap.get(alignedPrevKey) ?? 0) : null,
    };
  });

  // Origin breakdown
  const origins: Array<"DINE_IN" | "TAKEAWAY" | "DELIVERY"> = [
    "DINE_IN",
    "TAKEAWAY",
    "DELIVERY",
  ];
  const byOrigin: SalesOriginBreakdown[] = origins.map((origin) => {
    const matching = scopedCurrent.filter((s) => s.origin === origin);
    const origRevenue = roundMoney(
      matching.reduce((sum, s) => sum + s.totalAmount, 0),
    );
    const origUnits = matching.reduce((sum, s) => sum + s.unitsSold, 0);
    return {
      origin,
      salesCount: matching.length,
      revenue: origRevenue,
      unitsSold: origUnits,
      sharePercent:
        revenue > 0
          ? roundPercent((origRevenue / revenue) * 100)
          : salesCount > 0
            ? roundPercent((matching.length / salesCount) * 100)
            : 0,
    };
  });

  // Top products calculated strictly from historical order_items snapshots
  const productAgg = new Map<
    string,
    {
      productKey: string;
      productId: string | null;
      productName: string;
      unitsSold: number;
      revenue: number;
      orderIds: Set<string>;
    }
  >();

  let totalProductRevenue = 0;
  let totalProductUnits = 0;

  for (const sale of scopedCurrent) {
    for (const item of sale.items) {
      const key = item.productId ?? `name:${item.productName.toLowerCase()}`;
      const existing = productAgg.get(key) ?? {
        productKey: key,
        productId: item.productId,
        productName: item.productName,
        unitsSold: 0,
        revenue: 0,
        orderIds: new Set<string>(),
      };
      existing.unitsSold += item.quantity;
      existing.revenue = roundMoney(existing.revenue + item.subtotal);
      existing.orderIds.add(sale.id);
      productAgg.set(key, existing);

      totalProductRevenue = roundMoney(totalProductRevenue + item.subtotal);
      totalProductUnits += item.quantity;
    }
  }

  const topLimit = params.topProductsLimit ?? 15;
  const topProducts: SalesTopProduct[] = Array.from(productAgg.values())
    .sort((a, b) =>
      params.topProductsSort === "units"
        ? b.unitsSold - a.unitsSold || b.revenue - a.revenue
        : b.revenue - a.revenue || b.unitsSold - a.unitsSold,
    )
    .slice(0, topLimit)
    .map((entry) => ({
      productKey: entry.productKey,
      productId: entry.productId,
      productName: entry.productName,
      unitsSold: entry.unitsSold,
      revenue: entry.revenue,
      sharePercent:
        params.topProductsSort === "units"
          ? totalProductUnits > 0
            ? roundPercent((entry.unitsSold / totalProductUnits) * 100)
            : 0
          : totalProductRevenue > 0
            ? roundPercent((entry.revenue / totalProductRevenue) * 100)
            : 0,
      orderCount: entry.orderIds.size,
    }));

  return {
    meta: {
      restaurantCurrency: params.restaurantCurrency,
      timezone: safeTimezone(params.timezone),
      period: params.window.period,
      granularity: params.granularity,
      startDate: params.window.startDate,
      endDate: params.window.endDate,
      previousStartDate: params.window.previousStartDate,
      previousEndDate: params.window.previousEndDate,
      selectedCurrency: normalizedRequestedCurrency,
      effectiveCurrency,
      availableCurrencies,
      hasMixedCurrencies,
      hasLegacyWithoutCompletedAt,
      hasLegacyWithoutCurrency,
    },
    summary: {
      currency:
        effectiveCurrency === UNSPECIFIED_CURRENCY_KEY
          ? null
          : effectiveCurrency,
      isUnspecifiedCurrency: effectiveCurrency === UNSPECIFIED_CURRENCY_KEY,
      revenue,
      salesCount,
      averageTicket,
      unitsSold,
      comparison: {
        revenue: prevRevenue,
        salesCount: prevSalesCount,
        averageTicket: prevAverageTicket,
        unitsSold: prevUnitsSold,
        revenueDeltaPercent: computeDeltaPercent(revenue, prevRevenue),
        salesCountDeltaPercent: computeDeltaPercent(salesCount, prevSalesCount),
      },
    },
    totalsByCurrency,
    series,
    byOrigin,
    topProducts,
  };
}

export function filterAndPaginateSales(params: {
  allRows: RawSaleOrderRow[];
  timezone: string;
  window: ResolvedDateWindow;
  origin: SalesOriginFilter;
  currency: string | null;
  search: string;
  sortBy: SalesSortBy;
  sortDir: SalesSortDir;
  page: number;
  pageSize: number;
}): SalesListResponse & { filteredAll: NormalizedSaleOrder[] } {
  const normalized = normalizeCompletedSales(params.allRows, params.timezone);
  const inWindow = normalized.filter(
    (s) =>
      s.effectiveDateKey >= params.window.startDate &&
      s.effectiveDateKey <= params.window.endDate,
  );

  const originFiltered = filterByOrigin(inWindow, params.origin);
  const availableCurrencies = Array.from(
    new Set(originFiltered.map((s) => s.currencyKey)),
  );

  const requestedCurrency =
    params.currency === UNSPECIFIED_CURRENCY_KEY
      ? UNSPECIFIED_CURRENCY_KEY
      : normalizeCurrencyCode(params.currency);

  let filtered = requestedCurrency
    ? originFiltered.filter((s) => s.currencyKey === requestedCurrency)
    : originFiltered;

  const q = params.search.trim().toLowerCase();
  if (q) {
    filtered = filtered.filter((s) => {
      const code = (s.publicOrderCode ?? s.id).toLowerCase();
      const customer = (s.customerName ?? "").toLowerCase();
      const phone = (s.customerPhone ?? "").toLowerCase();
      const itemsMatch = s.items.some((i) =>
        i.productName.toLowerCase().includes(q),
      );
      return (
        code.includes(q) ||
        s.id.toLowerCase().includes(q) ||
        customer.includes(q) ||
        phone.includes(q) ||
        itemsMatch
      );
    });
  }

  const direction = params.sortDir === "asc" ? 1 : -1;
  filtered.sort((a, b) => {
    if (params.sortBy === "total") {
      return (a.totalAmount - b.totalAmount) * direction;
    }
    if (params.sortBy === "items") {
      return (a.unitsSold - b.unitsSold) * direction;
    }
    const ta = new Date(a.effectiveDate).getTime();
    const tb = new Date(b.effectiveDate).getTime();
    return (ta - tb) * direction;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / params.pageSize));
  const safePage = Math.min(Math.max(1, params.page), totalPages);
  const startIdx = (safePage - 1) * params.pageSize;
  const slice = filtered.slice(startIdx, startIdx + params.pageSize);

  const data: SaleListItem[] = slice.map((s) => ({
    id: s.id,
    publicOrderCode: s.publicOrderCode,
    createdAt: s.createdAt,
    completedAt: s.completedAt,
    effectiveDate: s.effectiveDate,
    dateBasis: s.dateBasis,
    customerName: s.customerName,
    customerPhone: s.customerPhone,
    origin: s.origin,
    tableNumber: s.tableNumber,
    itemsCount: s.unitsSold,
    totalAmount: s.totalAmount,
    currency: s.currency,
    commercialStatus: "COMPLETED",
    paymentMethod: s.paymentMethod,
  }));

  return {
    data,
    pagination: {
      page: safePage,
      pageSize: params.pageSize,
      total,
      totalPages,
    },
    availableCurrencies,
    filteredAll: filtered,
  };
}

export function mapSaleDetail(
  row: RawSaleOrderRow,
  timezone: string,
): SaleDetail | null {
  const list = normalizeCompletedSales([row], timezone);
  const sale = list[0];
  if (!sale) return null;

  return {
    id: sale.id,
    publicOrderCode: sale.publicOrderCode,
    createdAt: sale.createdAt,
    completedAt: sale.completedAt,
    effectiveDate: sale.effectiveDate,
    dateBasis: sale.dateBasis,
    customerName: sale.customerName,
    customerPhone: sale.customerPhone,
    origin: sale.origin,
    tableNumber: sale.tableNumber,
    deliveryAddress: sale.deliveryAddress,
    deliveryInstructions: sale.deliveryInstructions,
    currency: sale.currency,
    totalAmount: sale.totalAmount,
    unitsSold: sale.unitsSold,
    commercialStatus: "COMPLETED",
    paymentMethod: sale.paymentMethod,
    paymentReceiptUrl: sale.paymentReceiptUrl,
    items: sale.items,
  };
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? "");
  // Prevent CSV formula injection in Excel / Google Sheets
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function formatOriginEs(origin: string): string {
  if (origin === "DINE_IN") return "En local";
  if (origin === "TAKEAWAY") return "Para llevar";
  if (origin === "DELIVERY") return "Delivery";
  return origin;
}

export function buildSalesCsv(
  sales: NormalizedSaleOrder[],
  timezone: string,
): string {
  const tz = safeTimezone(timezone);
  const headers = [
    "Fecha efectiva",
    "Base de fecha",
    "Código de pedido",
    "ID interno",
    "Cliente",
    "Teléfono",
    "Origen",
    "Mesa",
    "Unidades",
    "Productos",
    "Total",
    "Moneda",
    "Método de pago",
    "Estado comercial",
  ];

  const dateFormatter = new Intl.DateTimeFormat("es-ES", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

  const lines = [headers.map(escapeCsvCell).join(",")];

  for (const sale of sales) {
    const dt = new Date(sale.effectiveDate);
    const formattedDate = Number.isNaN(dt.getTime())
      ? sale.effectiveDate
      : dateFormatter.format(dt);
    const productsSummary = sale.items
      .map((item) => `${item.quantity}x ${item.productName}`)
      .join(" | ");

    lines.push(
      [
        formattedDate,
        sale.dateBasis === "completed_at"
          ? "Finalización"
          : "Creación (histórico)",
        sale.publicOrderCode ?? sale.id.slice(0, 8).toUpperCase(),
        sale.id,
        sale.customerName ?? "Sin registrar",
        sale.customerPhone ?? "",
        formatOriginEs(sale.origin),
        sale.tableNumber ?? "",
        sale.unitsSold,
        productsSummary,
        sale.totalAmount.toFixed(2),
        sale.currency ?? "SIN_MONEDA",
        sale.paymentMethod ?? "",
        "Completada",
      ]
        .map(escapeCsvCell)
        .join(","),
    );
  }

  // UTF-8 BOM for proper accent handling in Excel on Windows
  return `\uFEFF${lines.join("\r\n")}`;
}

