/**
 * Application Modals, Global Card Lookup, Custom Threat Creation & Reset Dialogs for Cutover.
 * Part of Cutover Application Controller Suite.
 */

(function (window) {
  "use strict";

  // ---------------- Global Card Lookup Modal ----------------
  let allDeckCardsLookupCache = [];

  function _buildGameDeckLookupCache(gameDeckCards) {
    const reg = window.cardComponent?.globalCardsRegistry;
    const regCards = reg ? Object.values(reg) : [];
    const customCards = regCards.filter(c => c && (c.is_custom || c.custom || Number(c.id) >= 500));
    const cardMap = {};
    (gameDeckCards || []).forEach(c => { if (c?.id !== undefined) cardMap[String(c.id)] = c; });
    customCards.forEach(c => { if (c?.id !== undefined) cardMap[String(c.id)] = c; });
    return Object.values(cardMap);
  }

  function _mergeCardsIntoLookupCache(cards) {
    const cardMap = {};
    cards.forEach(c => { if (c?.id !== undefined) cardMap[String(c.id)] = c; });
    const reg = window.cardComponent?.globalCardsRegistry;
    if (reg) {
      Object.values(reg).forEach(c => {
        if (c?.id !== undefined) cardMap[String(c.id)] = c;
      });
    }
    return Object.values(cardMap);
  }

  async function _populateGlobalCardLookupCache() {
    const gameDeckCards = window.appPlayer?.getCurrentGameDeckCards?.();
    if (Array.isArray(gameDeckCards) && gameDeckCards.length > 0) {
      allDeckCardsLookupCache = _buildGameDeckLookupCache(gameDeckCards);
      return allDeckCardsLookupCache;
    }
    if (allDeckCardsLookupCache.length >= 20) return allDeckCardsLookupCache;
    const reg = window.cardComponent?.globalCardsRegistry;
    const totalCatalog = window.utils?.getCatalogTotalCards?.() || 0;
    if (reg && totalCatalog > 0 && Object.keys(reg).length >= totalCatalog) {
      allDeckCardsLookupCache = Object.values(reg);
      return allDeckCardsLookupCache;
    }
    try {
      const resp = await fetch("/api/cards");
      const data = await resp.json();
      if (typeof data.total_cards === "number" && data.total_cards > 0) {
        window.utils?.setCatalogTotalCards?.(data.total_cards);
      }
      if (data.cards) {
        allDeckCardsLookupCache = _mergeCardsIntoLookupCache(data.cards);
        window.cardComponent?.registerCards?.(allDeckCardsLookupCache);
      }
    } catch (e) {
      console.warn("Could not fetch global cards:", e);
      if (window.dnd && Array.isArray(window.dnd.allCards)) {
        allDeckCardsLookupCache = window.dnd.allCards;
      }
    }
    return allDeckCardsLookupCache;
  }

  async function openGlobalCardLookup() {
    const overlay = document.getElementById("global-lookup-modal-overlay");
    const input = document.getElementById("global-card-search-input");
    if (overlay) {
      window.utils.openDialog(overlay);
    }
    if (input) {
      input.value = "";
      input.focus();
    }

    await _populateGlobalCardLookupCache();
    handleGlobalCardSearch("");
  }

  function closeGlobalCardLookup() {
    const overlay = document.getElementById("global-lookup-modal-overlay");
    if (overlay) {
      window.utils.closeDialog(overlay);
    }
  }

  function _locText(val, lang, fallback = "") {
    return window.utils.getLocalizedText(val, lang, fallback);
  }

  function _buildLocalizedMap(text) {
    return window.utils.buildSupportedLanguageMap(text);
  }

  function _cardMatchesLookupQuery(c, q, lang) {
    if (!q) return true;
    const cid = String(c.id);
    const title = _locText(c.title, lang).toLowerCase();
    const desc = _locText(c.description, lang).toLowerCase();
    const cat = (c.category || "").toLowerCase();
    const catLocalized = (_locText(c.category_name, lang) ||
      (window.utils?.translateCategory ? window.utils.translateCategory(c.category, lang) : "")).toLowerCase();
    return cid === q || cid === q.replace("#", "") || title.includes(q) || desc.includes(q) || cat.includes(q) || catLocalized.includes(q);
  }

  function _renderLookupItemHtml(c, lang, esc) {
    const title = esc(_locText(c.title, lang) || window.i18n.t("card_number_label", { id: c.id }));
    const meta = window.utils?.getCardMeta ? window.utils.getCardMeta(c.category) : { icon: "", color: "#38bdf8", textDark: "#7dd3fc", textLight: "#0369a1", symbol: "●" };
    const catName = _locText(c.category_name, lang) ||
      (window.utils?.translateCategory ? window.utils.translateCategory(c.category, lang) : (c.category || ""));
    const symbol = meta.symbol ? `<span aria-hidden="true" class="lookup-cat-symbol">${meta.symbol}</span>` : "";
    const cardIdStr = esc(String(c.id));
    return `
        <button type="button" class="global-lookup-item" data-action="lookup-view-card" data-card-id="${cardIdStr}">
          <div class="lookup-item-header">
            <span class="accessible-badge lookup-item-badge" data-badge-dark="${esc(meta.textDark || meta.color)}" data-badge-light="${esc(meta.textLight || meta.border || meta.color)}">${symbol}#${cardIdStr}</span>
            <span class="lookup-item-cat">${esc(catName)}</span>
          </div>
          <div class="lookup-item-title">${title}</div>
        </button>
      `;
  }

  function handleGlobalCardSearch(query) {
    const container = document.getElementById("global-card-search-results");
    if (!container) return;

    const esc = (window.utils?.escapeHtml) || (s => s);
    const q = (query || "").trim().toLowerCase();
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";

    const cards = allDeckCardsLookupCache.filter(c => _cardMatchesLookupQuery(c, q, lang));
    if (cards.length === 0) {
      const emptyMsg = window.i18n.t("common_no_results_found");
      container.innerHTML = `<div class="lookup-empty-state">${esc(emptyMsg)}</div>`;
      return;
    }

    const lookupHtml = cards.map(c => _renderLookupItemHtml(c, lang, esc)).join("");
    if (window.utils?.setHtml) {
      window.utils.setHtml(container, lookupHtml);
    } else {
      container.innerHTML = lookupHtml;
    }
  }

  function viewCardFromLookup(cardId) {
    closeGlobalCardLookup();
    if (window.cardComponent?.cardModal) {
      window.cardComponent.cardModal.open(cardId);
    }
  }

  // ---------------- Guide, Shortcuts & Privacy Modals ----------------
  function openGuideModal() {
    const overlay = document.getElementById("guide-modal-overlay");
    if (overlay) {
      window.utils.openDialog(overlay);
    }
  }

  function closeGuideModal() {
    const overlay = document.getElementById("guide-modal-overlay");
    if (overlay) {
      window.utils.closeDialog(overlay);
    }
  }

  function openShortcutsModal() {
    openGuideModal();
    setTimeout(() => {
      const sc = document.getElementById("guide-shortcuts-section");
      if (sc && typeof sc.scrollIntoView === "function") {
        sc.scrollIntoView({ behavior: window.utils?.getScrollBehavior?.() || "smooth", block: "start" });
      }
    }, 100);
  }

  function openPrivacyModal() {
    const overlay = document.getElementById("privacy-modal-overlay");
    if (overlay) {
      window.utils.openDialog(overlay);
    }
  }

  function closePrivacyModal() {
    const overlay = document.getElementById("privacy-modal-overlay");
    if (overlay) {
      window.utils.closeDialog(overlay);
    }
  }

  function _clearInMemoryAppState() {
    window.utils?.storage?.clearMemory?.();
    window.cutoverCrypto?.clearAllKeys?.();
    window.dnd?.resetAllTriage?.({ skipServerSync: true, skipLocalWrite: true });
    if (window.dnd) {
      window.dnd.playerToken = null;
      window.dnd.playerName = "";
      window.dnd.groupName = "";
      window.dnd.playerId = "";
    }
    window.appPlayer?.clearActiveContext?.();
    window.timer?.stopGameTimerSync?.();
    ["player-name-display", "player-group-display"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = "";
    });
    const mergeFacInput = document.getElementById("merge-fac-name-input");
    if (mergeFacInput) mergeFacInput.value = "";
    window.facilitator?.lockFacilitatorDashboard?.({ silent: true, skipRedirect: true });
    window.facilitator?.resetMasterState?.({ skipServerSync: true, skipLocalWrite: true });
    window.merge?.clearMergedData?.();
    allDeckCardsLookupCache = [];
    if (window.cardComponent?.globalCardsRegistry) {
      window.cardComponent.globalCardsRegistry = Object.create(null);
    }
    window.utils?.clearPasswordInput?.("wizard-game-password");
    window.utils?.clearPasswordInput?.("unlock-password-input");
  }

  function purgeAllBrowserStorage() {
    window.utils?.storage?.removeByPrefixes?.(["cutover_", "master_", "fac_", "last_active_"], "local");
    window.utils?.storage?.clearSession?.();

    _clearInMemoryAppState();
    closePrivacyModal();
    window.utils?.showToast?.(window.i18n.t("privacy_storage_purged_toast"), "info");
  }

  // ---------------- Centralized Modal Closer ----------------
  const MODAL_CLOSERS = {
    "card-modal-overlay": () => window.cardComponent?.cardModal?.close?.(),
    "showcase-modal-overlay": () => {
      if (typeof window.facilitator?.closeShowcase === "function") window.facilitator.closeShowcase();
    },
    "note-detail-modal-overlay": () => window.cardComponent?.closeEnlargedNoteModal?.(),
    "custom-threat-modal-overlay": () => closeCustomThreatModal(),
    "timer-custom-modal-overlay": () => window.timer?.closeCustomTimerModal?.(),
    "global-lookup-modal-overlay": () => closeGlobalCardLookup(),
    "guide-modal-overlay": () => closeGuideModal(),
    "unlock-modal-overlay": () => {
      if (typeof window.facilitator?.cancelUnlockModal === "function") window.facilitator.cancelUnlockModal();
      else if (typeof window.facilitator?.closeUnlockModal === "function") window.facilitator.closeUnlockModal();
    },
    "privacy-modal-overlay": () => closePrivacyModal(),
    "confirm-reset-modal-overlay": () => closeConfirmResetModal(),
    "app-dialog-modal": () => window.utils?.closeAppDialog?.(false),
    "avatar-picker-modal-overlay": () => {
      const avOverlay = document.getElementById("avatar-picker-modal-overlay");
      if (avOverlay) {
        window.utils.closeDialog(avOverlay);
        setTimeout(() => { if (avOverlay.parentNode) avOverlay.remove(); }, 150);
      }
    }
  };

  function closeModal(modalId) {
    if (!modalId) return;
    const closer = MODAL_CLOSERS[modalId];
    if (closer) {
      closer();
      return;
    }

    const modal = document.getElementById(modalId);
    if (modal) {
      window.utils.closeDialog(modal);
    }
  }

  // ---------------- Custom Threat Modal Controller ----------------
  let activeCustomThreatContext = "player";

  function _collectLocalizedVariants(obj) {
    if (!obj || typeof obj !== "object") return [];
    const src = obj.name && typeof obj.name === "object" ? obj.name : obj;
    return Object.entries(src)
      .filter(([k, v]) => k !== "id" && k !== "i18nKey" && typeof v === "string" && v)
      .map(([, v]) => v);
  }

  function _collectCustomCategories(seenCanonical, lang) {
    const items = [];
    const reg = window.cardComponent?.globalCardsRegistry;
    if (!reg) return items;

    Object.values(reg).forEach(c => {
      if (!c || (!c.category && !c.category_name)) return;
      const catObj = (window.utils?.getCategoryNameObject)
        ? window.utils.getCategoryNameObject(c.category_name || c.category)
        : _buildLocalizedMap(c.category);
      const variants = _collectLocalizedVariants(catObj);
      const canonical = catObj.id || variants[0] || String(c.category || "");
      const alreadySeen = seenCanonical.has(canonical) || variants.some(v => seenCanonical.has(v));
      if (!alreadySeen) {
        seenCanonical.add(canonical);
        variants.forEach(v => seenCanonical.add(v));
        items.push({
          canonical: canonical,
          name: _locText(catObj, lang, canonical)
        });
      }
    });
    return items;
  }

  function _buildCategoryItemsList(lang) {
    const categoryItems = [];
    const seenCanonical = new Set();

    (window.utils?.STANDARD_CATEGORIES || []).forEach(sc => {
      const variants = _collectLocalizedVariants(sc);
      const canonical = sc.id || variants[0] || "";
      categoryItems.push({
        canonical: canonical,
        name: _locText(sc, lang, canonical)
      });
      if (canonical) seenCanonical.add(canonical);
      variants.forEach(v => seenCanonical.add(v));
    });

    const customItems = _collectCustomCategories(seenCanonical, lang);
    return categoryItems.concat(customItems);
  }

  function _applyCategorySelectInitialValue(catSelect, categoryItems, preserveSelection, lang) {
    if (preserveSelection === "__custom__") {
      catSelect.value = "__custom__";
      return;
    }
    if (preserveSelection) {
      const targetName = window.utils?.translateCategory
        ? window.utils.translateCategory(preserveSelection, lang)
        : preserveSelection;
      const exists = Array.from(catSelect.options).some(opt => opt.value === targetName);
      catSelect.value = exists ? targetName : (categoryItems[0]?.name || "");
      return;
    }
    catSelect.value = categoryItems[0] ? categoryItems[0].name : "";
  }

  function populateCustomThreatCategories(preserveSelection = null) {
    const catSelect = document.getElementById("custom-threat-category-select");
    if (!catSelect) return;

    const esc = window.utils?.escapeHtml || (s => s);
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const categoryItems = _buildCategoryItemsList(lang);
    const customPrompt = window.i18n.t("card_custom_category_prompt");
    catSelect.innerHTML = categoryItems.map(item =>
      `<option value="${esc(item.name)}" data-canonical="${esc(item.canonical)}">${esc(item.name)}</option>`
    ).join("") + `<option value="__custom__">${esc(customPrompt)}</option>`;

    _applyCategorySelectInitialValue(catSelect, categoryItems, preserveSelection, lang);
    handleCustomThreatCategorySelect(catSelect.value);
  }

  function _setupCustomThreatBuckets(context, lang, esc) {
    const bucketGroup = document.getElementById("custom-threat-bucket-group");
    const bucketSelect = document.getElementById("custom-threat-bucket");
    if (!bucketGroup || !bucketSelect) return;

    if (context === "player") {
      bucketGroup.style.display = "block";
      const handLabel = window.i18n.t("player_hand_unassigned_label");
      let opts = `<option value="hand">${esc(handLabel)}</option>`;
      if (window.dnd?.buckets) {
        window.dnd.buckets.forEach(b => {
          const bName = _locText(b.name, lang, b.id || "");
          opts += `<option value="${esc(b.id)}">${esc(bName)}</option>`;
        });
      }
      bucketSelect.innerHTML = opts;
      bucketSelect.value = "hand";
    } else {
      bucketGroup.style.display = "none";
    }
  }

  function openCustomThreatModal(context = "player") {
    activeCustomThreatContext = context;
    const overlay = document.getElementById("custom-threat-modal-overlay");
    if (!overlay) return;

    const esc = (window.utils?.escapeHtml) || (s => s);
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";

    const titleInput = document.getElementById("custom-threat-title");
    if (titleInput) titleInput.value = "";
    const descInput = document.getElementById("custom-threat-desc");
    if (descInput) descInput.value = "";
    const catCustomInput = document.getElementById("custom-threat-category-custom");
    if (catCustomInput) {
      catCustomInput.value = "";
      catCustomInput.style.display = "none";
    }

    populateCustomThreatCategories();
    _setupCustomThreatBuckets(context, lang, esc);

    window.utils.openDialog(overlay);

    if (titleInput) {
      setTimeout(() => titleInput.focus(), 50);
    }
  }

  function closeCustomThreatModal() {
    const overlay = document.getElementById("custom-threat-modal-overlay");
    if (overlay) {
      window.utils.closeDialog(overlay);
    }
  }

  function handleCustomThreatCategorySelect(val) {
    const customInput = document.getElementById("custom-threat-category-custom");
    if (customInput) {
      if (val === "__custom__") {
        customInput.style.display = "block";
        customInput.focus();
      } else {
        customInput.style.display = "none";
      }
    }
  }

  function getCustomThreatTitleWarning() {
    return window.i18n.t("card_custom_threat_title_required_toast");
  }

  function _resolveCustomThreatCategory(catSelect, catCustom) {
    let categoryRaw = window.i18n.t("common_general_category");
    let canonicalFromOpt = null;
    if (catSelect) {
      if (catSelect.value === "__custom__" && catCustom?.value.trim()) {
        categoryRaw = catCustom.value.trim();
      } else if (catSelect.value && catSelect.value !== "__custom__") {
        categoryRaw = catSelect.value;
        const selectedOpt = catSelect.options[catSelect.selectedIndex];
        if (selectedOpt?.dataset.canonical) {
          canonicalFromOpt = selectedOpt.dataset.canonical;
        }
      }
    }

    const catObj = (window.utils?.getCategoryNameObject)
      ? window.utils.getCategoryNameObject(categoryRaw)
      : _buildLocalizedMap(categoryRaw);

    const finalCategory = canonicalFromOpt || categoryRaw;
    const finalCategoryName = { ..._buildLocalizedMap(canonicalFromOpt || categoryRaw), ...catObj };

    return {
      category: finalCategory,
      finalCategoryName: finalCategoryName
    };
  }

  function submitCustomThreat() {
    const titleInput = document.getElementById("custom-threat-title");
    if (!titleInput?.value.trim()) {
      window.utils?.showToast?.(getCustomThreatTitleWarning(), "warning");
      if (titleInput) titleInput.focus();
      return;
    }
    const title = titleInput.value.trim();

    const catSelect = document.getElementById("custom-threat-category-select");
    const catCustom = document.getElementById("custom-threat-category-custom");
    const { category, finalCategoryName } = _resolveCustomThreatCategory(catSelect, catCustom);

    const descInput = document.getElementById("custom-threat-desc");
    const description = descInput ? descInput.value.trim() : "";

    const bucketSelect = document.getElementById("custom-threat-bucket");
    const targetBucket = bucketSelect ? bucketSelect.value : "hand";

    const cardData = {
      title: _buildLocalizedMap(title),
      category: category,
      category_name: finalCategoryName,
      description: _buildLocalizedMap(description)
    };

    if (activeCustomThreatContext === "player" && window.dnd?.addCustomCard) {
      window.dnd.addCustomCard(cardData, targetBucket);
    } else if (window.facilitator?.addFacilitatorCustomCard) {
      window.facilitator.addFacilitatorCustomCard(cardData);
    } else if (window.dnd?.addCustomCard) {
      window.dnd.addCustomCard(cardData, targetBucket);
    }

    closeCustomThreatModal();
  }

  // ---------------- Reset / Clear Triage State Confirmation ----------------
  let activeResetContext = "player";

  function _getStorageNum(key) {
    const raw = window.utils?.storage?.get(key);
    return Number.parseInt(raw, 10) || 0;
  }

  function _setStorageVal(key, val) {
    const ttlMs = window.utils?.RETENTION_MS;
    window.utils?.storage?.set(key, val, ttlMs);
  }

  function _buildExportStatusResult(lastExport, lastMod, hasAnswers) {
    return {
      hasExported: lastExport > 0,
      hasModifiedSinceExport: lastExport > 0 && lastMod > lastExport,
      hasAnswers: Boolean(hasAnswers),
      lastExportTime: lastExport,
      lastModifiedTime: lastMod
    };
  }

  function _getPlayerExportStatus(dnd) {
    const key = dnd.getStorageKey ? dnd.getStorageKey() : `cutover_state_${dnd.gameId}_${dnd.playerId || "player"}`;
    const lastExport = dnd.lastExportTime || _getStorageNum("cutover_exported_" + key);
    const lastMod = dnd.lastModifiedTime || _getStorageNum("cutover_modified_" + key);
    const hasAnswers = dnd.hasAnyAnswers ? dnd.hasAnyAnswers() : (Object.keys(dnd.cardPlacements || {}).length > 0);
    return _buildExportStatusResult(lastExport, lastMod, hasAnswers);
  }

  function _getFacilitatorExportStatus() {
    const facData = window.facilitator?.getData?.() || null;
    const gameId = window.facilitator?.getGameId?.() || facData?.game_id || "";
    return _buildExportStatusResult(
      _getStorageNum("cutover_fac_exported_" + gameId),
      _getStorageNum("cutover_fac_modified_" + gameId),
      true
    );
  }

  function _getMergeExportStatus() {
    const hasAnswers = Boolean(window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData);
    return _buildExportStatusResult(
      _getStorageNum("cutover_merge_exported"),
      _getStorageNum("cutover_merge_modified"),
      hasAnswers
    );
  }

  function getTriageExportStatus(context = "player") {
    if (context === "player" && window.dnd) return _getPlayerExportStatus(window.dnd);
    if (context === "facilitator") return _getFacilitatorExportStatus();
    if (context === "merge") return _getMergeExportStatus();
    return _buildExportStatusResult(0, 0, false);
  }

  function _setResetModalDisplay(warnExport, warnModified, exportedInfo, state) {
    if (warnExport) warnExport.style.display = state === "not_exported" ? "flex" : "none";
    if (warnModified) warnModified.style.display = state === "modified" ? "flex" : "none";
    if (exportedInfo) exportedInfo.style.display = state === "exported" ? "block" : "none";
  }

  function _updateResetModalExportBtn(exportBtn, text, i18nKey) {
    if (!exportBtn) return;
    exportBtn.style.display = "inline-flex";
    const labelEl = exportBtn.querySelector(".btn-label");
    if (labelEl) {
      labelEl.textContent = text;
      if (i18nKey) {
        labelEl.dataset.i18n = i18nKey;
      } else {
        delete labelEl.dataset.i18n;
      }
      return;
    }
    const iconHtml = window.icons?.svg ? `${window.icons.svg("download", 14)} ` : "";
    const esc = window.utils?.escapeHtml || (s => String(s ?? ""));
    const labelAttr = i18nKey ? ` data-i18n="${esc(i18nKey)}"` : "";
    exportBtn.innerHTML = `${iconHtml}<span class="btn-label"${labelAttr}>${esc(text)}</span>`;
    delete exportBtn.dataset.i18n;
  }

  function _resolveResetModalConfig(status) {
    if (!status.hasExported) {
      return {
        state: "not_exported",
        btnText: window.i18n.t("player_export_first_btn"),
        i18nKey: "player_export_first_btn"
      };
    }
    if (status.hasModifiedSinceExport) {
      return {
        state: "modified",
        btnText: window.i18n.t("player_export_updated_first_btn"),
        i18nKey: "player_export_updated_first_btn"
      };
    }
    return {
      state: "exported",
      btnText: window.i18n.t("player_reexport_results_btn"),
      i18nKey: null
    };
  }

  function _updateResetModalExportStatusUI(status, warnExport, warnModified, exportedInfo, exportBtn) {
    const { state, btnText, i18nKey } = _resolveResetModalConfig(status);
    _setResetModalDisplay(warnExport, warnModified, exportedInfo, state);
    _updateResetModalExportBtn(exportBtn, btnText, i18nKey);
  }

  function promptResetTriageData(context = "player") {
    activeResetContext = context;
    const overlay = document.getElementById("confirm-reset-modal-overlay");
    if (!overlay) return;

    const warnExport = document.getElementById("reset-export-warning");
    const warnModified = document.getElementById("reset-modified-warning");
    const exportedInfo = document.getElementById("reset-already-exported-info");
    const exportBtn = document.getElementById("reset-modal-export-btn");

    const status = getTriageExportStatus(context);

    _updateResetModalExportStatusUI(status, warnExport, warnModified, exportedInfo, exportBtn);

    window.utils.openDialog(overlay);
  }

  function closeConfirmResetModal() {
    const overlay = document.getElementById("confirm-reset-modal-overlay");
    if (!overlay) return;
    window.utils.closeDialog(overlay);
  }

  function _exportPlayerBeforeReset() {
    window.dnd?.exportMarkdownReport?.();
  }

  function _exportFacilitatorBeforeReset() {
    window.facilitator?.exportFacilitatorMarkdownReport?.();
    const facData = window.facilitator?.getData?.();
    const gameId = window.facilitator?.getGameId?.() || facData?.game_id || "";
    if (gameId) {
      _setStorageVal("cutover_fac_exported_" + gameId, String(Date.now()));
    }
  }

  function _exportMergeBeforeReset() {
    window.merge?.exportMergedMarkdownReport?.();
    _setStorageVal("cutover_merge_exported", String(Date.now()));
  }

  function _dispatchExportBeforeReset() {
    if (activeResetContext === "player") {
      _exportPlayerBeforeReset();
    } else if (activeResetContext === "facilitator") {
      _exportFacilitatorBeforeReset();
    } else if (activeResetContext === "merge") {
      _exportMergeBeforeReset();
    } else {
      window.dnd?.exportMarkdownReport?.();
    }
  }

  function handleExportBeforeReset() {
    _dispatchExportBeforeReset();

    const warnExport = document.getElementById("reset-export-warning");
    const warnModified = document.getElementById("reset-modified-warning");
    const exportedInfo = document.getElementById("reset-already-exported-info");
    const exportBtn = document.getElementById("reset-modal-export-btn");

    if (warnExport) warnExport.style.display = "none";
    if (warnModified) warnModified.style.display = "none";
    if (exportedInfo) exportedInfo.style.display = "block";
    if (exportBtn) {
      _updateResetModalExportBtn(exportBtn, window.i18n.t("player_reexport_results_btn"), null);
    }
  }

  function executeResetTriageData() {
    if (activeResetContext === "player" && window.dnd?.resetAllTriage) {
      window.dnd.resetAllTriage();
    } else if (activeResetContext === "facilitator" && window.facilitator?.resetMasterState) {
      window.facilitator.resetMasterState();
    } else if (activeResetContext === "merge" && window.merge?.clearMergedData) {
      window.merge.clearMergedData(true);
    } else if (window.dnd?.resetAllTriage) {
      window.dnd.resetAllTriage();
    }

    closeConfirmResetModal();
    if (window.utils?.showToast) {
      window.utils.showToast(window.i18n.t("player_answers_cleared_toast"), "success");
    }
  }

  window.appModals = {
    populateLookupCache: _populateGlobalCardLookupCache,
    openGlobalCardLookup,
    handleGlobalCardSearch,
    viewCardFromLookup,
    openGuideModal,
    openShortcutsModal,
    openPrivacyModal,
    closePrivacyModal,
    purgeAllBrowserStorage,
    closeModal,
    openCustomThreatModal,
    populateCustomThreatCategories,
    handleCustomThreatCategorySelect,
    submitCustomThreat,
    promptResetTriageData,
    handleExportBeforeReset,
    executeResetTriageData
  };
})(window);
