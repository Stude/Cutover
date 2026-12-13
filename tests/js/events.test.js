import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("events.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment(["app/static/js/i18n.js", "app/static/js/events.js"]);
    document.body.innerHTML = "";
    document.body.dataset.activeView = "";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("delegates click actions for navigation, theme, lang, timer, modals, showcase, wizard, dnd, and exports", async () => {
    window.app = {
      resumeActiveSession: vi.fn(),
      navigateTo: vi.fn(),
      setTheme: vi.fn(),
      toggleTimerControls: vi.fn(),
      toggleWorkshopTimer: vi.fn(),
      resetWorkshopTimer: vi.fn(),
      adjustCustomTimerMins: vi.fn(),
      adjustCustomTimerSecs: vi.fn(),
      setCustomTimerInputs: vi.fn(),
      openShowcaseMode: vi.fn(),
      closeShowcaseMode: vi.fn(),
      toggleShowcaseFullScreen: vi.fn(),
      returnFromMerge: vi.fn(),
      closeTimerControls: vi.fn()
    };
    vi.spyOn(window.i18n, "setLang");
    window.i18n.setLang("en");
    window.i18n.setLang.mockClear();
    window.timer = {
      openCustomTimerModal: vi.fn(),
      applyCustomTimer: vi.fn()
    };
    window.utils = {
      togglePasswordVisibility: vi.fn(),
      closeAppDialog: vi.fn(),
      copyToClipboard: vi.fn(),
      showToast: vi.fn()
    };
    window.appPlayer = {
      startSandboxDemo: vi.fn(),
      setPlayerStatusFilter: vi.fn(),
      setPlayerCatFilter: vi.fn(),
      openAvatarModal: vi.fn()
    };
    window.appModals = {
      closeModal: vi.fn(),
      openGuideModal: vi.fn(),
      openPrivacyModal: vi.fn(),
      closePrivacyModal: vi.fn(),
      purgeAllBrowserStorage: vi.fn(),
      openCustomThreatModal: vi.fn(),
      promptResetTriageData: vi.fn(),
      executeResetTriageData: vi.fn(),
      handleExportBeforeReset: vi.fn(),
      openGlobalCardLookup: vi.fn(),
      viewCardFromLookup: vi.fn(),
      openShortcutsModal: vi.fn()
    };
    window.wizard = {
      generateStrongPassword: vi.fn(),
      applyWorkshopProfile: vi.fn(),
      selectPresetDeck: vi.fn(),
      removeCategory: vi.fn(),
      addCategory: vi.fn(),
      removeBucket: vi.fn(),
      addBucket: vi.fn(),
      removePlayer: vi.fn(),
      addPlayer: vi.fn(),
      removeGroup: vi.fn(),
      addGroup: vi.fn(),
      selectAllGroupCategories: vi.fn(),
      clearAllGroupCategories: vi.fn(),
      submitCreateGame: vi.fn()
    };
    window.cardComponent = {
      cardModal: {
        open: vi.fn(),
        deleteNote: vi.fn(),
        submitNewNote: vi.fn(),
        prevCard: vi.fn(),
        nextCard: vi.fn(),
        updateContent: vi.fn()
      },
      openEnlargedNoteModal: vi.fn(),
      closeEnlargedNoteModal: vi.fn()
    };
    window.facilitator = {
      promptDeleteGameServer: vi.fn(),
      toggleMasterHandled: vi.fn(),
      getBucketFilter: () => "testing",
      copyAllPlayerLinksFormatted: vi.fn(),
      copyPlayerLink: vi.fn(),
      openPlayerLink: vi.fn(),
      copyTeamsSlackInvitationFormatted: vi.fn(),
      copyFacilitatorRecoveryLink: vi.fn(),
      applyFacilitatorE2eeKey: vi.fn(),
      getGameId: () => "g1",
      openShowcaseForCard: vi.fn(),
      setShowcaseBucketFilter: vi.fn(),
      deleteShowcaseNote: vi.fn(),
      submitShowcaseNote: vi.fn(),
      openShowcase: vi.fn(),
      showcasePrev: vi.fn(),
      showcaseNext: vi.fn(),
      openUnlockModal: vi.fn(),
      lockFacilitatorDashboard: vi.fn(),
      setFacilitatorHostPreference: vi.fn(),
      deleteMasterNote: vi.fn(),
      exportFacilitatorJsonReport: vi.fn(),
      exportFacilitatorMarkdownReport: vi.fn(),
      submitFacilitatorQuickNote: vi.fn(),
      handleFacilitatorThreatSearch: vi.fn(),
      setFacilitatorBucketFilter: vi.fn()
    };
    window.facilitatorRegister = {
      handleFacilitatorThreatSearch: window.facilitator.handleFacilitatorThreatSearch
    };
    window.merge = {
      exportMergedMasterJson: vi.fn(),
      exportMergedMarkdownReport: vi.fn(),
      removeImportedFile: vi.fn(),
      submitMergeQuickNote: vi.fn(),
      clearMergeSearch: vi.fn(),
      handleMergeFilterStatus: vi.fn()
    };
    window.dnd = {
      handleQuickMove: vi.fn(),
      toggleHandled: vi.fn(),
      moveCardOrder: vi.fn(),
      handleWheelNodeClick: vi.fn(),
      closeTriageWheel: vi.fn(),
      setSearchQuery: vi.fn(),
      setViewDensity: vi.fn(),
      exportTriageData: vi.fn(),
      exportMarkdownReport: vi.fn()
    };
    window.print = vi.fn();

    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true
    });

    document.body.innerHTML = `
      <input id="wizard-game-password" value="StrongPass1!" />
      <input id="card-search-input" value="abc" /><span id="filter-clear-btn"></span>
      <input id="fac-threat-search-input" value="def" /><span id="fac-threat-search-clear-btn"></span>
      <input id="merge-threat-search-input" value="ghi" /><span id="merge-threat-search-clear-btn"></span>
    `;

    const actionEntries = [
      ["resume-active-session", {}],
      ["navigate", { arg: "#create" }],
      ["set-theme", { arg: "light" }],
      ["set-lang", { arg: "en" }],
      ["toggle-timer-controls", {}],
      ["toggle-workshop-timer", {}],
      ["reset-workshop-timer", { arg: "10" }],
      ["open-custom-timer-modal", {}],
      ["custom-timer-adjust-mins", { arg: "5" }],
      ["custom-timer-adjust-secs", { arg: "15" }],
      ["custom-timer-preset", { mins: "20", secs: "30" }],
      ["custom-timer-apply", { arg: "true" }],
      ["toggle-password", { target: "wizard-game-password" }],
      ["generate-strong-password", {}],
      ["copy-wizard-password", {}],
      ["start-sandbox-demo", {}],
      ["close-app-dialog", {}],
      ["confirm-app-dialog", {}],
      ["close-modal", { arg: "guide-modal-overlay" }],
      ["open-guide-modal", {}],
      ["open-privacy-modal", {}],
      ["close-privacy-modal", {}],
      ["purge-all-browser-storage", {}],
      ["prompt-delete-game-server", {}],
      ["open-showcase-mode", {}],
      ["open-showcase", {}],
      ["showcase-card", { cardId: "4" }],
      ["open-card-modal", { cardId: "5" }],
      ["facilitator-toggle-master-handled", { cardId: "6" }],
      ["showcase-for-bucket", { bucket: "testing" }],
      ["showcase-for-current-bucket", {}],
      ["showcase-bucket-filter-all", {}],
      ["delete-showcase-note", { cardId: "5", noteId: "n1" }],
      ["submit-showcase-note", {}],
      ["showcase-index", { arg: "2" }],
      ["showcase-prev", {}],
      ["showcase-next", {}],
      ["showcase-close", {}],
      ["showcase-toggle-fullscreen", {}],
      ["showcase-filter-unassigned", {}],
      ["open-unlock-modal", { arg: "g1" }],
      ["copy-all-player-links", {}],
      ["copy-teams-slack-invite", {}],
      ["copy-facilitator-recovery-link", {}],
      ["apply-facilitator-e2ee-key", {}],
      ["copy-player-link", { playerIndex: "0" }],
      ["open-player-link", { playerIndex: "0" }],
      ["apply-workshop-profile", { profile: "quick_45" }],
      ["copy-game-id", { arg: "g1" }],
      ["copy-text", { arg: "hello" }],
      ["lock-facilitator", {}],
      ["return-from-merge", {}],
      ["set-facilitator-host-pref", { arg: "lan" }],
      ["open-custom-threat-modal", { arg: "player" }],
      ["open-enlarged-note-modal", { cardId: "5", noteId: "n1" }],
      ["close-enlarged-note-modal", {}],
      ["delete-note", { noteId: "n1" }],
      ["submit-new-note", {}],
      ["quick-move-bucket", { cardId: "5", bucketId: "testing" }],
      ["card-toggle-handled", { cardId: "5" }],
      ["card-modal-nav", { arg: "prev" }],
      ["card-modal-nav", { arg: "next" }],
      ["select-preset-deck", { presetId: "owasp_llm_top10" }],
      ["remove-category", { idx: "0" }],
      ["add-category", {}],
      ["remove-bucket", { idx: "0" }],
      ["add-bucket", {}],
      ["remove-player", { gidx: "0", pidx: "1" }],
      ["add-player", { gidx: "0" }],
      ["remove-group", { gidx: "0" }],
      ["add-group", {}],
      ["select-all-group-categories", { gidx: "0" }],
      ["clear-all-group-categories", { gidx: "0" }],
      ["prompt-reset-triage", { arg: "player" }],
      ["confirm-reset-triage", {}],
      ["reset-modal-export-first", {}],
      ["export-triage-json", {}],
      ["export-triage-markdown", {}],
      ["export-facilitator-json", {}],
      ["export-facilitator-markdown", {}],
      ["export-merged-json", {}],
      ["export-merged-markdown", {}],
      ["print-facilitator-report", {}],
      ["print-merged-report", {}],
      ["showcase-card-id", { cardId: "8" }],
      ["remove-imported-file", { idx: "0" }],
      ["submit-merge-quick-note", { cardId: "9" }],
      ["submit-facilitator-quick-note", { cardId: "9" }],
      ["dnd-move-order", { cardId: "9", delta: "-1" }],
      ["wheel-node-click", { dockBucket: "testing" }],
      ["close-wheel", {}],
      ["open-global-card-lookup", {}],
      ["lookup-view-card", { cardId: "11" }],
      ["clear-card-search", {}],
      ["clear-threat-search", {}],
      ["clear-merge-search", {}],
      ["merge-filter-status", { arg: "CONFLICT" }],
      ["facilitator-filter-bucket", { arg: "testing" }],
      ["player-filter-status", { arg: "UNHANDLED" }],
      ["player-density", { arg: "compact" }],
      ["avatar-open-modal", {}]
    ];

    for (const [action, ds] of actionEntries) {
      const btn = document.createElement("button");
      btn.dataset.action = action;
      Object.assign(btn.dataset, ds);
      document.body.appendChild(btn);
      btn.click();
    }

    expect(window.app.resumeActiveSession).toHaveBeenCalled();
    expect(window.app.navigateTo).toHaveBeenCalledWith("#create");
    expect(window.app.setTheme).toHaveBeenCalledWith("light", true);
    expect(window.i18n.setLang).toHaveBeenCalledWith("en");
    expect(window.app.resetWorkshopTimer).toHaveBeenCalledWith(10);
    expect(window.timer.applyCustomTimer).toHaveBeenCalledWith(true);
    expect(window.wizard.generateStrongPassword).toHaveBeenCalled();
    expect(window.utils.copyToClipboard).toHaveBeenCalledWith("StrongPass1!", expect.any(String));
    expect(window.facilitator.openShowcaseForCard).toHaveBeenCalledWith("4");
    expect(window.cardComponent.cardModal.open).toHaveBeenCalledWith("5");
    expect(window.dnd.moveCardOrder).toHaveBeenCalledWith("9", -1);
    expect(window.dnd.setViewDensity).toHaveBeenCalledWith("compact");
    expect(window.appPlayer.openAvatarModal).toHaveBeenCalled();
    expect(window.facilitator.copyPlayerLink).toHaveBeenCalledWith(0);
    expect(window.facilitator.openPlayerLink).toHaveBeenCalledWith(0);
    expect(window.print).toHaveBeenCalledTimes(2);
  });

  it("handles dropdown toggle, backdrop close, stopPropagation, submit, change, input, and focusout delegation", () => {
    window.appModals = {
      closeModal: vi.fn(),
      openGuideModal: vi.fn(),
      handleCustomThreatCategorySelect: vi.fn(),
      handleGlobalCardSearch: vi.fn()
    };
    window.appPlayer = { setPlayerCatFilter: vi.fn() };
    window.wizard = {
      submitCreateGame: vi.fn(),
      updateBucketColor: vi.fn(),
      toggleGroupCategoryByIdx: vi.fn(),
      handleCustomDeckFile: vi.fn(),
      updateCategoryName: vi.fn(),
      updateBucketName: vi.fn(),
      updatePlayerName: vi.fn(),
      updateGroupName: vi.fn(),
      updateGroupForcedCards: vi.fn(),
      updatePasswordStrength: vi.fn()
    };
    window.merge = {
      setFacilitatorName: vi.fn(),
      handleMergeThreatSearchInput: vi.fn()
    };
    window.facilitator = {
      updateFacilitatorName: vi.fn(),
      setShowcaseBucketFilter: vi.fn()
    };
    window.facilitatorRegister = {
      handleFacilitatorThreatSearch: vi.fn()
    };
    window.cardComponent = {
      cardModal: { updateNoteText: vi.fn() },
      handleEnlargedNoteInput: vi.fn()
    };
    window.dnd = { handleQuickMove: vi.fn(), setSearchQuery: vi.fn() };

    document.body.innerHTML = `
      <div class="player-info-banner">
        <button id="dd-btn" data-action="dropdown-toggle" data-dropdown-target="dd-menu" aria-expanded="false">Menu</button>
        <div id="dd-menu" class="dropdown-menu" style="display: none;"><button class="dropdown-item">Item</button></div>
      </div>
      <div id="outside-el">Outside</div>
      <div id="guide-modal-overlay" class="modal-overlay" data-backdrop-close="guide-modal-overlay">
        <div id="parent-act" data-action="open-guide-modal"><button id="stop-btn" data-stop-propagation="true">Stop</button></div>
      </div>
      <form id="create-form" data-submit-action="submitCreateGame"></form>
    `;

    // Dropdown open & outside click close
    document.getElementById("dd-btn").click();
    expect(document.getElementById("dd-menu").classList.contains("open")).toBe(true);
    document.getElementById("outside-el").click();
    expect(document.getElementById("dd-menu").classList.contains("open")).toBe(false);

    // Backdrop close
    document.getElementById("guide-modal-overlay").click();
    expect(window.appModals.closeModal).toHaveBeenCalledWith("guide-modal-overlay");

    // stopPropagation prevents parent action
    window.appModals.openGuideModal = vi.fn();
    document.getElementById("stop-btn").click();
    expect(window.appModals.openGuideModal).not.toHaveBeenCalled();

    // Submit form
    document.getElementById("create-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(window.wizard.submitCreateGame).toHaveBeenCalled();

    // Change actions
    const changeCases = [
      ["update-bucket-color", { idx: "1" }, "#ffffff", () => expect(window.wizard.updateBucketColor).toHaveBeenCalledWith(1, "#ffffff")],
      ["toggle-group-category", { gidx: "0", cidx: "2" }, "on", () => expect(window.wizard.toggleGroupCategoryByIdx).toHaveBeenCalled()],
      ["category-filter-change", {}, "AI", () => expect(window.appPlayer.setPlayerCatFilter).toHaveBeenCalled()],
      ["merge-set-fac-name", {}, "Lead Facilitator", () => expect(window.merge.setFacilitatorName).toHaveBeenCalledWith("Lead Facilitator")],
      ["facilitator-update-name", {}, "Maija", () => expect(window.facilitator.updateFacilitatorName).toHaveBeenCalledWith("Maija")],
      ["showcase-bucket-filter", {}, "CONFLICT", () => expect(window.facilitator.setShowcaseBucketFilter).toHaveBeenCalledWith("CONFLICT")],
      ["custom-threat-category-select", {}, "__custom__", () => expect(window.appModals.handleCustomThreatCategorySelect).toHaveBeenCalledWith("__custom__")],
      ["quick-move-select", { cardId: "7" }, "testing", () => expect(window.dnd.handleQuickMove).toHaveBeenCalledWith("7", "testing")]
    ];
    for (const [act, ds, val, assertFn] of changeCases) {
      const inp = document.createElement("input");
      inp.dataset.changeAction = act;
      Object.assign(inp.dataset, ds);
      inp.value = val;
      if (act === "toggle-group-category") {
        inp.type = "checkbox";
        inp.checked = true;
      }
      document.body.appendChild(inp);
      inp.dispatchEvent(new Event("change", { bubbles: true }));
      assertFn();
    }

    // Input & focusout actions
    const inputCases = [
      ["card-search-input", {}, "auth", () => expect(window.dnd.setSearchQuery).toHaveBeenCalledWith("auth")],
      ["fac-threat-search-input", {}, "sql", () => expect(window.facilitatorRegister.handleFacilitatorThreatSearch).toHaveBeenCalledWith("sql")],
      ["merge-threat-search-input", {}, "rag", () => expect(window.merge.handleMergeThreatSearchInput).toHaveBeenCalledWith("rag")],
      ["global-card-search", {}, "ddos", () => expect(window.appModals.handleGlobalCardSearch).toHaveBeenCalledWith("ddos")],
      ["update-category-name", { idx: "0" }, "Sec", () => expect(window.wizard.updateCategoryName).toHaveBeenCalledWith(0, "Sec")],
      ["update-bucket-name", { idx: "0" }, "Test", () => expect(window.wizard.updateBucketName).toHaveBeenCalledWith(0, "Test")],
      ["update-player-name", { gidx: "0", pidx: "0" }, "A", () => expect(window.wizard.updatePlayerName).toHaveBeenCalledWith(0, 0, "A")],
      ["wizard-password-input", {}, "pw", () => expect(window.wizard.updatePasswordStrength).toHaveBeenCalledWith("pw")],
      ["update-group-name", { gidx: "0" }, "Team1", () => expect(window.wizard.updateGroupName).toHaveBeenCalledWith(0, "Team1")],
      ["update-group-forced-cards", { gidx: "0" }, "1,2", () => expect(window.wizard.updateGroupForcedCards).toHaveBeenCalledWith(0, "1,2")],
      ["update-note-text", { noteId: "n5" }, "Edited", () => expect(window.cardComponent.cardModal.updateNoteText).toHaveBeenCalledWith("n5", "Edited")],
      ["enlarged-note-input", {}, "Longer", () => expect(window.cardComponent.handleEnlargedNoteInput).toHaveBeenCalledWith("Longer")]
    ];
    for (const [act, ds, val, assertFn] of inputCases) {
      const inp = document.createElement("input");
      inp.dataset.inputAction = act;
      Object.assign(inp.dataset, ds);
      inp.value = val;
      document.body.appendChild(inp);
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      assertFn();
    }

    const blurInp = document.createElement("input");
    blurInp.dataset.blurAction = "merge-set-fac-name";
    blurInp.value = "Blurred Name";
    document.body.appendChild(blurInp);
    blurInp.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    expect(window.merge.setFacilitatorName).toHaveBeenCalledWith("Blurred Name");
  });

  it("handles Cmd+K, role=button Enter/Space, quick-note Enter, ?, and Escape priority", () => {
    window.appModals = {
      openGlobalCardLookup: vi.fn(),
      openShortcutsModal: vi.fn(),
      openGuideModal: vi.fn(),
      closeModal: vi.fn()
    };
    window.app = { closeTimerControls: vi.fn() };
    window.merge = { submitMergeQuickNote: vi.fn() };
    window.dnd = { isTriageWheelOpen: () => true, closeTriageWheel: vi.fn() };
    window.facilitator = {
      submitFacilitatorQuickNote: vi.fn(),
      submitUnlockGame: vi.fn(),
      applyFacilitatorE2eeKey: vi.fn()
    };

    document.body.innerHTML = `
      <div id="role-btn" role="button" data-action="open-guide-modal" tabindex="0">Guide</div>
      <input id="mq" data-keydown-action="merge-quick-note" data-card-id="1" />
      <input id="fq" data-keydown-action="facilitator-quick-note" data-card-id="2" />
      <input id="uq" data-keydown-action="submit-unlock-on-enter" />
      <input id="eq" data-keydown-action="submit-e2ee-key-on-enter" />
      <div class="nav-timer is-open"></div>
      <div id="guide-modal-overlay" style="display: none;"></div>
    `;

    // Cmd+K
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
    expect(window.appModals.openGlobalCardLookup).toHaveBeenCalled();

    // role="button" Enter
    window.appModals.openGuideModal = vi.fn();
    document.getElementById("role-btn").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(window.appModals.openGuideModal).toHaveBeenCalled();

    // Quick note & unlock Enter shortcuts
    document.getElementById("mq").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(window.merge.submitMergeQuickNote).toHaveBeenCalledWith("1");
    document.getElementById("fq").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(window.facilitator.submitFacilitatorQuickNote).toHaveBeenCalledWith("2");
    document.getElementById("uq").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(window.facilitator.submitUnlockGame).toHaveBeenCalled();
    document.getElementById("eq").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(window.facilitator.applyFacilitatorE2eeKey).toHaveBeenCalled();

    // ? key opens shortcuts modal when not typing
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    expect(window.appModals.openShortcutsModal).toHaveBeenCalled();

    // Escape closes nav-timer first
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(window.app.closeTimerControls).toHaveBeenCalled();
    document.querySelector(".nav-timer").classList.remove("is-open");

    // Next Escape closes triage wheel
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(window.dnd.closeTriageWheel).toHaveBeenCalled();
    window.dnd.isTriageWheelOpen = () => false;

    // Next Escape closes open modal
    const gm = document.getElementById("guide-modal-overlay");
    gm.classList.add("open");
    gm.style.display = "flex";
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(window.appModals.closeModal).toHaveBeenCalledWith("guide-modal-overlay");
  });

  it("delegates facilitator threat search input and clear button visibility/focus", () => {
    const facSearchMock = vi.fn();
    window.facilitatorRegister = { handleFacilitatorThreatSearch: facSearchMock };

    document.body.innerHTML = `
      <div class="filter-search-box facilitator-search-box">
        <input type="text" id="fac-threat-search-input" data-input-action="fac-threat-search-input" value="" />
        <button type="button" id="fac-threat-search-clear-btn" class="filter-clear-btn is-hidden" data-action="clear-threat-search">x</button>
      </div>
    `;

    const inp = document.getElementById("fac-threat-search-input");
    const clearBtn = document.getElementById("fac-threat-search-clear-btn");

    inp.value = "iam";
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    expect(facSearchMock).toHaveBeenCalledWith("iam");
    expect(clearBtn.classList.contains("is-hidden")).toBe(false);
    expect(clearBtn.style.display).toBe("inline-flex");

    inp.value = "   ";
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    expect(facSearchMock).toHaveBeenLastCalledWith("   ");
    expect(clearBtn.classList.contains("is-hidden")).toBe(true);
    expect(clearBtn.style.display).toBe("none");

    inp.value = "iam";
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    clearBtn.click();
    expect(inp.value).toBe("");
    expect(facSearchMock).toHaveBeenLastCalledWith("");
    expect(clearBtn.classList.contains("is-hidden")).toBe(true);
    expect(clearBtn.style.display).toBe("none");
    expect(document.activeElement).toBe(inp);
  });

  it("supports WAI-ARIA role=menu keyboard navigation (ArrowDown/Up, Home/End, Escape, Tab, focusin)", () => {
    document.body.innerHTML = `
      <div class="dropdown-wrapper">
        <button id="menu-trigger" type="button" data-action="dropdown-toggle" data-dropdown-target="aria-menu" aria-haspopup="menu" aria-expanded="false">Menu</button>
        <div id="aria-menu" class="dropdown-menu is-hidden" role="menu" aria-labelledby="menu-trigger">
          <div class="dropdown-item dropdown-item-static">Info badge</div>
          <button id="mi-1" type="button" class="dropdown-item" role="menuitem" tabindex="-1">First</button>
          <button id="mi-2" type="button" class="dropdown-item" role="menuitem" tabindex="-1" disabled>Disabled</button>
          <hr class="dropdown-divider">
          <button id="mi-3" type="button" class="dropdown-item" role="menuitem" tabindex="-1">Last</button>
        </div>
      </div>
      <button id="outside-btn" type="button">Outside</button>
    `;

    const trigger = document.getElementById("menu-trigger");
    const menu = document.getElementById("aria-menu");
    const mi1 = document.getElementById("mi-1");
    const mi3 = document.getElementById("mi-3");
    const outsideBtn = document.getElementById("outside-btn");

    // ArrowDown on closed trigger opens menu and focuses first enabled item (skipping static div)
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(menu.classList.contains("open")).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(mi1);

    // ArrowDown skips disabled mi-2 and lands on mi-3; wraps back to mi-1
    mi1.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(mi3);
    mi3.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(mi1);

    // ArrowUp wraps from mi-1 to mi-3; Home/End jump to ends
    mi1.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(document.activeElement).toBe(mi3);
    mi3.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(document.activeElement).toBe(mi1);
    mi1.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(document.activeElement).toBe(mi3);

    // Escape closes menu and restores focus to trigger
    mi3.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(menu.classList.contains("open")).toBe(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);

    // ArrowUp on closed trigger opens menu and focuses last enabled item
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(menu.classList.contains("open")).toBe(true);
    expect(document.activeElement).toBe(mi3);

    // Tab closes menu
    mi3.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(menu.classList.contains("open")).toBe(false);

    // Keyboard Enter/Space click (detail === 0) opens menu and focuses first item; focusin outside closes it
    trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    expect(menu.classList.contains("open")).toBe(true);
    expect(document.activeElement).toBe(mi1);
    outsideBtn.focus();
    outsideBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(menu.classList.contains("open")).toBe(false);
  });

  it("closes player-info-banner dropdowns on outside click, handles fullscreen Escape, and delegates custom-deck-file and note-owner commits", () => {
    document.body.innerHTML = `
      <div class="player-info-banner has-dropdown-open">
        <button data-action="toggle-dropdown" aria-expanded="true">Menu</button>
        <div class="dropdown-menu open"></div>
      </div>
      <div id="outside-target">Outside</div>
      <input type="file" id="custom-deck-file" data-change-action="custom-deck-file" />
      <input data-change-action="commit-note-owner" data-note-id="n1" value="Alice" />
      <input data-change-action="commit-showcase-note-owner" data-card-id="10" data-note-id="n2" value="Bob" />
    `;
    window.wizard = { handleCustomDeckFile: vi.fn() };
    window.cardComponent.cardModal.updateNoteMeta = vi.fn();
    window.facilitator.updateShowcaseNoteMeta = vi.fn();

    document.getElementById("outside-target").click();
    expect(document.querySelector(".player-info-banner").classList.contains("has-dropdown-open")).toBe(false);

    const fileInput = document.getElementById("custom-deck-file");
    const mockFile = new File(["[]"], "deck.json", { type: "application/json" });
    Object.defineProperty(fileInput, "files", { value: [mockFile], configurable: true });
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    expect(window.wizard.handleCustomDeckFile).toHaveBeenCalledWith(mockFile);

    document.querySelector('[data-change-action="commit-note-owner"]').dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector('[data-change-action="commit-showcase-note-owner"]').dispatchEvent(new Event("change", { bubbles: true }));
    expect(window.cardComponent.cardModal.updateNoteMeta).toHaveBeenCalledWith("n1", { owner: "Alice" }, true);
    expect(window.facilitator.updateShowcaseNoteMeta).toHaveBeenCalledWith("10", "n2", { owner: "Bob" }, true);

    document.body.innerHTML += `<div id="showcase-modal-overlay" class="open" style="display:flex"></div>`;
    Object.defineProperty(document, "fullscreenElement", { value: document.documentElement, configurable: true });
    document.exitFullscreen = vi.fn().mockRejectedValue(new Error("exit failed"));
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.exitFullscreen).toHaveBeenCalled();
    Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
  });

  it("handles copy-wizard-password empty/filled, toggle-password, custom-timer-preset, and navigate fallback", () => {
    document.body.innerHTML = `
      <input id="wizard-game-password" value="" />
      <button id="copy-pw" data-action="copy-wizard-password">Copy</button>
      <button id="tog-pw" data-action="toggle-password" data-arg="wizard-game-password">Toggle</button>
      <button id="preset-tm" data-action="custom-timer-preset">15m</button>
      <button id="nav-hash" data-action="navigate" data-arg="#home">Home</button>
    `;
    const toastSpy = vi.spyOn(window.utils, "showToast");
    const copySpy = vi.spyOn(window.utils, "copyToClipboard").mockImplementation(() => {});
    const visSpy = vi.spyOn(window.utils, "togglePasswordVisibility").mockImplementation(() => {});
    window.app = { setCustomTimerInputs: vi.fn() };

    document.getElementById("copy-pw").click();
    expect(toastSpy).toHaveBeenCalled();

    document.getElementById("wizard-game-password").value = "Secret123!";
    document.getElementById("copy-pw").click();
    expect(copySpy).toHaveBeenCalledWith("Secret123!", expect.any(String));

    document.getElementById("tog-pw").click();
    expect(visSpy).toHaveBeenCalledWith("wizard-game-password", document.getElementById("tog-pw"));

    document.getElementById("preset-tm").click();
    expect(window.app.setCustomTimerInputs).toHaveBeenCalledWith(15, 0);

    document.getElementById("nav-hash").click();
    expect(window.location.hash).toBe("#home");

    toastSpy.mockRestore();
    copySpy.mockRestore();
    visSpy.mockRestore();
  });

  it("delegates modal, note, card-toggle, preset, and wizard list click actions", () => {
    document.body.innerHTML = `
      <button id="a1" data-action="open-custom-threat-modal" data-arg="player"></button>
      <button id="a2" data-action="open-enlarged-note-modal" data-card-id="1" data-note-id="n1"></button>
      <button id="a3" data-action="close-enlarged-note-modal"></button>
      <button id="a4" data-action="delete-master-note" data-card-id="1" data-note-id="n1"></button>
      <button id="a5" data-action="delete-note" data-note-id="n1"></button>
      <button id="a6" data-action="submit-new-note"></button>
      <button id="a7" data-action="quick-move-bucket" data-card-id="1" data-bucket-id="b1"></button>
      <button id="a8" data-action="card-toggle-handled" data-card-id="1"></button>
      <button id="a9" data-action="card-modal-nav" data-arg="prev"></button>
      <button id="a10" data-action="card-modal-nav" data-arg="next"></button>
      <button id="a11" data-action="select-preset-deck" data-preset-id="core"></button>
      <button id="a12" data-action="remove-category" data-idx="0"></button>
      <button id="a13" data-action="add-category"></button>
      <button id="a14" data-action="remove-bucket" data-idx="0"></button>
      <button id="a15" data-action="add-bucket"></button>
    `;
    window.appModals = { openCustomThreatModal: vi.fn(), closeModal: vi.fn() };
    window.cardComponent = {
      openEnlargedNoteModal: vi.fn(),
      cardModal: { deleteNote: vi.fn(), submitNewNote: vi.fn(), updateContent: vi.fn(), prevCard: vi.fn(), nextCard: vi.fn() }
    };
    window.facilitator = { deleteMasterNote: vi.fn(), toggleMasterHandled: vi.fn() };
    window.dnd = { handleQuickMove: vi.fn(), toggleHandled: vi.fn() };
    window.wizard = {
      selectPresetDeck: vi.fn(),
      removeCategory: vi.fn(),
      addCategory: vi.fn(),
      removeBucket: vi.fn(),
      addBucket: vi.fn()
    };

    for (let i = 1; i <= 15; i++) {
      document.getElementById(`a${i}`).click();
    }
    document.body.dataset.activeView = "facilitator";
    document.getElementById("a8").click();
    delete document.body.dataset.activeView;

    expect(window.appModals.openCustomThreatModal).toHaveBeenCalledWith("player");
    expect(window.cardComponent.openEnlargedNoteModal).toHaveBeenCalledWith("1", "n1");
    expect(window.appModals.closeModal).toHaveBeenCalledWith("note-detail-modal-overlay");
    expect(window.facilitator.deleteMasterNote).toHaveBeenCalledWith("1", "n1");
    expect(window.cardComponent.cardModal.deleteNote).toHaveBeenCalledWith("n1");
    expect(window.cardComponent.cardModal.submitNewNote).toHaveBeenCalled();
    expect(window.dnd.handleQuickMove).toHaveBeenCalledWith("1", "b1");
    expect(window.dnd.toggleHandled).toHaveBeenCalledWith("1");
    expect(window.facilitator.toggleMasterHandled).toHaveBeenCalledWith("1");
    expect(window.cardComponent.cardModal.prevCard).toHaveBeenCalled();
    expect(window.cardComponent.cardModal.nextCard).toHaveBeenCalled();
    expect(window.wizard.selectPresetDeck).toHaveBeenCalledWith("core");
    expect(window.wizard.removeCategory).toHaveBeenCalledWith(0);
    expect(window.wizard.addCategory).toHaveBeenCalled();
    expect(window.wizard.removeBucket).toHaveBeenCalledWith(0);
    expect(window.wizard.addBucket).toHaveBeenCalled();
  });

  it("delegates wizard group/player, reset, export, merge, dnd, wheel, lookup, and search-clear click actions", () => {
    document.body.innerHTML = `
      <input id="card-search-input" value="iam" /><button id="filter-clear-btn"></button>
      <input id="fac-threat-search-input" value="sec" /><button id="fac-threat-search-clear-btn"></button>
      <button id="b1" data-action="remove-player" data-gidx="0" data-pidx="1"></button>
      <button id="b2" data-action="add-player" data-gidx="0"></button>
      <button id="b3" data-action="remove-group" data-gidx="0"></button>
      <button id="b4" data-action="add-group"></button>
      <button id="b5" data-action="select-all-group-categories" data-gidx="0"></button>
      <button id="b6" data-action="clear-all-group-categories" data-gidx="0"></button>
      <button id="b7" data-action="prompt-reset-triage" data-arg="player"></button>
      <button id="b8" data-action="confirm-reset-triage"></button>
      <button id="b9" data-action="reset-modal-export-first"></button>
      <button id="b10" data-action="export-triage-json"></button>
      <button id="b11" data-action="export-triage-markdown"></button>
      <button id="b12" data-action="export-facilitator-json"></button>
      <button id="b13" data-action="export-facilitator-markdown"></button>
      <button id="b14" data-action="export-merged-json"></button>
      <button id="b15" data-action="export-merged-markdown"></button>
      <button id="b16" data-action="print-facilitator-report"></button>
      <button id="b17" data-action="remove-imported-file" data-idx="0"></button>
      <button id="b18" data-action="submit-merge-quick-note" data-card-id="1"></button>
      <button id="b19" data-action="submit-facilitator-quick-note" data-card-id="1"></button>
      <button id="b20" data-action="dnd-move-order" data-card-id="1" data-delta="1"></button>
      <button id="b21" data-action="wheel-node-click" data-dock-bucket="now"></button>
      <button id="b22" data-action="close-wheel"></button>
      <button id="b23" data-action="open-global-card-lookup"></button>
      <button id="b24" data-action="lookup-view-card" data-card-id="1"></button>
      <button id="b25" data-action="clear-card-search"></button>
      <button id="b26" data-action="clear-threat-search"></button>
    `;
    window.wizard = {
      removePlayer: vi.fn(),
      addPlayer: vi.fn(),
      removeGroup: vi.fn(),
      addGroup: vi.fn(),
      selectAllGroupCategories: vi.fn(),
      clearAllGroupCategories: vi.fn()
    };
    window.appModals = {
      promptResetTriageData: vi.fn(),
      executeResetTriageData: vi.fn(),
      handleExportBeforeReset: vi.fn(),
      openGlobalCardLookup: vi.fn(),
      viewCardFromLookup: vi.fn()
    };
    window.dnd = {
      exportTriageData: vi.fn(),
      exportMarkdownReport: vi.fn(),
      moveCardOrder: vi.fn(),
      handleWheelNodeClick: vi.fn(),
      closeTriageWheel: vi.fn(),
      setSearchQuery: vi.fn()
    };
    window.facilitator = {
      exportFacilitatorJsonReport: vi.fn(),
      exportFacilitatorMarkdownReport: vi.fn(),
      submitFacilitatorQuickNote: vi.fn(),
      handleFacilitatorThreatSearch: vi.fn()
    };
    window.facilitatorRegister = { handleFacilitatorThreatSearch: vi.fn() };
    window.merge = {
      exportMergedMasterJson: vi.fn(),
      exportMergedMarkdownReport: vi.fn(),
      removeImportedFile: vi.fn(),
      submitMergeQuickNote: vi.fn()
    };
    window.print = vi.fn();

    for (let i = 1; i <= 26; i++) {
      document.getElementById(`b${i}`).click();
    }

    expect(window.wizard.removePlayer).toHaveBeenCalledWith(0, 1);
    expect(window.wizard.addPlayer).toHaveBeenCalledWith(0);
    expect(window.wizard.removeGroup).toHaveBeenCalledWith(0);
    expect(window.wizard.addGroup).toHaveBeenCalled();
    expect(window.wizard.selectAllGroupCategories).toHaveBeenCalledWith(0);
    expect(window.wizard.clearAllGroupCategories).toHaveBeenCalledWith(0);
    expect(window.appModals.promptResetTriageData).toHaveBeenCalledWith("player");
    expect(window.appModals.executeResetTriageData).toHaveBeenCalled();
    expect(window.appModals.handleExportBeforeReset).toHaveBeenCalled();
    expect(window.dnd.exportTriageData).toHaveBeenCalledWith("json");
    expect(window.dnd.exportMarkdownReport).toHaveBeenCalled();
    expect(window.facilitator.exportFacilitatorJsonReport).toHaveBeenCalled();
    expect(window.facilitator.exportFacilitatorMarkdownReport).toHaveBeenCalled();
    expect(window.merge.exportMergedMasterJson).toHaveBeenCalled();
    expect(window.merge.exportMergedMarkdownReport).toHaveBeenCalled();
    expect(window.merge.removeImportedFile).toHaveBeenCalledWith(0);
    expect(window.merge.submitMergeQuickNote).toHaveBeenCalledWith("1");
    expect(window.facilitator.submitFacilitatorQuickNote).toHaveBeenCalledWith("1");
    expect(window.dnd.moveCardOrder).toHaveBeenCalledWith("1", 1);
    expect(window.dnd.handleWheelNodeClick).toHaveBeenCalledWith("now");
    expect(window.dnd.closeTriageWheel).toHaveBeenCalled();
    expect(window.appModals.openGlobalCardLookup).toHaveBeenCalled();
    expect(window.appModals.viewCardFromLookup).toHaveBeenCalledWith("1");
    expect(window.dnd.setSearchQuery).toHaveBeenCalledWith("");
    expect(window.facilitatorRegister.handleFacilitatorThreatSearch).toHaveBeenCalledWith("");
  });

  it("handles dropdown keyboard navigation, outside clicks, backdrop close, and form submit delegations", () => {
    window.wizard = { submitCreateGame: vi.fn() };
    window.facilitator = { submitUnlockGame: vi.fn() };
    window.appModals = {
      submitCustomThreat: vi.fn(),
      openGuideModal: vi.fn(),
      openGlobalCardLookup: vi.fn(),
      openShortcutsModal: vi.fn(),
      closeModal: vi.fn()
    };
    window.app = { closeTimerControls: vi.fn() };
    document.body.innerHTML = `
      <div id="nav-workshop-timer" class="nav-timer is-open"><button id="timer-display" aria-expanded="true"></button></div>
      <div class="dropdown">
        <button id="dd-trig" type="button" data-action="dropdown-toggle" data-dropdown-target="dd-menu" aria-expanded="false">Menu</button>
        <div id="dd-menu" class="dropdown-menu">
          <button type="button" class="dropdown-item">Item 1</button>
          <button type="button" class="dropdown-item">Item 2</button>
        </div>
      </div>
      <div role="button" data-action="open-guide-modal" tabindex="0">Guide</div>
      <div id="custom-backdrop" data-backdrop-close="custom-backdrop" class="open"></div>
      <form data-submit-action="submitCreateGame"></form>
      <form data-submit-action="submitUnlockGame"></form>
      <form data-submit-action="submitCustomThreat"></form>
    `;

    const trig = document.getElementById("dd-trig");
    const menu = document.getElementById("dd-menu");
    trig.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(menu.classList.contains("open")).toBe(true);
    trig.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));

    const item = menu.querySelector(".dropdown-item");
    item.focus();
    ["ArrowDown", "ArrowUp", "End", "Home", "Tab", "Escape"].forEach(key => {
      item.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    expect(menu.classList.contains("open")).toBe(false);

    trig.click();
    expect(trig.getAttribute("aria-expanded")).toBe("true");
    document.body.click();
    expect(trig.getAttribute("aria-expanded")).toBe("false");

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
    expect(window.appModals.openGlobalCardLookup).toHaveBeenCalled();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }));
    expect(window.appModals.openShortcutsModal).toHaveBeenCalled();

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(window.app.closeTimerControls).toHaveBeenCalled();

    document.querySelector('[role="button"]').dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(window.appModals.openGuideModal).toHaveBeenCalled();

    document.getElementById("custom-backdrop").click();
    expect(window.appModals.closeModal).toHaveBeenCalledWith("custom-backdrop");

    document.querySelectorAll("form").forEach(f => f.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(window.wizard.submitCreateGame).toHaveBeenCalled();
    expect(window.facilitator.submitUnlockGame).toHaveBeenCalled();
    expect(window.appModals.submitCustomThreat).toHaveBeenCalled();
  });

  it("delegates input, change, blur, and keydown actions across search, wizard, and note editors", () => {
    window.dnd = { setSearchQuery: vi.fn(), toggleHandled: vi.fn() };
    window.facilitator = {
      handleFacilitatorThreatSearch: vi.fn(),
      updateFacilitatorName: vi.fn(),
      updateMasterNote: vi.fn(),
      updateShowcaseNoteMeta: vi.fn(),
      submitFacilitatorQuickNote: vi.fn(),
      toggleMasterHandled: vi.fn()
    };
    window.facilitatorRegister = { handleFacilitatorThreatSearch: vi.fn() };
    window.merge = { handleMergeThreatSearchInput: vi.fn(), setFacilitatorName: vi.fn() };
    window.appModals = { handleGlobalCardSearch: vi.fn(), closeModal: vi.fn() };
    window.wizard = {
      updateCategoryName: vi.fn(),
      updateBucketName: vi.fn(),
      updatePlayerName: vi.fn(),
      validateFieldOnInput: vi.fn(),
      updatePasswordStrength: vi.fn(),
      updateGroupName: vi.fn(),
      updateGroupForcedCards: vi.fn(),
      validateFieldOnBlur: vi.fn(),
      validateGroupNameOnBlur: vi.fn(),
      handleCustomDeckFile: vi.fn()
    };
    window.cardComponent = {
      cardModal: { updateNoteText: vi.fn(), updateNoteMeta: vi.fn() },
      handleEnlargedNoteInput: vi.fn()
    };
    vi.spyOn(window.i18n, "setLang").mockImplementation(() => {});

    document.body.innerHTML = `
      <div id="filter-clear-btn"></div>
      <div id="fac-threat-search-clear-btn"></div>
      <div id="merge-threat-search-clear-btn"></div>
      <select data-change-action="set-lang-select"><option value="en">EN</option></select>
      <input id="ev-custom-deck-file" type="file" data-change-action="custom-deck-file" />
      <select data-change-action="update-note-priority" data-card-id="1" data-note-id="n1"><option value="P1">P1</option></select>
      <select data-change-action="update-showcase-note-priority" data-card-id="1" data-note-id="n1"><option value="P2">P2</option></select>
      <input data-input-action="card-search-input" value="x" />
      <input data-input-action="fac-threat-search-input" value="x" />
      <input data-input-action="merge-threat-search-input" value="x" />
      <input data-input-action="global-card-search" value="x" />
      <input data-input-action="update-category-name" data-idx="0" value="Cat" />
      <input data-input-action="update-bucket-name" data-idx="0" value="Bkt" />
      <input data-input-action="update-player-name" data-gidx="0" data-pidx="0" value="Alice" />
      <input data-input-action="wizard-name-input" value="Workshop" />
      <input data-input-action="wizard-password-input" value="Pass123!" />
      <input data-input-action="update-group-name" data-gidx="0" value="Team A" />
      <input data-input-action="update-group-forced-cards" data-gidx="0" value="1,2" />
      <input data-input-action="update-note-text" data-note-id="n1" value="txt" />
      <input data-input-action="update-note-owner" data-note-id="n1" value="@alice" />
      <input data-input-action="update-showcase-note-owner" data-card-id="1" data-note-id="n1" value="@alice" />
      <input data-input-action="enlarged-note-input" value="hello" />
      <input data-blur-action="merge-set-fac-name" value="Facilitator" />
      <input data-blur-action="facilitator-update-name" value="Facilitator" />
      <input data-blur-action="wizard-validate-field" value="Workshop" />
      <input data-blur-action="wizard-validate-group-name" data-gidx="0" value="Team A" />
      <input data-blur-action="commit-note-owner" data-card-id="1" data-note-id="n1" value="@bob" />
      <input data-blur-action="commit-showcase-note-owner" data-card-id="1" data-note-id="n1" value="@bob" />
      <div id="ev-enter" data-keydown-action="facilitator-quick-note" data-card-id="1" tabindex="0"></div>
    `;

    const fileInp = document.getElementById("ev-custom-deck-file");
    Object.defineProperty(fileInp, "files", { value: [new File(["[]"], "deck.json")], configurable: true });
    document.querySelectorAll("[data-change-action]").forEach(el => el.dispatchEvent(new Event("change", { bubbles: true })));
    document.querySelectorAll("[data-input-action]").forEach(el => el.dispatchEvent(new Event("input", { bubbles: true })));
    document.querySelectorAll("[data-blur-action]").forEach(el => el.dispatchEvent(new Event("focusout", { bubbles: true })));
    document.getElementById("ev-enter").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    expect(document.getElementById("filter-clear-btn").style.display).toBe("inline-flex");
    expect(window.wizard.handleCustomDeckFile).toHaveBeenCalled();
    expect(window.facilitator.submitFacilitatorQuickNote).toHaveBeenCalledWith("1");
    expect(window.cardComponent.handleEnlargedNoteInput).toHaveBeenCalledWith("hello");
  });

  it("handles Escape for inline textarea blur, fullscreen exit, and fallback closing without app/appModals", () => {
    document.body.innerHTML = `
      <div id="showcase-modal-overlay" class="modal-overlay open">
        <textarea id="sc-ta"></textarea>
      </div>
      <div id="m-parent" class="modal-overlay open">
        <button id="close-parent-btn" type="button" data-action="close-modal" data-arg="m-parent"></button>
      </div>
      <button id="nav-fallback-btn" type="button" data-action="navigate" data-arg="#home"></button>
    `;
    const ta = document.getElementById("sc-ta");
    ta.focus();
    const blurSpy = vi.spyOn(ta, "blur");
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(blurSpy).toHaveBeenCalled();

    Object.defineProperty(document, "fullscreenElement", { value: document.documentElement, configurable: true });
    document.exitFullscreen = vi.fn().mockResolvedValue(undefined);
    try {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(document.exitFullscreen).toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
    }

    window.appModals = null;
    window.app = null;
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.getElementById("showcase-modal-overlay").classList.contains("open")).toBe(false);

    document.getElementById("close-parent-btn").click();
    expect(document.getElementById("m-parent").classList.contains("open")).toBe(false);

    expect(() => document.getElementById("nav-fallback-btn").click()).not.toThrow();
    expect(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true }))).not.toThrow();
  });

  it("handles fallback delegation for showcase controls, note close, threat search clear, dropdown toggle, and password copy", () => {
    const origClipboard = navigator.clipboard;
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: writeTextMock },
      configurable: true
    });
    window.app = {};
    window.appModals = null;
    window.utils = {};
    window.facilitatorRegister = null;
    window.facilitator = {
      toggleShowcasePrompts: vi.fn(),
      toggleShowcaseFullScreen: vi.fn(),
      handleFacilitatorThreatSearch: vi.fn()
    };
    window.cardComponent = { closeEnlargedNoteModal: vi.fn() };

    document.body.innerHTML = `
      <input id="wizard-game-password" value="SecretPass123!" />
      <input id="fac-threat-search-input" value="risk" />
      <button id="fac-threat-search-clear-btn"></button>
      <div class="player-info-banner has-dropdown-open">
        <button id="dd-open-btn" type="button" data-action="dropdown-toggle" data-dropdown-target="dd-open-menu" aria-expanded="true">Open</button>
        <div id="dd-open-menu" class="dropdown-menu open"></div>
      </div>
      <button id="dd-no-target" type="button" data-action="dropdown-toggle"></button>
      <button id="dd-missing-target" type="button" data-action="dropdown-toggle" data-dropdown-target="does-not-exist"></button>
      <button id="btn-prompts" type="button" data-action="showcase-toggle-prompts"></button>
      <button id="btn-fs" type="button" data-action="showcase-toggle-fullscreen"></button>
      <button id="btn-close-note" type="button" data-action="close-enlarged-note-modal"></button>
      <button id="btn-clear-search" type="button" data-action="clear-threat-search"></button>
      <button id="btn-copy-pw" type="button" data-action="copy-wizard-password"></button>
    `;
    try {
      document.getElementById("dd-no-target").click();
      document.getElementById("dd-missing-target").click();
      document.getElementById("dd-open-btn").click();
      expect(document.getElementById("dd-open-menu").classList.contains("open")).toBe(false);

      document.getElementById("dd-open-menu").classList.add("open");
      document.querySelector(".player-info-banner").classList.add("has-dropdown-open");
      document.body.click();
      expect(document.querySelector(".player-info-banner").classList.contains("has-dropdown-open")).toBe(false);

      document.getElementById("btn-prompts").click();
      expect(window.facilitator.toggleShowcasePrompts).toHaveBeenCalled();

      document.getElementById("btn-fs").click();
      expect(window.facilitator.toggleShowcaseFullScreen).toHaveBeenCalled();

      document.getElementById("btn-close-note").click();
      expect(window.cardComponent.closeEnlargedNoteModal).toHaveBeenCalled();

      document.getElementById("btn-clear-search").click();
      expect(window.facilitator.handleFacilitatorThreatSearch).toHaveBeenCalledWith("");

      document.getElementById("btn-copy-pw").click();
      expect(writeTextMock).toHaveBeenCalledWith("SecretPass123!");
    } finally {
      Object.defineProperty(navigator, "clipboard", { value: origClipboard, configurable: true });
    }
  });
});
