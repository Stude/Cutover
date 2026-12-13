/**
 * Facilitator Showcase Presentation, Discussion Tips & Spotlight Module for Cutover.
 * Part of Cutover Facilitator Suite.
 */

(function (window) {
  "use strict";

  window.facilitator = window.facilitator || {};

  const SHOWCASE_PROMPTS_STORAGE_KEY = "cutover_showcase_prompts";

  let showcaseMasterCards = [];
  let showcaseCards = [];
  let showcaseIndex = 0;
  let showcaseBucketFilter = "ALL";
  let allDeckCardsCache = [];
  const _showcaseNoteDrafts = Object.create(null);
  let _activeShowcaseCardId = null;

  function _captureShowcaseNoteDraft() {
    if (_activeShowcaseCardId === null) return;
    const input = document.getElementById("showcase-new-note-input");
    if (!input) return;
    const prioEl = document.getElementById("showcase-new-note-priority");
    const ownerEl = document.getElementById("showcase-new-note-owner");
    const text = input.value || "";
    const priority = prioEl?.value || "";
    const owner = ownerEl?.value || "";
    const key = String(_activeShowcaseCardId);
    if (text || priority || owner) {
      _showcaseNoteDrafts[key] = { text, priority, owner };
    } else {
      delete _showcaseNoteDrafts[key];
    }
  }

  function _restoreShowcaseNoteDraft(cardId, activeElId, selStart, selEnd) {
    const draft = _showcaseNoteDrafts[String(cardId)];
    const input = document.getElementById("showcase-new-note-input");
    const prioEl = document.getElementById("showcase-new-note-priority");
    const ownerEl = document.getElementById("showcase-new-note-owner");
    if (draft) {
      if (input) input.value = draft.text || "";
      if (prioEl) prioEl.value = draft.priority || "";
      if (ownerEl) ownerEl.value = draft.owner || "";
    }
    const targetEl = activeElId ? document.getElementById(activeElId) : null;
    if (targetEl) {
      targetEl.focus();
      if (activeElId === "showcase-new-note-input" && typeof selStart === "number" && typeof selEnd === "number") {
        targetEl.setSelectionRange?.(selStart, selEnd);
      }
    }
  }

  function _persistShowcaseNoteMeta(cardId, noteId, metaPatch) {
    const activeView = window.app?.getActiveView?.() || document.body?.dataset?.activeView || "";
    if (activeView === "player" || (!activeView && window.dnd && !window.facilitator?.getData?.())) {
      window.dnd?.updateCardNote?.(cardId, noteId, null, metaPatch);
      return;
    }
    if (activeView !== "merge" && activeView !== "player") {
      window.facilitator?.updateMasterNote?.(cardId, noteId, null, metaPatch);
    }
    window.facilitator?.updateOfflineFacilitatorNote?.(cardId, noteId, null, metaPatch);
  }

  function updateShowcaseNoteMeta(cardId, noteId, metaPatch, refreshHeader = false) {
    if (!cardId || !noteId) return;
    _persistShowcaseNoteMeta(cardId, noteId, metaPatch);
    if (refreshHeader) {
      const notes = window.facilitator?.getShowcaseNotes ? window.facilitator.getShowcaseNotes(cardId) : [];
      const updatedNote = notes.find(n => n && (n.id === noteId || String(n.id) === String(noteId)));
      const noteEl = document.querySelector(`.showcase-sticky-note[data-note-id="${window.utils?.escapeCssAttr ? window.utils.escapeCssAttr(noteId) : noteId}"]`);
      const metaSpan = noteEl?.querySelector(".showcase-note-meta-badges");
      if (metaSpan && updatedNote && window.utils?.buildNoteMetaBadgesHtml) {
        metaSpan.innerHTML = window.utils.buildNoteMetaBadgesHtml(updatedNote);
      }
      window.cardComponent?.cardModal?.updateNotesSidebar?.();
    }
  }

  function invalidateShowcaseCache() {
    showcaseMasterCards = [];
    showcaseCards = [];
  }

  function getWorkshopBuckets() {
    const lang = window.workshopSummary?.resolveLanguage
      ? window.workshopSummary.resolveLanguage()
      : (window.i18n?.getLang?.() || window.i18n?.getDefaultLang?.() || "");
    const activeView = window.app?.getActiveView?.() || document.body?.dataset?.activeView || "";
    let rawBuckets = [];

    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    const mergedData = window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData;
    if (activeView === "merge" && mergedData && Array.isArray(mergedData.buckets) && mergedData.buckets.length > 0) {
      rawBuckets = mergedData.buckets;
    } else if (activeView === "player" && window.dnd && Array.isArray(window.dnd.buckets) && window.dnd.buckets.length > 0) {
      rawBuckets = window.dnd.buckets;
    } else if (curData && Array.isArray(curData.buckets) && curData.buckets.length > 0) {
      rawBuckets = curData.buckets;
    } else if (window.dnd && Array.isArray(window.dnd.buckets) && window.dnd.buckets.length > 0) {
      rawBuckets = window.dnd.buckets;
    } else if (mergedData && Array.isArray(mergedData.buckets) && mergedData.buckets.length > 0) {
      rawBuckets = mergedData.buckets;
    } else {
      rawBuckets = window.utils?.DEFAULT_WORKSHOP_BUCKETS || [];
    }

    const lookup = window.workshopSummary.buildBucketLookup(rawBuckets, lang);
    return lookup.list.map(b => ({ id: b.id, name: b.name, color: b.color }));
  }

  function _computeShowcaseBucketStats(cards, allBuckets) {
    const bucketLookup = window.workshopSummary.buildBucketLookup(allBuckets);
    const pseudoThreats = cards.map(c => {
      const plData = getShowcasePlacements(c.id);
      const distinctBuckets = [];
      for (const p of (plData.placements || [])) {
        const rawKey = p.bucketId || p.bucket;
        if (!window.workshopSummary.isAssignedBucketId(rawKey)) continue;
        let matched = bucketLookup.findBucket(rawKey) || bucketLookup.findBucket(p.bucket);
        if (!matched && rawKey) {
          allBuckets.push({ id: rawKey, name: p.bucket || rawKey, color: "#38bdf8" });
          matched = allBuckets.at(-1);
        }
        if (matched && !distinctBuckets.includes(matched.id)) {
          distinctBuckets.push(matched.id);
        }
      }
      return {
        distinctBuckets,
        isTriaged: Boolean(plData.placements && plData.placements.length > 0),
        isConflict: Boolean(plData.isConflict)
      };
    });

    const kpis = window.workshopSummary.computeWorkshopKpis(pseudoThreats, { buckets: allBuckets });
    return {
      bucketCounts: kpis.bucketCounts,
      conflictCount: kpis.conflictCount,
      unassignedCount: kpis.unassignedCount
    };
  }

  function _buildShowcaseBucketOptionsHtml(allBuckets, bucketCounts, conflictCount, unassignedCount, totalCards, esc) {
    const allLabel = window.i18n.t("player_filter_all_cards");
    const conflictLabel = window.i18n.t("fac_kpi_conflicts");
    const unassignedLabel = window.i18n.t("fac_not_yet_triaged_badge");

    let optionsHtml = `<option value="ALL">${esc(allLabel)} (${totalCards})</option>`;
    if (conflictCount > 0) {
      optionsHtml += `<option value="CONFLICT">▲ ${esc(conflictLabel)} (${conflictCount})</option>`;
    }
    allBuckets.forEach(b => {
      const count = bucketCounts[b.id] || 0;
      const bMeta = (window.utils?.getBucketMeta) ? window.utils.getBucketMeta(b, -1, allBuckets) : { symbol: "" };
      const sym = bMeta.symbol ? `${esc(bMeta.symbol)} ` : "";
      optionsHtml += `<option value="${esc(b.id)}">${sym}${esc(b.name)} (${count})</option>`;
    });
    if (unassignedCount > 0) {
      optionsHtml += `<option value="UNASSIGNED">○ ${esc(unassignedLabel)} (${unassignedCount})</option>`;
    }
    return optionsHtml;
  }

  function _updateShowcaseUnassignedQuickBtn(unassignedCount) {
    const quickBtn = document.getElementById("showcase-unassigned-quick-btn");
    const quickLabel = document.getElementById("showcase-unassigned-quick-label");
    if (!quickBtn) return;
    if (unassignedCount > 0) {
      quickBtn.style.display = "inline-flex";
      if (quickLabel) {
        quickLabel.textContent = window.i18n.t("fac_untriaged_count_label", { count: unassignedCount });
      }
      quickBtn.classList.toggle("btn-primary", showcaseBucketFilter === "UNASSIGNED");
      quickBtn.classList.toggle("btn-warning", showcaseBucketFilter !== "UNASSIGNED");
    } else {
      quickBtn.style.display = "none";
    }
  }

  function populateShowcaseBucketDropdown() {
    const select = document.getElementById("showcase-bucket-filter-select");
    if (!select) return;

    const allBuckets = getWorkshopBuckets();
    const { bucketCounts, conflictCount, unassignedCount } = _computeShowcaseBucketStats(showcaseMasterCards, allBuckets);
    const esc = (window.utils?.escapeHtml) || (s => s);

    select.innerHTML = _buildShowcaseBucketOptionsHtml(allBuckets, bucketCounts, conflictCount, unassignedCount, showcaseMasterCards.length, esc);
    const validVals = ["ALL", "CONFLICT", "UNASSIGNED", ...allBuckets.map(b => b.id)];
    if (validVals.includes(showcaseBucketFilter)) {
      select.value = showcaseBucketFilter;
    } else {
      showcaseBucketFilter = "ALL";
      select.value = "ALL";
    }

    _updateShowcaseUnassignedQuickBtn(unassignedCount);
  }

  function applyShowcaseBucketFilter() {
    if (!showcaseBucketFilter || showcaseBucketFilter === "ALL") {
      showcaseCards = showcaseMasterCards.slice();
      return;
    }
    if (showcaseBucketFilter === "CONFLICT") {
      showcaseCards = showcaseMasterCards.filter(c => getShowcasePlacements(c.id).isConflict);
      return;
    }
    if (showcaseBucketFilter === "UNASSIGNED") {
      showcaseCards = showcaseMasterCards.filter(c => {
        const pl = getShowcasePlacements(c.id).placements;
        return !pl || pl.length === 0;
      });
      return;
    }
    const allBuckets = getWorkshopBuckets();
    const targetBucket = allBuckets.find(b => b.id === showcaseBucketFilter);
    const targetName = targetBucket ? targetBucket.name.toLowerCase() : "";

    showcaseCards = showcaseMasterCards.filter(c => {
      const plData = getShowcasePlacements(c.id);
      return plData.placements.some(p => {
        const bId = String(p.bucketId || "");
        const bName = String(p.bucket || "").toLowerCase();
        return bId === showcaseBucketFilter || (targetName && bName === targetName);
      });
    });
  }

  function setShowcaseBucketFilter(val) {
    showcaseBucketFilter = val || "ALL";
    const select = document.getElementById("showcase-bucket-filter-select");
    if (select && select.value !== showcaseBucketFilter) {
      select.value = showcaseBucketFilter;
    }
    const quickBtn = document.getElementById("showcase-unassigned-quick-btn");
    if (quickBtn) {
      const isUnassigned = showcaseBucketFilter === "UNASSIGNED";
      quickBtn.classList.toggle("btn-primary", isUnassigned);
      quickBtn.classList.toggle("btn-warning", !isUnassigned);
    }
    applyShowcaseBucketFilter();
    showcaseIndex = 0;
    renderShowcaseCard();
  }

  function _extractThreatCardsFromMerged(mergedData) {
    if (!mergedData || !Array.isArray(mergedData.threats) || mergedData.threats.length === 0) return [];
    return mergedData.threats.map(th => {
      const cid = String(th.id);
      const fullCard = window.cardComponent?.globalCardsRegistry?.[cid] ||
                       allDeckCardsCache.find(c => String(c.id) === cid);
      return fullCard || {
        id: th.id,
        title: th.title,
        category: th.category,
        description: th.description || "",
        image_url: "/card_assets/images/card_back.webp"
      };
    });
  }

  function _resolveShowcaseSourceCards(activeView, mergedThreatCards, data) {
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    const customDeck = window.wizard?._state?.uploadedCustomDeck || window.wizardPresets?._state?.uploadedCustomDeck;
    const reg = window.cardComponent?.globalCardsRegistry;
    const facilitatorCards = [
      ...(data?.deck_cards || []),
      ...(data?.player_custom_cards || [])
    ].filter(card => card?.id !== undefined && card?.id !== null);
    const uniqueFacilitatorCards = [...new Map(facilitatorCards.map(card => [String(card.id), card])).values()];
    if (activeView === "merge" && mergedThreatCards.length > 0) return mergedThreatCards;
    if (uniqueFacilitatorCards.length > 0) return uniqueFacilitatorCards;
    if (data?.cards?.length > 0) return data.cards;
    if (window.dnd?.allCards?.length > 0) return window.dnd.allCards;
    if (customDeck?.length > 0) return customDeck;
    if (mergedThreatCards.length > 0 && !curData) return mergedThreatCards;
    if (allDeckCardsCache.length > 0) return allDeckCardsCache;
    if (reg && Object.keys(reg).length > 0) {
      return Object.values(reg);
    }
    return null;
  }

  async function _fetchShowcaseFallbackCards() {
    try {
      const r = await fetch("/api/cards");
      const res = await r.json();
      if (res?.cards) {
        allDeckCardsCache = res.cards;
        window.cardComponent?.registerCards?.(res.cards);
        return res.cards;
      }
    } catch (e) {
      console.warn("Showcase cards fetch error:", e);
    }
    return [];
  }

  async function updateShowcaseDeck(data) {
    const activeView = window.utils?.detectActiveView ? window.utils.detectActiveView() : "";
    const mergedData = window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData;
    const mergedThreatCards = _extractThreatCardsFromMerged(mergedData);

    const directCards = _resolveShowcaseSourceCards(activeView, mergedThreatCards, data);
    if (directCards) {
      showcaseCards = directCards;
      window.cardComponent?.registerCards?.(showcaseCards);
    } else {
      showcaseCards = await _fetchShowcaseFallbackCards();
    }

    showcaseMasterCards = showcaseCards.slice();
    populateShowcaseBucketDropdown();
    applyShowcaseBucketFilter();
  }

  async function openShowcaseForCard(cardId) {
    const cid = String(cardId);
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    if (showcaseMasterCards.length === 0) {
      await updateShowcaseDeck(curData);
    }
    populateShowcaseBucketDropdown();

    let idx = showcaseCards.findIndex(c => String(c.id) === cid);
    if (idx === -1 && showcaseMasterCards.some(c => String(c.id) === cid)) {
      setShowcaseBucketFilter("ALL");
      idx = showcaseCards.findIndex(c => String(c.id) === cid);
    }
    if (idx === -1) {
      const fullCard = window.cardComponent?.globalCardsRegistry?.[cid] ||
                       allDeckCardsCache.find(c => String(c.id) === cid);
      if (fullCard) {
        showcaseMasterCards.push(fullCard);
        showcaseCards.push(fullCard);
        idx = showcaseCards.length - 1;
      } else {
        return;
      }
    }
    await openShowcase(idx);
  }

  function _getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function _isFullscreenSupported() {
    const doc = document;
    const el = doc.documentElement;
    if (doc.fullscreenEnabled === false || doc.webkitFullscreenEnabled === false) {
      return false;
    }
    return typeof el?.requestFullscreen === "function" || typeof el?.webkitRequestFullscreen === "function";
  }

  function _requestFullscreen(el) {
    if (!el) return Promise.resolve();
    if (typeof el.requestFullscreen === "function") {
      return Promise.resolve(el.requestFullscreen());
    }
    if (typeof el.webkitRequestFullscreen === "function") {
      return Promise.resolve(el.webkitRequestFullscreen());
    }
    return Promise.resolve();
  }

  function _exitFullscreen() {
    if (typeof document.exitFullscreen === "function") {
      return Promise.resolve(document.exitFullscreen());
    }
    if (typeof document.webkitExitFullscreen === "function") {
      return Promise.resolve(document.webkitExitFullscreen());
    }
    return Promise.resolve();
  }

  async function openShowcase(index = 0) {
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    if (showcaseMasterCards.length === 0) {
      await updateShowcaseDeck(curData);
    }
    populateShowcaseBucketDropdown();
    applyShowcaseBucketFilter();

    showcaseIndex = Math.max(0, Math.min(index, Math.max(0, showcaseCards.length - 1)));

    const fsBtn = document.getElementById("showcase-fullscreen-toggle-btn");
    if (fsBtn) {
      fsBtn.classList.toggle("is-hidden", !_isFullscreenSupported());
    }

    const overlay = document.getElementById("showcase-modal-overlay");
    if (overlay) {
      window.utils.openDialog(overlay);
    }
    updateShowcasePromptsUI();
    renderShowcaseCard();
  }

  function closeShowcase() {
    if (_getFullscreenElement()) {
      _exitFullscreen().catch(() => {});
    }
    const overlay = document.getElementById("showcase-modal-overlay");
    if (overlay) {
      window.utils.closeDialog(overlay);
    }
  }

  function toggleShowcaseFullScreen() {
    if (!_getFullscreenElement()) {
      _requestFullscreen(document.documentElement).catch(err => console.warn("Fullscreen request error:", err));
    } else {
      _exitFullscreen().catch(err => console.warn("Fullscreen exit error:", err));
    }
  }

  function updateShowcaseFullscreenUI() {
    const isFs = !!_getFullscreenElement();
    const overlay = document.getElementById("showcase-modal-overlay");
    if (overlay) {
      overlay.classList.toggle("is-fullscreen", isFs);
    }
    const iconEl = document.getElementById("showcase-fullscreen-icon");
    const labelEl = document.getElementById("showcase-fullscreen-label");
    const t = (k) => window.i18n.t(k);
    if (iconEl) {
      iconEl.innerHTML = window.icons?.svg ? window.icons.svg(isFs ? "minimize" : "maximize", 14) : "";
    }
    if (labelEl) labelEl.textContent = isFs ? t("showcase_fullscreen_exit_btn") : t("showcase_fullscreen_toggle_btn");
  }

  if (typeof document !== "undefined") {
    document.addEventListener("fullscreenchange", updateShowcaseFullscreenUI);
    document.addEventListener("webkitfullscreenchange", updateShowcaseFullscreenUI);
  }

  function showcasePrev() {
    if (showcaseCards.length <= 1) return;
    showcaseIndex = showcaseIndex > 0 ? showcaseIndex - 1 : showcaseCards.length - 1;
    renderShowcaseCard();
  }

  function showcaseNext() {
    if (showcaseCards.length <= 1) return;
    showcaseIndex = showcaseIndex < showcaseCards.length - 1 ? showcaseIndex + 1 : 0;
    renderShowcaseCard();
  }

  function _getMergeShowcasePlacements(cid) {
    const mergedData = window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData;
    if (mergedData?.threats) {
      const th = mergedData.threats.find(t => String(t.id) === cid);
      if (th && Array.isArray(th.placements) && th.placements.length > 0) {
        return { placements: th.placements, isConflict: !!th.is_conflict };
      }
    }
    return { placements: [], isConflict: false };
  }

  function _getPlayerShowcasePlacements(cid, cardId) {
    const placements = [];
    if (window.dnd?.cardPlacements) {
      const bId = window.dnd.cardPlacements[cid];
      if (window.workshopSummary.isAssignedBucketId(bId)) {
        const lang = window.workshopSummary.resolveLanguage();
        const bName = window.workshopSummary.resolveBucketLabel(bId, window.dnd.buckets || [], lang);
        placements.push({
          player: window.dnd.playerName || window.i18n.t("common_player_label"),
          group: window.dnd.groupName || "",
          bucketId: bId,
          bucket: bName,
          handled: window.dnd.isCardHandled ? window.dnd.isCardHandled(cardId) : false
        });
      }
    }
    return { placements, isConflict: false };
  }

  function _getFacilitatorShowcasePlacements(cid) {
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    if (!curData?.player_progress) return { placements: [], isConflict: false };

    const lang = window.workshopSummary.resolveLanguage();
    const bucketLookup = window.workshopSummary.buildBucketLookup(curData.buckets || [], lang);
    const placements = [];
    const bucketIds = new Set();

    curData.player_progress.forEach(p => {
      const tstate = p.triage_state || {};
      const bId = (tstate.placements || {})[cid];
      if (window.workshopSummary.isAssignedBucketId(bId)) {
        placements.push({
          player: p.player_name || window.i18n.t("common_player_label"),
          group: p.group_name || "",
          bucketId: bId,
          bucket: bucketLookup.resolveLabel(bId),
          handled: window.workshopSummary.isCardHandledInMap(tstate.handled || {}, cid)
        });
        bucketIds.add(bId);
      }
    });

    return { placements, isConflict: bucketIds.size > 1 };
  }

  function getShowcasePlacements(cardId) {
    const cid = String(cardId);
    const activeView = window.app?.getActiveView?.() || document.body?.dataset?.activeView || "";
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;

    if (activeView === "merge") {
      return _getMergeShowcasePlacements(cid);
    }
    if (activeView === "player" || (!curData && window.dnd?.cardPlacements)) {
      return _getPlayerShowcasePlacements(cid, cardId);
    }
    if (curData?.player_progress) {
      return _getFacilitatorShowcasePlacements(cid);
    }
    return { placements: [], isConflict: false };
  }

  function submitShowcaseNote() {
    if (showcaseCards.length === 0) return;
    const card = showcaseCards[showcaseIndex];
    if (!card) return;
    const input = document.getElementById("showcase-new-note-input");
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;

    const prioEl = document.getElementById("showcase-new-note-priority");
    const ownerEl = document.getElementById("showcase-new-note-owner");
    const priority = prioEl?.value || null;
    const owner = window.utils?.normalizeNoteOwner ? window.utils.normalizeNoteOwner(ownerEl?.value) : (ownerEl?.value?.trim() || null);

    input.value = "";
    if (prioEl) prioEl.value = "";
    if (ownerEl) ownerEl.value = "";
    delete _showcaseNoteDrafts[String(card.id)];

    const activeView = window.app?.getActiveView?.() || document.body?.dataset?.activeView || "";
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    const isFacilitator = !!(curData || activeView === "facilitator" || activeView === "merge");

    if ((activeView === "player" || !isFacilitator) && window.dnd?.addCardNote) {
      window.dnd.addCardNote(card.id, text, priority, owner);
      if (window.cardComponent?.cardModal?.updateNotesSidebar) {
        window.cardComponent.cardModal.updateNotesSidebar();
      }
      renderShowcaseCard();
    } else if (window.facilitator?.addMasterNote) {
      window.facilitator.addMasterNote(card.id, text, priority, owner);
    }

    const newInput = document.getElementById("showcase-new-note-input");
    if (newInput) {
      newInput.focus();
    }
    const notesList = document.querySelector(".showcase-notes-list");
    if (notesList) {
      notesList.scrollTop = notesList.scrollHeight;
    }
  }

  function _renderShowcaseEmpty(container, counterEl) {
    if (counterEl) {
      counterEl.textContent = "0 / 0";
    }
    const emptyMsg = window.i18n.t("fac_no_threats_in_bucket");
    const folderIcon = window.icons?.svg ? window.icons.svg("folder", 36) : "";
    container.innerHTML = `
      <div class="card-inner-frame showcase-card-frame showcase-empty-state">
        <span class="showcase-empty-icon">${folderIcon}</span>
        <p class="showcase-empty-desc">${emptyMsg}</p>
        <button type="button" class="btn btn-secondary btn-sm" data-action="showcase-bucket-filter-all">
          ↩ ${window.i18n.t("player_filter_all_cards")}
        </button>
      </div>
    `;
    const notesContainer = document.getElementById("showcase-notes-container");
    if (notesContainer) notesContainer.innerHTML = "";
  }

  function _isHandledInMap(map, cardId) {
    if (window.workshopSummary?.isCardHandledInMap) {
      return window.workshopSummary.isCardHandledInMap(map, cardId);
    }
    return Boolean(map[cardId] || map[String(cardId)]);
  }

  function _readShowcaseMergeHandled(cardId) {
    const mh = window.utils?.storage?.getJson?.("cutover_offline_fac_handled_merge", {}) || {};
    return _isHandledInMap(mh, cardId);
  }

  function _resolveShowcaseHandledStatus(card, activeView) {
    if (activeView === "player" && window.dnd?.isCardHandled) {
      return Boolean(window.dnd.isCardHandled(card.id));
    }
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    const isMergeContext = activeView === "merge" ||
      (!curData && (window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData));
    if (isMergeContext) {
      return _readShowcaseMergeHandled(card.id);
    }
    if (curData) {
      const mHandled = curData.master_state?.handled || {};
      return _isHandledInMap(mHandled, card.id);
    }
    return Boolean(window.dnd?.isCardHandled?.(card.id));
  }

  function _renderShowcasePlacementsSectionHtml(card, esc) {
    const placementData = getShowcasePlacements(card.id);
    const placements = placementData.placements || [];
    const isConflict = !!placementData.isConflict;
    const _scIcon = (name, size = 14, fb = "") => (window.icons?.svg ? window.icons.svg(name, size) : fb);
    const placementsTitle = window.i18n.t("fac_placements_word");
    const conflictBadge = window.i18n.t("fac_conflict_label");

    if (placements.length === 0) return "";
    const placementsListHtml = placements.map(p => {
      const bMeta = window.utils?.getBucketMeta
        ? window.utils.getBucketMeta(p.bucketId || p.bucket, -1, getWorkshopBuckets())
        : { index: 1, symbol: "◆", color: "#0072B2" };
      const getChipStatus = window.facilitator?.getShowcasePlacementChipStatus;
      const chipStatus = (typeof getChipStatus === "function")
        ? getChipStatus(p.handled)
        : (p.handled ? `<span class="badge badge-success badge-xs">${_scIcon("check", 11, "✓")}</span>` : "");
      return `
        <div class="showcase-placement-chip" data-border-left-color="${esc(bMeta.color)}">
          <span class="showcase-chip-player flex-row-gap-xs">${_scIcon("user", 12)} ${esc(p.player)}${p.group ? ` <span class="showcase-chip-group">(${esc(p.group)})</span>` : ""}:</span>
          <span class="badge accessible-badge showcase-chip-bucket" data-bg-color="${esc(bMeta.bg || "rgba(0,114,178,0.15)")}" data-badge-dark="${esc(bMeta.textDark || bMeta.color)}" data-badge-light="${esc(bMeta.textLight || bMeta.color)}" data-border-color="${esc(bMeta.border || bMeta.color)}">${bMeta.index}&nbsp;${bMeta.symbol}&nbsp;${esc(p.bucket)}</span>
          ${chipStatus}
        </div>
      `;
    }).join("");

    return `
      <div class="showcase-placements-wrapper">
        <div class="showcase-placements-header">
          <div class="showcase-section-heading flex-row-gap-xs">
            ${_scIcon("bar-chart", 15)} ${esc(placementsTitle)} (${placements.length})
          </div>
          ${isConflict ? `<span class="badge badge-danger badge-sm">${_scIcon("alert-triangle", 12)} ${esc(conflictBadge)}</span>` : ""}
        </div>
        <div class="showcase-placements-list">
          ${placementsListHtml}
        </div>
      </div>
    `;
  }

  function _renderSingleShowcaseNoteHtml(n, cardId, deleteNoteLabel, esc) {
    const userIcon = window.icons?.svg ? window.icons.svg("user", 12) : "";
    const delIcon = window.icons?.svg ? window.icons.svg("x", 12) : "×";
    const isFacNote = Boolean(n.isFacilitator || window.i18n?.matchesAnyTranslation?.("common_facilitator_label", n.group));
    const authorText = `${esc(n.author || n.player || "")}${n.group ? ` (${esc(n.group)})` : ""}`;
    const timeHtml = n.timestamp ? `<span class="showcase-note-time">${esc(n.timestamp)}</span>` : "";
    const delBtnHtml = n.editable !== false
      ? `
            <button type="button" class="btn btn-ghost btn-xs showcase-note-del-btn"
                    data-action="delete-showcase-note"
                    data-card-id="${esc(cardId)}"
                    data-note-id="${esc(n.id)}"
                    title="${deleteNoteLabel}"
                    aria-label="${deleteNoteLabel}: ${esc(n.text)}">${delIcon}</button>
          `
      : "";
    const metaBadgesHtml = window.utils?.buildNoteMetaBadgesHtml ? window.utils.buildNoteMetaBadgesHtml(n) : "";
    const metaEditHtml = (n.editable !== false && window.utils?.buildNoteMetaInputsHtml)
      ? `<div class="sticky-note-meta-edit-row">${window.utils.buildNoteMetaInputsHtml({
          dataCardId: cardId,
          noteId: n.id,
          priority: n.priority || "",
          owner: n.owner || "",
          priorityChangeAction: "update-showcase-note-priority",
          ownerInputAction: "update-showcase-note-owner",
          ownerChangeAction: "commit-showcase-note-owner"
        })}</div>`
      : "";
    return `
      <div class="showcase-sticky-note ${isFacNote ? "is-facilitator-note" : ""}" data-note-id="${esc(n.id)}">
        <div class="showcase-note-header">
          <span class="showcase-note-author flex-row-gap-xs">${userIcon} ${authorText}<span class="showcase-note-meta-badges">${metaBadgesHtml}</span></span>
          ${timeHtml}
          ${delBtnHtml}
        </div>
        ${metaEditHtml}
        <div class="showcase-note-body">${esc(n.text)}</div>
      </div>
    `;
  }

  function _renderShowcaseNotesListHtml(card, esc) {
    const noteIcon = window.icons?.svg ? window.icons.svg("file-text", 15) : "";
    const notes = window.facilitator?.getShowcaseNotes ? window.facilitator.getShowcaseNotes(card.id) : [];
    const titleText = window.i18n.t("showcase_notes_heading");
    const noNotesText = window.i18n.t("showcase_no_notes");
    const addNoteBtn = window.i18n.t("showcase_add_note_btn");
    const placeholder = window.i18n.t("showcase_note_placeholder");
    const deleteNoteLabel = esc(window.i18n.t("card_delete_note_title"));

    const notesHtml = notes.length > 0
      ? notes.map(n => _renderSingleShowcaseNoteHtml(n, card.id, deleteNoteLabel, esc)).join("")
      : `<div class="showcase-no-notes">${esc(noNotesText)}</div>`;

    return `
      <div class="showcase-notes-wrapper">
        <div class="showcase-section-heading showcase-notes-heading flex-row-gap-xs">
          ${noteIcon} ${esc(titleText)} (${notes.length})
        </div>
        <div class="showcase-notes-list">
          ${notesHtml}
        </div>
        <div class="showcase-add-note-box">
          <div class="showcase-note-meta-row">
            ${window.utils?.buildNoteMetaInputsHtml ? window.utils.buildNoteMetaInputsHtml({ priorityId: "showcase-new-note-priority", ownerId: "showcase-new-note-owner" }) : ""}
          </div>
          <div class="showcase-note-input-row">
            <input type="text" id="showcase-new-note-input" class="form-input showcase-note-input" placeholder="${esc(placeholder)}" maxlength="300" aria-label="${esc(placeholder)}" />
            <button type="button" class="btn btn-secondary btn-sm" data-action="submit-showcase-note">${esc(addNoteBtn)}</button>
          </div>
        </div>
      </div>
    `;
  }

  function _updateShowcaseCounter(counterEl) {
    if (!counterEl) return;
    const filterSuffix = (showcaseBucketFilter && showcaseBucketFilter !== "ALL")
      ? (showcaseBucketFilter === "CONFLICT"
          ? window.i18n.t("showcase_filtered_conflicts_tag")
          : showcaseBucketFilter === "UNASSIGNED"
            ? window.i18n.t("showcase_filtered_unassigned_tag")
            : ` [${showcaseCards.length}/${showcaseMasterCards.length}]`)
      : "";
    counterEl.textContent = `${showcaseIndex + 1} / ${showcaseCards.length}${filterSuffix ? ` ${filterSuffix}` : ""}`;
  }

  function _isShowcasePromptsVisible() {
    const saved = window.utils?.storage?.get?.(SHOWCASE_PROMPTS_STORAGE_KEY);
    return saved !== "0";
  }

  function updateShowcasePromptsUI() {
    const show = _isShowcasePromptsVisible();
    const btn = document.getElementById("showcase-prompts-toggle-btn");
    if (btn) {
      btn.setAttribute("aria-pressed", show ? "true" : "false");
    }
    const iconEl = document.getElementById("showcase-prompts-icon");
    if (iconEl && window.icons?.svg) {
      iconEl.innerHTML = window.icons.svg(show ? "lightbulb" : "eye-off", 14);
    }
  }

  function toggleShowcasePrompts() {
    const next = !_isShowcasePromptsVisible();
    window.utils?.storage?.set?.(SHOWCASE_PROMPTS_STORAGE_KEY, next ? "1" : "0");
    updateShowcasePromptsUI();
    renderShowcaseCard();
  }

  function _renderShowcasePromptsHtml(card) {
    if (!_isShowcasePromptsVisible()) return "";
    const getPrompts = window.facilitatorRisk?.getFacilitatorPromptsHtml || window.facilitator?.getFacilitatorPromptsHtml;
    if (typeof getPrompts === "function") {
      return getPrompts(card);
    }
    return "";
  }

  function _renderShowcaseNotesAndPlacements(card) {
    const notesContainer = document.getElementById("showcase-notes-container");
    if (!notesContainer) return;
    _captureShowcaseNoteDraft();
    _activeShowcaseCardId = card.id;
    const activeEl = document.activeElement;
    const activeElId = (activeEl && ["showcase-new-note-input", "showcase-new-note-priority", "showcase-new-note-owner"].includes(activeEl.id))
      ? activeEl.id
      : null;
    const selStart = activeElId === "showcase-new-note-input" ? activeEl.selectionStart : null;
    const selEnd = activeElId === "showcase-new-note-input" ? activeEl.selectionEnd : null;
    const esc = (window.utils?.escapeHtml) || (s => s);

    const placementsSection = _renderShowcasePlacementsSectionHtml(card, esc);
    const notesSection = _renderShowcaseNotesListHtml(card, esc);
    const promptsSection = _renderShowcasePromptsHtml(card);

    const fullNotesHtml = placementsSection + notesSection + promptsSection;
    if (window.utils?.setHtml) {
      window.utils.setHtml(notesContainer, fullNotesHtml);
    } else {
      notesContainer.innerHTML = fullNotesHtml;
    }

    const noteInput = document.getElementById("showcase-new-note-input");
    if (noteInput) {
      noteInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          submitShowcaseNote();
        }
      });
    }
    _restoreShowcaseNoteDraft(card.id, activeElId, selStart, selEnd);

    const notesList = notesContainer.querySelector(".showcase-notes-list");
    if (notesList) {
      notesList.scrollTop = notesList.scrollHeight;
    }
  }

  function renderShowcaseCard() {
    const container = document.getElementById("showcase-card-container");
    const counterEl = document.getElementById("showcase-counter");
    if (!container) return;

    if (showcaseCards.length === 0) {
      _renderShowcaseEmpty(container, counterEl);
      return;
    }

    showcaseIndex = Math.max(0, Math.min(showcaseIndex, showcaseCards.length - 1));
    const card = showcaseCards[showcaseIndex];
    if (!card) return;

    _updateShowcaseCounter(counterEl);

    const getMeta = (window.utils?.getCardMeta) || (() => ({ icon: "", color: "#94a3b8", border: "#475569" }));
    const meta = getMeta(card.category);

    container.style.setProperty("--cat-color", meta.color);
    container.style.setProperty("--cat-border", meta.border);

    const activeView = window.app?.getActiveView?.() || document.body?.dataset?.activeView || "";
    const isShowcaseHandled = _resolveShowcaseHandledStatus(card, activeView);

    if (window.cardComponent?.renderCardInnerFrameHTML) {
      const innerHtml = window.cardComponent.renderCardInnerFrameHTML(card, {
        extraClass: "showcase-card-frame",
        isHandled: isShowcaseHandled,
        showcaseCounter: `${showcaseIndex + 1} / ${showcaseCards.length}`,
        titleTag: "h2",
        titleExtraClass: "showcase-title",
        descExtraClass: "showcase-desc"
      });
      if (window.utils?.setHtml) {
        window.utils.setHtml(container, innerHtml);
      } else {
        container.innerHTML = innerHtml;
      }
    }

    _renderShowcaseNotesAndPlacements(card);
  }

  // Global keyboard navigation for showcase (Escape handled centrally in events.js)
  if (typeof window !== "undefined") {
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") return;
      const overlay = document.getElementById("showcase-modal-overlay");
      if (!overlay?.classList?.contains("open")) return;

      const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : "";
      if (activeTag === "input" || activeTag === "textarea" || activeTag === "select") return;
      const isInteractive = activeTag === "button" || activeTag === "a" ||
        (document.activeElement?.getAttribute("role") === "button");
      if (isInteractive && e.code === "Space") return;

      if (e.key === "ArrowLeft") {
        showcasePrev();
      } else if (e.key === "ArrowRight") {
        showcaseNext();
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        toggleShowcaseFullScreen();
      } else if (e.code === "Space" || e.key.toLowerCase() === "h") {
        if (showcaseCards.length > 0 && showcaseCards[showcaseIndex]) {
          e.preventDefault();
          if (window.facilitator?.toggleMasterHandled) {
            window.facilitator.toggleMasterHandled(showcaseCards[showcaseIndex].id);
          }
        }
      }
    });
  }

  window.facilitatorShowcase = {
    getWorkshopBuckets,
    populateShowcaseBucketDropdown,
    setShowcaseBucketFilter,
    updateShowcaseDeck,
    openShowcaseForCard,
    openShowcase,
    closeShowcase,
    toggleShowcaseFullScreen,
    toggleShowcasePrompts,
    showcasePrev,
    showcaseNext,
    getShowcasePlacements,
    submitShowcaseNote,
    updateShowcaseNoteMeta,
    renderShowcaseCard,
    invalidateShowcaseCache
  };

  Object.assign(window.facilitator, window.facilitatorShowcase);
})(window);
