/**
 * Application Entrypoint, SPA Router, Theme Manager & Lifecycle Controller for Cutover.
 * Orchestrates URL routing and delegates domain logic to specialized modules:
 * - app_modals.js (Global card lookup, Guide/Privacy/Custom Threat/Reset dialogs)
 * - app_player.js (Player workspace loader, Sandbox demo, Avatars & filters)
 * - wizard*.js, facilitator*.js, merge*.js, dnd*.js, card_component.js
 */

(function (window) {
  "use strict";

  let _suppressNextHashChange = false;
  let cachedConfig = null;

  function setSuppressNextHashChange(val) {
    _suppressNextHashChange = !!val;
  }

  // ---------------- SPA Routing ----------------
  function _routeExplicitHome(hash, path) {
    if (hash !== "#home") return false;
    if (path !== "/") {
      try {
        window.history.replaceState(null, "", "/#home");
      } catch (_) {
        /* Ignore history replace state error */
      }
    }
    showView("home");
    return true;
  }

  function _replaceCleanHash(cleanHash) {
    if (!window.history?.replaceState) return;
    const path = window.location.pathname || "/";
    const targetUrl = (path && path !== "/") ? "/" + cleanHash : cleanHash;
    window.history.replaceState(null, "", targetUrl);
  }

  async function _routeDirectPlayerOrFac(path) {
    const facMatch = /\/game\/([^/?#]+)/.exec(path);
    if (facMatch && !path.includes("/static/")) {
      window.utils?.storage?.setSession("last_active_game_id", facMatch[1]);
      window.utils?.storage?.setSession("last_active_facilitator_game_id", facMatch[1]);
      await window.facilitator.loadFacilitatorView(facMatch[1]);
      return true;
    }
    return false;
  }

  function _hasActiveFacilitatorSession(path) {
    if (window.facilitator?.getData?.()) return true;
    const facPathMatch = /\/game\/([^/?#]+)/.exec(path);
    if (facPathMatch && !path.includes("/static/")) {
      return true;
    }
    const facId = window.utils?.storage?.getSession("last_active_facilitator_game_id");
    return Boolean(facId && window.utils?.storage?.getSession("master_token_" + facId));
  }

  function _routeMergeHash(hash, path) {
    if (hash !== "#merge") return false;
    if (!_hasActiveFacilitatorSession(path)) {
      window.utils?.showToast?.(window.i18n.t("merge_open_facilitator_first_toast"), "info");
      _replaceCleanHash("#home");
      showView("home");
      return true;
    }
    const facPathMatch = /\/game\/([^/?#]+)/.exec(path);
    if (facPathMatch && !path.includes("/static/")) {
      window.utils?.storage?.setSession("last_active_game_id", facPathMatch[1]);
      window.utils?.storage?.setSession("last_active_facilitator_game_id", facPathMatch[1]);
    }
    showView("merge");
    window.merge.initMergeView();
    updateMergeBackButton();
    return true;
  }

  function _persistPlayerHashState(pGameId, pToken, pE2ee, partsLength) {
    const cleanHash = "#player:" + pGameId;
    if (pToken) {
      window.utils?.storage?.setSession("player_token_" + pGameId, pToken);
    } else {
      pToken = window.utils?.storage?.getSession("player_token_" + pGameId);
    }
    if (pE2ee && window.cutoverCrypto?.setKey) {
      window.cutoverCrypto.setKey(pGameId, pE2ee);
    } else if (!pE2ee && window.cutoverCrypto?.getKey) {
      pE2ee = window.cutoverCrypto.getKey(pGameId);
    }
    if (pToken) {
      window.utils?.storage?.setSession("last_active_game_id", pGameId);
      window.utils?.storage?.setSession("last_active_player_hash", cleanHash);
    }
    if (partsLength >= 3) {
      try {
        _replaceCleanHash(cleanHash);
      } catch (_) {
        /* Ignore history write error */
      }
    }
    return { pToken, pE2ee };
  }

  async function _routePlayerHash(hash) {
    const parts = hash.split(":");
    if (parts.length < 2 || !parts[1]) return false;
    const pGameId = parts[1];
    const { pToken, pE2ee } = _persistPlayerHashState(pGameId, parts[2] || null, parts[3] || null, parts.length);
    if (!pToken) {
      window.appPlayer?.handlePlayerViewNotFound?.(
        window.i18n.t("player_session_token_missing_err")
      );
      return true;
    }
    await window.appPlayer?.loadPlayerView?.(pGameId, pToken, pE2ee);
    return true;
  }

  async function _routeFacilitatorHash(hash) {
    const parts = hash.split(":");
    if (parts.length < 2 || !parts[1]) return false;
    const fGameId = parts[1];
    const fE2ee = parts[2] || null;
    window.utils?.storage?.setSession("last_active_game_id", fGameId);
    window.utils?.storage?.setSession("last_active_facilitator_game_id", fGameId);
    if (fE2ee && window.cutoverCrypto?.setKey) {
      window.cutoverCrypto.setKey(fGameId, fE2ee);
    }
    if (fE2ee) {
      try {
        _replaceCleanHash("#facilitator:" + fGameId);
      } catch (_) {
        /* Ignore history write error */
      }
    }
    await window.facilitator.loadFacilitatorView(fGameId);
    return true;
  }

  async function _routeSpecialHashes(hash) {
    if (hash === "#create") {
      showView("create");
      window.wizard.initCreateWizard();
      return true;
    }
    if (hash === "#sandbox") {
      await window.appPlayer?.startSandboxDemo?.();
      return true;
    }
    if (hash.startsWith("#player:")) {
      return _routePlayerHash(hash);
    }
    if (hash.startsWith("#facilitator:")) {
      return _routeFacilitatorHash(hash);
    }
    return false;
  }

  async function handleRoute() {
    const hash = window.location.hash || "";
    const path = window.location.pathname || "";

    if (_routeExplicitHome(hash, path)) return;
    if (_routeMergeHash(hash, path)) return;
    if (await _routeSpecialHashes(hash)) return;
    if (await _routeDirectPlayerOrFac(path)) return;

    showView("home");
  }

  function getActiveView() {
    return document.body?.dataset?.activeView || document.body?.getAttribute?.("data-active-view") || "";
  }

  function showView(viewId) {
    try {
      if (document.body?.dataset) {
        document.body.dataset.activeView = viewId;
      }
    } catch (_) {
      /* Ignore view dataset write errors */
    }

    document.querySelectorAll(".view-section").forEach(sec => {
      sec.style.display = "none";
    });
    const target = document.getElementById(`view-${viewId}`);
    if (target) {
      target.style.display = "block";
      window.scrollTo({ top: 0, behavior: window.utils?.getScrollBehavior?.() || "smooth" });
    }

    if (viewId === "home") {
      updateHeroResumeSession();
    }

    if (viewId !== "facilitator") {
      window.facilitator?.stopFacilitatorPolling?.();
    }

    if (viewId !== "facilitator" && viewId !== "player") {
      window.timer?.stopGameTimerSync?.();
    }
  }

  function navigateTo(hash) {
    window.location.hash = hash;
  }

  function updateHeroResumeSession() {
    const container = document.getElementById("hero-resume-container");
    if (!container) return;
    const playerHash = window.utils?.storage?.getSession("last_active_player_hash", "") || "";
    const facId = window.utils?.storage?.getSession("last_active_facilitator_game_id", "") || "";

    container.style.display = (playerHash || facId) ? "block" : "none";
  }

  function resumeActiveSession() {
    const playerHash = window.utils?.storage?.getSession("last_active_player_hash", "") || "";
    const facId = window.utils?.storage?.getSession("last_active_facilitator_game_id", "") || "";

    if (playerHash) {
      window.location.hash = playerHash;
    } else if (facId) {
      window.location.hash = "#facilitator:" + facId;
    }
  }

  function getActiveGameId() {
    if (window.facilitator?.getGameId) {
      const gId = window.facilitator.getGameId();
      if (gId) return gId;
    }
    const path = window.location.pathname || "";
    const pathMatch = /\/game\/([^/?#]+)/.exec(path);
    if (pathMatch && !path.includes("/static/")) {
      return pathMatch[1];
    }
    const stored = window.utils?.storage?.getSession("last_active_game_id");
    if (stored) return stored;
    if (window.dnd?.gameId) {
      return window.dnd.gameId;
    }
    return null;
  }

  function returnFromMerge() {
    const gameId = getActiveGameId();
    if (gameId) {
      const path = window.location.pathname || "";
      if (path.startsWith("/game/")) {
        window.location.hash = "";
        showView("facilitator");
        window.facilitator?.loadFacilitatorView?.(gameId);
      } else {
        navigateTo("#facilitator:" + gameId);
      }
    } else {
      navigateTo("#home");
    }
  }

  function updateMergeBackButton() {
    const btn = document.getElementById("btn-merge-back");
    if (!btn) return;
    const gameId = getActiveGameId();
    if (gameId) {
      btn.textContent = window.i18n.t("nav_back_to_game_btn");
      btn.dataset.i18n = "nav_back_to_game_btn";
      btn.setAttribute("title", window.i18n.t("nav_back_to_game_title"));
    } else {
      btn.textContent = window.i18n.t("nav_back_to_home_btn");
      btn.dataset.i18n = "nav_back_to_home_btn";
      btn.setAttribute("title", window.i18n.t("nav_back_to_home_title"));
    }
  }

  // ---------------- Timer & Showcase Wrappers ----------------
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".nav-timer")) {
      closeTimerControls();
    }
  });

  function toggleTimerControls(e) {
    if (e) e.stopPropagation();
    const timerEl = document.getElementById("nav-workshop-timer");
    const displayBtn = document.getElementById("timer-display");
    if (timerEl) {
      const isOpen = timerEl.classList.toggle("is-open");
      if (displayBtn) displayBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    }
  }

  function closeTimerControls() {
    const timerEl = document.getElementById("nav-workshop-timer");
    const displayBtn = document.getElementById("timer-display");
    if (timerEl) {
      timerEl.classList.remove("is-open");
      if (displayBtn) displayBtn.setAttribute("aria-expanded", "false");
    }
  }

  function toggleWorkshopTimer() {
    if (window.timer) window.timer.toggleTimer();
  }

  function resetWorkshopTimer(mins) {
    if (window.timer) window.timer.resetTimer(mins);
  }

  function adjustCustomTimerMins(delta) {
    if (window.timer?.adjustCustomTimerMins) {
      window.timer.adjustCustomTimerMins(delta);
    }
  }

  function setCustomTimerInputs(m, s = 0) {
    const minsInput = document.getElementById("custom-timer-mins");
    const secsInput = document.getElementById("custom-timer-secs");
    if (minsInput) minsInput.value = m;
    const sNum = Number.parseInt(s || 0, 10);
    if (secsInput) secsInput.value = sNum < 10 ? `0${sNum}` : String(sNum);
  }

  async function openShowcaseMode() {
    if (window.facilitator?.openShowcase) {
      await window.facilitator.openShowcase(0);
    }
  }

  function toggleShowcaseFullScreen() {
    window.facilitator?.toggleShowcaseFullScreen?.();
  }

  // ---------------- Theme Management (Auto / Dark / Light) ----------------
  function _resolveThemePreference(theme) {
    const valid = ["light", "dark", "auto"];
    const pref = valid.includes(theme) ? theme : "auto";
    if (pref !== "auto") return { pref, resolved: pref };
    const prefersLight = window.matchMedia?.("(prefers-color-scheme: light)")?.matches;
    return { pref, resolved: prefersLight ? "light" : "dark" };
  }

  function _syncThemeButtons(pref) {
    const btnIds = [
      ["theme-btn-auto", "auto"],
      ["theme-btn-dark", "dark"],
      ["theme-btn-light", "light"],
    ];
    for (const [id, mode] of btnIds) {
      const btn = document.getElementById(id);
      if (!btn) continue;
      const isActive = pref === mode;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    }
  }

  function setTheme(theme, persist = true) {
    const { pref, resolved } = _resolveThemePreference(theme);
    document.documentElement.dataset.theme = resolved;
    if (persist) {
      window.utils?.storage?.set("cutover_theme", pref);
    }
    _syncThemeButtons(pref);

    const metaTheme = document.getElementById("meta-theme-color");
    if (metaTheme) {
      metaTheme.content = resolved === "light" ? "#f8fafc" : "#0b0c10";
    }

    window.dispatchEvent(new CustomEvent("themeChanged", { detail: { theme: resolved, preference: pref } }));
  }

  function initTheme() {
    const saved = window.utils?.storage?.get("cutover_theme");
    setTheme(saved || "auto", false);

    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
        const pref = window.utils?.storage?.get("cutover_theme");
        if (!pref || pref === "auto") {
          setTheme("auto", false);
        }
      });
    }
  }

  function _applyServerConfig(cfg) {
    cachedConfig = cfg;
    if (!cfg) return;
    if (cfg.asset_version) {
      window.icons?.setAssetVersion?.(cfg.asset_version);
      window.icons?.hydrate?.();
      window.avatars?.setAssetVersion?.(cfg.asset_version);
    }
    window.utils?.setConfigData?.(cfg);
    if (cfg.avatars) window.avatars?.setAvatars?.(cfg.avatars);
    if (cfg.facilitator_prompts) window.facilitatorRisk?.setPrompts?.(cfg.facilitator_prompts);
    if (cfg.sandbox_demo) window.appPlayer?.setSandboxDemoConfig?.(cfg.sandbox_demo);
    if (cfg.presets) window.wizardPresets?.setPresets?.(cfg.presets);
  }

  // ---------------- Global Initialization & Listeners ----------------
  window.addEventListener("DOMContentLoaded", async () => {
    initTheme();
    window.icons?.hydrate?.();
    let cfg = null;
    try {
      const res = await fetch("/api/config");
      if (res && res.ok) cfg = await res.json();
    } catch (_) {
      /* Ignore config fetch errors and fall back to defaults */
    }
    _applyServerConfig(cfg);
    if (window.i18n?.initI18n) {
      await window.i18n.initI18n(cfg);
    } else {
      window.i18n?.updateDOMTranslations?.();
    }
    handleRoute();
  });

  window.addEventListener("hashchange", () => {
    if (_suppressNextHashChange) {
      _suppressNextHashChange = false;
      return;
    }
    handleRoute();
  });

  window.addEventListener("languageChanged", () => {
    if (window.dnd?.allCards && window.dnd.allCards.length > 0) {
      window.appPlayer?.renderCategoryFilterPills?.(window.dnd.allCards);
    }
    const avId = window.appPlayer?.getActiveAvatarId?.();
    if (avId) {
      window.appPlayer.updateActivePlayerAvatarUI(avId);
    }
    const customModal = document.getElementById("custom-threat-modal-overlay");
    if (customModal?.classList.contains("open")) {
      const catSelect = document.getElementById("custom-threat-category-select");
      const currentVal = catSelect ? catSelect.value : null;
      window.appModals?.populateCustomThreatCategories?.(currentVal);
    }
    const lookupOverlay = document.getElementById("global-lookup-modal-overlay");
    if (lookupOverlay?.classList.contains("open")) {
      const input = document.getElementById("global-card-search-input");
      window.appModals?.handleGlobalCardSearch?.(input ? input.value : "");
    }
    updateMergeBackButton();
  });

  // Namespace export to window.app
  window.app = {
    handleRoute,
    showView,
    navigateTo,
    returnFromMerge,
    toggleWorkshopTimer,
    resetWorkshopTimer,
    toggleTimerControls,
    closeTimerControls,
    adjustCustomTimerMins,
    setCustomTimerInputs,
    openShowcaseMode,
    toggleShowcaseFullScreen,
    setTheme,
    initTheme,
    getActiveView,
    resumeActiveSession,
    updateHeroResumeSession,
    setSuppressNextHashChange,
    getConfig: () => cachedConfig
  };
})(window);
