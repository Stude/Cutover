/**
 * Facilitator Offline JSON Merge Dashboard & Export UI Module for Cutover.
 * Renders consolidated threats, leverages shared facilitatorRisk components,
 * and handles filtering, quick notes, and Markdown/JSON exports.
 */

(function (window) {
  "use strict";

  const state = window.mergeEngine?._state || {
    importedFiles: [],
    mergedResultData: null,
    searchQuery: "",
    statusFilter: "ALL"
  };

  function _mergeIcon(name, size = 14, fallback = "") {
    return window.icons?.svg ? window.icons.svg(name, size) : fallback;
  }

  function getConflictSummaryText(conflictCount) {
    const esc = (window.utils?.escapeHtml) || (s => String(s ?? ""));
    if (conflictCount > 0) {
      const warnIcon = _mergeIcon("alert-triangle", 14);
      return `${warnIcon} <strong>${conflictCount}</strong> ${esc(window.i18n.t("merge_conflict_summary"))}`;
    }
    const okIcon = _mergeIcon("check", 14, "✓");
    return `${okIcon} ${esc(window.i18n.t("merge_unanimous_summary"))}`;
  }

  function getMergeHandledButtonLabel(isHandled) {
    const label = window.workshopSummary.formatHandledLabel(isHandled, "short");
    if (isHandled) return `${_mergeIcon("check", 12, "✓")} ${label}`;
    return `${_mergeIcon("clock", 12)} ${label}`;
  }

  function _renderMergedSummaryPills(mergedResultData) {
    const playersTxt = window.i18n.t("merge_players_word");
    const threatsTxt = window.i18n.t("merge_evaluated_threats_word");
    const notesTxt = window.i18n.t(
      mergedResultData.totalNotes === 1 ? "card_sticky_note_one" : "card_sticky_note_many",
      { count: mergedResultData.totalNotes }
    );
    const conflictTxt = getConflictSummaryText(mergedResultData.conflictCount);
    const confClass = mergedResultData.conflictCount > 0 ? "stat-pill-danger" : "stat-pill-emerald";

    return `
      <div class="merge-summary-pills">
        <div class="stat-pill stat-pill-blue flex-row-gap-xs">
          ${_mergeIcon("users", 14)} <strong>${mergedResultData.players.length}</strong> ${playersTxt}
        </div>
        <div class="stat-pill stat-pill-indigo flex-row-gap-xs">
          ${_mergeIcon("layers", 14)} <strong>${mergedResultData.threats.length}</strong> ${threatsTxt}
        </div>
        <div class="stat-pill stat-pill-amber flex-row-gap-xs">
          ${_mergeIcon("file-text", 14)} ${notesTxt}
        </div>
        <div class="stat-pill ${confClass} flex-row-gap-xs">
          ${conflictTxt}
        </div>
      </div>
    `;
  }

  function _renderMergedImportedFilesBar(esc) {
    const removeFileLabel = esc(window.i18n.t("merge_remove_file_label"));
    return `
      <div class="imported-players-bar">
        <span class="imported-files-label">${esc(window.i18n.t("merge_imported_files_label"))}</span>
        ${state.importedFiles.map((pf, idx) => `
          <span class="badge badge-gray imported-file-chip">
            ${_mergeIcon("file-text", 12)} ${esc(pf.data.player_name || pf.filename)}
            <button type="button" class="imported-file-remove-btn" data-action="remove-imported-file" data-idx="${idx}" title="${removeFileLabel}" aria-label="${removeFileLabel}">${_mergeIcon("x", 13, "✕")}</button>
          </span>
        `).join("")}
      </div>
    `;
  }

  function _renderMergedSummaryHeader(mergedResultData, esc) {
    const mIcon = _mergeIcon;
    const exportMdBtn = window.i18n.t("merge_export_md_btn");
    const exportJsonBtn = window.i18n.t("merge_export_json_btn");
    const showcaseBtn = window.i18n.t("merge_showcase_btn");
    const clearBtn = window.i18n.t("merge_clear_btn");
    const savedFacName = window.utils?.storage?.get("cutover_facilitator_name");
    const currentFacName = (mergedResultData?.facilitator_name) ||
                           (mergedResultData?.master_state?.facilitator_name) ||
                           savedFacName || "";

    return `
      <div class="merge-summary-wrapper">
        <div class="merge-summary-top-row">
          ${_renderMergedSummaryPills(mergedResultData)}
          <div class="merge-summary-actions">
            <button type="button" class="btn btn-warning btn-sm btn-inline-icon" data-action="showcase-index" data-arg="0">${mIcon("zap", 14)} ${showcaseBtn}</button>
            <button type="button" class="btn btn-secondary btn-sm btn-inline-icon" data-action="open-custom-threat-modal" data-arg="merge">${mIcon("plus", 14)} ${window.i18n.t("merge_new_threat_btn")}</button>
            <button type="button" class="btn btn-primary btn-sm btn-inline-icon" data-action="export-merged-markdown">${mIcon("file-text", 14)} ${exportMdBtn}</button>
            <button type="button" class="btn btn-secondary btn-sm btn-inline-icon" data-action="export-merged-json">${mIcon("layers", 14)} ${exportJsonBtn}</button>
            <button type="button" class="btn btn-secondary btn-sm btn-inline-icon" data-action="print-merged-report">${mIcon("printer", 14)} ${window.i18n.t("merge_print_pdf_btn")}</button>
            <button type="button" class="btn btn-danger btn-sm btn-inline-icon" data-action="prompt-reset-triage" data-arg="merge">${mIcon("trash", 14)} ${clearBtn}</button>
          </div>
        </div>
        <div class="merge-fac-name-bar">
          <div class="merge-fac-name-group">
            <label for="merge-fac-name-input" class="merge-fac-name-label flex-row-gap-xs">${mIcon("user", 14)} ${window.i18n.t("wizard_facilitator_name_label")}</label>
            <input type="text" id="merge-fac-name-input" class="form-control merge-fac-name-input" value="${esc(currentFacName)}" placeholder="${esc(window.i18n.t("wizard_facilitator_name_placeholder"))}" aria-label="${esc(window.i18n.t("common_facilitator_label"))}" data-change-action="merge-set-fac-name" data-blur-action="merge-set-fac-name">
          </div>
          <span class="merge-fac-name-hint">${esc(window.i18n.t("merge_fac_name_hint"))}</span>
        </div>
        ${_renderMergedImportedFilesBar(esc)}
      </div>
    `;
  }

  const MERGE_STATUS_PREDICATES = {
    CONFLICTS: t => t.is_conflict,
    CONFLICT: t => t.is_conflict,
    HANDLED: t => t.master_handled,
    OPEN: t => !t.master_handled
  };

  function _filterMergedThreats(threats, filter, searchQuery) {
    const predicate = MERGE_STATUS_PREDICATES[filter];
    let filtered = predicate ? threats.filter(predicate) : threats.slice();

    if (searchQuery?.trim()) {
      const q = searchQuery.trim().toLowerCase().replace(/^#/, "");
      const lang = window.workshopSummary.resolveLanguage();
      filtered = filtered.filter(t => {
        const display = window.workshopSummary.resolveCardDisplay(t, null, lang);
        return String(t.id).toLowerCase().includes(q) ||
               display.title.toLowerCase().includes(q) ||
               String(display.category || "").toLowerCase().includes(q) ||
               String(display.categoryLabel || "").toLowerCase().includes(q);
      });
    }
    return filtered;
  }

  function _renderMergedPlacementsHtml(placements, buckets, esc) {
    return placements.map(p => {
      const bMeta = window.utils?.getBucketMeta
        ? window.utils.getBucketMeta(p.bucketId || p.bucket, -1, buckets)
        : { index: 1, symbol: "◆", color: "#0072B2" };
      const statusIcon = p.handled
        ? `<span class="text-success">${_mergeIcon("check", 13, "✓")}</span>`
        : `<span class="text-dim">${_mergeIcon("clock", 13)}</span>`;
      return `
      <div class="merged-placement-item" data-border-left-color="${esc(bMeta.color)}">
        <span class="flex-row-gap-xs">${_mergeIcon("user", 13)} <strong>${esc(p.player)}</strong> (${esc(p.group)}):</span>
        <span class="badge accessible-badge merged-placement-badge" data-bg-color="${esc(bMeta.bg || "rgba(0,114,178,0.15)")}" data-badge-dark="${esc(bMeta.textDark || bMeta.color)}" data-badge-light="${esc(bMeta.textLight || bMeta.color)}" data-border-color="${esc(bMeta.border || bMeta.color)}">
          ${bMeta.index}&nbsp;${bMeta.symbol}&nbsp;${esc(p.bucket)}
        </span>
        ${statusIcon}
      </div>
    `;
    }).join("");
  }

  function _renderMergedHandledBtnHtml(isHandled, rawCid, safeCid) {
    if (window.facilitatorRisk?.renderHandledToggleBtnHtml) {
      return window.facilitatorRisk.renderHandledToggleBtnHtml(
        isHandled, "facilitator-toggle-master-handled", rawCid, "merge-handled-toggle-btn", _mergeIcon("clock", 12)
      );
    }
    const cls = isHandled ? "btn-success" : "btn-secondary";
    return `<button type="button" class="btn ${cls} btn-xs btn-inline-icon merge-handled-toggle-btn" data-stop-propagation="true" data-action="facilitator-toggle-master-handled" data-card-id="${safeCid}">${getMergeHandledButtonLabel(isHandled)}</button>`;
  }

  function _renderMergedCatPillHtml(th, lang, esc) {
    if (window.facilitatorRisk?.renderCategoryPillHtml) {
      return window.facilitatorRisk.renderCategoryPillHtml(th.category, th.category_name, lang, "merged-cat-pill", esc);
    }
    const display = window.workshopSummary.resolveCardDisplay(th, null, lang);
    return `<span class="cat-pill accessible-badge merged-cat-pill">${esc(display.categoryLabel)}</span>`;
  }

  function _renderMergedThreatCard(th, lang, esc, labels) {
    const isHandled = !!th.master_handled;
    const mergedData = state.mergedResultData;
    const placementsHtml = _renderMergedPlacementsHtml(th.placements, mergedData.buckets, esc);
    const notesHtml = th.notes.map(n => `
      <div class="merged-note-item">
        <strong class="note-author">${esc(n.player || n.author)}:</strong>${window.utils?.buildNoteMetaBadgesHtml ? window.utils.buildNoteMetaBadgesHtml(n) : ""} ${esc(n.text)}
      </div>
    `).join("");

    const rawCid = String(th.id);
    const safeCid = esc(rawCid);
    const handledBtnHtml = _renderMergedHandledBtnHtml(isHandled, rawCid, safeCid);
    const catPillHtml = _renderMergedCatPillHtml(th, lang, esc);
    const meta = (window.utils?.getCardMeta) ? window.utils.getCardMeta(th.category) : { color: "#38bdf8", border: "#0369a1" };
    const titleText = window.workshopSummary.resolveCardDisplay(th, null, lang).title;
    const statusBadge = th.is_conflict
      ? `<div class="badge badge-danger badge-sm">${labels.conflictBadge}</div>`
      : `<div class="badge badge-success badge-sm">${labels.unanimousBadge}</div>`;
    const notesBoxHtml = th.notes.length > 0
      ? `<div class="merged-notes-box"><div class="merged-notes-heading flex-row-gap-xs">${_mergeIcon("file-text", 13)} ${labels.notesLabel} (${th.notes.length}):</div>${notesHtml}</div>`
      : "";

    return `
      <div class="merged-threat-card" data-card-id="${safeCid}" data-border-left-color="${esc(meta.border || meta.color)}">
        <div class="merged-threat-header">
          <div>
            ${catPillHtml}
            <h3 class="merged-threat-title"><button type="button" class="merged-threat-title-btn" data-action="open-card-modal" data-card-id="${safeCid}">#${esc(th.id)} ${esc(titleText)}</button></h3>
          </div>
          <div class="merged-threat-actions">
            ${handledBtnHtml}
            <button type="button" class="btn btn-secondary btn-xs btn-inline-icon" data-action="open-card-modal" data-card-id="${safeCid}" title="${esc(window.i18n.t("merge_card_notes_title"))}">${_mergeIcon("file-text", 13)} ${esc(window.i18n.t("merge_notes_btn"))}</button>
            <button type="button" class="btn btn-secondary btn-xs btn-inline-icon" data-action="showcase-card" data-card-id="${safeCid}">${labels.showcaseCardBtn}</button>
            ${statusBadge}
          </div>
        </div>

        <div class="merged-placements-section">
          <div class="facilitator-section-label merged-placements-label">${labels.placementsLabel}</div>
          <div class="merged-placements-list">
            ${placementsHtml}
          </div>
        </div>
        ${notesBoxHtml}
        <div class="merged-quick-note-row" data-stop-propagation="true">
          ${window.utils?.buildNoteMetaInputsHtml ? window.utils.buildNoteMetaInputsHtml({ priorityId: `merge-quick-note-priority-${rawCid}`, ownerId: `merge-quick-note-owner-${rawCid}` }) : ""}
          <input type="text" id="merge-quick-note-${safeCid}" class="form-control form-control-sm merged-quick-note-input" maxlength="250" placeholder="${esc(window.i18n.t("merge_quick_note_placeholder"))}" aria-label="${esc(window.i18n.t("merge_quick_note_aria"))}" data-keydown-action="merge-quick-note" data-card-id="${safeCid}">
          <button type="button" class="btn btn-warning btn-xs nowrap" data-action="submit-merge-quick-note" data-card-id="${safeCid}">${esc(window.i18n.t("merge_comment_btn"))}</button>
        </div>
      </div>
    `;
  }

  function _renderMergeSearchBoxHtml(esc) {
    const hasQuery = Boolean(state.searchQuery?.trim());
    const clearClass = hasQuery ? "" : " is-hidden";
    const placeholder = window.i18n.t("merge_search_placeholder");
    const clearLabel = window.i18n.t("common_clear_search_aria");
    return `
      <div class="filter-search-box merge-search-box">
        <input type="text" id="merge-threat-search-input" class="form-control" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" value="${esc(state.searchQuery)}" data-input-action="merge-threat-search-input">
        <button type="button" id="merge-threat-search-clear-btn" class="filter-clear-btn${clearClass}" data-action="clear-merge-search" aria-label="${esc(clearLabel)}">${_mergeIcon("x", 13, "✕")}</button>
      </div>
    `;
  }

  function _renderMergeConflictButtonHtml(conflictCount, statusFilter) {
    if (conflictCount <= 0) return "";
    const isConfActive = statusFilter === "CONFLICTS" || statusFilter === "CONFLICT";
    const confCls = isConfActive ? "btn-danger" : "btn-secondary";
    const confPressed = isConfActive ? "true" : "false";
    const confLabel = window.i18n.t("fac_kpi_conflicts");
    return `
      <button type="button" class="btn btn-xs btn-inline-icon ${confCls} font-bold" data-action="merge-filter-status" data-arg="CONFLICTS" aria-pressed="${confPressed}">
        ${_mergeIcon("alert-triangle", 13)} ${confLabel} (${conflictCount})
      </button>
    `;
  }

  function _renderMergeStatusFilterButtonHtml(status, activeStatus, label, count, activeClass, icon = "") {
    const isActive = activeStatus === status;
    const cls = isActive ? activeClass : "btn-secondary";
    const pressed = isActive ? "true" : "false";
    const prefix = icon ? `${icon} ` : "";
    return `
      <button type="button" class="btn btn-xs btn-inline-icon ${cls}" data-action="merge-filter-status" data-arg="${status}" aria-pressed="${pressed}">
        ${prefix}${label} (${count})
      </button>
    `;
  }

  function _renderMergeFilterToolbarHtml(counts, esc) {
    const { allCount, conflictCount, handledCount, openCount } = counts;
    const conflictBtnHtml = _renderMergeConflictButtonHtml(conflictCount, state.statusFilter);
    const allBtn = _renderMergeStatusFilterButtonHtml(
      "ALL", state.statusFilter, window.i18n.t("common_filter_all"), allCount, "btn-primary"
    );
    const handledBtn = _renderMergeStatusFilterButtonHtml(
      "HANDLED", state.statusFilter, window.i18n.t("merge_filter_handled"), handledCount, "btn-success", _mergeIcon("check", 12, "✓")
    );
    const openBtn = _renderMergeStatusFilterButtonHtml(
      "OPEN", state.statusFilter, window.i18n.t("merge_filter_open"), openCount, "btn-warning", _mergeIcon("clock", 12)
    );
    const filterGroupLabel = window.i18n.t("player_filter_by_status_aria");
    const showcaseTitle = window.i18n.t("merge_showcase_browse_title");
    const showcaseLabel = window.i18n.t("player_browse_in_showcase_btn");

    return `
      <div class="facilitator-filter-toolbar merge-filter-toolbar">
        <div role="group" aria-label="${esc(filterGroupLabel)}" class="merge-filter-group">
          ${allBtn}
          ${conflictBtnHtml}
          ${handledBtn}
          ${openBtn}
        </div>
        <div>
          <button type="button" class="btn btn-secondary btn-xs btn-inline-icon" data-action="open-showcase-mode" title="${window.utils.escapeHtml(showcaseTitle)}">
            ${_mergeIcon("target", 13)} <span data-i18n="player_browse_in_showcase_btn">${showcaseLabel}</span>
          </button>
        </div>
      </div>
    `;
  }

  function _buildMergedDashboardLabels() {
    return {
      placementsLabel: window.i18n.t("fac_placements_label"),
      notesLabel: window.i18n.t("merge_notes_section_heading"),
      conflictBadge: `${_mergeIcon("alert-triangle", 12)} ${window.workshopSummary.formatConsensusLabel(true, "badge")}`,
      unanimousBadge: `${_mergeIcon("check", 12, "✓")} ${window.workshopSummary.formatConsensusLabel(false, "badge")}`,
      showcaseCardBtn: `${_mergeIcon("zap", 13)} ${window.i18n.t("merge_showcase_card_btn")}`
    };
  }

  function _setHtmlCompat(el, html) {
    if (window.utils?.setHtml) {
      window.utils.setHtml(el, html);
    } else {
      el.innerHTML = html;
    }
  }

  function _ensureMergeSlotsAndUpdateSearch(matrixEl, esc) {
    const resultsSlot = document.getElementById("merge-results-slot");
    if (!resultsSlot) {
      _setHtmlCompat(matrixEl, `<div id="merge-search-bar-slot">${_renderMergeSearchBoxHtml(esc)}</div><div id="merge-results-slot"></div>`);
      return document.getElementById("merge-results-slot");
    }
    if (document.activeElement?.id !== "merge-threat-search-input") {
      const searchSlot = document.getElementById("merge-search-bar-slot");
      if (searchSlot) _setHtmlCompat(searchSlot, _renderMergeSearchBoxHtml(esc));
    }
    return resultsSlot;
  }

  function renderMergedDashboard() {
    const mergedResultData = state.mergedResultData;
    if (!mergedResultData) return;
    const esc = window.utils?.escapeHtml || (s => s);
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";

    const resultsEl = document.getElementById("standalone-merged-results");
    if (resultsEl) resultsEl.style.display = "block";

    const summaryEl = document.getElementById("standalone-merge-summary");
    if (summaryEl) summaryEl.innerHTML = _renderMergedSummaryHeader(mergedResultData, esc);

    const renderRisk = window.facilitatorRisk?.renderExecutiveRiskSummary || window.facilitator?.renderExecutiveRiskSummary;
    renderRisk?.(mergedResultData, "merge-risk-summary-container");

    const matrixEl = document.getElementById("standalone-merge-matrix");
    if (!matrixEl) return;

    const draftState = window.facilitatorRisk?.captureDraftInputState
      ? window.facilitatorRisk.captureDraftInputState(matrixEl, "input[id^='merge-quick-note-']", inp => inp.id)
      : { draftValues: {}, activeKey: null, activeStart: null, activeEnd: null };

    const labels = _buildMergedDashboardLabels();
    const aggregated = window.workshopSummary.aggregateWorkshopThreats(mergedResultData, { mode: "merged", lang });
    const kpis = window.workshopSummary.computeWorkshopKpis(aggregated, {
      totalCards: mergedResultData.threats.length,
      buckets: mergedResultData.buckets
    });
    const filteredThreats = _filterMergedThreats(mergedResultData.threats, state.statusFilter, state.searchQuery);
    const counts = {
      allCount: kpis.totalCards,
      conflictCount: kpis.conflictCount,
      handledCount: kpis.masterHandledCount,
      openCount: kpis.totalCards - kpis.masterHandledCount
    };

    const html = _renderMergeFilterToolbarHtml(counts, esc) +
      `<div class="merged-threats-list">${filteredThreats.map(th => _renderMergedThreatCard(th, lang, esc, labels)).join("")}</div>`;

    const resultsSlot = _ensureMergeSlotsAndUpdateSearch(matrixEl, esc);
    if (resultsSlot) {
      _setHtmlCompat(resultsSlot, html);
    }

    if (window.facilitatorRisk?.restoreDraftInputState) {
      window.facilitatorRisk.restoreDraftInputState(matrixEl, draftState, (_, id) => document.getElementById(id));
    }
  }

  function _appendFallbackMergeNote(th, text, priority = null, owner = null) {
    const author = window.i18n.t("common_facilitator_label");
    const now = new Date();
    const timeStr = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (!th.notes) th.notes = [];
    const noteObj = {
      id: (window.utils?.generateSecureId ? window.utils.generateSecureId("fac_note") : ("fac_note_" + Date.now())),
      player: author,
      author: author,
      text: text,
      timestamp: timeStr
    };
    if (priority) noteObj.priority = priority;
    if (owner) noteObj.owner = owner;
    th.notes.push(noteObj);
    state.mergedResultData.totalNotes = (state.mergedResultData.totalNotes || 0) + 1;
    const ttlMs = window.utils?.RETENTION_MS;
    window.utils?.storage?.set?.("cutover_merge_modified", String(Date.now()), ttlMs);
    renderMergedDashboard();
  }

  function submitMergeQuickNote(cardId) {
    const inp = document.getElementById("merge-quick-note-" + cardId);
    if (!inp?.value.trim() || !state.mergedResultData) return;
    const text = inp.value.trim();
    const prioEl = document.getElementById("merge-quick-note-priority-" + cardId);
    const ownerEl = document.getElementById("merge-quick-note-owner-" + cardId);
    const priority = prioEl?.value || null;
    const owner = window.utils?.normalizeNoteOwner ? window.utils.normalizeNoteOwner(ownerEl?.value) : (ownerEl?.value?.trim() || null);
    inp.value = "";
    if (prioEl) prioEl.value = "";
    if (ownerEl) ownerEl.value = "";
    const noteStore = window.facilitatorNotes?.NoteStore || window.facilitator?.NoteStore;
    if (noteStore?.add) {
      noteStore.add(cardId, text, priority, owner);
    } else if (window.facilitator?.addMasterNote) {
      window.facilitator.addMasterNote(cardId, text, priority, owner);
    } else {
      const th = state.mergedResultData.threats.find(t => String(t.id) === String(cardId));
      if (th) {
        _appendFallbackMergeNote(th, text, priority, owner);
      }
    }
    window.utils?.showToast?.(window.i18n.t("merge_comment_saved_toast"), "success");
  }

  function handleMergeThreatSearchInput(val) {
    state.searchQuery = val || "";
    renderMergedDashboard();
  }

  function clearMergeSearch() {
    state.searchQuery = "";
    renderMergedDashboard();
  }

  function handleMergeFilterStatus(status) {
    state.statusFilter = status || "ALL";
    renderMergedDashboard();
  }

  function _runMergedExport(runExport) {
    if (!state.mergedResultData) {
      window.utils?.showToast?.(window.i18n.t("merge_import_before_export_toast"), "warning");
      return;
    }
    const ttlMs = window.utils?.RETENTION_MS;
    window.utils?.storage?.set?.("cutover_merge_exported", String(Date.now()), ttlMs);
    runExport(state.mergedResultData);
  }

  function exportMergedMarkdownReport() {
    _runMergedExport((data) => {
      window.exporters?.exportMergedMarkdown?.(data);
    });
  }

  function exportMergedMasterJson() {
    _runMergedExport((data) => {
      window.exporters?.exportJson?.(data, `cutover_master_merged_${Date.now()}.json`);
    });
  }

  function setFacilitatorName(name) {
    const trimmed = (name || "").trim();
    if (state.mergedResultData) {
      state.mergedResultData.facilitator_name = trimmed;
    }
    if (trimmed) {
      const ttlMs = window.utils?.RETENTION_MS;
      window.utils?.storage?.set?.("cutover_facilitator_name", trimmed, ttlMs);
    }
  }

  const engine = window.mergeEngine || {};

  window.merge = {
    _state: state,
    initMergeView: engine.initMergeView,
    handleImportedFiles: engine.handleImportedFiles,
    clearMergedData: engine.clearMergedData,
    removeImportedFile: engine.removeImportedFile,
    exportMergedMarkdownReport,
    exportMergedMasterJson,
    getMergedData: () => state.mergedResultData,
    renderMergedDashboard,
    submitMergeQuickNote,
    setFacilitatorName,
    handleMergeThreatSearchInput,
    clearMergeSearch,
    handleMergeFilterStatus
  };

  window.addEventListener("languageChanged", () => {
    window.mergeEngine?.initMergeView?.();
    if (state.importedFiles.length > 0) {
      window.mergeEngine?.recomputeMergedResults?.();
    }
  });
})(window);
