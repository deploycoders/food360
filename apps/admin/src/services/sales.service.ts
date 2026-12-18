import { apiFetch } from "@/lib/api-client";
import { createClient } from "@/lib/supabase/client";
import type {
  SaleDetail,
  SalesGranularity,
  SalesListResponse,
  SalesOriginFilter,
  SalesOverviewResponse,
  SalesPeriodPreset,
  SalesSortBy,
  SalesSortDir,
  SalesTopProductsSort,
} from "@food360/types";

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  error?: string;
}

export interface SalesCommonQuery {
  period: SalesPeriodPreset;
  startDate?: string;
  endDate?: string;
  origin?: SalesOriginFilter;
  currency?: string | null;
}

export interface SalesOverviewQuery extends SalesCommonQuery {
  granularity: SalesGranularity;
  topSort?: SalesTopProductsSort;
}

export interface SalesListQuery extends SalesCommonQuery {
  search?: string;
  sortBy?: SalesSortBy;
  sortDir?: SalesSortDir;
  page?: number;
  pageSize?: number;
}

function buildQueryString(params: Record<string, string | number | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      qs.set(key, String(value));
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : "";
}

export const salesService = {
  async getOverview(query: SalesOverviewQuery): Promise<SalesOverviewResponse> {
    const qs = buildQueryString({
      period: query.period,
      startDate: query.period === "custom" ? query.startDate : undefined,
      endDate: query.period === "custom" ? query.endDate : undefined,
      granularity: query.granularity,
      origin: query.origin && query.origin !== "ALL" ? query.origin : undefined,
      currency: query.currency ?? undefined,
      topSort: query.topSort ?? "revenue",
    });

    const response = await apiFetch<ApiEnvelope<SalesOverviewResponse>>(
      `/sales/overview${qs}`,
    );
    return response.data;
  },

  async listSales(query: SalesListQuery): Promise<SalesListResponse> {
    const qs = buildQueryString({
      period: query.period,
      startDate: query.period === "custom" ? query.startDate : undefined,
      endDate: query.period === "custom" ? query.endDate : undefined,
      origin: query.origin && query.origin !== "ALL" ? query.origin : undefined,
      currency: query.currency ?? undefined,
      search: query.search?.trim() || undefined,
      sortBy: query.sortBy ?? "date",
      sortDir: query.sortDir ?? "desc",
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 15,
    });

    const response = await apiFetch<SalesListResponse & { success: boolean }>(
      `/sales${qs}`,
    );
    return {
      data: response.data,
      pagination: response.pagination,
      availableCurrencies: response.availableCurrencies,
    };
  },

  async getSaleDetail(id: string): Promise<SaleDetail> {
    const response = await apiFetch<ApiEnvelope<SaleDetail>>(
      `/sales/${encodeURIComponent(id)}`,
    );
    return response.data;
  },

  async exportSalesCsv(
    query: Omit<SalesListQuery, "page" | "pageSize">,
  ): Promise<{ blob: Blob; fileName: string }> {
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL;
    if (!apiBaseUrl) {
      throw new Error("Falta configurar NEXT_PUBLIC_API_URL");
    }

    const supabase = createClient();
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    if (sessionError || !session?.access_token) {
      throw new Error("Debes iniciar sesión para exportar el historial de ventas");
    }

    const headers = new Headers();
    headers.set("Authorization", `Bearer ${session.access_token}`);
    try {
      const selectedRestaurantId = window.localStorage.getItem(
        "food360.currentRestaurantId",
      );
      if (selectedRestaurantId) {
        headers.set("X-Food360-Restaurant-Id", selectedRestaurantId);
      }
    } catch {
      // Fallback al restaurante activo por defecto del usuario en el servidor.
    }

    const qs = buildQueryString({
      period: query.period,
      startDate: query.period === "custom" ? query.startDate : undefined,
      endDate: query.period === "custom" ? query.endDate : undefined,
      origin: query.origin && query.origin !== "ALL" ? query.origin : undefined,
      currency: query.currency ?? undefined,
      search: query.search?.trim() || undefined,
      sortBy: query.sortBy ?? "date",
      sortDir: query.sortDir ?? "desc",
    });

    const response = await fetch(`${apiBaseUrl}/sales/export${qs}`, {
      method: "GET",
      headers,
      cache: "no-store",
    });

    if (!response.ok) {
      const errorBody = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      throw new Error(
        errorBody?.error ?? `No se pudo exportar el CSV (${response.status})`,
      );
    }

    const disposition = response.headers.get("content-disposition") ?? "";
    const match = disposition.match(/filename="([^"]+)"/i);
    const fileName = match?.[1] ?? "ventas_food360.csv";
    const blob = await response.blob();
    return { blob, fileName };
  },
};

