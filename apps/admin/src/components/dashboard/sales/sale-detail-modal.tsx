"use client";

import { useEffect } from "react";
import {
  AlertCircle,
  CalendarClock,
  CreditCard,
  ExternalLink,
  LoaderCircle,
  MapPin,
  ReceiptText,
  User,
  X,
} from "lucide-react";
import { formatCurrency, type SaleDetail } from "@food360/types";

interface SaleDetailModalProps {
  open: boolean;
  sale: SaleDetail | null;
  loading: boolean;
  error: string | null;
  timezone: string;
  onClose: () => void;
}

function formatDateTime(iso: string | null, timezone: string): string {
  if (!iso) return "No registrada";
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

function formatMoney(amount: number, currency: string | null): string {
  if (!currency) {
    return `${formatCurrency(amount, null)} (sin moneda)`;
  }
  return formatCurrency(amount, currency);
}

function formatOriginLabel(origin: string): string {
  if (origin === "DINE_IN") return "En local / Mesa";
  if (origin === "TAKEAWAY") return "Para llevar";
  if (origin === "DELIVERY") return "Delivery";
  return origin;
}

function isSafeHttpUrl(url: string | null): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function SaleDetailModal({
  open,
  sale,
  loading,
  error,
  timezone,
  onClose,
}: SaleDetailModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const displayCode = sale
    ? sale.publicOrderCode ?? `#${sale.id.slice(0, 8).toUpperCase()}`
    : "Detalle de venta";

  const hasPaymentInfo = Boolean(
    sale && (sale.paymentMethod || isSafeHttpUrl(sale.paymentReceiptUrl)),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sale-detail-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl sm:max-w-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ReceiptText
                className="h-4 w-4 shrink-0 text-accent"
                aria-hidden="true"
              />
              <h2
                id="sale-detail-title"
                className="truncate text-base font-bold text-foreground sm:text-lg"
              >
                Venta {displayCode}
              </h2>
              {sale && (
                <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  Completada
                </span>
              )}
            </div>
            {sale && (
              <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                ID: {sale.id}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar detalle de venta"
            className="cursor-pointer rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Contenido */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-muted-foreground">
              <LoaderCircle className="h-6 w-6 animate-spin" />
              <p className="text-xs">Cargando detalle de la venta...</p>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
              <AlertCircle className="h-7 w-7 text-destructive" />
              <p className="text-sm font-semibold text-foreground">
                No se pudo abrir la venta
              </p>
              <p className="text-xs text-muted-foreground">{error}</p>
            </div>
          ) : sale ? (
            <>
              {/* Fechas */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-border/70 bg-background/60 p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Fecha de creación</span>
                  </div>
                  <p className="mt-1 text-xs font-semibold tabular-nums text-foreground">
                    {formatDateTime(sale.createdAt, timezone)}
                  </p>
                </div>

                <div className="rounded-xl border border-border/70 bg-background/60 p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                    <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Fecha de finalización</span>
                  </div>
                  {sale.completedAt ? (
                    <p className="mt-1 text-xs font-semibold tabular-nums text-foreground">
                      {formatDateTime(sale.completedAt, timezone)}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Sin fecha de cierre registrada (pedido histórico)
                    </p>
                  )}
                </div>
              </div>

              {/* Cliente y modalidad */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-border/70 bg-background/60 p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                    <User className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Cliente</span>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-foreground">
                    {sale.customerName ?? "No registrado"}
                  </p>
                  {sale.customerPhone && (
                    <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                      {sale.customerPhone}
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-border/70 bg-background/60 p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Origen del pedido</span>
                  </div>
                  <p className="mt-1 text-xs font-semibold text-foreground">
                    {formatOriginLabel(sale.origin)}
                    {sale.origin === "DINE_IN" && sale.tableNumber !== null
                      ? ` · Mesa ${sale.tableNumber}`
                      : ""}
                  </p>
                  {sale.deliveryAddress && (
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {sale.deliveryAddress}
                    </p>
                  )}
                  {sale.deliveryInstructions && (
                    <p className="mt-0.5 text-[11px] italic text-muted-foreground">
                      {sale.deliveryInstructions}
                    </p>
                  )}
                </div>
              </div>

              {/* Productos históricos */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Productos ({sale.unitsSold}{" "}
                  {sale.unitsSold === 1 ? "unidad" : "unidades"})
                </h3>
                <div className="mt-2 divide-y divide-border/70 overflow-hidden rounded-xl border border-border/70 bg-background/50">
                  {sale.items.length === 0 ? (
                    <p className="p-4 text-center text-xs text-muted-foreground">
                      Este pedido no tiene artículos detallados registrados.
                    </p>
                  ) : (
                    sale.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-foreground">
                            {item.productName}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                            {item.quantity} ×{" "}
                            {formatMoney(item.unitPrice, sale.currency)}
                          </p>
                        </div>
                        <p className="shrink-0 font-semibold tabular-nums text-foreground">
                          {formatMoney(item.subtotal, sale.currency)}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Resumen económico */}
              <div className="rounded-xl border border-border bg-muted/30 p-4">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Moneda de la venta</span>
                  <span className="font-mono font-semibold text-foreground">
                    {sale.currency ?? "Sin moneda registrada"}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline justify-between border-t border-border/70 pt-2.5">
                  <span className="text-sm font-semibold text-foreground">
                    Total final
                  </span>
                  <span className="text-lg font-bold tabular-nums text-foreground">
                    {formatMoney(sale.totalAmount, sale.currency)}
                  </span>
                </div>
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  Registro histórico de solo lectura. Los importes reflejan el
                  precio final guardado al momento del pedido.
                </p>
              </div>

              {/* Información de pago únicamente cuando existe */}
              {hasPaymentInfo && (
                <div className="rounded-xl border border-border/70 bg-background/60 p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                    <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Información de pago registrada</span>
                  </div>
                  {sale.paymentMethod && (
                    <p className="mt-1 text-xs font-semibold text-foreground">
                      Método: {sale.paymentMethod}
                    </p>
                  )}
                  {isSafeHttpUrl(sale.paymentReceiptUrl) && (
                    <a
                      href={sale.paymentReceiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                    >
                      <span>Ver comprobante adjunto</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Pie */}
        <div className="flex items-center justify-end border-t border-border/70 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg border border-border bg-background px-4 py-2 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}

