import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("app.js unit tests", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.scrollTo = vi.fn();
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
      "app/static/js/wizard_presets.js",
      "app/static/js/wizard_form.js",
      "app/static/js/wizard.js",
      "app/static/js/merge_engine.js",
      "app/static/js/merge.js",
      "app/static/js/app_modals.js",
      "app/static/js/app_player.js",
      "app/static/js/app.js"
    ]);
    window.i18n.setLang("en");
    window.appPlayer.setCurrentGameDeckCards(null);
    window.cardComponent.globalCardsRegistry = {};

    document.body.innerHTML = `
      <meta id="meta-theme-color" content="#0b0c10" />
      <div id="toast-container"></div>
      <nav>
        <div id="nav-workshop-timer" class="nav-timer" style="display: none;">
          <button id="timer-display">15:00</button>
        </div>
        <button id="nav-btn-merge" style="display: none;"></button>
        <button id="nav-btn-showcase" style="display: none;"></button>
        <button id="theme-btn-auto"></button>
        <button id="theme-btn-dark"></button>
        <button id="theme-btn-light"></button>
      </nav>
      <div id="hero-resume-container" style="display: none;"></div>
      <section id="view-home" class="view-section" style="display: none;"></section>
      <section id="view-create" class="view-section" style="display: none;"></section>
      <section id="view-merge" class="view-section" style="display: none;">
        <button id="btn-merge-back"></button>
        <div id="merge-drop-zone"></div>
        <div id="merge-files-list"></div>
      </section>
      <section id="view-player" class="view-section" style="display: none;">
        <span id="player-name-display"></span>
        <span id="player-group-display"></span>
        <span id="player-avatar-badge"></span>
        <span id="player-sync-status"></span>
        <select id="category-filter-select"></select>
        <button class="filter-status-btn" data-status="ALL"></button>
        <button class="filter-status-btn" data-status="UNHANDLED"></button>
        <div id="player-buckets-board"></div>
        <div id="unassigned-cards"></div>
      </section>
      <section id="view-facilitator" class="view-section" style="display: none;">
        <h1 id="fac-game-name"></h1>
        <span id="fac-game-id-text"></span>
        <div id="fac-welcome-instruction"></div>
        <div id="fac-e2ee-recovery-banner" style="display: none;"></div>
        <div id="fac-summary-kpis"></div>
        <div id="fac-risk-summary-container"></div>
        <div id="fac-player-links-list"></div>
        <div id="fac-master-threats-container"></div>
      </section>
      <div id="global-lookup-modal-overlay" style="display: none;">
        <input id="global-card-search-input" />
        <div id="global-card-search-results"></div>
      </div>
      <div id="guide-modal-overlay" style="display: none;">
        <div id="guide-shortcuts-section"></div>
      </div>
      <div id="privacy-modal-overlay" style="display: none;"></div>
      <div id="custom-threat-modal-overlay" style="display: none;">
        <input id="custom-threat-title" />
        <textarea id="custom-threat-desc"></textarea>
        <select id="custom-threat-category-select"></select>
        <input id="custom-threat-category-custom" style="display: none;" />
        <div id="custom-threat-bucket-group"><select id="custom-threat-bucket"></select></div>
      </div>
      <div id="confirm-reset-modal-overlay" style="display: none;">
        <div id="reset-export-warning"></div>
        <div id="reset-modified-warning"></div>
        <div id="reset-already-exported-info"></div>
        <button id="reset-modal-export-btn"></button>
      </div>
      <div id="unlock-modal-overlay" style="display: none;">
        <input id="unlock-game-id-hidden" />
        <div id="unlock-game-id-group"><input id="unlock-game-id-input" /></div>
        <input id="unlock-password-input" />
      </div>
      <input id="custom-timer-mins" />
      <input id="custom-timer-secs" />
    `;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
  });

  it("handles view switching, navbar visibility, session resume, and merge back navigation", async () => {
    window.app.showView("home");
    expect(document.getElementById("view-home").style.display).toBe("block");
    expect(document.body.dataset.activeView).toBe("home");
    expect(window.app.getActiveView()).toBe("home");

    window.app.showView("facilitator");
    expect(document.body.dataset.activeView).toBe("facilitator");
    expect(window.app.getActiveView()).toBe("facilitator");

    window.app.showView("player");
    expect(document.body.dataset.activeView).toBe("player");
    expect(window.app.getActiveView()).toBe("player");

    window.app.showView("create");
    expect(document.body.dataset.activeView).toBe("create");

    // Resume session
    sessionStorage.setItem("last_active_player_hash", "#player:g_res");
    window.app.updateHeroResumeSession();
    expect(document.getElementById("hero-resume-container").style.display).toBe("block");
    window.app.resumeActiveSession();
    expect(window.location.hash).toBe("#player:g_res");

    sessionStorage.removeItem("last_active_player_hash");
    sessionStorage.setItem("last_active_facilitator_game_id", "g_fac");
    window.app.resumeActiveSession();
    expect(window.location.hash).toBe("#facilitator:g_fac");

    // Merge routing requires active facilitator session
    window.location.hash = "#merge";
    await window.app.handleRoute();
    expect(window.app.getActiveView()).toBe("home");

    // Merge routing and back button with active facilitator session
    sessionStorage.setItem("last_active_game_id", "g_fac");
    sessionStorage.setItem("master_token_g_fac", "tok_fac");
    window.location.hash = "#merge";
    await window.app.handleRoute();
    expect(window.app.getActiveView()).toBe("merge");
    expect(document.getElementById("btn-merge-back").textContent).toContain("Back to Game");

    window.app.returnFromMerge();
    expect(window.location.hash).toBe("#facilitator:g_fac");

    // Create routing & sandbox demo routing
    window.location.hash = "#create";
    await window.app.handleRoute();
    expect(window.app.getActiveView()).toBe("create");

    globalThis.fetch = vi.fn().mockRejectedValue(new Error("Offline"));
    window.location.hash = "#sandbox";
    await window.app.handleRoute();
    expect(window.app.getActiveView()).toBe("player");
    expect(document.getElementById("player-name-display").textContent).toContain("Demo");
  });

  it("handles missing player token, player/facilitator path routes, and theme switching", async () => {
    window.location.hash = "#player:g_missing_tok";
    await window.app.handleRoute();
    expect(window.app.getActiveView()).toBe("home");

    // loadPlayerView surfaces 503 storage_unavailable error_code via getApiErrorMessage
    const toastSpy = vi.spyOn(window.utils, "showToast");
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ error_code: "storage_unavailable", error: "Storage unavailable" })
    });
    await window.appPlayer.loadPlayerView("g_503", "tok_503");
    expect(toastSpy).toHaveBeenCalledWith(window.i18n.t("error_api_storage_unavailable"), "error");
    toastSpy.mockRestore();

    // Theme switching (auto / dark / light)
    window.app.setTheme("light", true);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem("cutover_theme")).toBe("light");
    expect(document.getElementById("meta-theme-color").content).toBe("#f8fafc");

    window.app.setTheme("dark", true);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.getElementById("meta-theme-color").content).toBe("#0b0c10");

    window.app.setTheme("auto", true);
    expect(localStorage.getItem("cutover_theme")).toBe("auto");
    window.app.initTheme();
  });

  it("manages player filters, avatar picker, global card lookup, and modals", async () => {
    const cards = [
      { id: 1, title: { en: "Encryption", la: "Cryptographia" }, description: { en: "TLS", la: "TLS" }, category: "Security, Identity & IAM" },
      { id: 2, title: { en: "AI Threat", la: "Periculum AI" }, description: { en: "RAG", la: "RAG" }, category: "Deep AI & Autonomy" }
    ];
    window.dnd.init("g_flt", "tok_flt", cards, [{ id: "testing", name: "Testing" }]);
    window.appPlayer.renderCategoryFilterPills(cards);

    const sel = document.getElementById("category-filter-select");
    expect(sel.options.length).toBeGreaterThanOrEqual(3);

    window.appPlayer.setPlayerCatFilter("Deep AI & Autonomy");
    expect(sel.value).toBe("Deep AI & Autonomy");

    const unhandledBtn = document.querySelector('.filter-status-btn[data-status="UNHANDLED"]');
    window.appPlayer.setPlayerStatusFilter("UNHANDLED", unhandledBtn);
    expect(unhandledBtn.classList.contains("active")).toBe(true);

    // Global card lookup
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ cards })
    });
    await window.appModals.openGlobalCardLookup();
    expect(document.getElementById("global-lookup-modal-overlay").classList.contains("open")).toBe(true);
    expect(document.getElementById("global-card-search-results").innerHTML).toContain("Encryption");

    window.appModals.handleGlobalCardSearch("RAG");
    expect(document.getElementById("global-card-search-results").innerHTML).toContain("AI Threat");
    expect(document.getElementById("global-card-search-results").innerHTML).not.toContain("Encryption");

    window.appModals.handleGlobalCardSearch("nonexistent_xyz");
    expect(document.getElementById("global-card-search-results").innerHTML).toContain("No matching cards found.");

    window.appModals.viewCardFromLookup(1);
    expect(document.getElementById("global-lookup-modal-overlay").classList.contains("open")).toBe(false);

    // Guide, shortcuts, privacy, and purge storage
    window.appModals.openShortcutsModal();
    expect(document.getElementById("guide-modal-overlay").classList.contains("open")).toBe(true);
    window.appModals.closeModal("guide-modal-overlay");
    expect(document.getElementById("guide-modal-overlay").classList.contains("open")).toBe(false);

    localStorage.setItem("cutover_test_key", "123");
    window.appModals.openPrivacyModal();
    expect(document.getElementById("privacy-modal-overlay").classList.contains("open")).toBe(true);
    window.appModals.purgeAllBrowserStorage();
    expect(localStorage.getItem("cutover_test_key")).toBeNull();
    expect(document.getElementById("privacy-modal-overlay").classList.contains("open")).toBe(false);
  });

  it("manages timer popover controls, custom threat modal, and reset triage confirmation flow", () => {
    // Timer popover & inputs
    window.app.toggleTimerControls();
    expect(document.getElementById("nav-workshop-timer").classList.contains("is-open")).toBe(true);
    window.app.closeTimerControls();
    expect(document.getElementById("nav-workshop-timer").classList.contains("is-open")).toBe(false);
    window.app.setCustomTimerInputs(12, 5);
    expect(document.getElementById("custom-timer-mins").value).toBe("12");
    expect(document.getElementById("custom-timer-secs").value).toBe("05");

    // Custom Threat Modal
    window.dnd.init("g_ct", "tok_ct", [{ id: 1, title: "C1", category: "Sec" }], [{ id: "testing", name: "Testing" }]);
    window.appModals.openCustomThreatModal("player");
    expect(document.getElementById("custom-threat-modal-overlay").classList.contains("open")).toBe(true);

    // Empty title warns
    window.appModals.submitCustomThreat();
    expect(document.getElementById("custom-threat-modal-overlay").classList.contains("open")).toBe(true);

    // Custom category + valid title adds card and closes
    window.appModals.handleCustomThreatCategorySelect("__custom__");
    expect(document.getElementById("custom-threat-category-custom").style.display).toBe("block");
    document.getElementById("custom-threat-category-select").value = "__custom__";
    document.getElementById("custom-threat-category-custom").value = "Quantum Security";
    document.getElementById("custom-threat-title").value = "Custom Quantum Threat";
    document.getElementById("custom-threat-desc").value = "Harvest now decrypt later";
    window.appModals.submitCustomThreat();
    expect(document.getElementById("custom-threat-modal-overlay").classList.contains("open")).toBe(false);
    expect(window.dnd.allCards.some(c => c.title.en === "Custom Quantum Threat")).toBe(true);

    // Reset Triage Modal across states (not_exported, modified, exported)
    window.appModals.promptResetTriageData("player");
    expect(document.getElementById("reset-export-warning").style.display).toBe("flex");

    vi.spyOn(window.dnd, "exportMarkdownReport").mockImplementation(() => {});
    window.appModals.handleExportBeforeReset();
    expect(document.getElementById("reset-already-exported-info").style.display).toBe("block");

    window.appModals.executeResetTriageData();
    expect(document.getElementById("confirm-reset-modal-overlay").classList.contains("open")).toBe(false);

    // Language switch event updates open modals & pills
    window.i18n.setLang("la");
    expect(document.getElementById("category-filter-select").innerHTML).toContain("Omnes");
    window.i18n.setLang("en");
    expect(document.getElementById("category-filter-select").innerHTML).toContain("All");
  });

  it("shows only one toast and unlocks timer in sandbox demo mode", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ id: 1, title: { en: "Card 1", la: "Charta 1" }, category: { en: "Security", la: "Securitas" } }]
    });
    const timerControls = document.createElement("div");
    timerControls.id = "timer-controls-buttons";
    timerControls.style.display = "none";
    document.body.appendChild(timerControls);

    const playerNotice = document.createElement("div");
    playerNotice.id = "timer-player-notice";
    playerNotice.style.display = "block";
    document.body.appendChild(playerNotice);

    await window.appPlayer.startSandboxDemo();
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await new Promise(resolve => setTimeout(resolve, 10));

    const toasts = document.querySelectorAll("#toast-container .toast");
    expect(toasts.length).toBe(1);
    expect(timerControls.style.display).toBe("flex");
    expect(playerNotice.style.display).toBe("none");

    window.timer.resetTimer(5);
    window.timer.toggleTimer();
    expect(window.timer.isTimerRunning()).toBe(true);
    window.timer.toggleTimer();
  });

  it("purgeAllBrowserStorage leaves localStorage empty and triggers zero fetch calls", () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;
    localStorage.setItem("cutover_view_density", "compact");
    localStorage.setItem("cutover_fac_local_state_g1", "{}");
    window.dnd.init("g1", "tok1", [{ id: 1, title: "C1", category: "Sec" }], [{ id: "testing", name: "Testing" }]);
    window.facilitator.setCurrentData({
      game_id: "g1",
      allow_server_sync: true,
      player_links: [],
      player_progress: [],
      master_state: { handled: {}, notes: {}, custom_cards: [] }
    });

    window.utils.storage.set("cutover_in_mem_test_key", "secret_val");
    window.appModals.purgeAllBrowserStorage();
    expect(localStorage.length).toBe(0);
    expect(window.utils.storage._inMemoryLocal).toEqual({});
    expect(window.dnd.playerToken).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("opens showcase mode and formats custom timer inputs for single- and double-digit seconds", async () => {
    document.body.innerHTML = `
      <div id="view-facilitator"></div>
      <div id="view-showcase" class="hidden"></div>
      <input id="custom-timer-mins" value="" />
      <input id="custom-timer-secs" value="" />
      <button id="btn-set-custom-timer"></button>
      <div id="custom-timer-popover" class="open"></div>
    `;
    window.facilitator.openShowcase = vi.fn().mockResolvedValue(undefined);
    await window.app.openShowcaseMode(2);
    expect(window.facilitator.openShowcase).toHaveBeenCalled();

    window.app.setCustomTimerInputs(1, 5);
    expect(document.getElementById("custom-timer-mins").value).toBe("1");
    expect(document.getElementById("custom-timer-secs").value).toBe("05");

    window.app.setCustomTimerInputs(1, 15);
    expect(document.getElementById("custom-timer-mins").value).toBe("1");
    expect(document.getElementById("custom-timer-secs").value).toBe("15");
  });

  it("populates custom threat categories from standard and registered custom categories", () => {
    document.body.innerHTML = `<select id="custom-threat-category-select"></select>`;
    window.cardComponent.registerCards([
      { id: 901, title: "Custom Threat", category: { en: "Quantum Risk", la: "Periculum Quanticum" } }
    ]);

    window.appModals.populateCustomThreatCategories("__custom__");
    const sel = document.getElementById("custom-threat-category-select");
    expect(sel.value).toBe("__custom__");
    expect(sel.innerHTML).toContain("Quantum Risk");

    window.appModals.populateCustomThreatCategories("Quantum Risk");
    expect(sel.value).toBe("Quantum Risk");

    window.appModals.populateCustomThreatCategories();
    expect(sel.value).toBeTruthy();
  });

  it("handles resumeActiveSession, getActiveGameId fallback chain, returnFromMerge, and updateMergeBackButton", () => {
    document.body.innerHTML = `<button id="btn-merge-back"></button>`;
    window.facilitator = { getGameId: () => "", loadFacilitatorView: vi.fn() };
    window.dnd = { gameId: "g_from_dnd" };
    sessionStorage.clear();

    window.dispatchEvent(new Event("languageChanged"));
    expect(document.getElementById("btn-merge-back").dataset.i18n).toBe("nav_back_to_game_btn");

    window.dnd = null;
    window.dispatchEvent(new Event("languageChanged"));
    expect(document.getElementById("btn-merge-back").dataset.i18n).toBe("nav_back_to_home_btn");
    window.app.returnFromMerge();
    expect(window.location.hash).toBe("#home");

    sessionStorage.setItem("last_active_facilitator_game_id", "g_sess_fac");
    window.app.resumeActiveSession();
    expect(window.location.hash).toBe("#facilitator:g_sess_fac");

    sessionStorage.setItem("last_active_player_hash", "#player:g_sess_p:tok");
    window.app.resumeActiveSession();
    expect(window.location.hash).toBe("#player:g_sess_p:tok");
  });

  it("manages workshop timer controls, custom minute adjustment, and merge view navigation", () => {
    document.body.innerHTML = `
      <div id="view-home"></div>
      <div id="view-merge" style="display: block"></div>
      <div id="nav-workshop-timer"><button id="timer-display" aria-expanded="false"></button></div>
      <button id="btn-merge-back"></button>
    `;
    window.app.toggleTimerControls({ stopPropagation: vi.fn() });
    expect(document.getElementById("nav-workshop-timer").classList.contains("is-open")).toBe(true);
    window.app.closeTimerControls();
    window.app.toggleWorkshopTimer();
    window.app.resetWorkshopTimer(10);
    window.app.adjustCustomTimerMins(5);
    window.app.showView("merge");
    window.app.returnFromMerge();
    expect(document.getElementById("nav-workshop-timer").classList.contains("is-open")).toBe(false);
  });

  it("initializes theme and refreshes open modals on DOMContentLoaded, languageChanged, and hashchange", async () => {
    document.body.innerHTML = `
      <div id="view-home" style="display: block"></div>
      <div id="custom-threat-modal-overlay" class="modal-overlay open">
        <select id="custom-threat-category-select"><option value="Access">Access</option></select>
      </div>
      <div id="global-lookup-modal-overlay" class="modal-overlay open">
        <input id="global-card-search-input" value="Access" />
        <div id="global-lookup-results"></div>
      </div>
    `;
    window.matchMedia = vi.fn(() => ({
      matches: true,
      addEventListener: (_ev, cb) => cb(),
      removeEventListener: vi.fn()
    }));
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ asset_version: "v1", avatars: [], presets: [] })
    })));
    try {
      window.dispatchEvent(new Event("DOMContentLoaded"));
      await new Promise(r => setTimeout(r, 20));
      window.dispatchEvent(new Event("languageChanged"));
      window.dispatchEvent(new Event("hashchange"));
      expect(document.documentElement.dataset.theme).toBeDefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("routes /game/:id paths and returns from merge view to facilitator or home", () => {
    document.body.innerHTML = `
      <div id="view-merge" style="display: block"></div>
      <div id="view-facilitator"></div>
      <div id="view-home"></div>
      <button id="btn-merge-back"></button>
    `;
    const origLoc = window.location;
    const prevLoad = window.facilitator.loadFacilitatorView;
    const loadSpy = vi.fn();
    window.facilitator.loadFacilitatorView = loadSpy;
    try {
      delete window.location;
      window.location = { pathname: "/game/g_path1", hash: "#merge", href: "http://localhost/game/g_path1#merge" };
      window.app.handleRoute();
      window.app.returnFromMerge();
      expect(loadSpy).toHaveBeenCalledWith("g_path1");
      expect(window.location.hash).toBe("");

      sessionStorage.clear();
      window.facilitator.getGameId = () => "";
      if (window.dnd) window.dnd.gameId = null;
      window.location = { pathname: "/", hash: "#merge", href: "http://localhost/#merge" };
      window.app.handleRoute();
      window.app.returnFromMerge();
      expect(window.location.hash).toBe("#home");
    } finally {
      window.facilitator.loadFacilitatorView = prevLoad;
      window.location = origLoc;
    }
  });
});
