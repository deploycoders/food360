import type { PushSubscription } from "web-push";

type WebPushModule = typeof import("web-push");

let cachedWebPush: WebPushModule | null = null;

async function loadWebPush(): Promise<WebPushModule> {
  if (cachedWebPush) return cachedWebPush;
  const imported = (await import("web-push")) as WebPushModule & {
    default?: WebPushModule;
  };
  cachedWebPush = imported.default ?? imported;
  return cachedWebPush;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  eventType: string;
  orderId?: string | null;
  orderCode?: string | null;
}

export interface StoredPushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type PushDeliveryOutcome =
  | { ok: true; status: "SENT"; httpStatus: number }
  | {
      ok: false;
      status: "EXPIRED";
      retryable: false;
      httpStatus: number;
      error: string;
    }
  | {
      ok: false;
      status: "FAILED";
      retryable: boolean;
      httpStatus: number | null;
      error: string;
    };

let configuredSignature: string | null = null;

export function getVapidPublicKey(): string | null {
  const key = process.env.VAPID_PUBLIC_KEY?.trim();
  return key && key.length >= 20 ? key : null;
}

function getVapidConfig(): {
  publicKey: string;
  privateKey: string;
  subject: string;
} | null {
  const publicKey = getVapidPublicKey();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();

  if (!publicKey || !privateKey || !subject) {
    return null;
  }

  return { publicKey, privateKey, subject };
}

export function isWebPushConfigured(): boolean {
  return getVapidConfig() !== null;
}

export function validatePushSubscriptionInput(raw: unknown):
  | { valid: true; data: StoredPushTarget }
  | { valid: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, error: "Suscripción Push inválida" };
  }

  const record = raw as Record<string, unknown>;
  const endpoint = typeof record.endpoint === "string" ? record.endpoint.trim() : "";
  const keys =
    record.keys && typeof record.keys === "object" && !Array.isArray(record.keys)
      ? (record.keys as Record<string, unknown>)
      : null;

  if (!endpoint || endpoint.length > 2048) {
    return { valid: false, error: "El endpoint de suscripción no es válido" };
  }

  try {
    const parsed = new URL(endpoint);
    const isLocalhost =
      parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocalhost)) {
      return {
        valid: false,
        error: "El endpoint de suscripción debe utilizar HTTPS",
      };
    }
  } catch {
    return { valid: false, error: "La URL del endpoint Push no es válida" };
  }

  const p256dh = typeof keys?.p256dh === "string" ? keys.p256dh.trim() : "";
  const auth = typeof keys?.auth === "string" ? keys.auth.trim() : "";

  if (p256dh.length < 20 || p256dh.length > 512 || auth.length < 10 || auth.length > 256) {
    return {
      valid: false,
      error: "Las claves criptográficas de la suscripción Push no son válidas",
    };
  }

  return {
    valid: true,
    data: { endpoint, p256dh, auth },
  };
}

export const webPushTransport = {
  async send(
    subscription: PushSubscription,
    payload: string,
  ): Promise<{ statusCode: number }> {
    const config = getVapidConfig();
    if (!config) {
      throw new Error("WEB_PUSH_NOT_CONFIGURED");
    }

    const webPush = await loadWebPush();
    const signature = `${config.subject}|${config.publicKey}|${config.privateKey.slice(0, 6)}`;
    if (configuredSignature !== signature) {
      webPush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
      configuredSignature = signature;
    }

    const result = await webPush.sendNotification(subscription, payload, {
      TTL: 3600,
      urgency: "high",
    });

    return { statusCode: result.statusCode };
  },
};

export async function sendWebPushNotification(
  target: StoredPushTarget,
  payload: PushPayload,
): Promise<PushDeliveryOutcome> {
  if (!isWebPushConfigured()) {
    return {
      ok: false,
      status: "FAILED",
      retryable: false,
      httpStatus: null,
      error: "Web Push no está configurado en el servidor",
    };
  }

  const subscription: PushSubscription = {
    endpoint: target.endpoint,
    keys: {
      p256dh: target.p256dh,
      auth: target.auth,
    },
  };

  try {
    const result = await webPushTransport.send(
      subscription,
      JSON.stringify(payload),
    );
    return {
      ok: true,
      status: "SENT",
      httpStatus: result.statusCode ?? 201,
    };
  } catch (error: unknown) {
    const statusCode =
      error &&
      typeof error === "object" &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
        ? error.statusCode
        : null;

    const message =
      error instanceof Error ? error.message.slice(0, 300) : "Error enviando notificación Push";

    if (statusCode === 404 || statusCode === 410) {
      return {
        ok: false,
        status: "EXPIRED",
        retryable: false,
        httpStatus: statusCode,
        error: "Suscripción Push expirada o revocada",
      };
    }

    const retryable =
      statusCode === null || statusCode === 429 || statusCode >= 500;

    return {
      ok: false,
      status: "FAILED",
      retryable,
      httpStatus: statusCode,
      error: message,
    };
  }
}
