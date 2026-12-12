"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FilePenLine,
  LoaderCircle,
  Minus,
  Plus,
  RotateCcw,
  Send,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";

import type { OrderPayload } from "@/types";
import { useOrderEdit } from "@/context/OrderEditContext";
import { formatCurrency } from "@/lib/formatters";
import { generateUuidV4 } from "@/lib/uuid";

interface OrderChangeEditorProps {
  isOpen: boolean;
  order: OrderPayload;
  currency: string | null;
  menuHref: string;
  returnPath: string;
  hasPendingRequest: boolean;
  onClose: () => void;
  onSubmitted: (requestId: string) => void;
}

function getApiBaseUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, "");
  if (!raw) return null;
  return raw.endsWith("/api/v1") ? raw : `${raw}/api/v1`;
}

export function OrderChangeEditor({
  isOpen,
  order,
  currency,
  menuHref,
  returnPath,
  hasPendingRequest,
  onClose,
  onSubmitted,
}: OrderChangeEditorProps) {
  const {
    draft,
    startEditDraft,
    updateDraftItemQuantity,
    removeDraftItem,
    restoreOriginalItem,
    discardEditDraft,
    estimatedDraftTotal,
  } = useOrderEdit();

  const reduceMotion = useReducedMotion();
  const [step, setStep] = useState<"edit" | "review">("edit");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const activeDraft = draft && draft.orderId === order.id ? draft : null;

  useEffect(() => {
    if (!isOpen) return;
    queueMicrotask(() => {
      setStep("edit");
      setError(null);
    });
    idempotencyKeyRef.current = null;
    startEditDraft(order, returnPath);
  }, [isOpen, order, returnPath, startEditDraft]);

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, saving, onClose]);

  const orderCurrency = order.currencySnapshot ?? currency;

  const diff = useMemo(() => {
    const draftItems = activeDraft?.items ?? [];
    const originalById = new Map(
      order.items.map((item) => [item.menuItemId, item]),
    );
    const draftIds = new Set(draftItems.map((item) => item.productId));

    const unchanged = draftItems.filter((item) => {
      const orig = originalById.get(item.productId);
      return Boolean(orig && orig.quantity === item.quantity);
    });

    const modified = draftItems.filter((item) => {
      const orig = originalById.get(item.productId);
      return Boolean(orig && orig.quantity !== item.quantity);
    });

    const added = draftItems.filter(
      (item) => !originalById.has(item.productId),
    );

    const removed = order.items.filter((item) => !draftIds.has(item.menuItemId));

    const hasChanges =
      modified.length > 0 || added.length > 0 || removed.length > 0;

    const previousTotal = order.total;
    const nextTotal = estimatedDraftTotal;
    const difference = Math.round((nextTotal - previousTotal) * 100) / 100;

    return {
      draftItems,
      unchanged,
      modified,
      added,
      removed,
      hasChanges,
      previousTotal,
      nextTotal,
      difference,
      originalById,
    };
  }, [activeDraft, order.items, order.total, estimatedDraftTotal]);

  const handleOpenCatalog = () => {
    startEditDraft(order, returnPath);
  };

  const handleDiscardAndClose = () => {
    if (saving) return;
    discardEditDraft(order.id);
    onClose();
  };

  const handleSubmit = async () => {
    if (saving || hasPendingRequest || !diff.hasChanges || diff.draftItems.length === 0) {
      return;
    }

    const baseUrl = getApiBaseUrl();
    if (!baseUrl) {
      setError("El servicio del restaurante no está disponible temporalmente.");
      return;
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = generateUuidV4();
    }

    const itemsPayload = diff.draftItems.map((item) => ({
      product_id: item.productId,
      quantity: item.quantity,
    }));

    setSaving(true);
    setError(null);

    try {
      const response = await fetch(
        `${baseUrl}/public/orders/${encodeURIComponent(order.id)}/change-requests`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-order-tracking-token": order.trackingToken,
            "x-idempotency-key": idempotencyKeyRef.current,
          },
          cache: "no-store",
          body: JSON.stringify({
            items: itemsPayload,
            idempotency_key: idempotencyKeyRef.current,
          }),
        },
      );

      const body = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        data?: { request_id?: string };
      } | null;

      if (!response.ok || body?.success !== true) {
        throw new Error(
          body?.error ?? "No se pudo enviar la solicitud de modificación.",
        );
      }

      const requestId =
        typeof body.data?.request_id === "string"
          ? body.data.request_id
          : idempotencyKeyRef.current;

      discardEditDraft(order.id);
      onSubmitted(requestId);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo enviar la solicitud de modificación.",
      );
    } finally {
      setSaving(false);
    }
  };

  const catalogHref = `${menuHref}${menuHref.includes("?") ? "&" : "?"}editOrder=${encodeURIComponent(order.publicOrderCode ?? order.id)}`;

  return (
    <AnimatePresence initial={false}>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.2 }}
          className="fixed inset-0 z-100 flex items-end justify-center sm:items-center sm:p-4"
        >
          {/* Fondo */}
          <button
            type="button"
            tabIndex={-1}
            aria-label="Cerrar editor de modificación"
            onClick={saving ? undefined : onClose}
            className="absolute inset-0 cursor-default bg-black/60 backdrop-blur-[2px]"
          />

          {/* Panel responsivo (bottom-sheet amplio en móvil, diálogo en escritorio) */}
          <motion.section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="order-editor-title"
            initial={reduceMotion ? false : { opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 18 }}
            transition={{ duration: reduceMotion ? 0 : 0.22, ease: "easeOut" }}
            className="relative flex h-[92dvh] w-full flex-col overflow-hidden rounded-t-[24px] border border-(--color-border) bg-(--color-bg-surface) shadow-2xl sm:h-auto sm:max-h-[88dvh] sm:max-w-2xl sm:rounded-2xl"
          >
            {/* Tirador móvil */}
            <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-(--color-border) sm:hidden" />

            {/* Cabecera fija */}
            <header className="shrink-0 border-b border-(--color-border) px-5 py-4 sm:px-6">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <h2
                    id="order-editor-title"
                    className="font-editorial-serif text-xl font-semibold tracking-tight text-(--color-text-primary) sm:text-2xl"
                  >
                    Modificar pedido {order.publicOrderCode}
                  </h2>
                  <p className="mt-1 text-xs text-(--color-text-muted)">
                    Ajusta productos sin generar otra orden. El restaurante confirmará el cambio.
                  </p>
                </div>

                <button
                  ref={closeBtnRef}
                  type="button"
                  onClick={onClose}
                  disabled={saving}
                  aria-label="Cerrar editor"
                  className="flex size-10 shrink-0 items-center justify-center rounded-full border border-(--color-border) bg-(--color-bg-base) text-(--color-text-muted) transition-colors hover:text-(--color-text-primary) disabled:opacity-50"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Navegación clara de pasos */}
              <div
                role="tablist"
                aria-label="Pasos de modificación"
                className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl border border-(--color-border) bg-(--color-bg-base) p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={step === "edit"}
                  onClick={() => setStep("edit")}
                  disabled={saving}
                  className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                    step === "edit"
                      ? "bg-(--color-bg-surface) text-(--color-text-primary) shadow-xs"
                      : "text-(--color-text-muted) hover:text-(--color-text-primary)"
                  }`}
                >
                  <FilePenLine size={14} aria-hidden="true" />
                  1. Productos ({diff.draftItems.length})
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={step === "review"}
                  onClick={() => {
                    if (diff.hasChanges && diff.draftItems.length > 0) {
                      setStep("review");
                    }
                  }}
                  disabled={saving || !diff.hasChanges || diff.draftItems.length === 0}
                  className={`flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                    step === "review"
                      ? "bg-(--color-bg-surface) text-(--color-text-primary) shadow-xs"
                      : "text-(--color-text-muted) hover:text-(--color-text-primary)"
                  }`}
                >
                  <Check size={14} aria-hidden="true" />
                  2. Revisar y enviar
                </button>
              </div>
            </header>

            {/* Contenido desplazable */}
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 sm:py-5">
              {step === "edit" ? (
                <>
                  {/* Acción principal de Momento 2: ir a la carta conservando borrador */}
                  <div className="flex flex-col gap-3 rounded-xl border border-(--color-border) bg-(--color-bg-base) p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-(--color-text-primary)">
                        ¿Deseas sumar algo más de la carta?
                      </p>
                      <p className="mt-0.5 text-xs text-(--color-text-muted)">
                        Explora categorías o busca platos y vuelve aquí con tu borrador intacto.
                      </p>
                    </div>

                    <Link
                      href={catalogHref}
                      onClick={handleOpenCatalog}
                      className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-(--color-accent-terracotta) px-4 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                    >
                      <ShoppingBag size={15} aria-hidden="true" />
                      Agregar productos
                    </Link>
                  </div>

                  {/* Lista editable de productos */}
                  {diff.draftItems.length === 0 ? (
                    <div
                      role="status"
                      className="rounded-xl border border-dashed border-(--color-border) bg-(--color-bg-base) px-5 py-8 text-center"
                    >
                      <p className="text-sm font-semibold text-(--color-text-primary)">
                        No quedan productos en tu modificación
                      </p>
                      <p className="mt-1 text-xs text-(--color-text-muted)">
                        Restaura alguno de los productos originales o agrega nuevos desde la carta. Si deseas anular el pedido completo, usa la opción de cancelar.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-(--color-text-subtle)">
                        Composición del borrador
                      </h3>

                      {diff.draftItems.map((item) => {
                        const original = diff.originalById.get(item.productId);
                        const isAdded = !original;
                        const isModified =
                          Boolean(original) &&
                          original!.quantity !== item.quantity;

                        return (
                          <div
                            key={item.productId}
                            data-testid={`edit-draft-item-${item.productId}`}
                            className={`flex flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between ${
                              isAdded || isModified
                                ? "border-(--color-accent-terracotta)/45 bg-(--color-accent-terracotta)/5"
                                : "border-(--color-border) bg-(--color-bg-base)"
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-semibold text-(--color-text-primary)">
                                  {item.name}
                                </p>
                                {isAdded && (
                                  <span className="rounded-full bg-(--color-accent-terracotta)/15 px-2 py-0.5 text-[11px] font-semibold text-(--color-accent-terracotta)">
                                    Agregado
                                  </span>
                                )}
                                {isModified && original && (
                                  <span className="rounded-full border border-(--color-border) bg-(--color-bg-surface) px-2 py-0.5 text-[11px] font-medium text-(--color-text-muted)">
                                    Antes {original.quantity} → {item.quantity}
                                  </span>
                                )}
                              </div>

                              <p className="mt-1 text-xs tabular-nums text-(--color-text-muted)">
                                {formatCurrency(item.unitPrice, orderCurrency)} c/u · Subtotal{" "}
                                <span className="font-semibold text-(--color-text-primary)">
                                  {formatCurrency(
                                    item.unitPrice * item.quantity,
                                    orderCurrency,
                                  )}
                                </span>
                              </p>
                            </div>

                            <div className="flex items-center justify-between gap-2 sm:justify-end">
                              <div className="flex h-10 items-center gap-1.5 rounded-full border border-(--color-border) bg-(--color-bg-surface) px-1">
                                <button
                                  type="button"
                                  disabled={saving || item.quantity <= 1}
                                  onClick={() =>
                                    updateDraftItemQuantity(
                                      item.productId,
                                      item.quantity - 1,
                                    )
                                  }
                                  aria-label={`Reducir cantidad de ${item.name}`}
                                  className="flex size-8 items-center justify-center rounded-full text-(--color-text-primary) transition-colors hover:bg-(--color-bg-subtle) disabled:cursor-not-allowed disabled:opacity-30"
                                >
                                  <Minus size={14} />
                                </button>

                                <span
                                  aria-live="polite"
                                  className="min-w-7 text-center text-sm font-bold tabular-nums text-(--color-text-primary)"
                                >
                                  {item.quantity}
                                </span>

                                <button
                                  type="button"
                                  disabled={saving || item.quantity >= 99}
                                  onClick={() =>
                                    updateDraftItemQuantity(
                                      item.productId,
                                      item.quantity + 1,
                                    )
                                  }
                                  aria-label={`Aumentar cantidad de ${item.name}`}
                                  className="flex size-8 items-center justify-center rounded-full bg-(--color-accent-terracotta) text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
                                >
                                  <Plus size={14} />
                                </button>
                              </div>

                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => removeDraftItem(item.productId)}
                                aria-label={`Quitar ${item.name} del pedido`}
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-(--color-border) bg-(--color-bg-surface) px-3 text-xs font-semibold text-(--color-text-muted) transition-colors hover:border-(--color-danger)/40 hover:text-(--color-danger) disabled:opacity-40"
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                <span>Quitar</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Productos originales eliminados */}
                  {diff.removed.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-(--color-text-subtle)">
                        Productos eliminados ({diff.removed.length})
                      </h3>

                      <div className="divide-y divide-(--color-border) rounded-xl border border-dashed border-(--color-border) bg-(--color-bg-base)">
                        {diff.removed.map((item) => (
                          <div
                            key={item.menuItemId}
                            className="flex items-center justify-between gap-3 px-4 py-3"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium text-(--color-text-muted) line-through">
                                {item.quantity} × {item.name}
                              </p>
                              <p className="mt-0.5 text-[11px] tabular-nums text-(--color-text-subtle)">
                                −{formatCurrency(item.subtotal, orderCurrency)}
                              </p>
                            </div>

                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => restoreOriginalItem(item.menuItemId)}
                              className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-(--color-border) bg-(--color-bg-surface) px-3 text-xs font-semibold text-(--color-text-primary) transition-colors hover:border-(--color-accent-terracotta)"
                            >
                              <RotateCcw size={13} aria-hidden="true" />
                              Restaurar
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                /* Momento 3: Revisar y enviar cambios */
                <div className="space-y-4">
                  {diff.added.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-(--color-accent-terracotta)">
                        Productos agregados ({diff.added.length})
                      </h3>
                      <ul className="divide-y divide-(--color-border) rounded-xl border border-(--color-accent-terracotta)/30 bg-(--color-accent-terracotta)/5">
                        {diff.added.map((item) => (
                          <li
                            key={item.productId}
                            className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
                          >
                            <span className="font-medium text-(--color-text-primary)">
                              + {item.quantity} × {item.name}
                            </span>
                            <span className="shrink-0 font-semibold tabular-nums text-(--color-text-primary)">
                              {formatCurrency(item.unitPrice * item.quantity, orderCurrency)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {diff.modified.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-(--color-text-subtle)">
                        Cantidades modificadas ({diff.modified.length})
                      </h3>
                      <ul className="divide-y divide-(--color-border) rounded-xl border border-(--color-border) bg-(--color-bg-base)">
                        {diff.modified.map((item) => {
                          const orig = diff.originalById.get(item.productId);
                          return (
                            <li
                              key={item.productId}
                              className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-(--color-text-primary)">
                                  {item.quantity} × {item.name}
                                </p>
                                {orig && (
                                  <p className="text-xs text-(--color-text-muted)">
                                    Antes: {orig.quantity} {orig.quantity === 1 ? "unidad" : "unidades"}
                                  </p>
                                )}
                              </div>
                              <span className="shrink-0 font-semibold tabular-nums text-(--color-text-primary)">
                                {formatCurrency(item.unitPrice * item.quantity, orderCurrency)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  {diff.removed.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-(--color-text-subtle)">
                        Productos eliminados ({diff.removed.length})
                      </h3>
                      <ul className="divide-y divide-(--color-border) rounded-xl border border-dashed border-(--color-border) bg-(--color-bg-base)">
                        {diff.removed.map((item) => (
                          <li
                            key={item.menuItemId}
                            className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm text-(--color-text-muted)"
                          >
                            <span className="line-through">
                              {item.quantity} × {item.name}
                            </span>
                            <span className="shrink-0 tabular-nums">
                              −{formatCurrency(item.subtotal, orderCurrency)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {diff.unchanged.length > 0 && (
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-(--color-text-subtle)">
                        Productos conservados ({diff.unchanged.length})
                      </h3>
                      <ul className="divide-y divide-(--color-border) rounded-xl border border-(--color-border) bg-(--color-bg-base)">
                        {diff.unchanged.map((item) => (
                          <li
                            key={item.productId}
                            className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm text-(--color-text-body)"
                          >
                            <span>
                              {item.quantity} × {item.name}
                            </span>
                            <span className="shrink-0 tabular-nums">
                              {formatCurrency(item.unitPrice * item.quantity, orderCurrency)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Comparativa de importes */}
                  <div className="space-y-2 rounded-xl border border-(--color-border) bg-(--color-bg-base) p-4">
                    <div className="flex items-center justify-between text-xs text-(--color-text-muted)">
                      <span>Importe anterior</span>
                      <span className="font-medium tabular-nums text-(--color-text-primary)">
                        {formatCurrency(diff.previousTotal, orderCurrency)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs text-(--color-text-muted)">
                      <span>Diferencia estimada</span>
                      <span
                        className={`font-semibold tabular-nums ${
                          diff.difference > 0
                            ? "text-(--color-accent-terracotta)"
                            : diff.difference < 0
                              ? "text-(--color-status-open)"
                              : "text-(--color-text-muted)"
                        }`}
                      >
                        {diff.difference > 0
                          ? `+${formatCurrency(diff.difference, orderCurrency)}`
                          : diff.difference < 0
                            ? `−${formatCurrency(Math.abs(diff.difference), orderCurrency)}`
                            : "Sin diferencia"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between border-t border-(--color-border) pt-2.5">
                      <span className="text-sm font-semibold text-(--color-text-primary)">
                        Nuevo importe estimado
                      </span>
                      <span className="font-editorial-serif text-xl font-semibold tabular-nums text-(--color-text-primary)">
                        {formatCurrency(diff.nextTotal, orderCurrency)}
                      </span>
                    </div>

                    <p className="text-[11px] leading-relaxed text-(--color-text-muted)">
                      El total definitivo se confirmará cuando el restaurante apruebe la solicitud con precios vigentes de productos nuevos.
                    </p>
                  </div>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-(--color-danger)/30 bg-(--color-danger)/10 px-4 py-3 text-xs font-medium text-(--color-danger)"
                >
                  {error}
                </div>
              )}
            </div>

            {/* Pie fijo con acciones claras */}
            <footer className="shrink-0 border-t border-(--color-border) bg-(--color-bg-surface) px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3.5 sm:px-6 sm:pb-4">
              {step === "edit" ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-(--color-text-muted)">
                      Antes:{" "}
                      <span className="font-medium tabular-nums text-(--color-text-primary)">
                        {formatCurrency(diff.previousTotal, orderCurrency)}
                      </span>
                    </span>
                    <span className="font-semibold text-(--color-text-primary)">
                      Nuevo estimado:{" "}
                      <span className="tabular-nums">
                        {formatCurrency(diff.nextTotal, orderCurrency)}
                      </span>
                    </span>
                  </div>

                  <div className="flex flex-col-reverse gap-2 sm:flex-row">
                    <button
                      type="button"
                      onClick={handleDiscardAndClose}
                      disabled={saving}
                      className="min-h-11 rounded-xl border border-(--color-border) px-4 text-xs font-semibold text-(--color-text-muted) transition-colors hover:text-(--color-text-primary)"
                    >
                      Descartar borrador
                    </button>

                    <button
                      type="button"
                      disabled={!diff.hasChanges || diff.draftItems.length === 0}
                      onClick={() => setStep("review")}
                      className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-(--color-accent-terracotta) px-5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <span>Revisar cambios</span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col-reverse gap-2 sm:flex-row">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setStep("edit")}
                    className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-(--color-border) px-4 text-xs font-semibold text-(--color-text-primary) transition-colors hover:bg-(--color-bg-base) disabled:opacity-50"
                  >
                    <ArrowLeft size={14} aria-hidden="true" />
                    Volver a editar
                  </button>

                  <button
                    type="button"
                    disabled={
                      saving ||
                      hasPendingRequest ||
                      !diff.hasChanges ||
                      diff.draftItems.length === 0
                    }
                    onClick={() => void handleSubmit()}
                    className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-(--color-accent-terracotta) px-5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {saving ? (
                      <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />
                    ) : (
                      <Send size={15} aria-hidden="true" />
                    )}
                    <span>
                      {saving
                        ? "Enviando solicitud…"
                        : "Enviar solicitud de modificación"}
                    </span>
                  </button>
                </div>
              )}
            </footer>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
