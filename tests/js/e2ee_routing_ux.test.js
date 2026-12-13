import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("E2EE Hardening, URL Fragment Scrubbing & Second-Device Recovery UX", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.scrollTo = () => {};
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/icons.js",
      "app/static/js/utils.js",
      "app/static/js/workshop_summary.js",
      "app/static/js/crypto.js",
      "app/static/js/avatars.js",
      "app/static/js/exporters.js",
      "app/static/js/timer.js",
      "app/static/js/card_component.js",
      "app/static/js/dnd_wheel.js",
      "app/static/js/dnd_storage.js",
      "app/static/js/dnd_board.js",
      "app/static/js/dnd.js",
      "app/static/js/facilitator_risk.js",
      "app/static/js/facilitator_auth.js",
      "app/static/js/facilitator_links.js",
      "app/static/js/facilitator_notes.js",
      "app/static/js/facilitator_showcase.js",
      "app/static/js/facilitator_register.js",
      "app/static/js/facilitator.js",
      "app/static/js/app_modals.js",
      "app/static/js/app_player.js",
      "app/static/js/app.js"
    ]);
    document.body.innerHTML = `
      <div id="toast-container"></div>
      <section id="view-home" class="view-section"></section>
      <section id="view-player" class="view-section">
        <span id="player-name-display"></span>
        <span id="player-group-display"></span>
        <span id="player-sync-status"></span>
        <select id="category-filter-select"></select>
        <div id="player-buckets-board"></div>
        <div id="unassigned-cards"></div>
      </section>
      <section id="view-facilitator" class="view-section">
        <h1 id="fac-game-name"></h1>
        <span id="fac-game-id-text"></span>
        <div id="fac-welcome-instruction"></div>
        <div id="fac-e2ee-recovery-banner" style="display: none;"></div>
        <div id="fac-summary-kpis"></div>
        <div id="fac-risk-summary-container"></div>
        <div id="fac-player-links-list"></div>
        <div id="fac-master-threats-container"></div>
      </section>
      <div id="unlock-modal-overlay" style="display: none;">
        <input id="unlock-game-id-hidden" />
        <div id="unlock-game-id-group"><input id="unlock-game-id-input" /></div>
        <input id="unlock-password-input" />
      </div>
    `;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
  });

  it("dnd.js: aborts server sync and does not send plaintext when E2EE encryption fails", async () => {
    const fetchSpy = vi.fn(() => Promise.resolve({ ok: true, status: 200, json: async () => ({ status: "saved" }) }));
    globalThis.fetch = fetchSpy;

    const mgr = window.dnd;
    const key = await window.cutoverCrypto.generateKey();
    window.cutoverCrypto.setKey("game_e2ee_abort", key);
    mgr.playerId = "p_alice";
    mgr.init(
      "game_e2ee_abort",
      "tok_alice",
      [{ id: 1, title: "Threat 1", category: "Sec" }],
      [{ id: "testing", name: "Testing" }],
      "Alice",
      "Team A",
      { allowServerSync: true }
    );

    // Wait for initial sync fetch with valid E2EE + AAD
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const firstBody = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(firstBody.e2ee).toBe(true);
    expect(firstBody.aad_bound).toBe(true);
    expect(firstBody.placements).toBeUndefined();

    // Now break encryption (e.g. invalid short key) and verify NO plaintext fetch occurs
    fetchSpy.mockClear();
    mgr.e2eeKey = "deadbeef";
    mgr.syncToServer(true);
    await new Promise(r => setTimeout(r, 30));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("app.js: scrubs player token & E2EE key from URL hash and restores cleanly on F5 reload", async () => {
    const e2eeKey = await window.cutoverCrypto.generateKey();
    const encryptedState = await window.cutoverCrypto.encrypt(
      {
        placements: { 1: "testing" },
        orders: { testing: [1] },
        handled: { 1: true },
        notes: {},
        custom_cards: []
      },
      e2eeKey,
      "game_e2ee_scrub:p_1"
    );

    const fetchSpy = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({
          game_id: "game_e2ee_scrub",
          player_id: "p_1",
          player_name: "Alice",
          group_name: "Blue Team",
          allow_server_sync: true,
          cards: [{ id: 1, title: "T1", category: "Sec" }],
          buckets: [{ id: "testing", name: "Testing" }],
          triage_state: encryptedState
        })
      })
    );
    globalThis.fetch = fetchSpy;

    // 1. Initial load with full fragment containing token and E2EE key
    window.location.hash = `#player:game_e2ee_scrub:tok_secret_99:${e2eeKey}`;
    await window.app.handleRoute();

    // Address bar must be scrubbed to #player:game_e2ee_scrub (no token, no key)
    expect(window.location.hash).toBe("#player:game_e2ee_scrub");
    expect(sessionStorage.getItem("player_token_game_e2ee_scrub")).toBe("tok_secret_99");
    expect(sessionStorage.getItem("last_active_player_hash")).toBe("#player:game_e2ee_scrub");
    expect(window.cutoverCrypto.getKey("game_e2ee_scrub")).toBe(e2eeKey);
    expect(window.dnd.cardPlacements[1]).toBe("testing");

    // 2. Simulate F5 reload on scrubbed URL (#player:game_e2ee_scrub)
    fetchSpy.mockClear();
    await window.app.handleRoute();
    const playerGetCalls = fetchSpy.mock.calls.filter(c => String(c[0]).endsWith("/api/games/game_e2ee_scrub/player"));
    expect(playerGetCalls).toHaveLength(1);
    expect(playerGetCalls[0][1].headers["X-Player-Token"]).toBe("tok_secret_99");
    expect(window.dnd.cardPlacements[1]).toBe("testing");
  });

  it("app.js: scrubs facilitator E2EE key from URL hash while preserving key in sessionStorage", async () => {
    const e2eeKey = await window.cutoverCrypto.generateKey();
    sessionStorage.setItem("master_token_game_fac02", "mt_123");
    globalThis.fetch = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => '"etag1"' },
        json: async () => ({
          game_id: "game_fac02",
          game_name: "Test Fac",
          allow_server_sync: true,
          deck_cards: [{ id: 1, title: "T1", category: "Sec" }],
          buckets: [{ id: "testing", name: "Testing" }],
          player_links: [],
          player_progress: [],
          master_state: {}
        })
      })
    );

    window.location.hash = `#facilitator:game_fac02:${e2eeKey}`;
    await window.app.handleRoute();

    expect(window.location.hash).toBe("#facilitator:game_fac02");
    expect(window.cutoverCrypto.getKey("game_fac02")).toBe(e2eeKey);
    window.facilitator.stopFacilitatorPolling();
  });

  it("displays E2EE recovery banner on second device and decrypts HKDF subkey responses when root recovery link is pasted", async () => {
    const realKey = await window.cutoverCrypto.generateKey();
    const wrongKey = await window.cutoverCrypto.generateKey();
    const aliceSubkey = await window.cutoverCrypto.derivePlayerKey(realKey, "game_e2ee_recovery", "p_alice");
    const encTriage = await window.cutoverCrypto.encrypt(
      {
        placements: { 1: "testing" },
        orders: { testing: [1] },
        handled: {},
        notes: { 1: [{ id: "n1", text: "Secret mitigation note", author: "Alice" }] },
        custom_cards: []
      },
      aliceSubkey,
      "game_e2ee_recovery:p_alice"
    );

    sessionStorage.setItem("master_token_game_e2ee_recovery", "mt_recovery");
    globalThis.fetch = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => '"etag_recovery"' },
        json: async () => ({
          game_id: "game_e2ee_recovery",
          game_name: "Second Device Workshop",
          allow_server_sync: true,
          deck_cards: [{ id: 1, title: "Prompt Injection", category: "Deep AI" }],
          buckets: [{ id: "testing", name: "Testing" }],
          player_links: [{ player_id: "p_alice", player_name: "Alice", group_name: "Team A", url: "/#player:game_e2ee_recovery:tok_a" }],
          player_progress: [
            {
              player_id: "p_alice",
              player_name: "Alice",
              triaged_count: 1,
              total_cards: 1,
              triage_state: encTriage
            }
          ],
          master_state: {}
        })
      })
    );

    // Load facilitator view WITHOUT E2EE key in sessionStorage (second device scenario)
    await window.facilitator.loadFacilitatorView("game_e2ee_recovery");
    window.facilitator.stopFacilitatorPolling();

    const banner = document.getElementById("fac-e2ee-recovery-banner");
    expect(banner.style.display).toBe("block");
    const keyInput = document.getElementById("fac-e2ee-key-input");
    expect(keyInput).toBeTruthy();

    // 1. Entering wrong key must NOT store key and must keep banner open
    keyInput.value = wrongKey;
    await window.facilitator.applyFacilitatorE2eeKey();
    expect(window.cutoverCrypto.getKey("game_e2ee_recovery")).toBe(null);
    expect(banner.style.display).toBe("block");

    // 2. Entering full facilitator recovery link restores key, derives player subkey, decrypts triage, and hides banner
    keyInput.value = `https://cutover.example.com/#facilitator:game_e2ee_recovery:${realKey}`;
    await window.facilitator.applyFacilitatorE2eeKey();

    expect(window.cutoverCrypto.getKey("game_e2ee_recovery")).toBe(realKey);
    expect(banner.style.display).toBe("none");
    const decryptedData = window.facilitator.getData();
    expect(decryptedData.player_progress[0].triage_state.placements[1]).toBe("testing");
    expect(document.getElementById("fac-master-threats-container").innerHTML).toContain("Secret mitigation note");

    // Player link uses per-player HKDF subkey without exposing rootKey or subkey in DOM attributes
    const linksHtml = document.getElementById("fac-player-links-list").innerHTML;
    expect(linksHtml).not.toContain(aliceSubkey);
    expect(linksHtml).not.toContain(realKey);
    expect(window.facilitator.getResolvedPlayerLinkUrl(0)).toContain(aliceSubkey);
    expect(window.facilitator.getResolvedPlayerLinkUrl(0)).not.toContain(realKey);

    // 3. copyFacilitatorRecoveryLink copies URL containing root E2EE key
    const copySpy = vi.spyOn(window.utils, "copyToClipboard").mockImplementation(() => {});
    window.facilitator.copyFacilitatorRecoveryLink();
    expect(copySpy).toHaveBeenCalledTimes(1);
    expect(copySpy.mock.calls[0][0]).toContain(`/#facilitator:game_e2ee_recovery:${realKey}`);
  });

  it("rejects unencrypted server triage_state on facilitator read path when allow_server_sync is true", async () => {
    const rootKey = await window.cutoverCrypto.generateKey();
    window.cutoverCrypto.setKey("game_plain_reject", rootKey);
    sessionStorage.setItem("master_token_game_plain_reject", "mt_pr");
    const toastSpy = vi.spyOn(window.utils, "showToast");

    globalThis.fetch = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => '"etag_pr"' },
        json: async () => ({
          game_id: "game_plain_reject",
          game_name: "Tampered Sync Game",
          allow_server_sync: true,
          deck_cards: [{ id: 1, title: "Threat 1", category: "Sec" }],
          buckets: [{ id: "testing", name: "Testing" }],
          player_links: [{ player_id: "p_mallory", player_name: "Mallory", group_name: "Red", url: "/#player:game_plain_reject:tok_m" }],
          player_progress: [
            {
              player_id: "p_mallory",
              player_name: "Mallory",
              triaged_count: 1,
              total_cards: 1,
              triage_state: { placements: { 1: "testing" }, notes: { 1: [{ text: "Injected plaintext" }] } }
            }
          ],
          master_state: {}
        })
      })
    );

    await window.facilitator.loadFacilitatorView("game_plain_reject");
    window.facilitator.stopFacilitatorPolling();

    const data = window.facilitator.getData();
    expect(data._hasRejectedPlaintext).toBe(true);
    expect(data.player_progress[0].triage_state._plaintextRejected).toBe(true);
    expect(data.player_progress[0].triage_state.placements).toBeUndefined();
    expect(toastSpy).toHaveBeenCalledWith(expect.stringMatching(/unencrypted/i), "error");
    const banner = document.getElementById("fac-e2ee-recovery-banner");
    expect(banner.style.display).toBe("block");
    expect(banner.innerHTML).toContain("e2ee-plaintext-warning");
  });

  it("purgeAllBrowserStorage stops timer sync and clears player/merge DOM fields", () => {
    const mergeInput = document.createElement("input");
    mergeInput.id = "merge-fac-name-input";
    mergeInput.value = "Facilitator Bob";
    document.body.appendChild(mergeInput);

    document.getElementById("player-name-display").textContent = "Alice";
    document.getElementById("player-group-display").textContent = "Blue";
    const stopSpy = vi.spyOn(window.timer, "stopGameTimerSync");

    window.appModals.purgeAllBrowserStorage();

    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(document.getElementById("player-name-display").textContent).toBe("");
    expect(document.getElementById("player-group-display").textContent).toBe("");
    expect(mergeInput.value).toBe("");
  });

  it("fails closed when player_id is missing during link resolution and clears password inputs on purge", async () => {
    const rootKey = await window.cutoverCrypto.generateKey();
    window.cutoverCrypto.setKey("game_no_pid", rootKey);
    window.facilitator.setCurrentGameId("game_no_pid");
    const noPidData = {
      game_id: "game_no_pid",
      game_name: "No PID",
      allow_server_sync: true,
      deck_cards: [],
      buckets: [],
      player_links: [{ player_name: "Mallory", url: "http://localhost/#player:game_no_pid:tok_m" }],
      player_progress: [],
      master_state: {}
    };
    window.facilitator.setCurrentData(noPidData);
    window.facilitator.renderPlayerLinksList(noPidData);
    expect(window.facilitator.getResolvedPlayerLinkUrl(0)).toBe("http://localhost/#player:game_no_pid:tok_m");
    expect(window.facilitator.getResolvedPlayerLinkUrl(0)).not.toContain(rootKey);

    document.body.innerHTML += `
      <input id="wizard-game-password" type="text" value="TempWizPw123!" />
      <button type="button" class="btn-toggle-password" data-target="wizard-game-password" aria-pressed="true"></button>
      <div id="password-strength-bar"></div>
      <span id="password-strength-label">Strong</span>
    `;
    const unlockPw = document.getElementById("unlock-password-input");
    unlockPw.type = "text";
    unlockPw.value = "TempUnlockPw123!";
    window.appModals.purgeAllBrowserStorage();
    expect(document.getElementById("wizard-game-password").value).toBe("");
    expect(document.getElementById("wizard-game-password").type).toBe("password");
    expect(document.getElementById("password-strength-label").textContent).toBe("");
    expect(unlockPw.value).toBe("");
    expect(unlockPw.type).toBe("password");
  });

  it("routes #merge on /game/<id> to view-merge and persists facilitator game ID", async () => {
    window.merge = { initMergeView: vi.fn() };
    window.history.replaceState(null, "", "/game/game_direct1");
    window.location.hash = "#merge";
    try {
      await window.app.handleRoute();
      expect(window.app.getActiveView()).toBe("merge");
      expect(window.merge.initMergeView).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem("last_active_facilitator_game_id")).toBe("game_direct1");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("routes #create on /game/<id> to view-create without forcing facilitator view", async () => {
    window.wizard = { initCreateWizard: vi.fn() };
    window.history.replaceState(null, "", "/game/game_direct1");
    window.location.hash = "#create";
    try {
      await window.app.handleRoute();
      expect(window.app.getActiveView()).toBe("create");
      expect(window.wizard.initCreateWizard).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("routes /game/<id> with empty hash to facilitator view normally", async () => {
    sessionStorage.setItem("master_token_game_direct1", "mt_direct1");
    globalThis.fetch = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => '"etag_d1"' },
        json: async () => ({
          game_id: "game_direct1",
          game_name: "Direct Fac",
          allow_server_sync: true,
          deck_cards: [{ id: 1, title: "T1", category: "Sec" }],
          buckets: [{ id: "testing", name: "Testing" }],
          player_links: [],
          player_progress: [],
          master_state: {}
        })
      })
    );
    window.history.replaceState(null, "", "/game/game_direct1");
    window.location.hash = "";
    try {
      await window.app.handleRoute();
      expect(window.app.getActiveView()).toBe("facilitator");
      window.facilitator.stopFacilitatorPolling();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});
