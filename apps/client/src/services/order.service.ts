import { normalizeCurrencyCode } from "@food360/types";
import { generateUuidV4 } from "@/lib/uuid";
import type {
  CartItem,
  CustomerData,
  OrderOrigin,
  OrderPayload,
} from "@/types";

interface ApiOrderResponse {
  success?: boolean;
  error?: string;
  data?: {
    order_id?: unknown;
    public_order_code?: unknown;
    items?: unknown;
    origin?: unknown;
    table_number?: unknown;
    status?: unknown;
    total_amount?: unknown;
    currency_snapshot?: unknown;
    item_count?: unknown;
    scheduled_for?: unknown;
    tracking_token?: unknown;
    was_replayed?: unknown;
  };
}

interface SubmissionCredentials {
  fingerprint: string;
  idempotencyKey: string;
  trackingToken: string;
}

const inMemoryAttempts = new Map<string, SubmissionCredentials>();

function isSubmissionCredentials(value: unknown): value is SubmissionCredentials {
  return isRecord(value) &&
    typeof value.fingerprint === "string" &&
    typeof value.idempotencyKey === "string" &&
    typeof value.trackingToken === "string";
}

function getSubmissionCredentials(
  restaurantPublicId: string,
  body: object,
): SubmissionCredentials {
  const fingerprint = JSON.stringify(body);
  const storageKey = `food360.order-attempt.${restaurantPublicId}`;
  const memoryAttempt = inMemoryAttempts.get(storageKey);
  let storedAttempt: SubmissionCredentials | null = memoryAttempt ?? null;

  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(storageKey);
  } catch {
    // Keep using the in-memory copy when sessionStorage is unavailable.
  }
  if (raw) {
    let stored: unknown;
    try {
      stored = JSON.parse(raw);
    } catch {
      throw new Error("No se pudo recuperar el intento anterior; no se enviará otro pedido para evitar duplicados.");
    }
    if (!isSubmissionCredentials(stored)) {
      throw new Error("El intento anterior no se puede verificar; no se enviará otro pedido para evitar duplicados.");
    }
    storedAttempt ??= stored;
  }

  if (storedAttempt) {
    if (storedAttempt.fingerprint !== fingerprint) {
      throw new Error(
        "Hay un pedido anterior cuyo resultado aún no se pudo confirmar. Restaura sus mismos datos y vuelve a intentarlo antes de enviar otro pedido.",
      );
    }
    inMemoryAttempts.set(storageKey, storedAttempt);
    return storedAttempt;
  }

  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const trackingToken = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
  const credentials = {
    fingerprint,
    idempotencyKey: generateUuidV4(),
    trackingToken,
  };

  inMemoryAttempts.set(storageKey, credentials);
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(credentials));
  } catch {
    // The map keeps this attempt stable for retries in the current page session.
  }
  return credentials;
}

function clearSubmissionCredentials(
  restaurantPublicId: string,
  credentials: SubmissionCredentials,
): void {
  const storageKey = `food360.order-attempt.${restaurantPublicId}`;
  if (inMemoryAttempts.get(storageKey)?.idempotencyKey === credentials.idempotencyKey) {
    inMemoryAttempts.delete(storageKey);
  }
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (raw && isSubmissionCredentials(JSON.parse(raw)) &&
      (JSON.parse(raw) as SubmissionCredentials).idempotencyKey === credentials.idempotencyKey) {
      sessionStorage.removeItem(storageKey);
    }
  } catch {
    // Storage may be unavailable; the in-memory copy was cleared above.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isValidLocalDateTime(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);

  if (!match) return false;

  const [, year, month, day, hour, minute] = match;

  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const h = Number(hour);
  const min = Number(minute);

  if (y < 2000 || m < 1 || m > 12 || h < 0 || h > 23 || min < 0 || min > 59) {
    return false;
  }

  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();

  return d >= 1 && d <= daysInMonth;
}

