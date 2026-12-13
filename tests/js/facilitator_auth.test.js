import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("facilitator_auth.js unit tests", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/utils.js",
      "app/static/js/workshop_summary.js",
      "app/static/js/crypto.js",
      "app/static/js/facilitator_risk.js",
      "app/static/js/facilitator_links.js",
      "app/static/js/facilitator_notes.js",
      "app/static/js/facilitator_auth.js",
      "app/static/js/facilitator_register.js",
      "app/static/js/facilitator.js"
    ]);
    window.i18n.setLang("en");
    window.app = {
      showView: vi.fn(),
      navigateTo: vi.fn(),
      getActiveView: () => "facilitator",
      setSuppressNextHashChange: vi.fn()
    };
    window.timer = {
      initGameTimer: vi.fn(),
      applyServerTimerState: vi.fn(),
      stopGameTimerSync: vi.fn()
    };

    document.body.innerHTML = `
      <div id="toast-container"></div>
      <div id="fac-game-name"></div>
      <div id="fac-game-id-text"></div>
      <div id="fac-welcome-instruction"></div>
      <div id="fac-e2ee-recovery-banner"></div>
      <div id="fac-summary-kpis">kpi</div>
      <div id="fac-risk-summary-container">risk</div>
      <div id="fac-player-links-list">links</div>
      <div id="fac-master-threats-container">threats</div>
      <div id="fac-threat-rows">rows</div>
      <div id="unlock-modal-overlay" style="display: none;">
        <input id="unlock-game-id-hidden" />
        <div id="unlock-game-id-group"><input id="unlock-game-id-input" /></div>
        <input id="unlock-password-input" />
      </div>
    `;
  });

  afterEach(() => {
    window.facilitatorAuth.stopFacilitatorPolling();
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("opens unlock modal when master_token is missing and loads data when token exists", async () => {
    await window.facilitator.loadFacilitatorView("game_no_token");
    const overlay = document.getElementById("unlock-modal-overlay");
    expect(overlay.classList.contains("open")).toBe(true);
    expect(document.getElementById("unlock-game-id-input").value).toBe("game_no_token");
    expect(document.getElementById("fac-summary-kpis").innerHTML).toBe("");

    window.facilitator.cancelUnlockModal();
    expect(overlay.classList.contains("open")).toBe(false);
    expect(window.app.showView).toHaveBeenCalledWith("home");

    // With token stored in sessionStorage
    sessionStorage.setItem("master_token_game_with_token", "tok_master");
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => '"etag-1"' },
      json: async () => ({
        game_id: "game_with_token",
        game_name: "Demo Workshop",
        allow_server_sync: true,
        deck_cards: [],
        buckets: [],
        player_progress: [],
        player_links: [],
        timer_state: { seconds: 600, running: false },
        server_time: 1000
      })
    });

    await window.facilitator.loadFacilitatorView("game_with_token");
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/games/game_with_token",
      expect.objectContaining({ headers: { "X-Master-Token": "tok_master" } })
    );
    expect(window.app.showView).toHaveBeenCalledWith("facilitator");
    expect(window.timer.initGameTimer).toHaveBeenCalledWith("game_with_token", true);
    expect(window.timer.applyServerTimerState).toHaveBeenCalled();

    // Silent polling with ETag -> 304 Not Modified
    globalThis.fetch.mockResolvedValueOnce({ ok: false, status: 304 });
    const ok304 = await window.facilitator.fetchFacilitatorData("tok_master", true);
    expect(ok304).toBe(true);
    expect(globalThis.fetch).toHaveBeenLastCalledWith(
      "/api/games/game_with_token",
      expect.objectContaining({
        headers: { "X-Master-Token": "tok_master", "If-None-Match": '"etag-1"' }
      })
    );
  });

  it("collects sanitized player-created cards after decrypting facilitator progress", async () => {
    const customCard = {
      id: 901,
      title: { en: "Player threat" },
      category: "Security",
      image_url: "https://evil.example.com/untrusted.png"
    };
    window.cardComponent = { registerCards: vi.fn() };
    window.cutoverCrypto.getKey = vi.fn(() => "master-key");
    window.cutoverCrypto.prederivePlayerKeys = vi.fn().mockResolvedValue(undefined);
    window.cutoverCrypto.derivePlayerKey = vi.fn().mockResolvedValue("player-key");
    window.cutoverCrypto.decrypt = vi.fn().mockResolvedValue({
      placements: { "901": "investigate" },
      custom_cards: [customCard, { ...customCard, id: 1001 }]
    });

    const data = {
      allow_server_sync: true,
      deck_cards: [{ id: 1, title: { en: "Deck card" } }],
      player_links: [{ player_id: "p4", player_name: "Carol", player_index: 4 }],
      player_progress: [{
        player_id: "p4",
        player_name: "Carol",
        total_cards: 1,
        triage_state: { e2ee: true, ciphertext: "encrypted", iv: "iv" }
      }]
    };

    await window.facilitator.decryptPlayerProgress(data, "game_custom");

    expect(data.player_custom_cards).toHaveLength(1);
    expect(data.player_custom_cards[0]).toMatchObject({
      id: 901,
      title: customCard.title,
      category: "Security",
      image_url: "/card_assets/images/card_back.webp",
      is_custom: true,
      created_by: "Carol"
    });
    expect(data.player_progress[0].custom_card_count).toBe(1);
    expect(window.cardComponent.registerCards).toHaveBeenCalledWith(data.player_custom_cards);
  });

  it("handles unlock submission validation, error statuses (401/404/429/500), and success", async () => {
    const toastSpy = vi.spyOn(window.utils, "showToast");
    window.facilitator.openUnlockModal("");

    // Missing game ID warns
    document.getElementById("unlock-game-id-input").value = "";
    document.getElementById("unlock-game-id-hidden").value = "";
    window.facilitator.setCurrentGameId(null);
    await window.facilitator.submitUnlockGame();
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining("Game ID"), "warning");

    // Set game ID, missing password focuses input without fetch
    document.getElementById("unlock-game-id-input").value = "game_u1";
    const pwInput = document.getElementById("unlock-password-input");
    pwInput.value = "";
    globalThis.fetch = vi.fn();
    await window.facilitator.submitUnlockGame();
    expect(globalThis.fetch).not.toHaveBeenCalled();

    // Error status responses
    for (const [status, expectedType] of [[401, "error"], [404, "error"], [429, "warning"], [500, "error"]]) {
      pwInput.value = "SecretPass123!";
      globalThis.fetch.mockResolvedValueOnce({ ok: false, status });
      await window.facilitator.submitUnlockGame();
      expect(toastSpy).toHaveBeenLastCalledWith(expect.any(String), expectedType);
      expect(pwInput.value).toBe("");
    }

    // Success response
    pwInput.value = "CorrectPass123!";
    globalThis.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        game_id: "game_u1",
        game_name: "Unlocked Game",
        master_token: "new_master_tok",
        buckets: [],
        deck_cards: [],
        player_progress: [],
        player_links: []
      })
    });
    await window.facilitator.submitUnlockGame();
    expect(pwInput.value).toBe("");
    expect(pwInput.type).toBe("password");
    expect(sessionStorage.getItem("master_token_game_u1")).toBe("new_master_tok");
    expect(sessionStorage.getItem("last_active_facilitator_game_id")).toBe("game_u1");
    expect(window.app.showView).toHaveBeenCalledWith("facilitator");
  });

  it("locks dashboard and purges session state and DOM containers", () => {
    window.facilitator.setCurrentGameId("game_lock1");
    window.facilitator.setCurrentData({ game_id: "game_lock1" });
    sessionStorage.setItem("master_token_game_lock1", "tok");
    sessionStorage.setItem("last_active_facilitator_game_id", "game_lock1");
    sessionStorage.setItem("last_active_game_id", "game_lock1");

    window.facilitator.lockFacilitatorDashboard();
    expect(sessionStorage.getItem("master_token_game_lock1")).toBeNull();
    expect(sessionStorage.getItem("last_active_facilitator_game_id")).toBeNull();
    expect(window.facilitator.getData()).toBeNull();
    expect(window.facilitator.getGameId()).toBeNull();
    expect(document.getElementById("fac-game-name").textContent).toBe("");
    expect(window.app.showView).toHaveBeenCalledWith("home");
  });

  it("prompts and executes GDPR server deletion across success, API error, and network error", async () => {
    window.facilitator.setCurrentGameId("game_del");
    sessionStorage.setItem("master_token_game_del", "tok_del");
    localStorage.setItem("cutover_fac_local_state_game_del", "{}");
    const toastSpy = vi.spyOn(window.utils, "showToast");

    // Cancelled confirmation does not delete
    const confirmSpy = vi.spyOn(window.utils, "showAppConfirm").mockResolvedValue(false);
    globalThis.fetch = vi.fn();
    await window.facilitator.promptDeleteGameServer();
    expect(globalThis.fetch).not.toHaveBeenCalled();

    // Confirmed deletion succeeds
    confirmSpy.mockResolvedValue(true);
    globalThis.fetch.mockResolvedValueOnce({ ok: true, status: 200 });
    await window.facilitator.promptDeleteGameServer();
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/games/game_del/delete",
      expect.objectContaining({ method: "POST" })
    );
    expect(sessionStorage.getItem("master_token_game_del")).toBeNull();
    expect(localStorage.getItem("cutover_fac_local_state_game_del")).toBeNull();
    expect(window.app.navigateTo).toHaveBeenCalledWith("#home");

    // Failed API response
    window.facilitator.setCurrentGameId("game_del2");
    globalThis.fetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => ({ error: "Forbidden" })
    });
    await window.facilitator.executeDeleteGameFromServer("game_del2");
    expect(toastSpy).toHaveBeenCalledWith("Forbidden", "error");

    // Network failure
    globalThis.fetch.mockRejectedValueOnce(new Error("Offline"));
    await window.facilitator.executeDeleteGameFromServer("game_del2");
    expect(toastSpy).toHaveBeenLastCalledWith("Network error: Offline", "error");
  });

  it("merges Zero-Knowledge local state, handles fetch errors, and polls when visible", async () => {
    window.facilitator.setCurrentGameId("game_zk");
    sessionStorage.setItem("master_token_game_zk", "tok_zk");
    localStorage.setItem(
      "cutover_fac_local_state_game_zk",
      JSON.stringify({
        handled: { 1: true },
        notes: { 1: [{ id: "n1", text: "Local note" }] },
        facilitator_name: "Lead Fac"
      })
    );

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        game_id: "game_zk",
        allow_server_sync: false,
        buckets: [],
        deck_cards: [],
        player_progress: [],
        player_links: []
      })
    });

    const ok = await window.facilitator.fetchFacilitatorData("tok_zk", false);
    expect(ok).toBe(true);
    const data = window.facilitator.getData();
    expect(data.master_state.handled["1"]).toBe(true);
    expect(data.master_state.facilitator_name).toBe("Lead Fac");

    // 401 opens unlock modal
    globalThis.fetch.mockResolvedValueOnce({ ok: false, status: 401 });
    expect(await window.facilitator.fetchFacilitatorData("tok_zk", false)).toBe(false);
    expect(document.getElementById("unlock-modal-overlay").classList.contains("open")).toBe(true);
    window.facilitator.closeUnlockModal();

    // 404 stops polling and shows toast
    globalThis.fetch.mockResolvedValueOnce({ ok: false, status: 404 });
    expect(await window.facilitator.fetchFacilitatorData("tok_zk", false)).toBe(false);

    // Network error
    globalThis.fetch.mockRejectedValueOnce(new Error("Timeout"));
    expect(await window.facilitator.fetchFacilitatorData("tok_zk", false)).toBe(false);

    // Polling interval triggers fetch
    globalThis.fetch.mockResolvedValue({ ok: false, status: 304 });
    window.facilitator.startFacilitatorPolling();
    vi.advanceTimersByTime(60000);
    expect(globalThis.fetch).toHaveBeenCalled();

    // Visibility change triggers fetch
    const callsBefore = globalThis.fetch.mock.calls.length;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(globalThis.fetch.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it("_parseE2eeKeyInput handles facilitator: and #facilitator: prefixes and rejects mismatched game IDs", async () => {
    const validHex = "a".repeat(64);
    window.facilitator.setCurrentGameId("g1");
    window.facilitator.setCurrentData({
      game_id: "g1",
      allow_server_sync: true,
      buckets: [],
      deck_cards: [],
      player_progress: [],
      master_state: { handled: {}, notes: {} }
    });
    const setKeySpy = vi.spyOn(window.cutoverCrypto, "setKey");
    const toastSpy = vi.spyOn(window.utils, "showToast");

    document.body.innerHTML += `<input id="fac-e2ee-key-input" value="">`;
    const inputEl = document.getElementById("fac-e2ee-key-input");

    // Mismatched gameId with #facilitator: prefix
    inputEl.value = `https://cutover.example.com/#facilitator:g2:${validHex}`;
    await window.facilitator.applyFacilitatorE2eeKey();
    expect(setKeySpy).not.toHaveBeenCalled();

    // Mismatched gameId with bare facilitator: prefix
    inputEl.value = `facilitator:g2:${validHex}`;
    await window.facilitator.applyFacilitatorE2eeKey();
    expect(setKeySpy).not.toHaveBeenCalled();

    // Matching gameId with bare facilitator: prefix
    inputEl.value = `facilitator:g1:${validHex}`;
    await window.facilitator.applyFacilitatorE2eeKey();
    expect(setKeySpy).toHaveBeenCalledWith("g1", validHex);
    expect(toastSpy).toHaveBeenCalled();
  });

  it("handles 304 Not Modified, 404/401/500 fetch errors, dirty master state, and local state merging", async () => {
    window.facilitator.setCurrentGameId("g_fetch_err");
    window.facilitator.setCurrentData({
      game_id: "g_fetch_err",
      allow_server_sync: false,
      buckets: [],
      deck_cards: [],
      player_progress: [],
      master_state: { handled: { "1": true }, notes: {} }
    });
    localStorage.setItem("cutover_fac_local_state_g_fetch_err", JSON.stringify({
      handled: { "2": true },
      notes: { "2": [{ id: "ln1", text: "Local note" }] },
      custom_cards: [{ id: 999, title: "Custom" }],
      facilitator_name: "Lead Facilitator"
    }));

    const toastSpy = vi.spyOn(window.utils, "showToast");
    const origFetch = globalThis.fetch;

    // 200 OK with ETag + dirty state + local state merge
    vi.spyOn(window.facilitator, "isMasterStateDirty").mockReturnValue(true);
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: (k) => (k === "ETag" ? '"etag-1"' : null) },
      json: async () => ({
        game_id: "g_fetch_err",
        allow_server_sync: false,
        buckets: [],
        deck_cards: [],
        player_progress: [],
        master_state: { handled: {}, notes: {} },
        timer_state: { running: false, remaining_sec: 120 }
      })
    });
    const okRes = await window.facilitator.fetchFacilitatorData("tok_1", false);
    expect(okRes).toBe(true);
    expect(window.facilitator.getData().master_state.handled["1"]).toBe(true);
    expect(window.facilitator.getData().master_state.handled["2"]).toBe(true);
    expect(window.facilitator.getData().master_state.facilitator_name).toBe("Lead Facilitator");

    // 304 Not Modified on silent poll
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 304 });
    expect(await window.facilitator.fetchFacilitatorData("tok_1", true)).toBe(true);

    // 404 stops polling and shows toast when not silent
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error_code: "GAME_NOT_FOUND" })
    });
    expect(await window.facilitator.fetchFacilitatorData("tok_1", false)).toBe(false);
    expect(toastSpy).toHaveBeenCalled();

    // 401 opens unlock modal when not silent
    document.body.innerHTML += `<div id="unlock-modal-overlay" style="display:none"><input id="unlock-game-id" /><input id="unlock-password" /></div>`;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401 });
    expect(await window.facilitator.fetchFacilitatorData("tok_1", false)).toBe(false);
    expect(document.getElementById("unlock-modal-overlay").style.display).toBe("flex");

    // 500 with json() throwing falls back to generic toast
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => { throw new Error("bad json"); }
    });
    expect(await window.facilitator.fetchFacilitatorData("tok_1", false)).toBe(false);

    // Corrupt local state is ignored safely
    localStorage.setItem("cutover_fac_local_state_g_fetch_err", "{corrupt");
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ game_id: "g_fetch_err", buckets: [], deck_cards: [], player_progress: [], master_state: {} })
    });
    expect(await window.facilitator.fetchFacilitatorData("tok_1", true)).toBe(true);

    globalThis.fetch = origFetch;
    window.facilitator.stopFacilitatorPolling();
    toastSpy.mockRestore();
  });

  it("opens unlock modal with and without gameId and focuses appropriate input", () => {
    document.body.innerHTML = `
      <div id="unlock-modal-overlay" class="dialog-overlay is-hidden">
        <input id="unlock-game-id-hidden" />
        <div id="unlock-game-id-group"><input id="unlock-game-id-input" /></div>
        <input id="unlock-password-input" value="old" />
      </div>
    `;
    window.facilitator.setCurrentGameId("");
    sessionStorage.removeItem("last_active_facilitator_game_id");
    window.facilitator.openUnlockModal("");
    expect(document.activeElement).toBe(document.getElementById("unlock-game-id-input"));

    window.facilitator.openUnlockModal("g_unlock_focus");
    expect(document.getElementById("unlock-game-id-hidden").value).toBe("g_unlock_focus");
    expect(document.getElementById("unlock-password-input").value).toBe("");
    expect(document.activeElement).toBe(document.getElementById("unlock-password-input"));
  });

  it("handles unlock validation errors, 429 rate limiting, network failures, and E2EE decrypt failures", async () => {
    document.body.innerHTML = `
      <div id="unlock-modal-overlay" class="modal-overlay">
        <input id="unlock-game-id-input" value="" />
        <input id="unlock-password-input" value="" />
      </div>
    `;
    const origFetch = globalThis.fetch;

    window.facilitatorAuth.openUnlockModal("");
    await window.facilitatorAuth.submitUnlockGame();

    document.getElementById("unlock-game-id-input").value = "g_429";
    await window.facilitatorAuth.submitUnlockGame();

    document.getElementById("unlock-password-input").value = "Secret123!";
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 429,
      json: async () => ({ error_code: "rate_limited" })
    });
    await window.facilitatorAuth.submitUnlockGame();
    expect(document.getElementById("unlock-password-input").value).toBe("");

    // Network failure on unlock
    document.getElementById("unlock-password-input").value = "Secret123!";
    window.facilitatorAuth.openUnlockModal("g_ul");
    globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error("net fail"));
    await window.facilitatorAuth.submitUnlockGame({ preventDefault: vi.fn() });

    // E2EE decrypt failure during facilitator view load
    window.utils.storage.setSession("master_token_g_dec_fail", "mt_1");
    window.cutoverCrypto.setKey("g_dec_fail", "11".repeat(32));
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        game_id: "g_dec_fail",
        game_name: "Workshop",
        allow_server_sync: true,
        deck_cards: [],
        buckets: [],
        groups: [{
          name: "T1",
          players: [{ player_id: "p1", player_name: "Alice", triage_state: { e2ee: true, iv: "bad", ct: "bad" } }]
        }]
      })
    });
    await window.facilitator.loadFacilitatorView("g_dec_fail");
    expect(window.facilitator.getData().game_id).toBe("g_dec_fail");
    window.facilitator.stopFacilitatorPolling();

    // Fails closed if encrypted triage_state lacks player_id, and clears server-injected state in Zero-Knowledge mode
    const zkData = {
      game_id: "g_zk_clean",
      allow_server_sync: false,
      deck_cards: [],
      player_links: [{ player_id: "p1", player_name: "Alice" }],
      player_progress: [{ player_id: "p1", player_name: "Alice", triage_state: { placements: { 1: "now" } } }]
    };
    expect(await window.facilitator.decryptPlayerProgress(zkData, "g_zk_clean")).toBe(true);
    expect(zkData.player_progress[0].triage_state).toEqual({});

    const missingPidEncData = {
      game_id: "g_missing_pid",
      allow_server_sync: true,
      deck_cards: [],
      player_links: [],
      player_progress: [{ player_name: "Alice", triage_state: { e2ee: true, iv: "iv", ciphertext: "ct" } }]
    };
    expect(await window.facilitator.decryptPlayerProgress(missingPidEncData, "g_missing_pid")).toBe(false);
    expect(missingPidEncData._hasUndecryptedE2ee).toBe(true);

    globalThis.fetch = origFetch;
  });
});
