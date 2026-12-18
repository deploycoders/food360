"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Coins,
  Lock,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import {
  hasPermission,
  UNSPECIFIED_CURRENCY_KEY,
  type AppRole,
  type SaleDetail,
  type SalesGranularity,
  type SalesListResponse,
  type SalesOriginFilter,
  type SalesOverviewResponse,
  type SalesPeriodPreset,
  type SalesSortBy,
  type SalesSortDir,
  type SalesTopProductsSort,
} from "@food360/types";

import { useRestaurant } from "@/context/RestaurantContext";
import { salesService } from "@/services/sales.service";
import { SalesSummaryCards } from "@/components/dashboard/sales/sales-summary-cards";
import { SalesTimelineChart } from "@/components/dashboard/sales/sales-timeline-chart";
import { SalesOriginAndProducts } from "@/components/dashboard/sales/sales-origin-and-products";
import { SalesHistoryList } from "@/components/dashboard/sales/sales-history-list";
import { SaleDetailModal } from "@/components/dashboard/sales/sale-detail-modal";

const PERIOD_PRESETS: Array<{ value: SalesPeriodPreset; label: string }> = [
  { value: "today", label: "Hoy" },
  { value: "yesterday", label: "Ayer" },
  { value: "last_7_days", label: "Últimos 7 días" },
  { value: "last_30_days", label: "Últimos 30 días" },
  { value: "this_month", label: "Este mes" },
  { value: "previous_month", label: "Mes anterior" },
  { value: "custom", label: "Personalizado" },
];

const PAGE_SIZE = 15;

function getTodayDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getDateDaysAgo(days: number): string {
  const now = new Date();
  now.setDate(now.getDate() - days);
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export default function SalesPage() {
  const { restaurantId, role, loading: restaurantLoading } = useRestaurant();

  const canViewSales = role
    ? hasPermission(role as AppRole, "sales.view")
    : false;

  // Filtros compartidos
  const [period, setPeriod] = useState<SalesPeriodPreset>("last_7_days");
  const [customStartDate, setCustomStartDate] = useState<string>(() =>
    getDateDaysAgo(6),
  );
  const [customEndDate, setCustomEndDate] = useState<string>(() =>
    getTodayDateString(),
  );
  const [granularity, setGranularity] = useState<SalesGranularity>("day");
  const [origin, setOrigin] = useState<SalesOriginFilter>("ALL");
  const [selectedCurrency, setSelectedCurrency] = useState<string | null>(null);
  const [topSort, setTopSort] = useState<SalesTopProductsSort>("revenue");

  // Filtros exclusivos del historial
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sortBy, setSortBy] = useState<SalesSortBy>("date");
  const [sortDir, setSortDir] = useState<SalesSortDir>("desc");
  const [page, setPage] = useState(1);

  // Datos y estados de carga independientes
  const [overview, setOverview] = useState<SalesOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [history, setHistory] = useState<SalesListResponse>({
    data: [],
    pagination: { page: 1, pageSize: PAGE_SIZE, total: 0, totalPages: 1 },
    availableCurrencies: [],
  });
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Exportación CSV
  const [exporting, setExporting] = useState(false);

  // Modal de detalle de venta
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [activeSaleDetail, setActiveSaleDetail] = useState<SaleDetail | null>(
    null,
  );

  // Secuenciadores para descartar respuestas obsoletas
  const overviewSeqRef = useRef(0);
  const historySeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  // Debounce de búsqueda
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Reiniciar moneda seleccionada al cambiar de restaurante
  useEffect(() => {
    setSelectedCurrency(null);
    setPage(1);
    setDetailModalOpen(false);
    setActiveSaleDetail(null);
  }, [restaurantId]);

  const isCustomRangeInvalid =
    period === "custom" &&
    (!customStartDate || !customEndDate || customStartDate > customEndDate);

  const loadOverview = useCallback(async () => {
    if (!restaurantId || !canViewSales || isCustomRangeInvalid) return;
    const seq = ++overviewSeqRef.current;
    setOverviewLoading(true);
    setOverviewError(null);

    try {
      const data = await salesService.getOverview({
        period,
        startDate: period === "custom" ? customStartDate : undefined,
        endDate: period === "custom" ? customEndDate : undefined,
        granularity,
        origin,
        currency: selectedCurrency,
        topSort,
      });
      if (seq !== overviewSeqRef.current) return;
      setOverview(data);
    } catch (error) {
      if (seq !== overviewSeqRef.current) return;
      const message =
        error instanceof Error
          ? error.message
          : "No se pudo cargar el resumen de ventas.";
      setOverviewError(message);
    } finally {
      if (seq === overviewSeqRef.current) {
        setOverviewLoading(false);
      }
    }
  }, [
    restaurantId,
    canViewSales,
    isCustomRangeInvalid,
    period,
    customStartDate,
    customEndDate,
    granularity,
    origin,
    selectedCurrency,
    topSort,
  ]);

  const loadHistory = useCallback(async () => {
    if (!restaurantId || !canViewSales || isCustomRangeInvalid) return;
    const seq = ++historySeqRef.current;
    setHistoryLoading(true);
    setHistoryError(null);

    try {
      const response = await salesService.listSales({
        period,
        startDate: period === "custom" ? customStartDate : undefined,
        endDate: period === "custom" ? customEndDate : undefined,
        origin,
        currency: selectedCurrency,
        search: debouncedSearch,
        sortBy,
        sortDir,
        page,
        pageSize: PAGE_SIZE,
      });
      if (seq !== historySeqRef.current) return;
      setHistory(response);
    } catch (error) {
      if (seq !== historySeqRef.current) return;
      const message =
        error instanceof Error
          ? error.message
          : "No se pudo cargar el historial de ventas.";
      setHistoryError(message);
    } finally {
      if (seq === historySeqRef.current) {
        setHistoryLoading(false);
      }
    }
  }, [
    restaurantId,
    canViewSales,
    isCustomRangeInvalid,
    period,
    customStartDate,
    customEndDate,
    origin,
    selectedCurrency,
    debouncedSearch,
    sortBy,
    sortDir,
    page,
  ]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handlePeriodChange = (nextPeriod: SalesPeriodPreset) => {
    setPeriod(nextPeriod);
    setPage(1);
    if (nextPeriod === "last_30_days" || nextPeriod === "this_month" || nextPeriod === "previous_month") {
      setGranularity("day");
    }
  };

  const handleOriginChange = (nextOrigin: SalesOriginFilter) => {
    setOrigin(nextOrigin);
    setPage(1);
  };

  const handleCurrencyChange = (nextCurrency: string | null) => {
    setSelectedCurrency(nextCurrency);
    setPage(1);
  };

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    setPage(1);
  };

  const handleSortChange = (nextBy: SalesSortBy, nextDir: SalesSortDir) => {
    setSortBy(nextBy);
    setSortDir(nextDir);
    setPage(1);
  };

  const handleRefreshAll = () => {
    void loadOverview();
    void loadHistory();
  };

  const handleOpenSaleDetail = async (saleId: string) => {
    const seq = ++detailSeqRef.current;
    setDetailModalOpen(true);
    setDetailLoading(true);
    setDetailError(null);
    setActiveSaleDetail(null);

    try {
      const detail = await salesService.getSaleDetail(saleId);
      if (seq !== detailSeqRef.current) return;
      setActiveSaleDetail(detail);
    } catch (error) {
      if (seq !== detailSeqRef.current) return;
      const message =
        error instanceof Error
          ? error.message
          : "No se pudo cargar el detalle de la venta.";
      setDetailError(message);
    } finally {
      if (seq === detailSeqRef.current) {
        setDetailLoading(false);
      }
    }
  };

  const availableCurrencies = useMemo(() => {
    const set = new Set<string>();
    for (const c of overview?.meta.availableCurrencies ?? []) set.add(c);
    for (const c of history.availableCurrencies ?? []) set.add(c);
    return Array.from(set);
  }, [overview?.meta.availableCurrencies, history.availableCurrencies]);

  const canExportWithoutCurrencyConflict =
    availableCurrencies.length <= 1 || selectedCurrency !== null;

  const handleExportCsv = async () => {
    if (isCustomRangeInvalid) {
      toast.error("Selecciona un rango de fechas válido antes de exportar.");
      return;
    }

    if (!canExportWithoutCurrencyConflict) {
      toast.error(
        "Hay varias monedas en este período. Selecciona una moneda específica antes de exportar el CSV.",
      );
      return;
    }

    setExporting(true);
    try {
      const { blob, fileName } = await salesService.exportSalesCsv({
        period,
        startDate: period === "custom" ? customStartDate : undefined,
        endDate: period === "custom" ? customEndDate : undefined,
        origin,
        currency: selectedCurrency,
        search: debouncedSearch,
        sortBy,
        sortDir,
      });

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      toast.success("Historial de ventas exportado correctamente.");
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "No se pudo exportar el archivo CSV.";
      toast.error(message);
    } finally {
      setExporting(false);
    }
  };

  // Protección defensiva mientras carga el contexto o si el rol no tiene permiso
  if (!restaurantLoading && role && !canViewSales) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center rounded-2xl border border-border bg-card p-8 text-center">
        <div className="rounded-full bg-muted p-3 text-muted-foreground">
          <Lock className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-lg font-bold text-foreground">
          Acceso restringido a Ventas
        </h1>
        <p className="mt-1.5 max-w-md text-xs leading-5 text-muted-foreground">
          Tu rol actual no tiene permiso para consultar los reportes comerciales
          de ventas. Solicita acceso al propietario o administrador del
          restaurante.
        </p>
      </div>
    );
  }

  const effectiveTimezone = overview?.meta.timezone ?? "UTC";

  return (
    <div className="space-y-6 pb-8">
      {/* Encabezado */}
      <header className="flex flex-col gap-4 border-b border-border/60 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Ventas
            </h1>
            {overview?.meta.timezone && (
              <span className="inline-flex items-center rounded-full border border-border bg-muted/50 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                Zona horaria: {overview.meta.timezone}
              </span>
            )}
          </div>
          <p className="mt-1.5 max-w-2xl text-sm leading-6 text-muted-foreground">
            Control comercial de ingresos realizados, evolución por período,
            productos más vendidos e historial de pedidos completados.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={overviewLoading || historyLoading}
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${overviewLoading || historyLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Actualizar</span>
          </button>
        </div>
      </header>

      {/* Barra de filtros de período y moneda */}
      <section
        aria-label="Filtros de período y moneda"
        className="space-y-3 rounded-xl border border-border bg-card p-3.5 sm:p-4"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Presets de período (scroll horizontal suave en móvil) */}
          <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5">
            {PERIOD_PRESETS.map((preset) => {
              const active = period === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => handlePeriodChange(preset.value)}
                  aria-pressed={active}
                  className={`shrink-0 cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? "border-accent bg-accent text-accent-foreground shadow-sm"
                      : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Selector explícito de moneda cuando existen varias monedas */}
          {availableCurrencies.length > 1 && (
            <div className="flex shrink-0 items-center gap-2">
              <Coins
                className="h-4 w-4 text-muted-foreground"
                aria-hidden="true"
              />
              <select
                value={selectedCurrency ?? "ALL"}
                onChange={(e) =>
                  handleCurrencyChange(
                    e.target.value === "ALL" ? null : e.target.value,
                  )
                }
                aria-label="Filtrar por moneda"
                className="h-8 cursor-pointer rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="ALL">Todas (sin sumar entre sí)</option>
                {availableCurrencies.map((code) => (
                  <option key={code} value={code}>
                    {code === UNSPECIFIED_CURRENCY_KEY
                      ? "Sin moneda registrada"
                      : code}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Rango personalizado */}
        {period === "custom" && (
          <div className="flex flex-col gap-2.5 border-t border-border/60 pt-3 sm:flex-row sm:items-end">
            <div className="flex flex-1 flex-col gap-1">
              <label
                htmlFor="sales-start-date"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground"
              >
                <Calendar className="h-3 w-3" aria-hidden="true" />
                Desde
              </label>
              <input
                id="sales-start-date"
                type="date"
                value={customStartDate}
                max={customEndDate || undefined}
                onChange={(e) => {
                  setCustomStartDate(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-lg border border-border bg-background px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            <div className="flex flex-1 flex-col gap-1">
              <label
                htmlFor="sales-end-date"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground"
              >
                <Calendar className="h-3 w-3" aria-hidden="true" />
                Hasta
              </label>
              <input
                id="sales-end-date"
                type="date"
                value={customEndDate}
                min={customStartDate || undefined}
                onChange={(e) => {
                  setCustomEndDate(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-lg border border-border bg-background px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            {isCustomRangeInvalid && (
              <p className="text-xs text-destructive">
                La fecha inicial no puede ser mayor que la fecha final.
              </p>
            )}
          </div>
        )}
      </section>

      {/* Error de overview */}
      {overviewError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-xs text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{overviewError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="cursor-pointer rounded-md border border-destructive/30 bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            Reintentar
          </button>
        </div>
      )}

      {/* A. Resumen de indicadores */}
      <SalesSummaryCards
        overview={overview}
        loading={overviewLoading}
        onSelectCurrency={(currencyKey) => handleCurrencyChange(currencyKey)}
      />

      {/* B. Gráfico de ventas */}
      <SalesTimelineChart
        series={overview?.series ?? []}
        currency={overview?.summary.currency ?? null}
        isUnspecifiedCurrency={overview?.summary.isUnspecifiedCurrency ?? false}
        granularity={granularity}
        onGranularityChange={setGranularity}
        startDate={overview?.meta.startDate ?? ""}
        endDate={overview?.meta.endDate ?? ""}
        previousStartDate={overview?.meta.previousStartDate ?? ""}
        previousEndDate={overview?.meta.previousEndDate ?? ""}
        loading={overviewLoading}
      />

      {/* E + F. Análisis por origen y productos más vendidos */}
      <SalesOriginAndProducts
        byOrigin={overview?.byOrigin ?? []}
        topProducts={overview?.topProducts ?? []}
        currency={overview?.summary.currency ?? null}
        isUnspecifiedCurrency={overview?.summary.isUnspecifiedCurrency ?? false}
        topSort={topSort}
        onTopSortChange={setTopSort}
        loading={overviewLoading}
      />

      {/* C. Historial de ventas */}
      <SalesHistoryList
        sales={history.data}
        pagination={history.pagination}
        timezone={effectiveTimezone}
        search={searchInput}
        onSearchChange={handleSearchChange}
        origin={origin}
        onOriginChange={handleOriginChange}
        sortBy={sortBy}
        sortDir={sortDir}
        onSortChange={handleSortChange}
        onPageChange={setPage}
        onSelectSale={(saleId) => void handleOpenSaleDetail(saleId)}
        onExportCsv={() => void handleExportCsv()}
        exporting={exporting}
        canExportWithoutCurrencyConflict={canExportWithoutCurrencyConflict}
        loading={historyLoading}
        error={historyError}
        onRetry={() => void loadHistory()}
      />

      {/* D. Modal de detalle de venta (solo lectura) */}
      <SaleDetailModal
        open={detailModalOpen}
        sale={activeSaleDetail}
        loading={detailLoading}
        error={detailError}
        timezone={effectiveTimezone}
        onClose={() => setDetailModalOpen(false)}
      />
    </div>
  );
}

