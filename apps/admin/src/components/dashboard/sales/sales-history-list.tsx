"use client";

import {
  AlertCircle,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  LoaderCircle,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  formatCurrency,
  UNSPECIFIED_CURRENCY_KEY,
  type SaleListItem,
  type SalesOriginFilter,
  type SalesSortBy,
  type SalesSortDir,
} from "@food360/types";

interface SalesHistoryListProps {
  sales: SaleListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  timezone: string;
  search: string;
  onSearchChange: (value: string) => void;
  origin: SalesOriginFilter;
  onOriginChange: (origin: SalesOriginFilter) => void;
  sortBy: SalesSortBy;
  sortDir: SalesSortDir;
  onSortChange: (sortBy: SalesSortBy, sortDir: SalesSortDir) => void;
  onPageChange: (page: number) => void;
  onSelectSale: (saleId: string) => void;
  onExportCsv: () => void;
  exporting: boolean;
  canExportWithoutCurrencyConflict: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

const ORIGIN_OPTIONS: Array<{ value: SalesOriginFilter; label: string }> = [
  { value: "ALL", label: "Todos los orígenes" },
  { value: "DINE_IN", label: "En local" },
  { value: "TAKEAWAY", label: "Para llevar" },
  { value: "DELIVERY", label: "Delivery" },
];

const SORT_OPTIONS: Array<{
  value: `${SalesSortBy}:${SalesSortDir}`;
  label: string;
}> = [
  { value: "date:desc", label: "Más recientes" },
  { value: "date:asc", label: "Más antiguas" },
  { value: "total:desc", label: "Mayor importe" },
  { value: "total:asc", label: "Menor importe" },
  { value: "items:desc", label: "Más unidades" },
  { value: "items:asc", label: "Menos unidades" },
];

function formatOriginLabel(origin: string, tableNumber: number | null): string {
  if (origin === "DINE_IN") {
    return tableNumber !== null ? `Mesa ${tableNumber}` : "En local";
  }
  if (origin === "TAKEAWAY") return "Para llevar";
  if (origin === "DELIVERY") return "Delivery";
  return origin;
}

function formatDateTime(iso: string, timezone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("es", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("es", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }
}

function formatSaleAmount(amount: number, currency: string | null): string {
  if (!currency || currency === UNSPECIFIED_CURRENCY_KEY) {
    return `${formatCurrency(amount, null)}`;
  }
  return formatCurrency(amount, currency);
}

function getSaleDisplayCode(sale: SaleListItem): string {
  return sale.publicOrderCode ?? `#${sale.id.slice(0, 8).toUpperCase()}`;
}

export function SalesHistoryList({
  sales,
  pagination,
  timezone,
  search,
  onSearchChange,
  origin,
  onOriginChange,
  sortBy,
  sortDir,
  onSortChange,
  onPageChange,
  onSelectSale,
  onExportCsv,
  exporting,
  canExportWithoutCurrencyConflict,
  loading,
  error,
  onRetry,
}: SalesHistoryListProps) {
  const sortValue = `${sortBy}:${sortDir}` as `${SalesSortBy}:${SalesSortDir}`;

  return (
    <section
      aria-label="Historial de ventas"
      className="rounded-xl border border-border bg-card"
    >
      {/* Cabecera y barra de herramientas */}
      <div className="space-y-3 border-b border-border/70 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-foreground sm:text-base">
              Historial de ventas
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
              {pagination.total}{" "}
              {pagination.total === 1
                ? "venta completada encontrada"
                : "ventas completadas encontradas"}
            </p>
          </div>

          <button
            type="button"
            onClick={onExportCsv}
            disabled={exporting || pagination.total === 0}
            title={
              !canExportWithoutCurrencyConflict
                ? "Selecciona una sola moneda antes de exportar para no mezclar divisas"
                : "Exportar todo el historial filtrado a CSV"
            }
            className="inline-flex cursor-pointer items-center justify-center gap-2 self-start rounded-lg border border-border bg-background px-3.5 py-2 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 sm:self-auto"
          >
            {exporting ? (
              <LoaderCircle
                className="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{exporting ? "Exportando..." : "Exportar CSV"}</span>
          </button>
        </div>

        {/* Controles de búsqueda, origen y orden */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
          <div className="relative sm:col-span-6 lg:col-span-6">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Buscar por código, cliente, teléfono o producto..."
              aria-label="Buscar ventas"
              className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-8 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {search && (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="sm:col-span-3 lg:col-span-3">
            <select
              value={origin}
              onChange={(e) =>
                onOriginChange(e.target.value as SalesOriginFilter)
              }
              aria-label="Filtrar por origen"
              className="h-9 w-full cursor-pointer rounded-lg border border-border bg-background px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {ORIGIN_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="relative sm:col-span-3 lg:col-span-3">
            <ArrowUpDown
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <select
              value={sortValue}
              onChange={(e) => {
                const [nextBy, nextDir] = e.target.value.split(":") as [
                  SalesSortBy,
                  SalesSortDir,
                ];
                onSortChange(nextBy, nextDir);
              }}
              aria-label="Ordenar ventas"
              className="h-9 w-full cursor-pointer rounded-lg border border-border bg-background pl-8 pr-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!canExportWithoutCurrencyConflict && pagination.total > 0 && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            Hay varias monedas en el resultado actual. Selecciona una moneda
            específica arriba para poder exportar el archivo CSV sin mezclar
            divisas.
          </p>
        )}
      </div>

      {/* Estado de error */}
      {error ? (
        <div className="flex flex-col items-center justify-center gap-3 p-8 text-center">
          <AlertCircle
            className="h-8 w-8 text-destructive"
            aria-hidden="true"
          />
          <div>
            <p className="text-sm font-semibold text-foreground">
              No se pudo cargar el historial de ventas
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reintentar
          </button>
        </div>
      ) : loading && sales.length === 0 ? (
        <div className="space-y-3 p-4 sm:p-5">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div
              key={idx}
              className="h-16 animate-pulse rounded-lg bg-muted/60"
            />
          ))}
        </div>
      ) : sales.length === 0 ? (
        <div className="p-8 text-center">
          <p className="text-sm font-semibold text-foreground">
            No se encontraron ventas con estos filtros
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Prueba cambiando el período, el origen, la moneda o limpiando la
            búsqueda. Solo se contabilizan pedidos completados.
          </p>
        </div>
      ) : (
        <>
          {/* Vista Mobile-first (tarjetas) */}
          <div className="divide-y divide-border/70 md:hidden">
            {sales.map((sale) => (
              <button
                key={sale.id}
                type="button"
                onClick={() => onSelectSale(sale.id)}
                className="flex w-full cursor-pointer flex-col gap-2.5 p-4 text-left transition-colors hover:bg-muted/40 active:bg-muted/60"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        {getSaleDisplayCode(sale)}
                      </span>
                      <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                        Completada
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {formatDateTime(sale.effectiveDate, timezone)}
                    </p>
                  </div>

                  <div className="shrink-0 text-right">
                    <p className="text-sm font-bold tabular-nums text-foreground">
                      {formatSaleAmount(sale.totalAmount, sale.currency)}
                    </p>
                    <p className="text-[10px] font-medium uppercase text-muted-foreground">
                      {sale.currency ?? "Sin moneda"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="truncate">
                    {sale.customerName ?? "Cliente sin nombre"}
                  </span>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-foreground">
                      {formatOriginLabel(sale.origin, sale.tableNumber)}
                    </span>
                    <span className="tabular-nums">
                      {sale.itemsCount}{" "}
                      {sale.itemsCount === 1 ? "prod." : "prods."}
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>

          {/* Vista Escritorio (tabla) */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border/70 bg-muted/30 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">Fecha</th>
                  <th className="px-4 py-3">Pedido</th>
                  <th className="px-4 py-3">Cliente</th>
                  <th className="px-4 py-3">Origen</th>
                  <th className="px-4 py-3 text-right">Productos</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3">Moneda</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {sales.map((sale) => (
                  <tr
                    key={sale.id}
                    onClick={() => onSelectSale(sale.id)}
                    className="cursor-pointer transition-colors hover:bg-muted/40"
                  >
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground tabular-nums">
                      <div>{formatDateTime(sale.effectiveDate, timezone)}</div>
                      {sale.dateBasis === "created_at" && (
                        <span className="text-[10px] text-muted-foreground/80">
                          Fecha de creación
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-foreground">
                      {getSaleDisplayCode(sale)}
                    </td>
                    <td className="max-w-[180px] truncate px-4 py-3 text-foreground">
                      {sale.customerName ?? (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="inline-flex rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-foreground">
                        {formatOriginLabel(sale.origin, sale.tableNumber)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-foreground">
                      {sale.itemsCount}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-foreground">
                      {formatSaleAmount(sale.totalAmount, sale.currency)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                        {sale.currency ?? "N/D"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <span className="inline-flex rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        Completada
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectSale(sale.id);
                        }}
                        aria-label={`Ver detalle de venta ${getSaleDisplayCode(sale)}`}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Ver</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Paginación */}
          {pagination.totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-4 py-3 text-xs text-muted-foreground sm:px-5">
              <span className="tabular-nums">
                Página{" "}
                <strong className="font-semibold text-foreground">
                  {pagination.page}
                </strong>{" "}
                de{" "}
                <strong className="font-semibold text-foreground">
                  {pagination.totalPages}
                </strong>
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={pagination.page <= 1 || loading}
                  onClick={() => onPageChange(pagination.page - 1)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Anterior</span>
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages || loading}
                  onClick={() => onPageChange(pagination.page + 1)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span>Siguiente</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

