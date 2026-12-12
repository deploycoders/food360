"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CircleHelp,
  Clock3,
  MapPin,
  ReceiptText,
  UserRound,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useTenant } from "@/context/TenantContext";
import { getRestaurantPath } from "@/lib/restaurant-navigation";
import { formatCurrency, formatOriginLabel } from "@/lib/formatters";
import {
  readOrderReceipt,
  type StoredOrderReceipt,
} from "@/lib/order-receipts";
import { OrderTracking } from "@/components/cart/order-tracking";
import type { OrderPayload } from "@/types";

export function OrderReceiptPage({
  code,
  expectedRestaurantId,
}: {
  code: string;
  expectedRestaurantId?: string;
}) {
  const { restaurantPublicId, isReady, slug, name, currency, status } =
    useTenant();
  const [receipt, setReceipt] = useState<StoredOrderReceipt | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  const menuHref = getRestaurantPath("/menu", slug);
  const cartHref = getRestaurantPath("/cart", slug);
  const ordersHref = getRestaurantPath("/order", slug);
  const returnPath = getRestaurantPath(`/order/${encodeURIComponent(code)}`, slug);

  useEffect(() => {
    if (expectedRestaurantId && restaurantPublicId !== expectedRestaurantId)
      return;
    let cancelled = false;
    if (status === "missing") {
      queueMicrotask(() => {
        if (!cancelled) {
          setReceipt(null);
          setLoadedScope("missing");
          setHydrated(true);
        }
      });
      return () => {
        cancelled = true;
      };
    }
    if (!isReady || !restaurantPublicId) return;
    queueMicrotask(() => {
      if (cancelled) return;
      setReceipt(readOrderReceipt(restaurantPublicId, code));
      setLoadedScope(restaurantPublicId);
      setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [code, expectedRestaurantId, isReady, restaurantPublicId, status]);

  const handleOrderSynced = useCallback(
    (
      patch: Partial<
        Pick<
          OrderPayload,
          "status" | "items" | "total" | "itemCount" | "currencySnapshot"
        >
      >,
    ) => {
      setReceipt((current) => {
        if (!current) return current;
        return {
          ...current,
          order: {
            ...current.order,
            ...patch,
          },
        };
      });
    },
    [],
  );

  if (
    !hydrated ||
    (expectedRestaurantId && restaurantPublicId !== expectedRestaurantId) ||
    (restaurantPublicId && loadedScope !== restaurantPublicId)
  ) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-(--color-bg-base) text-sm text-(--color-text-muted)">
        Cargando comprobante…
      </main>
    );
  }

  if (!receipt) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-(--color-bg-base) px-5 py-10 text-center text-(--color-text-body)">
        <div className="w-full max-w-md rounded-2xl border border-(--color-border) bg-(--color-bg-surface) p-7">
          <CircleHelp
            className="mx-auto mb-4 text-(--color-text-muted)"
            size={30}
          />
          <h1 className="font-editorial-serif text-2xl font-medium text-(--color-text-primary)">
            Este comprobante no está disponible en esta sesión
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-(--color-text-muted)">
            Los comprobantes se guardan en el navegador donde se confirmó el
            pedido. Abre el pedido desde tus pedidos recientes o vuelve a la carta.
          </p>
          <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
            <Link
              href={menuHref}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-(--color-accent-terracotta) px-4 text-sm font-semibold text-white"
            >
              <ArrowLeft size={15} />
              Volver a la carta
            </Link>
            <Link
              href={cartHref}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-(--color-border) px-4 text-sm font-semibold text-(--color-text-primary)"
            >
              Ir al carrito
              <ArrowRight size={15} />
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const order = receipt.order;
  const orderCurrency = order.currencySnapshot ?? currency;
  const origin = formatOriginLabel(order.origin, order.tableNumber) ?? "Pedido";

  return (
    <motion.main
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.25 }}
      className="min-h-screen bg-(--color-bg-base) px-4 pb-16 pt-6 text-(--color-text-body) sm:px-6 sm:py-10"
    >
      <div className="mx-auto w-full max-w-2xl space-y-5">
        {/* Navegación superior */}
        <nav
          aria-label="Navegación del pedido"
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <Link
            href={menuHref}
            className="inline-flex min-h-10 items-center gap-2 rounded-full border border-(--color-border) bg-(--color-bg-surface) px-4 text-xs font-semibold text-(--color-text-primary) transition-colors hover:border-(--color-accent-terracotta)"
          >
            <ArrowLeft size={15} />
            Volver a la carta
          </Link>

          <Link
            href={ordersHref}
            className="inline-flex min-h-10 items-center gap-2 rounded-full border border-(--color-border) bg-(--color-bg-surface) px-4 text-xs font-semibold text-(--color-text-primary) transition-colors hover:border-(--color-accent-terracotta)"
          >
            Mis pedidos
            <ArrowRight size={15} />
          </Link>
        </nav>

        {/* Estado protagonista + progreso + acciones */}
        <OrderTracking
          order={order}
          restaurantName={name ?? undefined}
          menuHref={menuHref}
          returnPath={returnPath}
          onOrderSynced={handleOrderSynced}
        />

        {/* Comprobante estructurado */}
        <section
          className="overflow-hidden rounded-2xl border border-(--color-border) bg-(--color-bg-surface)"
          aria-labelledby="receipt-heading"
        >
          <header className="flex items-center justify-between gap-4 border-b border-(--color-border) px-5 py-4 sm:px-6">
            <div>
              <h2
                id="receipt-heading"
                className="font-editorial-serif text-xl font-semibold text-(--color-text-primary)"
              >
                Detalle y comprobante
              </h2>
              <p className="mt-0.5 text-xs text-(--color-text-muted)">
                Resumen de consumo y datos confirmados del pedido
              </p>
            </div>
            <ReceiptText
              size={20}
              className="shrink-0 text-(--color-text-muted)"
              aria-hidden="true"
            />
          </header>

          <div className="space-y-5 p-5 sm:p-6">
            <dl className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
              <div className="flex items-start gap-2.5">
                <CalendarDays
                  size={15}
                  className="mt-0.5 shrink-0 text-(--color-text-muted)"
                  aria-hidden="true"
                />
                <div>
                  <dt className="text-(--color-text-subtle)">Fecha del pedido</dt>
                  <dd className="mt-0.5 text-sm font-medium text-(--color-text-primary)">
                    {new Intl.DateTimeFormat("es", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(order.createdAt))}
                  </dd>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <MapPin
                  size={15}
                  className="mt-0.5 shrink-0 text-(--color-text-muted)"
                  aria-hidden="true"
                />
                <div>
                  <dt className="text-(--color-text-subtle)">
                    Modalidad y consumo
                  </dt>
                  <dd className="mt-0.5 text-sm font-medium text-(--color-text-primary)">
                    {origin}
                  </dd>
                </div>
              </div>

              <div className="flex items-start gap-2.5">
                <UserRound
                  size={15}
                  className="mt-0.5 shrink-0 text-(--color-text-muted)"
                  aria-hidden="true"
                />
                <div>
                  <dt className="text-(--color-text-subtle)">Comensal</dt>
                  <dd className="mt-0.5 text-sm font-medium text-(--color-text-primary)">
                    {order.customer.nombre}
                    {order.customer.telefono ? ` · ${order.customer.telefono}` : ""}
                  </dd>
                </div>
              </div>

              {receipt.scheduledForLocal && (
                <div className="flex items-start gap-2.5">
                  <Clock3
                    size={15}
                    className="mt-0.5 shrink-0 text-(--color-text-muted)"
                    aria-hidden="true"
                  />
                  <div>
                    <dt className="text-(--color-text-subtle)">Hora programada</dt>
                    <dd className="mt-0.5 text-sm font-medium text-(--color-text-primary)">
                      {receipt.scheduledForLocal.replace("T", " · ")}
                    </dd>
                  </div>
                </div>
              )}

              {order.deliveryAddress && (
                <div className="sm:col-span-2">
                  <dt className="text-(--color-text-subtle)">
                    Dirección de entrega
                  </dt>
                  <dd className="mt-1 text-sm font-medium text-(--color-text-primary)">
                    {order.deliveryAddress}
                    {order.deliveryInstructions
                      ? ` · ${order.deliveryInstructions}`
                      : ""}
                  </dd>
                </div>
              )}
            </dl>

            <div className="border-t border-(--color-border) pt-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-(--color-text-primary)">
                  Productos ({order.itemCount})
                </h3>
              </div>

              <ul className="divide-y divide-(--color-border-subtle)">
                {order.items.map((item) => (
                  <li
                    key={item.menuItemId}
                    className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-(--color-text-primary)">
                        <span className="mr-2 font-mono text-xs font-bold text-(--color-accent-terracotta)">
                          {item.quantity}×
                        </span>
                        {item.name}
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums text-(--color-text-muted)">
                        {formatCurrency(item.unitPrice, orderCurrency)} c/u
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-(--color-text-primary)">
                      {formatCurrency(item.subtotal, orderCurrency)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t border-(--color-border) pt-4">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-semibold text-(--color-text-primary)">
                  Total confirmado
                </span>
                <span
                  data-testid="receipt-confirmed-total"
                  className="font-editorial-serif text-2xl font-semibold tabular-nums text-(--color-text-primary) sm:text-3xl"
                >
                  {formatCurrency(order.total, orderCurrency)}
                </span>
              </div>
              {!order.currencySnapshot && currency && (
                <p className="mt-2 text-xs text-(--color-text-muted)">
                  Moneda mostrada según la configuración actual del restaurante ({currency}) como referencia.
                </p>
              )}
            </div>
          </div>
        </section>
      </div>
    </motion.main>
  );
}
