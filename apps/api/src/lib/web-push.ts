import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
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

// ──────────────────────────────────────────────────────────────
// Protección SSRF para endpoints Web Push
// ──────────────────────────────────────────────────────────────

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".home.arpa",
];

function stripBrackets(hostname: string): string {
  const lower = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (lower.startsWith("[") && lower.endsWith("]")) {
    return lower.slice(1, -1);
  }
  return lower;
}

function parseIpv4ToOctets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => Number(part));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return [nums[0], nums[1], nums[2], nums[3]];
}

export function isPrivateOrReservedIpv4(ip: string): boolean {
  const octets = parseIpv4ToOctets(ip);
  if (!octets) return true;
  const [a, b, c] = octets;

  if (a === 0) return true; // 0.0.0.0/8 (unspecified)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // Multicast (224/4) y reservadas (240/4)

  return false;
}

function expandIpv6Groups(rawIp: string): number[] | null {
  const ip = rawIp.split("%")[0].toLowerCase();
  const hasDoubleColon = ip.includes("::");
  if (hasDoubleColon && ip.indexOf("::") !== ip.lastIndexOf("::")) {
    return null;
  }

  const expandPart = (part: string): number[] | null => {
    if (!part) return [];
    const segments = part.split(":");
    const groups: number[] = [];
    for (const seg of segments) {
      if (seg.includes(".")) {
        const v4 = parseIpv4ToOctets(seg);
        if (!v4) return null;
        groups.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(seg)) return null;
        groups.push(parseInt(seg, 16));
      }
    }
    return groups;
  };

  if (hasDoubleColon) {
    const [leftRaw, rightRaw] = ip.split("::");
    const left = expandPart(leftRaw);
    const right = expandPart(rightRaw);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 0) return null;
    return [...left, ...Array<number>(missing).fill(0), ...right];
  }

  const full = expandPart(ip);
  if (!full || full.length !== 8) return null;
  return full;
}

export function isPrivateOrReservedIpv6(ip: string): boolean {
  const groups = expandIpv6Groups(ip);
  if (!groups) return true;

  const isAllZeroExceptLast =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0;

  // Unspecified (::) and loopback (::1)
  if (isAllZeroExceptLast && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
    return true;
  }

  // IPv4-mapped IPv6 (::ffff:a.b.c.d)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const mappedV4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
    return isPrivateOrReservedIpv4(mappedV4);
  }

  // IPv4-compatible IPv6 (::a.b.c.d)
  if (isAllZeroExceptLast) {
    const compatV4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
    return isPrivateOrReservedIpv4(compatV4);
  }

  const first = groups[0];
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 (Unique Local)
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 (Link-Local)
  if ((first & 0xffc0) === 0xfec0) return true; // fec0::/10 (Deprecated Site-Local)
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 (Multicast)
  if (first === 0x2001 && groups[1] === 0x0db8) return true; // 2001:db8::/32 (Documentation)
  if (first === 0x0064 && groups[1] === 0xff9b) return true; // 64:ff9b::/96 (NAT64)
  if (first === 0x0100 && groups[1] === 0) return true; // 100::/64 (Discard)

  return false;
}

export function isPublicIpAddress(ip: string): boolean {
  const clean = stripBrackets(ip);
  const version = isIP(clean);
  if (version === 4) return !isPrivateOrReservedIpv4(clean);
  if (version === 6) return !isPrivateOrReservedIpv6(clean);
  return false;
}

function isBlockedHostname(hostname: string): boolean {
  const clean = stripBrackets(hostname);
  if (!clean) return true;
  if (BLOCKED_HOSTNAMES.has(clean)) return true;
  if (BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => clean.endsWith(suffix))) {
    return true;
  }
  const ipVersion = isIP(clean);
  if (ipVersion === 4) return isPrivateOrReservedIpv4(clean);
  if (ipVersion === 6) return isPrivateOrReservedIpv6(clean);
  // Rechazar hostnames de una sola etiqueta sin TLD (p. ej. nombres internos Docker/K8s)
  if (!clean.includes(".")) return true;
  return false;
}

