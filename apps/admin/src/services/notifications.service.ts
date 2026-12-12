import type {
  AdminNotification,
  NotificationsListResponse,
  WebPushSubscriptionPayload,
} from "@food360/types";
import { apiFetch } from "@/lib/api-client";

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  error?: string;
}

export interface ListNotificationsParams {
  limit?: number;
  offset?: number;
  status?: "all" | "unread" | "read";
  type?: string;
}

const inFlightMarkReadRequests = new Map<string, Promise<AdminNotification>>();

export const notificationsService = {
  async list(params: ListNotificationsParams = {}): Promise<NotificationsListResponse> {
    const query = new URLSearchParams();
    if (params.limit !== undefined) query.set("limit", String(params.limit));
    if (params.offset !== undefined) query.set("offset", String(params.offset));
    if (params.status && params.status !== "all") query.set("status", params.status);
    if (params.type && params.type !== "all") query.set("type", params.type);

    const qs = query.toString();
    return apiFetch<NotificationsListResponse>(
      `/notifications${qs ? `?${qs}` : ""}`,
    );
  },

  async getUnreadCount(): Promise<number> {
    const res = await apiFetch<ApiEnvelope<{ unreadCount: number }>>(
      "/notifications/unread-count",
    );
    return res.data?.unreadCount ?? 0;
  },

  async markAsRead(id: string): Promise<AdminNotification> {
    const existing = inFlightMarkReadRequests.get(id);
    if (existing) return existing;

    const request = apiFetch<ApiEnvelope<AdminNotification>>(
      `/notifications/${encodeURIComponent(id)}/read`,
      { method: "PATCH" },
    )
      .then((res) => res.data)
      .finally(() => {
        inFlightMarkReadRequests.delete(id);
      });

    inFlightMarkReadRequests.set(id, request);
    return request;
  },

  async markAllAsRead(): Promise<void> {
    await apiFetch<ApiEnvelope<{ updated: boolean }>>(
      "/notifications/read-all",
      { method: "PATCH" },
    );
  },

  async getVapidPublicKey(): Promise<{ enabled: boolean; publicKey: string | null }> {
    const res = await apiFetch<
      ApiEnvelope<{ enabled: boolean; publicKey: string | null }>
    >("/notifications/push/vapid-public-key");
    return res.data ?? { enabled: false, publicKey: null };
  },

  async getPushStatus(endpoint?: string): Promise<{
    enabled: boolean;
    subscribed: boolean;
    count: number;
  }> {
    const qs = endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : "";
    const res = await apiFetch<
      ApiEnvelope<{ enabled: boolean; subscribed: boolean; count: number }>
    >(`/notifications/push/status${qs}`);
    return res.data ?? { enabled: false, subscribed: false, count: 0 };
  },

  async subscribePush(subscription: WebPushSubscriptionPayload): Promise<void> {
    await apiFetch<ApiEnvelope<{ id: string; subscribed: boolean }>>(
      "/notifications/push/subscribe",
      {
        method: "POST",
        body: JSON.stringify({ subscription }),
      },
    );
  },

  async unsubscribePush(endpoint: string): Promise<void> {
    await apiFetch<ApiEnvelope<{ subscribed: boolean }>>(
      "/notifications/push/subscribe",
      {
        method: "DELETE",
        body: JSON.stringify({ endpoint }),
      },
    );
  },
};
