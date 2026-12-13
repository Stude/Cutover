/**
 * Facilitator Notes Aggregation, Unified NoteStore Adapter & Name Management for Cutover.
 * Part of Cutover Facilitator Suite.
 */

(function (window) {
  "use strict";

  window.facilitator = window.facilitator || {};

  const MERGE_NOTES_STORAGE_KEY = "cutover_offline_fac_notes_merge";
  let _facNameSavedTimeout = null;
  let _masterNoteSaveTimer = null;

  function _detectActiveView() {
    return window.utils?.detectActiveView ? window.utils.detectActiveView() : "";
  }

  function _readStorageMap(storageKey) {
    const parsed = window.utils?.storage?.getJson?.(storageKey, {});
    return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
  }

  function _writeStorageMap(storageKey, map) {
    const ttlMs = window.utils?.RETENTION_MS;
    window.utils?.storage?.set?.(storageKey, map, ttlMs);
  }

  function _touchMergeModified() {
    const ttlMs = window.utils?.RETENTION_MS;
    window.utils?.storage?.set?.("cutover_merge_modified", String(Date.now()), ttlMs);
  }

  function _getLiveMasterNotesList(curData, cardId) {
    const notesMap = curData?.master_state?.notes;
    if (!notesMap) return null;
    const cid = String(cardId);
    const numId = window.utils?.normalizeCardId ? window.utils.normalizeCardId(cardId) : cardId;
    return notesMap[cid] || (typeof numId === "number" ? notesMap[numId] : null);
  }

  function _scheduleLiveMasterSync(curData) {
    window.facilitator.recordFacilitatorModified?.();
    if (_masterNoteSaveTimer) clearTimeout(_masterNoteSaveTimer);
    _masterNoteSaveTimer = setTimeout(() => {
      _masterNoteSaveTimer = null;
      window.facilitator.renderMasterThreatRegister?.(curData);
      window.facilitator.saveFacilitatorMasterState?.();
    }, 350);
  }

  function _ensureLiveNotesBucket(curData, cid) {
    if (!curData.master_state) {
      curData.master_state = { handled: {}, notes: {} };
    }
    if (!curData.master_state.notes) {
      curData.master_state.notes = {};
    }
    if (!Array.isArray(curData.master_state.notes[cid])) {
      curData.master_state.notes[cid] = [];
    }
    return curData.master_state.notes[cid];
  }

  function _findMergeThreat(cid) {
    const mData = window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData;
    if (!mData || !Array.isArray(mData.threats)) return { mData: null, threat: null };
    const threat = mData.threats.find(t => String(t.id) === cid) || null;
    return { mData, threat };
  }

  function _matchesNoteId(n, noteId) {
    return Boolean(n && (n.id === noteId || String(n.id) === String(noteId)));
  }

  function _updateNoteListEntry(list, noteId, cleanText, metaPatch = null) {
    if (!Array.isArray(list)) return false;
    let updated = false;
    list.forEach(n => {
      if (_matchesNoteId(n, noteId)) {
        if (cleanText !== null && cleanText !== undefined) {
          n.text = cleanText;
        }
        window.utils?.applyNoteMetaPatch?.(n, metaPatch);
        updated = true;
      }
    });
    return updated;
  }

  function _mutateMergeStorageNotes(cid, mutator) {
    const map = _readStorageMap(MERGE_NOTES_STORAGE_KEY);
    const k = String(cid);
    const changed = Array.isArray(map[k]) && Boolean(mutator(map, k));
    if (changed) {
      _writeStorageMap(MERGE_NOTES_STORAGE_KEY, map);
      window.facilitator.recordFacilitatorModified?.();
    }
    return changed;
  }

  /**
   * Unified NoteStore adapter cleanly separating `live`, `merge`, and `player` contexts
   * so facilitator notes have a single canonical backing store per mode.
   */
  function _removeMergeNote(cid, noteId) {
    const changed = _mutateMergeStorageNotes(cid, (map, k) => {
      const origLen = map[k].length;
      map[k] = map[k].filter(n => n && !_matchesNoteId(n, noteId));
      const didChange = map[k].length !== origLen;
      if (map[k].length === 0) delete map[k];
      return didChange;
    });

    const { mData, threat } = _findMergeThreat(cid);
    let memRemoved = false;
    if (threat && Array.isArray(threat.notes)) {
      const origLen = threat.notes.length;
      threat.notes = threat.notes.filter(n => n && !_matchesNoteId(n, noteId));
      if (threat.notes.length !== origLen) {
        memRemoved = true;
        mData.totalNotes = Math.max(0, (mData.totalNotes || 1) - (origLen - threat.notes.length));
        _touchMergeModified();
        window.merge?.renderMergedDashboard?.();
      }
    }
    return changed || memRemoved;
  }

  async function _removeLiveMasterNote(cid, cardId, noteId) {
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    const masterNotes = curData?.master_state?.notes;
    const list = _getLiveMasterNotesList(curData, cardId);
    if (!Array.isArray(list)) return false;

    const numId = window.utils?.normalizeCardId ? window.utils.normalizeCardId(cardId) : cardId;
    const filtered = list.filter(n => n && n.id !== noteId && String(n.id) !== String(noteId));
    if (filtered.length === 0) {
      delete masterNotes[cid];
      if (typeof numId === "number") delete masterNotes[numId];
    } else {
      masterNotes[cid] = filtered;
    }
    window.facilitator.renderMasterThreatRegister?.(curData);
    window.facilitator.renderFacilitatorSummaryKPIs?.(curData);
    window.facilitator.recordFacilitatorModified?.();
    if (window.facilitator.saveFacilitatorMasterState) {
      await window.facilitator.saveFacilitatorMasterState();
    }
    return true;
  }

  const NoteStore = {
    getContext() {
      const activeView = _detectActiveView();
      const curData = window.facilitator.getData ? window.facilitator.getData() : null;
      const isFacilitator = !!(
        curData ||
        activeView === "facilitator" ||
        activeView === "merge"
      );
      if (activeView === "player" || (!isFacilitator && window.dnd && (window.dnd.gameId || window.dnd.playerName))) {
        return "player";
      }
      if (activeView === "merge" || (!curData && (window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData))) {
        return "merge";
      }
      return "live";
    },

    getStorageKey(ctx = null) {
      const mode = ctx || this.getContext();
      if (mode === "merge") return MERGE_NOTES_STORAGE_KEY;
      const curGameId = window.facilitator.getGameId ? window.facilitator.getGameId() : null;
      return curGameId ? `cutover_offline_fac_notes_${curGameId}` : MERGE_NOTES_STORAGE_KEY;
    },

    readMergeOfflineMap() {
      return _readStorageMap(MERGE_NOTES_STORAGE_KEY);
    },

    readMergeOfflineNotes(cardId) {
      const map = _readStorageMap(MERGE_NOTES_STORAGE_KEY);
      const list = map[String(cardId)] || [];
      return Array.isArray(list) ? list : [];
    },

    saveMergeOfflineNote(cardId, noteObj) {
      window.facilitator.recordFacilitatorModified?.();
      const map = _readStorageMap(MERGE_NOTES_STORAGE_KEY);
      const cid = String(cardId);
      if (!Array.isArray(map[cid])) map[cid] = [];
      const exists = map[cid].some(n => (noteObj.id && n.id === noteObj.id) || (n.text === noteObj.text && n.author === noteObj.author));
      if (!exists) {
        map[cid].push(noteObj);
        _writeStorageMap(MERGE_NOTES_STORAGE_KEY, map);
      }
    },

    clearMergeOfflineNotes() {
      window.utils?.storage?.remove?.(MERGE_NOTES_STORAGE_KEY);
    },

    async add(cardId, text, priority = null, owner = null) {
      if (!text?.trim()) return null;
      const cid = String(cardId);
      const now = new Date();
      const timeMs = Date.now();
      const facAuthor = getFacilitatorName();
      const noteId = window.utils?.generateSecureId ? window.utils.generateSecureId("fac_note") : `fac_note_${timeMs}`;

      const noteItem = {
        id: noteId,
        author: facAuthor,
        player: facAuthor,
        group: window.i18n.t("common_facilitator_label"),
        isFacilitator: true,
        text: text.trim(),
        timestamp: now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        created_at: timeMs
      };
      if (priority) noteItem.priority = priority;
      if (owner) noteItem.owner = owner;

      const ctx = this.getContext();
      const curData = window.facilitator.getData ? window.facilitator.getData() : null;

      if (ctx === "live" && curData) {
        _ensureLiveNotesBucket(curData, cid).push(noteItem);
        window.facilitator.renderFacilitatorSummaryKPIs?.(curData);
        window.facilitator.renderMasterThreatRegister?.(curData);
        window.facilitator.renderShowcaseCard?.();
        if (window.facilitator.saveFacilitatorMasterState) {
          await window.facilitator.saveFacilitatorMasterState();
        }
        return noteItem;
      }

      if (ctx === "merge") {
        const { mData, threat } = _findMergeThreat(cid);
        if (threat) {
          if (!Array.isArray(threat.notes)) threat.notes = [];
          if (!threat.notes.some(n => n.id === noteItem.id)) {
            threat.notes.push({ ...noteItem });
            mData.totalNotes = (mData.totalNotes || 0) + 1;
            _touchMergeModified();
            window.merge?.renderMergedDashboard?.();
          }
        }
        this.saveMergeOfflineNote(cardId, noteItem);
        window.facilitator.renderShowcaseCard?.();
        return noteItem;
      }

      return null;
    },

    update(cardId, noteId, newText, metaPatch = null) {
      const ctx = this.getContext();
      const cid = String(cardId);
      const cleanText = (newText !== null && newText !== undefined) ? String(newText) : null;

      if (ctx === "live") {
        const curData = window.facilitator.getData ? window.facilitator.getData() : null;
        const list = _getLiveMasterNotesList(curData, cardId);
        const updated = _updateNoteListEntry(list, noteId, cleanText, metaPatch);
        if (updated) _scheduleLiveMasterSync(curData);
        return updated;
      }

      if (ctx === "merge") {
        const storageUpdated = _mutateMergeStorageNotes(cid, (map, k) => _updateNoteListEntry(map[k], noteId, cleanText, metaPatch));
        const { threat } = _findMergeThreat(cid);
        const trimmedText = cleanText !== null ? cleanText.trim() : null;
        const memUpdated = _updateNoteListEntry(threat?.notes, noteId, trimmedText, metaPatch);
        if (memUpdated) {
          _touchMergeModified();
          window.merge?.renderMergedDashboard?.();
        }
        return storageUpdated || memUpdated;
      }

      return false;
    },

    async remove(cardId, noteId) {
      if (!cardId || !noteId) return false;
      const ctx = this.getContext();
      const cid = String(cardId);
      if (ctx === "player") {
        if (!window.dnd?.deleteCardNote) return false;
        window.dnd.deleteCardNote(cardId, noteId);
        return true;
      }
      if (ctx === "merge") {
        return _removeMergeNote(cid, noteId);
      }
      return _removeLiveMasterNote(cid, cardId, noteId);
    }
  };

  function getOfflineFacilitatorNotes(cardId) {
    if (NoteStore.getContext() === "merge") {
      return NoteStore.readMergeOfflineNotes(cardId);
    }
    const map = _readStorageMap(NoteStore.getStorageKey("live"));
    const list = map[String(cardId)] || [];
    return Array.isArray(list) ? list : [];
  }

  function clearOfflineFacilitatorNotes() {
    NoteStore.clearMergeOfflineNotes();
    const liveKey = NoteStore.getStorageKey("live");
    if (liveKey) window.utils?.storage?.remove?.(liveKey);
  }

  function updateOfflineFacilitatorNote(cardId, noteId, newText, metaPatch = null) {
    return NoteStore.update(cardId, noteId, newText, metaPatch);
  }

  function updateMasterNote(cardId, noteId, newText, metaPatch = null) {
    if (NoteStore.getContext() !== "live") return false;
    return NoteStore.update(cardId, noteId, newText, metaPatch);
  }

  function deleteOfflineFacilitatorNote(cardId, noteId) {
    if (NoteStore.getContext() === "merge") {
      NoteStore.remove(cardId, noteId);
    }
  }

  async function deleteMasterNote(cardId, noteId) {
    if (NoteStore.getContext() !== "live") return;
    await NoteStore.remove(cardId, noteId);
  }

  function deleteShowcaseNote(cardId, noteId) {
    if (!cardId || !noteId) return;
    NoteStore.remove(cardId, noteId);
    window.cardComponent?.cardModal?.updateNotesSidebar?.();
    window.facilitator.renderShowcaseCard?.();
  }

  function getFacilitatorName() {
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    const curGameId = window.facilitator.getGameId ? window.facilitator.getGameId() : null;
    const payload = curData
      ? { ...curData, game_id: curData.game_id || curGameId || "" }
      : {};
    if (window.workshopSummary?.resolveFacilitatorDisplayName) {
      return window.workshopSummary.resolveFacilitatorDisplayName(payload);
    }
    return window.i18n.t("common_facilitator_label");
  }

  function _persistLocalFacName(trimmed) {
    if (!trimmed) return;
    const ttlMs = window.utils?.RETENTION_MS;
    window.utils?.storage?.set?.("cutover_facilitator_name", trimmed, ttlMs);
  }

  function _flashFacNameSavedIndicator() {
    const indicator = document.getElementById("fac-name-saved-indicator");
    if (!indicator) return;
    if (_facNameSavedTimeout) clearTimeout(_facNameSavedTimeout);
    indicator.style.display = "inline";
    _facNameSavedTimeout = setTimeout(() => { indicator.style.display = "none"; }, 2500);
  }

  function _syncLiveFacName(trimmed, curData, curGameId) {
    if (!curData) return;
    const prevName = (curData.master_state?.facilitator_name || curData.facilitator_name || "").trim();
    if (trimmed === prevName) return;
    curData.facilitator_name = trimmed;
    curData.master_state = curData.master_state || { handled: {}, notes: {} };
    curData.master_state.facilitator_name = trimmed;
    if (curGameId) {
      window.utils?.storage?.setSession?.("cutover_fac_name_" + curGameId, trimmed);
      window.facilitator.saveFacilitatorMasterState?.();
    }
  }

  function updateFacilitatorName(name) {
    const trimmed = (name || "").trim();
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    const curGameId = window.facilitator.getGameId ? window.facilitator.getGameId() : null;
    if (curData) {
      const prevName = (curData.master_state?.facilitator_name || curData.facilitator_name || "").trim();
      if (trimmed === prevName) return;
      _syncLiveFacName(trimmed, curData, curGameId);
    }
    _persistLocalFacName(trimmed);
    _flashFacNameSavedIndicator();
  }

  function _parseNoteCreatedField(val) {
    if (typeof val === "number" && !Number.isNaN(val) && val > 0) return val;
    if (typeof val === "string") {
      const parsed = Date.parse(val);
      if (!Number.isNaN(parsed)) return parsed;
    }
    return null;
  }

  function _parseNoteIdTimestamp(id) {
    if (typeof id !== "string") return null;
    const match = /\b(?:\w+_)?(\d{10,13})\b/.exec(id);
    if (match) {
      const num = Number.parseInt(match[1], 10);
      if (num > 1000000000) return num;
    }
    return null;
  }

  function _parseNoteTimestampString(ts) {
    if (typeof ts !== "string") return null;
    const parsed = Date.parse(ts);
    if (!Number.isNaN(parsed)) return parsed;
    const hm = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(ts);
    if (hm) {
      const h = Number.parseInt(hm[1], 10);
      const m = Number.parseInt(hm[2], 10);
      const s = hm[3] ? Number.parseInt(hm[3], 10) : 0;
      return (h * 3600 + m * 60 + s) * 1000;
    }
    return null;
  }

  function _extractNoteCreatedAt(note) {
    return _parseNoteCreatedField(note.created_at) ||
           _parseNoteIdTimestamp(note.id) ||
           _parseNoteTimestampString(note.timestamp);
  }

  function _collectPlayerNotes(cardId, addNoteIfNew) {
    if (!window.dnd?.getCardNotes) return;
    const localNotes = window.dnd.getCardNotes(cardId) || [];
    localNotes.forEach(item => {
      if (item?.text) {
        addNoteIfNew({
          id: item.id,
          author: item.author || window.dnd.playerName || window.i18n.t("common_player_label"),
          group: item.group || window.dnd.groupName || "",
          text: item.text,
          priority: item.priority || "",
          owner: item.owner || "",
          timestamp: item.timestamp || "",
          created_at: item.created_at
        }, true);
      }
    });
  }

  function _collectMergeNotes(cid, addNoteIfNew, isFacilitatorAuthor) {
    const { threat } = _findMergeThreat(cid);
    if (threat && Array.isArray(threat.notes)) {
      threat.notes.forEach(item => {
        if (!item) return;
        const auth = item.player || item.author || "";
        addNoteIfNew({
          id: item.id,
          author: auth || window.i18n.t("common_player_label"),
          group: item.group || "",
          text: typeof item === "string" ? item : item.text,
          priority: item.priority || "",
          owner: item.owner || "",
          timestamp: item.timestamp || "",
          created_at: item.created_at
        }, isFacilitatorAuthor(auth));
      });
    }
    NoteStore.readMergeOfflineNotes(cid).forEach(item => {
      addNoteIfNew(item, true);
    });
  }

  function _collectLivePlayerNotesForPlayer(p, cid, addNoteIfNew) {
    const tstate = p.triage_state || {};
    const notes = tstate.notes || {};
    const pNotes = notes[String(cid)];
    if (Array.isArray(pNotes)) {
      pNotes.forEach(item => {
        if (!item) return;
        addNoteIfNew({
          id: item.id,
          author: item.author || p.player_name,
          group: p.group_name || "",
          text: typeof item === "string" ? item : item.text,
          priority: item.priority || "",
          owner: item.owner || "",
          timestamp: item.timestamp || "",
          created_at: item.created_at
        }, false);
      });
      return;
    }
    if (typeof pNotes === "string" && pNotes.trim()) {
      addNoteIfNew({
        author: p.player_name,
        group: p.group_name || "",
        text: pNotes.trim(),
        timestamp: ""
      }, false);
    }
  }

  function _collectLiveFacilitatorNotes(cid, addNoteIfNew) {
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    if (!curData) return;

    (curData.player_progress || []).forEach(p => {
      _collectLivePlayerNotesForPlayer(p, cid, addNoteIfNew);
    });

    const mNotes = _getLiveMasterNotesList(curData, cid);
    if (!Array.isArray(mNotes)) return;
    const facLabel = window.i18n.t("common_facilitator_label");
    mNotes.forEach(item => {
      if (!item) return;
      addNoteIfNew({
        id: item.id,
        author: item.author || facLabel,
        group: facLabel,
        isFacilitator: true,
        text: typeof item === "string" ? item : item.text,
        priority: item.priority || "",
        owner: item.owner || "",
        timestamp: item.timestamp || "",
        created_at: item.created_at
      }, true);
    });
  }

  function _isFacilitatorAuthorName(name, currentFacName) {
    if (!name) return false;
    const cur = currentFacName.toLowerCase();
    const n = String(name).trim().toLowerCase();
    if (cur && n === cur) return true;
    return Boolean(window.i18n?.matchesAnyTranslation?.("common_facilitator_label", name));
  }

  function _hasDuplicateUnsignedNote(allNotes, text, author) {
    const cleanText = text.toLowerCase();
    const cleanAuthor = author.toLowerCase();
    return allNotes.some(e => e.text.toLowerCase() === cleanText && e.author.toLowerCase() === cleanAuthor);
  }

  function _normalizeShowcaseNote(note, currentFacName, forceEditable, noteSeq) {
    const rawText = typeof note === "string" ? note : (note.text || "");
    const text = String(rawText).trim();
    if (!text) return null;

    const rawAuthor = (typeof note === "object" && (note.author || note.player)) || window.i18n.t("common_player_label");
    const author = String(rawAuthor).trim();
    const isFac = Boolean((typeof note === "object" && note.isFacilitator) || _isFacilitatorAuthorName(author, currentFacName));
    const createdAt = _extractNoteCreatedAt(note);
    const noteId = note.id || (window.utils?.generateSecureId ? window.utils.generateSecureId("n") : `n_${createdAt || Date.now()}_${noteSeq}`);
    const displayAuthor = isFac ? currentFacName : author;
    const isEditable = forceEditable !== null ? Boolean(forceEditable) : isFac;
    return {
      id: noteId,
      author: displayAuthor,
      player: displayAuthor,
      rawAuthor: author,
      group: note.group || (isFac ? window.i18n.t("common_facilitator_label") : ""),
      isFacilitator: isFac,
      text,
      priority: (typeof note === "object" && note.priority) || "",
      owner: (typeof note === "object" && note.owner) || "",
      timestamp: note.timestamp || "",
      created_at: createdAt,
      readonly: !isEditable,
      editable: isEditable,
      _seq: noteSeq
    };
  }

  function _createShowcaseNoteAdder(allNotes, seenIds, currentFacName) {
    let noteSeq = 0;
    return (note, forceEditable = null) => {
      if (!note) return;
      if (note.id && seenIds.has(String(note.id))) return;
      const entry = _normalizeShowcaseNote(note, currentFacName, forceEditable, noteSeq);
      if (!entry) return;
      if (!note.id && _hasDuplicateUnsignedNote(allNotes, entry.text, entry.rawAuthor)) return;

      delete entry.rawAuthor;
      seenIds.add(String(entry.id));
      noteSeq++;
      allNotes.push(entry);
    };
  }

  function getShowcaseNotes(cardId) {
    const cid = String(cardId);
    const allNotes = [];
    const seenIds = new Set();
    const currentFacName = getFacilitatorName();
    const isFacilitatorAuthor = (name) => _isFacilitatorAuthorName(name, currentFacName);
    const addNoteIfNew = _createShowcaseNoteAdder(allNotes, seenIds, currentFacName);

    const ctx = NoteStore.getContext();
    if (ctx === "player") {
      _collectPlayerNotes(cardId, addNoteIfNew);
    } else if (ctx === "merge") {
      _collectMergeNotes(cid, addNoteIfNew, isFacilitatorAuthor);
    } else {
      _collectLiveFacilitatorNotes(cid, addNoteIfNew);
    }

    allNotes.sort((a, b) => {
      const timeA = typeof a.created_at === "number" && a.created_at > 0 ? a.created_at : a._seq;
      const timeB = typeof b.created_at === "number" && b.created_at > 0 ? b.created_at : b._seq;
      return timeA - timeB;
    });

    return allNotes;
  }

  async function addMasterNote(cardId, text, priority = null, owner = null) {
    return NoteStore.add(cardId, text, priority, owner);
  }

  const notesExports = {
    NoteStore,
    getOfflineFacilitatorNotes,
    clearOfflineFacilitatorNotes,
    updateOfflineFacilitatorNote,
    updateMasterNote,
    deleteOfflineFacilitatorNote,
    deleteMasterNote,
    deleteShowcaseNote,
    getFacilitatorName,
    updateFacilitatorName,
    getShowcaseNotes,
    addMasterNote
  };

  window.facilitatorNotes = notesExports;
  Object.assign(window.facilitator, notesExports);
})(window);
