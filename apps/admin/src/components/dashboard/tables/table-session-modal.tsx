"use client";

import Link from "next/link";
import { Clock3, Plus, X } from "lucide-react";
import { formatCurrency, type Table } from "@food360/types";
import { useRestaurant } from "@/context/RestaurantContext";
import { closeTableSession, openTableSession } from "@/services/tables.service";
import { toast } from "sonner";

interface TableSessionModalProps {
  table: Table | null;
  canClose: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}

export function TableSessionModal({ table, canClose, onClose, onChanged }: TableSessionModalProps) {
  const { currency: restaurantCurrency } = useRestaurant();
  if (!table) return null;
  const session = table.activeSession;
  const sessionCurrency =
    session?.orders.find((item) => item.currencySnapshot)?.currencySnapshot ??
    restaurantCurrency;

  const handleSession = async () => {
    try {
      if (session) await closeTableSession(table.id);
      else await openTableSession(table.id);
      await onChanged();
      toast.success(session ? "Sesión cerrada; la mesa quedó libre." : "Sesión abierta.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo actualizar la sesión.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-0 backdrop-blur-sm sm:items-center sm:p-4" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" aria-labelledby="table-session-title" className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-border bg-background shadow-2xl sm:rounded-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4 sm:px-6">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.15em] text-muted-foreground">Mesa {table.tableNumber}</p>
            <h2 id="table-session-title" className="mt-1 text-lg font-semibold text-foreground">{session ? "Sesión abierta" : "Mesa libre"}</h2>
            {session && <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />Abierta {new Date(session.openedAt).toLocaleString("es", { dateStyle: "short", timeStyle: "short" })}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"><X className="h-4 w-4" /></button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 sm:p-6">
          {!session ? (
            <p className="text-sm text-muted-foreground">No existe una sesión abierta para esta mesa. Al crear un pedido en mesa, la sesión se abrirá automáticamente.</p>
          ) : session.orders.length === 0 ? (
            <p className="text-sm text-muted-foreground">La sesión está abierta y todavía no tiene comandas.</p>
          ) : session.orders.map((order, index) => (
            <article key={order.id} className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">Comanda {index + 1} · {order.status}</h3>
                  <p className="mt-1 text-xs text-muted-foreground">{order.customerName || "Cliente sin nombre"}{order.customerPhone ? ` · ${order.customerPhone}` : ""}</p>
                </div>
                <span className="text-sm font-semibold tabular-nums text-foreground">{formatCurrency(order.totalAmount, order.currencySnapshot ?? restaurantCurrency)}</span>
              </div>
              <ul className="mt-3 space-y-1.5 border-t border-border pt-3">
                {order.items.map((item) => <li key={item.id} className="flex justify-between gap-3 text-xs text-muted-foreground"><span>{item.quantity}× {item.productName}</span><span className="shrink-0 tabular-nums">{formatCurrency(item.unitPrice * item.quantity, order.currencySnapshot ?? restaurantCurrency)}</span></li>)}
              </ul>
            </article>
          ))}
          {session && <div className="flex justify-between border-t border-border pt-4 text-sm font-semibold text-foreground"><span>Total de la sesión</span><span className="tabular-nums">{formatCurrency(session.totalAmount, sessionCurrency)}</span></div>}
        </div>

        <footer className="flex flex-col-reverse gap-2 border-t border-border p-4 sm:flex-row sm:justify-end sm:px-6">
          {session && <Link href={`/orders?createOrder=true&tableId=${encodeURIComponent(table.id)}`} onClick={onClose} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border px-4 text-xs font-semibold text-foreground no-underline hover:bg-muted"><Plus className="h-4 w-4" />Añadir comanda</Link>}
          {canClose && <button type="button" onClick={() => void handleSession()} className={`min-h-10 rounded-lg px-4 text-xs font-semibold ${session ? "border border-destructive/30 text-destructive hover:bg-destructive/5" : "bg-primary text-primary-foreground hover:opacity-90"}`}>{session ? "Cerrar sesión y liberar mesa" : "Abrir sesión"}</button>}
        </footer>
      </section>
    </div>
  );
}
