/**
 * Wizard Categories, Buckets, Groups & Players Form Management Module for Cutover.
 * Part of Cutover Game Creation Wizard Suite.
 */

(function (window) {
  "use strict";

  const state = window.wizardPresets?._state || {
    deckSize: 54,
    categories: [],
    selectedPreset: "core",
    buckets: [],
    groups: [],
    uploadedCustomDeck: null
  };

  function _setContainerHtml(container, html) {
    if (window.utils?.setHtml) {
      window.utils.setHtml(container, html);
    } else {
      container.innerHTML = html;
    }
  }

  // ---------------- Categories Management ----------------
  function _renderCategoryRowHtml(cat, idx, esc, removeText) {
    const meta = window.utils?.getCardMeta ? window.utils.getCardMeta(cat) : { symbol: "●", color: "#38bdf8" };
    const removeIcon = window.icons?.svg ? window.icons.svg("x", 13) : "✕";
    return `
      <div class="wizard-item-row">
        <span class="accessible-badge wizard-cat-symbol" data-badge-dark="${esc(meta.textDark || meta.color)}" data-badge-light="${esc(meta.textLight || meta.border || meta.color)}" aria-hidden="true">${meta.symbol || "●"}</span>
        <input type="text" class="form-control" value="${esc(cat)}" data-input-action="update-category-name" data-idx="${idx}" aria-label="${esc(cat)}">
        <button type="button" class="btn btn-secondary btn-sm" data-action="remove-category" data-idx="${idx}" title="${esc(removeText)}" aria-label="${esc(removeText)}">${removeIcon}</button>
      </div>
    `;
  }

  function renderCategoriesList() {
    const container = document.getElementById("wizard-categories-list");
    if (!container) return;
    const esc = window.utils?.escapeHtml || (s => s);
    const removeText = window.i18n.t("common_remove_btn");
    const catsHtml = state.categories.map((cat, idx) => _renderCategoryRowHtml(cat, idx, esc, removeText)).join("");
    _setContainerHtml(container, catsHtml);
    window.wizard?.updateWizardAdvancedSummaryBadge?.();
  }

  function updateCategoryName(idx, val) {
    const oldName = state.categories[idx];
    const newName = val.trim();
    state.categories[idx] = newName;

    state.groups.forEach(g => {
      const cIdx = g.categories.indexOf(oldName);
      if (cIdx !== -1) {
        g.categories[cIdx] = newName;
      }
    });
    renderGroupsList();
  }

  function addCategory() {
    const newCat = window.i18n.t("wizard_new_category_name", { index: state.categories.length + 1 });
    state.categories.push(newCat);
    renderCategoriesList();
    renderGroupsList();
    window.wizard?.updateWizardAdvancedSummaryBadge?.();
  }

  function removeCategory(idx) {
    if (state.categories.length <= 1) {
      if (window.utils?.showToast) {
        window.utils.showToast(window.i18n.t("wizard_min_one_category_toast"), "warning");
      }
      return;
    }
    const removed = state.categories.splice(idx, 1)[0];
    state.groups.forEach(g => {
      g.categories = g.categories.filter(c => c !== removed);
    });
    renderCategoriesList();
    renderGroupsList();
    window.wizard?.updateWizardAdvancedSummaryBadge?.();
  }

  // ---------------- Buckets Management ----------------
  function _renderBucketRowHtml(b, idx, lang, esc, removeText) {
    const name = typeof b.name === "object" ? window.utils.getLocalizedText(b.name, lang, "") : b.name;
    const bMeta = window.utils?.getBucketMeta
      ? window.utils.getBucketMeta(b, idx, state.buckets)
      : { index: idx + 1, symbol: "◆", color: b.color || "#0072B2" };
    const removeIcon = window.icons?.svg ? window.icons.svg("x", 13) : "✕";
    return `
        <div class="wizard-bucket-row">
          <span id="wizard-bucket-badge-${idx}" class="badge accessible-badge wizard-bucket-badge" data-bg-color="${esc(bMeta.bg || "rgba(0,114,178,0.15)")}" data-badge-dark="${esc(bMeta.textDark || bMeta.color)}" data-badge-light="${esc(bMeta.textLight || bMeta.color)}" data-border-color="${esc(bMeta.border || bMeta.color)}">
            ${bMeta.index}&nbsp;${bMeta.symbol}
          </span>
          <input type="color" class="wizard-bucket-color-input" value="${esc(b.color || bMeta.color)}" data-change-action="update-bucket-color" data-idx="${idx}" aria-label="${esc(name)}">
          <input type="text" class="form-control" value="${esc(name)}" data-input-action="update-bucket-name" data-idx="${idx}" aria-label="${esc(name)}">
          <button type="button" class="btn btn-secondary btn-sm" data-action="remove-bucket" data-idx="${idx}" title="${esc(removeText)}" aria-label="${esc(removeText)}">${removeIcon}</button>
        </div>
      `;
  }

  function renderBucketsList() {
    const container = document.getElementById("wizard-buckets-list");
    if (!container) return;
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const esc = window.utils?.escapeHtml || (s => s);
    const removeText = window.i18n.t("common_remove_btn");
    const bucketsHtml = state.buckets.map((b, idx) => _renderBucketRowHtml(b, idx, lang, esc, removeText)).join("");
    _setContainerHtml(container, bucketsHtml);
    window.wizard?.updateWizardAdvancedSummaryBadge?.();
  }

  function updateBucketColor(idx, color) {
    if (state.buckets[idx]) {
      state.buckets[idx].color = color;
      const badge = document.getElementById(`wizard-bucket-badge-${idx}`);
      if (badge) {
        const acc = (window.utils?.getAccessibleColors) ? window.utils.getAccessibleColors(color) : { textDark: color, textLight: color };
        badge.style.setProperty("--badge-text-dark", acc.textDark);
        badge.style.setProperty("--badge-text-light", acc.textLight);
        badge.style.borderColor = color;
      }
    }
  }

  function updateBucketName(idx, val) {
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    if (!state.buckets[idx]) return;
    if (typeof state.buckets[idx].name !== "object") {
      state.buckets[idx].name = {};
    }
    state.buckets[idx].name[lang] = val;
    const supported = window.i18n?.getSupportedLanguages ? window.i18n.getSupportedLanguages() : [];
    const targetLangs = supported.length > 0 ? supported : [lang];
    for (const code of targetLangs) {
      if (!state.buckets[idx].name[code]) state.buckets[idx].name[code] = val;
    }
  }

  function addBucket() {
    const id = `custom_${Date.now()}`;
    const bMeta = window.utils?.getBucketMeta
      ? window.utils.getBucketMeta(null, state.buckets.length, state.buckets)
      : { color: "#56B4E9" };
    const label = window.i18n.t("wizard_new_bucket_default");
    const nameMap = window.utils.buildSupportedLanguageMap(label);
    state.buckets.push({
      id: id,
      name: nameMap,
      color: bMeta.color || "#56B4E9"
    });
    renderBucketsList();
    window.wizard?.updateWizardAdvancedSummaryBadge?.();
  }

  function removeBucket(idx) {
    if (state.buckets.length <= 1) {
      if (window.utils?.showToast) {
        window.utils.showToast(window.i18n.t("wizard_min_one_bucket_toast"), "warning");
      }
      return;
    }
    state.buckets.splice(idx, 1);
    renderBucketsList();
    window.wizard?.updateWizardAdvancedSummaryBadge?.();
  }

  // ---------------- Groups & Players Management ----------------
  function _countForcedCards(val) {
    if (!val) return 0;
    return String(val).split(/[,;\s]+/).map(s => s.trim()).filter(Boolean).length;
  }

  function _getGroupAdvancedTitle(g) {
    const selected = (g.categories || []).length;
    const total = state.categories.length;
    return window.i18n.t("wizard_group_adv_title", { selected, total });
  }

  function _getGroupAdvancedBadge(g) {
    const selected = (g.categories || []).length;
    const total = state.categories.length;
    const forced = _countForcedCards(g.forced_cards);
    if (forced > 0) {
      return window.i18n.t("wizard_group_adv_badge_forced", { selected, total, forced });
    }
    return `${selected}/${total}`;
  }

  function updateGroupAdvancedSummary(gIdx) {
    const g = state.groups[gIdx];
    if (!g) return;
    const titleEl = document.querySelector(`.wizard-group-advanced-title[data-gidx="${gIdx}"]`);
    if (titleEl) titleEl.textContent = _getGroupAdvancedTitle(g);
    const badgeEl = document.querySelector(`.wizard-group-advanced-badge[data-gidx="${gIdx}"]`);
    if (badgeEl) badgeEl.textContent = _getGroupAdvancedBadge(g);
    if ((g.categories || []).length > 0) {
      window.wizard?.clearGroupCategoriesError?.(gIdx);
    }
  }

  function _bindGroupDetailsToggle(container) {
    if (container.dataset.toggleBound) return;
    container.dataset.toggleBound = "1";
    container.addEventListener("toggle", (e) => {
      const details = e.target;
      if (details?.classList?.contains("wizard-group-advanced-details")) {
        const idx = Number.parseInt(details.dataset.gidx, 10);
        if (!Number.isNaN(idx) && state.groups[idx]) {
          state.groups[idx]._advancedOpen = details.open;
        }
      }
    }, true);
  }

  function renderGroupsList() {
    const container = document.getElementById("wizard-groups-container");
    if (!container) return;
    _bindGroupDetailsToggle(container);
    const esc = (window.utils?.escapeHtml) || (s => s);

    container.innerHTML = state.groups.map((g, gIdx) => {
      const groupCats = Array.isArray(g.categories) ? g.categories : [];
      const groupPlayers = Array.isArray(g.players) ? g.players : [];
      const catsHtml = state.categories.map((cat, cIdx) => {
        const checked = groupCats.includes(cat) ? "checked" : "";
        return `
          <label class="category-checkbox-label">
            <input type="checkbox" ${checked} data-change-action="toggle-group-category" data-gidx="${gIdx}" data-cidx="${cIdx}">
            <span>${esc(cat)}</span>
          </label>
        `;
      }).join("");

      const removeText = window.i18n.t("common_remove_btn");
      const playerPlaceholder = esc(window.i18n.t("wizard_player_name_placeholder"));
      const groupPlaceholder = esc(window.i18n.t("wizard_group_name_placeholder"));
      const forcedLabel = esc(window.i18n.t("wizard_forced_cards_label"));
      const playersHtml = groupPlayers.map((p, pIdx) => `
        <div class="wizard-item-row">
          <input type="text" class="form-control" value="${esc(p)}" data-player-input="true" data-input-action="update-player-name" data-gidx="${gIdx}" data-pidx="${pIdx}" placeholder="${playerPlaceholder}" aria-label="${playerPlaceholder}">
          <button type="button" class="btn btn-secondary btn-sm" data-action="remove-player" data-gidx="${gIdx}" data-pidx="${pIdx}" title="${esc(removeText)}" aria-label="${esc(removeText)}">${window.icons?.svg ? window.icons.svg("x", 13) : "✕"}</button>
        </div>
      `).join("");

      const openAttr = g._advancedOpen ? " open" : "";

      return `
        <div class="group-card" data-gidx="${gIdx}">
          <div class="group-card-header">
            <div class="wizard-group-name-wrap">
              <input type="text" id="wizard-group-name-${gIdx}" class="form-control wizard-group-name-input" value="${esc(g.name)}" data-input-action="update-group-name" data-blur-action="wizard-validate-group-name" data-gidx="${gIdx}" data-error="wizard-group-name-error-${gIdx}" aria-invalid="false" placeholder="${groupPlaceholder}" aria-label="${groupPlaceholder}" required>
              <div id="wizard-group-name-error-${gIdx}" class="wizard-field-error is-hidden"></div>
            </div>
            <button type="button" class="btn btn-danger btn-sm" data-action="remove-group" data-gidx="${gIdx}">${esc(removeText)}</button>
          </div>

          <div class="form-group mt-xs mb-sm">
            <label class="form-label">${esc(window.i18n.t("wizard_group_players_label"))}</label>
            <div class="wizard-players-list">
              ${playersHtml}
            </div>
            <div id="wizard-group-players-error-${gIdx}" class="wizard-field-error is-hidden"></div>
            <button type="button" class="btn btn-secondary btn-sm mt-xs" data-action="add-player" data-gidx="${gIdx}">${esc(window.i18n.t("wizard_add_player_btn"))}</button>
          </div>

          <details class="wizard-group-advanced-details" data-gidx="${gIdx}"${openAttr}>
            <summary class="wizard-group-advanced-summary">
              <span class="flex-row-gap-sm">
                ${window.icons?.svg ? window.icons.svg("sliders", 14) : ""}
                <span class="wizard-group-advanced-title" data-gidx="${gIdx}">${esc(_getGroupAdvancedTitle(g))}</span>
              </span>
              <span class="badge wizard-advanced-badge wizard-group-advanced-badge" data-gidx="${gIdx}">${esc(_getGroupAdvancedBadge(g))}</span>
            </summary>
            <div class="wizard-group-advanced-body">
              <div class="form-group mb-0">
                <label class="form-label">${esc(window.i18n.t("wizard_assigned_categories_label"))}</label>
                <div class="wizard-group-cat-actions">
                  <button type="button" class="btn btn-secondary btn-sm" data-action="select-all-group-categories" data-gidx="${gIdx}">${esc(window.i18n.t("wizard_select_all_btn"))}</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-action="clear-all-group-categories" data-gidx="${gIdx}">${esc(window.i18n.t("wizard_clear_all_btn"))}</button>
                </div>
                <div id="wizard-group-cats-error-${gIdx}" class="wizard-field-error is-hidden"></div>
                <div class="category-grid" id="wizard-group-cats-${gIdx}">
                  ${catsHtml}
                </div>
              </div>

              <div class="form-group wizard-forced-cards-group mb-0">
                <label class="form-label wizard-forced-cards-label flex-row-gap-xs">${window.icons?.svg ? window.icons.svg("target", 14) : ""} <span>${forcedLabel}</span></label>
                <input type="text" class="form-control form-control-sm wizard-forced-cards-input" placeholder="${esc(window.i18n.t("wizard_forced_cards_placeholder"))}" aria-label="${forcedLabel}" value="${esc(g.forced_cards || "")}" data-input-action="update-group-forced-cards" data-gidx="${gIdx}">
                <div class="form-hint wizard-forced-cards-hint">
                  ${esc(window.i18n.t("wizard_forced_cards_hint"))}
                </div>
              </div>
            </div>
          </details>
        </div>
      `;
    }).join("");
    window.wizard?.updateStickySummary?.();
  }

  function updateGroupForcedCards(gIdx, val) {
    if (state.groups[gIdx]) {
      state.groups[gIdx].forced_cards = val;
      updateGroupAdvancedSummary(gIdx);
    }
  }

  function updateGroupName(gIdx, name) {
    if (state.groups[gIdx]) {
      state.groups[gIdx].name = name;
      if (name.trim()) {
        const input = document.getElementById(`wizard-group-name-${gIdx}`);
        if (input) window.wizard?.validateGroupNameOnBlur?.(input);
      }
    }
  }

  function toggleGroupCategory(gIdx, cat, isChecked) {
    if (!state.groups[gIdx]) return;
    if (isChecked) {
      if (!state.groups[gIdx].categories.includes(cat)) {
        state.groups[gIdx].categories.push(cat);
      }
    } else {
      state.groups[gIdx].categories = state.groups[gIdx].categories.filter(c => c !== cat);
    }
  }

  function toggleGroupCategoryByIdx(gIdx, cIdx, isChecked) {
    if (!state.groups[gIdx] || cIdx < 0 || cIdx >= state.categories.length) return;
    const cat = state.categories[cIdx];
    toggleGroupCategory(gIdx, cat, isChecked);
    updateGroupAdvancedSummary(gIdx);
  }

  function selectAllGroupCategories(gIdx) {
    if (!state.groups[gIdx]) return;
    state.groups[gIdx].categories = [...state.categories];
    renderGroupsList();
  }

  function clearAllGroupCategories(gIdx) {
    if (!state.groups[gIdx]) return;
    state.groups[gIdx].categories = [];
    renderGroupsList();
  }

  function addGroup() {
    state.groups.push({
      name: window.i18n.t("wizard_default_team_name", { index: state.groups.length + 1 }),
      categories: [...state.categories],
      players: [window.i18n.t("wizard_default_player_name", { index: 1 })]
    });
    renderGroupsList();
  }

  function removeGroup(gIdx) {
    if (state.groups.length <= 1) {
      if (window.utils?.showToast) {
        window.utils.showToast(window.i18n.t("wizard_min_one_group_toast"), "warning");
      }
      return;
    }
    state.groups.splice(gIdx, 1);
    renderGroupsList();
  }

  function addPlayer(gIdx) {
    if (!state.groups[gIdx]) return;
    state.groups[gIdx].players.push(
      window.i18n.t("wizard_default_player_name", { index: state.groups[gIdx].players.length + 1 })
    );
    renderGroupsList();
  }

  function removePlayer(gIdx, pIdx) {
    if (!state.groups[gIdx]) return;
    if (state.groups[gIdx].players.length <= 1) {
      if (window.utils?.showToast) {
        window.utils.showToast(window.i18n.t("wizard_min_one_player_toast"), "warning");
      }
      return;
    }
    state.groups[gIdx].players.splice(pIdx, 1);
    renderGroupsList();
  }

  function updatePlayerName(gIdx, pIdx, val) {
    if (state.groups[gIdx]?.players[pIdx] !== undefined) {
      state.groups[gIdx].players[pIdx] = val;
    }
  }

  // ---------------- Deck Size Selection ----------------
  function _selectDeckSizeOption(opt) {
    document.querySelectorAll(".deck-size-option").forEach(o => {
      o.classList.remove("selected");
      o.setAttribute("aria-pressed", "false");
    });
    opt.classList.add("selected");
    opt.setAttribute("aria-pressed", "true");
    const val = opt.dataset.deckSize;
    const wrapper = document.getElementById("custom-deck-size-input-wrapper");
    if (val === "custom") {
      if (wrapper) wrapper.style.display = "block";
      const customInput = document.getElementById("custom-deck-size-val");
      const fallbackSize = window.wizardPresets?.getDefaultCoreDeckSize?.() || state.deckSize || 1;
      state.deckSize = (customInput ? Number.parseInt(customInput.value, 10) : Number.NaN) || fallbackSize;
    } else {
      if (wrapper) wrapper.style.display = "none";
      state.deckSize = Number.parseInt(val, 10);
    }
    window.wizard?.updateStickySummary?.();
  }

  function _handleCustomDeckSizeInput(e, customInput) {
    const presetCap = (state.selectedPreset && state.selectedPreset !== "core" && state.selectedPreset !== "custom")
      ? window.wizardPresets?.getPresetCardCount?.(state.selectedPreset)
      : null;
    const catalogTotal = window.utils?.getCatalogTotalCards?.() || 108;
    const maxAllowed = state.uploadedCustomDeck
      ? Math.min(200, state.uploadedCustomDeck.length)
      : (presetCap || catalogTotal);
    customInput.max = String(maxAllowed);
    const fallbackSize = window.wizardPresets?.getDefaultCoreDeckSize?.() || state.deckSize || 1;
    const parsed = Number.parseInt(e.target.value, 10) || fallbackSize;
    state.deckSize = Math.max(1, Math.min(maxAllowed, parsed));
    window.wizard?.updateStickySummary?.();
  }

  function setupDeckSizeOptions() {
    const container = document.getElementById("wizard-deck-size-group");
    if (container?.dataset?.bound === "true") return;
    if (container) container.dataset.bound = "true";

    document.querySelectorAll(".deck-size-option").forEach(opt => {
      opt.addEventListener("click", () => _selectDeckSizeOption(opt));
    });

    const customInput = document.getElementById("custom-deck-size-val");
    if (customInput) {
      customInput.addEventListener("input", (e) => _handleCustomDeckSizeInput(e, customInput));
    }
  }

  window.wizardForm = {
    _state: state,
    renderCategoriesList,
    updateCategoryName,
    addCategory,
    removeCategory,
    renderBucketsList,
    updateBucketColor,
    updateBucketName,
    addBucket,
    removeBucket,
    renderGroupsList,
    updateGroupForcedCards,
    updateGroupName,
    toggleGroupCategory,
    toggleGroupCategoryByIdx,
    selectAllGroupCategories,
    clearAllGroupCategories,
    addGroup,
    removeGroup,
    addPlayer,
    removePlayer,
    updatePlayerName,
    setupDeckSizeOptions
  };
})(window);
