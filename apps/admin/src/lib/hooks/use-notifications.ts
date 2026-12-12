"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { AdminNotification } from "@food360/types";

import { useAuth } from "@/context/AuthContext";
import { useRestaurant } from "@/context/RestaurantContext";
import { createClient } from "@/lib/supabase/client";
import { notificationsService } from "@/services/notifications.service";
import {
  getBrowserPushPermission,
  getExistingAdminPushSubscription,
  isBrowserPushSupported,
  requestAndCreateAdminPushSubscription,
  unsubscribeBrowserAdminPush,
  type BrowserPushPermission,
} from "@/lib/push/web-push-client";

export const NOTIFICATIONS_SYNC_EVENT = "food360:notifications-sync";
export const ORDER_FOCUS_EVENT = "food360:order-focus-request";

export interface OrderFocusTarget {
  orderId: string;
  requestId: string | null;
  href: string;
}

export function getNotificationOrderTarget(
  notification: Pick<AdminNotification, "orderId" | "metadata">,
): OrderFocusTarget | null {
  const metadataOrderId =
    typeof notification.metadata?.order_id === "string"
      ? notification.metadata.order_id.trim()
      : "";
  const orderId =
    typeof notification.orderId === "string" && notification.orderId.trim()
      ? notification.orderId.trim()
      : metadataOrderId;

  if (!orderId) return null;

  const rawRequestId =
    notification.metadata?.request_id ?? notification.metadata?.requestId;
  const requestId =
    typeof rawRequestId === "string" && rawRequestId.trim()
      ? rawRequestId.trim()
      : null;

  const params = new URLSearchParams();
  params.set("orderId", orderId);
  if (requestId) {
    params.set("requestId", requestId);
  }

  return {
    orderId,
    requestId,
    href: `/orders?${params.toString()}`,
  };
}

export function emitOrderFocusRequest(target: OrderFocusTarget): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OrderFocusTarget>(ORDER_FOCUS_EVENT, { detail: target }));
}

export type NotificationsSyncDetail =
  | { type: "mark-read"; id: string; readAt: string; restaurantId: string; source: "hook" | "page" }
  | { type: "mark-all-read"; readAt: string; restaurantId: string; source: "hook" | "page" }
  | { type: "refresh"; restaurantId: string; source: "hook" | "page" };

export function emitNotificationsSync(detail: NotificationsSyncDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<NotificationsSyncDetail>(NOTIFICATIONS_SYNC_EVENT, { detail }));
}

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

