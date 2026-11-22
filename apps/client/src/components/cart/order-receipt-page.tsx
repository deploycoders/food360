"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CircleHelp, ReceiptText } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useTenant } from "@/context/TenantContext";
import { getRestaurantPath } from "@/lib/restaurant-navigation";
import { formatCurrency, formatOriginLabel } from "@/lib/formatters";
import {
  readOrderReceipt,
  type StoredOrderReceipt,
} from "@/lib/order-receipts";
import { OrderTracking } from "@/components/cart/order-tracking";

export function OrderReceiptPage({
  code,
  expectedRestaurantId,
}: {
  code: string;
  expectedRestaurantId?: string;
}) {
  const { restaurantPublicId, isReady, slug, status } = useTenant();
  const [receipt, setReceipt] = useState<StoredOrderReceipt | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  const menuHref = getRestaurantPath("/menu", slug);
  const cartHref = getRestaurantPath("/cart", slug);
  const ordersHref = getRestaurantPath("/order", slug);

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

  if (
    !hydrated ||
    (expectedRestaurantId && restaurantPublicId !== expectedRestaurantId) ||
    (restaurantPublicId && loadedScope !== restaurantPublicId)
  )
    return (
      <main className="flex min-h-screen items-center justify-center bg-(--color-bg-base) text-sm text-(--color-text-muted)">
        Cargando comprobante…
      </main>
    );
  if (!receipt) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-(--color-bg-base) px-5 py-10 text-center text-(--color-text-body)">
        <div className="w-full max-w-md rounded-xl border border-(--color-border) bg-(--color-bg-surface) p-7">
          <CircleHelp
            className="mx-auto mb-4 text-(--color-text-muted)"
            size={30}
          />
          <h1 className="font-editorial-serif text-2xl font-medium text-(--color-text-primary)">
            Este comprobante no está disponible en esta sesión
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-(--color-text-muted)">
            Los comprobantes se guardan en el navegador donde se confirmó el
            pedido. Abre el pedido desde tus pedidos recientes o vuelve al menú.
          </p>
          <div className="mt-5 grid gap-2 sm:grid-cols-2">
            <Link
              href={menuHref}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-(--color-accent-terracotta) px-4 text-sm font-semibold text-white"
            >
              <ArrowLeft size={15} />
              Volver al menú
            </Link>
            <Link
              href={cartHref}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-(--color-border) px-4 text-sm font-semibold text-(--color-text-primary)"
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
  const origin = formatOriginLabel(order.origin, order.tableNumber) ?? "Pedido";
  return (
    <motion.main
      initial={reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.25 }}
      className="min-h-screen bg-(--color-bg-base) px-4 py-8 text-(--color-text-body) sm:px-6 sm:py-12"
    >
      <div className="mx-auto w-full max-w-2xl">
        <Link
          href={menuHref}
          className="mb-6 inline-flex min-h-10 items-center gap-2 text-xs font-medium text-(--color-text-muted) hover:text-(--color-text-primary)"
        >
          <ArrowLeft size={15} />
          Continuar comprando
        </Link>
        <section
          className="overflow-hidden rounded-xl border border-(--color-border) bg-(--color-bg-surface)"
          aria-labelledby="receipt-heading"
        >
          <div className="flex items-center justify-between border-b border-(--color-border) px-5 py-4">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-(--color-text-subtle)">
                Comprobante
              </p>
              <h1
                id="receipt-heading"
                className="mt-1 font-editorial-serif text-2xl font-medium text-(--color-text-primary)"
              >
                Pedido {order.publicOrderCode}
              </h1>
            </div>
            <ReceiptText size={22} className="text-(--color-text-muted)" />
          </div>
          <div className="space-y-5 p-5">
            <dl className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <dt className="text-(--color-text-subtle)">
                  Fecha de creación
                </dt>
                <dd className="mt-1 font-medium text-(--color-text-primary)">
                  {new Intl.DateTimeFormat("es", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(order.createdAt))}
                </dd>
              </div>
              <div>
                <dt className="text-(--color-text-subtle)">Modalidad</dt>
                <dd className="mt-1 font-medium text-(--color-text-primary)">
                  {origin}
                </dd>
              </div>
              <div>
                <dt className="text-(--color-text-subtle)">Comensal</dt>
                <dd className="mt-1 font-medium text-(--color-text-primary)">
                  {order.customer.nombre}
                </dd>
              </div>
              <div>
                <dt className="text-(--color-text-subtle)">Teléfono</dt>
                <dd className="mt-1 font-medium text-(--color-text-primary)">
                  {order.customer.telefono}
                </dd>
              </div>
              {order.deliveryAddress && (
                <div className="col-span-2">
                  <dt className="text-(--color-text-subtle)">
                    Dirección de entrega
                  </dt>
                  <dd className="mt-1 font-medium text-(--color-text-primary)">
                    {order.deliveryAddress}
                    {order.deliveryInstructions
                      ? ` · ${order.deliveryInstructions}`
                      : ""}
                  </dd>
                </div>
              )}
              {receipt.scheduledForLocal && (
                <div className="col-span-2">
                  <dt className="text-(--color-text-subtle)">
                    Hora prevista según la jornada
                  </dt>
                  <dd className="mt-1 font-medium text-(--color-text-primary)">
                    {receipt.scheduledForLocal.replace("T", " · ")}
                  </dd>
                </div>
              )}
            </dl>
            <div className="border-t border-(--color-border) pt-4">
              <h2 className="mb-3 text-sm font-semibold text-(--color-text-primary)">
                Productos
              </h2>
              <div className="space-y-2.5">
                {order.items.map((item) => (
                  <div
                    key={item.menuItemId}
                    className="flex items-start justify-between gap-4 text-sm"
                  >
                    <span className="text-(--color-text-body)">
                      {item.quantity} × {item.name}
                      <small className="ml-2 text-xs text-(--color-text-muted)">
                        {formatCurrency(item.unitPrice)} c/u
                      </small>
                    </span>
                    <span className="shrink-0 font-medium tabular-nums text-(--color-text-primary)">
                      {formatCurrency(item.subtotal)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-(--color-border) pt-4">
              <span className="font-semibold text-(--color-text-primary)">
                Total confirmado
              </span>
              <span className="font-editorial-serif text-2xl font-semibold tabular-nums text-(--color-text-primary)">
                {formatCurrency(order.total)}
              </span>
            </div>
          </div>
        </section>
        <OrderTracking order={order} />
        <Link
          href={ordersHref}
          className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-(--color-border) bg-(--color-bg-surface) text-sm font-semibold text-(--color-text-primary) transition-colors hover:bg-(--color-bg-base)"
        >
          Consultar mis pedidos
          <ArrowRight size={15} />
        </Link>
      </div>
    </motion.main>
  );
}
