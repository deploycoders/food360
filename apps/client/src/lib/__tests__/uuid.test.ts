import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { generateUuidV4, type CryptoProvider } from "../uuid.ts";

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("generateUuidV4", () => {
  it("uses crypto.randomUUID when available", () => {
    const expected = "11111111-2222-4333-8444-555555555555";
    let called = false;
    const uuid = generateUuidV4({
      randomUUID: () => {
        called = true;
        return expected;
      },
      getRandomValues: () => {
        throw new Error("getRandomValues should not be called when randomUUID exists");
      },
    });

    assert.equal(called, true);
    assert.equal(uuid, expected);
  });

  it("falls back to crypto.getRandomValues when randomUUID is unavailable (HTTP LAN context)", () => {
    const uuid = generateUuidV4({
      getRandomValues: (array) => webcrypto.getRandomValues(array),
    });

    assert.match(uuid, UUID_V4_PATTERN);
  });

  it("sets RFC 4122 version 4 and variant bits correctly across boundary byte values", () => {
    // All 0x00 bytes -> version nibble becomes 4, variant nibble becomes 8
    const zeroUuid = generateUuidV4({
      getRandomValues: (array) => {
        new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(0x00);
        return array;
      },
    });
    assert.equal(zeroUuid, "00000000-0000-4000-8000-000000000000");
    assert.match(zeroUuid, UUID_V4_PATTERN);

    // All 0xff bytes -> version nibble becomes 4, variant nibble becomes b
    const maxUuid = generateUuidV4({
      getRandomValues: (array) => {
        new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(0xff);
        return array;
      },
    });
    assert.equal(maxUuid, "ffffffff-ffff-4fff-bfff-ffffffffffff");
    assert.match(maxUuid, UUID_V4_PATTERN);
  });

  it("throws an explicit safe error when neither randomUUID nor getRandomValues is available", () => {
    assert.throws(() => generateUuidV4({}), /Web Crypto API/i);
    assert.throws(
      () => generateUuidV4(null as unknown as CryptoProvider),
      /Web Crypto API/i,
    );
  });
});
