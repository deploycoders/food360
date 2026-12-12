export type NotificationEventType =
  | "PUBLIC_ORDER_CREATED"
  | "PUBLIC_ORDER_CHANGE_REQUESTED"
  | "PUBLIC_ORDER_CANCELLED"
  | "PUBLIC_ORDER_CHANGE_RESOLVED"
  | "ORDER_STATUS_CHANGED"
  | "INFO"
  | "SYSTEM";

export interface AdminNotification {
  id: string;
  restaurantId: string;
  userId: string | null;
  orderId: string | null;
  publicOrderCode: string | null;
  title: string;
  message: string;
  type: NotificationEventType | string;
  isRead: boolean;
  readAt: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface NotificationsListResponse {
  success: boolean;
  data: AdminNotification[];
  meta: {
    total: number;
    unreadCount: number;
    limit: number;
    offset: number;
    hasMore: boolean;
  };
}

export interface WebPushSubscriptionPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}
