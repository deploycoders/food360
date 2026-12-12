"use client";

import type { WebPushSubscriptionPayload } from "@food360/types";

export type BrowserPushPermission =
  | "default"
  | "granted"
  | "denied"
  | "unsupported";

export function isBrowserPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function getBrowserPushPermission(): BrowserPushPermission {
  if (!isBrowserPushSupported()) return "unsupported";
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

function serializeSubscription(
  subscription: PushSubscription,
): WebPushSubscriptionPayload | null {
  const json = subscription.toJSON();
  const endpoint = json.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) return null;
  return {
    endpoint,
    keys: { p256dh, auth },
  };
}

export async function getExistingAdminPushSubscription(): Promise<PushSubscription | null> {
  if (!isBrowserPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/sw.js");
  if (!registration) return null;
  return registration.pushManager.getSubscription();
}

export async function requestAndCreateAdminPushSubscription(
  vapidPublicKey: string,
): Promise<
  | { status: "subscribed"; subscription: WebPushSubscriptionPayload }
  | { status: "denied" }
  | { status: "unsupported" }
> {
  if (!isBrowserPushSupported()) return { status: "unsupported" };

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
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });
  }

  const payload = serializeSubscription(subscription);
  if (!payload) {
    throw new Error("El navegador generó una suscripción Push incompleta.");
  }

  return { status: "subscribed", subscription: payload };
}

export async function unsubscribeBrowserAdminPush(): Promise<string | null> {
  const existing = await getExistingAdminPushSubscription();
  if (!existing) return null;
  const endpoint = existing.endpoint;
  await existing.unsubscribe().catch(() => {
    // Continuar para revocar también en el servidor.
  });
  return endpoint;
}
