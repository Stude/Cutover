import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("app_player.js unit tests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/icons.js",
      "app/static/js/utils.js",
      "app/static/js/crypto.js",
      "app/static/js/avatars.js",
      "app/static/js/card_component.js",
      "app/static/js/dnd_storage.js",
      "app/static/js/dnd_board.js",
      "app/static/js/dnd_wheel.js",
      "app/static/js/dnd.js",
      "app/static/js/app_player.js"
    ]);
    window.i18n.setLang("en");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("handles player view errors, E2EE plaintext rejection, sandbox demo, and avatar updates", async () => {
    document.body.innerHTML = `
      <div id="view-player" style="display: none"><div class="player-workspace"></div></div>
      <div id="player-game-name"></div>
      <div id="player-group-name"></div>
      <div id="player-name-badge"></div>
      <div id="player-avatar-badge"></div>
      <div id="player-category-filters"></div>
      <div id="triage-board"></div>
      <div id="triage-wheel-panel"></div>
      <div id="player-progress-bar"></div>
      <div id="player-progress-text"></div>
    `;

    // Non-ok response and network failure
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({ error: "nope" }) }));
    await window.appPlayer.loadPlayerView("g404", "tok");

    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("net")));
    await window.appPlayer.loadPlayerView("gnet", "tok");

    // E2EE locked (plaintext rejected in allow_server_sync mode)
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        game_id: "g_e2ee",
        player_id: "p1",
        game_name: "Workshop",
        player_name: "Alice",
        group_name: "Grp",
        allow_server_sync: true,
        triage_state: { buckets: {} },
        cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
        buckets: [{ id: "unassigned", name: { en: "Unassigned" } }]
      })
    }));
    await window.appPlayer.loadPlayerView("g_e2ee", "tok", "00".repeat(32));

    // Sandbox demo and avatar update
    window.appPlayer.setSandboxDemoConfig({
      fallback_cards: [{ id: 1, category: "Access", title: { en: "F1" }, description: { en: "FD1" } }],
      buckets: [{ id: "unassigned", name: { en: "Unassigned" } }]
    });
    await window.appPlayer.startSandboxDemo();
    window.appPlayer.updateActivePlayerAvatarUI("anubis");
    expect(document.getElementById("player-avatar-badge").innerHTML).toContain("anubis");
  });

  it("opens the player avatar modal and persists selected avatar", async () => {
    document.body.innerHTML = `<div id="player-avatar-badge"></div>`;
    window.avatars.setAvatars([
      { id: "anubis", name: { en: "Anubis" }, title: { en: "T" }, mythology: { en: "M" }, symbol: "A" }
    ]);
    const prevOpenPicker = window.avatars.openPicker;
    let pickerPromise;
    window.avatars.openPicker = vi.fn((_cur, cb) => {
      pickerPromise = cb("anubis");
      return pickerPromise;
    });
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        game_id: "g_av",
        player_id: "p1",
        game_name: "Workshop",
        player_name: "Alice",
        group_name: "Grp",
        allow_server_sync: true,
        cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
        buckets: [{ id: "hand", name: { en: "Hand" } }]
      })
    });
    vi.stubGlobal("fetch", fetchSpy);

    await window.appPlayer.loadPlayerView("g_av", "tok", "11".repeat(32));
    window.appPlayer.openAvatarModal();
    await pickerPromise;
    expect(window.avatars.openPicker).toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledWith("/api/games/g_av/player/avatar", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Player-Token": "tok"
      },
      body: JSON.stringify({ avatar: "anubis" })
    });
    window.avatars.openPicker = prevOpenPicker;
  });

  it("locks E2EE state when WebCrypto is unsupported or key is missing", async () => {
    document.body.innerHTML = `
      <div id="view-player" style="display: block"></div>
      <div id="triage-board"></div>
      <div id="triage-wheel-panel"></div>
    `;
    const prevSup = window.cutoverCrypto.isSupported;
    window.cutoverCrypto.isSupported = () => false;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        game_id: "g_nocrypto",
        player_id: "p1",
        game_name: "Workshop",
        player_name: "Alice",
        group_name: "T1",
        allow_server_sync: true,
        triage_state: { e2ee: true },
        cards: [],
        buckets: []
      })
    }));
    const showViewSpy = vi.fn();
    window.app = { showView: showViewSpy };
    const toastSpy = vi.spyOn(window.utils, "showToast");
    await window.appPlayer.loadPlayerView("g_nocrypto", "tok");
    expect(showViewSpy).toHaveBeenCalledWith("home");
    expect(toastSpy).toHaveBeenCalledWith(window.i18n.t("e2ee_https_required_player"), "error");
    window.cutoverCrypto.isSupported = prevSup;

    // Supported WebCrypto but no key with encrypted server state -> blocks workspace and routes home
    toastSpy.mockClear();
    showViewSpy.mockClear();
    await window.appPlayer.loadPlayerView("g_nocrypto", "tok");
    expect(showViewSpy).toHaveBeenCalledWith("home");
    expect(toastSpy).toHaveBeenCalledWith(window.i18n.t("e2ee_key_missing_or_invalid"), "error");
    toastSpy.mockRestore();
  });

  it("clears server triage_state in Zero-Knowledge mode and fails closed on missing player_id or auth-tag error", async () => {
    document.body.innerHTML = `
      <div id="view-player" style="display: block"></div>
      <div id="triage-board"></div>
      <div id="triage-wheel-panel"></div>
      <span id="player-sync-status"></span>
    `;
    const showViewSpy = vi.fn();
    window.app = { showView: showViewSpy };
    const toastSpy = vi.spyOn(window.utils, "showToast");
    const dndInitSpy = vi.spyOn(window.dnd, "init");

    const subkey = await window.cutoverCrypto.generateKey();
    const wrongKey = await window.cutoverCrypto.generateKey();
    const encrypted = await window.cutoverCrypto.encrypt(
      { placements: { 1: "now" }, notes: {} },
      subkey,
      "g_tag_fail:p1"
    );

    // 1. Zero-Knowledge mode must discard any server-injected triage_state
    let capturedData = null;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => {
        capturedData = {
          game_id: "g_zk_player",
          player_id: "p1",
          game_name: "ZK",
          player_name: "Alice",
          group_name: "G1",
          allow_server_sync: false,
          triage_state: { placements: { 1: "hacked" } },
          cards: [{ id: 1, category: "Sec", title: { en: "C1" }, description: { en: "D1" } }],
          buckets: [{ id: "now", name: { en: "Now" } }]
        };
        return capturedData;
      }
    }));
    await window.appPlayer.loadPlayerView("g_zk_player", "tok");
    expect(capturedData.triage_state).toBeNull();
    expect(window.dnd.allowServerSync).toBe(false);
    expect(showViewSpy).toHaveBeenCalledWith("player");

    // 2. Missing player_id in cloud sync mode fails closed (blocks player view, shows error toast on home)
    dndInitSpy.mockClear();
    showViewSpy.mockClear();
    toastSpy.mockClear();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        game_id: "g_no_pid",
        game_name: "Sync",
        player_name: "Alice",
        group_name: "G1",
        allow_server_sync: true,
        triage_state: null,
        cards: [{ id: 1, category: "Sec", title: { en: "C1" }, description: { en: "D1" } }],
        buckets: [{ id: "now", name: { en: "Now" } }]
      })
    }));
    await window.appPlayer.loadPlayerView("g_no_pid", "tok", subkey);
    expect(dndInitSpy).not.toHaveBeenCalled();
    expect(showViewSpy).toHaveBeenCalledWith("home");
    expect(toastSpy).toHaveBeenCalledWith(window.i18n.t("e2ee_key_missing_or_invalid"), "error");

    // 3. AES-GCM auth tag failure discards ciphertext, blocks player view, and clears invalid session key
    dndInitSpy.mockClear();
    showViewSpy.mockClear();
    toastSpy.mockClear();
    let failedTagData = null;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => {
        failedTagData = {
          game_id: "g_tag_fail",
          player_id: "p1",
          game_name: "Sync",
          player_name: "Alice",
          group_name: "G1",
          allow_server_sync: true,
          triage_state: encrypted,
          cards: [{ id: 1, category: "Sec", title: { en: "C1" }, description: { en: "D1" } }],
          buckets: [{ id: "now", name: { en: "Now" } }]
        };
        return failedTagData;
      }
    }));
    await window.appPlayer.loadPlayerView("g_tag_fail", "tok", wrongKey);
    expect(failedTagData.triage_state).toBeNull();
    expect(dndInitSpy).not.toHaveBeenCalled();
    expect(showViewSpy).toHaveBeenCalledWith("home");
    expect(toastSpy).toHaveBeenCalledWith(window.i18n.t("e2ee_key_missing_or_invalid"), "error");
    expect(window.cutoverCrypto.getKey("g_tag_fail")).toBeNull();
    toastSpy.mockRestore();
  });

  it("resolves sandbox demo cards from lookup cache and falls back on incompatible deck languages", async () => {
    document.body.innerHTML = `
      <div id="view-player"></div>
      <div id="player-hand-grid"></div>
      <div id="player-buckets-board"></div>
      <div id="player-name-display"></div>
      <div id="player-group-display"></div>
      <div id="player-game-name"></div>
    `;
    window.appPlayer.setSandboxDemoConfig({
      fallback_cards: [{ id: 99, category: "Access", title: { en: "Fallback Card" }, description: { en: "Fallback" } }],
      buckets: [{ id: "now", name: { en: "Now" }, color: "#0072B2" }]
    });

    const prevAppModals = window.appModals;
    try {
      // Compatible lookup deck slices up to 8 cards
      window.appModals = {
        populateLookupCache: vi.fn().mockResolvedValue(
          Array.from({ length: 10 }, (_, idx) => ({
            id: idx + 1,
            category: "Access",
            title: { en: `Card ${idx + 1}`, la: `Charta ${idx + 1}` },
            description: { en: "Desc", la: "Descriptio" }
          }))
        )
      };
      await window.appPlayer.startSandboxDemo();
      expect(window.dnd.allCards.length).toBe(8);

      // Incompatible lookup deck falls back to configured fallback cards
      window.i18n.configureLanguages(["en", "la"], "en");
      window.appModals = {
        populateLookupCache: vi.fn().mockResolvedValue([
          { id: 1, category: "Access", title: { de: "Nur Deutsch" }, description: { de: "Beschreibung" } }
        ])
      };
      await window.appPlayer.startSandboxDemo();
      expect(window.dnd.allCards.map(c => c.id)).toEqual([99]);
    } finally {
      window.appModals = prevAppModals;
    }
  });

  it("clears session credentials on 404 player load error and preserves them on 503", async () => {
    const gameId = "g_err_creds";
    const validKey = "ab".repeat(32);

    // 503 transient error preserves all session credentials
    window.utils.storage.setSession(`player_token_${gameId}`, "tok-503");
    window.cutoverCrypto.setKey(gameId, validKey);
    window.utils.storage.setSession("last_active_game_id", gameId);
    window.utils.storage.setSession("last_active_player_hash", "#hash-503");

    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 503,
      json: async () => ({ error: "service unavailable" })
    }));
    await window.appPlayer.loadPlayerView(gameId, "tok-503");

    expect(window.utils.storage.getSession(`player_token_${gameId}`)).toBe("tok-503");
    expect(window.utils.storage.getSession(`cutover_e2ee_key_${gameId}`)).toBe(validKey);
    expect(window.cutoverCrypto.getKey(gameId)).toBe(validKey);
    expect(window.utils.storage.getSession("last_active_game_id")).toBe(gameId);
    expect(window.utils.storage.getSession("last_active_player_hash")).toBe("#hash-503");

    // 404 permanent error clears all session credentials
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({ error: "not found" })
    }));
    await window.appPlayer.loadPlayerView(gameId, "tok-503");

    expect(window.utils.storage.getSession(`player_token_${gameId}`)).toBeNull();
    expect(window.utils.storage.getSession(`cutover_e2ee_key_${gameId}`)).toBeNull();
    expect(window.cutoverCrypto.getKey(gameId)).toBeNull();
    expect(window.utils.storage.getSession("last_active_game_id")).toBeNull();
    expect(window.utils.storage.getSession("last_active_player_hash")).toBeNull();
  });
});
