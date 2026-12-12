"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  FilePenLine,
  Filter,
  LoaderCircle,
  RefreshCw,
  ShoppingBag,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { AdminNotification } from "@food360/types";

import { useAuth } from "@/context/AuthContext";
import { useRestaurant } from "@/context/RestaurantContext";
import { createClient } from "@/lib/supabase/client";
import {
  emitNotificationsSync,
  getNotificationOrderTarget,
  NOTIFICATIONS_SYNC_EVENT,
  type NotificationsSyncDetail,
} from "@/lib/hooks/use-notifications";
import { notificationsService } from "@/services/notifications.service";
import {
  getBrowserPushPermission,
  getExistingAdminPushSubscription,
  isBrowserPushSupported,
  requestAndCreateAdminPushSubscription,
  unsubscribeBrowserAdminPush,
  type BrowserPushPermission,
} from "@/lib/push/web-push-client";

const PAGE_SIZE = 20;

const EVENT_TYPE_OPTIONS = [
  { value: "all", label: "Todos los eventos" },
  { value: "PUBLIC_ORDER_CREATED", label: "Nuevos pedidos públicos" },
  { value: "ORDER_STATUS_CHANGED", label: "Cambios de estado" },
  { value: "PUBLIC_ORDER_CHANGE_REQUESTED", label: "Solicitudes de cambio" },
  { value: "PUBLIC_ORDER_CHANGE_RESOLVED", label: "Cambios resueltos" },
  { value: "PUBLIC_ORDER_CANCELLED", label: "Cancelaciones públicas" },
] as const;

interface RealtimeNotificationRow {
  id: string;
  restaurant_id: string;
  user_id: string | null;
  order_id: string | null;
  public_order_code: string | null;
  title: string;
  message: string;
  type: string | null;
  is_read: boolean | null;
  read_at: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

function mapRealtimeRow(row: RealtimeNotificationRow): AdminNotification {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    userId: row.user_id,
    orderId: row.order_id,
    publicOrderCode: row.public_order_code,
    title: row.title,
    message: row.message,
    type: row.type ?? "INFO",
    isRead: Boolean(row.is_read),
    readAt: row.read_at,
    metadata:
      row.metadata && typeof row.metadata === "object" ? row.metadata : {},
    createdAt: row.created_at,
  };
}

