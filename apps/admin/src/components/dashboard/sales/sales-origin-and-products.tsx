"use client";

import { Award, Bike, ShoppingBag, Store } from "lucide-react";
import {
  formatCurrency,
  type SalesOriginBreakdown,
  type SalesTopProduct,
  type SalesTopProductsSort,
} from "@food360/types";

interface SalesOriginAndProductsProps {
  byOrigin: SalesOriginBreakdown[];
  topProducts: SalesTopProduct[];
  currency: string | null;
  isUnspecifiedCurrency: boolean;
  topSort: SalesTopProductsSort;
  onTopSortChange: (sort: SalesTopProductsSort) => void;
  loading: boolean;
}

const ORIGIN_META: Record<
  SalesOriginBreakdown["origin"],
  { label: string; icon: React.ElementType; barClass: string }
> = {
  DINE_IN: {
    label: "En local / Mesa",
    icon: Store,
    barClass: "bg-accent",
  },
  TAKEAWAY: {
    label: "Para llevar",
    icon: ShoppingBag,
    barClass: "bg-emerald-500",
  },
  DELIVERY: {
    label: "Delivery",
    icon: Bike,
    barClass: "bg-sky-500",
  },
};

function formatMoney(
  amount: number,
  currency: string | null,
  isUnspecified: boolean,
): string {
  if (isUnspecified || !currency) {
    return `${formatCurrency(amount, null)} (sin moneda)`;
  }
  return formatCurrency(amount, currency);
}

export function SalesOriginAndProducts({
  byOrigin,
  topProducts,
  currency,
  isUnspecifiedCurrency,
  topSort,
  onTopSortChange,
  loading,
}: SalesOriginAndProductsProps) {
  const hasOriginSales = byOrigin.some((item) => item.salesCount > 0);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Análisis por origen */}
      <section
        aria-label="Ventas por origen del pedido"
        className="rounded-xl border border-border bg-card p-4 sm:p-5 lg:col-span-5"
      >
        <div>
          <h2 className="text-sm font-semibold text-foreground sm:text-base">
            Ventas por origen
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Distribución de ingresos y volumen según modalidad de pedido.
          </p>
        </div>

        <div className="mt-4 space-y-4">
          {loading && byOrigin.length === 0 ? (
            Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="space-y-2">
                <div className="flex justify-between">
                  <div className="h-3.5 w-28 animate-pulse rounded bg-muted" />
                  <div className="h-3.5 w-20 animate-pulse rounded bg-muted" />
                </div>
                <div className="h-2 w-full animate-pulse rounded-full bg-muted" />
              </div>
            ))
          ) : !hasOriginSales ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              Sin ventas completadas para desglosar por origen.
            </div>
          ) : (
            byOrigin.map((entry) => {
              const meta = ORIGIN_META[entry.origin];
              const Icon = meta.icon;
              return (
                <div key={entry.origin} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <div className="rounded-md border border-border bg-muted/50 p-1.5 text-muted-foreground">
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-foreground">
                          {meta.label}
                        </p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {entry.salesCount}{" "}
                          {entry.salesCount === 1 ? "venta" : "ventas"} ·{" "}
                          {entry.unitsSold}{" "}
                          {entry.unitsSold === 1 ? "unidad" : "unidades"}
                        </p>
                      </div>
                    </div>

                    <div className="text-right">
                      <p className="text-xs font-semibold tabular-nums text-foreground">
                        {formatMoney(
                          entry.revenue,
                          currency,
                          isUnspecifiedCurrency,
                        )}
                      </p>
                      <p className="text-[11px] tabular-nums text-muted-foreground">
                        {entry.sharePercent.toFixed(1)}%
                      </p>
                    </div>
                  </div>

                  <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full rounded-full transition-all ${meta.barClass}`}
                      style={{
                        width: `${Math.min(100, Math.max(entry.sharePercent, entry.salesCount > 0 ? 2 : 0))}%`,
                      }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Productos más vendidos */}
      <section
        aria-label="Productos más vendidos"
        className="rounded-xl border border-border bg-card p-4 sm:p-5 lg:col-span-7"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-foreground sm:text-base">
                Productos más vendidos
              </h2>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Calculado con precios históricos registrados en cada pedido.
            </p>
          </div>

          <div
            role="group"
            aria-label="Ordenar productos más vendidos"
            className="inline-flex self-start rounded-lg border border-border bg-muted/40 p-0.5"
          >
            <button
              type="button"
              onClick={() => onTopSortChange("revenue")}
              aria-pressed={topSort === "revenue"}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${topSort === "revenue"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
                }`}
            >
              Por ingresos
            </button>
            <button
              type="button"
              onClick={() => onTopSortChange("units")}
              aria-pressed={topSort === "units"}
              className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${topSort === "units"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
                }`}
            >
              Por unidades
            </button>
          </div>
        </div>

        <div className="mt-4">
          {loading && topProducts.length === 0 ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-12 animate-pulse rounded-lg bg-muted/60"
                />
              ))}
            </div>
          ) : topProducts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              No hay productos vendidos en este período.
            </div>
          ) : (
            <div className="space-y-2.5">
              {topProducts.map((product, index) => (
                <div
                  key={product.productKey}
                  className="rounded-lg border border-border/70 bg-background/50 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-semibold tabular-nums text-muted-foreground">
                        {index + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-foreground sm:text-sm">
                          {product.productName}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          {product.unitsSold.toLocaleString("es")}{" "}
                          {product.unitsSold === 1 ? "unidad" : "unidades"} ·{" "}
                          {product.orderCount}{" "}
                          {product.orderCount === 1 ? "pedido" : "pedidos"}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <p className="text-xs font-semibold tabular-nums text-foreground sm:text-sm">
                        {formatMoney(
                          product.revenue,
                          currency,
                          isUnspecifiedCurrency,
                        )}
                      </p>
                      <p className="text-[11px] tabular-nums text-muted-foreground">
                        {product.sharePercent.toFixed(1)}% del total
                      </p>
                    </div>
                  </div>

                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-accent/85 transition-all"
                      style={{
                        width: `${Math.min(100, Math.max(product.sharePercent, 2))}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