export const webPushDns = {
  lookup: async (hostname: string): Promise<Array<{ address: string; family: number }>> =>
    dnsLookup(hostname, { all: true, verbatim: true }),
};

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

    if (parsed.protocol !== "https:") {
      return {
        valid: false,
        error: "El endpoint de suscripción debe utilizar HTTPS",
      };
    }

    if (parsed.username || parsed.password) {
      return {
        valid: false,
        error: "El endpoint de suscripción no puede incluir credenciales",
      };
    }

    if (parsed.port && parsed.port !== "443") {
      return {
        valid: false,
        error: "El puerto del endpoint de suscripción no está permitido",
      };
    }

    if (isBlockedHostname(parsed.hostname)) {
      return {
        valid: false,
        error: "El destino del endpoint de suscripción no está permitido",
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

/**
 * Validación asíncrona anti-SSRF mediante resolución DNS: comprueba que todas
 * las direcciones IP resueltas para el hostname del endpoint sean públicas.
 */
export async function validatePushEndpointDestination(
  endpoint: string,
): Promise<{ valid: true } | { valid: false; error: string }> {
  let hostname: string;
  try {
    const parsed = new URL(endpoint);
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      (parsed.port && parsed.port !== "443") ||
      isBlockedHostname(parsed.hostname)
    ) {
      return {
        valid: false,
        error: "El destino del endpoint de suscripción no está permitido",
      };
    }
    hostname = stripBrackets(parsed.hostname);
  } catch {
    return { valid: false, error: "La URL del endpoint Push no es válida" };
  }

  // Si ya es una IP literal pública, pasó isBlockedHostname arriba.
  if (isIP(hostname) !== 0) {
    return isPublicIpAddress(hostname)
      ? { valid: true }
      : {
          valid: false,
          error: "El destino del endpoint de suscripción no está permitido",
        };
  }

  try {
    const addresses = await webPushDns.lookup(hostname);
    if (!Array.isArray(addresses) || addresses.length === 0) {
      return {
        valid: false,
        error: "No se pudo verificar el destino del endpoint Push",
      };
    }

    for (const entry of addresses) {
      if (!isPublicIpAddress(entry.address)) {
        return {
          valid: false,
          error: "El destino del endpoint de suscripción no está permitido",
        };
      }
    }

    return { valid: true };
  } catch {
    return {
      valid: false,
      error: "No se pudo verificar el destino del endpoint Push",
    };
  }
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

  // Revalidar el destino justo antes de emitir la solicitud saliente (anti-SSRF).
  const destCheck = await validatePushEndpointDestination(target.endpoint);
  if (!destCheck.valid) {
    return {
      ok: false,
      status: "FAILED",
      retryable: false,
      httpStatus: null,
      error: destCheck.error,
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
    const statusCode = result.statusCode ?? 201;

    // Bloquear redirecciones: un proveedor Push legítimo responde 2xx, nunca 3xx.
    if (statusCode >= 300 && statusCode < 400) {
      return {
        ok: false,
        status: "FAILED",
        retryable: false,
        httpStatus: statusCode,
        error: "Redirección no permitida en endpoint Push",
      };
    }

    return {
      ok: true,
      status: "SENT",
      httpStatus: statusCode,
    };
  } catch (error: unknown) {
    const statusCode =
      error &&
      typeof error === "object" &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
        ? error.statusCode
        : null;

    if (statusCode !== null && statusCode >= 300 && statusCode < 400) {
      return {
        ok: false,
        status: "FAILED",
        retryable: false,
        httpStatus: statusCode,
        error: "Redirección no permitida en endpoint Push",
      };
    }

    const message =
      error instanceof Error
        ? error.message.slice(0, 300)
        : "Error enviando notificación Push";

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
