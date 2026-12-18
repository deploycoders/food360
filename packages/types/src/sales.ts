export type SalesPeriodPreset =
  | "today"
  | "yesterday"
  | "last_7_days"
  | "last_30_days"
  | "this_month"
  | "previous_month"
  | "custom";

export type SalesGranularity = "day" | "week" | "month";

export type SalesOriginFilter = "ALL" | "DINE_IN" | "TAKEAWAY" | "DELIVERY";

export type SalesSortBy = "date" | "total" | "items";

export type SalesSortDir = "asc" | "desc";

export type SalesTopProductsSort = "revenue" | "units";

/** Special currency key for legacy orders created before orders.currency_snapshot existed. */
export const UNSPECIFIED_CURRENCY_KEY = "UNSPECIFIED" as const;

export interface SalesCurrencySummary {
  currency: string;
  isUnspecified: boolean;
  revenue: number;
  salesCount: number;
  averageTicket: number;
  unitsSold: number;
}

export interface SalesPeriodComparison {
  revenue: number;
  salesCount: number;
  averageTicket: number;
  unitsSold: number;
  revenueDeltaPercent: number | null;
  salesCountDeltaPercent: number | null;
}

export interface SalesTimeSeriesPoint {
  key: string;
  label: string;
  revenue: number;
  salesCount: number;
  unitsSold: number;
  previousRevenue: number | null;
}

export interface SalesOriginBreakdown {
  origin: "DINE_IN" | "TAKEAWAY" | "DELIVERY";
  salesCount: number;
  revenue: number;
  unitsSold: number;
  sharePercent: number;
}

export interface SalesTopProduct {
  productKey: string;
  productId: string | null;
  productName: string;
  unitsSold: number;
  revenue: number;
  sharePercent: number;
  orderCount: number;
}

export interface SalesOverviewResponse {
  meta: {
    restaurantCurrency: string | null;
    timezone: string;
    period: SalesPeriodPreset;
    granularity: SalesGranularity;
    startDate: string;
    endDate: string;
    previousStartDate: string;
    previousEndDate: string;
    selectedCurrency: string | null;
    effectiveCurrency: string | null;
    availableCurrencies: string[];
    hasMixedCurrencies: boolean;
    hasLegacyWithoutCompletedAt: boolean;
    hasLegacyWithoutCurrency: boolean;
  };
  summary: {
    currency: string | null;
    isUnspecifiedCurrency: boolean;
    revenue: number;
    salesCount: number;
    averageTicket: number;
    unitsSold: number;
    comparison: SalesPeriodComparison | null;
  };
  totalsByCurrency: SalesCurrencySummary[];
  series: SalesTimeSeriesPoint[];
  byOrigin: SalesOriginBreakdown[];
  topProducts: SalesTopProduct[];
}

export interface SaleListItem {
  id: string;
  publicOrderCode: string | null;
  createdAt: string;
  completedAt: string | null;
  effectiveDate: string;
  dateBasis: "completed_at" | "created_at";
  customerName: string | null;
  customerPhone: string | null;
  origin: "DINE_IN" | "TAKEAWAY" | "DELIVERY" | string;
  tableNumber: number | null;
  itemsCount: number;
  totalAmount: number;
  currency: string | null;
  commercialStatus: "COMPLETED";
  paymentMethod: string | null;
}

export interface SalesListResponse {
  data: SaleListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  availableCurrencies: string[];
}

export interface SaleDetailItem {
  id: string;
  productId: string | null;
  productName: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface SaleDetail {
  id: string;
  publicOrderCode: string | null;
  createdAt: string;
  completedAt: string | null;
  effectiveDate: string;
  dateBasis: "completed_at" | "created_at";
  customerName: string | null;
  customerPhone: string | null;
  origin: "DINE_IN" | "TAKEAWAY" | "DELIVERY" | string;
  tableNumber: number | null;
  deliveryAddress: string | null;
  deliveryInstructions: string | null;
  currency: string | null;
  totalAmount: number;
  unitsSold: number;
  commercialStatus: "COMPLETED";
  paymentMethod: string | null;
  paymentReceiptUrl: string | null;
  items: SaleDetailItem[];
}