function getEventBadge(type: string, metadata?: Record<string, unknown>) {
  switch (type) {
    case "PUBLIC_ORDER_CREATED":
      return {
        label: "Nuevo pedido",
        badgeClass: "border-accent/20 bg-accent/10 text-accent",
        icon: <ShoppingBag className="h-4 w-4 text-accent" aria-hidden="true" />,
      };
    case "PUBLIC_ORDER_CHANGE_REQUESTED":
      return {
        label: "Solicitud de cambio",
        badgeClass: "border-warning/20 bg-warning/10 text-warning",
        icon: <FilePenLine className="h-4 w-4 text-warning" aria-hidden="true" />,
      };
    case "PUBLIC_ORDER_CHANGE_RESOLVED":
      return {
        label: "Cambio resuelto",
        badgeClass: "border-warning/20 bg-warning/10 text-warning",
        icon: <FilePenLine className="h-4 w-4 text-warning" aria-hidden="true" />,
      };
    case "PUBLIC_ORDER_CANCELLED":
      return {
        label: "Cancelación pública",
        badgeClass: "border-destructive/20 bg-destructive/10 text-destructive",
        icon: <XCircle className="h-4 w-4 text-destructive" aria-hidden="true" />,
      };
    case "ORDER_STATUS_CHANGED": {
      const nextStatus =
        typeof metadata?.new_status === "string" ? metadata.new_status : "";
      if (nextStatus === "CANCELLED") {
        return {
          label: "Pedido cancelado",
          badgeClass: "border-destructive/20 bg-destructive/10 text-destructive",
          icon: <XCircle className="h-4 w-4 text-destructive" aria-hidden="true" />,
        };
      }
      if (["READY", "SERVED", "COMPLETED"].includes(nextStatus)) {
        return {
          label: "Estado de pedido",
          badgeClass: "border-success/20 bg-success/10 text-success",
          icon: <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />,
        };
      }
      return {
        label: "Estado de pedido",
        badgeClass: "border-accent/20 bg-accent/10 text-accent",
        icon: <Clock className="h-4 w-4 text-accent" aria-hidden="true" />,
      };
    }
    default:
      return {
        label: "Sistema",
        badgeClass: "border-border bg-muted text-muted-foreground",
        icon: <Bell className="h-4 w-4 text-muted-foreground" aria-hidden="true" />,
      };
  }
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export default function NotificationsPage() {
  const { user } = useAuth();
  const { restaurantId, loading: restaurantLoading } = useRestaurant();
  const userId = user?.id ?? null;

  const [items, setItems] = useState<AdminNotification[]>([]);
  const [statusFilter, setStatusFilter] = useState<"all" | "unread" | "read">("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [unreadCount, setUnreadCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pushSupported, setPushSupported] = useState(false);
  const [pushConfigured, setPushConfigured] = useState(false);
  const [pushPermission, setPushPermission] =
    useState<BrowserPushPermission>("unsupported");
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  const seenIdsRef = useRef<Set<string>>(new Set());
  const markingReadIdsRef = useRef<Set<string>>(new Set());

  const loadPage = useCallback(
    async (offset: number, append: boolean, silent = false) => {
      if (!restaurantId) return;
      if (append) setLoadingMore(true);
      else if (!silent) setLoading(true);
      setError(null);

      try {
        const response = await notificationsService.list({
          limit: PAGE_SIZE,
          offset,
          status: statusFilter,
          type: typeFilter,
        });
        const nextRows = response.data ?? [];
        if (!append) {
          seenIdsRef.current = new Set(nextRows.map((row) => row.id));
        } else {
          for (const row of nextRows) seenIdsRef.current.add(row.id);
        }
        setItems((prev) => (append ? [...prev, ...nextRows] : nextRows));
        setUnreadCount(response.meta?.unreadCount ?? 0);
        setTotal(response.meta?.total ?? 0);
        setHasMore(Boolean(response.meta?.hasMore));
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof Error
              ? err.message
              : "No se pudo cargar el historial de notificaciones.",
          );
        }
      } finally {
        if (!silent) setLoading(false);
        setLoadingMore(false);
      }
    },
    [restaurantId, statusFilter, typeFilter],
  );

  const loadPushState = useCallback(async () => {
    const supported = isBrowserPushSupported();
    setPushSupported(supported);
    setPushPermission(getBrowserPushPermission());
    if (!restaurantId) return;

    try {
      const existing = supported ? await getExistingAdminPushSubscription() : null;
      const status = await notificationsService.getPushStatus(existing?.endpoint);
      setPushConfigured(status.enabled);
      setPushSubscribed(Boolean(existing && status.subscribed));
    } catch {
      setPushConfigured(false);
      setPushSubscribed(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    if (restaurantLoading) return;
    if (!restaurantId) {
      setItems([]);
      setUnreadCount(0);
      setTotal(0);
      setHasMore(false);
      setLoading(false);
      seenIdsRef.current = new Set();
      return;
    }
    void loadPage(0, false);
    void loadPushState();
  }, [restaurantId, restaurantLoading, loadPage, loadPushState]);

  // Sincronización en tiempo real vía Supabase Realtime
  useEffect(() => {
    if (!restaurantId || !userId) return;

    const supabase = createClient();
    const channel = supabase
      .channel(`admin-notifications-page-${restaurantId}-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `restaurant_id=eq.${restaurantId}`,
        },
        (payload) => {
          const row = payload.new as RealtimeNotificationRow;
          if (!row || row.user_id !== userId || row.restaurant_id !== restaurantId) {
            return;
          }
          if (seenIdsRef.current.has(row.id)) return;
          seenIdsRef.current.add(row.id);

          const mapped = mapRealtimeRow(row);
          if (!mapped.isRead) {
            setUnreadCount((count) => count + 1);
          }

          const matchesStatus =
            statusFilter === "all" ||
            (statusFilter === "unread" && !mapped.isRead) ||
            (statusFilter === "read" && mapped.isRead);
          const matchesType = typeFilter === "all" || mapped.type === typeFilter;

          if (matchesStatus && matchesType) {
            setItems((prev) =>
              prev.some((item) => item.id === mapped.id) ? prev : [mapped, ...prev],
            );
            setTotal((count) => count + 1);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "notifications",
          filter: `restaurant_id=eq.${restaurantId}`,
        },
        (payload) => {
          const row = payload.new as RealtimeNotificationRow;
          if (!row || row.user_id !== userId || row.restaurant_id !== restaurantId) {
            return;
          }
          const mapped = mapRealtimeRow(row);
          setItems((prev) =>
            prev.map((item) => (item.id === mapped.id ? mapped : item)),
          );
          void notificationsService
            .getUnreadCount()
            .then(setUnreadCount)
            .catch(() => {});
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [restaurantId, userId, statusFilter, typeFilter]);

  // Sincronización con la campana del header y mensajes del Service Worker
  useEffect(() => {
    if (!restaurantId) return;

    const handleSync = (event: Event) => {
      const detail = (event as CustomEvent<NotificationsSyncDetail>).detail;
      if (!detail || detail.restaurantId !== restaurantId || detail.source === "page") {
        return;
      }

      if (detail.type === "mark-read") {
        setItems((prev) => {
          const filtered =
            statusFilter === "unread"
              ? prev.filter((item) => item.id !== detail.id)
              : prev.map((item) =>
                  item.id === detail.id
                    ? { ...item, isRead: true, readAt: detail.readAt }
                    : item,
                );
          return filtered;
        });
        if (statusFilter === "unread") {
          setTotal((count) => Math.max(0, count - 1));
        }
        setUnreadCount((count) => Math.max(0, count - 1));
      } else if (detail.type === "mark-all-read") {
        setItems((prev) =>
          statusFilter === "unread"
            ? []
            : prev.map((item) =>
                item.isRead ? item : { ...item, isRead: true, readAt: detail.readAt },
              ),
        );
        if (statusFilter === "unread") setTotal(0);
        setUnreadCount(0);
      } else if (detail.type === "refresh") {
        void loadPage(0, false, true);
      }
    };

    const handleSwMessage = (event: MessageEvent) => {
      const payload = event.data as { type?: unknown } | null;
      if (payload?.type === "FOOD360_PUSH_RECEIVED") {
        void loadPage(0, false, true);
      }
    };

    window.addEventListener(NOTIFICATIONS_SYNC_EVENT, handleSync);
    const sw =
      typeof navigator !== "undefined" && "serviceWorker" in navigator
        ? navigator.serviceWorker
        : null;
    sw?.addEventListener("message", handleSwMessage);

    return () => {
      window.removeEventListener(NOTIFICATIONS_SYNC_EVENT, handleSync);
      sw?.removeEventListener("message", handleSwMessage);
    };
  }, [restaurantId, statusFilter, loadPage]);

  const handleMarkAsRead = async (id: string) => {
    const target = items.find((item) => item.id === id);
    if (target?.isRead || markingReadIdsRef.current.has(id)) return;

    markingReadIdsRef.current.add(id);
    const readAt = new Date().toISOString();
    setItems((prev) => {
      if (statusFilter === "unread") {
        return prev.filter((item) => item.id !== id);
      }
      return prev.map((item) =>
        item.id === id ? { ...item, isRead: true, readAt } : item,
      );
    });
    if (statusFilter === "unread") {
      setTotal((count) => Math.max(0, count - 1));
    }
    setUnreadCount((count) => Math.max(0, count - 1));

    if (restaurantId) {
      emitNotificationsSync({ type: "mark-read", id, readAt, restaurantId, source: "page" });
    }

    try {
      await notificationsService.markAsRead(id);
    } catch {
      void loadPage(0, false, true);
    } finally {
      markingReadIdsRef.current.delete(id);
    }
  };

  const handleMarkAllAsRead = async () => {
    if (unreadCount === 0) return;

    const readAt = new Date().toISOString();
    setItems((prev) =>
      statusFilter === "unread"
        ? []
        : prev.map((item) =>
            item.isRead ? item : { ...item, isRead: true, readAt },
          ),
    );
    if (statusFilter === "unread") {
      setTotal(0);
    }
    setUnreadCount(0);

    if (restaurantId) {
      emitNotificationsSync({ type: "mark-all-read", readAt, restaurantId, source: "page" });
    }

    try {
      await notificationsService.markAllAsRead();
    } catch {
      toast.error("No se pudieron actualizar las notificaciones.");
      void loadPage(0, false, true);
    }
  };

  const handleEnablePush = async () => {
    if (pushBusy || !restaurantId) return;
    setPushBusy(true);
    try {
      const vapid = await notificationsService.getVapidPublicKey();
      const publicKey =
        vapid.publicKey ?? process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? null;
      if (!vapid.enabled || !publicKey) {
        toast.info(
          "Las notificaciones Push del navegador todavía no están configuradas en el servidor.",
        );
        return;
      }

      const result = await requestAndCreateAdminPushSubscription(publicKey);
      setPushPermission(getBrowserPushPermission());
      if (result.status === "unsupported") {
        toast.info("Tu navegador no admite notificaciones Web Push.");
        return;
      }
      if (result.status === "denied") {
        toast.warning(
          "Permiso denegado. Las notificaciones internas de Admin seguirán funcionando normalmente.",
        );
        return;
      }

      await notificationsService.subscribePush(result.subscription);
      setPushSubscribed(true);
      toast.success("Notificaciones del navegador activadas.");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "No se pudieron activar las notificaciones Push.",
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    if (pushBusy || !restaurantId) return;
    setPushBusy(true);
    try {
      const endpoint = await unsubscribeBrowserAdminPush();
      if (endpoint) {
        await notificationsService.unsubscribePush(endpoint);
      }
      setPushSubscribed(false);
      toast.success("Notificaciones del navegador desactivadas.");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "No se pudieron desactivar las notificaciones Push.",
      );
    } finally {
      setPushBusy(false);
    }
  };

  return (
    <div className="min-w-0 space-y-5">
      {/* Cabecera alineada con el sistema de layout de Food360 */}
      <header className="flex flex-col gap-5 border-b border-border/60 pb-6 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Centro de Notificaciones
            </h1>
            {unreadCount > 0 && (
              <span className="inline-flex items-center rounded-full border border-accent/20 bg-accent/10 px-2.5 py-1 text-xs font-semibold text-accent">
                {unreadCount} sin leer
              </span>
            )}
          </div>

          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            Supervisa los nuevos pedidos públicos, solicitudes de modificación,
            cancelaciones y cambios de estado del restaurante activo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pushSupported && pushConfigured && pushPermission !== "denied" && (
            <button
              type="button"
              disabled={pushBusy}
              onClick={() =>
                void (pushSubscribed ? handleDisablePush() : handleEnablePush())
              }
              className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pushBusy ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : pushSubscribed ? (
                <BellOff className="h-4 w-4 text-muted-foreground" />
              ) : (
                <BellRing className="h-4 w-4 text-accent" />
              )}
              <span>
                {pushSubscribed ? "Desactivar Push" : "Activar avisos Push"}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadPage(0, false)}
            disabled={loading}
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            <span>Actualizar</span>
          </button>

          <button
            type="button"
            onClick={() => void handleMarkAllAsRead()}
            disabled={unreadCount === 0}
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-xs font-semibold text-accent-foreground shadow-sm transition-all duration-200 hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <CheckCheck className="h-4 w-4" />
            <span>Marcar todas leídas</span>
          </button>
        </div>
      </header>

      {/* Aviso discreto de estado Web Push cuando requiere atención o está activo */}
      {(!pushConfigured || pushPermission === "denied" || pushSubscribed) && (
        <div className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            {pushSubscribed ? (
              <BellRing className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            ) : (
              <Bell className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <span>
              {!pushSupported
                ? "Este navegador no admite Web Push. Las notificaciones internas en tiempo real siguen activas."
                : !pushConfigured
                  ? "Web Push está pendiente de claves VAPID en el servidor. Las notificaciones internas en tiempo real funcionan con normalidad."
                  : pushPermission === "denied"
                    ? "Permiso de avisos bloqueado en el navegador. Puedes habilitarlo en la configuración del sitio."
                    : "Avisos Web Push activos en este dispositivo (solo se muestran en el sistema si no tienes Food360 visible)."}
            </span>
          </div>
        </div>
      )}

      {/* Barra de filtros a ancho completo */}
      <section
        aria-label="Filtros de notificaciones"
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-background p-1">
            {(
              [
                { value: "all", label: "Todas" },
                { value: "unread", label: `No leídas (${unreadCount})` },
                { value: "read", label: "Leídas" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setStatusFilter(tab.value)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  statusFilter === tab.value
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative flex items-center">
            <Filter
              className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-muted-foreground"
              aria-hidden="true"
            />
            <select
              aria-label="Filtrar por tipo de evento"
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value)}
              className="h-9 rounded-lg border border-border bg-background pl-8 pr-8 text-xs font-medium text-foreground outline-none transition-colors focus:border-accent"
            >
              {EVENT_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          {loading
            ? "Actualizando listado..."
            : `Mostrando ${items.length} de ${total} ${total === 1 ? "evento" : "eventos"}`}
        </p>
      </section>

      {/* Estado de carga / error / vacío / contenido */}
      {loading || restaurantLoading ? (
        <div className="flex min-h-60 items-center justify-center gap-2 rounded-xl border border-border bg-card text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          Cargando historial de notificaciones...
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">
              No se pudieron cargar las notificaciones
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadPage(0, false)}
            className="shrink-0 rounded-lg border border-border bg-card px-4 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
          >
            Reintentar
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-card px-6 py-16 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-muted/40">
            <Bell className="h-5 w-5 text-muted-foreground/70" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold text-foreground">
            {statusFilter === "unread"
              ? "No tienes notificaciones sin leer"
              : "No hay notificaciones para este filtro"}
          </p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
            Cuando se registre un pedido público, se solicite una modificación o
            cambie el estado de una comanda, aparecerá aquí automáticamente.
          </p>
        </div>
      ) : (
        <>
          {/* Tabla moderna de escritorio a ancho completo */}
          <div className="hidden overflow-hidden rounded-xl border border-border bg-card lg:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-border bg-muted/35 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <th className="w-10 px-4 py-3 text-center">Estado</th>
                    <th className="px-4 py-3">Evento</th>
                    <th className="px-4 py-3">Detalle</th>
                    <th className="px-4 py-3">Pedido</th>
                    <th className="px-4 py-3">Fecha y hora</th>
                    <th className="px-4 py-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70 text-sm">
                  {items.map((item) => {
                    const badge = getEventBadge(item.type, item.metadata);
                    const target = getNotificationOrderTarget(item);
                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors hover:bg-muted/40 ${
                          item.isRead ? "bg-transparent" : "bg-accent/[0.04]"
                        }`}
                      >
                        <td className="px-4 py-3.5 text-center">
                          {item.isRead ? (
                            <span
                              title="Leída"
                              className="inline-flex h-2 w-2 rounded-full bg-border"
                            />
                          ) : (
                            <span
                              title="Sin leer"
                              aria-label="Sin leer"
                              className="inline-flex h-2.5 w-2.5 rounded-full bg-accent"
                            />
                          )}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${badge.badgeClass}`}
                          >
                            {badge.icon}
                            {badge.label}
                          </span>
                        </td>

                        <td className="max-w-xl px-4 py-3.5">
                          {target ? (
                            <Link
                              href={target.href}
                              onClick={() => {
                                if (!item.isRead) void handleMarkAsRead(item.id);
                              }}
                              className="group block no-underline"
                            >
                              <p
                                className={`text-sm transition-colors group-hover:text-accent ${
                                  item.isRead
                                    ? "font-medium text-foreground/85"
                                    : "font-semibold text-foreground"
                                }`}
                              >
                                {item.title}
                              </p>
                              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                                {item.message}
                              </p>
                            </Link>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                if (!item.isRead) void handleMarkAsRead(item.id);
                              }}
                              className="block w-full text-left"
                            >
                              <p
                                className={`text-sm ${
                                  item.isRead
                                    ? "font-medium text-foreground/85"
                                    : "font-semibold text-foreground"
                                }`}
                              >
                                {item.title}
                              </p>
                              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                                {item.message}
                              </p>
                            </button>
                          )}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5">
                          {item.publicOrderCode ? (
                            <span className="rounded-md border border-border bg-muted/50 px-2 py-1 font-mono text-xs font-semibold text-foreground">
                              {item.publicOrderCode}
                            </span>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            {formatDateTime(item.createdAt)}
                          </span>
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            {!item.isRead && (
                              <button
                                type="button"
                                onClick={() => void handleMarkAsRead(item.id)}
                                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                              >
                                <Check className="h-3.5 w-3.5" />
                                Leída
                              </button>
                            )}

                            {target && (
                              <Link
                                href={target.href}
                                onClick={() => {
                                  if (!item.isRead) void handleMarkAsRead(item.id);
                                }}
                                className="inline-flex h-8 items-center gap-1 rounded-lg bg-muted px-3 text-xs font-semibold text-foreground no-underline transition-colors hover:bg-accent hover:text-accent-foreground"
                              >
                                Ver pedido
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Tarjetas responsivas para móvil y tablet */}
          <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card lg:hidden">
            {items.map((item) => {
              const badge = getEventBadge(item.type, item.metadata);
              const target = getNotificationOrderTarget(item);
              return (
                <article
                  key={item.id}
                  className={`space-y-3 p-4 transition-colors ${
                    item.isRead ? "bg-transparent" : "bg-accent/[0.04]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${badge.badgeClass}`}
                    >
                      {badge.icon}
                      {badge.label}
                    </span>

                    {!item.isRead && (
                      <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent">
                        Sin leer
                      </span>
                    )}
                  </div>

                  {target ? (
                    <Link
                      href={target.href}
                      onClick={() => {
                        if (!item.isRead) void handleMarkAsRead(item.id);
                      }}
                      className="block no-underline"
                    >
                      <h3
                        className={`text-sm ${
                          item.isRead
                            ? "font-medium text-foreground/85"
                            : "font-semibold text-foreground"
                        }`}
                      >
                        {item.title}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {item.message}
                      </p>
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (!item.isRead) void handleMarkAsRead(item.id);
                      }}
                      className="block w-full text-left"
                    >
                      <h3
                        className={`text-sm ${
                          item.isRead
                            ? "font-medium text-foreground/85"
                            : "font-semibold text-foreground"
                        }`}
                      >
                        {item.title}
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {item.message}
                      </p>
                    </button>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        {formatDateTime(item.createdAt)}
                      </span>
                      {item.publicOrderCode && (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono font-semibold text-foreground">
                          {item.publicOrderCode}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {!item.isRead && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAsRead(item.id)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Leída
                        </button>
                      )}

                      {target && (
                        <Link
                          href={target.href}
                          onClick={() => {
                            if (!item.isRead) void handleMarkAsRead(item.id);
                          }}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-muted px-3 text-xs font-semibold text-foreground no-underline transition-colors hover:bg-accent hover:text-accent-foreground"
                        >
                          Ver pedido
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Link>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Paginación */}
      {hasMore && !loading && (
        <div className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3">
          <p className="text-xs text-muted-foreground">
            Mostrando <span className="font-semibold text-foreground">{items.length}</span>{" "}
            de <span className="font-semibold text-foreground">{total}</span> notificaciones
          </p>
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadPage(items.length, true)}
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-4 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            {loadingMore && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
            Cargar más
          </button>
        </div>
      )}
    </div>
  );
}
