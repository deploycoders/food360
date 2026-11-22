"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Clock3, History } from "lucide-react";
import { useTenant } from "@/context/TenantContext";
import { getRestaurantPath } from "@/lib/restaurant-navigation";
import { hasLegacyOrderReceipt, readRecentOrders, type RecentOrderReference } from "@/lib/order-receipts";

export default function RecentOrders() {
  const { restaurantPublicId, isReady, slug } = useTenant();
  const [orders, setOrders] = useState<RecentOrderReference[]>([]);
  const [hasLegacy, setHasLegacy] = useState(false);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  useEffect(() => {
    if (!isReady || !restaurantPublicId) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setOrders(readRecentOrders(restaurantPublicId));
      setHasLegacy(hasLegacyOrderReceipt(restaurantPublicId));
      setLoadedScope(restaurantPublicId);
    });
    return () => { cancelled = true; };
  }, [isReady, restaurantPublicId]);
  if (!isReady || loadedScope !== restaurantPublicId || (orders.length === 0 && !hasLegacy)) return null;
  return (
    <section aria-labelledby="recent-orders-heading" className="mb-6 rounded-xl border border-(--color-border) bg-(--color-bg-surface) p-4 sm:p-5">
      <div className="mb-3 flex items-center gap-2"><History size={16} className="text-(--color-accent-terracotta)" /><h2 id="recent-orders-heading" className="font-editorial-serif text-lg font-medium text-(--color-text-primary)">Pedidos recientes</h2></div>
      {orders.length > 0 && <ul className="divide-y divide-(--color-border)">{orders.map((order) => (
        <li key={order.code} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
          <div className="min-w-0"><p className="truncate text-sm font-semibold text-(--color-text-primary)">{order.code}</p><p className="mt-0.5 flex items-center gap-1 text-[11px] text-(--color-text-muted)"><Clock3 size={11} />{new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" }).format(new Date(order.createdAt))}</p></div>
          <Link href={getRestaurantPath(`/order/${encodeURIComponent(order.code)}`, slug)} className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-(--color-border) px-3 text-xs font-semibold text-(--color-text-primary) hover:bg-(--color-bg-subtle)">Ver pedido<ArrowRight size={13} /></Link>
        </li>
      ))}</ul>}
      {hasLegacy && <p className="mt-3 border-t border-(--color-border) pt-3 text-[11px] leading-relaxed text-(--color-text-muted)">Hay un comprobante anterior guardado en esta sesión. Fue creado antes del código público y se conserva como histórico, sin exponer su identificador interno.</p>}
    </section>
  );
}
