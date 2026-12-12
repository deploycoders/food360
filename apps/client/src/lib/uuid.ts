export interface CryptoProvider {
  randomUUID?: () => string;
  getRandomValues?: (array: Uint8Array) => Uint8Array;
}

/**
 * Generates a cryptographically secure UUID v4 string.
 * Uses `crypto.randomUUID()` when available (secure contexts) and falls back
 * to `crypto.getRandomValues()` (available over local HTTP LAN origins).
 */
export function generateUuidV4(
  cryptoProvider: CryptoProvider | null | undefined = globalThis.crypto,
): string {
  if (cryptoProvider && typeof cryptoProvider.randomUUID === "function") {
    return cryptoProvider.randomUUID();
  }

  if (cryptoProvider && typeof cryptoProvider.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoProvider.getRandomValues(bytes);

    // RFC 4122 section 4.4: set version to 4 (0100xxxx) and variant to 1 (10xxxxxx).
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;

    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
    return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
  }

  throw new Error(
    "Se requiere un contexto compatible con Web Crypto API para generar identificadores seguros.",
  );
}
