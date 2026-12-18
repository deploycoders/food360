"use client";

import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Package,
  ReceiptText,
  ShoppingBag,
  Wallet,
} from "lucide-react";
import {
  formatCurrency,
  UNSPECIFIED_CURRENCY_KEY,
  type SalesOverviewResponse,
} from "@food360/types";

interface SalesSummaryCardsProps {
  overview: SalesOverviewResponse | null;
  loading: boolean;
  onSelectCurrency: (currencyKey: string) => void;
}

function formatMoneySafe(amount: number, currency: string | null, isUnspecified: boolean): string {
  if (isUnspecified || !currency) {
    return `${formatCurrency(amount, null)} (sin moneda)`;
  }
  return formatCurrency(amount, currency);
}

function DeltaBadge({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return null;
  const positive = value >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
        positive
          ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          : "bg-destructive/10 text-destructive"
      }`}
    >
      {positive ? (
        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
      ) : (
        <ArrowDownRight className="h-3 w-3" aria-hidden="true" />
      )}
      {positive ? "+" : ""}
      {value.toFixed(1)}%
    </span>
  );
}

export function SalesSummaryCards({
  overview,
  loading,
  onSelectCurrency,
}: SalesSummaryCardsProps) {
  if (loading && !overview) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div
            key={index}
            className="h-28 animate-pulse rounded-xl border border-border bg-card p-4"
          >
            <div className="h-3 w-24 rounded bg-muted" />
            <div className="mt-4 h-7 w-32 rounded bg-muted" />
            <div className="mt-3 h-3 w-20 rounded bg-muted" />
          </div>
        ))}
      </div>
    );
  }

  if (!overview) return null;

  const { summary, meta, totalsByCurrency } = overview;
  const activeCurrencyLabel = summary.isUnspecifiedCurrency
    ? "Sin moneda registrada"
    : summary.currency ?? "Sin configurar";

  const cards = [
    {
      label: "Ingresos del período",
      value: formatMoneySafe(
        summary.revenue,
        summary.currency,
        summary.isUnspecifiedCurrency,
      ),
      hint: `Moneda activa: ${activeCurrencyLabel}`,
      delta: summary.comparison?.revenueDeltaPercent,
      icon: Wallet,
    },
    {
      label: "Ventas realizadas",
      value: summary.salesCount.toLocaleString("es"),
      hint: "Solo pedidos completados",
      delta: summary.comparison?.salesCountDeltaPercent,
      icon: ShoppingBag,
    },
    {
      label: "Ticket promedio",
      value: formatMoneySafe(
        summary.averageTicket,
        summary.currency,
        summary.isUnspecifiedCurrency,
      ),
      hint:
        summary.comparison && summary.comparison.salesCount > 0
          ? `Período anterior: ${formatMoneySafe(summary.comparison.averageTicket, summary.currency, summary.isUnspecifiedCurrency)}`
          : "Promedio por venta completada",
      delta: null,
      icon: ReceiptText,
    },
    {
      label: "Unidades vendidas",
      value: summary.unitsSold.toLocaleString("es"),
      hint:
        summary.comparison && summary.comparison.unitsSold > 0
          ? `Período anterior: ${summary.comparison.unitsSold.toLocaleString("es")} uds.`
          : "Artículos totales entregados",
      delta: null,
      icon: Package,
    },
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-xl border border-border bg-card p-4 transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {card.label}
                </span>
                <div className="rounded-lg border border-border bg-muted/50 p-1.5 text-muted-foreground">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-2xl font-bold tracking-tight tabular-nums text-foreground">
                  {card.value}
                </p>
                <DeltaBadge value={card.delta} />
              </div>

              <p className="mt-1.5 truncate text-[11px] text-muted-foreground">
                {card.hint}
              </p>
            </div>
          );
        })}
      </div>

      {/* Desglose explícito por moneda cuando existen varias monedas en el período */}
      {meta.hasMixedCurrencies && totalsByCurrency.length > 1 && (
        <div
          role="status"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-foreground"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="font-semibold">
                Se detectaron ventas en varias monedas en este período (no se suman entre sí).
              </p>
              <p className="text-[11px] text-muted-foreground">
                Los indicadores y gráficos muestran únicamente{" "}
                <strong className="text-foreground">{activeCurrencyLabel}</strong>.
                Selecciona otra moneda para analizarla por separado:
              </p>
              <div className="flex flex-wrap gap-2">
                {totalsByCurrency.map((group) => {
                  const isActive = meta.effectiveCurrency === group.currency;
                  const label = group.isUnspecified
                    ? "Sin moneda"
                    : group.currency;
                  return (
                    <button
                      key={group.currency}
                      type="button"
                      onClick={() => onSelectCurrency(group.currency)}
                      className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                        isActive
                          ? "border-accent bg-accent/15 text-accent"
                          : "border-border bg-card text-foreground hover:bg-muted"
                      }`}
                    >
                      <span className="font-semibold">{label}:</span>
                      <span className="tabular-nums">
                        {formatMoneySafe(
                          group.revenue,
                          group.isUnspecified ? null : group.currency,
                          group.isUnspecified,
                        )}
                      </span>
                      <span className="text-muted-foreground">
                        ({group.salesCount})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Aviso transparente sobre registros históricos sin completed_at o sin snapshot */}
      {(meta.hasLegacyWithoutCompletedAt ||
        (meta.hasLegacyWithoutCurrency && !meta.hasMixedCurrencies)) && (
        <p className="text-[11px] text-muted-foreground">
          {meta.hasLegacyWithoutCompletedAt &&
            "Algunos pedidos históricos no registran fecha de cierre (completed_at) y se agrupan por su fecha de creación. "}
          {meta.hasLegacyWithoutCurrency &&
            meta.effectiveCurrency === UNSPECIFIED_CURRENCY_KEY &&
            "Mostrando ventas anteriores al snapshot de moneda."}
        </p>
      )}
    </div>
  );
}

