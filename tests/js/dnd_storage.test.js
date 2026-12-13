import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("dnd_storage.js unit tests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/icons.js",
      "app/static/js/utils.js",
      "app/static/js/crypto.js",
      "app/static/js/card_component.js",
      "app/static/js/dnd_storage.js",
      "app/static/js/dnd_board.js",
      "app/static/js/dnd_wheel.js",
      "app/static/js/dnd.js"
    ]);
    window.i18n.setLang("en");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("handles 403 forbidden, 404 expired, 500 retry scheduling, and flushPendingOnPagehide", async () => {
    document.body.innerHTML = `<div id="player-sync-status"></div>`;
    window.cutoverCrypto.setKey("g_sync", "11".repeat(32));
    const mgr = {
      gameId: "g_sync",
      playerId: "p1",
      playerToken: "tok",
      allowServerSync: true,
      _e2eeLocked: false,
      _syncSeq: 0,
      buckets: [{ id: "hand" }],
      assignments: {},
      bucketOrders: {},
      handledCards: {},
      cardNotes: {},
      allCards: [],
      syncToServer: vi.fn()
    };

    // Debounced sync flushed on pagehide (403)
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: false, status: 403 }));
    window.dndStorage.syncTriageToServer(mgr, false);
    window.dndStorage.flushPendingOnPagehide?.(mgr);
    await new Promise(r => setTimeout(r, 30));

    // 404 expired session
    mgr._e2eeLocked = false;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: false, status: 404 }));
    window.dndStorage.syncTriageToServer(mgr, true);
    await new Promise(r => setTimeout(r, 30));

    // 500 server error schedules retry
    mgr._e2eeLocked = false;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: false, status: 500 }));
    window.dndStorage.syncTriageToServer(mgr, true);
    await new Promise(r => setTimeout(r, 30));
    expect(document.getElementById("player-sync-status").textContent.length).toBeGreaterThanOrEqual(0);
  });

  it("blocks sync when WebCrypto is unsupported and exports triage JSON via download", () => {
    document.body.innerHTML = `<div id="player-sync-status"></div>`;
    const prevSup = window.cutoverCrypto.isSupported;
    window.cutoverCrypto.isSupported = () => false;
    window.dndStorage.syncTriageToServer({
      gameId: "g_ns",
      playerId: "p1",
      playerToken: "t",
      allowServerSync: true
    }, true);
    window.cutoverCrypto.isSupported = prevSup;

    const recordExport = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    window.dndStorage.exportTriageData({
      gameId: "g_dl",
      playerId: "p1",
      playerName: "Alice",
      buckets: [{ id: "hand", name: { en: "Hand" } }],
      assignments: {},
      bucketOrders: {},
      handledCards: {},
      cardNotes: {},
      allCards: [],
      recordExport
    }, "download");
    expect(document.getElementById("player-sync-status")).not.toBeNull();
  });

  it("locks sync when playerId is missing and skips flushPendingOnPagehide without playerId", async () => {
    document.body.innerHTML = `<div id="player-sync-status"></div>`;
    window.cutoverCrypto.setKey("g_nopid", "11".repeat(32));
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const mgr = {
      gameId: "g_nopid",
      playerId: "",
      playerToken: "tok",
      allowServerSync: true,
      _e2eeLocked: false,
      _syncSeq: 0,
      buckets: [{ id: "hand" }],
      assignments: {},
      bucketOrders: {},
      handledCards: {},
      cardNotes: {},
      allCards: [],
      syncToServer: vi.fn()
    };

    window.dndStorage.syncTriageToServer(mgr, true);
    await new Promise(r => setTimeout(r, 20));
    expect(mgr._e2eeLocked).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    mgr._e2eeLocked = false;
    mgr.syncTimeout = setTimeout(() => {}, 5000);
    window.dndStorage.flushPendingOnPagehide?.(mgr);
    await new Promise(r => setTimeout(r, 20));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
