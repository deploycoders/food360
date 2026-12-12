"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Ban,
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  Clock3,
  FilePenLine,
  LoaderCircle,
  Radio,
  X,
} from "lucide-react";
import type { OrderPayload } from "@/types";
import { useTenant } from "@/context/TenantContext";
import { useOrderEdit } from "@/context/OrderEditContext";
import { updateOrderReceiptDetails } from "@/lib/order-receipts";
import {
  fetchOrderPushState,
  getClientPushPermission,
  isClientPushSupported,
  subscribeOrderPush,
  unsubscribeOrderPush,
  type ClientPushPermission,
} from "@/lib/order-push";
import { OrderChangeEditor } from "@/components/cart/order-change-editor";

const STATUS_LABELS: Record<OrderPayload["status"], string> = {
  PENDING: "Recibido",
  CONFIRMED: "Confirmado",
  IN_PROGRESS: "En preparación",
  READY: "Listo",
  SERVED: "Servido",
  COMPLETED: "Completado",
  CANCELLED: "Cancelado",
};

const HERO_TITLES: Record<OrderPayload["status"], string> = {
  PENDING: "Pedido recibido",
  CONFIRMED: "Pedido confirmado",
  IN_PROGRESS: "Preparando tu pedido",
  READY: "¡Tu pedido está listo!",
  SERVED: "Pedido entregado en mesa",
  COMPLETED: "Pedido completado",
  CANCELLED: "Pedido cancelado",
};

const STATUS_MESSAGES: Record<OrderPayload["status"], string> = {
  PENDING: "El restaurante ya recibió tu pedido y pronto lo confirmará.",
  CONFIRMED: "Tu pedido fue confirmado. En breve pasará a preparación.",
  IN_PROGRESS: "La cocina ya está preparando tus productos.",
  READY: "Todo está listo para retirar o entregar.",
  SERVED: "Tu pedido fue servido en tu mesa. ¡Buen provecho!",
  COMPLETED: "Tu pedido ha finalizado. ¡Gracias por elegirnos!",
  CANCELLED: "Este pedido fue cancelado y ya no se preparará.",
};

const TAKEAWAY_DELIVERY_STEPS: OrderPayload["status"][] = [
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
  "READY",
  "COMPLETED",
];

const DINE_IN_STEPS: OrderPayload["status"][] = [
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
  "READY",
  "SERVED",
  "COMPLETED",
];

type ChangeRequestStatus = "PENDING" | "ACCEPTED" | "REJECTED";

interface LatestChangeRequestState {
  id: string;
  status: ChangeRequestStatus;
  createdAt?: string | null;
  resolvedAt?: string | null;
}

function getApiBaseUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, "");
  if (!raw) return null;
  return raw.endsWith("/api/v1") ? raw : `${raw}/api/v1`;
}

function EditQueryOpener({ onOpen }: { onOpen: () => void }) {
  const searchParams = useSearchParams();
  const shouldOpen = searchParams.get("edit") === "1";

  useEffect(() => {
    if (!shouldOpen) return;
    queueMicrotask(() => onOpen());

    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      params.delete("edit");
      const remaining = params.toString();
      const cleanUrl = `${window.location.pathname}${
        remaining ? `?${remaining}` : ""
      }${window.location.hash}`;
      window.history.replaceState(window.history.state, "", cleanUrl);
    }
  }, [shouldOpen, onOpen]);

  return null;
}