export async function submitOrder(
  restaurantPublicId: string,
  items: CartItem[],
  customer: CustomerData,
  origin: OrderOrigin,
  tablePublicCode: string | null,
  scheduledForLocal: string | null = null,
  deliveryAddress: string | null = null,
  deliveryInstructions: string | null = null,
): Promise<OrderPayload> {
  if (!restaurantPublicId.trim()) {
    throw new Error("No se pudo identificar el restaurante.");
  }

  if (origin === "UNKNOWN") {
    throw new Error("No se puede enviar un pedido sin un origen válido.");
  }

  // DINE_IN puede ser un pedido programado sin mesa o un pedido QR.
  if (origin === "DINE_IN" && !tablePublicCode && !scheduledForLocal) {
    throw new Error("Selecciona una fecha y hora para consumir en el local.");
  }

  // Si hay código de mesa, la solicitud corresponde al flujo QR.
  if (origin === "DINE_IN" && tablePublicCode && scheduledForLocal) {
    throw new Error(
      "Los pedidos asociados a una mesa QR no requieren programación.",
    );
  }

  if (origin !== "DINE_IN" && scheduledForLocal !== null) {
    throw new Error(
      "Solo los pedidos para consumir en el local pueden programarse.",
    );
  }

  if (origin === "DELIVERY" && !deliveryAddress?.trim()) {
    throw new Error("Ingresa la dirección donde recibirás el pedido.");
  }

  if (scheduledForLocal !== null && !isValidLocalDateTime(scheduledForLocal)) {
    throw new Error(
      "La fecha y hora seleccionadas no tienen un formato válido.",
    );
  }

  if (items.length === 0) {
    throw new Error("No puedes enviar un pedido vacío.");
  }

  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL?.trim().replace(
    /\/+$/,
    "",
  );

  if (!apiBaseUrl) {
    throw new Error(
      "No está configurada la URL de la API (NEXT_PUBLIC_API_URL).",
    );
  }

  // Solo enviamos identificadores y cantidades.
  // Los precios definitivos los calcula PostgreSQL.
  const requestData = {
    restaurant_public_id: restaurantPublicId,
    full_name: customer.nombre.trim(),
    phone: customer.telefono.trim(),
    origin,
    table_public_code:
      origin === "DINE_IN" && tablePublicCode ? tablePublicCode : null,
    scheduled_for_local: scheduledForLocal,
    delivery_address: origin === "DELIVERY" ? deliveryAddress?.trim() : null,
    delivery_instructions:
      origin === "DELIVERY" ? deliveryInstructions?.trim() || null : null,
    items: items.map((item) => ({
      product_id: item.menuItem.id,
      quantity: item.quantity,
    })),
  };
  const credentials = getSubmissionCredentials(restaurantPublicId, requestData);
  const requestBody = {
    ...requestData,
    idempotency_key: credentials.idempotencyKey,
    tracking_token: credentials.trackingToken,
  };

  let response: Response;

  try {
    response = await fetch(`${apiBaseUrl}/public/orders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      cache: "no-store",
      body: JSON.stringify(requestBody),
    });
  } catch {
    throw new Error(
      "No fue posible conectar con el servidor. Comprueba tu conexión e inténtalo nuevamente.",
    );
  }

  let responseBody: unknown;

  try {
    responseBody = await response.json();
  } catch {
    responseBody = null;
  }

  const envelope: ApiOrderResponse | null = isRecord(responseBody)
    ? (responseBody as ApiOrderResponse)
    : null;

  if (!response.ok || envelope?.success !== true) {
    if (response.status >= 400 && response.status < 500) {
      clearSubmissionCredentials(restaurantPublicId, credentials);
    }
    throw new Error(
      envelope?.error ??
        `No se pudo registrar el pedido (HTTP ${response.status}).`,
    );
  }

  const data = envelope.data;

  if (!data) {
    throw new Error(
      "El servidor no devolvió los datos de confirmación del pedido.",
    );
  }

  const orderId = data.order_id;
  const publicOrderCode = data.public_order_code;
  const serverTotal = Number(data.total_amount);
  const serverItemCount = Number(data.item_count);
  const confirmedItems = Array.isArray(data.items)
    ? data.items.flatMap((item): OrderPayload["items"] => {
        if (!isRecord(item)) return [];
        const productId = item.product_id;
        const name = item.name;
        const quantity = Number(item.quantity);
        const unitPrice = Number(item.unit_price);
        const subtotal = Number(item.subtotal);
        if (
          typeof productId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(productId) ||
          typeof name !== "string" || !name.trim() || !Number.isSafeInteger(quantity) || quantity < 1 ||
          !Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isFinite(subtotal) || subtotal < 0
        ) return [];
        return [{ menuItemId: productId, name, quantity, unitPrice, subtotal }];
      })
    : [];

  const confirmedTableNumber =
    typeof data.table_number === "number" ? data.table_number : null;
  const validStatuses = [
    "PENDING",
    "CONFIRMED",
    "IN_PROGRESS",
    "READY",
    "SERVED",
    "COMPLETED",
    "CANCELLED",
  ] as const;
  const confirmedStatus =
    typeof data.status === "string" &&
    validStatuses.includes(data.status as (typeof validStatuses)[number])
      ? (data.status as OrderPayload["status"])
      : "PENDING";

  if (
    typeof orderId !== "string" ||
    !orderId ||
    typeof publicOrderCode !== "string" ||
    !/^F360-\d{6,}$/.test(publicOrderCode) ||
    !Number.isFinite(serverTotal) ||
    serverTotal < 0 ||
    !Number.isInteger(serverItemCount) ||
    serverItemCount < 1 ||
    confirmedItems.length === 0 ||
    confirmedItems.reduce((sum, item) => sum + item.quantity, 0) !== serverItemCount
  ) {
    throw new Error(
      "El servidor devolvió una confirmación incompleta del pedido.",
    );
  }

  clearSubmissionCredentials(restaurantPublicId, credentials);

  // Conservamos una representación local de los artículos para el recibo.
  // Sus precios no se utilizan para calcular el total confirmado.
  return {
    id: orderId,
    publicOrderCode,
    trackingToken: credentials.trackingToken,
    items: confirmedItems,
    customer: {
      nombre: customer.nombre.trim(),
      cedula: customer.cedula.trim(),
      telefono: customer.telefono.trim(),
    },
    origin,
    tablePublicCode: origin === "DINE_IN" ? tablePublicCode : null,
    tableNumber: origin === "DINE_IN" ? confirmedTableNumber : null,
    deliveryAddress:
      origin === "DELIVERY" ? deliveryAddress?.trim() ?? null : null,
    deliveryInstructions:
      origin === "DELIVERY" ? deliveryInstructions?.trim() || null : null,
    total: serverTotal,
    currencySnapshot: normalizeCurrencyCode(
      typeof data.currency_snapshot === "string"
        ? data.currency_snapshot
        : null,
    ),
    itemCount: serverItemCount,
    createdAt: new Date().toISOString(),
    status: confirmedStatus,
  };
}
