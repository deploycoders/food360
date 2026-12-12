"use client";

export type ClientPushPermission =
  | "default"
  | "granted"
  | "denied"
  | "unsupported";

function getApiBaseUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, "");
  if (!raw) return null;
  return raw.endsWith("/api/v1") ? raw : `${raw}/api/v1`;
}

export function isClientPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function getClientPushPermission(): ClientPushPermission {
  if (!isClientPushSupported()) return "unsupported";
  return Notification.permission;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function getExistingBrowserSubscription(): Promise<PushSubscription | null> {
  if (!isClientPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/sw.js");
  if (!registration) return null;
  return registration.pushManager.getSubscription();
}

export async function fetchOrderPushState(
  orderId: string,
  trackingToken: string,
): Promise<{ enabled: boolean; subscribed: boolean }> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) return { enabled: false, subscribed: false };

  const existing = await getExistingBrowserSubscription().catch(() => null);
  const query = existing?.endpoint
    ? `?endpoint=${encodeURIComponent(existing.endpoint)}`
    : "";

  try {
    const response = await fetch(
      `${baseUrl}/public/orders/${encodeURIComponent(orderId)}/push-subscription${query}`,
      {
        headers: { "x-order-tracking-token": trackingToken },
        cache: "no-store",
      },
    );
    if (!response.ok) return { enabled: false, subscribed: false };
    const body = (await response.json()) as {
      success?: boolean;
      data?: { enabled?: boolean; subscribed?: boolean };
    };
    return {
      enabled: Boolean(body.data?.enabled),
      subscribed: Boolean(existing && body.data?.subscribed),
    };
  } catch {
    return { enabled: false, subscribed: false };
  }
}

export async function subscribeOrderPush(
  orderId: string,
  trackingToken: string,
): Promise<
  | { status: "subscribed" }
  | { status: "denied" }
  | { status: "unsupported" }
  | { status: "unavailable"; error: string }
> {
  if (!isClientPushSupported()) return { status: "unsupported" };

  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      status: "unavailable",
      error: "El servicio de avisos no está disponible.",
    };
  }

  let publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
  try {
    const keyRes = await fetch(`${baseUrl}/public/orders/push/vapid-public-key`, {
      cache: "no-store",
    });
    if (keyRes.ok) {
      const keyBody = (await keyRes.json()) as {
        data?: { enabled?: boolean; publicKey?: string | null };
      };
      if (!keyBody.data?.enabled) {
        return {
          status: "unavailable",
          error: "Los avisos Push aún no están habilitados en este entorno.",
        };
      }
      publicKey = keyBody.data.publicKey ?? publicKey;
    }
  } catch {
    return {
      status: "unavailable",
      error: "No se pudo conectar con el servidor de avisos.",
    };
  }

  if (!publicKey) {
    return {
      status: "unavailable",
      error: "Los avisos Push aún no están configurados.",
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return { status: "denied" };
  }

  const registration = await navigator.serviceWorker.register("/sw.js", {
    scope: "/",
  });
  await navigator.serviceWorker.ready;

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }

  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return {
      status: "unavailable",
      error: "El navegador no pudo generar una suscripción Push válida.",
    };
  }

  const response = await fetch(
    `${baseUrl}/public/orders/${encodeURIComponent(orderId)}/push-subscription`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-order-tracking-token": trackingToken,
      },
      cache: "no-store",
      body: JSON.stringify({
        subscription: {
          endpoint: json.endpoint,
          keys: {
            p256dh: json.keys.p256dh,
            auth: json.keys.auth,
          },
        },
      }),
    },
  );

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    return {
      status: "unavailable",
      error: body?.error ?? "No se pudieron activar los avisos del pedido.",
    };
  }

  return { status: "subscribed" };
}

export async function unsubscribeOrderPush(
  orderId: string,
  trackingToken: string,
): Promise<boolean> {
  const baseUrl = getApiBaseUrl();
  const existing = await getExistingBrowserSubscription().catch(() => null);
  if (!baseUrl || !existing?.endpoint) return false;

  const response = await fetch(
    `${baseUrl}/public/orders/${encodeURIComponent(orderId)}/push-subscription`,
    {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        "x-order-tracking-token": trackingToken,
      },
      cache: "no-store",
      body: JSON.stringify({ endpoint: existing.endpoint }),
    },
  );

  return response.ok;
}
