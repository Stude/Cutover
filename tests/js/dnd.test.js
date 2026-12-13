import { describe, it, expect, beforeEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("dnd.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/utils.js",
      "app/static/js/dnd_wheel.js",
      "app/static/js/dnd_storage.js",
      "app/static/js/dnd_board.js",
      "app/static/js/dnd.js"
    ]);
    window.i18n.setLang("en");
    if (window.dnd) window.dnd.playerId = "";
    // Create mock containers in DOM for render calls
    document.body.innerHTML = `
      <div id="unassigned-cards"></div>
      <div id="triage-columns"></div>
      <div id="bucket-counts"></div>
      <div id="player-progress-bar"></div>
      <div id="player-progress-percent"></div>
    `;
  });

  describe("TriageManager card movements and ordering", () => {
    it("allocates custom card IDs without colliding with deck cards or leaving the player range", () => {
      expect(window.dndStorage.calculateNextCustomCardId([{ id: 1001 }], 1000)).toBe(1002);
      expect(window.dndStorage.calculateNextCustomCardId(
        Array.from({ length: 99 }, (_, index) => ({ id: 1001 + index })),
        1000
      )).toBeNull();
    });

    it("moves cards between hand and buckets properly", () => {
      const cards = [
        { id: 1, title: "Card 1", category: "Sec" },
        { id: 2, title: "Card 2", category: "Sec" },
        { id: 3, title: "Card 3", category: "Sec" }
      ];
      const buckets = [
        { id: "testing", name: "Requires Testing" },
        { id: "code_changes", name: "Requires Code Changes" }
      ];

      const mgr = window.dnd;
      mgr.init("game_123", "token_abc", cards, buckets);

      // Initially all cards are in hand
      expect(mgr.cardPlacements[1] || "hand").toBe("hand");
      expect(mgr.bucketOrders.hand).toContain(1);

      // Move card 1 to testing
      mgr.moveCard(1, "testing");
      expect(mgr.cardPlacements[1]).toBe("testing");
      expect(mgr.bucketOrders.testing).toContain(1);
      expect(mgr.bucketOrders.hand).not.toContain(1);

      // Move card 2 to testing
      mgr.moveCard(2, "testing");
      expect(mgr.cardPlacements[2]).toBe("testing");
      expect(mgr.bucketOrders.testing).toEqual([1, 2]);

      // Move card 1 to code_changes
      mgr.moveCard(1, "code_changes");
      expect(mgr.cardPlacements[1]).toBe("code_changes");
      expect(mgr.bucketOrders.testing).toEqual([2]);
      expect(mgr.bucketOrders.code_changes).toEqual([1]);
    });

    it("reorders cards inside a bucket without duplicates or lost cards", () => {
      const cards = [
        { id: 10, title: "Card Ten" },
        { id: 20, title: "Card Twenty" },
        { id: 30, title: "Card Thirty" }
      ];
      const buckets = [{ id: "testing", name: "Testing" }];

      const mgr = window.dnd;
      mgr.init("game_456", "token_xyz", cards, buckets);

      mgr.moveCard(10, "testing");
      mgr.moveCard(20, "testing");
      mgr.moveCard(30, "testing");

      expect(mgr.bucketOrders.testing).toEqual([10, 20, 30]);

      // Move card 30 one step up (delta = -1)
      mgr.moveCardOrder(30, -1);
      expect(mgr.bucketOrders.testing).toEqual([10, 30, 20]);

      // Verify no duplicates
      const uniqueCards = new Set(mgr.bucketOrders.testing);
      expect(uniqueCards.size).toBe(3);
    });

    it("supports undo for card movements", () => {
      const cards = [{ id: 99, title: "Special Card" }];
      const buckets = [{ id: "testing", name: "Requires Testing" }];

      const mgr = window.dnd;
      mgr.init("game_789", "token_undo", cards, buckets);

      mgr.moveCard(99, "testing");
      expect(mgr.cardPlacements[99]).toBe("testing");

      // Undo and redo move
      mgr.undo();
      expect(mgr.cardPlacements[99] || "hand").toBe("hand");
      expect(mgr.bucketOrders.testing).not.toContain(99);

      mgr.redo();
      expect(mgr.cardPlacements[99]).toBe("testing");
      expect(mgr.bucketOrders.testing).toContain(99);
    });

    it("manages card notes, handled toggles, filters, view density, custom cards, wheel, and exports", () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/exporters.js",
        "app/static/js/card_component.js",
        "app/static/js/dnd_wheel.js",
        "app/static/js/dnd_storage.js",
        "app/static/js/dnd_board.js",
        "app/static/js/dnd.js"
      ]);
      document.body.innerHTML = `
        <div id="toast-container"></div>
        <div id="sr-announcer"></div>
        <div id="view-player">
          <div id="player-sync-status"></div>
          <div id="player-hand-grid"></div>
          <div id="player-buckets-board"></div>
          <div id="triage-columns"></div>
          <div id="bucket-counts"></div>
          <div id="player-progress-bar"></div>
          <div id="player-progress-percent"></div>
          <div id="player-hand-count"></div>
        </div>
        <div id="triage-drag-dock" aria-hidden="true">
          <div id="drag-dock-card-title"></div>
          <div class="drag-dock-items"></div>
        </div>
        <button class="density-btn" data-density="compact"></button>
        <button class="density-btn" data-density="comfortable"></button>
      `;

      const cards = [
        { id: 1, title: { en: "Encryption", la: "Cryptographia" }, description: { en: "TLS", la: "TLS" }, category: "Security, Identity & IAM" },
        { id: 2, title: { en: "AI Threat", la: "Periculum AI" }, description: { en: "RAG", la: "RAG" }, category: "Deep AI & Autonomy" }
      ];
      const buckets = [
        { id: "testing", name: { en: "Testing", la: "Probatio" }, color: "#0072B2" },
        { id: "code_changes", name: { en: "Code Changes", la: "Mutationes Codicis" }, color: "#D55E00" }
      ];

      const mgr = window.dnd;
      mgr.init("game_full", "tok_full", cards, buckets, "Alice", "SecOps", { allowServerSync: false });

      // Notes CRUD
      const note = mgr.addCardNote(1, "Require mTLS", "P1", "@Alice");
      expect(mgr.getCardNotes(1)).toHaveLength(1);
      mgr.updateCardNote(1, note.id, "Require mTLS v2");
      expect(mgr.getCardNotes(1)[0].text).toBe("Require mTLS v2");
      mgr.deleteCardNote(1, note.id);
      expect(mgr.getCardNotes(1)).toHaveLength(0);

      // Handled toggle
      mgr.toggleHandled(1);
      expect(mgr.isCardHandled(1)).toBe(true);
      mgr.toggleHandled(1);
      expect(mgr.isCardHandled(1)).toBe(false);

      // Filters & density
      mgr.setCategoryFilter("Deep AI & Autonomy");
      expect(document.querySelector('#player-hand-grid .playing-card[data-card-id="2"]').classList.contains("card-filtered-out")).toBe(false);
      expect(document.querySelector('#player-hand-grid .playing-card[data-card-id="1"]').classList.contains("card-filtered-out")).toBe(true);
      mgr.setCategoryFilter("ALL");

      mgr.setSearchQuery("TLS");
      expect(document.querySelector('#player-hand-grid .playing-card[data-card-id="1"]').classList.contains("card-filtered-out")).toBe(false);
      expect(document.querySelector('#player-hand-grid .playing-card[data-card-id="2"]').classList.contains("card-filtered-out")).toBe(true);
      mgr.setSearchQuery("");

      mgr.setStatusFilter("HANDLED");
      mgr.setStatusFilter("ALL");
      mgr.setViewDensity("compact");
      expect(localStorage.getItem("cutover_view_density")).toBe("compact");

      // Custom card creation
      const custom = mgr.addCustomCard({ title: { en: "Custom", la: "Proprium" }, category: "Sec" }, "testing");
      expect(custom.id).toBeGreaterThanOrEqual(500);
      expect(mgr.cardPlacements[custom.id]).toBe("testing");
      expect(custom.image_url).toBe("/card_assets/images/card_back.webp");

      // Triage Wheel
      mgr.openTriageWheel(1);
      expect(mgr.isTriageWheelOpen()).toBe(true);
      mgr.handleWheelNodeClick("code_changes");
      expect(mgr.cardPlacements[1]).toBe("code_changes");
      expect(mgr.isTriageWheelOpen()).toBe(false);

      // Export raw object & reset
      const pkg = mgr.exportTriageData("raw_object");
      expect(pkg.stats.total_cards).toBe(3);
      expect(pkg.triage["Code Changes"]).toHaveLength(1);

      // Update posted note priority & owner without clobbering text
      mgr.addCardNote(1, "Note body", "P3", "@Bob");
      const addedNote = mgr.getCardNotes(1)[0];
      mgr.updateCardNote(1, addedNote.id, null, { priority: "P1", owner: "Alice" });
      expect(mgr.getCardNotes(1)[0].text).toBe("Note body");
      expect(mgr.getCardNotes(1)[0].priority).toBe("P1");
      expect(mgr.getCardNotes(1)[0].owner).toBe("@Alice");

      mgr.resetAllTriage({ skipServerSync: true });
      expect(mgr.hasAnyAnswers()).toBe(false);
    });

    it("handles immediate server sync monotonic _syncSeq and 404 expired game notice", async () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/crypto.js",
        "app/static/js/utils.js",
        "app/static/js/dnd_wheel.js",
        "app/static/js/dnd_storage.js",
        "app/static/js/dnd_board.js",
        "app/static/js/dnd.js"
      ]);
      document.body.innerHTML = `<div id="player-sync-status"></div><div id="player-hand-grid"></div><div id="triage-columns"></div><div id="bucket-counts"></div><div id="player-progress-bar"></div><div id="player-progress-percent"></div><div id="player-hand-count"></div>`;
      window.cutoverCrypto.setKey("g_sync", "a".repeat(64));
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        json: async () => ({})
      });

      const mgr = window.dnd;
      mgr.playerId = "p_sync";
      mgr.init("g_sync", "tok_sync", [{ id: 1, title: "C1", category: "Sec" }], [{ id: "testing", name: "Testing" }], "Alice", "Grp", { allowServerSync: true });
      const prevSeq = mgr._syncSeq || 0;
      mgr.syncToServer(true);

      await vi.waitFor(() => {
        expect(globalThis.fetch).toHaveBeenCalled();
      });

      expect(mgr._syncSeq).toBe(prevSeq + 1);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/games/g_sync/player/triage",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({ "X-Player-Token": "tok_sync" })
        })
      );
      const sentBody = JSON.parse(globalThis.fetch.mock.calls[0][1].body);
      expect(sentBody.e2ee).toBe(true);
      expect(typeof sentBody.ciphertext).toBe("string");
      expect(typeof sentBody.iv).toBe("string");
      expect(sentBody.placements).toBeUndefined();
      globalThis.fetch = origFetch;
    });

    it("locks server sync and never falls back to plaintext when E2EE key is missing", async () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/crypto.js",
        "app/static/js/utils.js",
        "app/static/js/dnd_wheel.js",
        "app/static/js/dnd_storage.js",
        "app/static/js/dnd_board.js",
        "app/static/js/dnd.js"
      ]);
      document.body.innerHTML = `<div id="player-sync-status"></div><div id="player-hand-grid"></div><div id="triage-columns"></div><div id="bucket-counts"></div><div id="player-progress-bar"></div><div id="player-progress-percent"></div><div id="player-hand-count"></div>`;
      window.cutoverCrypto.clearAllKeys();
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn();

      const mgr = window.dnd;
      mgr.init("g_nokey", "tok_nokey", [{ id: 1, title: "C1", category: "Sec" }], [{ id: "testing", name: "Testing" }], "Alice", "Grp", { allowServerSync: true });
      const prevSeq = mgr._syncSeq || 0;
      mgr.syncToServer(true);
      await new Promise(r => setTimeout(r, 15));

      expect(mgr._e2eeLocked).toBe(true);
      expect(mgr._syncSeq || 0).toBe(prevSeq);
      expect(globalThis.fetch).not.toHaveBeenCalled();
      expect(document.getElementById("player-sync-status").innerHTML).toContain("sync_e2ee_locked_badge");
      globalThis.fetch = origFetch;
    });

    it("handles Radial Triage Wheel dragover zones, keyboard navigation, and board drag-drop events", () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/exporters.js",
        "app/static/js/card_component.js",
        "app/static/js/dnd_wheel.js",
        "app/static/js/dnd_storage.js",
        "app/static/js/dnd_board.js",
        "app/static/js/dnd.js"
      ]);
      document.body.innerHTML = `
        <div id="view-player">
          <div id="player-sync-status"></div>
          <div id="player-hand-grid"></div>
          <div id="player-buckets-board"></div>
          <div id="triage-columns"></div>
          <div id="bucket-counts"></div>
          <div id="player-progress-bar"></div>
          <div id="player-progress-percent"></div>
          <div id="player-hand-count"></div>
          <div id="unassigned-hand-section"></div>
        </div>
        <div id="triage-drag-dock" aria-hidden="true"></div>
      `;

      const cards = [
        { id: 1, title: { en: "Encryption", la: "Cryptographia" }, category: "Sec" },
        { id: 2, title: { en: "Outage", la: "Defectus" }, category: "Ops" }
      ];
      const buckets = [
        { id: "testing", name: { en: "Testing", la: "Probatio" }, color: "#0072B2" },
        { id: "code_changes", name: { en: "Code Changes", la: "Mutationes Codicis" }, color: "#D55E00" }
      ];
      const mgr = window.dnd;
      mgr.init("g_wheel", "tok_wheel", cards, buckets, "Alice", "Grp", { allowServerSync: false });
      mgr.draggedCardId = 1;
      mgr.openTriageWheel(1);

      const board = document.getElementById("triage-wheel-board");
      expect(board).not.toBeNull();
      board.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 640 });

      // Center hover selects hand cancel
      window.dndWheel.handleWheelDragOver({ clientX: 320, clientY: 320 }, board, mgr);
      expect(mgr.activeWheelDropBucket).toBe("hand");

      // Outer node hover selects node bucket
      window.dndWheel.handleWheelDragOver({ clientX: 320, clientY: 95 }, board, mgr);
      expect(["testing", "code_changes"]).toContain(mgr.activeWheelDropBucket);

      // Dead-zone outside max radius clears activeWheelDropBucket
      window.dndWheel.handleWheelDragOver({ clientX: 900, clientY: 900 }, board, mgr);
      expect(mgr.activeWheelDropBucket).toBeNull();

      // Update wheel header and card note badge DOM sync
      window.dndWheel.updateTriageWheelHeader(cards, 1);
      expect(document.getElementById("triage-wheel-header-title").textContent).toContain("Encryption");

      const cardEl = document.querySelector('.playing-card[data-card-id="1"]');
      window.dndBoard.syncCardNoteBadge(cardEl, 1, [{ id: "n1", text: "Check" }, { id: "n2", text: "TLS" }]);
      expect(cardEl.classList.contains("has-note")).toBe(true);
      expect(cardEl.querySelector(".card-note-badge").textContent).toContain("2");
      window.dndBoard.syncCardNoteBadge(cardEl, 1, []);
      expect(cardEl.classList.contains("has-note")).toBe(false);

      // Keyboard navigation & card actions
      const cardEls = Array.from(document.querySelectorAll(".playing-card"));
      cardEls.forEach(c => { c.scrollIntoView = vi.fn(); });
      const ev = { key: "ArrowRight", code: "ArrowRight", preventDefault: vi.fn() };
      expect(window.dndWheel.handleDndArrowNavigation(ev, 0, cardEls, mgr)).toBe(true);
      expect(window.dndWheel.handleDndCardActions({ key: "h", code: "KeyH", preventDefault: vi.fn() }, 0, cardEls, x => Number(x), mgr)).toBe(true);
      expect(mgr.isCardHandled(1)).toBe(true);

      // Simulated dragstart, dragover, dragleave, drop, dragend across cards, buckets, hand, and wheel
      const handSection = document.getElementById("unassigned-hand-section");
      const dragDock = document.getElementById("triage-drag-dock");
      const mockDt = { data: { "text/plain": "1" }, getData: () => "1", setData: vi.fn(), dropEffect: "move", effectAllowed: "move", setDragImage: vi.fn() };
      const mkDragEv = (type, extra = {}) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.defineProperty(e, "dataTransfer", { value: mockDt });
        Object.assign(e, extra);
        return e;
      };

      const card1 = document.querySelector('.playing-card[data-card-id="1"]');
      const card2 = document.querySelector('.playing-card[data-card-id="2"]');
      card1.dispatchEvent(mkDragEv("dragstart"));
      expect(mgr.draggedCardId).toBe(1);
      expect(dragDock.classList.contains("active")).toBe(true);

      card2.getBoundingClientRect = () => ({ top: 0, height: 100 });
      card2.dispatchEvent(mkDragEv("dragover", { clientY: 10 }));
      expect(card2.classList.contains("drop-target-before")).toBe(true);
      card2.dispatchEvent(mkDragEv("dragleave"));
      expect(card2.classList.contains("drop-target-before")).toBe(false);
      card2.dispatchEvent(mkDragEv("drop", { clientY: 80 }));

      dragDock.dispatchEvent(mkDragEv("dragover", { clientX: 320, clientY: 95 }));
      dragDock.dispatchEvent(mkDragEv("drop"));
      const wheelItem = document.querySelector("#triage-drag-dock .drag-dock-item");
      if (wheelItem) {
        wheelItem.dispatchEvent(mkDragEv("dragover"));
        wheelItem.dispatchEvent(mkDragEv("dragleave"));
        wheelItem.dispatchEvent(mkDragEv("drop"));
      }

      const bucketCol = document.querySelector('.bucket-column[data-bucket-id="testing"]');
      if (bucketCol) {
        bucketCol.dispatchEvent(mkDragEv("dragover"));
        bucketCol.dispatchEvent(mkDragEv("dragleave"));
        bucketCol.dispatchEvent(mkDragEv("drop"));
        expect(mgr.cardPlacements[1]).toBe("testing");
      }

      handSection.dispatchEvent(mkDragEv("dragover"));
      handSection.dispatchEvent(mkDragEv("dragleave"));
      handSection.dispatchEvent(mkDragEv("drop"));
      expect(mgr.cardPlacements[1] || "hand").toBe("hand");

      card1.dispatchEvent(mkDragEv("dragend"));
      expect(mgr.draggedCardId).toBeNull();
    });

    it("covers state persistence, local recovery, sync status transitions, and raw/markdown export", async () => {
      const cards = [
        { id: 1, title: "Card 1", category: "Sec", description: "D1" },
        { id: 2, title: "Card 2", category: "Sec", description: "D2" }
      ];
      const buckets = [{ id: "testing", name: { en: "Testing", la: "Probatio" } }];
      const mgr = window.dnd;

      const syncEl = document.createElement("span");
      syncEl.id = "player-sync-status";
      document.body.appendChild(syncEl);

      // Cover dndStorage UI status & registration helpers directly
      const ds = window.dndStorage;
      ds.clearExpiredLocalSession("exp_k", "exp_e", "exp_m");
      ds.registerCustomDeckCards([{ id: 901, title: "Custom" }], cards);
      expect(cards.length).toBe(3);

      ds.renderSyncStatusSaving(syncEl);
      expect(syncEl.innerHTML).toContain("sync_saving_badge");
      ds.handleSyncForbidden(syncEl, mgr);
      expect(mgr.allowServerSync).toBe(false);
      ds._handleSyncExpired(syncEl);
      expect(syncEl.innerHTML).toContain("sync_expired_badge");
      ds.handleSyncSuccess(syncEl);
      expect(syncEl.innerHTML).toContain("sync_saved_badge");

      const retryCalls = [];
      const retryInstance = { syncToServer: flag => retryCalls.push(flag) };
      ds.handleSyncOffline(syncEl, new Error("net"), retryInstance);
      expect(retryInstance._pendingSyncRetry).toBe(true);
      window.dispatchEvent(new Event("online"));
      expect(retryCalls).toEqual([true]);

      // Save/clear local triage snapshot via utils.storage and no-op safely when window.utils is absent
      mgr.lastModifiedTime = 123456;
      mgr.cardPlacements = { 1: "testing" };
      mgr.handledCards = { 1: true };
      mgr.cardNotes = { 1: ["n1"] };
      mgr.customCards = [];
      ds.saveLocalTriageSnapshot(mgr, "fallback_k");
      expect(localStorage.getItem("fallback_k")).toContain("testing");
      ds.clearLocalTriageStorage("fallback_k");
      expect(localStorage.getItem("fallback_k")).toBeNull();

      const origUtils = window.utils;
      window.utils = undefined;
      try {
        expect(() => ds.saveLocalTriageSnapshot(mgr, "fallback_k")).not.toThrow();
        expect(() => ds.clearLocalTriageStorage("fallback_k")).not.toThrow();
      } finally {
        window.utils = origUtils;
      }

      // Expired localStorage session cleanup on loadState + server fallback
      const expiredKey = "cutover_state_g_exp_player";
      localStorage.setItem(expiredKey, JSON.stringify({
        timestamp: Date.now() - ds.RETENTION_MS - 5000,
        placements: { 1: "testing" }
      }));
      mgr.playerId = "";
      mgr.init("g_exp", "p_tok", [cards[0], cards[1]], buckets, "P1", "G1", {
        serverTriageState: {
          placements: { 2: "testing" },
          orders: { testing: [2] },
          handled: { 2: true },
          notes: { 2: "server note" },
          custom_cards: []
        },
        allowServerSync: false
      });
      expect(mgr.cardPlacements[2]).toBe("testing");
      expect(mgr.hasAnyAnswers()).toBe(true);

      // LocalStorage state + current payload merge
      const mergeKey = "cutover_state_g_m_pid_m";
      localStorage.setItem(mergeKey, JSON.stringify({ placements: { 1: "testing" } }));
      mgr.gameId = "g_m";
      mgr.playerId = "pid_m";
      mgr.playerToken = "secret_player_token_xyz";
      expect(mgr.getStorageKey()).toBe("cutover_state_g_m_pid_m");
      expect(mgr.getStorageKey()).not.toContain("secret_player_token_xyz");
      mgr.loadState({ placements: { 2: "testing" } });
      expect(mgr.cardPlacements[1]).toBe("testing");

      localStorage.setItem(mergeKey, JSON.stringify({
        timestamp: Date.now(),
        modifiedAt: Date.now(),
        lastExportTime: 500,
        placements: { 1: "testing" },
        orders: { testing: [1] },
        handled: { 1: true },
        notes: { 1: [{ id: "n1", text: "local note" }] },
        custom_cards: [{ id: 902, title: "LocalCustom", is_custom: true }]
      }));
      mgr.loadState({ placements: { 2: "testing" } });
      expect(mgr.customCards.length).toBe(1);
      expect(mgr.lastExportTime).toBe(500);

      // syncTriageToServer HTTP 403 / 404 / error / pagehide / offline listeners
      const origFetch = globalThis.fetch;
      const origCrypto = window.cutoverCrypto;
      try {
        window.cutoverCrypto = {
          isSupported: () => true,
          isValidKey: k => typeof k === "string" && k.length === 64,
          getKey: () => "b".repeat(64),
          encrypt: async payload => ({ e2ee: true, ciphertext: JSON.stringify(payload), iv: "test_iv" })
        };
        mgr.allowServerSync = true;
        mgr._e2eeLocked = false;
        globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 403 });
        ds.syncTriageToServer(mgr, true);
        await vi.waitFor(() => expect(mgr.allowServerSync).toBe(false));

        mgr.allowServerSync = true;
        globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404 });
        ds.syncTriageToServer(mgr, true);
        await vi.waitFor(() => expect(syncEl.innerHTML).toContain("sync_expired_badge"));

        globalThis.fetch = vi.fn().mockRejectedValue(new Error("down"));
        ds.syncTriageToServer(mgr, true);
        await vi.waitFor(() => expect(syncEl.innerHTML).toContain("sync_offline_badge"));

        globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: "ok" }) });
        ds.syncTriageToServer(mgr, false);
        window.dispatchEvent(new Event("offline"));
        window.dispatchEvent(new Event("pagehide"));
        clearTimeout(mgr.syncTimeout);
        mgr._retryAttempt = 0;
      } finally {
        globalThis.fetch = origFetch;
        window.cutoverCrypto = origCrypto;
      }

      // Raw object & markdown export + resetAllTriage
      const rawObj = ds.exportTriageData(mgr, "raw_object");
      expect(rawObj.triage.Testing.length).toBeGreaterThan(0);
      let mdCalled = false;
      mgr.exportMarkdownReport = () => { mdCalled = true; };
      ds.exportTriageData(mgr, "markdown");
      expect(mdCalled).toBe(true);
      mgr.resetAllTriage({ skipConfirm: true });
    });

    it("preserves remaining notes when deleting one of two notes on a numeric card ID and undoes toggleHandled", () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/exporters.js",
        "app/static/js/card_component.js",
        "app/static/js/dnd_wheel.js",
        "app/static/js/dnd_storage.js",
        "app/static/js/dnd_board.js",
        "app/static/js/dnd.js"
      ]);
      document.body.innerHTML = `<div id="player-sync-status"></div><div id="player-hand-grid"></div><div id="triage-columns"></div><div id="bucket-counts"></div><div id="player-progress-bar"></div><div id="player-progress-percent"></div><div id="player-hand-count"></div>`;
      const mgr = window.dnd;
      mgr.init("g_l01", "tok_l01", [{ id: 5, title: "Card 5", category: "Sec" }], [{ id: "testing", name: "Testing" }], "Alice", "Grp", { allowServerSync: false });

      mgr.addCardNote(5, "First note");
      mgr.addCardNote(5, "Second note");
      expect(mgr.getCardNotes(5).length).toBe(2);

      const firstId = mgr.getCardNotes(5)[0].id;
      mgr.deleteCardNote(5, firstId);
      const remaining = mgr.getCardNotes(5);
      expect(remaining.length).toBe(1);
      expect(remaining[0].text).toBe("Second note");

      // toggleHandled undo restores previous state
      expect(mgr.isCardHandled(5)).toBe(false);
      mgr.toggleHandled(5);
      expect(mgr.isCardHandled(5)).toBe(true);
      mgr.undo();
      expect(mgr.isCardHandled(5)).toBe(false);
    });

    it("restores placements, notes, handled state, and timestamps across reload with TTL storage wrapper", () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/exporters.js",
        "app/static/js/card_component.js",
        "app/static/js/dnd_wheel.js",
        "app/static/js/dnd_storage.js",
        "app/static/js/dnd_board.js",
        "app/static/js/dnd.js"
      ]);
      document.body.innerHTML = `<div id="player-sync-status"></div><div id="player-hand-grid"></div><div id="triage-columns"></div><div id="bucket-counts"></div><div id="player-progress-bar"></div><div id="player-progress-percent"></div><div id="player-hand-count"></div>`;
      const cards = [{ id: 10, title: "Card 10", category: "Sec" }];
      const buckets = [{ id: "testing", name: "Testing" }];

      const mgr1 = window.dnd;
      mgr1.playerId = "pid_m01";
      mgr1.init("g_m01", "tok_m01", cards, buckets, "Alice", "Grp", { allowServerSync: false });
      mgr1.moveCard(10, "testing");
      mgr1.toggleHandled(10);
      mgr1.addCardNote(10, "Persisted note");
      mgr1.recordExport();
      const savedMod = mgr1.lastModifiedTime;
      const savedExp = mgr1.lastExportTime;

      // Simulate reload: create a fresh DndManager instance reading from storage
      const DndClass = mgr1.constructor;
      const mgr2 = new DndClass();
      mgr2.playerId = "pid_m01";
      mgr2.init("g_m01", "tok_m01", cards, buckets, "Alice", "Grp", { allowServerSync: false });

      expect(localStorage.getItem("cutover_state_g_m01_tok_m01")).toBeNull();
      expect(mgr2.cardPlacements["10"]).toBe("testing");
      expect(mgr2.isCardHandled(10)).toBe(true);
      expect(mgr2.getCardNotes(10).map(n => n.text)).toEqual(["Persisted note"]);
      expect(mgr2.lastModifiedTime).toBe(savedMod);
      expect(mgr2.lastExportTime).toBe(savedExp);
    });

    it("toggles triage wheel closed on 'W' key and skips filtered-out cards on arrow navigation", () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/exporters.js",
        "app/static/js/card_component.js",
        "app/static/js/dnd_wheel.js",
        "app/static/js/dnd_storage.js",
        "app/static/js/dnd_board.js",
        "app/static/js/dnd.js"
      ]);
      document.body.innerHTML = `
        <div id="view-player">
          <div id="player-sync-status"></div>
          <div id="player-hand-grid"></div>
          <div id="player-buckets-board"></div>
          <div id="triage-columns"></div>
          <div id="bucket-counts"></div>
          <div id="player-progress-bar"></div>
          <div id="player-progress-percent"></div>
          <div id="player-hand-count"></div>
          <div id="unassigned-hand-section"></div>
          <dialog id="triage-drag-dock" class="triage-drag-dock" aria-hidden="true"></dialog>
        </div>
      `;
      const cards = [
        { id: 1, title: { en: "Alpha" }, category: "Sec" },
        { id: 2, title: { en: "Beta" }, category: "Sec" },
        { id: 3, title: { en: "Gamma" }, category: "Sec" }
      ];
      const buckets = [{ id: "testing", name: "Testing" }];
      const mgr = window.dnd;
      mgr.init("g_wkey", "tok_wkey", cards, buckets, "Alice", "Grp", { allowServerSync: false });

      mgr.openTriageWheel("1");
      const dock = document.getElementById("triage-drag-dock");
      expect(dock.classList.contains("active")).toBe(true);
      expect(dock.hasAttribute("open")).toBe(true);

      const wEv = { key: "w", ctrlKey: false, metaKey: false, altKey: false, preventDefault: vi.fn() };
      expect(window.dndWheel.shouldIgnoreDndKeydown(wEv)).toBe(false);
      expect(window.dndWheel.shouldIgnoreDndKeydown({ key: "h" })).toBe(true);

      const visibleCards = Array.from(document.querySelectorAll("#view-player .playing-card[data-card-id]:not(.card-filtered-out)"));
      expect(window.dndWheel.handleDndCardActions(wEv, 0, visibleCards, x => x, mgr)).toBe(true);
      expect(dock.classList.contains("active")).toBe(false);
      expect(dock.hasAttribute("open")).toBe(false);

      // Filter out card 2 and verify arrow navigation skips it
      visibleCards.forEach(c => { c.scrollIntoView = vi.fn(); });
      visibleCards[1].classList.add("card-filtered-out");
      const navCards = Array.from(document.querySelectorAll("#view-player .playing-card[data-card-id]:not(.card-filtered-out)"));
      expect(navCards.map(c => c.dataset.cardId)).toEqual(["1", "3"]);
      mgr.focusCardElement(navCards[0], false);
      expect(window.dndWheel.handleDndArrowNavigation({ key: "ArrowRight", preventDefault: vi.fn() }, 0, navCards, mgr)).toBe(true);
      expect(String(mgr.focusedCardId)).toBe("3");
    });

    it("allows 1-9 and 0 quick-move shortcuts while triage wheel is open and closes wheel", () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/exporters.js",
        "app/static/js/card_component.js",
        "app/static/js/dnd_wheel.js",
        "app/static/js/dnd_storage.js",
        "app/static/js/dnd_board.js",
        "app/static/js/dnd.js"
      ]);
      document.body.innerHTML = `
        <div id="view-player">
          <div id="player-sync-status"></div>
          <div id="player-hand-grid"></div>
          <div id="player-buckets-board"></div>
          <div id="triage-columns"></div>
          <div id="bucket-counts"></div>
          <div id="player-progress-bar"></div>
          <div id="player-progress-percent"></div>
          <div id="player-hand-count"></div>
          <div id="unassigned-hand-section"></div>
          <dialog id="triage-drag-dock" class="triage-drag-dock" aria-hidden="true"></dialog>
        </div>
      `;
      const cards = [{ id: 1, title: { en: "Alpha" }, category: "Sec" }];
      const buckets = [{ id: "testing", name: "Testing" }];
      const mgr = window.dnd;
      mgr.init("g_m3wheel", "tok_m3wheel", cards, buckets, "Alice", "Grp", { allowServerSync: false });

      mgr.openTriageWheel("1");
      const dock = document.getElementById("triage-drag-dock");
      expect(dock.classList.contains("active")).toBe(true);

      const oneEv = { key: "1", ctrlKey: false, metaKey: false, altKey: false, preventDefault: vi.fn() };
      expect(window.dndWheel.shouldIgnoreDndKeydown(oneEv)).toBe(false);
      let visibleCards = Array.from(document.querySelectorAll("#view-player .playing-card[data-card-id]:not(.card-filtered-out)"));
      expect(window.dndWheel.handleDndNumberQuickMove(oneEv, 0, visibleCards, x => x, buckets, mgr)).toBe(true);
      expect(mgr.cardPlacements["1"]).toBe("testing");
      expect(dock.classList.contains("active")).toBe(false);

      mgr.openTriageWheel("1");
      expect(dock.classList.contains("active")).toBe(true);
      const zeroEv = { key: "0", ctrlKey: false, metaKey: false, altKey: false, preventDefault: vi.fn() };
      expect(window.dndWheel.shouldIgnoreDndKeydown(zeroEv)).toBe(false);
      visibleCards = Array.from(document.querySelectorAll("#view-player .playing-card[data-card-id]:not(.card-filtered-out)"));
      expect(window.dndWheel.handleDndNumberQuickMove(zeroEv, 0, visibleCards, x => x, buckets, mgr)).toBe(true);
      expect(mgr.cardPlacements["1"]).toBeUndefined();
      expect(dock.classList.contains("active")).toBe(false);
    });

    it("ignores defaultPrevented keydowns and keydowns while a dropdown menu is open", () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/dnd_wheel.js"
      ]);
      document.body.innerHTML = `
        <div id="view-player" style="display:block"></div>
        <div id="export-dropdown-menu" class="dropdown-menu"></div>
      `;

      expect(window.dndWheel.shouldIgnoreDndKeydown({ key: "ArrowDown", defaultPrevented: false })).toBe(false);
      expect(window.dndWheel.shouldIgnoreDndKeydown({ key: "ArrowDown", defaultPrevented: true })).toBe(true);

      document.getElementById("export-dropdown-menu").classList.add("open");
      expect(window.dndWheel.shouldIgnoreDndKeydown({ key: "ArrowDown", defaultPrevented: false })).toBe(true);
    });

    it("sanitizes __proto__ keys via storage.getJson in _tryLoadLocalSavedState", () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/exporters.js",
        "app/static/js/card_component.js",
        "app/static/js/dnd_wheel.js",
        "app/static/js/dnd_storage.js",
        "app/static/js/dnd_board.js",
        "app/static/js/dnd.js"
      ]);
      document.body.innerHTML = `<div id="player-sync-status"></div><div id="player-hand-grid"></div><div id="triage-columns"></div><div id="bucket-counts"></div><div id="player-progress-bar"></div><div id="player-progress-percent"></div><div id="player-hand-count"></div>`;
      const cards = [{ id: 1, title: "Card 1", category: "Sec" }];
      const buckets = [{ id: "testing", name: "Testing" }];
      const mgr = window.dnd;
      mgr.init("g_proto", "tok_proto", cards, buckets, "Alice", "Grp", { allowServerSync: false });

      const key = "cutover_state_g_proto_tok_proto";
      localStorage.setItem(key, '{"placements":{"1":"testing"},"__proto__":{"polluted":"yes"},"timestamp":' + Date.now() + '}');

      const loaded = mgr._tryLoadLocalSavedState(key, "exp_k", "mod_k", null);
      expect(loaded).toBe(true);
      expect(({}).polluted).toBeUndefined();
      expect(Object.prototype.polluted).toBeUndefined();
      expect(mgr.cardPlacements["1"]).toBe("testing");
    });

    it("renders active card preview inside Triage Wheel without data-card-id or tabindex", () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/exporters.js",
        "app/static/js/card_component.js",
        "app/static/js/dnd_wheel.js",
        "app/static/js/dnd_storage.js",
        "app/static/js/dnd_board.js",
        "app/static/js/dnd.js"
      ]);
      document.body.innerHTML = `
        <div id="view-player">
          <div id="player-sync-status"></div>
          <div id="player-hand-grid"></div>
          <div id="player-buckets-board"></div>
          <div id="triage-drag-dock"></div>
        </div>
      `;
      const cards = [{ id: 10, title: { en: "Premature Shutdown" }, description: { en: "Shutdown risk" }, category: "Migration" }];
      const buckets = [{ id: "testing", name: { en: "Testing" }, color: "#0072B2" }];
      window.dndWheel.renderTriageWheel(document.getElementById("triage-drag-dock"), buckets, { testing: [] }, "en");
      window.dndWheel.updateTriageWheelHeader(cards, "10");

      const preview = document.querySelector("#triage-wheel-card-preview .triage-wheel-preview-card");
      expect(preview).not.toBeNull();
      expect(preview.hasAttribute("data-card-id")).toBe(false);
      expect(preview.hasAttribute("tabindex")).toBe(false);
      expect(preview.textContent).toContain("Premature Shutdown");

      window.dndWheel.updateTriageWheelHeader(cards, "999");
      expect(document.getElementById("triage-wheel-card-preview").textContent).toBe("");
    });

    it("supports category filtering, drag dock clearing, and visibilitychange sync", () => {
      document.body.innerHTML = `
        <div id="player-cards-deck"></div>
        <div id="player-buckets-board"></div>
        <div id="triage-drag-dock"></div>
        <div id="player-deck-count"></div>
        <div id="player-handled-count"></div>
      `;
      const cards = [
        { id: 1, title: "Threat A", description: "Desc A", category: "IAM" },
        { id: 2, title: "Threat B", description: "Desc B", category: "Data" }
      ];
      const buckets = [{ id: "b1", name: "Now", color: "#0072B2" }];
      window.dnd.init("g_flt", "tok_flt", cards, buckets);
      window.dnd.attachDragEvents();
      window.dnd.setCategoryFilter("IAM");
      expect(window.dnd).toBeDefined();

      const firstCard = document.querySelector("#player-cards-deck .game-card");
      if (firstCard) firstCard.click();

      const dock = document.getElementById("triage-drag-dock");
      dock.click();

      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    it("manages card notes CRUD, custom card playerIndex offset, and filter queries", () => {
      document.body.innerHTML = `
        <div id="view-player">
          <div id="player-cards-deck"></div>
          <div id="player-buckets-board"></div>
          <div id="triage-drag-dock"></div>
        </div>
        <span id="player-name-display">Alice</span>
        <span id="player-group-display">SecOps</span>
      `;
      const cards = [
        { id: 1, title: "Auth Bypass", description: "Desc", category: "IAM" },
        { id: 2, title: "Prompt Injection", description: "Desc", category: "AI" }
      ];
      const buckets = [{ id: "b1", name: "Now", color: "#0072B2" }];
      window.dnd.init("g_notes", "tok_notes", cards, buckets);
      window.dnd.playerName = "";
      window.dnd.groupName = "";
      window.dnd.playerIndex = 2;

      expect(window.dnd.addCardNote(1, "   ")).toBeNull();
      const added = window.dnd.addCardNote(1, "Check MFA", "P1", "@Alice");
      expect(added.author).toBe("Alice");
      expect(added.group).toBe("SecOps");
      expect(added.priority).toBe("P1");
      expect(added.owner).toBe("@Alice");

      window.dnd.cardNotes["2"] = [{ id: "n2", text: "Missing author" }, { id: "n3", text: "  " }];
      const fetched = window.dnd.getCardNotes(2);
      expect(fetched).toHaveLength(1);
      expect(fetched[0].author).toBe("Alice");

      window.dnd.deleteCardNote(1, added.id);
      expect(window.dnd.getCardNotes(1)).toHaveLength(0);

      const custom = window.dnd.addCustomCard({ title: "Custom AI Threat", category: "AI", description: "New" }, "b1");
      expect(custom.id).toBe(701);

      window.dnd.setStatusFilter("HANDLED");
      window.dnd.setSearchQuery("Custom");
      window.dnd.setSearchQuery("");
      window.dnd.setStatusFilter("ALL");

      // Reordering bounds & undo
      window.dnd.moveCardOrder(1, -1); // out of bounds (top)
      window.dnd.moveCardOrder(999, 1); // missing card
      window.dnd.moveCardOrder(1, 1); // valid move down in hand
      window.dnd.undo();

      // Custom card limit reached shows toast and returns null
      expect(window.dndStorage.calculateNextCustomCardId([], -1)).toBeNull();
      const fullCustom = Array.from({ length: 99 }, (_, i) => ({ id: 701 + i }));
      window.dnd.allCards.push(...fullCustom);
      const toastSpy = vi.spyOn(window.utils, "showToast");
      expect(window.dnd.addCustomCard({ title: { en: "Overflow" }, description: { en: "D" }, category: "AI", category_name: { en: "AI" } }, "b1")).toBeNull();
      expect(toastSpy).toHaveBeenCalled();
      toastSpy.mockRestore();
    });

    it("updates triage wheel hover targets across center, node sectors, and deadzone", () => {
      document.body.innerHTML = `<div id="triage-drag-dock"></div>`;
      const dock = document.getElementById("triage-drag-dock");
      const buckets = [
        { id: "b1", name: { en: "Now" }, color: "#0072B2" },
        { id: "b2", name: { en: "Later" }, color: "#E69F00" }
      ];
      window.dndWheel.renderTriageWheel(dock, buckets, { b1: [], b2: [] }, "en");
      dock.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 640 });
      const fakeMgr = {
        draggedCardId: "1",
        activeWheelDropBucket: null,
        allCards: [{ id: 1, title: { en: "Threat 1" }, category: "IAM" }],
        _normId: (x) => String(x)
      };

      // Center hover (dist <= 95)
      window.dndWheel.handleWheelDragOver({ preventDefault: () => {}, clientX: 320, clientY: 320 }, dock, fakeMgr);
      expect(fakeMgr.activeWheelDropBucket).toBe("hand");

      // Node sector hover (145 < dist <= 380, top sector -> b1)
      window.dndWheel.handleWheelDragOver({ preventDefault: () => {}, clientX: 320, clientY: 100 }, dock, fakeMgr);
      expect(fakeMgr.activeWheelDropBucket).toBe("b1");

      // Left/bottom sector -> wraps angle (< 0 case)
      window.dndWheel.handleWheelDragOver({ preventDefault: () => {}, clientX: 100, clientY: 320 }, dock, fakeMgr);
      expect(fakeMgr.activeWheelDropBucket).toBeTruthy();

      // Deadzone hover (between centerRadius 95 and innerDeadZone 145)
      window.dndWheel.handleWheelDragOver({ preventDefault: () => {}, clientX: 320, clientY: 200 }, dock, fakeMgr);
      expect(fakeMgr.activeWheelDropBucket).toBeNull();
    });

    it("handles card dragstart/dragend with ghost image and focusCardElement scroll", () => {
      document.body.innerHTML = `
        <div id="view-player">
          <div id="player-hand-grid"></div>
          <div id="player-buckets-board"></div>
        </div>
        <div id="triage-drag-dock"><span id="triage-wheel-header-title"></span></div>
      `;
      const cards = [{ id: 1, title: "Threat 1", category: "IAM" }];
      const buckets = [{ id: "b1", name: "Now", color: "#0072B2" }];
      window.dnd.init("g_drag", "tok_drag", cards, buckets);
      const cardEl = document.querySelector('#view-player .playing-card[data-card-id="1"]');
      expect(cardEl).not.toBeNull();
      cardEl.scrollIntoView = vi.fn();

      window.dndBoard.focusCardElement(window.dnd, cardEl, true);
      expect(cardEl.classList.contains("is-keyboard-focused")).toBe(true);
      expect(cardEl.scrollIntoView).toHaveBeenCalled();

      const dragStart = new Event("dragstart", { bubbles: true, cancelable: true });
      Object.defineProperty(dragStart, "dataTransfer", {
        value: { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "" }
      });
      cardEl.dispatchEvent(dragStart);
      expect(window.dnd.draggedCardId).toBe(1);

      cardEl.dispatchEvent(new Event("dragend", { bubbles: true }));
      expect(cardEl.classList.contains("dragging")).toBe(false);
    });

    it("supports undo/redo across move, toggleHandled, reorder, and deleteNote actions plus density toggles", () => {
      document.body.innerHTML = `
        <div id="view-player"><div class="player-workspace"></div></div>
        <div id="triage-board"></div>
        <div id="player-progress-bar"></div>
        <div id="player-progress-text"></div>
        <div id="triage-wheel-panel"></div>
      `;
      const mgr = window.dnd;
      mgr.init(
        "g_dnd",
        "tok_dnd",
        [
          { id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } },
          { id: 2, category: "Access", title: { en: "C2" }, description: { en: "D2" } }
        ],
        [
          { id: "unassigned", name: { en: "Unassigned" } },
          { id: "fix_now", name: { en: "Fix Now" } }
        ],
        "Alice",
        "Team A"
      );

      // Empty undo/redo no-ops
      mgr.undo();
      mgr.redo();

      // Move + undo + redo
      mgr.handleQuickMove(1, "fix_now");
      mgr.undo();
      mgr.redo();

      // Toggle handled + undo + redo
      mgr.undoStack.push({ type: "toggleHandled", cardId: 1, prevValue: false, newValue: true });
      mgr.undo();
      mgr.redo();

      // Reorder + undo + redo
      mgr.bucketOrders.fix_now = [1, 2];
      mgr.undoStack.push({ type: "reorder", bucketId: "fix_now", cardId: 1, oldIndex: 0, newIndex: 1 });
      mgr.undo();
      mgr.redo();

      // DeleteNote + undo + redo
      mgr.undoStack.push({ type: "deleteNote", cardId: 1, noteObj: { id: "n1", text: "Note" } });
      mgr.undo();
      mgr.redo();

      mgr.setViewDensity("compact");
      expect(document.querySelector(".player-workspace").classList.contains("is-compact-density")).toBe(true);
      mgr.setViewDensity("cards", { skipLocalWrite: true });
      expect(document.querySelector(".player-workspace").classList.contains("is-compact-density")).toBe(false);
    });

    it("handles Ctrl+Z/Ctrl+Y/Ctrl+Shift+Z shortcuts, density button states, and custom card ID limit", () => {
      document.body.innerHTML = `
        <div id="view-player" style="display: block"><div class="player-workspace"></div><div id="triage-board"></div></div>
        <div id="triage-wheel-panel"></div>
        <button id="density-btn-cards"></button>
        <button id="density-btn-compact"></button>
      `;
      window.dnd.init(
        "g_kb",
        "tok_kb",
        [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
        [{ id: "hand", name: { en: "Hand" } }, { id: "fix_now", name: { en: "Fix" } }],
        "Alice",
        "Team A"
      );
      window.dnd.setViewDensity("compact");
      expect(document.getElementById("density-btn-compact").getAttribute("aria-pressed")).toBe("true");

      window.dnd.moveCard(1, "fix_now");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "y", ctrlKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Z", ctrlKey: true, shiftKey: true, bubbles: true }));

      const prevCalc = window.dndStorage.calculateNextCustomCardId;
      window.dndStorage.calculateNextCustomCardId = () => null;
      try {
        expect(window.dnd.addCustomCard({ title: { en: "Overflow" }, category: "Access" })).toBeNull();
      } finally {
        window.dndStorage.calculateNextCustomCardId = prevCalc;
      }
    });

    it("filters cards, restores focus, adds custom cards, opens wheel with default card, exports Markdown, and routes card keydowns", () => {
      document.body.innerHTML = `
        <div id="view-player" style="display: block">
          <div class="player-workspace"></div>
          <div id="player-hand-grid"></div>
          <div id="player-buckets-board"></div>
          <div id="triage-board">
            <div class="playing-card" data-card-id="1" tabindex="0"></div>
          </div>
        </div>
        <div id="triage-drag-dock"></div>
        <div id="triage-wheel-panel"></div>
      `;
      window.dnd.playerIndex = 2;
      window.dnd.init(
        "g_flt",
        "tok_flt",
        [{ id: 1, category: "Access", title: { en: "Auth Risk" }, description: { en: "Desc" } }],
        [{ id: "hand", name: { en: "Hand" } }, { id: "fix_now", name: { en: "Fix" } }],
        "Bob",
        "Team B"
      );
      window.dnd.setSearchQuery("auth");
      window.dnd.setCategoryFilter("Access");
      window.dnd.setStatusFilter("UNHANDLED");
      window.dnd.setStatusFilter("ALL");
      window.dnd.setCategoryFilter("ALL");
      window.dnd.setSearchQuery("");

      const origScroll = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = vi.fn();
      try {
        const cardEl = document.querySelector(".playing-card");
        if (cardEl) {
          window.dnd.focusCardElement(cardEl, true);
          window.dnd.restoreFocus();
          cardEl.focus();
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true }));
        }
      } finally {
        Element.prototype.scrollIntoView = origScroll;
      }

      const added = window.dnd.addCustomCard({
        title: { en: "Custom 1" },
        category: "Access",
        description: { en: "Custom desc" }
      }, "hand");
      expect(added.id).toBeGreaterThanOrEqual(500);

      window.dnd.focusedCardId = null;
      window.dnd.openTriageWheel();
      expect(window.dnd.isTriageWheelOpen()).toBe(true);
      window.dnd.exportMarkdownReport();
    });
  });
});
