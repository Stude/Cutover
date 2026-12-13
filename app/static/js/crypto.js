/**
 * Zero-dependency Web Crypto API End-to-End Encryption (E2EE) for Cutover.
 * Provides client-side AES-256-GCM encryption for cloud synchronization.
 * Keys are generated and kept exclusively in the client's URL hash and memory.
 */
(function(root) {
  "use strict";

  const keyMemoryCache = Object.create(null);
  const derivedSubkeyCache = Object.create(null);

  function isSupported() {
    const c = root.crypto || (typeof globalThis !== "undefined" ? globalThis.crypto : null);
    return !!(c && c.subtle && typeof c.subtle.encrypt === "function");
  }

  function _getCrypto() {
    return root.crypto || (typeof globalThis !== "undefined" ? globalThis.crypto : null);
  }

  function _bytesToHex(bytes) {
    let hex = "";
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  }

  function _hexToBytes(hex) {
    if (typeof hex !== "string" || hex.length % 2 !== 0) {
      throw new Error("Invalid hex key string");
    }
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) {
      const byteVal = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      if (Number.isNaN(byteVal)) {
        throw new Error("Invalid hex characters in key");
      }
      bytes[i] = byteVal;
    }
    return bytes;
  }

  function _bytesToBase64(bytes) {
    if (typeof btoa === "function") {
      let binary = "";
      const len = bytes.byteLength;
      for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      return btoa(binary);
    }
    throw new Error("No base64 encoding available");
  }

  function _base64ToBytes(base64) {
    if (typeof atob === "function") {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    }
    throw new Error("No base64 decoding available");
  }

  /**
   * Generates a cryptographically random 256-bit AES-GCM key as a 64-char hex string.
   */
  async function generateKey() {
    const c = _getCrypto();
    if (!c || !c.getRandomValues) {
      throw new Error("Secure random generator unavailable");
    }
    const keyBytes = new Uint8Array(32);
    c.getRandomValues(keyBytes);
    return _bytesToHex(keyBytes);
  }

  /**
   * Validates that a string is a 256-bit (64 hex character) key.
   */
  function isValidKey(hexKey) {
    return typeof hexKey === "string" && /^[0-9a-fA-F]{64}$/.test(hexKey.trim());
  }

  /**
   * Imports a 64-char hex string as a CryptoKey for AES-GCM (strictly 256-bit).
   */
  async function _importCryptoKey(hexKey) {
    const c = _getCrypto();
    if (!c?.subtle) {
      throw new Error("Web Crypto Subtle API unavailable");
    }
    const rawBytes = _hexToBytes(hexKey);
    if (rawBytes.length !== 32) {
      rawBytes.fill(0);
      throw new Error("AES-256-GCM requires a 32-byte (64 hex char) key");
    }
    try {
      return await c.subtle.importKey(
        "raw",
        rawBytes,
        { name: "AES-GCM" },
        false,
        ["encrypt", "decrypt"]
      );
    } finally {
      rawBytes.fill(0);
    }
  }

  function _subkeyCacheKey(rootHexKey, gameId, playerId) {
    return `${String(rootHexKey).trim().toLowerCase()}:${String(gameId).trim()}:${String(playerId).trim()}`;
  }

  /**
   * Derives a per-player 256-bit AES-GCM subkey using HKDF-SHA256:
   * HKDF-SHA256(rootKey, salt=gameId, info="player:" + playerId).
   */
  async function derivePlayerKey(rootHexKey, gameId, playerId) {
    if (!isValidKey(rootHexKey)) {
      throw new Error("HKDF derivation requires a valid 256-bit hex root key");
    }
    const cleanGameId = gameId ? String(gameId).trim() : "";
    const cleanPlayerId = playerId ? String(playerId).trim() : "";
    if (!cleanGameId || !cleanPlayerId) {
      throw new Error("HKDF derivation requires gameId and playerId");
    }
    const cacheKey = _subkeyCacheKey(rootHexKey, cleanGameId, cleanPlayerId);
    if (derivedSubkeyCache[cacheKey]) {
      return derivedSubkeyCache[cacheKey];
    }
    const c = _getCrypto();
    if (!c?.subtle?.importKey || !c?.subtle?.deriveBits) {
      throw new Error("Web Crypto HKDF API unavailable");
    }
    const rootBytes = _hexToBytes(rootHexKey.trim());
    const enc = new TextEncoder();
    let baseKey;
    try {
      baseKey = await c.subtle.importKey(
        "raw",
        rootBytes,
        "HKDF",
        false,
        ["deriveBits"]
      );
    } finally {
      rootBytes.fill(0);
    }
    const derivedBits = await c.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: enc.encode(cleanGameId),
        info: enc.encode("player:" + cleanPlayerId)
      },
      baseKey,
      256
    );
    const derivedHex = _bytesToHex(new Uint8Array(derivedBits));
    derivedSubkeyCache[cacheKey] = derivedHex;
    return derivedHex;
  }

  /**
   * Synchronously retrieves a previously derived per-player subkey from memory cache.
   */
  function getCachedPlayerKey(rootHexKey, gameId, playerId) {
    if (!rootHexKey || !gameId || !playerId) return null;
    const cacheKey = _subkeyCacheKey(rootHexKey, gameId, playerId);
    return derivedSubkeyCache[cacheKey] || null;
  }

  /**
   * Pre-derives and caches HKDF-SHA256 subkeys for a list of player objects.
   */
  async function prederivePlayerKeys(rootHexKey, gameId, players) {
    if (!isValidKey(rootHexKey) || !gameId || !Array.isArray(players)) return;
    const seen = new Set();
    const tasks = [];
    for (const p of players) {
      const pid = p?.player_id ? String(p.player_id).trim() : "";
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      tasks.push(derivePlayerKey(rootHexKey, gameId, pid));
    }
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  /**
   * Encrypts a JavaScript object using AES-256-GCM with mandatory AAD binding.
   * Refuses silent plaintext downgrade if key, AAD, or Web Crypto API is missing.
   * `aadStr` binds Additional Authenticated Data (e.g. `gameId:playerId`).
   * Returns `{ e2ee: true, ciphertext: base64, iv: base64, aad_bound: true }`.
   */
  async function encrypt(dataObj, hexKey, aadStr = "") {
    if (!hexKey || typeof hexKey !== "string") {
      throw new Error("E2EE encryption requires a 256-bit hex key");
    }
    if (!isSupported()) {
      throw new Error("Web Crypto API unavailable; refusing plaintext downgrade");
    }
    const cleanAad = aadStr ? String(aadStr).trim() : "";
    if (!cleanAad) {
      throw new Error("AAD context is required for E2EE encryption");
    }
    const c = _getCrypto();
    const cryptoKey = await _importCryptoKey(hexKey.trim());
    const iv = new Uint8Array(12);
    c.getRandomValues(iv);

    const jsonStr = JSON.stringify(dataObj);
    const enc = new TextEncoder();
    const plainBytes = enc.encode(jsonStr);

    const aesParams = {
      name: "AES-GCM",
      iv: iv,
      additionalData: enc.encode(cleanAad)
    };

    const ctBuffer = await c.subtle.encrypt(
      aesParams,
      cryptoKey,
      plainBytes
    );

    return {
      e2ee: true,
      ciphertext: _bytesToBase64(new Uint8Array(ctBuffer)),
      iv: _bytesToBase64(iv),
      aad_bound: true
    };
  }

  /**
   * Decrypts an encrypted payload `{ e2ee: true, ciphertext, iv, aad_bound: true }` using AES-256-GCM.
   * Strictly rejects unencrypted payloads, missing AAD context, missing `aad_bound`, and non-12-byte IVs.
   */
  async function decrypt(encPayload, hexKey, aadStr = "") {
    if (!encPayload || typeof encPayload !== "object" || encPayload.e2ee !== true) {
      throw new Error("Refusing unencrypted payload: E2EE envelope (e2ee: true) is required");
    }
    if (encPayload.aad_bound !== true) {
      throw new Error("E2EE payload must be AAD-bound (aad_bound: true)");
    }
    const cleanAad = aadStr ? String(aadStr).trim() : "";
    if (!cleanAad) {
      throw new Error("AAD context is required for E2EE decryption");
    }
    if (!hexKey || typeof hexKey !== "string") {
      throw new Error("E2EE decryption requires a 256-bit hex key");
    }
    if (!isSupported()) {
      throw new Error("Web Crypto API unavailable; cannot decrypt E2EE payload");
    }
    if (typeof encPayload.iv !== "string" || typeof encPayload.ciphertext !== "string") {
      throw new Error("Invalid E2EE payload: iv and ciphertext must be strings");
    }
    const c = _getCrypto();
    const cryptoKey = await _importCryptoKey(hexKey.trim());
    const ivBytes = _base64ToBytes(encPayload.iv);
    if (ivBytes.length !== 12) {
      throw new Error("Invalid E2EE IV length: AES-256-GCM requires a 12-byte IV");
    }
    const ctBytes = _base64ToBytes(encPayload.ciphertext);
    if (ctBytes.length < 16) {
      throw new Error("Invalid E2EE ciphertext length");
    }

    const aesParams = {
      name: "AES-GCM",
      iv: ivBytes,
      additionalData: new TextEncoder().encode(cleanAad)
    };

    const plainBuffer = await c.subtle.decrypt(
      aesParams,
      cryptoKey,
      ctBytes
    );

    const dec = new TextDecoder();
    const jsonStr = dec.decode(plainBuffer);
    return window.utils?.safeJsonParse ? window.utils.safeJsonParse(jsonStr, null) : JSON.parse(jsonStr);
  }

  /**
   * Gets the E2EE key for a game session from memory or sessionStorage.
   */
  function getKey(gameId) {
    if (!gameId) return null;
    const cleanId = String(gameId).trim();
    if (keyMemoryCache[cleanId]) {
      return keyMemoryCache[cleanId];
    }
    const stored = window.utils?.storage?.getSession("cutover_e2ee_key_" + cleanId);
    if (stored && isValidKey(stored)) {
      keyMemoryCache[cleanId] = stored;
      return stored;
    }
    return null;
  }

  /**
   * Stores the E2EE key for a game session in memory and sessionStorage.
   */
  function setKey(gameId, hexKey) {
    if (!gameId || !hexKey) return;
    const cleanId = String(gameId).trim();
    const cleanKey = String(hexKey).trim();
    if (!isValidKey(cleanKey)) return;
    keyMemoryCache[cleanId] = cleanKey;
    window.utils?.storage?.setSession("cutover_e2ee_key_" + cleanId, cleanKey);
  }

  /**
   * Clears the stored E2EE key.
   */
  function clearKey(gameId) {
    if (!gameId) return;
    const cleanId = String(gameId).trim();
    delete keyMemoryCache[cleanId];
    for (const k of Object.keys(derivedSubkeyCache)) {
      if (k.includes(`:${cleanId}:`)) {
        delete derivedSubkeyCache[k];
      }
    }
    window.utils?.storage?.removeSession("cutover_e2ee_key_" + cleanId);
  }

  /**
   * Clears all stored E2EE keys from memory cache and sessionStorage.
   */
  function clearAllKeys() {
    for (const k of Object.keys(keyMemoryCache)) {
      delete keyMemoryCache[k];
    }
    for (const k of Object.keys(derivedSubkeyCache)) {
      delete derivedSubkeyCache[k];
    }
    window.utils?.storage?.removeByPrefixes?.(["cutover_e2ee_key_"], "session");
  }

  const cutoverCrypto = {
    isSupported,
    isValidKey,
    generateKey,
    derivePlayerKey,
    getCachedPlayerKey,
    prederivePlayerKeys,
    encrypt,
    decrypt,
    getKey,
    setKey,
    clearKey,
    clearAllKeys
  };

  root.cutoverCrypto = cutoverCrypto;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = cutoverCrypto;
  }
})(typeof window !== "undefined" ? window : globalThis);
