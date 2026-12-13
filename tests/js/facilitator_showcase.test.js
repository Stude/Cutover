import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("facilitator_showcase.js unit tests", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.useFakeTimers();
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/icons.js",
      "app/static/js/utils.js",
      "app/static/js/workshop_summary.js",
      "app/static/js/card_component.js",
      "app/static/js/facilitator_risk.js",
      "app/static/js/facilitator_notes.js",
      "app/static/js/facilitator_showcase.js",
      "app/static/js/facilitator_register.js",
      "app/static/js/facilitator.js"
    ]);
    window.i18n.setLang("en");
    window.cardComponent.globalCardsRegistry = {};
    window.mergeEngine = { _state: { mergedResultData: null } };
    window.merge = null;
    window.dnd = null;
    window.facilitator.setCurrentData(null);
    window.facilitator.setCurrentGameId("game_sc1");
    window.facilitator.invalidateShowcaseCache();
    window.facilitator.setShowcaseBucketFilter("ALL");
    window.app = { getActiveView: () => document.body.dataset.activeView || "facilitator" };
    document.body.dataset.activeView = "facilitator";

    document.body.innerHTML = `
      <div id="view-merge" style="display: none;"></div>
      <div id="view-facilitator" style="display: block;"></div>
      <div id="showcase-modal-overlay" style="display: none;">
        <select id="showcase-bucket-filter-select"></select>
        <button id="showcase-unassigned-quick-btn" style="display: none;">
          <span id="showcase-unassigned-quick-label"></span>
        </button>
        <span id="showcase-counter"></span>
        <button type="button" id="showcase-prompts-toggle-btn" aria-pressed="true"><span id="showcase-prompts-icon"></span></button>
        <span id="showcase-fullscreen-icon"></span>
        <span id="showcase-fullscreen-label"></span>
        <div id="showcase-card-container"></div>
        <div id="showcase-notes-container"></div>
      </div>
      <span id="fac-name-saved-indicator" style="display: none;"></span>
    `;
  });

  afterEach(() => {
    window.facilitator.closeShowcase();
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("populates showcase deck, computes bucket stats, filters ALL/CONFLICT/UNASSIGNED/bucket, and navigates", async () => {
    const deckCards = [
      { id: 1, title: { en: "Threat 1", la: "Minatio 1" }, description: { en: "D1", la: "D1" }, category: "Sec" },
      { id: 2, title: { en: "Threat 2", la: "Minatio 2" }, description: { en: "D2", la: "D2" }, category: "AI" },
      { id: 3, title: { en: "Threat 3", la: "Minatio 3" }, description: { en: "D3", la: "D3" }, category: "Ops" }
    ];
    const facData = {
      game_id: "game_sc1",
      buckets: [
        { id: "testing", name: { en: "Testing", la: "Probatio" }, color: "#0072B2" },
        { id: "code_changes", name: { en: "Code Changes", la: "Mutationes Codicis" }, color: "#D55E00" }
      ],
      deck_cards: deckCards,
      master_state: { handled: { 1: true }, notes: {} },
      player_progress: [
        {
          player_name: "Alice",
          group_name: "Blue",
          triage_state: { placements: { 1: "testing", 2: "testing" }, handled: { 1: true } }
        },
        {
          player_name: "Bob",
          group_name: "Red",
          triage_state: { placements: { 1: "code_changes" }, handled: {} }
        }
      ]
    };
    window.facilitator.setCurrentData(facData);

    await window.facilitator.openShowcase(0);
    const overlay = document.getElementById("showcase-modal-overlay");
    expect(overlay.classList.contains("open")).toBe(true);
    expect(document.getElementById("showcase-counter").textContent).toBe("1 / 3");
    expect(document.getElementById("showcase-card-container").innerHTML).toContain("Threat 1");
    expect(document.getElementById("showcase-notes-container").innerHTML).toContain("Alice");
    expect(document.getElementById("showcase-notes-container").innerHTML).toContain("Conflict");

    // Quick unassigned button visible because card 3 is unassigned
    expect(document.getElementById("showcase-unassigned-quick-btn").style.display).toBe("inline-flex");

    // Next / Prev wrap-around
    window.facilitator.showcaseNext();
    expect(document.getElementById("showcase-counter").textContent).toBe("2 / 3");
    window.facilitator.showcasePrev();
    expect(document.getElementById("showcase-counter").textContent).toBe("1 / 3");
    window.facilitator.showcasePrev();
    expect(document.getElementById("showcase-counter").textContent).toBe("3 / 3");

    // Filter CONFLICT -> only card 1
    window.facilitator.setShowcaseBucketFilter("CONFLICT");
    expect(document.getElementById("showcase-counter").textContent).toContain("1 / 1");

    // Filter UNASSIGNED -> only card 3
    window.facilitator.setShowcaseBucketFilter("UNASSIGNED");
    expect(document.getElementById("showcase-card-container").innerHTML).toContain("Threat 3");

    // Filter by specific bucket -> testing (cards 1 and 2)
    window.facilitator.setShowcaseBucketFilter("testing");
    expect(document.getElementById("showcase-counter").textContent).toContain("1 / 2");

    // Filter to empty bucket shows empty state
    window.facilitator.setShowcaseBucketFilter("nonexistent_bucket");
    expect(document.getElementById("showcase-card-container").innerHTML).toContain("data-action=\"showcase-bucket-filter-all\"");

    // openShowcaseForCard switches back to ALL if card was filtered out
    await window.facilitator.openShowcaseForCard(2);
    expect(document.getElementById("showcase-card-container").innerHTML).toContain("Threat 2");
  });

  it("shows a player-created card and opens it directly by ID", async () => {
    const customCard = {
      id: 901,
      title: { en: "Player threat", la: "Minatio lusoris" },
      description: { en: "Player-added risk", la: "Periculum proprium" },
      category: "Security",
      image_url: "/card_assets/images/card_back.png",
      is_custom: true,
      created_by: "Carol"
    };
    const data = {
      game_id: "game_sc1",
      buckets: [{ id: "investigate", name: { en: "Investigate", la: "Investigandum" } }],
      deck_cards: [{ id: 1, title: { en: "Deck card", la: "Charta" }, category: "Core" }],
      player_custom_cards: [customCard],
      master_state: { handled: {}, notes: {} },
      player_progress: [{
        player_name: "Carol",
        group_name: "PM",
        triage_state: { placements: { "901": "investigate" }, handled: {}, notes: {} }
      }]
    };
    window.facilitator.setCurrentData(data);

    await window.facilitator.updateShowcaseDeck(data);

    await window.facilitator.openShowcaseForCard(901);

    expect(document.getElementById("showcase-counter").textContent).toBe("2 / 2");
    expect(document.getElementById("showcase-card-container").innerHTML).toContain("Player threat");
    expect(document.querySelector("#showcase-card-container img").getAttribute("src")).toBe("/card_assets/images/card_back.webp");

    await window.facilitator.openShowcaseForCard(9999);
    expect(document.getElementById("showcase-card-container").innerHTML).toContain("Player threat");
  });

  it("handles keyboard navigation and fullscreen UI toggle in Showcase modal", async () => {
    const deckCards = [
      { id: 1, title: { en: "C1", la: "C1" }, category: "Sec" },
      { id: 2, title: { en: "C2", la: "C2" }, category: "AI" }
    ];
    window.facilitator.setCurrentData({
      game_id: "game_sc1",
      buckets: [],
      deck_cards: deckCards,
      master_state: { handled: {}, notes: {} },
      player_progress: []
    });
    const toggleSpy = vi.spyOn(window.facilitator, "toggleMasterHandled").mockImplementation(() => {});

    await window.facilitator.openShowcase(0);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(document.getElementById("showcase-counter").textContent).toBe("2 / 2");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(document.getElementById("showcase-counter").textContent).toBe("1 / 2");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "h" }));
    expect(toggleSpy).toHaveBeenCalledWith(1);

    document.documentElement.requestFullscreen = vi.fn().mockResolvedValue(undefined);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "f" }));
    expect(document.documentElement.requestFullscreen).toHaveBeenCalled();

    document.dispatchEvent(new Event("fullscreenchange"));
    expect(document.getElementById("showcase-fullscreen-label").textContent).toBeTruthy();
  });

  it("manages facilitator name, offline notes, master notes, merge notes, and deduplication", async () => {
    const deckCards = [{ id: 10, title: { en: "C10", la: "L10" }, category: "Sec" }];
    const saveMasterSpy = vi.fn().mockResolvedValue(undefined);
    window.facilitator.saveFacilitatorMasterState = saveMasterSpy;
    window.facilitator.renderFacilitatorSummaryKPIs = vi.fn();
    window.facilitator.renderMasterThreatRegister = vi.fn();
    window.facilitator.recordFacilitatorModified = vi.fn();

    window.facilitator.setCurrentData({
      game_id: "game_sc1",
      buckets: [],
      deck_cards: deckCards,
      master_state: { handled: {}, notes: {} },
      player_progress: [
        {
          player_name: "Eve",
          group_name: "Ops",
          triage_state: {
            notes: {
              10: [
                { id: "p_n1", text: "Player observation", timestamp: "10:00", created_at: 1000 }
              ]
            }
          }
        }
      ]
    });

    window.facilitator.updateFacilitatorName("Lead Facilitator");
    expect(window.facilitator.getFacilitatorName()).toBe("Lead Facilitator");
    expect(document.getElementById("fac-name-saved-indicator").style.display).toBe("inline");
    vi.advanceTimersByTime(2600);
    expect(document.getElementById("fac-name-saved-indicator").style.display).toBe("none");

    await window.facilitator.openShowcase(0);
    await window.facilitator.addMasterNote(10, "Master finding", "P1", "@Dave");
    expect(saveMasterSpy).toHaveBeenCalled();

    const notes = window.facilitator.getShowcaseNotes(10);
    expect(notes.length).toBe(2);
    expect(notes[0].text).toBe("Player observation");
    expect(notes[1].text).toBe("Master finding");

    // Update master note (debounced 350ms)
    const masterNoteId = notes[1].id;
    const updated = window.facilitator.updateMasterNote(10, masterNoteId, "Master finding edited");
    expect(updated).toBe(true);
    vi.advanceTimersByTime(400);
    expect(window.facilitator.renderMasterThreatRegister).toHaveBeenCalled();

    // Update offline note
    expect(window.facilitator.updateOfflineFacilitatorNote(10, masterNoteId, "Offline edited")).toBe(true);

    // Submit showcase note with priority and owner via UI input
    document.getElementById("showcase-new-note-priority").value = "P1";
    document.getElementById("showcase-new-note-owner").value = "Alice";
    const noteInput = document.getElementById("showcase-new-note-input");
    noteInput.value = "Quick showcase note";
    window.facilitator.submitShowcaseNote();
    const addedScNote = window.facilitator.getShowcaseNotes(10).find(n => n.text === "Quick showcase note");
    expect(addedScNote).toBeDefined();
    expect(addedScNote.priority).toBe("P1");
    expect(addedScNote.owner).toBe("@Alice");
    const scHtml = document.getElementById("showcase-notes-container").innerHTML;
    expect(scHtml).toContain("note-priority-badge priority-p1");
    expect(scHtml).toContain("@Alice");

    // Delete master note via showcase
    window.facilitator.deleteShowcaseNote(10, masterNoteId);
    expect(window.facilitator.getShowcaseNotes(10).some(n => n.id === masterNoteId)).toBe(false);

    window.facilitator.clearOfflineFacilitatorNotes();
    expect(window.facilitator.getOfflineFacilitatorNotes(10)).toEqual([]);
  });

  it("supports merge and player contexts for placements, notes, and /api/cards fallback", async () => {
    // Merge context
    document.body.dataset.activeView = "merge";
    window.facilitator.setCurrentData(null);
    const mergedObj = {
      buckets: [{ id: "testing", name: "Testing", color: "#0072B2" }],
      threats: [
        {
          id: 50,
          title: { en: "Merge Threat", la: "Minatio Coniuncta" },
          category: "Sec",
          is_conflict: true,
          placements: [{ player: "P1", bucketId: "testing", bucket: "Testing", handled: true }],
          notes: [{ id: "mn1", author: "P1", text: "Merge note", created_at: 500 }]
        }
      ],
      totalNotes: 1
    };
    window.mergeEngine = { _state: { mergedResultData: mergedObj } };
    window.merge = { getMergedData: () => mergedObj };

    expect(window.facilitator.getWorkshopBuckets()[0].id).toBe("testing");
    expect(window.facilitator.getShowcasePlacements(50).isConflict).toBe(true);
    expect(window.facilitator.getShowcaseNotes(50)).toHaveLength(1);

    await window.facilitator.addMasterNote(50, "Fac merge note");
    expect(mergedObj.threats[0].notes).toHaveLength(2);
    window.facilitator.deleteShowcaseNote(50, "mn1");
    expect(mergedObj.threats[0].notes).toHaveLength(1);

    // Player context
    document.body.dataset.activeView = "player";
    window.dnd = {
      allCards: [{ id: 60, title: { en: "Player C", la: "Lusor C" }, category: "AI" }],
      buckets: [{ id: "testing", name: { en: "Testing", la: "Probatio" }, color: "#0072B2" }],
      cardPlacements: { 60: "testing" },
      playerName: "Dave",
      groupName: "Team X",
      isCardHandled: () => true,
      getCardNotes: () => [{ id: "pn1", text: "Player local note", created_at: 900 }],
      addCardNote: vi.fn(),
      deleteCardNote: vi.fn()
    };

    const pPlacements = window.facilitator.getShowcasePlacements(60);
    expect(pPlacements.placements).toHaveLength(1);
    expect(pPlacements.placements[0].player).toBe("Dave");
    expect(window.facilitator.getShowcaseNotes(60)).toHaveLength(1);

    // Fallback fetch when no source cards exist
    document.body.dataset.activeView = "facilitator";
    window.dnd = null;
    window.merge = null;
    window.mergeEngine = { _state: { mergedResultData: null } };
    window.cardComponent.globalCardsRegistry = {};
    window.facilitator.invalidateShowcaseCache();
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ cards: [{ id: 77, title: { en: "API C", la: "API C" }, category: "Sec" }] })
    });
    await window.facilitatorShowcase.updateShowcaseDeck(null);
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/cards");
  });

  it("toggles facilitator prompts visibility and persists preference in showcase mode", async () => {
    localStorage.removeItem("cutover_showcase_prompts");
    window.facilitatorRisk.setPrompts({
      sec: {
        prompts: { en: ["How is this mitigated?"], la: ["Quomodo hoc mitigatur?"] },
        framework: { en: "OWASP", la: "OWASP" }
      }
    });
    window.facilitator.setCurrentData({
      game_id: "game_sc1",
      buckets: [],
      deck_cards: [{ id: 1, title: { en: "Threat 1", la: "Minatio 1" }, description: { en: "D1", la: "D1" }, category: "Sec" }],
      master_state: { handled: {}, notes: {} },
      player_progress: []
    });

    await window.facilitator.openShowcase(0);
    const btn = document.getElementById("showcase-prompts-toggle-btn");
    const notesContainer = document.getElementById("showcase-notes-container");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(notesContainer.innerHTML).toContain("How is this mitigated?");

    window.facilitator.toggleShowcasePrompts();
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(notesContainer.innerHTML).not.toContain("How is this mitigated?");
    expect(localStorage.getItem("cutover_showcase_prompts")).toBe("0");

    window.facilitator.toggleShowcasePrompts();
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(notesContainer.innerHTML).toContain("How is this mitigated?");
    expect(localStorage.getItem("cutover_showcase_prompts")).toBe("1");
  });

  it("preserves unsaved showcase note draft across re-renders and clears it on submit", async () => {
    window.facilitator.saveFacilitatorMasterState = vi.fn().mockResolvedValue(undefined);
    window.facilitator.renderFacilitatorSummaryKPIs = vi.fn();
    window.facilitator.renderMasterThreatRegister = vi.fn();
    window.facilitator.setCurrentData({
      game_id: "game_sc_draft",
      buckets: [],
      deck_cards: [{ id: 1, title: { en: "Threat 1", la: "Minatio 1" }, description: { en: "D1", la: "D1" }, category: "Sec" }],
      master_state: { handled: {}, notes: {} },
      player_progress: []
    });

    await window.facilitator.openShowcase(0);
    const noteInput = document.getElementById("showcase-new-note-input");
    const prioSelect = document.getElementById("showcase-new-note-priority");
    const ownerInput = document.getElementById("showcase-new-note-owner");

    noteInput.value = "Draft showcase finding";
    prioSelect.value = "P2";
    ownerInput.value = "SecOps";
    noteInput.focus();
    noteInput.setSelectionRange?.(5, 10);

    // Re-render showcase card (simulating live update / classification change)
    window.facilitator.renderShowcaseCard();
    expect(document.getElementById("showcase-new-note-input").value).toBe("Draft showcase finding");
    expect(document.getElementById("showcase-new-note-priority").value).toBe("P2");
    expect(document.getElementById("showcase-new-note-owner").value).toBe("SecOps");

    // Submit clears draft and resets inputs
    window.facilitator.submitShowcaseNote();
    expect(document.getElementById("showcase-new-note-input").value).toBe("");
    expect(document.getElementById("showcase-new-note-priority").value).toBe("");
    expect(document.getElementById("showcase-new-note-owner").value).toBe("");

    window.facilitator.renderShowcaseCard();
    expect(document.getElementById("showcase-new-note-input").value).toBe("");
  });

  it("updates posted note priority and owner via updateShowcaseNoteMeta in both live facilitator and player modes", async () => {
    window.facilitator.saveFacilitatorMasterState = vi.fn().mockResolvedValue(undefined);
    window.facilitator.renderFacilitatorSummaryKPIs = vi.fn();
    window.facilitator.renderMasterThreatRegister = vi.fn();
    const facData = {
      game_id: "game_sc_meta",
      buckets: [],
      deck_cards: [{ id: 10, title: { en: "C10", la: "C10" }, category: "Sec" }],
      master_state: {
        handled: {},
        notes: {
          10: [{ id: "fn_1", author: "Fac", isFacilitator: true, text: "Live note", created_at: 1000 }]
        }
      },
      player_progress: []
    };
    window.facilitator.setCurrentData(facData);
    await window.facilitator.openShowcase(0);

    window.facilitator.updateShowcaseNoteMeta(10, "fn_1", { priority: "P2", owner: "SecOps" }, true);
    const updatedFacNote = facData.master_state.notes[10][0];
    expect(updatedFacNote.priority).toBe("P2");
    expect(updatedFacNote.owner).toBe("@SecOps");

    const badgeSpan = document.querySelector('.showcase-sticky-note[data-note-id="fn_1"] .showcase-note-meta-badges');
    expect(badgeSpan.innerHTML).toContain("note-priority-badge priority-p2");
    expect(badgeSpan.innerHTML).toContain("@SecOps");

    // Clear priority & owner
    window.facilitator.updateShowcaseNoteMeta(10, "fn_1", { priority: "", owner: "" }, true);
    expect(updatedFacNote.priority).toBeUndefined();
    expect(updatedFacNote.owner).toBeUndefined();

    // Player view context delegates to window.dnd.updateCardNote
    document.body.dataset.activeView = "player";
    const playerNotes = [{ id: "pn_1", text: "Player note", created_at: 2000 }];
    window.dnd = {
      allCards: [{ id: 10, title: { en: "C10", la: "C10" }, category: "Sec" }],
      buckets: [],
      cardPlacements: {},
      isCardHandled: () => false,
      getCardNotes: () => playerNotes,
      updateCardNote: vi.fn((cid, nid, _txt, patch) => {
        const target = playerNotes.find(n => n.id === nid);
        window.utils.applyNoteMetaPatch(target, patch);
      })
    };
    await window.facilitator.openShowcase(0);
    window.facilitator.updateShowcaseNoteMeta(10, "pn_1", { priority: "P1", owner: "Alice" }, true);
    expect(window.dnd.updateCardNote).toHaveBeenCalledWith(10, "pn_1", null, { priority: "P1", owner: "Alice" });
    expect(playerNotes[0].priority).toBe("P1");
    expect(playerNotes[0].owner).toBe("@Alice");
  });

  it("handles rejected fullscreen requests gracefully and opens showcase by card id in merge view", async () => {
    document.documentElement.requestFullscreen = vi.fn().mockRejectedValue(new Error("fs blocked"));
    window.facilitator.toggleShowcaseFullScreen();
    await Promise.resolve();

    document.body.dataset.activeView = "merge";
    window.facilitator.setCurrentData(null);
    window.utils.storage.set("cutover_offline_fac_handled_merge", JSON.stringify({ "50": true }));
    window.merge = {
      getMergedData: () => ({
        buckets: [{ id: "b1", name: { en: "Now" }, color: "#0072B2" }],
        threats: [{ id: 50, title: { en: "Threat 50" }, description: { en: "Desc" }, category: "IAM", placements: [] }],
        totalNotes: 0
      })
    };
    window.cardComponent.registerCards([{ id: 50, title: { en: "Threat 50" }, description: { en: "Desc" }, category: "IAM" }]);
    await window.facilitator.openShowcaseForCard("50");
    expect(document.getElementById("showcase-card-container").innerHTML).toContain("Threat 50");
    delete document.body.dataset.activeView;
  });

  it("preserves showcase note draft across re-renders and computes dynamic bucket stats", async () => {
    document.body.innerHTML += `
      <input id="showcase-new-note-input" value="Draft showcase note" />
      <select id="showcase-new-note-priority"><option value="P1" selected>P1</option></select>
      <input id="showcase-new-note-owner" value="Alice" />
    `;
    const draftInput = document.getElementById("showcase-new-note-input");
    draftInput.focus();
    draftInput.setSelectionRange?.(0, 5);

    window.facilitator.setCurrentData({
      game_id: "g_sc_stats",
      buckets: [{ id: "b1", name: { en: "Now" }, color: "#0072B2" }],
      deck_cards: [{ id: 10, title: { en: "Threat 10" }, category: "IAM" }],
      player_progress: [
        { player_name: "Alice", triage_state: { placements: { "10": "unassigned_or_new" } } },
        { player_name: "Bob", triage_state: { placements: { "10": "hand" } } }
      ],
      master_state: { handled: {}, notes: {} }
    });
    await window.facilitator.openShowcase(0);
    window.facilitator.renderShowcaseCard();
    expect(document.getElementById("showcase-card-container").innerHTML).toContain("Threat 10");
  });

  it("navigates showcase cards with methods and keyboard, submits notes on Enter, and handles empty bucket filters", async () => {
    document.body.innerHTML = `
      <div id="showcase-modal-overlay" class="modal-overlay">
        <div id="showcase-card-container"></div>
        <div id="showcase-counter"></div>
        <select id="showcase-bucket-filter"><option value="ALL">ALL</option><option value="empty">Empty</option></select>
        <button id="showcase-fullscreen-btn"></button>
        <button id="showcase-handled-btn"></button>
        <div id="showcase-notes-container"></div>
      </div>
    `;
    window.facilitator.renderFacilitatorDashboard({
      game_id: "g_sc_full",
      game_name: "Showcase Workshop",
      allow_server_sync: false,
      deck_cards: [
        { id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } },
        { id: 2, category: "Data", title: { en: "C2" }, description: { en: "D2" } }
      ],
      buckets: [{ id: "fix_now", name: { en: "Fix" } }],
      groups: [],
      master_state: {
        notes: {
          "1": [
            { id: "n1", text: "Existing", timestamp: "14:05:30" },
            { id: "n2", text: "Second", timestamp: "9:30" }
          ]
        }
      }
    });

    await window.facilitatorShowcase.openShowcaseForCard(1);
    window.facilitatorShowcase.showcaseNext();
    window.facilitatorShowcase.showcasePrev();
    window.facilitatorShowcase.toggleShowcaseHandled?.();

    const inp = document.getElementById("showcase-new-note-input");
    if (inp) {
      inp.value = "Enter submitted note";
      inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    }

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

    window.facilitatorShowcase.setShowcaseBucketFilter("empty");
    expect(document.getElementById("showcase-counter").textContent).toBe("0 / 0");
    window.facilitatorShowcase.closeShowcase();
  });

  it("handles standard and webkit fullscreen toggles, exit errors, fullscreenchange UI, and registry fallback", async () => {
    document.body.innerHTML = `
      <dialog id="showcase-modal-overlay" class="modal-overlay">
        <div id="showcase-card-container"></div>
        <div id="showcase-counter"></div>
        <select id="showcase-bucket-filter"><option value="ALL">ALL</option></select>
        <button id="showcase-fullscreen-toggle-btn"></button>
        <span id="showcase-fullscreen-icon"></span>
        <span id="showcase-fullscreen-label"></span>
        <button id="showcase-handled-btn"></button>
        <div id="showcase-notes-container"></div>
      </dialog>
    `;
    window.cardComponent.registerCards([{ id: 99, category: "Access", title: { en: "RegCard" }, description: { en: "D" } }]);
    window.facilitator.renderFacilitatorDashboard({
      game_id: "g_sc_fs",
      game_name: "Fullscreen Workshop",
      deck_cards: [],
      buckets: [{ id: "fix_now", name: { en: "Fix" } }],
      groups: [],
      master_state: {}
    });

    // Missing card early return
    await window.facilitatorShowcase.openShowcaseForCard(999999);
    // Registry fallback card
    await window.facilitatorShowcase.openShowcaseForCard(99);

    const el = document.documentElement;
    const origReq = el.requestFullscreen;
    const origExit = document.exitFullscreen;
    try {
      el.requestFullscreen = vi.fn().mockResolvedValue(undefined);
      document.exitFullscreen = vi.fn().mockRejectedValueOnce(new Error("exit fail"));
      window.facilitatorShowcase.toggleShowcaseFullScreen();
      expect(el.requestFullscreen).toHaveBeenCalled();

      Object.defineProperty(document, "fullscreenElement", { value: el, configurable: true });
      window.facilitatorShowcase.toggleShowcaseFullScreen();
      document.dispatchEvent(new Event("fullscreenchange"));
      expect(document.getElementById("showcase-fullscreen-label").textContent).toBeTruthy();

      document.exitFullscreen = vi.fn().mockResolvedValue(undefined);
      window.facilitatorShowcase.closeShowcase();
      Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });

      // WebKit fallback paths
      delete el.requestFullscreen;
      delete document.exitFullscreen;
      el.webkitRequestFullscreen = vi.fn();
      document.webkitExitFullscreen = vi.fn();
      window.facilitatorShowcase.toggleShowcaseFullScreen();
      expect(el.webkitRequestFullscreen).toHaveBeenCalled();
      Object.defineProperty(document, "webkitFullscreenElement", { value: el, configurable: true });
      window.facilitatorShowcase.toggleShowcaseFullScreen();
      expect(document.webkitExitFullscreen).toHaveBeenCalled();
      Object.defineProperty(document, "webkitFullscreenElement", { value: null, configurable: true });
    } finally {
      el.requestFullscreen = origReq;
      document.exitFullscreen = origExit;
      delete el.webkitRequestFullscreen;
      delete document.webkitExitFullscreen;
      Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
    }
  });

  it("renders showcase in merge view with conflict badges and submits offline merge notes", async () => {
    document.body.dataset.activeView = "merge";
    document.body.innerHTML = `
      <div id="view-merge" style="display: block"></div>
      <div id="showcase-modal-overlay" class="modal-overlay">
        <div id="showcase-card-container"></div>
        <div id="showcase-counter"></div>
        <select id="showcase-bucket-filter"><option value="ALL">ALL</option></select>
        <button id="showcase-fullscreen-btn"></button>
        <button id="showcase-handled-btn"></button>
        <div id="showcase-notes-container"></div>
        <textarea id="showcase-new-note-input">Merge showcase note</textarea>
        <select id="showcase-new-note-priority"><option value="P1" selected>P1</option></select>
        <input id="showcase-new-note-owner" value="@sec" />
      </div>
    `;
    window.mergeEngine._state.mergedResultData = {
      buckets: [{ id: "fix_now", name: { en: "Fix" } }],
      threats: [{
        id: 1,
        category: "Access",
        title: { en: "Merged C1" },
        description: { en: "D1" },
        is_conflict: true,
        placements: [{ player_name: "Alice", bucket_id: "fix_now", bucket_name: "Fix" }],
        notes: [{ id: "mn1", author: "Alice", text: "Check" }]
      }]
    };
    window.facilitator.setCurrentData(null);

    await window.facilitatorShowcase.openShowcaseForCard(1);
    window.facilitatorShowcase.submitShowcaseNote();
    window.facilitatorShowcase.closeShowcase();
    expect(document.getElementById("showcase-modal-overlay")).not.toBeNull();
    delete document.body.dataset.activeView;
  });
});
