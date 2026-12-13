/**
 * Facilitator Master Threat Status Register Rendering, Filtering & Search Module for Cutover.
 * Part of Cutover Facilitator Suite.
 */

(function (window) {
  "use strict";

  window.facilitator = window.facilitator || {};

  let facilitatorThreatSearchQuery = "";
  let facilitatorBucketFilter = "ALL";

  function _regSvg(name, size = 14, fallback = "") {
    return window.icons?.svg ? window.icons.svg(name, size) : fallback;
  }

  function getFacilitatorPlacementsHtml(placements, buckets, lang, esc) {
    if (!placements || placements.length === 0) {
      return `<span class="badge badge-secondary badge-text-sm">${esc(window.i18n.t("fac_not_yet_triaged_badge"))}</span>`;
    }
    const getBMeta = window.utils?.getBucketMeta;
    const bucketLookup = window.workshopSummary.buildBucketLookup(buckets, lang);
    return placements.map(p => {
      const matched = bucketLookup.findBucket(p.bucketId || p.bucket);
      const bObj = matched ? { ...matched, name: matched.rawName || matched.name } : { name: p.bucket, color: "#64748b" };
      const bMeta = getBMeta ? getBMeta(bObj, -1, buckets) : { index: 1, symbol: "◆", color: "#64748b", bg: "rgba(100,116,139,0.15)", border: "#64748b", textDark: "#94a3b8", textLight: "#475569" };
      const pName = esc(p.player);
      const bName = esc(bucketLookup.resolveLabel(bObj));
      const handledMark = p.handled ? ` <span class="badge badge-success badge-handled-mini">${_regSvg("check", 10, "✓")}</span>` : "";
      return `<span class="badge accessible-badge fac-placement-badge" data-bg-color="${esc(bMeta.bg)}" data-badge-dark="${esc(bMeta.textDark)}" data-badge-light="${esc(bMeta.textLight)}" data-border-color="${esc(bMeta.border)}" title="${bMeta.index}. ${bMeta.symbol} ${bName}">${bMeta.index}&nbsp;${bMeta.symbol}&nbsp;<strong>${pName}:</strong>&nbsp;${bName}${handledMark}</span>`;
    }).join("");
  }

  function getFacilitatorMasterNotesBox(masterNotes, cardId, esc) {
    if (!masterNotes || masterNotes.length === 0) return "";
    const deleteLabel = esc(window.i18n.t("card_delete_note_short"));
    const facDefault = window.i18n.t("common_facilitator_label");
    const listHtml = masterNotes.map(n => `
      <div class="facilitator-note-item facilitator-master-note">
        <div>
          <span class="facilitator-note-author facilitator-note-author-master">${esc(n.author || facDefault)}:</span>
          ${window.utils?.buildNoteMetaBadgesHtml ? window.utils.buildNoteMetaBadgesHtml(n) : ""}
          <span class="facilitator-note-text">${esc(n.text)}</span>
          ${n.timestamp ? `<span class="facilitator-note-time">${esc(n.timestamp)}</span>` : ""}
        </div>
        <button type="button" class="btn btn-ghost btn-xs fac-note-del-btn" data-action="delete-master-note" data-card-id="${esc(cardId)}" data-note-id="${esc(n.id)}" aria-label="${deleteLabel}" title="${deleteLabel}">${_regSvg("x", 12, "×")}</button>
      </div>
    `).join("");
    return `
      <div class="facilitator-notes-preview facilitator-master-notes-box">
        <div class="facilitator-notes-box-title facilitator-notes-box-title-master flex-row-gap-xs">${_regSvg("pin", 13)} ${esc(window.i18n.t("fac_notes_heading"))}</div>
        ${listHtml}
      </div>
    `;
  }

  function getFacilitatorPlayerNotesBox(playerNotes, esc) {
    if (!playerNotes || playerNotes.length === 0) return "";
    const listHtml = playerNotes.map(n => `
      <div class="facilitator-note-item">
        <span class="facilitator-note-author facilitator-note-author-player">${esc(n.player || n.author || "")}:</span>
        ${window.utils?.buildNoteMetaBadgesHtml ? window.utils.buildNoteMetaBadgesHtml(n) : ""}
        <span class="facilitator-note-text">${esc(n.text)}</span>
        ${n.timestamp ? `<span class="facilitator-note-time">${esc(n.timestamp)}</span>` : ""}
      </div>
    `).join("");
    return `
      <div class="facilitator-notes-preview facilitator-player-notes-box">
        <div class="facilitator-notes-box-title facilitator-notes-box-title-player flex-row-gap-xs">${_regSvg("message-square", 13)} ${esc(window.i18n.t("fac_player_notes_heading"))}</div>
        ${listHtml}
      </div>
    `;
  }

  function getFacilitatorHandledLabel(isHandled) {
    const label = window.workshopSummary.formatHandledLabel(isHandled, "short");
    return isHandled ? `${_regSvg("check", 12, "✓")} ${label}` : label;
  }

  function _matchesBucketFilter(th, filter, allWorkshopBuckets) {
    if (!filter || filter === "ALL") return true;
    if (filter === "CONFLICT") return th.isConflict;
    if (filter === "UNASSIGNED") return !th.placements || th.placements.length === 0;

    const targetBucket = allWorkshopBuckets.find(b => b.id === filter);
    const targetName = targetBucket ? targetBucket.name.toLowerCase() : "";

    return th.placements.some(p => {
      const bId = String(p.bucketId || "");
      const bName = String(p.bucket || "").toLowerCase();
      return bId === filter || (targetName && bName === targetName);
    });
  }

  function _matchesSearchQuery(th, query, lang) {
    if (!query) return true;
    const display = window.workshopSummary.resolveCardDisplay(th, null, lang);
    return display.title.toLowerCase().includes(query) ||
           display.description.toLowerCase().includes(query) ||
           String(display.category || "").toLowerCase().includes(query) ||
           String(display.categoryLabel || "").toLowerCase().includes(query) ||
           String(th.id).includes(query);
  }

  function _matchesFacilitatorThreatFilters(th, filter, query, allWorkshopBuckets, lang) {
    return _matchesBucketFilter(th, filter, allWorkshopBuckets) && _matchesSearchQuery(th, query, lang);
  }

  function _renderMasterFilterToolbarHtml(counts, allWorkshopBuckets, threatsCount, esc) {
    const allLabel = window.i18n.t("player_filter_all_cards");
    const conflictLabel = window.i18n.t("fac_kpi_conflicts");
    const unassignedLabel = window.i18n.t("fac_not_yet_triaged_badge");

    const getBMeta = window.utils?.getBucketMeta;

    let toolbarHtml = `
      <div class="facilitator-filter-toolbar">
        <button type="button" class="btn btn-xs ${facilitatorBucketFilter === "ALL" ? "btn-primary" : "btn-secondary"}"
                data-action="facilitator-filter-bucket" data-arg="ALL">
          ${esc(allLabel)} (${counts.ALL || threatsCount})
        </button>
    `;

    if (counts.CONFLICT > 0) {
      toolbarHtml += `
        <button type="button" class="btn btn-xs btn-inline-icon ${facilitatorBucketFilter === "CONFLICT" ? "btn-danger" : "btn-secondary"}"
                data-action="facilitator-filter-bucket" data-arg="CONFLICT">
          ${_regSvg("alert-triangle", 13)} ${esc(conflictLabel)} (${counts.CONFLICT})
        </button>
      `;
    }

    allWorkshopBuckets.forEach(b => {
      const count = counts[b.id] || 0;
      const isActive = facilitatorBucketFilter === b.id;
      const bMeta = getBMeta ? getBMeta(b, -1, allWorkshopBuckets) : { index: 1, symbol: "◆", color: "#64748b", onFill: "#ffffff" };
      const activeData = isActive ? ` data-bg-color="${esc(bMeta.color)}" data-border-color="${esc(bMeta.color)}" data-text-color="${esc(bMeta.onFill || "#ffffff")}"` : "";
      toolbarHtml += `
        <button type="button" class="btn btn-xs ${isActive ? "btn-primary" : "btn-secondary"}"
                data-action="facilitator-filter-bucket" data-arg="${esc(b.id)}"${activeData}>
          ${bMeta.index}&nbsp;${bMeta.symbol}&nbsp;${esc(b.name)} (${count})
        </button>
      `;
    });

    if (counts.UNASSIGNED > 0) {
      toolbarHtml += `
        <button type="button" class="btn btn-xs btn-inline-icon ${facilitatorBucketFilter === "UNASSIGNED" ? "btn-warning" : "btn-secondary"}"
                data-action="facilitator-filter-bucket" data-arg="UNASSIGNED">
          ${_regSvg("hand", 13)} ${esc(unassignedLabel)} (${counts.UNASSIGNED})
        </button>
      `;
    }

    toolbarHtml += "</div>";
    return toolbarHtml;
  }

  function _captureMasterDraftNotes(container) {
    if (window.facilitatorRisk?.captureDraftInputState) {
      return window.facilitatorRisk.captureDraftInputState(container, ".fac-quick-note-input", inp => inp.dataset.cardId);
    }
    return { draftValues: {}, activeKey: null, activeStart: null, activeEnd: null };
  }

  function _restoreMasterDraftNotes(container, draftState) {
    if (window.facilitatorRisk?.restoreDraftInputState) {
      window.facilitatorRisk.restoreDraftInputState(container, draftState, (c, cid) => {
        const escCid = window.utils?.escapeCssAttr ? window.utils.escapeCssAttr(cid) : String(cid);
        return c.querySelector(`input[data-card-id="${escCid}"]`);
      });
    }
  }

  function _renderMasterRegisterHeaderHtml(allThreatsCount, unassignedCount) {
    const unhandledBadge = unassignedCount > 0 ? `
      <span class="badge badge-warning fac-unassigned-badge" title="${window.i18n.t("fac_unassigned_badge_title")}">
        ${unassignedCount} ${window.i18n.t("fac_untriaged_lowercase")}
      </span>
    ` : "";
    return `
      <div class="fac-register-header">
        <h2 class="fac-register-title">
          ${window.i18n.t("fac_register_title")}
          <span class="fac-register-count">(${allThreatsCount} ${window.i18n.t("fac_threats_count_word")})</span>
          ${unhandledBadge}
        </h2>
      </div>
    `;
  }

  function _renderMasterThreatSearchBoxHtml(esc) {
    const hasQuery = Boolean(facilitatorThreatSearchQuery?.trim());
    const clearClass = hasQuery ? "" : " is-hidden";
    const searchPlaceholder = window.i18n.t("fac_threat_search_placeholder");
    const clearLabel = window.i18n.t("common_clear_search_aria");
    return `
      <div class="filter-search-box facilitator-search-box">
        <input type="text" id="fac-threat-search-input" class="form-input"
               placeholder="${esc(searchPlaceholder)}"
               value="${esc(facilitatorThreatSearchQuery)}"
               data-input-action="fac-threat-search-input"
               aria-label="${esc(searchPlaceholder)}" />
        <button type="button" id="fac-threat-search-clear-btn"
                class="filter-clear-btn${clearClass}"
                data-action="clear-threat-search"
                aria-label="${esc(clearLabel)}">${_regSvg("x", 13, "✕")}</button>
      </div>
    `;
  }

  function _sortMasterThreats(threats, masterHandled) {
    threats.sort((a, b) => {
      const aH = !!(masterHandled[String(a.id)] || masterHandled[a.id]);
      const bH = !!(masterHandled[String(b.id)] || masterHandled[b.id]);
      if (aH !== bH) return aH ? 1 : -1;
      if (a.isConflict !== b.isConflict) return a.isConflict ? -1 : 1;
      return (b.placements?.length || 0) - (a.placements?.length || 0);
    });
  }

  function _renderSingleFacilitatorThreatCardHtml(th, buckets, masterHandled, lang, esc) {
    const cid = String(th.id);
    const isHandled = window.workshopSummary.isCardHandledInMap(masterHandled, th.id);
    const display = window.workshopSummary.resolveCardDisplay(th, null, lang);
    const title = display.title;

    const catPillHtml = window.facilitatorRisk?.renderCategoryPillHtml
      ? window.facilitatorRisk.renderCategoryPillHtml(th.category, th.category_name, lang, "fac-threat-cat-pill", esc)
      : `<span class="cat-pill accessible-badge fac-threat-cat-pill">${esc(display.categoryLabel)}</span>`;

    const placementsHtml = getFacilitatorPlacementsHtml(th.placements, buckets, lang, esc);
    const masterNotesHtml = getFacilitatorMasterNotesBox(th.masterNotes, cid, esc);
    const playerNotesHtml = getFacilitatorPlayerNotesBox(th.playerNotes, esc);
    const handledBtnHtml = window.facilitatorRisk?.renderHandledToggleBtnHtml
      ? window.facilitatorRisk.renderHandledToggleBtnHtml(isHandled, "facilitator-toggle-master-handled", cid, "fac-handled-toggle-btn")
      : `<button type="button" class="btn ${isHandled ? "btn-success" : "btn-secondary"} btn-xs fac-handled-toggle-btn" data-action="facilitator-toggle-master-handled" data-card-id="${esc(cid)}" aria-pressed="${isHandled ? "true" : "false"}">${getFacilitatorHandledLabel(isHandled)}</button>`;

    return `
      <div class="facilitator-threat-card ${isHandled ? "is-handled" : ""} ${th.isConflict ? "has-conflict" : ""}" data-card-id="${esc(cid)}">
        <div class="facilitator-threat-header">
          <div class="fac-threat-title-row">
            <span class="facilitator-threat-id">#${esc(cid)}</span>
            ${catPillHtml}
            <strong class="facilitator-threat-title">${esc(title)}</strong>
            ${th.isConflict ? `<span class="badge badge-danger badge-sm shrink-0">${_regSvg("alert-triangle", 12)} ${esc(window.i18n.t("fac_conflict_short_label"))}</span>` : ""}
          </div>
          <div class="facilitator-threat-actions">
            <button type="button" class="btn btn-ghost btn-xs btn-inline-icon" data-action="showcase-card" data-card-id="${esc(cid)}" title="${esc(window.i18n.t("fac_open_in_showcase_title"))}">${_regSvg("search", 13)} ${esc(window.i18n.t("fac_showcase_short_btn"))}</button>
            ${handledBtnHtml}
          </div>
        </div>

        <div class="facilitator-threat-placements">
          <span class="fac-placements-label">${esc(window.i18n.t("fac_placements_label"))}</span>
          ${placementsHtml}
        </div>

        ${masterNotesHtml}
        ${playerNotesHtml}

        <div class="facilitator-add-quick-note">
          ${window.utils?.buildNoteMetaInputsHtml ? window.utils.buildNoteMetaInputsHtml({ priorityClass: "fac-quick-note-priority", ownerClass: "fac-quick-note-owner", dataCardId: cid }) : ""}
          <input type="text" class="form-input fac-quick-note-input" data-card-id="${esc(cid)}" data-keydown-action="facilitator-quick-note" placeholder="${esc(window.i18n.t("fac_quick_note_placeholder"))}" maxlength="250" aria-label="${esc(window.i18n.t("fac_quick_note_aria"))}" />
          <button type="button" class="btn btn-secondary btn-xs" data-action="submit-facilitator-quick-note" data-card-id="${esc(cid)}">${esc(window.i18n.t("common_add_short_btn"))}</button>
        </div>
      </div>
    `;
  }

  function _renderMasterThreatsListHtml(threats, buckets, masterHandled, lang, esc) {
    if (threats.length === 0) {
      return `<p class="text-muted fac-empty-filter-msg">${esc(window.i18n.t("fac_no_threats_match_filter"))}</p>`;
    }
    return threats.map(th => _renderSingleFacilitatorThreatCardHtml(th, buckets, masterHandled, lang, esc)).join("");
  }

  function _syncDynamicRegisterBuckets(allWorkshopBuckets, kpis, allThreats) {
    Object.keys(kpis.bucketCounts).forEach(bId => {
      if (allWorkshopBuckets.some(b => b.id === bId)) return;
      const sample = allThreats.find(t => t.placements?.some(p => (p.bucketId || p.bucket) === bId));
      const pName = sample?.placements?.find(p => (p.bucketId || p.bucket) === bId)?.bucket || bId;
      allWorkshopBuckets.push({ id: bId, name: pName, color: "#64748b" });
    });
  }

  function _setRegisterHtml(target, html) {
    if (window.utils?.setHtml) {
      window.utils.setHtml(target, html);
    } else {
      target.innerHTML = html;
    }
  }

  function _patchMasterRegisterDom(els, headerHtml, resultsHtml, query) {
    _setRegisterHtml(els.existingHeader, headerHtml);
    const searchPlaceholder = window.i18n.t("fac_threat_search_placeholder");
    els.existingSearch.placeholder = searchPlaceholder;
    els.existingSearch.setAttribute("aria-label", searchPlaceholder);
    if (document.activeElement !== els.existingSearch && els.existingSearch.value.trim() !== query) {
      els.existingSearch.value = facilitatorThreatSearchQuery;
    }
    const existingClearBtn = els.container.querySelector("#fac-threat-search-clear-btn");
    if (existingClearBtn) {
      existingClearBtn.setAttribute("aria-label", window.i18n.t("common_clear_search_aria"));
      const hasQuery = Boolean(query);
      existingClearBtn.classList.toggle("is-hidden", !hasQuery);
      existingClearBtn.style.display = hasQuery ? "inline-flex" : "none";
    }
    _setRegisterHtml(els.existingResults, resultsHtml);
  }

  function renderMasterThreatRegister(data) {
    const container = document.getElementById("fac-master-threats-container");
    if (!container) return;

    const draftState = _captureMasterDraftNotes(container);
    const lang = window.workshopSummary.resolveLanguage();
    const esc = (window.utils?.escapeHtml) || (s => s);
    const cardRegistry = window.cardComponent?.globalCardsRegistry || {};

    const allWorkshopBuckets = window.facilitator?.getWorkshopBuckets ? window.facilitator.getWorkshopBuckets() : [];
    const registerBuckets = (Array.isArray(data.buckets) && data.buckets.length > 0) ? data.buckets : allWorkshopBuckets;
    const allThreats = window.workshopSummary.aggregateWorkshopThreats(data, {
      mode: "live",
      lang,
      buckets: registerBuckets,
      cardRegistry,
      includeAllDeckCards: true
    });

    const kpis = window.workshopSummary.computeWorkshopKpis(allThreats, { buckets: allWorkshopBuckets });
    const counts = {
      ALL: allThreats.length,
      CONFLICT: kpis.conflictCount,
      UNASSIGNED: kpis.unassignedCount,
      ...kpis.bucketCounts
    };
    _syncDynamicRegisterBuckets(allWorkshopBuckets, kpis, allThreats);

    const query = (facilitatorThreatSearchQuery || "").toLowerCase().trim();
    const filteredThreats = allThreats.filter(th => _matchesFacilitatorThreatFilters(th, facilitatorBucketFilter, query, allWorkshopBuckets, lang));

    const masterHandled = data.master_state?.handled || {};
    _sortMasterThreats(filteredThreats, masterHandled);

    const headerHtml = _renderMasterRegisterHeaderHtml(allThreats.length, counts.UNASSIGNED);
    const searchBoxHtml = _renderMasterThreatSearchBoxHtml(esc);
    const toolbarHtml = _renderMasterFilterToolbarHtml(counts, allWorkshopBuckets, allThreats.length, esc);
    const listHtml = _renderMasterThreatsListHtml(filteredThreats, data.buckets || [], masterHandled, lang, esc);
    const resultsHtml = `
      ${toolbarHtml}
      <div class="facilitator-threats-list">
        ${listHtml}
      </div>
    `;

    const existingHeader = container.querySelector("#fac-master-threats-header");
    const existingSearch = container.querySelector("#fac-threat-search-input");
    const existingResults = container.querySelector("#fac-master-threats-results");

    if (existingHeader && existingSearch && existingResults) {
      _patchMasterRegisterDom(
        { container, existingHeader, existingSearch, existingResults },
        headerHtml,
        resultsHtml,
        query
      );
    } else {
      const threatsHtml = `
        <div id="fac-master-threats-header">${headerHtml}</div>
        ${searchBoxHtml}
        <div id="fac-master-threats-results">${resultsHtml}</div>
      `;
      _setRegisterHtml(container, threatsHtml);
    }

    _restoreMasterDraftNotes(container, draftState);
  }

  function handleFacilitatorThreatSearch(val = "") {
    facilitatorThreatSearchQuery = (val || "").trim();
    const curData = window.facilitator.getData?.();
    if (curData) {
      renderMasterThreatRegister(curData);
    }
  }

  function setFacilitatorBucketFilter(val) {
    facilitatorBucketFilter = val || "ALL";
    const curData = window.facilitator.getData?.();
    if (curData) {
      renderMasterThreatRegister(curData);
    }
  }

  const registerMethods = {
    renderMasterThreatRegister,
    handleFacilitatorThreatSearch,
    setFacilitatorBucketFilter,
    getBucketFilter: () => facilitatorBucketFilter
  };

  window.facilitatorRegister = registerMethods;
  Object.assign(window.facilitator, registerMethods);
})(window);
