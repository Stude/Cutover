/**
 * Drag and Drop & Classification Management Coordinator (dnd.js)
 * Orchestrates TriageManager state, undo/redo, notes CRUD, filtering,
 * custom threats, exports, and delegates wheel/storage/board rendering
 * to dnd_wheel.js, dnd_storage.js, and dnd_board.js.
 */

(function (window) {
  "use strict";

  function _recordActionUndo(dndManager, action) {
    if (!dndManager.undoStack) dndManager.undoStack = [];
    dndManager.undoStack.push(action);
    if (dndManager.undoStack.length > 30) {
      dndManager.undoStack.shift();
    }
    if (!action._fromUndoRedo) {
      dndManager.redoStack = [];
    }
  }

  function _recordMoveUndo(dndManager, cardId, currentBucketId, safeTarget, targetIndex) {
    const currentList = dndManager.bucketOrders[currentBucketId] || [];
    const oldIdx = currentList.findIndex(id => dndManager._normId(id) === cardId);
    _recordActionUndo(dndManager, {
      type: "move",
      cardId,
      sourceBucketId: currentBucketId,
      sourceIndex: oldIdx >= 0 ? oldIdx : null,
      targetBucketId: safeTarget,
      targetIndex
    });
  }

  function _adjustFocusedCardOnMove(dndManager, cardId, currentBucketId) {
    const currentList = dndManager.bucketOrders[currentBucketId] || [];
    const oldIdx = currentList.findIndex(id => dndManager._normId(id) === cardId);
    const remainingInSource = currentList.filter(id => dndManager._normId(id) !== cardId);
    if (remainingInSource.length > 0) {
      const nextIdx = Math.min(Math.max(0, oldIdx), remainingInSource.length - 1);
      dndManager.focusedCardId = remainingInSource[nextIdx];
    } else {
      dndManager.focusedCardId = null;
    }
  }

  function _reorderBucketsOnMove(dndManager, cardId, currentBucketId, safeTarget, targetIndex) {
    if (dndManager.bucketOrders[currentBucketId]) {
      dndManager.bucketOrders[currentBucketId] = dndManager.bucketOrders[currentBucketId].filter(id => dndManager._normId(id) !== cardId);
    }
    if (safeTarget === "hand") {
      delete dndManager.cardPlacements[cardId];
      delete dndManager.cardPlacements[String(cardId)];
    } else {
      delete dndManager.cardPlacements[String(cardId)];
      dndManager.cardPlacements[cardId] = safeTarget;
    }
    if (!dndManager.bucketOrders[safeTarget]) {
      dndManager.bucketOrders[safeTarget] = [];
    }
    dndManager.bucketOrders[safeTarget] = dndManager.bucketOrders[safeTarget].filter(id => dndManager._normId(id) !== cardId);
    if (targetIndex !== null && targetIndex >= 0 && targetIndex <= dndManager.bucketOrders[safeTarget].length) {
      dndManager.bucketOrders[safeTarget].splice(targetIndex, 0, cardId);
    } else {
      dndManager.bucketOrders[safeTarget].push(cardId);
    }
  }

  class TriageManager {
    gameId = null;
    playerToken = null;
    allCards = [];
    buckets = [];
    cardPlacements = {};
    bucketOrders = {};
    handledCards = {};
    cardNotes = {};
    draggedCardId = null;
    focusedCardId = null;
    keyboardListenerAttached = false;
    viewDensity = "cards";
    lastModifiedTime = 0;
    lastExportTime = 0;
    allowServerSync = false;
    undoStack = [];
    redoStack = [];
    _syncSeq = 0;
    _retryAttempt = 0;
    _e2eeLocked = false;
    playerIndex = null;
    playerId = "";
    currentLoadedCardsMap = {};

    constructor() {
      const savedDensity = (window.utils?.storage?.get)
        ? window.utils.storage.get("cutover_view_density")
        : null;
      if (savedDensity === "compact" || savedDensity === "cards") {
        this.viewDensity = savedDensity;
      }
      window.dndStorage?.bindGlobalStorageListeners?.();
    }

    _resolveInitOptions(options) {
      return {
        serverTriageState: options?.serverTriageState ?? null,
        allowServerSync: options?.allowServerSync === true,
        e2eeLocked: options?.e2eeLocked === true
      };
    }

    init(gameId, playerToken, cards, buckets, playerName = "", groupName = "", options = {}) {
      const resolved = this._resolveInitOptions(options);
      this.gameId = gameId || "";
      this.playerToken = playerToken || "";
      this.allCards = cards || [];
      this.buckets = buckets || [];
      this.playerName = playerName || document.getElementById("player-name-display")?.textContent || window.i18n.t("common_player_label");
      this.groupName = groupName || document.getElementById("player-group-display")?.textContent || "";
      this.allowServerSync = resolved.allowServerSync;
      this._e2eeLocked = resolved.e2eeLocked;

      window.dndStorage?.renderPlayerSyncPill?.(this.allowServerSync);

      window.cardComponent?.registerCards?.(this.allCards);
      this.currentLoadedCardsMap = {};
      this.allCards.forEach(c => {
        this.currentLoadedCardsMap[String(c.id)] = c;
      });

      this.loadState(resolved.serverTriageState);
      this.ensureConsistency();
      this.render();
      this.attachEventListeners();

      if (this.allowServerSync && !this._e2eeLocked) {
        this.syncToServer(true);
      }
    }

    getStorageKey() {
      const keyPart = this.playerId || "player";
      return `cutover_state_${this.gameId}_${keyPart}`;
    }

    hasAnyAnswers() {
      const placedCount = Object.keys(this.cardPlacements || {}).length;
      const handledCount = Object.keys(this.handledCards || {}).filter(k => this.handledCards[k]).length;
      const notesCount = Object.keys(this.cardNotes || {}).filter(k => {
        const val = this.cardNotes[k];
        if (!val) return false;
        if (typeof val === "string") return Boolean(val.trim());
        if (Array.isArray(val)) return val.length > 0;
        return true;
      }).length;
      const customCount = (this.customCards || []).length;
      return (placedCount > 0 || handledCount > 0 || notesCount > 0 || customCount > 0);
    }

    _applyLocalTriagePayload(parsed, serverTriageState, savedTime, now) {
      if (parsed.lastExportTime && parsed.lastExportTime > this.lastExportTime) {
        this.lastExportTime = parsed.lastExportTime;
      }
      if (parsed.modifiedAt && parsed.modifiedAt > this.lastModifiedTime) {
        this.lastModifiedTime = parsed.modifiedAt;
      }

      const sPlacements = (serverTriageState?.placements) || {};
      const sOrders = (serverTriageState?.orders) || {};
      const sHandled = (serverTriageState?.handled) || {};
      const sNotes = (serverTriageState?.notes) || {};

      const sCustomCards = (serverTriageState?.custom_cards) || [];
      this.customCards = parsed.custom_cards || sCustomCards || [];
      window.dndStorage?.registerCustomDeckCards?.(this.customCards, this.allCards);

      if (parsed.placements) {
        this.cardPlacements = { ...sPlacements, ...parsed.placements };
        this.bucketOrders = { ...sOrders, ...parsed.orders };
        this.handledCards = { ...sHandled, ...parsed.handled };
        this.cardNotes = { ...sNotes, ...parsed.notes };
      }

      if (!this.lastModifiedTime && this.hasAnyAnswers()) {
        this.lastModifiedTime = savedTime || now;
      }
    }

    _tryLoadLocalSavedState(key, exportKey, modKey, serverTriageState) {
      const storage = window.utils?.storage;
      if (!storage?.get?.(key)) return false;
      try {
        const parsed = typeof storage.getJson === "function"
          ? storage.getJson(key)
          : window.utils?.safeJsonParse?.(storage.get(key));
        if (!parsed || typeof parsed !== "object") return false;

        const now = Date.now();
        const savedTime = parsed.timestamp || 0;
        const retention = window.utils?.RETENTION_MS;
        const isExpired = savedTime > 0 && (now - savedTime > retention);

        if (isExpired) {
          window.dndStorage?.clearExpiredLocalSession?.(key, exportKey, modKey);
          this.lastExportTime = 0;
          this.lastModifiedTime = 0;
          return false;
        }
        this._applyLocalTriagePayload(parsed, serverTriageState, savedTime, now);
        return true;
      } catch (e) {
        console.warn("Could not parse saved local state:", e);
        return false;
      }
    }

    _applyServerFallbackState(serverTriageState) {
      if (serverTriageState && typeof serverTriageState === "object") {
        this.customCards = serverTriageState.custom_cards || [];
        window.dndStorage?.registerCustomDeckCards?.(this.customCards, this.allCards);
        this.cardPlacements = serverTriageState.placements || {};
        this.bucketOrders = serverTriageState.orders || {};
        this.handledCards = serverTriageState.handled || {};
        this.cardNotes = serverTriageState.notes || {};
        if (this.hasAnyAnswers() && !this.lastModifiedTime) {
          this.lastModifiedTime = Date.now();
        }
        return true;
      }
      return false;
    }

    loadState(serverTriageState = null) {
      const key = this.getStorageKey();
      const exportKey = "cutover_exported_" + key;
      const modKey = "cutover_modified_" + key;
      const getVal = (k) => window.utils?.storage?.get(k) ?? null;
      this.lastExportTime = Number.parseInt(getVal(exportKey), 10) || 0;
      this.lastModifiedTime = Number.parseInt(getVal(modKey), 10) || 0;

      if (this._tryLoadLocalSavedState(key, exportKey, modKey, serverTriageState)) {
        return;
      }

      if (this._applyServerFallbackState(serverTriageState)) {
        return;
      }

      this.customCards = [];
      this.cardPlacements = {};
      this.bucketOrders = {};
      this.handledCards = {};
      this.cardNotes = {};
      this.lastModifiedTime = 0;
      this.lastExportTime = 0;
    }

    saveState(immediate = false, markModified = true) {
      if (markModified) {
        this.lastModifiedTime = Date.now();
      }
      window.dndStorage?.saveLocalTriageSnapshot?.(this, this.getStorageKey());
      this.syncToServer(immediate);
    }

    recordExport() {
      this.lastExportTime = Date.now();
      const key = this.getStorageKey();
      const retention = window.utils?.RETENTION_MS;
      window.utils?.storage?.set("cutover_exported_" + key, String(this.lastExportTime), retention);
      this.saveState(true, false);
    }

    resetAllTriage(options = {}) { // resetAllTriage()
      const key = this.getStorageKey();
      this.cardPlacements = {};
      this.handledCards = {};
      this.cardNotes = {};
      this.customCards = [];
      this.lastModifiedTime = 0;
      this.lastExportTime = 0;
      this.undoStack = [];
      this.redoStack = [];
      this.allCards = (this.allCards || []).filter(c => !c.is_custom && !c.custom);
      this.bucketOrders = { hand: this.allCards.map(c => this._normId(c.id)) };
      (this.buckets || []).forEach(b => {
        if (b?.id && b.id !== "hand") {
          this.bucketOrders[b.id] = [];
        }
      });
      window.dndStorage?.clearLocalTriageStorage?.(key);
      if (window.appPlayer?.renderCategoryFilterPills) {
        window.appPlayer.renderCategoryFilterPills(this.allCards);
      }
      if (this.allowServerSync && !options?.skipServerSync) {
        this.syncToServer(true);
      }
      this._skipLocalWrite = Boolean(options?.skipLocalWrite);
      try {
        this.render();
      } finally {
        this._skipLocalWrite = false;
      }
    }

    syncToServer(immediate = false) {
      window.dndStorage?.syncTriageToServer?.(this, immediate);
    }

    // ---------------- Card Notes CRUD ----------------
    getCardNotes(cardId) {
      const cid = String(cardId);
      const numId = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId(cardId) : cardId;
      const raw = this.cardNotes[cid] || (typeof numId === "number" ? this.cardNotes[numId] : null);
      if (!raw) return [];
      const activePlayerName = this.playerName ||
        document.getElementById("player-name-display")?.textContent.trim() ||
        window.i18n.t("common_player_label");
      const activeGroupName = this.groupName ||
        document.getElementById("player-group-display")?.textContent.trim() ||
        "";
      if (Array.isArray(raw)) {
        return raw.map(item => {
          if (item && !item.author) {
            item.author = activePlayerName;
          }
          if (item && !item.group && activeGroupName) {
            item.group = activeGroupName;
          }
          return item;
        }).filter(item => item?.text?.trim());
      }
      return [];
    }

    addCardNote(cardId, text, priority = null, owner = null) {
      if (!text?.trim()) return null;
      const key = String(cardId);
      const existing = this.getCardNotes(cardId);
      const now = new Date();
      const timeMs = Date.now();
      const timeStr = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const activePlayerName = this.playerName ||
        document.getElementById("player-name-display")?.textContent.trim() ||
        window.i18n.t("common_player_label");
      const activeGroupName = this.groupName ||
        document.getElementById("player-group-display")?.textContent.trim() ||
        "";
      const noteObj = {
        id: (window.utils?.generateSecureId ? window.utils.generateSecureId("note") : ("note_" + timeMs)),
        text: text.trim(),
        author: activePlayerName,
        group: activeGroupName,
        timestamp: timeStr,
        created_at: timeMs
      };
      if (priority) noteObj.priority = priority;
      if (owner) noteObj.owner = owner;
      existing.push(noteObj);
      this.cardNotes[key] = existing;
      this.saveState(true);
      this.updateCardBadge(cardId);
      return noteObj;
    }

    deleteCardNote(cardId, noteId, isUndoRedo = false) {
      const key = String(cardId);
      const numId = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId(cardId) : cardId;
      let existing = this.getCardNotes(cardId);
      const targetNote = existing.find(n => n && (n.id === noteId || String(n.id) === String(noteId)));
      if (!isUndoRedo && targetNote) {
        _recordActionUndo(this, {
          type: "deleteNote",
          cardId: key,
          noteObj: targetNote
        });
      }
      existing = existing.filter(n => n && n.id !== noteId && String(n.id) !== String(noteId));
      if (existing.length === 0) {
        delete this.cardNotes[key];
        if (typeof numId === "number") delete this.cardNotes[numId];
      } else {
        this.cardNotes[key] = existing;
      }
      this.saveState(true);
      this.updateCardBadge(cardId);
    }

    updateCardNote(cardId, noteId, newText, metaPatch = null) {
      const key = String(cardId);
      const existing = this.getCardNotes(cardId);
      const target = existing.find(n => n && (n.id === noteId || String(n.id) === String(noteId)));
      if (!target) return;
      if (newText !== null && newText !== undefined) {
        target.text = String(newText).trim();
      }
      window.utils?.applyNoteMetaPatch?.(target, metaPatch);
      this.cardNotes[key] = existing;
      this.saveState();
      this.updateCardBadge(cardId);
    }

    updateCardBadge(cardId) {
      const escapedId = window.utils.escapeCssAttr(cardId);
      const cardEl = document.querySelector(`.playing-card[data-card-id="${escapedId}"]`);
      if (!cardEl) return;
      const notes = this.getCardNotes(cardId);
      window.dndBoard?.syncCardNoteBadge?.(cardEl, cardId, notes);
    }

    _normId(id) {
      return window.utils.normalizeCardId(id);
    }

    ensureConsistency() {
      const allCids = this.allCards.map(c => this._normId(c.id));

      if (!this.bucketOrders.hand) {
        this.bucketOrders.hand = [];
      }
      this.buckets.forEach(b => {
        if (!this.bucketOrders[b.id]) {
          this.bucketOrders[b.id] = [];
        }
      });

      allCids.forEach(cid => {
        const bId = this.cardPlacements[cid] || this.cardPlacements[String(cid)] || "hand";
        if (!this.bucketOrders[bId]) {
          this.bucketOrders[bId] = [];
        }
        if (!this.bucketOrders[bId].some(id => this._normId(id) === cid)) {
          this.bucketOrders[bId].push(cid);
        }
      });

      Object.keys(this.bucketOrders).forEach(bId => {
        this.bucketOrders[bId] = this.bucketOrders[bId].filter(cid => {
          const norm = this._normId(cid);
          const actualBucket = this.cardPlacements[norm] || this.cardPlacements[String(norm)] || "hand";
          return actualBucket === bId;
        });
      });
    }

    isCardHandled(cardId) {
      return !!this.handledCards[String(this._normId(cardId))];
    }

    toggleHandled(cardId, isUndoRedo = false) {
      const key = String(this._normId(cardId));
      const prev = !!this.handledCards[key];
      this.handledCards[key] = !this.handledCards[key];
      if (!isUndoRedo) {
        _recordActionUndo(this, {
          type: "toggleHandled",
          cardId: key,
          prevValue: prev,
          newValue: this.handledCards[key]
        });
      }
      this.saveState(true);
      this.render();

      if (window.utils?.announceToScreenReader) {
        const handled = this.handledCards[key];
        const msg = window.i18n.t(
          handled ? "sr_card_marked_handled" : "sr_card_marked_unhandled",
          { id: cardId }
        );
        window.utils.announceToScreenReader(msg);
      }
    }

    moveCardOrder(cardId, delta, isUndoRedo = false) {
      cardId = this._normId(cardId);
      const bId = this.cardPlacements[cardId] || this.cardPlacements[String(cardId)] || "hand";
      const list = this.bucketOrders[bId] || [];
      const idx = list.findIndex(id => this._normId(id) === cardId);
      if (idx === -1) return;

      const newIdx = idx + delta;
      if (newIdx < 0 || newIdx >= list.length) return;

      if (!isUndoRedo) {
        _recordActionUndo(this, {
          type: "reorder",
          bucketId: bId,
          cardId,
          oldIndex: idx,
          newIndex: newIdx
        });
      }

      list.splice(idx, 1);
      list.splice(newIdx, 0, cardId);
      this.bucketOrders[bId] = list;

      this.saveState(true);
      this.render();

      if (window.utils?.announceToScreenReader) {
        window.utils.announceToScreenReader(
          window.i18n.t("sr_card_moved_position", { id: cardId, pos: newIdx + 1 })
        );
      }
    }

    _notifyCardMovedUndo(cardId, currentBucketId, safeTarget, isUndo) {
      const bObj = safeTarget === "hand"
        ? { name: window.i18n.t("player_hand_label") }
        : (this.buckets || []).find(b => b.id === safeTarget);
      const bName = window.utils?.getLocalizedText
        ? window.utils.getLocalizedText(bObj?.name)
        : (typeof bObj?.name === "string" ? bObj.name : safeTarget);
      const cObj = (this.allCards || []).find(c => this._normId(c.id) === cardId);
      const cTitle = window.utils?.getLocalizedText
        ? window.utils.getLocalizedText(cObj?.title)
        : (cObj?.title || cardId);

      if (window.utils?.announceToScreenReader) {
        window.utils.announceToScreenReader(
          window.i18n.t("sr_card_moved_bucket", { title: cTitle, bucket: bName })
        );
      }

      if (!isUndo && currentBucketId !== safeTarget && window.utils?.showToast) {
        const msg = window.i18n.t("toast_card_moved_bucket", { id: cardId, bucket: bName });
        window.utils.showToast(msg, "info", {
          actionLabel: window.i18n.t("player_undo_btn"),
          onAction: () => this.undo()
        });
      }
    }

    moveCard(cardId, targetBucketId, targetIndex = null, isUndo = false) {
      cardId = this._normId(cardId);
      const currentBucketId = this.cardPlacements[cardId] || this.cardPlacements[String(cardId)] || "hand";
      const safeTarget = (targetBucketId === "hand" || !targetBucketId) ? "hand" : targetBucketId;

      const currentList = this.bucketOrders[currentBucketId] || [];
      const oldIdx = currentList.findIndex(id => this._normId(id) === cardId);
      const isReorder = targetIndex !== null && oldIdx !== -1 && oldIdx !== targetIndex;
      if (!isUndo && (currentBucketId !== safeTarget || isReorder)) {
        _recordMoveUndo(this, cardId, currentBucketId, safeTarget, targetIndex);
      }

      if (currentBucketId !== safeTarget && this._normId(this.focusedCardId) === cardId) {
        _adjustFocusedCardOnMove(this, cardId, currentBucketId);
      }

      _reorderBucketsOnMove(this, cardId, currentBucketId, safeTarget, targetIndex);
      this.saveState(true);
      this.render();
      this._notifyCardMovedUndo(cardId, currentBucketId, safeTarget, isUndo);
    }

    _applyReorderAction(action, useTarget) {
      const list = this.bucketOrders[action.bucketId] || [];
      const curIdx = list.indexOf(action.cardId);
      if (curIdx < 0) return;
      list.splice(curIdx, 1);
      list.splice(useTarget ? action.newIndex : action.oldIndex, 0, action.cardId);
      this.bucketOrders[action.bucketId] = list;
      this.saveState(true);
      this.render();
    }

    undo() {
      if (!this.undoStack || this.undoStack.length === 0) {
        if (window.utils?.showToast) {
          window.utils.showToast(window.i18n.t("player_nothing_to_undo_toast"), "info");
        }
        return;
      }
      const action = this.undoStack.pop();
      if (!this.redoStack) this.redoStack = [];
      this.redoStack.push(action);

      switch (action.type) {
        case "move":
          this.moveCard(action.cardId, action.sourceBucketId, action.sourceIndex, true);
          break;
        case "toggleHandled":
          this.handledCards[action.cardId] = action.prevValue;
          this.saveState(true);
          this.render();
          break;
        case "reorder":
          this._applyReorderAction(action, false);
          break;
        case "deleteNote": {
          const existing = this.getCardNotes(action.cardId);
          existing.push(action.noteObj);
          this.cardNotes[action.cardId] = existing;
          this.saveState(true);
          this.updateCardBadge(action.cardId);
          this.render();
          break;
        }
        default:
          break;
      }

      if (window.utils?.showToast) {
        window.utils.showToast(window.i18n.t("player_action_undone_toast"), "info");
      }
      if (window.utils?.announceToScreenReader) {
        window.utils.announceToScreenReader(window.i18n.t("sr_last_action_undone"));
      }
    }

    redo() {
      if (!this.redoStack || this.redoStack.length === 0) {
        if (window.utils?.showToast) {
          window.utils.showToast(window.i18n.t("player_nothing_to_redo_toast"), "info");
        }
        return;
      }
      const action = this.redoStack.pop();
      if (!this.undoStack) this.undoStack = [];
      this.undoStack.push(action);

      switch (action.type) {
        case "move":
          this.moveCard(action.cardId, action.targetBucketId, action.targetIndex, true);
          break;
        case "toggleHandled":
          this.handledCards[action.cardId] = action.newValue;
          this.saveState(true);
          this.render();
          break;
        case "reorder":
          this._applyReorderAction(action, true);
          break;
        case "deleteNote":
          this.deleteCardNote(action.cardId, action.noteObj.id, true);
          break;
        default:
          break;
      }

      if (window.utils?.showToast) {
        window.utils.showToast(window.i18n.t("player_action_redone_toast"), "info");
      }
    }

    handleQuickMove(cardId, targetBucketId) {
      this.moveCard(cardId, targetBucketId);
    }

    setViewDensity(density, options = {}) {
      this.viewDensity = (density === "compact") ? "compact" : "cards";
      if (!options?.skipLocalWrite) {
        window.utils?.storage?.set("cutover_view_density", this.viewDensity);
      }

      const workspace = document.querySelector("#view-player .player-workspace");
      if (workspace) {
        workspace.classList.toggle("is-compact-density", this.viewDensity === "compact");
      }

      const btnCards = document.getElementById("density-btn-cards");
      const btnCompact = document.getElementById("density-btn-compact");
      if (btnCards) {
        btnCards.classList.toggle("active", this.viewDensity === "cards");
        btnCards.setAttribute("aria-pressed", this.viewDensity === "cards" ? "true" : "false");
      }
      if (btnCompact) {
        btnCompact.classList.toggle("active", this.viewDensity === "compact");
        btnCompact.setAttribute("aria-pressed", this.viewDensity === "compact" ? "true" : "false");
      }
    }

    render() {
      window.dndBoard?.renderBoard?.(this);
    }

    focusCardElement(el, shouldScroll = false) {
      window.dndBoard?.focusCardElement?.(this, el, shouldScroll);
    }

    restoreFocus() {
      window.dndBoard?.restoreFocus?.(this);
    }

    attachDragEvents() {
      window.dndBoard?.attachDragEvents?.(this);
    }

    _handleDndUndo(e) {
      if (!e.ctrlKey && !e.metaKey) return false;
      const tag = document.activeElement?.tagName || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return false;

      if ((e.key === "z" || e.key === "Z") && !e.shiftKey) {
        e.preventDefault();
        this.undo();
        return true;
      }
      if (((e.key === "z" || e.key === "Z") && e.shiftKey) || e.key === "y" || e.key === "Y") {
        e.preventDefault();
        this.redo();
        return true;
      }
      return false;
    }

    _getDndActiveCardIndex(cards, norm) {
      if (document.activeElement?.classList.contains("playing-card")) {
        return cards.indexOf(document.activeElement);
      }
      if (this.focusedCardId !== null) {
        return cards.findIndex(c => norm(c.dataset.cardId) === norm(this.focusedCardId));
      }
      return -1;
    }

    attachEventListeners() {
      if (this.keyboardListenerAttached) return;
      this.keyboardListenerAttached = true;

      window.addEventListener("languageChanged", () => this.render());

      window.addEventListener("keydown", (e) => {
        if (window.dndWheel?.shouldIgnoreDndKeydown?.(e)) return;
        if (this._handleDndUndo(e)) return;

        const cards = Array.from(document.querySelectorAll("#view-player .playing-card[data-card-id]:not(.card-filtered-out)"));
        if (cards.length === 0) return;

        const norm = window.utils?.normalizeCardId || (x => x);
        const currentIdx = this._getDndActiveCardIndex(cards, norm);

        if (window.dndWheel?.handleDndArrowNavigation?.(e, currentIdx, cards, this)) return;
        if (window.dndWheel?.handleDndCardActions?.(e, currentIdx, cards, norm, this)) return;
        window.dndWheel?.handleDndNumberQuickMove?.(e, currentIdx, cards, norm, this.buckets, this);
      });
    }

    // ---------------- Filtering & Search ----------------
    setSearchQuery(q) {
      this.searchQuery = (q || "").trim().toLowerCase();
      this.applyFilters();
    }

    setCategoryFilter(cat) {
      this.selectedCategory = cat || "ALL";
      this.applyFilters();
    }

    setStatusFilter(status) {
      this.selectedStatusFilter = status || "ALL";
      this.applyFilters();
    }

    _cardMatchesFilter(card, cid, q, cat, status, lang, isHandled) {
      const title = (window.utils?.getLocalizedText
        ? window.utils.getLocalizedText(card.title, lang, "")
        : "").toLowerCase();
      const desc = (window.utils?.getLocalizedText
        ? window.utils.getLocalizedText(card.description, lang, "")
        : "").toLowerCase();
      const cardCat = card.category || "";
      const catLocalized = (window.utils?.getLocalizedText
        ? window.utils.getLocalizedText(card.category_name || card.category, lang, cardCat)
        : cardCat).toLowerCase();

      const matchesSearch = !q || title.includes(q) || desc.includes(q) || cardCat.toLowerCase().includes(q) || catLocalized.includes(q) || String(cid).includes(q);
      const catVariants = card.category_name && typeof card.category_name === "object"
        ? Object.values(card.category_name).filter(v => typeof v === "string")
        : [];
      const matchesCat = (cat === "ALL" || cardCat === cat || catVariants.includes(cat));
      const matchesStatus = (status === "ALL" || (status === "HANDLED" && isHandled) || (status === "UNHANDLED" && !isHandled));
      return matchesSearch && matchesCat && matchesStatus;
    }

    applyFilters() {
      const q = (this.searchQuery || "").trim().toLowerCase();
      const cat = this.selectedCategory || "ALL";
      const status = this.selectedStatusFilter || "ALL";
      const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";

      document.querySelectorAll("#view-player .playing-card[data-card-id]").forEach(el => {
        const cid = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId(el.dataset.cardId) : el.dataset.cardId;
        const card = window.cardComponent?.globalCardsRegistry?.[String(cid)];
        if (!card) return;
        const matched = this._cardMatchesFilter(card, cid, q, cat, status, lang, this.isCardHandled(cid));
        el.classList.toggle("card-filtered-out", !matched);
      });
    }

    // ---------------- Custom Threats ----------------
    _getCustomCardBaseId() {
      if (typeof this.playerIndex === "number" && this.playerIndex >= 1) {
        return 500 + (this.playerIndex * 100);
      }
      return 500;
    }

    addCustomCard(cardData, targetBucketId = "hand") {
      const baseId = this._getCustomCardBaseId();
      const nextId = window.dndStorage.calculateNextCustomCardId(this.allCards, baseId);
      if (nextId === null) {
        window.utils?.showToast(window.i18n.t("card_custom_threat_limit_toast"), "warning");
        return null;
      }
      const newCard = window.dndStorage.buildCustomThreatCard(cardData, nextId, this.playerName);

      if (window.cardComponent?.registerCards) {
        window.cardComponent.registerCards([newCard]);
      }
      if (window.cardComponent?.globalCardsRegistry) {
        window.cardComponent.globalCardsRegistry[String(nextId)] = newCard;
      }
      if (!this.currentLoadedCardsMap) this.currentLoadedCardsMap = {};
      this.currentLoadedCardsMap[String(nextId)] = newCard;

      this.allCards.push(newCard);
      if (!this.customCards) this.customCards = [];
      this.customCards.push(newCard);

      const bId = (targetBucketId && targetBucketId !== "hand" && this.bucketOrders[targetBucketId]) ? targetBucketId : "hand";
      if (!this.bucketOrders[bId]) this.bucketOrders[bId] = [];
      this.bucketOrders[bId].push(nextId);
      if (bId !== "hand") {
        this.cardPlacements[nextId] = bId;
      } else {
        delete this.cardPlacements[nextId];
      }

      if (window.appPlayer?.renderCategoryFilterPills) {
        window.appPlayer.renderCategoryFilterPills(this.allCards);
      }

      this.render();
      this.saveState(true);

      if (window.utils?.showToast) {
        window.utils.showToast(window.i18n.t("card_added_custom_threat_toast", { id: nextId }), "success");
      }

      return newCard;
    }

    // ---------------- Export Suite ----------------
    exportMarkdownReport() {
      this.recordExport();
      const pkg = this.exportTriageData("raw_object");
      if (window.exporters?.exportPlayerMarkdown) {
        window.exporters.exportPlayerMarkdown(pkg);
      }
    }

    exportTriageData(format = "json") {
      return window.dndStorage?.exportTriageData?.(this, format);
    }

    isTriageWheelOpen() {
      const dragDock = document.getElementById("triage-drag-dock");
      return !!dragDock?.classList.contains("active");
    }

    openTriageWheel(cardId = null) {
      if (cardId) {
        this.focusedCardId = cardId;
      } else if (!this.focusedCardId) {
        const firstCard = document.querySelector("#view-player .playing-card[data-card-id]");
        if (firstCard) {
          const norm = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId : (x => x);
          this.focusedCardId = norm(firstCard.dataset.cardId);
        }
      }
      const dragDock = document.getElementById("triage-drag-dock");
      if (dragDock) {
        dragDock.classList.add("active");
        dragDock.setAttribute("open", "");
        dragDock.setAttribute("aria-hidden", "false");
        const cid = cardId || this.focusedCardId;
        window.dndWheel?.updateTriageWheelHeader?.(this.allCards, cid);
        if (this.draggedCardId) {
          dragDock.removeAttribute("aria-modal");
        } else {
          dragDock.setAttribute("aria-modal", "true");
          window.utils?.ModalFocusTrap?.activate?.(dragDock);
          window.utils?.announceToScreenReader?.(window.i18n.t("sr_triage_wheel_opened"));
        }
      }
    }

    closeTriageWheel(options = {}) {
      const dragDock = document.getElementById("triage-drag-dock");
      if (dragDock) {
        window.utils?.ModalFocusTrap?.deactivate?.(dragDock, options);
        dragDock.classList.remove("active");
        dragDock.removeAttribute("open");
        dragDock.removeAttribute("aria-modal");
        dragDock.setAttribute("aria-hidden", "true");
        dragDock.querySelectorAll(".drag-dock-item").forEach(item => item.classList.remove("drag-over"));
      }
    }

    toggleTriageWheel(cardId = null) {
      if (this.isTriageWheelOpen()) {
        this.closeTriageWheel();
      } else {
        this.openTriageWheel(cardId);
      }
    }

    handleWheelNodeClick(targetBucket) {
      const cardId = this.draggedCardId || this.focusedCardId;
      if (cardId && targetBucket) {
        this.closeTriageWheel({ restoreFocus: false });
        this.moveCard(cardId, targetBucket, null);
      }
    }
  }

  window.dnd = window.dnd || new TriageManager();
})(window);