export function OrderTracking({
  order,
  restaurantName,
  menuHref,
  returnPath,
  onOrderSynced,
}: {
  order: OrderPayload;
  restaurantName?: string;
  menuHref: string;
  returnPath: string;
  onOrderSynced?: (
    patch: Partial<
      Pick<
        OrderPayload,
        "status" | "items" | "total" | "itemCount" | "currencySnapshot"
      >
    >,
  ) => void;
}) {
  const { restaurantPublicId, currency } = useTenant();
  const { draft, discardEditDraft } = useOrderEdit();

  const [status, setStatus] = useState<OrderPayload["status"]>(order.status);
  const [connected, setConnected] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [latestRequest, setLatestRequest] =
    useState<LatestChangeRequestState | null>(null);

  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const [liveAlert, setLiveAlert] = useState<string | null>(null);
  const previousStatusRef = useRef<OrderPayload["status"]>(order.status);
  const seenResolvedRequestIdRef = useRef<string | null>(null);
  const onOrderSyncedRef = useRef(onOrderSynced);

  const [pushSupported, setPushSupported] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushPermission, setPushPermission] =
    useState<ClientPushPermission>("unsupported");
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);

  useEffect(() => {
    onOrderSyncedRef.current = onOrderSynced;
  }, [onOrderSynced]);

  useEffect(() => {
    const supported = isClientPushSupported();
    queueMicrotask(() => {
      setPushSupported(supported);
      setPushPermission(getClientPushPermission());
    });
    if (!supported) return;

    let active = true;
    void fetchOrderPushState(order.id, order.trackingToken).then((state) => {
      if (!active) return;
      setPushEnabled(state.enabled);
      setPushSubscribed(state.subscribed);
    });
    return () => {
      active = false;
    };
  }, [order.id, order.trackingToken]);

  const handleOpenFromQuery = useCallback(() => {
    if (status === "PENDING" || status === "CONFIRMED") {
      setEditorOpen(true);
    }
  }, [status]);

  useEffect(() => {
    const baseUrl = getApiBaseUrl();
    if (!baseUrl) return;

    const controller = new AbortController();
    let fallbackTimer: ReturnType<typeof setInterval> | undefined;

    const applyOrderPatch = (
      patch: Partial<
        Pick<
          OrderPayload,
          "status" | "items" | "total" | "itemCount" | "currencySnapshot"
        >
      >,
    ) => {
      if (patch.status) {
        if (previousStatusRef.current !== patch.status) {
          previousStatusRef.current = patch.status;
          setLiveAlert(STATUS_MESSAGES[patch.status]);
        }
        setStatus(patch.status);
        if (patch.status !== "PENDING" && patch.status !== "CONFIRMED") {
          discardEditDraft(order.id);
          setEditorOpen(false);
        }
      }

      if (restaurantPublicId && order.publicOrderCode) {
        updateOrderReceiptDetails(restaurantPublicId, order.publicOrderCode, patch);
      }
      onOrderSyncedRef.current?.(patch);
    };

    const refresh = async () => {
      try {
        const response = await fetch(
          `${baseUrl}/public/orders/${encodeURIComponent(order.id)}/status`,
          {
            headers: { "x-order-tracking-token": order.trackingToken },
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (!response.ok) return;
        const body: unknown = await response.json();
        if (typeof body !== "object" || body === null || !("data" in body)) {
          return;
        }

        const data = (
          body as {
            data?: {
              status?: unknown;
              total_amount?: unknown;
              currency_snapshot?: unknown;
              item_count?: unknown;
              items?: unknown;
              latest_change_request?: {
                id?: unknown;
                status?: unknown;
                created_at?: unknown;
                resolved_at?: unknown;
              } | null;
            };
          }
        ).data;

        const patch: Partial<
          Pick<
            OrderPayload,
            "status" | "items" | "total" | "itemCount" | "currencySnapshot"
          >
        > = {};

        if (typeof data?.status === "string" && data.status in STATUS_LABELS) {
          patch.status = data.status as OrderPayload["status"];
        }

        if (Array.isArray(data?.items)) {
          const parsedItems = data.items.flatMap((entry): OrderPayload["items"] => {
            if (!entry || typeof entry !== "object") return [];
            const row = entry as Record<string, unknown>;
            const productId = row.product_id;
            const name = row.name;
            const quantity = Number(row.quantity);
            const unitPrice = Number(row.unit_price);
            const subtotal = Number(row.subtotal);
            if (
              typeof productId !== "string" ||
              typeof name !== "string" ||
              !Number.isSafeInteger(quantity) ||
              quantity < 1 ||
              !Number.isFinite(unitPrice) ||
              !Number.isFinite(subtotal)
            ) {
              return [];
            }
            return [{ menuItemId: productId, name, quantity, unitPrice, subtotal }];
          });

          if (parsedItems.length > 0) {
            patch.items = parsedItems;
            patch.itemCount =
              typeof data.item_count === "number" && Number.isSafeInteger(data.item_count)
                ? data.item_count
                : parsedItems.reduce((sum, item) => sum + item.quantity, 0);
          }
        }

        if (
          typeof data?.total_amount === "number" &&
          Number.isFinite(data.total_amount)
        ) {
          patch.total = data.total_amount;
        }

        if (typeof data?.currency_snapshot === "string") {
          patch.currencySnapshot = data.currency_snapshot;
        }

        if (Object.keys(patch).length > 0) {
          applyOrderPatch(patch);
        }

        const latestReq = data?.latest_change_request;
        if (
          latestReq &&
          typeof latestReq.id === "string" &&
          (latestReq.status === "PENDING" ||
            latestReq.status === "ACCEPTED" ||
            latestReq.status === "REJECTED")
        ) {
          const nextReq: LatestChangeRequestState = {
            id: latestReq.id,
            status: latestReq.status,
            createdAt:
              typeof latestReq.created_at === "string"
                ? latestReq.created_at
                : null,
            resolvedAt:
              typeof latestReq.resolved_at === "string"
                ? latestReq.resolved_at
                : null,
          };
          setLatestRequest(nextReq);

          if (nextReq.status === "ACCEPTED" || nextReq.status === "REJECTED") {
            const key = `${nextReq.id}:${nextReq.status}`;
            if (seenResolvedRequestIdRef.current !== key) {
              seenResolvedRequestIdRef.current = key;
              setLiveAlert(
                nextReq.status === "ACCEPTED"
                  ? "El restaurante aceptó tu modificación y actualizó tu pedido."
                  : "El restaurante rechazó tu solicitud de modificación. Tu pedido original se mantiene.",
              );
            }
          }
        } else {
          setLatestRequest(null);
        }
      } catch {
        // Conservar el último estado confirmado ante fallos de red transitorios.
      }
    };

    const handleSwMessage = (event: MessageEvent) => {
      const msg = event.data as {
        type?: unknown;
        payload?: { orderId?: unknown } | null;
      } | null;
      if (
        msg?.type === "FOOD360_ORDER_PUSH_RECEIVED" &&
        (!msg.payload?.orderId || msg.payload.orderId === order.id)
      ) {
        void refresh();
      }
    };

    const swContainer =
      typeof navigator !== "undefined" && "serviceWorker" in navigator
        ? navigator.serviceWorker
        : null;
    swContainer?.addEventListener("message", handleSwMessage);

    const connect = async () => {
      try {
        const response = await fetch(
          `${baseUrl}/public/orders/${encodeURIComponent(order.id)}/stream`,
          {
            headers: { "x-order-tracking-token": order.trackingToken },
            cache: "no-store",
            signal: controller.signal,
          },
        );
        if (!response.ok || !response.body) throw new Error("stream unavailable");
        setConnected(true);
        void refresh();

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!controller.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const line = frame
              .split("\n")
              .find((entry) => entry.startsWith("data: "));
            if (!line) continue;
            try {
              const data = JSON.parse(line.slice(6)) as { status?: unknown };
              if (
                typeof data.status === "string" &&
                data.status in STATUS_LABELS
              ) {
                applyOrderPatch({ status: data.status as OrderPayload["status"] });
                void refresh();
              }
            } catch {
              // Ignorar tramas malformadas.
            }
          }
        }
        if (!controller.signal.aborted) throw new Error("tracking stream ended");
      } catch {
        if (!controller.signal.aborted) {
          setConnected(false);
          void refresh();
          fallbackTimer = setInterval(() => void refresh(), 8_000);
        }
      }
    };

    void connect();
    return () => {
      controller.abort();
      if (fallbackTimer) clearInterval(fallbackTimer);
      swContainer?.removeEventListener("message", handleSwMessage);
    };
  }, [
    order.id,
    order.trackingToken,
    order.publicOrderCode,
    restaurantPublicId,
    discardEditDraft,
  ]);

  const isCancelled = status === "CANCELLED";
  const isFinalStatus = status === "COMPLETED" || status === "CANCELLED";
  const statusSteps =
    order.origin === "DINE_IN" ? DINE_IN_STEPS : TAKEAWAY_DELIVERY_STEPS;
  const currentIndex = (statusSteps as readonly string[]).indexOf(status);

  const hasPendingChangeRequest = latestRequest?.status === "PENDING";
  const canRequestChange =
    (status === "PENDING" || status === "CONFIRMED") &&
    !hasPendingChangeRequest;
  const canCancelPublicly = status === "PENDING";
  const hasSavedDraft = Boolean(draft && draft.orderId === order.id);

  const handleTogglePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    setPushFeedback(null);

    try {
      if (pushSubscribed) {
        const ok = await unsubscribeOrderPush(order.id, order.trackingToken);
        if (ok) {
          setPushSubscribed(false);
          setPushFeedback("Avisos desactivados para este pedido.");
        } else {
          setPushFeedback("No se pudieron desactivar los avisos.");
        }
        return;
      }

      const result = await subscribeOrderPush(order.id, order.trackingToken);
      setPushPermission(getClientPushPermission());

      if (result.status === "subscribed") {
        setPushSubscribed(true);
        setPushFeedback(
          "Te avisaremos si cambiamos el estado mientras no tengas esta pantalla visible.",
        );
      } else if (result.status === "denied") {
        setPushFeedback(
          "Permiso denegado. Puedes seguir viendo el estado aquí en tiempo real.",
        );
      } else if (result.status === "unsupported") {
        setPushFeedback(
          "Tu navegador no admite avisos Push. Mantén esta página para ver actualizaciones.",
        );
      } else {
        setPushFeedback(result.error);
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleCancelOrder = async () => {
    const baseUrl = getApiBaseUrl();
    if (!baseUrl) {
      setCancelError("El servicio de seguimiento no está configurado.");
      return;
    }

    setCancelling(true);
    setCancelError(null);
    try {
      const response = await fetch(
        `${baseUrl}/public/orders/${encodeURIComponent(order.id)}/cancel`,
        {
          method: "POST",
          headers: {
            "x-order-tracking-token": order.trackingToken,
          },
          cache: "no-store",
        },
      );
      const body = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!response.ok) {
        throw new Error(body?.error ?? "No se pudo cancelar el pedido.");
      }

      previousStatusRef.current = "CANCELLED";
      setStatus("CANCELLED");
      setConfirmingCancel(false);
      setLatestRequest(null);
      discardEditDraft(order.id);
      setLiveAlert("Tu pedido fue cancelado.");

      if (restaurantPublicId && order.publicOrderCode) {
        updateOrderReceiptDetails(restaurantPublicId, order.publicOrderCode, {
          status: "CANCELLED",
        });
      }
      onOrderSynced?.({ status: "CANCELLED" });
    } catch (error) {
      setCancelError(
        error instanceof Error ? error.message : "No se pudo cancelar el pedido.",
      );
    } finally {
      setCancelling(false);
    }
  };

  const progressPercentage =
    isCancelled || statusSteps.length <= 1
      ? 0
      : Math.max(
          8,
          Math.round((Math.max(0, currentIndex) / (statusSteps.length - 1)) * 100),
        );

  return (
    <>
      <Suspense fallback={null}>
        <EditQueryOpener onOpen={handleOpenFromQuery} />
      </Suspense>

      <section
        aria-label="Estado y seguimiento del pedido"
        aria-live="polite"
        className="overflow-hidden rounded-2xl border border-(--color-border) bg-(--color-bg-surface)"
      >
        {/* Hero protagonista del estado actual */}
        <div className="border-b border-(--color-border) p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-(--color-text-muted)">
              {restaurantName && (
                <>
                  <span className="font-semibold text-(--color-text-primary)">
                    {restaurantName}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span className="font-mono font-semibold text-(--color-text-primary)">
                {order.publicOrderCode}
              </span>
            </div>

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                connected
                  ? "border-(--color-status-open)/30 bg-(--color-status-open)/10 text-(--color-status-open)"
                  : "border-(--color-border) bg-(--color-bg-base) text-(--color-text-muted)"
              }`}
            >
              <Radio size={12} aria-hidden="true" />
              {connected ? "Seguimiento en vivo" : "Estado confirmado"}
            </span>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
                  isCancelled
                    ? "bg-(--color-danger)/15 text-(--color-danger)"
                    : status === "COMPLETED" || status === "READY"
                      ? "bg-(--color-status-open)/15 text-(--color-status-open)"
                      : "bg-(--color-accent-terracotta)/15 text-(--color-accent-terracotta)"
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    isCancelled
                      ? "bg-(--color-danger)"
                      : status === "COMPLETED" || status === "READY"
                        ? "bg-(--color-status-open)"
                        : "bg-(--color-accent-terracotta)"
                  }`}
                />
                {STATUS_LABELS[status]}
              </span>
            </div>

            <h1 className="font-editorial-serif text-2xl font-semibold tracking-tight text-(--color-text-primary) sm:text-3xl">
              {HERO_TITLES[status]}
            </h1>

            <p className="max-w-xl text-sm leading-relaxed text-(--color-text-muted)">
              {STATUS_MESSAGES[status]}
            </p>
          </div>

          {/* Barra visual y cronología de progreso */}
          {!isCancelled && (
            <div className="mt-6">
              <div
                aria-hidden="true"
                className="mb-4 h-1.5 w-full overflow-hidden rounded-full bg-(--color-bg-subtle)"
              >
                <div
                  className="h-full rounded-full bg-(--color-accent-terracotta) transition-all duration-500 ease-out"
                  style={{ width: `${progressPercentage}%` }}
                />
              </div>

              <ol
                className={`grid grid-cols-1 gap-2.5 sm:gap-2 ${
                  statusSteps.length === 6 ? "sm:grid-cols-6" : "sm:grid-cols-5"
                }`}
              >
                {statusSteps.map((step, index) => {
                  const isCompleted = index < currentIndex;
                  const isCurrent = index === currentIndex;
                  return (
                    <li
                      key={step}
                      aria-current={isCurrent ? "step" : undefined}
                      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 text-xs transition-colors sm:flex-col sm:items-start sm:gap-1.5 sm:border-0 sm:bg-transparent sm:p-0 ${
                        isCurrent
                          ? "border-(--color-accent-terracotta)/40 bg-(--color-accent-terracotta)/5"
                          : "border-(--color-border-subtle) bg-(--color-bg-base) sm:bg-transparent"
                      }`}
                    >
                      <span
                        className={`flex size-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold ${
                          isCompleted || isCurrent
                            ? "border-(--color-accent-terracotta) bg-(--color-accent-terracotta) text-white"
                            : "border-(--color-border) bg-(--color-bg-surface) text-(--color-text-muted)"
                        }`}
                      >
                        {isCompleted ? <Check size={12} strokeWidth={2.5} /> : index + 1}
                      </span>

                      <span
                        className={
                          isCurrent
                            ? "font-semibold text-(--color-text-primary)"
                            : isCompleted
                              ? "font-medium text-(--color-text-body)"
                              : "text-(--color-text-muted)"
                        }
                      >
                        {STATUS_LABELS[step]}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}
        </div>

        {/* Alertas de actividad y solicitudes */}
        <div className="space-y-4 p-5 sm:p-6">
          {liveAlert && (
            <div
              role="status"
              className="flex items-start justify-between gap-3 rounded-xl border border-(--color-accent-terracotta)/30 bg-(--color-accent-terracotta)/10 px-4 py-3 text-xs text-(--color-text-primary)"
            >
              <span className="flex items-start gap-2.5 font-medium leading-relaxed">
                <CheckCircle2
                  size={16}
                  className="mt-0.5 shrink-0 text-(--color-accent-terracotta)"
                  aria-hidden="true"
                />
                {liveAlert}
              </span>
              <button
                type="button"
                onClick={() => setLiveAlert(null)}
                aria-label="Cerrar aviso"
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-(--color-text-muted) hover:text-(--color-text-primary)"
              >
                <X size={15} />
              </button>
            </div>
          )}

          {hasPendingChangeRequest && (
            <div
              role="status"
              data-testid="pending-change-request-banner"
              className="flex items-start gap-3 rounded-xl border border-(--color-accent-terracotta)/35 bg-(--color-bg-base) px-4 py-3.5"
            >
              <Clock3
                size={18}
                className="mt-0.5 shrink-0 text-(--color-accent-terracotta)"
                aria-hidden="true"
              />
              <div>
                <p className="text-xs font-semibold text-(--color-text-primary)">
                  Solicitud de modificación recibida · Pendiente de revisión
                </p>
                <p className="mt-1 text-xs leading-relaxed text-(--color-text-muted)">
                  El restaurante está revisando los cambios solicitados. Cuando los apruebe o rechace, el comprobante se actualizará automáticamente aquí.
                </p>
              </div>
            </div>
          )}

          {/* Jerarquía de acciones disponibles según estado real */}
          {(!isFinalStatus || canRequestChange || canCancelPublicly) && (
            <div className="space-y-3">
              {/* 1. Modificar pedido */}
              {canRequestChange && (
                <div className="flex flex-col gap-3 rounded-xl border border-(--color-border) bg-(--color-bg-base) p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-(--color-text-primary)">
                      ¿Necesitas ajustar tu pedido?
                    </p>
                    <p className="mt-0.5 text-xs text-(--color-text-muted)">
                      {hasSavedDraft
                        ? "Tienes un borrador de modificación en progreso listo para revisar."
                        : "Cambia cantidades, quita platos o agrega nuevos productos antes de que entre en cocina."}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setEditorOpen(true)}
                    className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-(--color-accent-terracotta) px-4 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                  >
                    <FilePenLine size={15} aria-hidden="true" />
                    {hasSavedDraft ? "Continuar modificación" : "Modificar pedido"}
                  </button>
                </div>
              )}

              {/* 2. Recibir notificaciones Push (voluntario) */}
              {!isFinalStatus && pushSupported && pushEnabled && (
                <div className="rounded-xl border border-(--color-border) bg-(--color-bg-base) p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-3">
                      {pushSubscribed ? (
                        <BellRing
                          size={18}
                          className="mt-0.5 shrink-0 text-(--color-status-open)"
                          aria-hidden="true"
                        />
                      ) : (
                        <Bell
                          size={18}
                          className="mt-0.5 shrink-0 text-(--color-text-muted)"
                          aria-hidden="true"
                        />
                      )}
                      <div>
                        <p className="text-sm font-semibold text-(--color-text-primary)">
                          {pushSubscribed
                            ? "Avisos del pedido activados"
                            : "Recibir avisos sobre mi pedido"}
                        </p>
                        <p className="mt-0.5 text-xs leading-relaxed text-(--color-text-muted)">
                          {pushPermission === "denied"
                            ? "El navegador bloqueó los avisos. Esta pantalla seguirá actualizándose en vivo."
                            : pushSubscribed
                              ? "Te notificaremos en este dispositivo si cambias de pestaña o aplicación."
                              : "Entérate cuando el restaurante confirme, prepare o tenga listo tu pedido."}
                        </p>
                      </div>
                    </div>

                    {pushPermission !== "denied" && (
                      <button
                        type="button"
                        disabled={pushBusy}
                        onClick={() => void handleTogglePush()}
                        className={`inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold transition disabled:opacity-50 ${
                          pushSubscribed
                            ? "border border-(--color-border) bg-(--color-bg-surface) text-(--color-text-primary) hover:border-(--color-border-dark)"
                            : "border border-(--color-border) bg-(--color-bg-surface) text-(--color-text-primary) hover:border-(--color-accent-terracotta)"
                        }`}
                      >
                        {pushBusy ? (
                          <LoaderCircle size={14} className="animate-spin" />
                        ) : pushSubscribed ? (
                          <BellOff size={14} />
                        ) : (
                          <Bell size={14} />
                        )}
                        {pushSubscribed
                          ? "Desactivar avisos"
                          : "Activar notificaciones"}
                      </button>
                    )}
                  </div>

                  {pushFeedback && (
                    <p className="mt-2.5 text-xs text-(--color-text-muted)">
                      {pushFeedback}
                    </p>
                  )}
                </div>
              )}

              {/* 3. Cancelar pedido (solo PENDING) */}
              {canCancelPublicly && (
                <div className="pt-1">
                  {confirmingCancel ? (
                    <div className="rounded-xl border border-(--color-danger)/35 bg-(--color-danger)/5 p-4 text-xs">
                      <p className="text-sm font-semibold text-(--color-text-primary)">
                        ¿Confirmas que deseas cancelar este pedido?
                      </p>
                      <p className="mt-1 text-xs text-(--color-text-muted)">
                        Esta acción notificará al restaurante y no se podrá deshacer.
                      </p>
                      {cancelError && (
                        <p role="alert" className="mt-2 font-medium text-(--color-danger)">
                          {cancelError}
                        </p>
                      )}
                      <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row">
                        <button
                          type="button"
                          onClick={() => setConfirmingCancel(false)}
                          disabled={cancelling}
                          className="min-h-10 flex-1 rounded-xl border border-(--color-border) bg-(--color-bg-surface) px-4 text-xs font-semibold text-(--color-text-primary)"
                        >
                          Mantener pedido
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCancelOrder()}
                          disabled={cancelling}
                          className="min-h-10 flex-1 rounded-xl bg-(--color-danger) px-4 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                          {cancelling ? "Cancelando…" : "Sí, cancelar pedido"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmingCancel(true)}
                      className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-(--color-border) px-4 text-xs font-semibold text-(--color-text-muted) transition-colors hover:border-(--color-danger)/40 hover:text-(--color-danger)"
                    >
                      <Ban size={14} aria-hidden="true" />
                      Cancelar pedido
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      <OrderChangeEditor
        isOpen={editorOpen}
        order={order}
        currency={currency}
        menuHref={menuHref}
        returnPath={returnPath}
        hasPendingRequest={hasPendingChangeRequest}
        onClose={() => setEditorOpen(false)}
        onSubmitted={(requestId) => {
          setEditorOpen(false);
          setLatestRequest({
            id: requestId,
            status: "PENDING",
            createdAt: new Date().toISOString(),
            resolvedAt: null,
          });
          setLiveAlert(
            "Tu solicitud de modificación fue enviada al restaurante para su aprobación.",
          );
        }}
      />
    </>
  );
}