export function useNotifications(options?: { limit?: number }) {
  const limit = options?.limit ?? 12;

  const { user } = useAuth();
  const { restaurantId } = useRestaurant();
  const userId = user?.id ?? null;

  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pushSupported, setPushSupported] = useState(false);
  const [pushConfigured, setPushConfigured] = useState(false);
  const [pushPermission, setPushPermission] =
    useState<BrowserPushPermission>("unsupported");
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);

  const seenIdsRef = useRef<Set<string>>(new Set());

  const loadNotifications = useCallback(async (silent = false) => {
    if (!restaurantId || !userId) {
      setNotifications([]);
      setUnreadCount(0);
      setError(null);
      setLoading(false);
      seenIdsRef.current = new Set();
      return;
    }

    if (!silent) setLoading(true);
    setError(null);
    try {
      const response = await notificationsService.list({ limit, offset: 0 });
      const items = response.data ?? [];
      for (const item of items) {
        seenIdsRef.current.add(item.id);
      }
      setNotifications(items);
      setUnreadCount(response.meta?.unreadCount ?? 0);
    } catch (err) {
      if (!silent) {
        setError(
          err instanceof Error
            ? err.message
            : "No se pudieron cargar las notificaciones.",
        );
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [restaurantId, userId, limit]);

  const loadPushState = useCallback(async () => {
    const supported = isBrowserPushSupported();
    setPushSupported(supported);
    setPushPermission(getBrowserPushPermission());

    if (!restaurantId || !userId) {
      setPushConfigured(false);
      setPushSubscribed(false);
      return;
    }

    try {
      const existing = supported
        ? await getExistingAdminPushSubscription()
        : null;
      const status = await notificationsService.getPushStatus(
        existing?.endpoint,
      );
      setPushConfigured(status.enabled);
      setPushSubscribed(Boolean(existing && status.subscribed));
    } catch {
      setPushConfigured(false);
      setPushSubscribed(false);
    }
  }, [restaurantId, userId]);

  useEffect(() => {
    // Limpiar inmediatamente al cambiar de restaurante para evitar mezclar tenants.
    setNotifications([]);
    setUnreadCount(0);
    setError(null);
    seenIdsRef.current = new Set();

    if (!restaurantId || !userId) return;

    void loadNotifications();
    void loadPushState();
  }, [restaurantId, userId, loadNotifications, loadPushState]);

  useEffect(() => {
    if (!restaurantId || !userId) return;

    const handleSync = (event: Event) => {
      const detail = (event as CustomEvent<NotificationsSyncDetail>).detail;
      if (!detail || detail.restaurantId !== restaurantId || detail.source === "hook") {
        return;
      }

      if (detail.type === "mark-read") {
        setNotifications((prev) =>
          prev.map((item) =>
            item.id === detail.id && !item.isRead
              ? { ...item, isRead: true, readAt: detail.readAt }
              : item,
          ),
        );
        setUnreadCount((count) => Math.max(0, count - 1));
      } else if (detail.type === "mark-all-read") {
        setNotifications((prev) =>
          prev.map((item) =>
            item.isRead ? item : { ...item, isRead: true, readAt: detail.readAt },
          ),
        );
        setUnreadCount(0);
      } else if (detail.type === "refresh") {
        void loadNotifications(true);
      }
    };

    window.addEventListener(NOTIFICATIONS_SYNC_EVENT, handleSync);
    return () => {
      window.removeEventListener(NOTIFICATIONS_SYNC_EVENT, handleSync);
    };
  }, [restaurantId, userId, loadNotifications]);

  useEffect(() => {
    if (!restaurantId || !userId) return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }

    const handleSwMessage = (event: MessageEvent) => {
      const payload = event.data as { type?: unknown } | null;
      if (payload?.type === "FOOD360_PUSH_RECEIVED") {
        void loadNotifications(true);
      }
    };

    navigator.serviceWorker.addEventListener("message", handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", handleSwMessage);
    };
  }, [restaurantId, userId, loadNotifications]);

  useEffect(() => {
    if (!restaurantId || !userId) return;

    const supabase = createClient();
    const channel = supabase
      .channel(`admin-notifications-${restaurantId}-${userId}`)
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
          setNotifications((prev) => {
            if (prev.some((item) => item.id === mapped.id)) return prev;
            return [mapped, ...prev].slice(0, limit);
          });

          if (!mapped.isRead) {
            setUnreadCount((count) => count + 1);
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

          setNotifications((prev) =>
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
  }, [restaurantId, userId, limit]);

  const markingReadIdsRef = useRef<Set<string>>(new Set());

  const markAsRead = useCallback(async (id: string) => {
    const target = notifications.find((item) => item.id === id);
    if (target?.isRead || markingReadIdsRef.current.has(id)) return;

    markingReadIdsRef.current.add(id);
    const readAt = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, isRead: true, readAt } : item,
      ),
    );
    setUnreadCount((count) => Math.max(0, count - 1));
    if (restaurantId) {
      emitNotificationsSync({ type: "mark-read", id, readAt, restaurantId, source: "hook" });
    }

    try {
      await notificationsService.markAsRead(id);
    } catch {
      void loadNotifications(true);
    } finally {
      markingReadIdsRef.current.delete(id);
    }
  }, [notifications, restaurantId, loadNotifications]);

  const markAllAsRead = useCallback(async () => {
    if (unreadCount === 0) return;

    const readAt = new Date().toISOString();
    setNotifications((prev) =>
      prev.map((item) =>
        item.isRead ? item : { ...item, isRead: true, readAt },
      ),
    );
    setUnreadCount(0);
    if (restaurantId) {
      emitNotificationsSync({ type: "mark-all-read", readAt, restaurantId, source: "hook" });
    }

    try {
      await notificationsService.markAllAsRead();
    } catch {
      void loadNotifications(true);
      toast.error("No se pudieron marcar todas como leídas.");
    }
  }, [unreadCount, restaurantId, loadNotifications]);

  const enablePush = useCallback(async () => {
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
        toast.info("Este navegador no soporta notificaciones Web Push.");
        return;
      }

      if (result.status === "denied") {
        toast.warning(
          "Permiso denegado. Seguirás recibiendo notificaciones internas en Food360.",
        );
        return;
      }

      await notificationsService.subscribePush(result.subscription);
      setPushSubscribed(true);
      toast.success("Notificaciones del navegador activadas para este restaurante.");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "No se pudieron activar las notificaciones del navegador.",
      );
    } finally {
      setPushBusy(false);
    }
  }, [pushBusy, restaurantId]);

  const disablePush = useCallback(async () => {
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
          : "No se pudieron desactivar las notificaciones del navegador.",
      );
    } finally {
      setPushBusy(false);
    }
  }, [pushBusy, restaurantId]);

  return {
    notifications,
    unreadCount,
    loading,
    error,
    refresh: loadNotifications,
    markAsRead,
    markAllAsRead,
    pushSupported,
    pushConfigured,
    pushPermission,
    pushSubscribed,
    pushBusy,
    enablePush,
    disablePush,
  };
}
