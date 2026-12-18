"use client";

import { useMemo, useState } from "react";
import { BarChart3, GitCompareArrows } from "lucide-react";
import {
  formatCurrency,
  type SalesGranularity,
  type SalesTimeSeriesPoint,
} from "@food360/types";

interface SalesTimelineChartProps {
  series: SalesTimeSeriesPoint[];
  currency: string | null;
  isUnspecifiedCurrency: boolean;
  granularity: SalesGranularity;
  onGranularityChange: (granularity: SalesGranularity) => void;
  startDate: string;
  endDate: string;
  previousStartDate: string;
  previousEndDate: string;
  loading: boolean;
}

const GRANULARITY_OPTIONS: Array<{ value: SalesGranularity; label: string }> = [
  { value: "day", label: "Día" },
  { value: "week", label: "Semana" },
  { value: "month", label: "Mes" },
];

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

export function SalesTimelineChart({
  series,
  currency,
  isUnspecifiedCurrency,
  granularity,
  onGranularityChange,
  startDate,
  endDate,
  previousStartDate,
  previousEndDate,
  loading,
}: SalesTimelineChartProps) {
  const [showComparison, setShowComparison] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const hasComparisonData = useMemo(
    () =>
      series.some(
        (point) =>
          point.previousRevenue !== null && point.previousRevenue !== undefined,
      ),
    [series],
  );

  const defaultPoint = useMemo(() => {
    if (series.length === 0) return null;
    const lastWithRevenue = [...series]
      .reverse()
      .find((p) => p.revenue > 0 || (p.previousRevenue ?? 0) > 0);
    return lastWithRevenue ?? series[series.length - 1] ?? null;
  }, [series]);

  const activePoint = useMemo(() => {
    if (selectedKey) {
      const matched = series.find((p) => p.key === selectedKey);
      if (matched) return matched;
    }
    return defaultPoint;
  }, [series, selectedKey, defaultPoint]);

  const totalRevenue = useMemo(
    () => series.reduce((sum, p) => sum + p.revenue, 0),
    [series],
  );

  const hasAnyActivity = useMemo(
    () =>
      series.some(
        (p) =>
          p.revenue > 0 ||
          p.salesCount > 0 ||
          (showComparison && (p.previousRevenue ?? 0) > 0),
      ),
    [series, showComparison],
  );

  const maxBarValue = useMemo(() => {
    let maxVal = 0;
    for (const point of series) {
      if (point.revenue > maxVal) maxVal = point.revenue;
      if (
        showComparison &&
        point.previousRevenue !== null &&
        point.previousRevenue > maxVal
      ) {
        maxVal = point.previousRevenue;
      }
    }
    return Math.max(maxVal, 1);
  }, [series, showComparison]);

  const currencyLabel = isUnspecifiedCurrency
    ? "Sin moneda"
    : currency ?? "Sin configurar";

  return (
    <section
      aria-label="Evolución temporal de ventas"
      className="rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <BarChart3
              className="h-4 w-4 shrink-0 text-accent"
              aria-hidden="true"
            />
            <h2 className="text-sm font-semibold text-foreground sm:text-base">
              Evolución de ventas
            </h2>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {startDate && endDate
              ? `Período ${startDate} al ${endDate} · Moneda: ${currencyLabel}`
              : `Moneda: ${currencyLabel}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasComparisonData && (
            <button
              type="button"
              onClick={() => setShowComparison((prev) => !prev)}
              aria-pressed={showComparison}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                showComparison
                  ? "border-accent/40 bg-accent/10 text-accent"
                  : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Comparar</span>
            </button>
          )}

          <div
            role="group"
            aria-label="Agrupación temporal"
            className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5"
          >
            {GRANULARITY_OPTIONS.map((option) => {
              const active = granularity === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => onGranularityChange(option.value)}
                  aria-pressed={active}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Cinta de detalle del punto activo (táctil en móvil + hover en escritorio) */}
      {!loading && activePoint && hasAnyActivity && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-semibold text-foreground">
              {activePoint.label}
            </span>
            <span className="tabular-nums font-semibold text-accent">
              {formatMoney(
                activePoint.revenue,
                currency,
                isUnspecifiedCurrency,
              )}
            </span>
            <span className="tabular-nums text-muted-foreground">
              {activePoint.salesCount}{" "}
              {activePoint.salesCount === 1 ? "venta" : "ventas"}
            </span>
            <span className="tabular-nums text-muted-foreground">
              {activePoint.unitsSold}{" "}
              {activePoint.unitsSold === 1 ? "unidad" : "unidades"}
            </span>
          </div>

          {showComparison && activePoint.previousRevenue !== null && (
            <span className="tabular-nums text-[11px] text-muted-foreground">
              Período anterior:{" "}
              <strong className="font-medium text-foreground">
                {formatMoney(
                  activePoint.previousRevenue,
                  currency,
                  isUnspecifiedCurrency,
                )}
              </strong>
            </span>
          )}
        </div>
      )}

      {/* Cuerpo del gráfico */}
      <div className="mt-4">
        {loading && series.length === 0 ? (
          <div className="flex h-52 items-end gap-2 rounded-lg border border-border/50 bg-muted/20 p-4">
            {Array.from({ length: 7 }).map((_, i) => (
              <div
                key={i}
                className="flex h-full flex-1 flex-col items-center justify-end gap-2"
              >
                <div
                  className="w-full max-w-10 animate-pulse rounded-t-md bg-muted"
                  style={{ height: `${25 + ((i * 19) % 60)}%` }}
                />
                <div className="h-2.5 w-8 animate-pulse rounded bg-muted" />
              </div>
            ))}
          </div>
        ) : !hasAnyActivity ? (
          <div className="flex h-48 flex-col items-center justify-center rounded-lg border border-dashed border-border px-4 text-center">
            <p className="text-sm font-medium text-foreground">
              Sin ventas completadas en este rango
            </p>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              Cuando los pedidos pasen a estado completado dentro del período
              seleccionado, aparecerá su evolución aquí.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto pb-1">
            <div
              className="flex h-52 items-end gap-1.5 sm:gap-2"
              style={{
                minWidth:
                  series.length > 10 ? `${series.length * 42}px` : "100%",
              }}
            >
              {series.map((point) => {
                const currentHeight =
                  point.revenue > 0
                    ? Math.max((point.revenue / maxBarValue) * 100, 5)
                    : 2;
                const previousRevenue = point.previousRevenue ?? 0;
                const previousHeight =
                  previousRevenue > 0
                    ? Math.max((previousRevenue / maxBarValue) * 100, 4)
                    : 0;
                const isSelected = activePoint?.key === point.key;

                return (
                  <button
                    key={point.key}
                    type="button"
                    onClick={() => setSelectedKey(point.key)}
                    onMouseEnter={() => setSelectedKey(point.key)}
                    aria-label={`${point.label}: ${formatMoney(point.revenue, currency, isUnspecifiedCurrency)}, ${point.salesCount} ventas`}
                    className={`group flex h-full min-w-[30px] flex-1 cursor-pointer flex-col items-center justify-end gap-2 rounded-lg px-0.5 pt-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isSelected ? "bg-muted/50" : "hover:bg-muted/30"
                    }`}
                  >
                    <div className="flex w-full flex-1 items-end justify-center gap-0.5 sm:gap-1">
                      {showComparison && hasComparisonData && (
                        <div
                          className={`w-2 max-w-4 rounded-t-sm transition-all sm:w-3 ${
                            previousRevenue > 0
                              ? "bg-muted-foreground/30"
                              : "bg-transparent"
                          }`}
                          style={{ height: `${previousHeight}%` }}
                          aria-hidden="true"
                        />
                      )}
                      <div
                        className={`w-full max-w-8 rounded-t-md transition-all ${
                          point.revenue > 0
                            ? isSelected
                              ? "bg-accent"
                              : "bg-accent/80 group-hover:bg-accent"
                            : "bg-muted"
                        }`}
                        style={{ height: `${currentHeight}%` }}
                        aria-hidden="true"
                      />
                    </div>
                    <span
                      className={`max-w-full truncate text-[10px] tabular-nums ${
                        isSelected
                          ? "font-semibold text-foreground"
                          : "text-muted-foreground"
                      }`}
                    >
                      {point.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Leyenda y total acumulado de la serie */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3 text-[11px] text-muted-foreground">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-xs bg-accent"
              aria-hidden="true"
            />
            Período actual (
            <strong className="font-semibold text-foreground tabular-nums">
              {formatMoney(totalRevenue, currency, isUnspecifiedCurrency)}
            </strong>
            )
          </span>
          {showComparison && hasComparisonData && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-xs bg-muted-foreground/35"
                aria-hidden="true"
              />
              Período anterior ({previousStartDate} al {previousEndDate})
            </span>
          )}
        </div>
        <span>Toca o selecciona una barra para ver el detalle.</span>
      </div>
    </section>
  );
}
