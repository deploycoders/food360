"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock3,
  History,
  ReceiptText,
  RefreshCw,
  ShoppingBag,
} from "lucide-react";

import { useTenant } from "@/context/TenantContext";
import { getRestaurantPath } from "@/lib/restaurant-navigation";
import { formatCurrency, formatOriginLabel } from "@/lib/formatters";
import {
  readRecentOrders,
  readOrderReceipt,
  updateOrderReceiptStatus,
  type StoredOrderReceipt,
} from "@/lib/order-receipts";

const ACTIVE = [
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
  "READY",
  "SERVED",
] as const;

const LABELS: Record<StoredOrderReceipt["order"]["status"], string> = {
  PENDING: "Pedido recibido",
  CONFIRMED: "Pedido confirmado",
  IN_PROGRESS: "En preparación",
  READY: "Listo para entregar",
  SERVED: "Servido",
  COMPLETED: "Completado",
  CANCELLED: "Cancelado",
};

const isActiveStatus = (status: string) =>
  (ACTIVE as readonly string[]).includes(status);

function getStatusClasses(status: StoredOrderReceipt["order"]["status"]) {
  if (status === "COMPLETED") {
    return "border border-(--color-border) bg-(--color-bg-base) text-(--color-forest)";
  }

  if (status === "CANCELLED") {
    return "border border-(--color-border) bg-(--color-bg-base) text-(--color-text-muted)";
  }

  return "border border-(--color-border) bg-(--color-bg-base) text-(--color-accent-terracotta)";
}

