"use client";

import { useEffect, useState } from "react";
import { Minus, Plus, Send } from "lucide-react";
import type { OrderPayload } from "@/types";

const STATUS_LABELS: Record<OrderPayload["status"], string> = {
  PENDING: "Recibido",
  CONFIRMED: "Confirmado",
  IN_PROGRESS: "En preparación",
  READY: "Listo",
  SERVED: "Entregado en la mesa",
  COMPLETED: "Completado",
  CANCELLED: "Cancelado",
};

const STATUS_STEPS: OrderPayload["status"][] = [
  "PENDING",
  "CONFIRMED",
  "IN_PROGRESS",
  "READY",
  "COMPLETED",
];

export function OrderTracking({ order }: { order: OrderPayload }) {
  const [status, setStatus] = useState(order.status);
  const [connected, setConnected] = useState(false);
  const [editing, setEditing] = useState(false);
  const [savingRequest, setSavingRequest] = useState(false);
  const [requestSent, setRequestSent] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [quantities, setQuantities] = useState<Record<string, number>>({});

  useEffect(() => {
    setQuantities(Object.fromEntries(order.items.map((item) => [item.menuItemId, item.quantity])));
  }, [order.id, order.items]);

  useEffect(() => {
    const baseUrl = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, "");
    if (!baseUrl) return;

    const controller = new AbortController();
    let fallbackTimer: ReturnType<typeof setInterval> | undefined;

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
        if (typeof body === "object" && body !== null && "data" in body) {
          const data = (body as { data?: { status?: unknown } }).data;
          if (
            typeof data?.status === "string" &&
            data.status in STATUS_LABELS
          ) {
            setStatus(data.status as OrderPayload["status"]);
          }
        }
      } catch {
        // Keep the last confirmed status during transient network failures.
      }
    };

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
            const line = frame.split("\n").find((entry) => entry.startsWith("data: "));
            if (!line) continue;
            try {
              const data = JSON.parse(line.slice(6)) as { status?: unknown };
              if (typeof data.status === "string" && data.status in STATUS_LABELS) {
                setStatus(data.status as OrderPayload["status"]);
              }
            } catch {
              // Ignore malformed frames and keep the latest valid state.
            }
          }
        }
        if (!controller.signal.aborted) throw new Error("tracking stream ended");
      } catch {
        if (!controller.signal.aborted) {
          setConnected(false);
          void refresh();
          fallbackTimer = setInterval(() => void refresh(), 15_000);
        }
      }
    };

    void connect();
    return () => {
      controller.abort();
      if (fallbackTimer) clearInterval(fallbackTimer);
    };
  }, [order.id, order.trackingToken]);

  const isCancelled = status === "CANCELLED";
  const statusSteps = order.origin === "DINE_IN"
    ? (["PENDING", "CONFIRMED", "IN_PROGRESS", "READY", "SERVED", "COMPLETED"] as const)
    : STATUS_STEPS;
  const currentIndex = (statusSteps as readonly string[]).indexOf(status);
  const canRequestChange = status === "PENDING" || status === "CONFIRMED";

  const submitChangeRequest = async () => {
    const baseUrl = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, "");
    if (!baseUrl) return setRequestError("El servicio de seguimiento no está configurado.");
    const items = order.items.flatMap((item) => {
      const quantity = quantities[item.menuItemId] ?? item.quantity;
      return quantity > 0 ? [{ product_id: item.menuItemId, quantity }] : [];
    });
    if (items.length === 0) return setRequestError("Mantén al menos un producto en el pedido.");

    setSavingRequest(true);
    setRequestError(null);
    try {
      const response = await fetch(`${baseUrl}/public/orders/${encodeURIComponent(order.id)}/change-requests`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-order-tracking-token": order.trackingToken,
        },
        cache: "no-store",
        body: JSON.stringify({ items }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message = typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
          ? body.error
          : "No se pudo enviar la solicitud.";
        throw new Error(message);
      }
      setRequestSent(true);
      setEditing(false);
    } catch (error) {
      setRequestError(error instanceof Error ? error.message : "No se pudo enviar la solicitud.");
    } finally {
      setSavingRequest(false);
    }
  };

  return (
    <section
      aria-label="Seguimiento del pedido"
      aria-live="polite"
      className="mt-4 rounded-lg border border-(--color-border) bg-(--color-bg-base) p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-semibold text-(--color-text-primary)">
          Seguimiento del pedido
        </h3>
        <span className="text-[10px] text-(--color-text-muted)">
          {connected ? "Actualización en tiempo real" : "Estado confirmado"}
        </span>
      </div>
      {isCancelled ? (
        <p className="mt-3 text-sm font-semibold text-(--color-accent-terracotta)">
          {STATUS_LABELS[status]}
        </p>
      ) : (
        <ol className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-5">
          {statusSteps.map((step, index) => (
            <li key={step} className="flex min-w-0 items-center gap-2 text-[10px]">
              <span
                className={`flex size-5 shrink-0 items-center justify-center rounded-full border text-[9px] font-semibold ${index <= currentIndex ? "border-(--color-accent-terracotta) bg-(--color-accent-terracotta) text-white" : "border-(--color-border) text-(--color-text-muted)"}`}
              >
                {index + 1}
              </span>
              <span className={index <= currentIndex ? "font-medium text-(--color-text-primary)" : "text-(--color-text-muted)"}>
                {STATUS_LABELS[step]}
              </span>
            </li>
          ))}
        </ol>
      )}
      {canRequestChange && !requestSent && (
        <div className="mt-4 border-t border-(--color-border) pt-3">
          {editing ? (
            <div className="space-y-2">
              {order.items.map((item) => (
                <div key={item.menuItemId} className="flex items-center justify-between gap-3 text-xs">
                  <span className="min-w-0 truncate text-(--color-text-primary)">{item.name}</span>
                  <div className="flex shrink-0 items-center gap-2">
                    <button type="button" aria-label={`Quitar una unidad de ${item.name}`} onClick={() => setQuantities((current) => ({ ...current, [item.menuItemId]: Math.max(0, (current[item.menuItemId] ?? item.quantity) - 1) }))} className="flex size-8 items-center justify-center rounded-md border border-(--color-border)"><Minus size={13} /></button>
                    <span className="w-4 text-center tabular-nums">{quantities[item.menuItemId] ?? item.quantity}</span>
                    <button type="button" aria-label={`Añadir una unidad de ${item.name}`} onClick={() => setQuantities((current) => ({ ...current, [item.menuItemId]: Math.min(99, (current[item.menuItemId] ?? item.quantity) + 1) }))} className="flex size-8 items-center justify-center rounded-md border border-(--color-border)"><Plus size={13} /></button>
                  </div>
                </div>
              ))}
              {requestError && <p role="alert" className="text-xs text-(--color-accent-terracotta)">{requestError}</p>}
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={() => setEditing(false)} disabled={savingRequest} className="min-h-9 flex-1 rounded-lg border border-(--color-border) px-3 text-xs font-medium">Cancelar</button>
                <button type="button" onClick={() => void submitChangeRequest()} disabled={savingRequest} className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-(--color-accent-terracotta) px-3 text-xs font-semibold text-white disabled:opacity-60"><Send size={13} />{savingRequest ? "Enviando…" : "Enviar solicitud"}</button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="text-[10px] text-(--color-text-muted)">{requestSent ? "Solicitud enviada al restaurante." : "Aún puedes solicitar un cambio antes de que inicie la preparación."}</p>
              {!requestSent && <button type="button" onClick={() => setEditing(true)} className="shrink-0 rounded-lg border border-(--color-border) px-3 py-2 text-[10px] font-semibold text-(--color-text-primary)">Solicitar cambio</button>}
            </div>
          )}
        </div>
      )}
      {requestSent && <p className="mt-3 text-xs text-(--color-forest)">Tu solicitud de cambio fue recibida. El restaurante deberá revisarla.</p>}
    </section>
  );
}
