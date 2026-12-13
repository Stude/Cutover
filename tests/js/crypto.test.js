import { describe, it, expect, beforeEach } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("cutoverCrypto E2EE Web Crypto module", () => {
  beforeEach(() => {
    initTestEnvironment(["app/static/js/crypto.js"]);
  });

  it("detects Web Crypto API support", () => {
    expect(window.cutoverCrypto.isSupported()).toBe(true);
  });

  it("generates a valid 256-bit (64-character) hex key", async () => {
    const key = await window.cutoverCrypto.generateKey();
    expect(typeof key).toBe("string");
    expect(key.length).toBe(64);
    expect(/^[0-9a-f]{64}$/.test(key)).toBe(true);
  });

  it("encrypts and decrypts complex triage payload correctly with mandatory AAD", async () => {
    const key = await window.cutoverCrypto.generateKey();
    const aad = "game_1:player_1";
    const originalPayload = {
      placements: { 1: "bucket_critical", 2: "bucket_lower" },
      orders: { bucket_critical: [1] },
      handled: { 1: true },
      notes: {
        1: [{ id: "n1", text: "Rotate secret tokens immediately", priority: "P1", owner: "@DevSecOps" }]
      },
      custom_cards: [{ id: 999, title: { en: "Custom threat" } }]
    };

    const encrypted = await window.cutoverCrypto.encrypt(originalPayload, key, aad);
    expect(encrypted.e2ee).toBe(true);
    expect(encrypted.aad_bound).toBe(true);
    expect(typeof encrypted.ciphertext).toBe("string");
    expect(typeof encrypted.iv).toBe("string");
    expect(encrypted.ciphertext).not.toContain("Rotate secret tokens immediately");

    const decrypted = await window.cutoverCrypto.decrypt(encrypted, key, aad);
    expect(decrypted).toEqual(originalPayload);
  });

  it("strictly rejects unencrypted plaintext payloads on decrypt", async () => {
    const key = await window.cutoverCrypto.generateKey();
    const plain = { placements: { 1: "bucket_1" } };
    await expect(
      window.cutoverCrypto.decrypt(plain, key, "game_1:player_1")
    ).rejects.toThrow(/Refusing unencrypted payload/);
    await expect(
      window.cutoverCrypto.decrypt(null, key, "game_1:player_1")
    ).rejects.toThrow(/Refusing unencrypted payload/);
  });

  it("rejects keys shorter or longer than 256 bits (32 bytes)", async () => {
    const short16ByteKey = "a".repeat(32); // 128-bit key
    expect(window.cutoverCrypto.isValidKey(short16ByteKey)).toBe(false);
    await expect(
      window.cutoverCrypto.encrypt({ test: 1 }, short16ByteKey, "game_1:player_1")
    ).rejects.toThrow(/32-byte/);

    const validKey = await window.cutoverCrypto.generateKey();
    expect(window.cutoverCrypto.isValidKey(validKey)).toBe(true);
    const enc = await window.cutoverCrypto.encrypt({ test: 1 }, validKey, "game_1:player_1");
    await expect(
      window.cutoverCrypto.decrypt(enc, short16ByteKey, "game_1:player_1")
    ).rejects.toThrow(/32-byte/);
  });

  it("refuses silent plaintext downgrade when key, AAD, or Web Crypto is unavailable", async () => {
    await expect(
      window.cutoverCrypto.encrypt({ secret: "data" }, "", "game_1:player_1")
    ).rejects.toThrow(/requires a 256-bit hex key/);

    await expect(
      window.cutoverCrypto.encrypt({ secret: "data" }, null, "game_1:player_1")
    ).rejects.toThrow(/requires a 256-bit hex key/);

    const validKey = await window.cutoverCrypto.generateKey();
    await expect(
      window.cutoverCrypto.encrypt({ secret: "data" }, validKey, "")
    ).rejects.toThrow(/AAD context is required/);

    const origCrypto = window.crypto;
    try {
      Object.defineProperty(window, "crypto", { value: {}, configurable: true });
      expect(window.cutoverCrypto.isSupported()).toBe(false);
      await expect(
        window.cutoverCrypto.encrypt({ secret: "data" }, validKey, "game_1:player_1")
      ).rejects.toThrow(/refusing plaintext downgrade/);
    } finally {
      Object.defineProperty(window, "crypto", { value: origCrypto, configurable: true });
    }
  });

  it("refuses silent pass-through on decrypt when E2EE payload has missing key", async () => {
    const key = await window.cutoverCrypto.generateKey();
    const enc = await window.cutoverCrypto.encrypt({ secret: 123 }, key, "game_1:player_1");
    await expect(
      window.cutoverCrypto.decrypt(enc, "", "game_1:player_1")
    ).rejects.toThrow(/requires a 256-bit hex key/);
  });

  it("binds and enforces AAD context (gameId:playerId) and blocks cross-player transplant", async () => {
    const key = await window.cutoverCrypto.generateKey();
    const payload = { placements: { 1: "critical" } };
    const enc = await window.cutoverCrypto.encrypt(payload, key, "game_1:player_A");

    expect(enc.e2ee).toBe(true);
    expect(enc.aad_bound).toBe(true);

    // Matching AAD succeeds
    const dec = await window.cutoverCrypto.decrypt(enc, key, "game_1:player_A");
    expect(dec).toEqual(payload);

    // Tampered / swapped player AAD rejects
    await expect(
      window.cutoverCrypto.decrypt(enc, key, "game_1:player_B")
    ).rejects.toThrow();

    // Missing AAD rejects
    await expect(
      window.cutoverCrypto.decrypt(enc, key, "")
    ).rejects.toThrow(/AAD context is required/);

    // Stripping aad_bound flag is rejected immediately
    const stripped = { e2ee: true, ciphertext: enc.ciphertext, iv: enc.iv };
    await expect(
      window.cutoverCrypto.decrypt(stripped, key, "game_1:player_A")
    ).rejects.toThrow(/aad_bound/);
  });

  it("rejects non-12-byte IVs in AES-256-GCM decrypt", async () => {
    const key = await window.cutoverCrypto.generateKey();
    const enc = await window.cutoverCrypto.encrypt({ ok: true }, key, "game_1:player_A");
    const badIvShort = btoa("1234"); // 4 bytes
    const badIvLong = btoa("1234567890123456"); // 16 bytes

    await expect(
      window.cutoverCrypto.decrypt({ ...enc, iv: badIvShort }, key, "game_1:player_A")
    ).rejects.toThrow(/12-byte IV/);

    await expect(
      window.cutoverCrypto.decrypt({ ...enc, iv: badIvLong }, key, "game_1:player_A")
    ).rejects.toThrow(/12-byte IV/);
  });

  it("derives isolated per-player HKDF-SHA256 subkeys from root key", async () => {
    const rootKey = await window.cutoverCrypto.generateKey();
    const keyAlice = await window.cutoverCrypto.derivePlayerKey(rootKey, "game_hkdf", "player_alice");
    const keyBob = await window.cutoverCrypto.derivePlayerKey(rootKey, "game_hkdf", "player_bob");
    const keyAliceOtherGame = await window.cutoverCrypto.derivePlayerKey(rootKey, "game_other", "player_alice");

    expect(window.cutoverCrypto.isValidKey(keyAlice)).toBe(true);
    expect(keyAlice).not.toBe(rootKey);
    expect(keyAlice).not.toBe(keyBob);
    expect(keyAlice).not.toBe(keyAliceOtherGame);
    expect(await window.cutoverCrypto.derivePlayerKey(rootKey, "game_hkdf", "player_alice")).toBe(keyAlice);
    expect(window.cutoverCrypto.getCachedPlayerKey(rootKey, "game_hkdf", "player_alice")).toBe(keyAlice);

    // Alice's ciphertext cannot be decrypted with Bob's subkey
    const aliceCt = await window.cutoverCrypto.encrypt({ secret: "alice" }, keyAlice, "game_hkdf:player_alice");
    await expect(
      window.cutoverCrypto.decrypt(aliceCt, keyBob, "game_hkdf:player_alice")
    ).rejects.toThrow();

    await expect(
      window.cutoverCrypto.derivePlayerKey("badkey", "game_hkdf", "player_alice")
    ).rejects.toThrow();
    await expect(
      window.cutoverCrypto.derivePlayerKey(rootKey, "", "player_alice")
    ).rejects.toThrow();
  });

  it("manages session keys in cache and storage", () => {
    const gameId = "game_test_e2ee_123";
    const testKey = "a".repeat(64);

    window.cutoverCrypto.setKey(gameId, testKey);
    expect(window.cutoverCrypto.getKey(gameId)).toBe(testKey);

    window.cutoverCrypto.clearKey(gameId);
    expect(window.cutoverCrypto.getKey(gameId)).toBe(null);

    window.cutoverCrypto.setKey("game_a", testKey);
    window.cutoverCrypto.setKey("game_b", "b".repeat(64));
    window.cutoverCrypto.clearAllKeys();
    expect(window.cutoverCrypto.getKey("game_a")).toBe(null);
    expect(window.cutoverCrypto.getKey("game_b")).toBe(null);
  });

  it("hydrates session keys from sessionStorage and rejects invalid decrypt envelopes", async () => {
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/utils.js",
      "app/static/js/crypto.js"
    ]);
    const validKey = "aa".repeat(32);
    window.utils.storage.setSession("cutover_e2ee_key_g_sess", validKey);
    expect(window.cutoverCrypto.getKey("g_sess")).toBe(validKey);

    await expect(
      window.cutoverCrypto.decrypt({ e2ee: true, aad_bound: true, iv: 123, ciphertext: "abc" }, validKey, "aad")
    ).rejects.toThrow();
    await expect(
      window.cutoverCrypto.decrypt(
        { e2ee: true, aad_bound: true, iv: btoa("short"), ciphertext: btoa("12345678901234567890") },
        validKey,
        "aad"
      )
    ).rejects.toThrow();
    await expect(
      window.cutoverCrypto.decrypt(
        { e2ee: true, aad_bound: true, iv: btoa("123456789012"), ciphertext: btoa("short") },
        validKey,
        "aad"
      )
    ).rejects.toThrow();

    // clearKey evicts both the game root key and derived player subkeys for that game
    await window.cutoverCrypto.derivePlayerKey(validKey, "g_sess", "player_1");
    expect(window.cutoverCrypto.getCachedPlayerKey(validKey, "g_sess", "player_1")).toBeTruthy();
    window.cutoverCrypto.clearKey("g_sess");
    expect(window.cutoverCrypto.getCachedPlayerKey(validKey, "g_sess", "player_1")).toBeNull();
  });
});