function formatOrderDate(value: string) {
  return new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function OrderHistorySkeleton() {
  return (
    <div className="space-y-4" aria-label="Cargando pedidos">
      {[1, 2, 3].map((item) => (
        <div
          key={item}
          className="rounded-xl border border-(--color-border) bg-(--color-bg-surface) p-5"
        >
          <div className="flex items-center justify-between gap-4">
            <div className="h-5 w-32 animate-pulse rounded bg-(--color-bg-base)" />
            <div className="h-6 w-24 animate-pulse rounded-full bg-(--color-bg-base)" />
          </div>
          <div className="mt-4 h-3 w-48 animate-pulse rounded bg-(--color-bg-base)" />
          <div className="mt-5 h-10 w-full animate-pulse rounded-lg bg-(--color-bg-base)" />
        </div>
      ))}
    </div>
  );
}

export default function OrderHistoryPage({
  expectedRestaurantId,
}: {
  expectedRestaurantId?: string;
}) {
  const {
    restaurantPublicId,
    isReady,
    slug,
    currency,
    status: tenantStatus,
  } = useTenant();

  const reduceMotion = useReducedMotion();

  const [receipts, setReceipts] = useState<StoredOrderReceipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const menuHref = getRestaurantPath("/menu", slug);
  const cartHref = getRestaurantPath("/cart", slug);

  const active = receipts.filter(({ order }) => isActiveStatus(order.status));

  const previous = receipts.filter(
    ({ order }) => !isActiveStatus(order.status),
  );

  useEffect(() => {
    if (
      !isReady ||
      !restaurantPublicId ||
      (expectedRestaurantId && expectedRestaurantId !== restaurantPublicId)
    ) {
      if (tenantStatus === "missing") setLoading(false);
      return;
    }

    let cancelled = false;

    const loadOrders = async () => {
      setLoading(true);

      const local = readRecentOrders(restaurantPublicId)
        .map(({ code }) => readOrderReceipt(restaurantPublicId, code))
        .filter((receipt): receipt is StoredOrderReceipt => receipt !== null);

      if (!cancelled) setReceipts(local);

      const base = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, "");

      if (base) {
        await Promise.all(
          local.map(async (receipt) => {
            try {
              const response = await fetch(
                `${base}/public/orders/${encodeURIComponent(receipt.order.id)}/status`,
                {
                  headers: {
                    "x-order-tracking-token": receipt.order.trackingToken,
                  },
                  cache: "no-store",
                },
              );

              if (!response.ok) return;

              const body: unknown = await response.json();

              if (
                typeof body !== "object" ||
                body === null ||
                !("data" in body)
              ) {
                return;
              }

              const status = (body as { data?: { status?: unknown } }).data
                ?.status;

              if (
                typeof status !== "string" ||
                !Object.prototype.hasOwnProperty.call(LABELS, status)
              ) {
                return;
              }

              const nextStatus =
                status as StoredOrderReceipt["order"]["status"];

              const publicOrderCode = receipt.order.publicOrderCode;

              if (publicOrderCode) {
                updateOrderReceiptStatus(
                  restaurantPublicId,
                  publicOrderCode,
                  nextStatus,
                );
              }

              if (!cancelled) {
                setReceipts((current) =>
                  current.map((item) =>
                    item.order.id === receipt.order.id
                      ? {
                          ...item,
                          order: {
                            ...item.order,
                            status: nextStatus,
                          },
                        }
                      : item,
                  ),
                );
              }
            } catch {
              // Se conserva el último estado conocido.
            }
          }),
        );
      }

      if (!cancelled) {
        setLastUpdated(new Date());
        setLoading(false);
      }
    };

    void loadOrders();

    return () => {
      cancelled = true;
    };
  }, [
    expectedRestaurantId,
    isReady,
    restaurantPublicId,
    refreshVersion,
    tenantStatus,
  ]);

  const handleRefresh = () => {
    if (loading) return;
    setRefreshVersion((current) => current + 1);
  };

  const rows = (items: StoredOrderReceipt[]) => (
    <ul className="space-y-3">
      {items.map(({ order }, index) => {
        const publicOrderCode = order.publicOrderCode;

        if (!publicOrderCode) return null;

        const isActive = isActiveStatus(order.status);

        return (
          <motion.li
            key={order.id}
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: reduceMotion ? 0 : 0.3,
              delay: reduceMotion ? 0 : index * 0.055,
              ease: "easeOut",
            }}
            whileHover={reduceMotion ? undefined : { y: -2 }}
            className="group rounded-xl border border-(--color-border) bg-(--color-bg-surface) p-4 transition-colors duration-200 hover:border-(--color-accent-terracotta) sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[10px] font-semibold uppercase tracking-[0.15em] text-(--color-text-subtle)">
                  Número de pedido
                </span>

                <h3 className="mt-1 font-editorial-serif text-xl font-semibold tracking-tight text-(--color-text-primary)">
                  {publicOrderCode}
                </h3>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-semibold ${getStatusClasses(order.status)}`}
              >
                <span
                  className={`size-1.5 rounded-full ${order.status === "COMPLETED" ? "bg-(--color-forest)" : order.status === "CANCELLED" ? "bg-(--color-text-muted)" : "bg-(--color-accent-terracotta)"}`}
                />
                {LABELS[order.status]}
              </span>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-(--color-text-muted)">
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays size={13} />
                {formatOrderDate(order.createdAt)}
              </span>

              <span className="inline-flex items-center gap-1.5">
                <ShoppingBag size={13} />
                {formatOriginLabel(order.origin, order.tableNumber) ?? "Pedido"}
              </span>

              <span className="font-semibold tabular-nums text-(--color-text-primary)">
                {formatCurrency(order.total, order.currencySnapshot ?? currency)}
              </span>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 border-t border-(--color-border) pt-4">
              <div>
                <p className="text-[10px] text-(--color-text-subtle)">
                  {order.itemCount}{" "}
                  {order.itemCount === 1 ? "artículo" : "artículos"}
                </p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums text-(--color-text-primary)">
                  {formatCurrency(order.total, order.currencySnapshot ?? currency)}
                </p>
              </div>

              <Link
                href={getRestaurantPath(
                  `/order/${encodeURIComponent(publicOrderCode)}`,
                  slug,
                )}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-(--color-bg-base) px-3.5 text-xs font-semibold text-(--color-text-primary) transition-colors duration-200 hover:bg-(--color-accent-terracotta) hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-accent-terracotta) sm:px-4"
              >
                {isActive ? "Ver seguimiento" : "Ver comprobante"}
                <ArrowRight
                  size={14}
                  className="transition-transform duration-200 group-hover:translate-x-0.5"
                />
              </Link>
            </div>
          </motion.li>
        );
      })}
    </ul>
  );

  return (
    <motion.main
      initial={reduceMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: reduceMotion ? 0 : 0.35 }}
      className="min-h-screen bg-(--color-bg-base) px-4 pb-16 pt-6 text-(--color-text-body) sm:px-6 sm:pt-10 lg:px-8"
    >
      <div className="mx-auto w-full max-w-3xl">
        {/* Navegación superior */}
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <Link
            href={menuHref}
            className="inline-flex min-h-10 items-center gap-2 rounded-full border border-(--color-border) bg-(--color-bg-surface) px-4 text-xs font-semibold text-(--color-text-primary) transition-colors hover:border-(--color-accent-terracotta) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-accent-terracotta)"
          >
            <ArrowLeft size={15} />
            Volver a la carta
          </Link>

          <div className="flex items-center gap-2">
            <Link
              href={cartHref}
              aria-label="Ir al carrito"
              title="Ir al carrito"
              className="flex size-10 items-center justify-center rounded-full border border-(--color-border) bg-(--color-bg-surface) text-(--color-text-primary) transition-colors hover:border-(--color-accent-terracotta)"
            >
              <ShoppingBag size={17} />
            </Link>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              aria-label="Actualizar pedidos"
              title="Actualizar pedidos"
              className="flex size-10 items-center justify-center rounded-full border border-(--color-border) bg-(--color-bg-surface) text-(--color-text-primary) transition-colors hover:border-(--color-accent-terracotta) disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                size={16}
                className={loading && !reduceMotion ? "animate-spin" : ""}
              />
            </button>
          </div>
        </div>

        {/* Encabezado */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.4, delay: 0.05 }}
          className="mb-8"
        >
          <div className="mb-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-(--color-accent-terracotta)">
            <History size={14} />
            Tu actividad
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="font-editorial-serif text-3xl font-semibold tracking-tight text-(--color-text-primary) sm:text-4xl">
                Mis pedidos
              </h1>

              <p className="mt-2 max-w-md text-sm leading-relaxed text-(--color-text-muted)">
                Consulta tus compras, sigue tus pedidos en curso y vuelve a tus
                comprobantes cuando lo necesites.
              </p>
            </div>

            {lastUpdated && (
              <span className="mb-1 text-[10px] text-(--color-text-subtle)">
                Actualizado{" "}
                {lastUpdated.toLocaleTimeString("es", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            )}
          </div>
        </motion.div>

        {/* Resumen */}
        {receipts.length > 0 && (
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.35, delay: 0.1 }}
            className="mb-8 grid grid-cols-2 gap-3"
          >
            <div className="rounded-xl border border-(--color-border) bg-(--color-bg-surface) p-4 sm:p-5">
              <div className="mb-3 flex size-9 items-center justify-center rounded-lg bg-(--color-bg-base) text-(--color-accent-terracotta)">
                <Clock3 size={17} />
              </div>
              <p className="text-2xl font-semibold tabular-nums text-(--color-text-primary)">
                {active.length}
              </p>
              <p className="mt-1 text-xs text-(--color-text-muted)">
                Pedidos en curso
              </p>
            </div>

            <div className="rounded-xl border border-(--color-border) bg-(--color-bg-surface) p-4 sm:p-5">
              <div className="mb-3 flex size-9 items-center justify-center rounded-lg bg-(--color-bg-base) text-(--color-text-muted)">
                <CheckCircle2 size={17} />
              </div>
              <p className="text-2xl font-semibold tabular-nums text-(--color-text-primary)">
                {previous.length}
              </p>
              <p className="mt-1 text-xs text-(--color-text-muted)">
                Pedidos anteriores
              </p>
            </div>
          </motion.div>
        )}

        {/* Contenido */}
        <AnimatePresence mode="wait">
          {loading && receipts.length === 0 ? (
            <motion.div
              key="loading"
              initial={reduceMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reduceMotion ? undefined : { opacity: 0 }}
              className="space-y-3"
            >
              <p
                role="status"
                className="mb-4 text-xs text-(--color-text-muted)"
              >
                Recuperando tus pedidos…
              </p>
              <OrderHistorySkeleton />
            </motion.div>
          ) : receipts.length === 0 ? (
            <motion.section
              key="empty"
              initial={reduceMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0, y: -8 }}
              transition={{ duration: reduceMotion ? 0 : 0.3 }}
              className="overflow-hidden rounded-2xl border border-(--color-border) bg-(--color-bg-surface)"
            >
              <div className="px-6 py-12 text-center sm:px-10 sm:py-16">
                <div className="mx-auto mb-5 flex size-16 items-center justify-center rounded-2xl border border-(--color-border) bg-(--color-bg-base) text-(--color-accent-terracotta)">
                  <ReceiptText size={27} strokeWidth={1.5} />
                </div>

                <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-(--color-text-subtle)">
                  Tu historial comienza aquí
                </p>

                <h2 className="font-editorial-serif text-2xl font-semibold text-(--color-text-primary)">
                  Todavía no tienes pedidos
                </h2>

                <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-(--color-text-muted)">
                  Cuando realices tu primer pedido, encontrarás aquí su
                  seguimiento y comprobante.
                </p>

                <Link
                  href={menuHref}
                  className="mt-7 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-(--color-accent-terracotta) px-5 text-sm font-semibold text-white transition-transform hover:scale-[1.02] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-accent-terracotta)"
                >
                  Explorar la carta
                  <ArrowRight size={16} />
                </Link>
              </div>
            </motion.section>
          ) : (
            <motion.div
              key="orders"
              initial={reduceMotion ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? undefined : { opacity: 0 }}
              transition={{ duration: reduceMotion ? 0 : 0.3 }}
              className="space-y-8"
            >
              {/* En curso */}
              <section aria-labelledby="active-orders-heading">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="size-2 rounded-full bg-(--color-accent-terracotta)" />
                      <h2
                        id="active-orders-heading"
                        className="font-editorial-serif text-xl font-semibold text-(--color-text-primary)"
                      >
                        En curso
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-(--color-text-muted)">
                      Pedidos que todavía están siendo atendidos.
                    </p>
                  </div>

                  <span className="rounded-full border border-(--color-border) px-2.5 py-1 text-[10px] font-semibold tabular-nums text-(--color-text-muted)">
                    {active.length}
                  </span>
                </div>

                {active.length > 0 ? (
                  rows(active)
                ) : (
                  <div className="rounded-xl border border-dashed border-(--color-border) px-5 py-7 text-center">
                    <CheckCircle2
                      className="mx-auto mb-2 text-(--color-text-subtle)"
                      size={21}
                    />
                    <p className="text-sm font-medium text-(--color-text-primary)">
                      No tienes pedidos en curso
                    </p>
                    <p className="mt-1 text-xs text-(--color-text-muted)">
                      Tus nuevos pedidos aparecerán en esta sección.
                    </p>
                  </div>
                )}
              </section>

              {/* Anteriores */}
              <section aria-labelledby="previous-orders-heading">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <History
                        size={16}
                        className="text-(--color-text-muted)"
                      />
                      <h2
                        id="previous-orders-heading"
                        className="font-editorial-serif text-xl font-semibold text-(--color-text-primary)"
                      >
                        Pedidos anteriores
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-(--color-text-muted)">
                      Comprobantes de tus pedidos finalizados.
                    </p>
                  </div>

                  <span className="rounded-full border border-(--color-border) px-2.5 py-1 text-[10px] font-semibold tabular-nums text-(--color-text-muted)">
                    {previous.length}
                  </span>
                </div>

                {previous.length > 0 ? (
                  rows(previous)
                ) : (
                  <div className="rounded-xl border border-dashed border-(--color-border) px-5 py-7 text-center">
                    <ReceiptText
                      className="mx-auto mb-2 text-(--color-text-subtle)"
                      size={21}
                    />
                    <p className="text-sm text-(--color-text-muted)">
                      Tus comprobantes aparecerán aquí cuando finalicen tus
                      pedidos.
                    </p>
                  </div>
                )}
              </section>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Pie */}
        <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-(--color-border) pt-5">
          <p className="max-w-sm text-[10px] leading-relaxed text-(--color-text-subtle)">
            Tus pedidos recientes se conservan en esta sesión del navegador.
          </p>

          <Link
            href={menuHref}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-(--color-text-muted) transition-colors hover:text-(--color-accent-terracotta)"
          >
            Volver a la carta
            <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    </motion.main>
  );
}
