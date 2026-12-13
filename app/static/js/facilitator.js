/**
 * Facilitator Dashboard, KPIs, Custom Threats & Master State Synchronization Module for Cutover.
 * Part of Cutover Facilitator Suite.
 */

(function (window) {
  "use strict";

  window.facilitator = window.facilitator || {};

  let currentFacilitatorGameId = null;
  let currentFacilitatorData = null;
  let _facilitatorMasterStateDirty = false;
  let _lastTimerInitGameId = null;

  // Shared state bridge for facilitator modules
  window.facilitator.getData = () => currentFacilitatorData;
  window.facilitator.setCurrentData = (d) => { currentFacilitatorData = d; };
  window.facilitator.getGameId = () => currentFacilitatorGameId;
  window.facilitator.setCurrentGameId = (id) => { currentFacilitatorGameId = id; };
  window.facilitator.isMasterStateDirty = () => _facilitatorMasterStateDirty;
  window.facilitator.getLastTimerInitGameId = () => _lastTimerInitGameId;
  window.facilitator.setLastTimerInitGameId = (id) => { _lastTimerInitGameId = id; };

  function _facSvg(name, size = 14, fallback = "") {
    return window.icons?.svg ? window.icons.svg(name, size) : fallback;
  }

  function getFacilitatorTriageKpiHtml(isSyncEnabled, uniqueCardsTriaged, totalCards, triagePercent) {
    if (isSyncEnabled) {
      return `
        <div class="kpi-card fac-kpi-card">
          <div class="kpi-value">${uniqueCardsTriaged} / ${totalCards}</div>
          <div class="kpi-label">${window.i18n.t("fac_kpi_triaged_threats")} (${triagePercent}%)</div>
        </div>
      `;
    }
    return `
      <div class="kpi-card fac-kpi-card fac-kpi-card-privacy">
        <div class="kpi-value flex-row-gap-xs">${_facSvg("shield", 20)} Zero-Knowledge</div>
        <div class="kpi-label">${window.i18n.t("fac_kpi_privacy_active")}</div>
      </div>
    `;
  }

  function getFacilitatorConflictKpiHtml(isSyncEnabled, conflictCount) {
    if (isSyncEnabled) {
      return `
        <div class="kpi-card fac-kpi-card ${conflictCount > 0 ? "kpi-card-warning" : ""}">
          <div class="kpi-value">${conflictCount}</div>
          <div class="kpi-label">${window.i18n.t("fac_kpi_conflicts")}</div>
        </div>
      `;
    }
    return "";
  }

  function getShowcasePlacementChipStatus(handled) {
    if (handled) {
      return `<span class="badge badge-success showcase-chip-handled-badge">${_facSvg("check", 12, "✓")} ${window.i18n.t("card_handled_label")}</span>`;
    }
    return "";
  }

  function submitFacilitatorQuickNote(cardId) {
    const cid = window.utils?.escapeCssAttr ? window.utils.escapeCssAttr(cardId) : String(cardId);
    const inp = document.querySelector(`.fac-quick-note-input[data-card-id="${cid}"]`);
    if (!inp || !inp.value.trim()) return;
    const text = inp.value.trim();
    const prioEl = document.querySelector(`.fac-quick-note-priority[data-card-id="${cid}"]`);
    const ownerEl = document.querySelector(`.fac-quick-note-owner[data-card-id="${cid}"]`);
    const priority = prioEl?.value || null;
    const owner = window.utils?.normalizeNoteOwner ? window.utils.normalizeNoteOwner(ownerEl?.value) : (ownerEl?.value?.trim() || null);
    inp.value = "";
    if (prioEl) prioEl.value = "";
    if (ownerEl) ownerEl.value = "";
    if (window.facilitator.addMasterNote) {
      window.facilitator.addMasterNote(cardId, text, priority, owner);
    }
  }

  // ---------------- Custom Threats Creation ----------------
  function _computeNextFacilitatorCustomCardId(mergedData) {
    const curCards = currentFacilitatorData?.deck_cards || [];
    const mergedThreats = mergedData?.threats || [];
    const allIds = [
      ...curCards.map(c => c.id),
      ...mergedThreats.map(t => t.id)
    ];
    const numIds = allIds.map(x => Number.parseInt(x, 10)).filter(n => !Number.isNaN(n));
    return (numIds.length > 0 ? Math.max(...numIds) : 100) + 1;
  }

  function _normalizeLocalizedOrString(val, fallback) {
    if (val && typeof val === "object") {
      const cleaned = {};
      for (const [k, v] of Object.entries(val)) {
        if (typeof v === "string" && v.trim()) cleaned[k] = v.trim();
      }
      if (Object.keys(cleaned).length > 0) return cleaned;
      return fallback;
    }
    return (typeof val === "string" ? val.trim() : "") || fallback;
  }

  function _buildFacilitatorCustomCard(cardData, nextId) {
    const customTitle = _normalizeLocalizedOrString(cardData.title, window.i18n.t("card_custom_threat_default_title"));
    const customDesc = _normalizeLocalizedOrString(cardData.description, "");
    const customCat = (typeof cardData.category === "string" ? cardData.category.trim() : "") || window.i18n.t("common_general_category");
    const card = {
      id: nextId,
      title: customTitle,
      description: customDesc,
      category: customCat,
      image_url: window.utils.sanitizeImageUrl(cardData.image_url),
      is_custom: true
    };
    if (cardData.category_name && typeof cardData.category_name === "object") {
      card.category_name = cardData.category_name;
    }
    return card;
  }

  function _attachCustomCardToLiveFacilitator(newCard) {
    if (!currentFacilitatorData.master_state) {
      currentFacilitatorData.master_state = { handled: {}, notes: {}, custom_cards: [] };
    }
    if (!Array.isArray(currentFacilitatorData.master_state.custom_cards)) {
      currentFacilitatorData.master_state.custom_cards = [];
    }
    currentFacilitatorData.master_state.custom_cards.push(newCard);

    if (!Array.isArray(currentFacilitatorData.deck_cards)) {
      currentFacilitatorData.deck_cards = [];
    }
    currentFacilitatorData.deck_cards.push(newCard);

    renderFacilitatorSummaryKPIs(currentFacilitatorData);
    window.facilitatorRegister?.renderMasterThreatRegister?.(currentFacilitatorData);
    saveFacilitatorMasterState();
  }

  function _attachCustomCardToOfflineMerge(newCard, mergedData, nextId) {
    if (!mergedData.threats) mergedData.threats = [];
    mergedData.threats.push({
      id: nextId,
      title: newCard.title,
      description: newCard.description,
      category: newCard.category,
      category_name: newCard.category_name,
      placements: [],
      notes: [],
      is_custom: true,
      is_conflict: false
    });
    mergedData.totalThreats = (mergedData.totalThreats || 0) + 1;

    try {
      const sKey = "cutover_offline_fac_custom_cards_" + (currentFacilitatorGameId || "merge");
      const list = window.utils?.storage?.getJson?.(sKey, []) || [];
      const safeList = Array.isArray(list) ? list : [];
      safeList.push(newCard);
      _setFacTtlStorage(sKey, safeList);
      _setFacTtlStorage("cutover_merge_modified", String(Date.now()));
    } catch (_) {}

    if (window.merge?.renderMergedDashboard) {
      window.merge.renderMergedDashboard();
    }
  }

  function addFacilitatorCustomCard(cardData) {
    const activeView = window.utils?.detectActiveView ? window.utils.detectActiveView() : "";
    const mergedData = window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData;
    const nextId = _computeNextFacilitatorCustomCardId(mergedData);
    const newCard = _buildFacilitatorCustomCard(cardData, nextId);

    window.cardComponent?.registerCards?.([newCard]);

    if (currentFacilitatorData && activeView !== "merge") {
      _attachCustomCardToLiveFacilitator(newCard);
    } else if (mergedData) {
      _attachCustomCardToOfflineMerge(newCard, mergedData, nextId);
    }

    if (window.facilitator.updateShowcaseDeck) {
      window.facilitator.updateShowcaseDeck(currentFacilitatorData);
    }
    const toastTitle = window.utils?.getLocalizedText
      ? window.utils.getLocalizedText(newCard.title)
      : String(newCard.title || "");
    window.utils?.showToast?.(
      window.i18n.t("fac_added_custom_threat", { id: nextId, title: toastTitle }),
      "success"
    );
    return newCard;
  }

  function _setFacTtlStorage(key, val) {
    const ttlMs = window.utils?.RETENTION_MS;
    window.utils?.storage?.set?.(key, val, ttlMs);
  }

  function recordFacilitatorModified(gameId = null) {
    const gId = gameId || currentFacilitatorGameId || currentFacilitatorData?.game_id || "";
    if (gId) {
      _setFacTtlStorage("cutover_fac_modified_" + gId, String(Date.now()));
    }
  }

  function recordFacilitatorExport(gameId = null) {
    const gId = gameId || currentFacilitatorGameId || currentFacilitatorData?.game_id || "";
    if (gId) {
      _setFacTtlStorage("cutover_fac_exported_" + gId, String(Date.now()));
    }
  }

  // ---------------- Handled Status Logic & Master State Sync ----------------
  function _handleMasterStateSaveResponse(resp, errData) {
    if (resp.ok) {
      _facilitatorMasterStateDirty = false;
      return;
    }
    _facilitatorMasterStateDirty = true;
    const msg = (errData?.error_code && window.utils?.getApiErrorMessage)
      ? window.utils.getApiErrorMessage(errData, resp.status)
      : window.i18n.t("fac_save_state_failed");
    window.utils?.showToast?.(msg, "error");
  }

  async function saveFacilitatorMasterState() {
    if (!currentFacilitatorData) return;
    recordFacilitatorModified();
    const gameId = currentFacilitatorGameId;
    const masterToken = window.utils?.storage?.getSession("master_token_" + gameId, "") || "";

    if (currentFacilitatorData.allow_server_sync !== true) {
      _setFacTtlStorage("cutover_fac_local_state_" + gameId, currentFacilitatorData.master_state || {});
      _facilitatorMasterStateDirty = false;
      return;
    }

    try {
      const headers = { "Content-Type": "application/json" };
      if (masterToken) headers["X-Master-Token"] = masterToken;
      const resp = await fetch(`/api/games/${encodeURIComponent(gameId)}/master-state`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          master_token: masterToken,
          master_state: currentFacilitatorData.master_state
        })
      });
      const errData = resp.ok ? null : await resp.json().catch(() => ({}));
      _handleMasterStateSaveResponse(resp, errData);
    } catch (err) {
      _facilitatorMasterStateDirty = true;
      console.error("Failed to save master state:", err);
      window.utils?.showToast?.(window.i18n.t("fac_save_state_network_err"), "error");
    }
  }

  function _togglePlayerHandled(cardId) {
    window.dnd.toggleHandled(cardId);
    if (window.facilitator.renderShowcaseCard) window.facilitator.renderShowcaseCard();
    if (window.cardComponent?.cardModal?.updateNotesSidebar) window.cardComponent.cardModal.updateNotesSidebar();
  }

  function _updateOfflineMergeHandledStorage(cid) {
    const cur = window.utils?.storage?.getJson?.("cutover_offline_fac_handled_merge", {}) || {};
    const newState = !cur[cid];
    if (newState) {
      cur[cid] = true;
    } else {
      delete cur[cid];
    }
    _setFacTtlStorage("cutover_offline_fac_handled_merge", cur);
    _setFacTtlStorage("cutover_merge_modified", String(Date.now()));
    return newState;
  }

  function _applyMergeCardHandledDom(cardEl, newState) {
    if (!cardEl) return;
    cardEl.classList.toggle("is-handled", Boolean(newState));
    const btn = cardEl.querySelector(".merge-handled-toggle-btn");
    if (!btn) return;
    if (newState) {
      btn.className = "btn btn-success btn-xs btn-inline-icon merge-handled-toggle-btn";
      btn.innerHTML = `${_facSvg("check", 12, "✓")} ${window.i18n.t("card_handled_label")}`;
      btn.setAttribute("aria-pressed", "true");
    } else {
      btn.className = "btn btn-secondary btn-xs btn-inline-icon merge-handled-toggle-btn";
      btn.innerHTML = `${_facSvg("clock", 12)} ${window.i18n.t("card_mark_handled_short_btn")}`;
      btn.setAttribute("aria-pressed", "false");
    }
  }

  function _updateMergeDashboardThreatHandled(cid, newState) {
    const escCid = window.utils?.escapeCssAttr ? window.utils.escapeCssAttr(cid) : String(cid);
    const cardEl = document.querySelector(`.merged-threat-card[data-card-id="${escCid}"], .merge-threat-card[data-card-id="${escCid}"]`);
    _applyMergeCardHandledDom(cardEl, newState);
    const mData = window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData;
    const th = Array.isArray(mData?.threats) ? mData.threats.find(t => String(t.id) === cid) : null;
    if (th) th.master_handled = newState;
  }

  function _toggleMergeMasterHandled(cid) {
    const newState = _updateOfflineMergeHandledStorage(cid);
    _updateMergeDashboardThreatHandled(cid, newState);
    if (window.facilitator.renderShowcaseCard) window.facilitator.renderShowcaseCard();
    if (window.cardComponent?.cardModal?.updateNotesSidebar) window.cardComponent.cardModal.updateNotesSidebar();
    recordFacilitatorModified();
  }

  function _toggleLiveMasterHandled(cardId) {
    if (!currentFacilitatorData) return;
    const cid = String(cardId);
    const numId = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId(cardId) : cardId;
    if (!currentFacilitatorData.master_state) {
      currentFacilitatorData.master_state = { handled: {}, notes: {} };
    }
    if (!currentFacilitatorData.master_state.handled) {
      currentFacilitatorData.master_state.handled = {};
    }
    const handledMap = currentFacilitatorData.master_state.handled;
    const curVal = !!(handledMap[cid] || (typeof numId === "number" && handledMap[numId]));
    const nextVal = !curVal;

    handledMap[cid] = nextVal;
    if (typeof numId === "number") handledMap[numId] = nextVal;

    renderFacilitatorSummaryKPIs(currentFacilitatorData);
    window.facilitatorRegister?.renderMasterThreatRegister?.(currentFacilitatorData);
    if (window.facilitator.renderShowcaseCard) window.facilitator.renderShowcaseCard();
    if (window.cardComponent?.cardModal?.updateNotesSidebar) window.cardComponent.cardModal.updateNotesSidebar();

    saveFacilitatorMasterState();
  }

  function toggleMasterHandled(cardId) {
    const activeView = window.utils?.detectActiveView ? window.utils.detectActiveView() : "";
    const cid = String(cardId);

    if (activeView === "player" && window.dnd?.toggleHandled) {
      _togglePlayerHandled(cardId);
    } else if (activeView === "merge" || (!currentFacilitatorData && (window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData))) {
      _toggleMergeMasterHandled(cid);
    } else if (currentFacilitatorData) {
      _toggleLiveMasterHandled(cardId);
    }
  }

  // ---------------- Summary KPIs ----------------
  function renderFacilitatorSummaryKPIs(data) {
    const container = document.getElementById("fac-summary-kpis");
    if (!container) return;

    const players = data.player_progress || [];
    const isSyncEnabled = data.allow_server_sync === true;

    const aggregated = window.workshopSummary.aggregateWorkshopThreats(data, {
      mode: "live",
      includeAllDeckCards: true,
      buckets: data.buckets
    });
    const kpis = window.workshopSummary.computeWorkshopKpis(aggregated, {
      totalCards: aggregated.length,
      playerCount: players.length,
      buckets: data.buckets
    });

    const triageKpiHtml = getFacilitatorTriageKpiHtml(isSyncEnabled, kpis.triagedCount, kpis.totalCards, kpis.triagedPct);
    const conflictKpiHtml = getFacilitatorConflictKpiHtml(isSyncEnabled, kpis.conflictCount);

    let onboardingBanner = "";
    if (kpis.triagedCount === 0) {
      const esc = (window.utils?.escapeHtml) || (s => String(s ?? ""));
      const getStep3 = window.facilitatorLinks?.getFacilitatorOnboardingStep3;
      const step3Html = getStep3 ? getStep3(isSyncEnabled) : "";
      const step1Html = `1. <strong>${esc(window.i18n.t("fac_welcome_step1_title"))}</strong> ${esc(window.i18n.t("fac_welcome_step1_body"))}`;
      const step2Html = `2. <strong>${esc(window.i18n.t("fac_welcome_step2_title"))}</strong> ${esc(window.i18n.t("fac_welcome_step2_body"))}`;
      const folderSvg = _facSvg("folder", 14);
      const zkMergeAction = !isSyncEnabled
        ? `<div class="welcome-banner-actions">
             <button type="button" class="btn btn-secondary btn-sm btn-inline-icon" data-action="navigate" data-arg="#merge">
               ${folderSvg} ${window.i18n.t("fac_merge_json_results_btn")}
             </button>
           </div>`
        : "";
      onboardingBanner = `
        <div class="facilitator-welcome-banner">
          <div class="welcome-banner-title flex-row-gap-xs">${_facSvg("rocket", 18)} ${esc(window.i18n.t("fac_welcome_banner_title"))}</div>
          <div class="welcome-banner-desc">
            ${step1Html}<br>${step2Html}<br>${step3Html}
          </div>
          ${zkMergeAction}
        </div>
      `;
    }

    container.innerHTML = `
      ${onboardingBanner}
      <div class="kpi-grid fac-kpi-grid">
        <div class="kpi-card fac-kpi-card">
          <div class="kpi-value">${kpis.playerCount}</div>
          <div class="kpi-label">${window.i18n.t("fac_kpi_joined_players")}</div>
        </div>
        ${triageKpiHtml}
        ${conflictKpiHtml}
        <div class="kpi-card fac-kpi-card">
          <div class="kpi-value">${kpis.handledCount} / ${kpis.totalCards}</div>
          <div class="kpi-label">${window.i18n.t("fac_kpi_workshop_handled")} (${kpis.handledPct}%)</div>
        </div>
      </div>
    `;
  }

  function _renderFacilitatorExpiryBadge(data) {
    const expiresBadge = document.getElementById("fac-game-expires-badge");
    if (!expiresBadge) return;
    const ttlDays = Number.isFinite(Number(data.ttl_days)) ? Number(data.ttl_days) : 7;
    const tmpl = window.i18n?.t ? window.i18n.t("fac_game_expires_info") : "";
    if (tmpl) expiresBadge.textContent = tmpl.replace("{days}", String(ttlDays));
  }

  function _syncFacilitatorNameField(data) {
    const facNameInput = document.getElementById("fac-name-input");
    if (!facNameInput || document.activeElement === facNameInput) return;
    facNameInput.value = window.facilitatorNotes?.getFacilitatorName
      ? window.facilitatorNotes.getFacilitatorName()
      : (data.master_state?.facilitator_name || data.facilitator_name || "");
  }

  function _renderFacilitatorHeaderFields(data) {
    const gameNameEl = document.getElementById("fac-game-name");
    if (gameNameEl) gameNameEl.textContent = data.game_name || window.i18n.t("wizard_default_game_name");

    const gameIdText = document.getElementById("fac-game-id-text");
    if (gameIdText) gameIdText.textContent = data.game_id || "";

    _renderFacilitatorExpiryBadge(data);
    _syncFacilitatorNameField(data);
  }

  // ---------------- Dashboard Main Render ----------------
  function renderFacilitatorDashboard(data) {
    if (!data) return;
    currentFacilitatorData = data;
    currentFacilitatorGameId = data.game_id || currentFacilitatorGameId;

    _renderFacilitatorHeaderFields(data);
    window.facilitatorLinks?.renderE2eeRecoveryBanner?.(data);
    document.getElementById("btn-copy-fac-recovery-link")?.classList.toggle("is-hidden", data.allow_server_sync !== true);
    renderFacilitatorSummaryKPIs(data);
    window.facilitatorLinks?.renderPlayerLinksList?.(data);
    window.facilitatorRegister?.renderMasterThreatRegister?.(data);
    window.facilitatorRisk?.renderExecutiveRiskSummary?.(data);

    if (window.facilitator.updateShowcaseDeck) {
      window.facilitator.updateShowcaseDeck(data);
    }
  }

  // ---------------- Export & Reset Logic ----------------
  function exportFacilitatorMarkdownReport() {
    if (!currentFacilitatorData) return;
    recordFacilitatorExport();
    if (window.exporters?.exportFacilitatorMarkdown) {
      const cards = window.facilitator.getShowcaseCards ? window.facilitator.getShowcaseCards() : (window.facilitator.showcaseCards || []);
      window.exporters.exportFacilitatorMarkdown(currentFacilitatorData, cards);
    }
  }

  function exportFacilitatorJsonReport() {
    if (!currentFacilitatorData) return;
    recordFacilitatorExport();
    if (window.exporters?.exportJson) {
      const sanitizedData = structuredClone(currentFacilitatorData);
      delete sanitizedData.master_token;
      if (Array.isArray(sanitizedData.player_links)) {
        sanitizedData.player_links.forEach(pl => {
          delete pl.token;
          if (pl.url) {
            pl.url = pl.url.replace(/\/player\/[^/?#]+/, "/player/***").replace(/#player:([^:]+):[^"'\s]+/, "#player:$1:***");
          }
        });
      }
      if (Array.isArray(sanitizedData.player_progress)) {
        sanitizedData.player_progress.forEach(pl => {
          delete pl.token;
        });
      }
      if (Array.isArray(sanitizedData.groups)) {
        sanitizedData.groups.forEach(g => {
          if (Array.isArray(g.players)) {
            g.players.forEach(p => {
              delete p.token;
            });
          }
        });
      }
      const safePrefix = (currentFacilitatorData.game_name || "cutover").replace(/[^a-zA-Z0-9_-]/g, "_");
      const name = `${safePrefix}_master_state.json`;
      window.exporters.exportJson(sanitizedData, name);
    }
  }

  function resetMasterState(options = {}) {
    const gameId = currentFacilitatorGameId;
    if (window.facilitator.clearOfflineFacilitatorNotes) {
      window.facilitator.clearOfflineFacilitatorNotes();
    }
    if (gameId) {
      window.utils?.storage?.remove?.("cutover_offline_fac_custom_cards_" + gameId);
      window.utils?.storage?.remove?.("cutover_fac_exported_" + gameId);
      window.utils?.storage?.remove?.("cutover_fac_modified_" + gameId);
      window.utils?.storage?.remove?.("cutover_fac_local_state_" + gameId);
    }

    if (currentFacilitatorData) {
      const facCustomIds = new Set(
        (currentFacilitatorData.master_state?.custom_cards || []).map(c => String(c.id))
      );
      currentFacilitatorData.master_state = { handled: {}, notes: {}, custom_cards: [] };

      if (Array.isArray(currentFacilitatorData.deck_cards)) {
        currentFacilitatorData.deck_cards = currentFacilitatorData.deck_cards.filter(
          c => !facCustomIds.has(String(c.id)) && !String(c.id).startsWith("custom_")
        );
      }
      if (window.facilitator.updateShowcaseDeck) {
        window.facilitator.updateShowcaseDeck(currentFacilitatorData);
      }
      renderFacilitatorSummaryKPIs(currentFacilitatorData);
      window.facilitatorRegister?.renderMasterThreatRegister?.(currentFacilitatorData);
      if (!options?.skipServerSync && !options?.skipLocalWrite) {
        saveFacilitatorMasterState();
      }
    }
  }

  const facilitatorMethods = {
    getGameId: () => currentFacilitatorGameId,
    getData: () => currentFacilitatorData,
    getShowcasePlacementChipStatus,
    renderFacilitatorDashboard,
    renderFacilitatorSummaryKPIs,
    submitFacilitatorQuickNote,
    addFacilitatorCustomCard,
    toggleMasterHandled,
    saveFacilitatorMasterState,
    recordFacilitatorModified,
    recordFacilitatorExport,
    exportFacilitatorMarkdownReport,
    exportFacilitatorJsonReport,
    resetMasterState
  };

  Object.assign(window.facilitator, facilitatorMethods);

  if (typeof window !== "undefined") {
    window.addEventListener("languageChanged", () => {
      if (currentFacilitatorData) {
        renderFacilitatorDashboard(currentFacilitatorData);
      }
      if (window.facilitator.populateShowcaseBucketDropdown) {
        window.facilitator.populateShowcaseBucketDropdown();
      }
      const overlay = document.getElementById("showcase-modal-overlay");
      if (overlay?.classList?.contains("open") && window.facilitator.renderShowcaseCard) {
        window.facilitator.renderShowcaseCard();
      }
    });
  }
})(window);
