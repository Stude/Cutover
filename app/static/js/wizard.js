/**
 * Game Creation Wizard Coordinator Module for Cutover.
 * Orchestrates wizard initialization, sticky summary, validation, and
 * game creation submission to /api/games, delegating presets/uploads to
 * wizard_presets.js and list CRUD UI to wizard_form.js.
 */

(function (window) {
  "use strict";

  const state = window.wizardPresets?._state || window.wizardForm?._state || {
    deckSize: 54,
    categories: [],
    selectedPreset: "core",
    buckets: [],
    groups: [],
    uploadedCustomDeck: null
  };

  function getDefaultGroups(categories) {
    const name1 = window.i18n.t("wizard_default_group_devs");
    const name2 = window.i18n.t("wizard_default_group_gov");
    if (categories.length <= 1) {
      return [
        {
          name: name1,
          categories: [...categories],
          players: ["Alex", "Jordan"]
        },
        {
          name: name2,
          categories: [...categories],
          players: ["Sam", "Taylor"]
        }
      ];
    }
    const mid = Math.ceil(categories.length / 2);
    return [
      {
        name: name1,
        categories: categories.slice(0, mid),
        players: ["Alex", "Jordan"]
      },
      {
        name: name2,
        categories: categories.slice(mid),
        players: ["Sam", "Taylor"]
      }
    ];
  }

  function _extractCategoryLabel(c, lang) {
    if (typeof c !== "object" || c === null) return c;
    return window.utils.getLocalizedText(c.name || c, lang, String(c.id || ""));
  }

  async function _fetchOrFallbackWizardCategories(lang) {
    try {
      const resp = await fetch("/api/cards");
      const data = await resp.json();
      if (data.categories?.length > 0) {
        state.categories = data.categories.map(c => _extractCategoryLabel(c, lang));
      }
    } catch (e) {
      console.warn("Could not fetch categories for wizard, using defaults", e);
    }
    if (state.categories.length === 0) {
      state.categories = window.utils?.getDefaultCoreCategories
        ? window.utils.getDefaultCoreCategories(lang)
        : [];
    }
  }

  let _lastDefaultGameName = "";
  let _lastDefaultGroupNames = { devs: "", gov: "" };

  function _isDefaultWizardGameName(val) {
    const trimmed = (val || "").trim();
    if (!trimmed) return true;
    if (_lastDefaultGameName && trimmed === _lastDefaultGameName) return true;
    if (window.i18n?.matchesAnyTranslation?.("wizard_default_game_name", trimmed)) return true;
    const currentDefault = window.i18n?.t ? window.i18n.t("wizard_default_game_name") : "";
    return Boolean(currentDefault && trimmed === currentDefault);
  }

  function _restoreSavedFacilitatorName() {
    const facInput = document.getElementById("wizard-facilitator-name");
    if (!facInput) return;
    const savedFac = window.utils?.storage?.get("cutover_facilitator_name");
    if (savedFac && !window.i18n?.matchesAnyTranslation?.("common_facilitator_label", savedFac)) {
      facInput.value = savedFac;
    }
  }

  function _initWizardDefaultInputs() {
    const nameInput = document.getElementById("wizard-game-name");
    const defaultGameName = window.i18n.t("wizard_default_game_name");
    if (nameInput && _isDefaultWizardGameName(nameInput.value)) {
      nameInput.value = defaultGameName;
    }
    _lastDefaultGameName = defaultGameName;
    _lastDefaultGroupNames = {
      devs: window.i18n.t("wizard_default_group_devs"),
      gov: window.i18n.t("wizard_default_group_gov")
    };
    _restoreSavedFacilitatorName();
  }

  function _initWizardSyncToggle() {
    const syncCheckbox = document.getElementById("wizard-allow-server-sync");
    if (!syncCheckbox) return;
    syncCheckbox.checked = false;
    if (!syncCheckbox.dataset.syncBound) {
      syncCheckbox.dataset.syncBound = "1";
      syncCheckbox.addEventListener("change", () => {
        updateStickySummary();
      });
    }
    const applyServerSyncConfig = (cfg) => {
      if (cfg?.allow_server_sync === false) {
        syncCheckbox.disabled = true;
        syncCheckbox.checked = false;
        const box = document.getElementById("wizard-server-sync-enabled-box");
        const pill = document.getElementById("wizard-server-sync-disabled-pill");
        if (box) box.style.display = "none";
        if (pill) pill.style.display = "flex";
        updateStickySummary();
      }
    };
    const cachedCfg = window.app?.getConfig?.();
    if (cachedCfg) {
      applyServerSyncConfig(cachedCfg);
    } else {
      fetch("/api/config").then(r => r.json()).then(applyServerSyncConfig).catch(() => {});
    }
  }

  async function initCreateWizard() {
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    if (state.categories.length === 0) {
      await _fetchOrFallbackWizardCategories(lang);
    }

    if (state.buckets.length === 0 && Array.isArray(window.utils?.DEFAULT_WORKSHOP_BUCKETS) && window.utils.DEFAULT_WORKSHOP_BUCKETS.length > 0) {
      state.buckets = window.utils.DEFAULT_WORKSHOP_BUCKETS.map(b => ({
        ...b,
        name: (b.name && typeof b.name === "object") ? { ...b.name } : b.name
      }));
    }

    if (state.groups.length === 0) {
      state.groups = getDefaultGroups(state.categories);
    }

    window.wizardPresets?.renderPresetDecksSelector?.();
    const initialPreset = window.wizardPresets?._state?.selectedPreset;
    if (initialPreset && initialPreset !== "core" && initialPreset !== "custom") {
      await window.wizardPresets?.selectPresetDeck?.(initialPreset);
    }
    window.wizardForm?.renderCategoriesList?.();
    window.wizardForm?.renderBucketsList?.();
    window.wizardForm?.renderGroupsList?.();
    window.wizardForm?.setupDeckSizeOptions?.();

    _setWizardSubmitBtnLabel(false);
    _initWizardDefaultInputs();
    const pwInput = document.getElementById("wizard-game-password");
    if (pwInput && !pwInput.value) {
      window.wizardPresets?.generateStrongPassword?.({ silent: true });
    }
    clearAllWizardErrors();
    _initWizardSyncToggle();
    window.wizardPresets?.refreshSelectedPresetLangBanner?.();
    updateStickySummary();
  }

  function _getWizardSummaryCardsCount() {
    const selectedSize = (typeof state.deckSize === "number" && state.deckSize > 0) ? state.deckSize : null;
    if (state.selectedPreset === "custom" && Array.isArray(state.uploadedCustomDeck)) {
      const maxCustom = state.uploadedCustomDeck.length;
      return selectedSize ? Math.min(selectedSize, maxCustom) : maxCustom;
    }
    const presetCount = window.wizardPresets?.getPresetCardCount?.(state.selectedPreset);
    if (state.selectedPreset && state.selectedPreset !== "core" && typeof presetCount === "number" && presetCount > 0) {
      return selectedSize ? Math.min(selectedSize, presetCount) : presetCount;
    }
    return selectedSize || window.wizardPresets?.getDefaultCoreDeckSize?.() || 1;
  }

  function updateStickySummary() {
    const summaryEl = document.getElementById("wizard-sticky-summary");
    if (!summaryEl) return;

    const cardsCount = _getWizardSummaryCardsCount();
    const groupsCount = (state.groups || []).length;
    let totalPlayers = 0;
    (state.groups || []).forEach(g => {
      totalPlayers += (g.players || []).length;
    });

    const minPer = totalPlayers > 0 ? Math.floor(cardsCount / totalPlayers) : 0;
    const maxPer = totalPlayers > 0 ? Math.ceil(cardsCount / totalPlayers) : 0;
    const cardsPerPlayer = minPer === maxPer ? `${minPer}` : `${minPer}–${maxPer}`;

    const allowSyncCheckbox = document.getElementById("wizard-allow-server-sync");
    const isSync = allowSyncCheckbox ? allowSyncCheckbox.checked : false;
    const syncText = window.i18n.t(isSync ? "wizard_sync_active_label" : "wizard_sync_local_label");

    const summaryLine = window.i18n.t("wizard_summary_line", {
      cards: cardsCount,
      groups: groupsCount,
      players: totalPlayers,
      perPlayer: cardsPerPlayer,
      sync: syncText
    });

    const textEl = document.getElementById("wizard-sticky-summary-text");
    summaryEl.classList.remove("is-hidden");
    if (textEl) {
      textEl.textContent = summaryLine;
    } else if (!summaryEl.querySelector("button")) {
      summaryEl.textContent = summaryLine;
    }
  }

  function getWizardSubmitBtnText(isCreating) {
    return window.i18n.t(isCreating ? "wizard_creating_label" : "wizard_create_submit_btn");
  }

  function _setWizardSubmitBtnLabel(isCreating) {
    const submitBtn = document.getElementById("submit-create-btn");
    if (!submitBtn) return;
    submitBtn.disabled = !!isCreating;
    const labelText = getWizardSubmitBtnText(isCreating);
    const span = submitBtn.querySelector('[data-i18n="wizard_create_submit_btn"]');
    if (span) {
      span.textContent = labelText;
    } else {
      submitBtn.textContent = labelText;
    }
  }

  function updateWizardAdvancedSummaryBadge() {
    const badge = document.getElementById("wizard-advanced-summary-badge");
    if (!badge) return;
    const bCount = state.buckets?.length || 0;
    const cCount = state.categories?.length || 0;
    badge.textContent = window.i18n.t("wizard_advanced_badge", {
      buckets: bCount,
      categories: cCount
    });
  }

  // ---------------- Inline Validation & Submit Game Creation ----------------
  function _linkFieldError(el, errorId, shown) {
    if (!el) return;
    el.setAttribute("aria-invalid", shown ? "true" : "false");
    el.classList.toggle("is-invalid", !!shown);
    if (!errorId) return;
    const ids = (el.getAttribute("aria-describedby") || "")
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
    else el.removeAttribute("aria-describedby");
  }

  function _setInlineError(errorId, message, targetEl) {
    const errEl = document.getElementById(errorId);
    if (errEl) {
      if (message) {
        const prefix = window.i18n.t("error_generic_prefix");
        const iconHtml = window.icons?.svg ? window.icons.svg("alert-triangle", 14) : "!";
        const esc = window.utils?.escapeHtml || (s => s);
        errEl.innerHTML = `${iconHtml}<span><strong>${esc(prefix)}</strong> ${esc(message)}</span>`;
        errEl.classList.remove("is-hidden");
      } else {
        errEl.classList.add("is-hidden");
        errEl.textContent = "";
      }
    }
    _linkFieldError(targetEl, errorId, Boolean(message));
  }

  function clearCustomDeckError() {
    const fileInput = document.getElementById("custom-deck-file-input");
    _setInlineError("custom-deck-upload-error", "", fileInput);
  }

  function clearGroupCategoriesError(gIdx) {
    const grid = document.getElementById(`wizard-group-cats-${gIdx}`);
    const firstCb = grid?.querySelector('input[type="checkbox"]') || null;
    _setInlineError(`wizard-group-cats-error-${gIdx}`, "", firstCb);
  }

  function clearAllWizardErrors() {
    const form = document.getElementById("create-game-form");
    if (!form) return;
    form.querySelectorAll(".wizard-field-error").forEach(errEl => {
      errEl.classList.add("is-hidden");
      errEl.textContent = "";
    });
    form.querySelectorAll("[aria-invalid='true'], .is-invalid").forEach(el => {
      _linkFieldError(el, el.dataset?.error, false);
    });
  }

  function _validateGameNameField(name, nameInput, announce = false) {
    if (name.trim().length > 0) {
      _setInlineError("wizard-game-name-error", "", nameInput);
      return true;
    }
    const msg = window.i18n.t("wizard_err_name_required");
    _setInlineError("wizard-game-name-error", msg, nameInput);
    if (announce) window.utils?.announceToScreenReader?.(msg);
    return false;
  }

  function _validatePasswordField(password, pwInput, announce = false) {
    if (password.length >= 8) {
      _setInlineError("wizard-game-password-error", "", pwInput);
      return true;
    }
    const msg = window.i18n.t("wizard_err_password_min");
    _setInlineError("wizard-game-password-error", msg, pwInput);
    if (announce) window.utils?.announceToScreenReader?.(msg);
    return false;
  }

  function validateFieldOnBlur(el) {
    if (!el) return true;
    if (el.id === "wizard-game-name") {
      return _validateGameNameField(el.value || "", el, true);
    }
    if (el.id === "wizard-game-password") {
      return _validatePasswordField((el.value || "").trim(), el, true);
    }
    return true;
  }

  function validateFieldOnInput(el) {
    if (!el) return;
    if (el.id === "wizard-game-name" && (el.value || "").trim().length > 0) {
      _validateGameNameField(el.value, el, false);
    } else if (el.id === "wizard-game-password" && (el.value || "").trim().length >= 8) {
      _validatePasswordField(el.value.trim(), el, false);
    }
  }

  function validateGroupNameOnBlur(el) {
    if (!el) return true;
    const gIdx = Number.parseInt(el.dataset?.gidx, 10);
    if (Number.isNaN(gIdx)) return true;
    if ((el.value || "").trim().length > 0) {
      _setInlineError(`wizard-group-name-error-${gIdx}`, "", el);
      return true;
    }
    const msg = window.i18n.t("wizard_err_group_name");
    _setInlineError(`wizard-group-name-error-${gIdx}`, msg, el);
    return false;
  }

  function _validateCustomPresetDeck() {
    if (state.selectedPreset !== "custom") {
      clearCustomDeckError();
      return { valid: true, firstInvalid: null, message: "" };
    }
    if (state.uploadedCustomDeck && state.uploadedCustomDeck.length > 0) {
      clearCustomDeckError();
      return { valid: true, firstInvalid: null, message: "" };
    }
    const fileInput = document.getElementById("custom-deck-file-input");
    const msg = window.i18n.t("wizard_err_custom_deck");
    _setInlineError("custom-deck-upload-error", msg, fileInput);
    return { valid: false, firstInvalid: fileInput, message: msg };
  }

  function _validateSingleWizardGroup(g, gIdx) {
    let valid = true;
    let firstInvalid = null;
    let firstMsg = "";

    const nameInput = document.getElementById(`wizard-group-name-${gIdx}`);
    if (!g.name?.trim()) {
      const msg = window.i18n.t("wizard_err_group_name");
      _setInlineError(`wizard-group-name-error-${gIdx}`, msg, nameInput);
      valid = false;
      firstInvalid = firstInvalid || nameInput;
      firstMsg = firstMsg || msg;
    } else {
      _setInlineError(`wizard-group-name-error-${gIdx}`, "", nameInput);
    }

    const catsGrid = document.getElementById(`wizard-group-cats-${gIdx}`);
    const firstCatCb = catsGrid?.querySelector('input[type="checkbox"]') || null;
    if (!g.categories || g.categories.length === 0) {
      g._advancedOpen = true;
      const detailsEl = document.querySelector(`.wizard-group-advanced-details[data-gidx="${gIdx}"]`);
      if (detailsEl) detailsEl.open = true;
      const msg = window.i18n.t("wizard_err_group_categories");
      _setInlineError(`wizard-group-cats-error-${gIdx}`, msg, firstCatCb);
      valid = false;
      firstInvalid = firstInvalid || firstCatCb;
      firstMsg = firstMsg || window.i18n.t("wizard_err_group_categories_named", { name: g.name });
    } else {
      _setInlineError(`wizard-group-cats-error-${gIdx}`, "", firstCatCb);
    }

    if (!g.players || g.players.length === 0) {
      const msg = window.i18n.t("wizard_err_group_players");
      const addBtn = document.querySelector(`.group-card[data-gidx="${gIdx}"] [data-action="add-player"]`);
      _setInlineError(`wizard-group-players-error-${gIdx}`, msg, addBtn);
      valid = false;
      firstInvalid = firstInvalid || addBtn;
      firstMsg = firstMsg || window.i18n.t("wizard_err_group_players_named", { name: g.name });
    } else {
      _setInlineError(`wizard-group-players-error-${gIdx}`, "", null);
    }

    return { valid, firstInvalid, message: firstMsg };
  }

  function _validateCreateGameInputs(name, nameInput, password, pwInput) {
    let valid = true;
    let firstInvalid = null;
    let firstMsg = "";

    if (!_validateGameNameField(name, nameInput, false)) {
      valid = false;
      firstInvalid = nameInput;
      firstMsg = window.i18n.t("wizard_err_name_required");
    }

    if (!_validatePasswordField(password, pwInput, false)) {
      valid = false;
      if (!firstInvalid) {
        firstInvalid = pwInput;
        firstMsg = window.i18n.t("wizard_err_password_min");
      }
    }

    const deckCheck = _validateCustomPresetDeck();
    if (!deckCheck.valid) {
      valid = false;
      if (!firstInvalid) {
        firstInvalid = deckCheck.firstInvalid;
        firstMsg = deckCheck.message;
      }
    }

    state.groups.forEach((g, idx) => {
      const gCheck = _validateSingleWizardGroup(g, idx);
      if (!gCheck.valid) {
        valid = false;
        if (!firstInvalid) {
          firstInvalid = gCheck.firstInvalid;
          firstMsg = gCheck.message;
        }
      }
    });

    if (!valid) {
      if (firstInvalid) {
        firstInvalid.focus?.();
        firstInvalid.scrollIntoView?.({ behavior: window.utils?.getScrollBehavior?.() || "smooth", block: "center" });
      }
      if (firstMsg) {
        window.utils?.showToast?.(firstMsg, "warning");
      }
    }

    return valid;
  }

  function _getWizardFormValues() {
    const nameInput = document.getElementById("wizard-game-name");
    const pwInput = document.getElementById("wizard-game-password");
    const facInput = document.getElementById("wizard-facilitator-name");
    return {
      name: nameInput?.value.trim() || "",
      nameInput,
      password: pwInput?.value.trim() || "",
      facName: facInput?.value.trim() || "",
      pwInput
    };
  }

  function _handleCreateGameError(result, status = 0) {
    const err = window.utils?.getApiErrorMessage
      ? window.utils.getApiErrorMessage(result, status)
      : (result?.error || window.i18n.t("wizard_create_failed_toast"));
    window.utils?.showToast?.(err, "error");
    _setWizardSubmitBtnLabel(false);
  }

  function _parseForcedCardIdsList(rawForced) {
    if (!rawForced) return [];
    return String(rawForced)
      .split(/[,;\s]+/)
      .map(s => {
        const clean = s.trim().replace(/^#/, "");
        return window.utils?.normalizeCardId ? window.utils.normalizeCardId(clean) : clean;
      })
      .filter(Boolean);
  }

  function _buildPayloadGroups() {
    return state.groups.map((g, idx) => ({
      id: `g_${idx + 1}`,
      name: g.name,
      categories: g.categories,
      players: g.players.map(p => ({ name: p })),
      forced_card_ids: _parseForcedCardIdsList(g.forced_cards)
    }));
  }

  function _persistWizardFacilitatorName(facName) {
    const ttlMs = window.utils?.RETENTION_MS;
    window.utils?.storage?.set("cutover_facilitator_name", facName, ttlMs);
  }

  function _applyPresetPayloadFields(payload) {
    if (!state.selectedPreset || state.selectedPreset === "custom") return;
    payload.preset_id = state.selectedPreset;
    const presetMax = window.wizardPresets?.getPresetCardCount?.(state.selectedPreset);
    if (state.selectedPreset !== "core" && typeof presetMax === "number" && presetMax > 0) {
      payload.deck_size = Math.min(payload.deck_size || presetMax, presetMax);
    }
  }

  function _buildCreateGamePayload(name, password, facName) {
    const syncCheckbox = document.getElementById("wizard-allow-server-sync");
    const payload = {
      name: name || window.i18n.t("wizard_default_game_name"),
      password: password,
      deck_size: state.deckSize,
      categories: state.categories,
      buckets: state.buckets,
      groups: _buildPayloadGroups(),
      allow_server_sync: Boolean(syncCheckbox?.checked)
    };
    _applyPresetPayloadFields(payload);
    if (facName) {
      payload.facilitator_name = facName;
      _persistWizardFacilitatorName(facName);
    }
    if (state.selectedPreset === "custom" && state.uploadedCustomDeck?.length > 0) {
      payload.custom_cards = state.uploadedCustomDeck;
    }
    if (typeof window.timer?.getDurationSeconds === "function") {
      payload.duration_seconds = window.timer.getDurationSeconds();
    }
    return payload;
  }

  async function _handleCreateGameSuccess(result, facName) {
    window.utils?.clearPasswordInput?.("wizard-game-password");
    window.utils?.storage?.setSession("master_token_" + result.game_id, result.master_token);
    if (facName) {
      window.utils?.storage?.setSession("cutover_fac_name_" + result.game_id, facName);
    }

    _setWizardSubmitBtnLabel(false);

    if (window.cutoverCrypto?.isSupported?.()) {
      try {
        const e2eeKey = await window.cutoverCrypto.generateKey();
        window.cutoverCrypto.setKey(result.game_id, e2eeKey);
        if (window.cutoverCrypto.prederivePlayerKeys && Array.isArray(result.player_links)) {
          await window.cutoverCrypto.prederivePlayerKeys(e2eeKey, result.game_id, result.player_links);
        }
      } catch (e) {
        console.warn("E2EE key generation failed:", e);
      }
    } else if (result.allow_server_sync) {
      window.utils?.showToast?.(window.i18n.t("wizard_e2ee_https_warning_toast"), "warning");
    }

    if (window.app?.showView) {
      window.app.showView("facilitator");
    }
    const targetHash = `#facilitator:${result.game_id}`;
    if (window.location.hash !== targetHash) {
      window.app?.setSuppressNextHashChange?.(true);
      window.location.hash = targetHash;
    }
    if (window.facilitator?.loadFacilitatorView) {
      await window.facilitator.loadFacilitatorView(result.game_id);
    }
  }

  async function submitCreateGame(e) {
    e?.preventDefault?.();

    const { name, nameInput, password, facName, pwInput } = _getWizardFormValues();

    if (!_validateCreateGameInputs(name, nameInput, password, pwInput)) {
      return;
    }

    const payload = _buildCreateGamePayload(name, password, facName);
    _setWizardSubmitBtnLabel(true);

    try {
      const resp = await fetch("/api/games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      const result = await resp.json();
      if (!resp.ok) {
        _handleCreateGameError(result, resp.status);
        return;
      }

      await _handleCreateGameSuccess(result, facName);
    } catch (err) {
      console.error("Create game error:", err);
      window.utils?.showToast?.(window.i18n.t("wizard_create_network_err_toast"), "error");
      _setWizardSubmitBtnLabel(false);
    }
  }

  function _syncWizardDefaultGameName() {
    const nameInput = document.getElementById("wizard-game-name");
    const nextDefaultGameName = window.i18n.t("wizard_default_game_name");
    if (nameInput && _isDefaultWizardGameName(nameInput.value)) {
      nameInput.value = nextDefaultGameName;
    }
    _lastDefaultGameName = nextDefaultGameName;
  }

  function _syncWizardGroupNameOnLangChange(g, devsName, govName) {
    if (g.name === _lastDefaultGroupNames.devs || window.i18n?.matchesAnyTranslation?.("wizard_default_group_devs", g.name)) {
      g.name = devsName;
    } else if (g.name === _lastDefaultGroupNames.gov || window.i18n?.matchesAnyTranslation?.("wizard_default_group_gov", g.name)) {
      g.name = govName;
    }
  }

  function _refreshWizardUiOnLangChange(isCreateVisible) {
    if (isCreateVisible) {
      window.wizardPresets?.renderPresetDecksSelector?.();
      window.wizardForm?.renderCategoriesList?.();
      window.wizardForm?.renderBucketsList?.();
    }
    window.wizardForm?.renderGroupsList?.();
    _setWizardSubmitBtnLabel(false);

    if (document.querySelector("#create-game-form .wizard-field-error:not(.is-hidden)")) {
      const { name, nameInput: nInput, password, pwInput } = _getWizardFormValues();
      _validateCreateGameInputs(name, nInput, password, pwInput);
    }
  }

  function _handleWizardLanguageChanged() {
    const viewCreate = document.getElementById("view-create");
    const isCreateVisible = Boolean(
      viewCreate && viewCreate.style.display !== "none" && (viewCreate.style.display || !viewCreate.classList.contains("is-hidden"))
    );
    if (!isCreateVisible && state.groups.length === 0) return;

    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    if (isCreateVisible) _syncWizardDefaultGameName();

    const translateCat = (cat) => (window.utils?.translateCategory ? window.utils.translateCategory(cat, lang) : cat);
    state.categories = state.categories.map(translateCat);

    const devsName = window.i18n.t("wizard_default_group_devs");
    const govName = window.i18n.t("wizard_default_group_gov");
    state.groups.forEach(g => {
      _syncWizardGroupNameOnLangChange(g, devsName, govName);
      if (Array.isArray(g.categories)) g.categories = g.categories.map(translateCat);
    });
    _lastDefaultGroupNames = { devs: devsName, gov: govName };

    _refreshWizardUiOnLangChange(isCreateVisible);
  }

  window.addEventListener("languageChanged", _handleWizardLanguageChanged);

  window.wizard = Object.assign(
    {},
    window.wizardPresets || {},
    window.wizardForm || {},
    {
      _state: state,
      getDefaultGroups,
      initCreateWizard,
      updateStickySummary,
      updateWizardAdvancedSummaryBadge,
      validateFieldOnBlur,
      validateFieldOnInput,
      validateGroupNameOnBlur,
      clearCustomDeckError,
      clearGroupCategoriesError,
      clearAllWizardErrors,
      submitCreateGame
    }
  );
})(window);
