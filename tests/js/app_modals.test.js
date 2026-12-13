import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("app_modals.js unit tests", () => {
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
      "app/static/js/dnd.js",
      "app/static/js/app_modals.js"
    ]);
    window.i18n.setLang("en");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("handles global card lookup, guide/shortcuts/privacy modals, purge, custom threat, and reset dialogs", async () => {
    document.body.innerHTML = `
      <div id="global-lookup-modal-overlay" class="modal-overlay">
        <input id="global-lookup-search" value="Access" />
        <div id="global-lookup-results"></div>
      </div>
      <div id="guide-modal-overlay" class="modal-overlay"></div>
      <div id="shortcuts-modal-overlay" class="modal-overlay"></div>
      <div id="privacy-modal-overlay" class="modal-overlay">
        <div id="privacy-storage-summary"></div>
      </div>
      <div id="custom-threat-modal-overlay" class="modal-overlay">
        <input id="custom-threat-title" value="New Risk" />
        <textarea id="custom-threat-desc">Detailed description for test</textarea>
        <select id="custom-threat-category"><option value="Access">Access</option></select>
        <input id="custom-threat-category-new" value="" />
      </div>
      <div id="confirm-reset-modal-overlay" class="modal-overlay">
        <div id="reset-export-warning"></div>
        <div id="reset-modified-warning"></div>
        <div id="reset-already-exported-info"></div>
        <button id="reset-modal-export-btn"></button>
      </div>
    `;

    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        total_cards: 2,
        cards: [
          { id: 1, category: "Access", title: { en: "Access Threat" }, description: { en: "Desc" } },
          { id: 500, is_custom: true, category: "Access", title: { en: "Custom" }, description: { en: "Desc" } }
        ]
      })
    })));

    await window.appModals.openGlobalCardLookup();
    window.appModals.handleGlobalCardSearch("Access");
    window.appModals.viewCardFromLookup(1);

    window.appModals.openGuideModal();
    window.appModals.openShortcutsModal();
    window.appModals.openPrivacyModal();
    window.appModals.purgeAllBrowserStorage();
    window.appModals.closePrivacyModal();

    window.appModals.openCustomThreatModal();
    window.appModals.populateCustomThreatCategories(["Access"]);
    window.appModals.handleCustomThreatCategorySelect("Access");

    window.appModals.promptResetTriageData("player");
    window.appModals.handleExportBeforeReset();
    window.appModals.executeResetTriageData();

    [
      "card-modal-overlay",
      "showcase-modal-overlay",
      "note-detail-modal-overlay",
      "custom-threat-modal-overlay",
      "timer-custom-modal-overlay",
      "global-lookup-modal-overlay",
      "guide-modal-overlay",
      "unlock-modal-overlay",
      "privacy-modal-overlay",
      "confirm-reset-modal-overlay",
      "app-dialog-modal",
      "unknown-modal-overlay"
    ].forEach(id => window.appModals.closeModal(id));
  });

  it("warns on empty custom threat title and creates custom category cards in player context", () => {
    document.body.innerHTML = `
      <div id="view-player" style="display: block"></div>
      <div id="triage-board"></div>
      <div id="triage-wheel-panel"></div>
      <div id="custom-threat-modal-overlay" class="modal-overlay">
        <input id="custom-threat-title" value="" />
        <select id="custom-threat-category-select">
          <option value="Access" data-canonical="Access">Access</option>
          <option value="__custom__">Custom</option>
        </select>
        <input id="custom-threat-category-custom" value="NewSecCat" />
        <textarea id="custom-threat-desc">Custom threat description</textarea>
        <select id="custom-threat-bucket"><option value="hand">hand</option></select>
      </div>
    `;
    window.dnd.init({
      gameId: "g_ct",
      playerId: "p1",
      cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
      buckets: [{ id: "hand", name: { en: "Hand" } }]
    });

    const beforeLen = window.dnd.allCards.length;
    window.appModals.submitCustomThreat();
    expect(window.dnd.allCards.length).toBe(beforeLen);

    document.getElementById("custom-threat-title").value = "Shadow AI";
    document.getElementById("custom-threat-category-select").value = "__custom__";
    window.appModals.submitCustomThreat();
    expect(window.dnd.allCards.length).toBe(beforeLen + 1);
  });

  it("submits non-custom category custom threat in facilitator context", () => {
    document.body.innerHTML = `
      <dialog id="custom-threat-modal-overlay"></dialog>
      <input id="custom-threat-title" value="Custom Threat" />
      <select id="custom-threat-category-select">
        <option value="Access" data-canonical="Access" selected>Access</option>
      </select>
      <input id="custom-threat-category-custom" value="" />
      <textarea id="custom-threat-desc">Desc</textarea>
      <select id="custom-threat-bucket"><option value="hand" selected>Hand</option></select>
    `;
    const prevFac = window.facilitator;
    const addSpy = vi.fn();
    window.facilitator = { addFacilitatorCustomCard: addSpy };

    window.appModals.openCustomThreatModal("facilitator");
    document.getElementById("custom-threat-title").value = "Custom Threat";
    const catSel = document.getElementById("custom-threat-category-select");
    catSel.innerHTML = `<option value="Access" data-canonical="Access" selected>Access</option>`;
    catSel.value = "Access";
    window.appModals.submitCustomThreat();
    expect(addSpy).toHaveBeenCalled();

    window.facilitator = prevFac;
  });

  it("handles facilitator and merge reset flows and avatar/plain modal closing", () => {
    document.body.innerHTML = `
      <div id="confirm-reset-modal-overlay" class="modal-overlay">
        <div id="reset-export-warning"></div>
        <div id="reset-modified-warning"></div>
        <div id="reset-already-exported-info"></div>
        <button id="reset-modal-export-btn"></button>
      </div>
      <div id="avatar-picker-modal-overlay" class="modal-overlay open"></div>
      <div id="plain-modal" class="modal-overlay open"></div>
    `;
    const prevFac = window.facilitator;
    const prevMerge = window.merge;
    window.facilitator = {
      getData: () => ({ game_id: "g1" }),
      resetMasterState: vi.fn(),
      exportMasterJSON: vi.fn()
    };
    window.merge = {
      getMergedData: () => ({ threats: [] }),
      clearMergedData: vi.fn(),
      exportMergedJSON: vi.fn()
    };

    window.appModals.promptResetTriageData("facilitator");
    window.appModals.handleExportBeforeReset();
    window.appModals.executeResetTriageData();
    expect(window.facilitator.resetMasterState).toHaveBeenCalled();

    window.appModals.promptResetTriageData("merge");
    window.appModals.handleExportBeforeReset();
    window.appModals.executeResetTriageData();
    expect(window.merge.clearMergedData).toHaveBeenCalled();

    window.facilitator = prevFac;
    window.merge = prevMerge;

    window.appModals.closeModal("avatar-picker-modal-overlay");
    window.appModals.closeModal("plain-modal");
  });

  it("populates lookup cache from appPlayer deck and handles full registry fallback without setHtml", async () => {
    const prevAppPlayer = window.appPlayer;
    window.appPlayer = {
      getCurrentGameDeckCards: () => [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }]
    };
    const res1 = await window.appModals.populateLookupCache();
    expect(res1.length).toBeGreaterThanOrEqual(1);
    window.appPlayer = prevAppPlayer;

    document.body.innerHTML = `
      <div id="global-lookup-modal-overlay" class="modal-overlay">
        <input id="global-lookup-search" value="" />
        <div id="global-lookup-results"></div>
      </div>
    `;
    window.cardComponent.registerCards([{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }]);
    window.utils.setCatalogTotalCards(1);
    const prevSetHtml = window.utils.setHtml;
    window.utils.setHtml = null;
    await window.appModals.openGlobalCardLookup();
    window.appModals.openShortcutsModal();
    window.utils.setHtml = prevSetHtml;
  });
});
