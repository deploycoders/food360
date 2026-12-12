"use client";

import { useEffect, useRef, useState } from "react";
import {
  X,
  Printer,
  CheckCircle2,
  ChefHat,
  PackageCheck,
  ClipboardCheck,
  Ban,
  LoaderCircle,
  Minus,
  Plus,
  Save,
  Trash2,
  Check,
  XCircle,
  History,
} from "lucide-react";
import { formatCurrency } from "@food360/types";
import { useRestaurant } from "@/context/RestaurantContext";
import type { Order, OrderStatus } from "@/types/order";
import type { Product } from "@/types/menu";
import type { OrderChangeLog } from "@/types/order-api";
import { ordersService } from "@/services/orders.service";

interface DraftItem {
  productId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
}

interface OrderDetailModalProps {
  order: Order | null;
  onClose: () => void;
  onUpdateStatus: (
    orderId: string,
    newStatus: OrderStatus,
  ) => void | Promise<void>;
  updating?: boolean;
  products: Product[];
  canEditItems: boolean;
  savingItems: boolean;
  onUpdateItems: (orderId: string, items: { product_id: string; quantity: number }[]) => void | Promise<void>;
  onResolveChangeRequest: (orderId: string, requestId: string, accept: boolean) => void | Promise<void>;
  resolvingChangeRequestId: string | null;
  highlightedRequestId?: string | null;
  focusNonce?: number;
}

const NEXT_ACTIONS: Partial<
  Record<
    Exclude<OrderStatus, "all">,
    {
      status: Exclude<OrderStatus, "all">;
      label: string;
      icon: React.ReactNode;
    }
  >
> = {
  pending: {
    status: "confirmed",
    label: "Confirmar orden",
    icon: <CheckCircle2 className="h-4 w-4" />,
  },
  confirmed: {
    status: "in_kitchen",
    label: "Iniciar preparación",
    icon: <ChefHat className="h-4 w-4" />,
  },
  in_kitchen: {
    status: "ready",
    label: "Marcar como lista",
    icon: <PackageCheck className="h-4 w-4" />,
  },
  ready: {
    status: "served",
    label: "Marcar como entregada",
    icon: <ClipboardCheck className="h-4 w-4" />,
  },
  served: {
    status: "completed",
    label: "Completar orden",
    icon: <CheckCircle2 className="h-4 w-4" />,
  },
};

const STATUS_LABELS: Record<Exclude<OrderStatus, "all">, string> = {
  pending: "Pendiente",
  confirmed: "Confirmada",
  in_kitchen: "En preparación",
  ready: "Lista",
  served: "Entregada",
  completed: "Completada",
  cancelled: "Cancelada",
};

const LOG_OPERATION_LABELS: Record<string, string> = {
  OPEN_SESSION: "Sesión de mesa abierta",
  CLOSE_SESSION: "Sesión de mesa cerrada",
  CREATE_ADMIN_ORDER: "Orden creada por administrador",
  UPDATE_ORDER_STATUS: "Estado actualizado",
  EDIT_ORDER_ITEMS: "Artículos editados",
  RESOLVE_CHANGE_REQUEST: "Solicitud de cambio resuelta",
};

function formatDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return value;

  return new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function OrderDetailModal({
  order,
  onClose,
  onUpdateStatus,
  updating = false,
  products,
  canEditItems,
  savingItems,
  onUpdateItems,
  onResolveChangeRequest,
  resolvingChangeRequestId,
  highlightedRequestId = null,
  focusNonce = 0,
}: OrderDetailModalProps) {
  const { currency: restaurantCurrency } = useRestaurant();
  const orderCurrency = order?.currencySnapshot ?? restaurantCurrency;
  const formatMoney = (value: number) => formatCurrency(value, orderCurrency);
  const formatProductMoney = (value: number) =>
    formatCurrency(value, restaurantCurrency);
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [logs, setLogs] = useState<OrderChangeLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [showLogs, setShowLogs] = useState(false);
  const [transientFocusMode, setTransientFocusMode] = useState<"summary" | "request" | null>(null);
  const modalSectionRef = useRef<HTMLElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!order) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !updating) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [order, updating, onClose]);

  useEffect(() => {
    if (!order || focusNonce <= 0) return;

    const hasMatchingRequest = Boolean(
      highlightedRequestId &&
        order.changeRequests.some((req) => req.id === highlightedRequestId),
    );

    const frame = requestAnimationFrame(() => {
      setTransientFocusMode(hasMatchingRequest ? "request" : "summary");
      modalSectionRef.current?.focus({ preventScroll: true });

      if (hasMatchingRequest && highlightedRequestId && scrollBodyRef.current) {
        const targetEl = Array.from(
          scrollBodyRef.current.querySelectorAll<HTMLElement>(
            "[data-change-request-id]",
          ),
        ).find((el) => el.dataset.changeRequestId === highlightedRequestId);

        if (targetEl) {
          targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
          return;
        }
      }

      scrollBodyRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    });

    const timer = setTimeout(() => {
      setTransientFocusMode(null);
    }, 2400);

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [order, focusNonce, highlightedRequestId]);

  const activeFocusMode = order && focusNonce > 0 ? transientFocusMode : null;

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setDraftItems(order?.items.map((item) => ({
        productId: item.productId,
        name: item.name,
        quantity: item.qty,
        unitPrice: item.unitPrice,
      })) ?? []);
      setSelectedProductId("");
      setLogs([]);
      setShowLogs(false);
    });
    return () => { cancelled = true; };
  }, [order?.id, order?.items]);

  const fetchLogs = (orderId: string) => {
    setLoadingLogs(true);
    ordersService
      .getOrderLogs(orderId)
      .then((data) => { setLogs(data); })
      .catch(() => { setLogs([]); })
      .finally(() => { setLoadingLogs(false); });
  };

  const handleToggleLogs = () => {
    setShowLogs((prev) => {
      const next = !prev;
      if (next && order?.id && logs.length === 0) {
        fetchLogs(order.id);
      }
      return next;
    });
  };

  if (!order) return null;

  const nextAction = NEXT_ACTIONS[order.status];
  const editable = canEditItems && ["pending", "confirmed"].includes(order.status);
  const canCancel =
    order.status !== "cancelled" && order.status !== "completed";

  const handleUpdate = async (status: Exclude<OrderStatus, "all">) => {
    await onUpdateStatus(order.id, status);
  };

  const addSelectedProduct = () => {
    const product = products.find((item) => item.id === selectedProductId);
    if (!product) return;
    setDraftItems((items) => {
      const existing = items.find((item) => item.productId === product.id);
      return existing
        ? items.map((item) => item.productId === product.id ? { ...item, quantity: item.quantity + 1 } : item)
        : [...items, { productId: product.id, name: product.name, quantity: 1, unitPrice: product.price }];
    });
    setSelectedProductId("");
  };

  const draftTotal = draftItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !updating) onClose();
      }}
    >
      <section
        ref={modalSectionRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-detail-title"
        className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl focus:outline-none sm:max-w-xl sm:rounded-2xl"
      >
        <header className="flex items-center justify-between gap-4 border-b border-border bg-muted/30 p-4 sm:p-5">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Detalle de orden</p>
            <h2
              id="order-detail-title"
              className="mt-1 truncate font-mono text-lg font-bold text-accent"
            >
              {order.code}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={updating}
            aria-label="Cerrar detalle"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div
          ref={scrollBodyRef}
          className="space-y-5 overflow-y-auto p-4 sm:p-5"
        >
          <div
            className={`grid grid-cols-2 gap-4 rounded-xl border p-3 transition-all duration-300 sm:p-4 ${
              activeFocusMode === "summary"
                ? "border-accent/60 bg-accent/10 ring-2 ring-accent/30"
                : "border-border bg-muted/20"
            }`}
          >
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Cliente</p>
              <p className="mt-1 wrap-break-word text-sm font-semibold text-foreground">
                {order.customerName}
              </p>
              {order.customerPhone && (
                <p className="mt-1 break-all text-xs text-muted-foreground">
                  {order.customerPhone}
                </p>
              )}
            </div>

            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Estado</p>
              <p className="mt-1 text-sm font-semibold text-foreground">
                {STATUS_LABELS[order.status]}
              </p>
            </div>

            <div className="col-span-2">
              <p className="text-xs text-muted-foreground">
                Ubicación / origen
              </p>
              <p className="mt-1 text-sm font-medium text-foreground">
                {order.tableOrDestination}
              </p>
            </div>

            {order.type === "delivery" && order.deliveryInstructions && (
              <div className="col-span-2">
                <p className="text-xs text-muted-foreground">Indicaciones de entrega</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">{order.deliveryInstructions}</p>
              </div>
            )}

            <div className="col-span-2">
              <p className="text-xs text-muted-foreground">Fecha de creación</p>
              <p className="mt-1 text-sm text-foreground">
                {formatDate(order.createdAt)}
              </p>
            </div>
          </div>

          <section>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {editable ? "Editar artículos" : "Productos solicitados"}
              </h3>
              {!editable && ["in_kitchen", "ready", "served", "completed"].includes(order.status) && (
                <span className="text-[10px] text-muted-foreground">Protegidos al iniciar preparación</span>
              )}
            </div>

            {editable && (
              <div className="mb-3 flex gap-2">
                <select value={selectedProductId} onChange={(event) => setSelectedProductId(event.target.value)} className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-card px-3 text-xs text-foreground">
                  <option value="">Añadir producto…</option>
                  {products.filter((product) => product.isActive && !product.isOutOfStock).map((product) => <option key={product.id} value={product.id}>{product.name} · {formatProductMoney(product.price)}</option>)}
                </select>
                <button type="button" onClick={addSelectedProduct} disabled={!selectedProductId} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-border px-3 text-xs font-semibold disabled:opacity-50"><Plus className="h-4 w-4" />Añadir</button>
              </div>
            )}

            {(editable ? draftItems.length === 0 : order.items.length === 0) ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                {editable ? "Añade productos para guardar los cambios." : "Esta orden no tiene productos registrados."}
              </p>
            ) : (
              <div className="space-y-2">
                {(editable ? draftItems : order.items).map((item, index) => (
                  <div
                    key={"id" in item ? item.id : `${item.productId ?? item.name}-${index}`}
                    className="flex items-start justify-between gap-3 rounded-xl border border-border bg-card p-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground">
                        <span className="mr-2 font-mono font-bold text-accent">
                          {"quantity" in item ? item.quantity : item.qty}×
                        </span>
                        {item.name}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {formatMoney(item.unitPrice)} por unidad
                      </p>
                    </div>

                    {editable ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button type="button" aria-label={`Quitar una unidad de ${item.name}`} onClick={() => setDraftItems((current) => current.flatMap((draft, draftIndex) => draftIndex !== index ? [draft] : draft.quantity > 1 ? [{ ...draft, quantity: draft.quantity - 1 }] : []))} className="flex size-8 items-center justify-center rounded-md border border-border"><Minus className="h-3.5 w-3.5" /></button>
                        <button type="button" aria-label={`Añadir una unidad de ${item.name}`} onClick={() => setDraftItems((current) => current.map((draft, draftIndex) => draftIndex === index ? { ...draft, quantity: draft.quantity + 1 } : draft))} className="flex size-8 items-center justify-center rounded-md border border-border"><Plus className="h-3.5 w-3.5" /></button>
                        <button type="button" aria-label={`Eliminar ${item.name}`} onClick={() => setDraftItems((current) => current.filter((_, draftIndex) => draftIndex !== index))} className="flex size-8 items-center justify-center rounded-md border border-destructive/30 text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                    ) : <p className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{formatMoney(item.unitPrice * ("quantity" in item ? item.quantity : item.qty))}</p>}
                  </div>
                ))}
              </div>
            )}

            {editable && (
              <button type="button" onClick={() => void onUpdateItems(order.id, draftItems.flatMap((item) => item.productId ? [{ product_id: item.productId, quantity: item.quantity }] : []))} disabled={savingItems || draftItems.length === 0 || draftItems.some((item) => !item.productId)} className="mt-3 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
                {savingItems ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                {savingItems ? "Guardando artículos…" : "Guardar cambios"}
              </button>
            )}
          </section>

          {order.changeRequests.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Solicitudes de cambio del cliente</h3>
              {order.changeRequests.map((request) => {
                const isRequestHighlighted =
                  highlightedRequestId === request.id &&
                  activeFocusMode === "request";
                return (
                <article
                  key={request.id}
                  data-change-request-id={request.id}
                  className={`rounded-xl border p-3 transition-all duration-300 ${
                    isRequestHighlighted
                      ? "border-accent bg-accent/10 ring-2 ring-accent/40"
                      : "border-border bg-card"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <p className="text-xs font-semibold text-foreground">{request.status === "PENDING" ? "Pendiente de revisión" : request.status === "ACCEPTED" ? "Aceptada" : "Rechazada"}</p>
                      {highlightedRequestId === request.id && (
                        <span className="rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent">
                          Relacionada
                        </span>
                      )}
                    </div>
                    <time className="text-[10px] text-muted-foreground">{formatDate(request.createdAt)}</time>
                  </div>
                  <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                    {request.items.map((item) => {
                      const product = products.find((candidate) => candidate.id === item.productId);
                      const originalItem = order.items.find(
                        (candidate) => candidate.productId === item.productId,
                      );
                      const itemName =
                        product?.name ??
                        originalItem?.name ??
                        `Producto ${item.productId.slice(0, 8)}`;
                      const isAddedItem = !originalItem;
                      return (
                        <li key={item.productId} className="flex items-center gap-1.5">
                          <span>
                            {item.quantity}× {itemName}
                          </span>
                          {isAddedItem && (
                            <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                              Nuevo
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {request.status === "PENDING" && (
                    <div className="mt-3 flex gap-2">
                      <button type="button" disabled={resolvingChangeRequestId === request.id} onClick={() => void onResolveChangeRequest(order.id, request.id, true)} className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50"><Check className="h-3.5 w-3.5" />Aceptar y aplicar</button>
                      <button type="button" disabled={resolvingChangeRequestId === request.id} onClick={() => void onResolveChangeRequest(order.id, request.id, false)} className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border px-3 text-xs font-semibold text-foreground disabled:opacity-50"><XCircle className="h-3.5 w-3.5" />Rechazar</button>
                    </div>
                  )}
                </article>
                );
              })}
            </section>
          )}

          <section className="space-y-2">
            <button
              type="button"
              onClick={handleToggleLogs}
              className="flex w-full items-center justify-between rounded-lg border border-border bg-muted/20 px-3 py-2 text-xs font-semibold text-muted-foreground transition hover:bg-muted/40 hover:text-foreground"
            >
              <span className="flex items-center gap-1.5">
                <History className="h-3.5 w-3.5" />
                Historial de auditoría {logs.length > 0 && `(${logs.length})`}
              </span>
              <span className="text-[11px] font-normal">{showLogs ? "Ocultar" : "Ver registros"}</span>
            </button>

            {showLogs && (
              <div className="space-y-2 rounded-xl border border-border bg-card p-3">
                {loadingLogs ? (
                  <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
                    <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    Cargando historial de cambios…
                  </div>
                ) : logs.length === 0 ? (
                  <p className="py-1 text-xs text-muted-foreground">
                    No hay registros de auditoría para esta orden.
                  </p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {logs.map((log) => (
                      <li
                        key={log.id}
                        className="flex flex-col gap-1 border-b border-border/40 pb-2 last:border-0 last:pb-0"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            {LOG_OPERATION_LABELS[log.operation] ?? log.operation}
                          </span>
                          <time className="text-[10px] text-muted-foreground">
                            {formatDate(log.created_at)}
                          </time>
                        </div>
                        {log.user_id && (
                          <p className="text-[10px] text-muted-foreground">
                            Usuario: {log.user_id}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          <div className="rounded-xl border border-border bg-muted/30 p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-muted-foreground">
                Total de la orden
              </span>
              <span className="text-xl font-bold tabular-nums text-accent">
                {formatMoney(editable ? draftTotal : order.total)}
              </span>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {order.currencySnapshot
                ? `Importe total calculado por el servidor con precios finales (${order.currencySnapshot}).`
                : restaurantCurrency
                  ? `Pedido anterior sin snapshot de moneda. Mostrado con la moneda actual del restaurante (${restaurantCurrency}) como referencia no verificada.`
                  : "Importe total calculado por el servidor con precios finales. Configura la moneda del restaurante en Ajustes."}
            </p>
          </div>
        </div>

        <footer className="flex flex-col gap-2 border-t border-border bg-muted/20 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <button
            type="button"
            onClick={() => window.print()}
            disabled={updating}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-border px-3 text-sm font-medium text-foreground transition hover:bg-muted disabled:opacity-50"
          >
            <Printer className="h-4 w-4" />
            Imprimir
          </button>

          <div className="flex flex-col gap-2 sm:flex-row">
            {canCancel && (
              <button
                type="button"
                onClick={() => void handleUpdate("cancelled")}
                disabled={updating}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 text-sm font-semibold text-destructive transition hover:bg-destructive/15 disabled:opacity-50"
              >
                <Ban className="h-4 w-4" />
                Cancelar orden
              </button>
            )}

            {nextAction && (
              <button
                type="button"
                onClick={() => void handleUpdate(nextAction.status)}
                disabled={updating}
                className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-bold text-accent-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {updating ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : (
                  nextAction.icon
                )}
                {updating ? "Guardando..." : nextAction.label}
              </button>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
}
