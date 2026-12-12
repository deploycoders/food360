import type { OrderPayload } from "@/types";
import {
  readJsonSessionStorage,
  writeJsonSessionStorage,
} from "@/lib/session-storage";

const RECENT_LIMIT = 10;
const ORDER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PUBLIC_CODE = /^F360-\d{6,}$/;
const TRACKING_TOKEN = /^[A-Za-z0-9_-]{40,64}$/;

export interface StoredOrderReceipt {
  order: OrderPayload;
  scheduledForLocal: string | null;
}
export interface RecentOrderReference {
  code: string;
  createdAt: string;
}

function receiptKey(restaurantId: string, code: string) {
  return `food360:order-receipt:v2:${encodeURIComponent(restaurantId)}:${encodeURIComponent(code)}`;
}
function recentKey(restaurantId: string) {
  return `food360:order-receipts:v1:${encodeURIComponent(restaurantId)}`;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isValidOrderReceipt(
  value: unknown,
  expectedCode?: string,
): value is StoredOrderReceipt {
  if (!isRecord(value) || !isRecord(value.order)) return false;
  const order = value.order;
  const statuses = [
    "PENDING",
    "CONFIRMED",
    "IN_PROGRESS",
    "READY",
    "SERVED",
    "COMPLETED",
    "CANCELLED",
  ];
  return (
    typeof order.id === "string" &&
    ORDER_ID.test(order.id) &&
    typeof order.publicOrderCode === "string" &&
    PUBLIC_CODE.test(order.publicOrderCode) &&
    (!expectedCode || order.publicOrderCode === expectedCode) &&
    typeof order.trackingToken === "string" &&
    TRACKING_TOKEN.test(order.trackingToken) &&
    typeof order.status === "string" &&
    statuses.includes(order.status) &&
    Array.isArray(order.items) &&
    order.items.length > 0 &&
    order.items.every(
      (item) =>
        isRecord(item) &&
        typeof item.menuItemId === "string" &&
        ORDER_ID.test(item.menuItemId) &&
        typeof item.name === "string" &&
        Number.isSafeInteger(item.quantity) &&
        Number(item.quantity) > 0 &&
        Number.isFinite(item.unitPrice) &&
        Number(item.unitPrice) >= 0 &&
        Number.isFinite(item.subtotal) &&
        Number(item.subtotal) >= 0,
    ) &&
    isRecord(order.customer) &&
    typeof order.customer.nombre === "string" &&
    typeof order.customer.telefono === "string" &&
    typeof order.customer.cedula === "string" &&
    ["DINE_IN", "TAKEAWAY", "DELIVERY"].includes(String(order.origin)) &&
    Number.isFinite(order.total) &&
    Number(order.total) >= 0 &&
    (order.currencySnapshot === undefined ||
      order.currencySnapshot === null ||
      typeof order.currencySnapshot === "string") &&
    Number.isSafeInteger(order.itemCount) &&
    typeof order.createdAt === "string" &&
    Number.isFinite(Date.parse(order.createdAt)) &&
    (value.scheduledForLocal === null ||
      typeof value.scheduledForLocal === "string")
  );
}

export function saveOrderReceipt(
  restaurantId: string,
  receipt: StoredOrderReceipt,
): void {
  if (!receipt.order.publicOrderCode) return;
  const code = receipt.order.publicOrderCode;
  writeJsonSessionStorage(receiptKey(restaurantId, code), receipt);
  const existing = readRecentOrders(restaurantId);
  const next = [
    { code, createdAt: receipt.order.createdAt },
    ...existing.filter((item) => item.code !== code),
  ].slice(0, RECENT_LIMIT);
  writeJsonSessionStorage(recentKey(restaurantId), next);
}

export function readRecentOrders(restaurantId: string): RecentOrderReference[] {
  const value = readJsonSessionStorage<unknown>(recentKey(restaurantId));
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is RecentOrderReference =>
        isRecord(item) &&
        typeof item.code === "string" &&
        PUBLIC_CODE.test(item.code) &&
        typeof item.createdAt === "string" &&
        Number.isFinite(Date.parse(item.createdAt)),
    )
    .slice(0, RECENT_LIMIT);
}

export function readOrderReceipt(
  restaurantId: string,
  code: string,
): StoredOrderReceipt | null {
  if (!PUBLIC_CODE.test(code)) return null;
  const value = readJsonSessionStorage<unknown>(receiptKey(restaurantId, code));
  return isValidOrderReceipt(value, code) ? value : null;
}

export function updateOrderReceiptStatus(
  restaurantId: string,
  code: string,
  status: OrderPayload["status"],
): void {
  const receipt = readOrderReceipt(restaurantId, code);

  if (!receipt || receipt.order.status === status) return;

  writeJsonSessionStorage(receiptKey(restaurantId, code), {
    ...receipt,
    order: {
      ...receipt.order,
      status,
    },
  });
}

export function updateOrderReceiptDetails(
  restaurantId: string,
  code: string,
  patch: Partial<
    Pick<
      OrderPayload,
      "status" | "items" | "total" | "itemCount" | "currencySnapshot"
    >
  >,
): StoredOrderReceipt | null {
  const receipt = readOrderReceipt(restaurantId, code);
  if (!receipt) return null;

  const nextReceipt: StoredOrderReceipt = {
    ...receipt,
    order: {
      ...receipt.order,
      ...patch,
    },
  };

  writeJsonSessionStorage(receiptKey(restaurantId, code), nextReceipt);
  return nextReceipt;
}

/** Keep legacy receipts intact: they have no public code and cannot be routed by UUID. */
export function hasLegacyOrderReceipt(restaurantId: string): boolean {
  const legacy = readJsonSessionStorage<unknown>(
    `food360:order-receipt:v1:${restaurantId}`,
  );
  return (
    isRecord(legacy) &&
    isRecord(legacy.order) &&
    typeof legacy.order.id === "string" &&
    ORDER_ID.test(legacy.order.id)
  );
}
