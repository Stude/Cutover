import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("card_component.js unit tests", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/icons.js",
      "app/static/js/utils.js",
      "app/static/js/card_component.js"
    ]);
    window.cardComponent.globalCardsRegistry = {};
    window.dnd = null;
    window.facilitator = null;
    window.merge = null;
    window.mergeEngine = null;
    window.app = { getActiveView: () => document.body.dataset.activeView || "" };
    document.body.dataset.activeView = "player";
    window.i18n.setLang("en");

    document.body.innerHTML = `
      <div id="view-player"></div>
      <div id="view-facilitator"></div>
      <div id="view-merge"></div>
      <div id="card-modal-overlay" style="display: none;">
        <div id="card-modal-playing-card"></div>
        <div id="card-modal-notes-sidebar"></div>
      </div>
      <div id="note-detail-modal-overlay" style="display: none;">
        <textarea id="enlarged-note-textarea"></textarea>
        <div id="enlarged-note-author-info"></div>
        <div id="enlarged-note-card-meta"></div>
        <div id="enlarged-note-char-count"></div>
      </div>
      <div id="showcase-modal-overlay" style="display: none;"></div>
    `;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.cardComponent.cardModal.close();
    vi.restoreAllMocks();
  });

  it("renders playing card HTML with Okabe-Ito symbol, escaped XSS, reorder buttons, and quick-move options", () => {
    const cards = [
      {
        id: 7,
        title: { en: '<script>alert(1)</script> Encryption', la: "Cryptographia" },
        description: { en: "Desc & <test>", la: "Descriptio" },
        category: "Security, Identity & IAM",
        image_url: "javascript:alert(1)"
      }
    ];
    const buckets = [
      { id: "testing", name: { en: "Testing", la: "Probatio" }, color: "#0072B2" },
      { id: "code_changes", name: { en: "Code Changes", la: "Mutationes Codicis" }, color: "#D55E00" }
    ];

    window.dnd = {
      getCardNotes: () => [{ id: "n1", text: "Note 1" }, { id: "n2", text: "Note 2" }]
    };

    window.cardComponent.registerCards([
      ...cards,
      { id: "__proto__", title: { en: "Evil" } },
      { id: "constructor", title: { en: "Evil 2" } }
    ]);
    expect(window.cardComponent.globalCardsRegistry["7"]).toBeDefined();
    expect(Object.prototype.hasOwnProperty.call(window.cardComponent.globalCardsRegistry, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(window.cardComponent.globalCardsRegistry, "constructor")).toBe(false);

    const html = window.cardComponent.renderCardHTML(cards[0], buckets, "testing", true, true, false);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; Encryption");
    expect(html).toContain("/card_assets/images/card_back.webp");
    expect(html).toContain("is-handled");
    expect(html).toContain("has-note");
    expect(html).toContain("cat-symbol");
    expect(html).toContain("data-delta=\"-1\"");
    expect(html).toContain("value=\"hand\"");
    expect(html).toContain("value=\"code_changes\"");
    expect(html).not.toContain("value=\"testing\"");
    expect(html).not.toContain("card-zoom-btn");
    expect(html.match(/class="card-action-row"/g)).toHaveLength(1);
    expect(html).toContain("<svg");
  });

  it("opens CardModal from registry or /api/cards fallback and navigates prev/next across views", async () => {
    const c1 = { id: 1, title: { en: "Card 1", la: "Charta 1" }, description: { en: "D1", la: "D1" }, category: "Sec" };
    const c2 = { id: 2, title: { en: "Card 2", la: "Charta 2" }, description: { en: "D2", la: "D2" }, category: "AI" };
    window.dnd = {
      allCards: [c1, c2],
      buckets: [{ id: "testing", name: "Testing", color: "#0072B2" }],
      cardPlacements: { 1: "testing" },
      isCardHandled: (id) => id === 1,
      getCardNotes: () => [],
      toggleHandled: vi.fn(),
      handleQuickMove: vi.fn()
    };
    window.cardComponent.registerCards([c1, c2]);

    await window.cardComponent.cardModal.open(1);
    const overlay = document.getElementById("card-modal-overlay");
    expect(overlay.classList.contains("open")).toBe(true);
    expect(document.getElementById("card-modal-playing-card").innerHTML).toContain("1 / 2");
    expect(document.getElementById("card-modal-playing-card").innerHTML).toContain("Card 1");

    // Keyboard ArrowRight / ArrowLeft / Space / 1 / 0
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(window.cardComponent.cardModal.currentCard.id).toBe(2);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(window.cardComponent.cardModal.currentCard.id).toBe(1);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space" }));
    expect(window.dnd.toggleHandled).toHaveBeenCalledWith(1);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "1" }));
    expect(window.dnd.handleQuickMove).toHaveBeenCalledWith(1, "testing");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "0" }));
    expect(window.dnd.handleQuickMove).toHaveBeenCalledWith(1, "hand");

    // Language switch triggers re-render when modal is open
    window.i18n.setLang("la");
    expect(document.getElementById("card-modal-playing-card").innerHTML).toContain("Charta 1");
    window.i18n.setLang("en");

    // Fetch fallback when card is missing from local registry
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        cards: [{ id: 99, title: { en: "Fetched", la: "Arcessita" }, description: { en: "Desc" }, category: "Sec" }]
      })
    });
    await window.cardComponent.cardModal.open(99);
    expect(window.cardComponent.cardModal.currentCard.id).toBe(99);
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/cards");

    window.cardComponent.cardModal.close();
    expect(overlay.classList.contains("open")).toBe(false);
  });

  it("handles facilitator and merge card sequences and master-state shortcuts", async () => {
    const c1 = { id: 10, title: { en: "F1", la: "F1" }, category: "Sec" };
    const c2 = { id: 20, title: { en: "F2", la: "F2" }, category: "AI" };
    window.cardComponent.registerCards([c1, c2]);

    document.body.dataset.activeView = "facilitator";
    window.facilitator = {
      getData: () => ({ deck_cards: [c1, c2], master_state: { handled: { 10: true } } }),
      toggleMasterHandled: vi.fn(),
      getFacilitatorPromptsHtml: () => '<div class="fac-prompt">Prompt</div>'
    };

    await window.cardComponent.cardModal.open(10);
    expect(document.getElementById("card-modal-playing-card").innerHTML).toContain("fac-prompt");
    window.cardComponent.nextCard();
    expect(window.cardComponent.cardModal.currentCard.id).toBe(20);
    window.cardComponent.prevCard();
    expect(window.cardComponent.cardModal.currentCard.id).toBe(10);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "h" }));
    expect(window.facilitator.toggleMasterHandled).toHaveBeenCalledWith(10);

    // Merge sequence
    document.body.dataset.activeView = "merge";
    window.merge = { getMergedData: () => ({ threats: [{ id: 20 }, { id: 10 }] }) };
    expect(window.cardComponent.cardModal.getCardSequence()).toEqual([20, 10]);
  });

  it("submits, updates, deletes notes and manages Enlarged Note Modal", async () => {
    const notes = [
      { id: "n1", author: "Alice", text: "Initial note", priority: "P1", owner: "@Bob", timestamp: "12:00" }
    ];
    const card = { id: 5, title: { en: "Card 5", la: "Charta 5" }, category: "Sec" };
    window.cardComponent.registerCards([card]);
    window.dnd = {
      allCards: [card],
      buckets: [],
      isCardHandled: () => false,
      getCardNotes: () => notes,
      addCardNote: vi.fn((cid, text, prio, owner) => {
        notes.push({ id: "n2", author: "Alice", text, priority: prio, owner });
      }),
      updateCardNote: vi.fn((cid, nid, text) => {
        const found = notes.find(n => n.id === nid);
        if (found) found.text = text;
      }),
      deleteCardNote: vi.fn((cid, nid) => {
        const idx = notes.findIndex(n => n.id === nid);
        if (idx !== -1) notes.splice(idx, 1);
      })
    };

    await window.cardComponent.cardModal.open(5);
    const noteInput = document.getElementById("modal-new-note-input");
    const prioEl = document.getElementById("modal-new-note-priority");
    const ownerEl = document.getElementById("modal-new-note-owner");

    prioEl.value = "P2";
    ownerEl.value = "SecLead";
    noteInput.value = "Mitigate IAM";
    noteInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    expect(window.dnd.addCardNote).toHaveBeenCalledWith(5, "Mitigate IAM", "P2", "@SecLead");
    expect(notes).toHaveLength(2);

    // Enlarged note modal
    window.cardComponent.openEnlargedNoteModal(5, "n1");
    const enlargedOverlay = document.getElementById("note-detail-modal-overlay");
    expect(enlargedOverlay.classList.contains("open")).toBe(true);

    const enlargedTextarea = document.getElementById("enlarged-note-textarea");
    expect(enlargedTextarea.value).toBe("Initial note");
    window.cardComponent.handleEnlargedNoteInput("Updated via enlarged modal");
    expect(window.dnd.updateCardNote).toHaveBeenCalledWith(5, "n1", "Updated via enlarged modal");
    expect(document.getElementById("enlarged-note-char-count").textContent).toContain("26");

    enlargedTextarea.value = "Final note text";
    window.cardComponent.closeEnlargedNoteModal();
    expect(enlargedOverlay.classList.contains("open")).toBe(false);
    expect(window.dnd.updateCardNote).toHaveBeenCalledWith(5, "n1", "Final note text");

    // Update and delete from modal
    window.cardComponent.cardModal.updateNoteText("n1", "Direct update");
    expect(window.dnd.updateCardNote).toHaveBeenCalledWith(5, "n1", "Direct update");

    window.cardComponent.cardModal.deleteNote("n1");
    expect(window.dnd.deleteCardNote).toHaveBeenCalledWith(5, "n1");
  });

  it("does not hijack Space, ArrowRight, or number keys when priority <select> is focused", async () => {
    const cards = [
      { id: 1, title: { en: "First" }, category: "IAM", description: { en: "D1" } },
      { id: 2, title: { en: "Second" }, category: "Data", description: { en: "D2" } },
    ];
    window.cardComponent.registerCards(cards);
    window.dnd = {
      allCards: cards,
      buckets: [{ id: "testing", name: "Testing" }],
      isCardHandled: () => false,
      getCardBucket: () => "hand",
      getCardNotes: () => [],
      addCardNote: vi.fn(),
      toggleHandled: vi.fn(),
      handleQuickMove: vi.fn(),
    };

    await window.cardComponent.cardModal.open(1);
    const prioSelect = document.getElementById("modal-new-note-priority");
    expect(prioSelect).not.toBeNull();
    prioSelect.focus();
    expect(document.activeElement).toBe(prioSelect);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", code: "ArrowRight", bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", code: "Digit1", bubbles: true }));

    expect(window.dnd.toggleHandled).not.toHaveBeenCalled();
    expect(window.dnd.handleQuickMove).not.toHaveBeenCalled();
    expect(window.cardComponent.cardModal.currentCard.id).toBe(1);
  });

  it("preserves unsaved note draft when changing triage classification and allows editing posted note priority and owner", async () => {
    const notes = [
      { id: "n_post", author: "Alice", text: "Existing finding", priority: "P3", owner: "@Bob", timestamp: "12:00" }
    ];
    const card = { id: 7, title: { en: "Card 7" }, category: "IAM", description: { en: "Desc" } };
    window.cardComponent.registerCards([card]);
    window.dnd = {
      allCards: [card],
      buckets: [{ id: "testing", name: "Testing", color: "#0072B2" }],
      cardPlacements: { 7: "hand" },
      isCardHandled: () => false,
      getCardNotes: () => notes,
      addCardNote: vi.fn(),
      updateCardNote: vi.fn((cid, nid, newText, metaPatch) => {
        const target = notes.find(n => n.id === nid);
        if (!target) return;
        if (newText !== null && newText !== undefined) target.text = newText;
        if (metaPatch && "priority" in metaPatch) {
          if (metaPatch.priority) target.priority = metaPatch.priority;
          else delete target.priority;
        }
        if (metaPatch && "owner" in metaPatch) {
          if (metaPatch.owner) target.owner = metaPatch.owner.startsWith("@") ? metaPatch.owner : `@${metaPatch.owner}`;
          else delete target.owner;
        }
      })
    };

    await window.cardComponent.cardModal.open(7);
    const draftInput = document.getElementById("modal-new-note-input");
    const draftPrio = document.getElementById("modal-new-note-priority");
    const draftOwner = document.getElementById("modal-new-note-owner");

    draftInput.value = "Draft comment before moving";
    draftPrio.value = "P1";
    draftOwner.value = "Alice";

    // Simulate triage change triggering modal re-render
    window.dnd.cardPlacements[7] = "testing";
    window.cardComponent.cardModal.updateContent();

    expect(document.getElementById("modal-new-note-input").value).toBe("Draft comment before moving");
    expect(document.getElementById("modal-new-note-priority").value).toBe("P1");
    expect(document.getElementById("modal-new-note-owner").value).toBe("Alice");

    // Edit posted note priority & owner
    const postedPrio = document.querySelector('.sticky-note-card[data-note-id="n_post"] .modal-note-priority-select');
    const postedOwner = document.querySelector('.sticky-note-card[data-note-id="n_post"] .modal-note-owner-input');
    expect(postedPrio.value).toBe("P3");
    expect(postedOwner.value).toBe("@Bob");

    window.cardComponent.cardModal.updateNoteMeta("n_post", { priority: "P1" }, true);
    window.cardComponent.cardModal.updateNoteMeta("n_post", { owner: "Carol" }, true);

    expect(notes[0].priority).toBe("P1");
    expect(notes[0].owner).toBe("@Carol");
    expect(notes[0].text).toBe("Existing finding");
    const badgesHtml = document.querySelector('.sticky-note-card[data-note-id="n_post"] .sticky-note-meta-badges').innerHTML;
    expect(badgesHtml).toContain("P1");
    expect(badgesHtml).toContain("@Carol");
  });

  it("reads merge handled flags, navigates cards, and handles fetch fallback when opening card modal", async () => {
    document.body.dataset.activeView = "merge";
    document.body.innerHTML = `
      <div id="card-detail-modal" class="dialog-overlay is-hidden">
        <div id="modal-card-content"></div>
        <div id="modal-card-notes-list"></div>
      </div>
    `;
    window.utils.storage.set("cutover_offline_fac_handled_merge", JSON.stringify({ "101": true }));
    window.merge = {
      getMergedData: () => ({
        threats: [
          { id: "101", title: "Merged Threat 1", category: "IAM", handled: true, notes: [] },
          { id: "102", title: "Merged Threat 2", category: "Data", handled: false, notes: [] }
        ],
        buckets: []
      }),
      toggleMergedHandled: vi.fn()
    };

    await window.cardComponent.cardModal.open("101");
    expect(window.cardComponent.cardModal.currentCard?.id).toBe("101");

    window.cardComponent.cardModal.nextCard();
    expect(window.cardComponent.cardModal.currentCard?.id).toBe("102");

    window.cardComponent.cardModal.prevCard();
    expect(window.cardComponent.cardModal.currentCard?.id).toBe("101");

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ cards: [{ id: "103", title: "Fetched Threat", category: "IAM" }] })
    });
    await window.cardComponent.cardModal.open("103");
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/cards");
    expect(window.cardComponent.cardModal.currentCard?.id).toBe("103");

    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    await window.cardComponent.cardModal.open("999");
    globalThis.fetch = origFetch;
    delete document.body.dataset.activeView;
  });

  it("opens, edits, and closes the enlarged note modal across player and facilitator views", () => {
    document.body.innerHTML = `
      <div id="note-detail-modal-overlay" class="dialog-overlay is-hidden">
        <textarea id="enlarged-note-textarea"></textarea>
        <div id="enlarged-note-author-info"></div>
        <div id="enlarged-note-card-meta"></div>
        <span id="enlarged-note-char-count"></span>
      </div>
      <div id="showcase-modal-overlay" class="open"></div>
    `;
    document.body.dataset.activeView = "player";
    window.dnd = {
      getCardNotes: () => [{ id: "n1", text: "Initial", author: "Alice", timestamp: "10:00" }],
      updateCardNote: vi.fn()
    };
    window.cardComponent.openEnlargedNoteModal(1, "n1");
    expect(document.getElementById("enlarged-note-textarea").value).toBe("Initial");
    expect(document.getElementById("enlarged-note-textarea").readOnly).toBe(false);

    window.cardComponent.handleEnlargedNoteInput("Updated note");
    expect(window.dnd.updateCardNote).toHaveBeenCalledWith(1, "n1", "Updated note");
    expect(document.getElementById("enlarged-note-char-count").textContent).toContain("12");

    window.facilitator = {
      getShowcaseNotes: () => [{ id: "n2", text: "Foreign", author: "Bob", isForeign: true, readonly: true }],
      getData: () => ({}),
      updateMasterNote: vi.fn(),
      updateOfflineFacilitatorNote: vi.fn(),
      renderShowcaseCard: vi.fn()
    };
    window.cardComponent.closeEnlargedNoteModal();

    document.body.dataset.activeView = "facilitator";
    window.cardComponent.openEnlargedNoteModal(1, "n2");
    expect(document.getElementById("enlarged-note-textarea").readOnly).toBe(true);
    window.cardComponent.closeEnlargedNoteModal();
    expect(window.facilitator.renderShowcaseCard).toHaveBeenCalled();
    delete document.body.dataset.activeView;
  });

  it("resolves view card sequences across facilitator, merge, and player views and preserves modal drafts", () => {
    document.body.innerHTML = `
      <div id="view-facilitator"><div class="facilitator-threat-card" data-card-id="1"></div></div>
      <div id="view-merge"><div class="merged-threat-card" data-card-id="2"></div></div>
      <div id="view-player"><div class="playing-card" data-card-id="3"></div></div>
      <div id="card-modal-overlay" class="modal-overlay">
        <div id="card-modal-playing-card"></div>
        <div id="card-modal-notes-sidebar"></div>
        <textarea id="modal-new-note-input"></textarea>
        <select id="modal-new-note-priority"><option value="P1">P1</option></select>
        <input id="modal-new-note-owner" value="" />
      </div>
    `;
    window.cardComponent.registerCards([
      { id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } },
      { id: 2, category: "Access", title: { en: "C2" }, description: { en: "D2" } },
      { id: 3, category: "Access", title: { en: "C3" }, description: { en: "D3" } }
    ]);
    const modal = window.cardComponent.cardModal;
    expect(modal._getViewSequence("facilitator", String)).toEqual(["1"]);
    expect(modal._getViewSequence("merge", String)).toEqual(["2"]);
    expect(modal._getViewSequence("player", String)).toEqual(["3"]);

    modal.open(1);
    const input = document.getElementById("modal-new-note-input");
    input.value = "Draft text";
    input.focus();
    modal.close();
    expect(modal.getOverlay()).not.toBeNull();
  });

  it("submits, edits, updates metadata on, and deletes notes through the player card modal", () => {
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
    document.body.dataset.activeView = "player";
    document.body.innerHTML = `
      <div id="view-player" style="display: block"></div>
      <div id="triage-board"></div>
      <div id="triage-wheel-panel"></div>
      <div id="card-modal-overlay" class="modal-overlay">
        <div id="card-modal-playing-card"></div>
        <div id="card-modal-notes-sidebar"><div class="modal-notes-scroll-list"></div></div>
        <textarea id="modal-new-note-input"></textarea>
        <select id="modal-new-note-priority"><option value="P1">P1</option></select>
        <input id="modal-new-note-owner" value="@alice" />
      </div>
      <div id="note-detail-modal-overlay" class="modal-overlay">
        <div id="enlarged-note-title"></div>
        <div id="enlarged-note-meta"></div>
        <textarea id="enlarged-note-textarea"></textarea>
        <div id="enlarged-note-char-count"></div>
      </div>
    `;
    window.dnd.init(
      "g_notes",
      "tok_notes",
      [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
      [{ id: "hand", name: { en: "Hand" } }],
      "Alice",
      "Team A"
    );
    const modal = window.cardComponent.cardModal;
    modal.open(1);

    document.getElementById("modal-new-note-input").value = "First note";
    document.getElementById("modal-new-note-priority").value = "P1";
    modal.submitNewNote();

    const notes = window.dnd.getCardNotes(1);
    expect(notes.length).toBe(1);
    modal.updateNoteText(notes[0].id, "Edited note");
    modal.updateNoteMeta(notes[0].id, { priority: "P2" }, true);
    window.cardComponent.openEnlargedNoteModal?.(1, notes[0].id);
    window.cardComponent.handleEnlargedNoteInput?.("Edited enlarged text");
    window.cardComponent.closeEnlargedNoteModal?.();
    modal.deleteNote(notes[0].id);
    expect(window.dnd.getCardNotes(1).length).toBe(0);
    delete document.body.dataset.activeView;
  });

  it("persists note creation, edits, and deletion in facilitator view", () => {
    document.body.dataset.activeView = "facilitator";
    document.body.innerHTML = `
      <div id="view-facilitator" style="display: block">
        <div class="facilitator-threat-card" data-card-id="1"></div>
        <div class="facilitator-threat-card" data-card-id="2"></div>
      </div>
      <div id="card-modal-overlay" class="modal-overlay">
        <div id="card-modal-playing-card"></div>
        <div id="card-modal-notes-sidebar"></div>
        <textarea id="modal-new-note-input"></textarea>
      </div>
    `;
    window.cardComponent.registerCards([
      { id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } },
      { id: 2, category: "Data", title: { en: "C2" }, description: { en: "D2" } }
    ]);
    window.facilitator = {
      getData: () => ({ game_id: "g_cc", deck_cards: [], master_state: {} }),
      addMasterNote: vi.fn(),
      updateMasterNote: vi.fn(),
      updateOfflineFacilitatorNote: vi.fn(),
      deleteOfflineFacilitatorNote: vi.fn(),
      deleteMasterNote: vi.fn(),
      getShowcaseNotes: () => [{ id: "fn1", text: "Fac note" }]
    };

    const modal = window.cardComponent.cardModal;
    modal.open(1);
    document.getElementById("modal-new-note-input").value = "Fac new note";
    modal.submitNewNote();
    modal.updateNoteText("fn1", "Edited fac");
    modal.deleteNote("fn1");
    expect(window.facilitator.addMasterNote).toHaveBeenCalled();
    expect(window.facilitator.updateMasterNote).toHaveBeenCalled();
    expect(window.facilitator.deleteMasterNote).toHaveBeenCalled();
    delete document.body.dataset.activeView;
  });
});
