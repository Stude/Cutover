/**
 * Offline JSON Merge Import, Collision Resolution & Aggregation Engine for Cutover.
 * Part of Cutover Offline Merge Suite.
 */

(function (window) {
  "use strict";

  const state = {
    importedFiles: [],
    mergedResultData: null,
    searchQuery: "",
    statusFilter: "ALL"
  };

  function resolveRemappedCid(cid, cidRemap) {
    if (cidRemap[cid] !== undefined) return cidRemap[cid];
    if (cidRemap[String(cid)] !== undefined) return cidRemap[String(cid)];
    return cid;
  }

  function getCardPropertyText(obj, lang, fallback = null) {
    return window.utils.getLocalizedText(obj, lang, fallback);
  }

  const VALID_PRIORITIES = new Set(["P1", "P2", "P3"]);

  function _normalizePriority(val) {
    return VALID_PRIORITIES.has(val) ? val : "";
  }

  function _isSafeKey(k) {
    if (typeof k !== "string" && typeof k !== "number") return false;
    const s = String(k).trim();
    return s.length > 0 && s !== "__proto__" && s !== "constructor" && s !== "prototype";
  }

  function _bindMergeDropZoneEvents(dropZone, fileInput) {
    if (!dropZone || !fileInput) return;
    dropZone.onclick = () => fileInput.click();
    dropZone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
      }
    });
    dropZone.ondragover = (e) => {
      e.preventDefault();
      dropZone.style.borderColor = "var(--accent-blue)";
      dropZone.style.background = "var(--status-info-bg)";
    };
    dropZone.ondragleave = (e) => {
      if (dropZone.contains(e.relatedTarget)) return;
      dropZone.style.borderColor = "var(--border-color)";
      dropZone.style.background = "var(--bg-tertiary)";
    };
    dropZone.ondrop = (e) => {
      e.preventDefault();
      dropZone.style.borderColor = "var(--border-color)";
      dropZone.style.background = "var(--bg-tertiary)";
      if (e.dataTransfer?.files) handleImportedFiles(e.dataTransfer.files);
    };
    fileInput.onchange = (e) => {
      if (!e.target.files) return;
      handleImportedFiles(e.target.files);
      e.target.value = "";
    };
  }

  function initMergeView() {
    const container = document.getElementById("standalone-merge-dropzone-container");
    if (!container) return;

    const titleText = window.i18n.t("merge_dropzone_title");
    const subtitleText = window.i18n.t("merge_dropzone_subtitle");

    container.innerHTML = `
      <input type="file" id="merge-file-input" multiple accept=".json" class="is-hidden">
      <button type="button" id="merge-file-dropzone" class="merge-dropzone" aria-label="${window.utils.escapeHtml(titleText)}">
        <span class="merge-dropzone-icon">${window.icons?.svg ? window.icons.svg("upload", 36) : ""}</span>
        <span class="merge-dropzone-title">${titleText}</span>
        <span class="merge-dropzone-subtitle">${subtitleText}</span>
      </button>
    `;

    _bindMergeDropZoneEvents(
      document.getElementById("merge-file-dropzone"),
      document.getElementById("merge-file-input")
    );
  }

  function _validateImportedFileList(fileList) {
    const files = Array.from(fileList).filter(f => f.name.toLowerCase().endsWith(".json"));
    if (files.length === 0) {
      window.utils?.showToast?.(window.i18n.t("merge_err_only_json_toast"), "warning");
      return null;
    }
    if (state.importedFiles.length + files.length > 50) {
      window.utils?.showToast?.(window.i18n.t("merge_err_max_files_toast"), "warning");
      return null;
    }
    return files;
  }

  function _registerImportedCards(cards) {
    const reg = window.cardComponent?.globalCardsRegistry;
    if (!reg || !Array.isArray(cards)) return;
    cards.forEach(c => {
      const parsedId = Number.parseInt(c?.id, 10);
      const isCust = Boolean(c && (c.is_custom || c.custom || (!Number.isNaN(parsedId) && parsedId >= 500)));
      if (_isSafeKey(c?.id) && !isCust) {
        reg[String(c.id)] = c;
      }
    });
  }

  function _upsertImportedFileEntry(filename, parsed) {
    const playerName = parsed.player_name || "";
    const gameId = parsed.game_id || "";
    const existingIdx = state.importedFiles.findIndex(f => {
      const fPlayer = f.data?.player_name || "";
      const fGame = f.data?.game_id || "";
      if (playerName && fPlayer && playerName === fPlayer && gameId === fGame) {
        return true;
      }
      return f.filename === filename && (!playerName || playerName === fPlayer);
    });

    const entryFilename = (existingIdx !== -1 && state.importedFiles[existingIdx].data?.player_name !== playerName)
      ? `${playerName || "player"}_${filename}`
      : filename;

    if (existingIdx !== -1 && state.importedFiles[existingIdx].filename === entryFilename) {
      state.importedFiles[existingIdx] = { filename: entryFilename, data: parsed };
    } else {
      state.importedFiles.push({ filename: entryFilename, data: parsed });
    }
  }

  function _processImportedFileText(file, rawText) {
    let text = rawText;
    if (typeof text === "string" && text.codePointAt(0) === 0xFEFF) {
      text = text.slice(1);
    }
    const parsed = window.utils?.safeJsonParse ? window.utils.safeJsonParse(text) : JSON.parse(text);
    const hasTriage = Boolean(
      parsed && typeof parsed === "object" && parsed.triage && typeof parsed.triage === "object" && !Array.isArray(parsed.triage)
    );
    if (!hasTriage) {
      window.utils?.showToast?.(
        window.i18n.t("merge_err_invalid_file_toast", { filename: file.name }),
        "error"
      );
      return;
    }
    _upsertImportedFileEntry(file.name, parsed);
    _registerImportedCards(parsed.cards);
  }

  function _readSingleImportedFile(file, onFinish) {
    if (file.size > 2 * 1024 * 1024) {
      window.utils?.showToast?.(
        window.i18n.t("merge_err_file_size_toast", { filename: file.name }),
        "error"
      );
      onFinish();
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => {
      console.warn("Failed to read file:", file.name);
      window.utils?.showToast?.(
        window.i18n.t("merge_err_read_file_toast", { filename: file.name }),
        "error"
      );
      onFinish();
    };
    reader.onabort = () => {
      console.warn("File reading aborted:", file.name);
      onFinish();
    };
    reader.onload = (e) => {
      try {
        _processImportedFileText(file, e.target.result);
      } catch (err) {
        console.warn("Failed to parse file:", file.name, err);
      }
      onFinish();
    };
    reader.readAsText(file, "UTF-8");
  }

  function handleImportedFiles(fileList) {
    const files = _validateImportedFileList(fileList);
    if (!files) return;

    let readCount = 0;
    const finishOne = () => {
      readCount++;
      if (readCount === files.length) {
        recomputeMergedResults();
      }
    };

    files.forEach(file => _readSingleImportedFile(file, finishOne));
  }

  function clearMergedData(silent = false) {
    state.importedFiles = [];
    state.mergedResultData = null;
    if (window.facilitator?.invalidateShowcaseCache) {
      window.facilitator.invalidateShowcaseCache();
    }
    window.utils?.storage?.remove?.("cutover_merge_exported");
    window.utils?.storage?.remove?.("cutover_merge_modified");
    window.utils?.storage?.remove?.("cutover_offline_fac_notes_merge");
    window.utils?.storage?.remove?.("cutover_offline_fac_handled_merge");
    window.utils?.storage?.remove?.("cutover_offline_fac_custom_cards_merge");
    const resultsEl = document.getElementById("standalone-merged-results");
    if (resultsEl) resultsEl.style.display = "none";
    const summaryEl = document.getElementById("standalone-merge-summary");
    if (summaryEl) summaryEl.innerHTML = "";
    const riskSummaryEl = document.getElementById("merge-risk-summary-container");
    if (riskSummaryEl) riskSummaryEl.innerHTML = "";
    const matrixEl = document.getElementById("standalone-merge-matrix");
    if (matrixEl) matrixEl.innerHTML = "";
    if (!silent && window.utils?.showToast) {
      window.utils.showToast(window.i18n.t("merge_data_cleared_toast"), "info");
    }
  }

  function removeImportedFile(index) {
    if (index >= 0 && index < state.importedFiles.length) {
      state.importedFiles.splice(index, 1);
      if (state.importedFiles.length === 0) {
        clearMergedData();
      } else {
        recomputeMergedResults();
      }
    }
  }

  function _resolveCustomCidCollision(effectiveCid, fileOwnerKey, threatsMap, reservedFacIds, cidRemap, cid) {
    if (cidRemap[cid] !== undefined) {
      return cidRemap[cid];
    }
    const isColliding = (threatsMap[effectiveCid] && threatsMap[effectiveCid]._ownerKey !== fileOwnerKey) ||
                        reservedFacIds.has(String(effectiveCid));
    if (isColliding) {
      const usedNumericIds = new Set();
      Object.keys(threatsMap).forEach(k => {
        const n = Number.parseInt(k, 10);
        if (!Number.isNaN(n) && n >= 500) usedNumericIds.add(n);
      });
      reservedFacIds.forEach(idStr => {
        const n = Number.parseInt(idStr, 10);
        if (!Number.isNaN(n) && n >= 500) usedNumericIds.add(n);
      });
      Object.values(cidRemap).forEach(idVal => {
        const n = Number.parseInt(idVal, 10);
        if (!Number.isNaN(n) && n >= 500) usedNumericIds.add(n);
      });
      const nextFreeId = (usedNumericIds.size > 0 ? Math.max(...usedNumericIds) : 500) + 1;
      cidRemap[cid] = nextFreeId;
      cidRemap[String(cid)] = nextFreeId;
      return nextFreeId;
    }
    cidRemap[cid] = effectiveCid;
    cidRemap[String(cid)] = effectiveCid;
    return effectiveCid;
  }

  function _asTrimmedString(val) {
    return typeof val === "string" ? val.trim() : "";
  }

  function _appendUniqueMergedNote(threatsMap, cid, noteObj) {
    if (!noteObj || typeof noteObj !== "object") return 0;
    const author = _asTrimmedString(noteObj.author) || _asTrimmedString(noteObj.player);
    const text = _asTrimmedString(noteObj.text);
    if (!text) return 0;
    const exists = threatsMap[cid].notes.some(
      x => (x.player === author || x.author === author) && _asTrimmedString(x.text) === text
    );
    if (exists) return 0;
    const idDigits = String(noteObj.id || "").match(/\d{10,13}/);
    const createdAt = noteObj.created_at || (idDigits ? Number.parseInt(idDigits[0], 10) : null);
    threatsMap[cid].notes.push({
      id: noteObj.id || (window.utils?.generateSecureId ? window.utils.generateSecureId("note") : ("note_" + Date.now())),
      player: author,
      author,
      text,
      priority: _normalizePriority(noteObj.priority),
      owner: noteObj.owner || "",
      timestamp: noteObj.timestamp || "",
      ...(createdAt !== null ? { created_at: createdAt } : {})
    });
    return 1;
  }

  function _processBucketItemNotes(cItem, threatsMap, effectiveCid, playerName) {
    if (!cItem.notes) return 0;
    let added = 0;
    if (Array.isArray(cItem.notes)) {
      cItem.notes.forEach(n => {
        if (!n) return;
        const noteText = typeof n === "string" ? n : n.text;
        added += _appendUniqueMergedNote(threatsMap, effectiveCid, {
          id: n.id,
          author: playerName,
          text: noteText,
          priority: _normalizePriority(n.priority),
          owner: n.owner,
          timestamp: n.timestamp,
          created_at: n.created_at
        });
      });
    } else if (typeof cItem.notes === "string" && cItem.notes.trim()) {
      added += _appendUniqueMergedNote(threatsMap, effectiveCid, {
        author: playerName,
        text: cItem.notes
      });
    }
    return added;
  }

  function _getDefaultCategoryLabel() {
    return window.i18n.t("common_general_category");
  }

  function _getMergeCardMeta(cardRef, cid, lang) {
    let title = window.i18n.t("card_number_label", { id: cid });
    if (cardRef.title) {
      title = getCardPropertyText(cardRef.title, lang, title);
    }
    const category = cardRef.category || _getDefaultCategoryLabel();
    const catName = cardRef.category_name || getCardPropertyText(cardRef.category, lang, category);
    return { title, category, catName };
  }

  function _isCustomMergeCard(cardRef, cItem, cid) {
    return Boolean(
      cardRef.is_custom || cardRef.custom || cItem.is_custom ||
      (typeof cid === "number" && cid >= 500) ||
      (!Number.isNaN(Number.parseInt(cid, 10)) && Number.parseInt(cid, 10) >= 500)
    );
  }

  function _registerGlobalMergeCard(effectiveCid, cardRef, meta, cItem, playerName, isCustom) {
    const { title, category, catName } = meta;
    const reg = window.cardComponent?.globalCardsRegistry;
    if (reg) {
      reg[String(effectiveCid)] = {
        ...cardRef,
        id: effectiveCid,
        title: cardRef.title || title,
        category,
        category_name: catName,
        description: cardRef.description || cItem.description || "",
        is_custom: isCustom,
        created_by: cardRef.created_by || cItem.created_by || playerName
      };
    }
  }

  function _recordMergePlacement(threatsMap, effectiveCid, cItem, bucketName, playerName, groupName, lang) {
    const displayBucket = getCardPropertyText(cItem.bucket_name, lang, bucketName) || bucketName;

    const bKey = cItem.bucket_id || bucketName;
    const isUnassigned = !window.workshopSummary.isAssignedBucketId(bKey);
    if (!isUnassigned || cItem.handled) {
      threatsMap[effectiveCid].placements.push({
        player: playerName,
        group: groupName,
        bucketId: bKey,
        bucket: displayBucket,
        handled: !!cItem.handled
      });
    }
  }

  function _processTriageCardItem(cItem, cardMap, bucketName, mergeCtx) {
    if (!cItem || !_isSafeKey(cItem.id)) return 0;
    const { fileOwnerKey, threatsMap, reservedFacIds, cidRemap, playerName, groupName, lang } = mergeCtx;
    const cid = cItem.id;
    const cardRef = cardMap[cid] || cItem;
    const { title, category, catName } = _getMergeCardMeta(cardRef, cid, lang);
    const isCustom = _isCustomMergeCard(cardRef, cItem, cid);

    let effectiveCid = (cidRemap[cid] !== undefined) ? cidRemap[cid] : cid;
    if (isCustom) {
      effectiveCid = _resolveCustomCidCollision(effectiveCid, fileOwnerKey, threatsMap, reservedFacIds, cidRemap, cid);
    }

    const fallbackPrefix = window.i18n.t("card_number_label", { id: "" });
    if (!threatsMap[effectiveCid]) {
      threatsMap[effectiveCid] = {
        id: effectiveCid,
        title,
        category,
        category_name: catName,
        description: cardRef.description || cItem.description || "",
        is_custom: isCustom,
        created_by: cardRef.created_by || cItem.created_by || playerName,
        _ownerKey: fileOwnerKey,
        placements: [],
        notes: [],
        master_handled: false,
        is_conflict: false
      };
    } else if (threatsMap[effectiveCid].title.startsWith(fallbackPrefix) && !title.startsWith(fallbackPrefix)) {
      threatsMap[effectiveCid].title = title;
      threatsMap[effectiveCid].category = category;
      threatsMap[effectiveCid].category_name = catName;
    }

    _registerGlobalMergeCard(effectiveCid, cardRef, { title, category, catName }, cItem, playerName, isCustom);
    _recordMergePlacement(threatsMap, effectiveCid, cItem, bucketName, playerName, groupName, lang);

    return _processBucketItemNotes(cItem, threatsMap, effectiveCid, playerName);
  }

  function _isCustomThreatId(gCard, targetCid) {
    if (gCard?.is_custom) return true;
    const parsed = Number.parseInt(targetCid, 10);
    return !Number.isNaN(parsed) && parsed >= 500;
  }

  function _ensureThreatRecordForNote(threatsMap, targetCid, opts = {}) {
    if (threatsMap[targetCid]) return;
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const gCard = window.cardComponent?.globalCardsRegistry?.[String(targetCid)] || null;
    const defCat = _getDefaultCategoryLabel();
    const gCat = (gCard && gCard.category) || defCat;
    const record = {
      id: targetCid,
      title: getCardPropertyText(gCard?.title, lang, null) || window.i18n.t("card_number_label", { id: targetCid }),
      category: gCat,
      category_name: getCardPropertyText(gCard?.category_name, lang, gCat) || defCat,
      description: gCard?.description || "",
      placements: [],
      notes: [],
      master_handled: false,
      is_conflict: false
    };
    if (opts.playerName !== undefined) {
      record.is_custom = _isCustomThreatId(gCard, targetCid);
      record.created_by = gCard?.created_by || opts.playerName;
      record._ownerKey = opts.fileOwnerKey;
    }
    threatsMap[targetCid] = record;
  }

  function _addSingleRootNote(threatsMap, targetCid, item, nText, playerName) {
    return _appendUniqueMergedNote(threatsMap, targetCid, {
      id: (typeof item === "object" && item?.id) || undefined,
      author: playerName,
      text: nText,
      priority: _normalizePriority(typeof item === "object" ? item?.priority : ""),
      owner: (typeof item === "object" && item?.owner) || "",
      timestamp: (typeof item === "object" && item?.timestamp) || ""
    });
  }

  function _processSingleRootNoteList(threatsMap, targetCid, nList, playerName, fileOwnerKey) {
    if (!Array.isArray(nList)) return 0;
    let added = 0;
    nList.forEach(item => {
      const nText = _asTrimmedString(typeof item === "string" ? item : item?.text);
      if (!nText) return;
      _ensureThreatRecordForNote(threatsMap, targetCid, { playerName, fileOwnerKey });
      added += _addSingleRootNote(threatsMap, targetCid, item, nText, playerName);
    });
    return added;
  }

  function _processRootNotes(dataNotes, cidRemap, threatsMap, fileOwnerKey, playerName) {
    if (!dataNotes || typeof dataNotes !== "object") return 0;
    let added = 0;
    Object.keys(dataNotes).forEach(cid => {
      const targetCid = resolveRemappedCid(cid, cidRemap);
      added += _processSingleRootNoteList(threatsMap, targetCid, dataNotes[cid], playerName, fileOwnerKey);
    });
    return added;
  }

  function _upsertOfflineFacilitatorCustomCard(threatsMap, cc, lang) {
    if (!_isSafeKey(cc?.id)) return;
    const cid = cc.id;
    const reg = window.cardComponent?.globalCardsRegistry;
    if (reg) reg[String(cid)] = cc;
    if (threatsMap[cid]) return;
    const defCat = _getDefaultCategoryLabel();
    threatsMap[cid] = {
      id: cid,
      title: getCardPropertyText(cc.title, lang, window.i18n.t("card_number_label", { id: cid })),
      category: cc.category || defCat,
      category_name: cc.category_name || cc.category || defCat,
      description: getCardPropertyText(cc.description, lang, ""),
      placements: [],
      notes: [],
      master_handled: false,
      is_conflict: false,
      is_custom: true
    };
  }

  function _mergeOfflineFacilitatorCustomCards(threatsMap) {
    const customList = window.utils?.storage?.getJson?.("cutover_offline_fac_custom_cards_merge", null);
    if (!Array.isArray(customList)) return;

    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    customList.forEach(cc => _upsertOfflineFacilitatorCustomCard(threatsMap, cc, lang));
  }

  function _readOfflineFacilitatorNotesMap() {
    const noteStore = window.facilitatorNotes?.NoteStore || window.facilitator?.NoteStore;
    if (noteStore?.readMergeOfflineMap) {
      return noteStore.readMergeOfflineMap();
    }
    return window.utils?.storage?.getJson?.("cutover_offline_fac_notes_merge", null) ?? null;
  }

  function _mergeOfflineNoteListForCard(threatsMap, cid, fList, defaultFacAuthor) {
    if (!Array.isArray(fList)) return 0;
    let added = 0;
    fList.forEach(fn => {
      const text = _asTrimmedString(fn?.text);
      if (!text) return;
      _ensureThreatRecordForNote(threatsMap, cid);
      added += _appendUniqueMergedNote(threatsMap, cid, {
        id: fn.id,
        author: fn.author || fn.player || defaultFacAuthor,
        text,
        priority: fn.priority,
        owner: fn.owner,
        timestamp: fn.timestamp
      });
    });
    return added;
  }

  function _mergeOfflineFacilitatorNotes(threatsMap) {
    let added = 0;
    try {
      const facMap = _readOfflineFacilitatorNotesMap();
      if (!facMap || typeof facMap !== "object") return 0;
      const defaultFacAuthor = window.i18n.t("common_facilitator_label");
      Object.keys(facMap).forEach(cid => {
        if (!_isSafeKey(cid)) return;
        added += _mergeOfflineNoteListForCard(threatsMap, cid, facMap[cid], defaultFacAuthor);
      });
    } catch (_) {
      /* Ignore offline custom cards parsing failure */
    }
    return added;
  }

  function _loadReservedFacIds() {
    const reserved = new Set();
    const customList = window.utils?.storage?.getJson?.("cutover_offline_fac_custom_cards_merge", null);
    if (Array.isArray(customList)) {
      customList.forEach(cc => {
        if (cc?.id !== undefined) reserved.add(String(cc.id));
      });
    }
    return reserved;
  }

  function _loadOfflineMergeHandled() {
    const parsed = window.utils?.storage?.getJson?.("cutover_offline_fac_handled_merge", null);
    if (parsed && typeof parsed === "object") return parsed;
    return Object.create(null);
  }

  function _collectBucketsAndCardMap(data, allBucketsMap) {
    const bDefs = data.bucket_defs || data.buckets || [];
    if (Array.isArray(bDefs)) {
      bDefs.forEach(b => {
        if (_isSafeKey(b?.id)) allBucketsMap[b.id] = b;
      });
    }
    const cardMap = Object.create(null);
    if (Array.isArray(data.cards)) {
      data.cards.forEach(c => {
        if (c && _isSafeKey(c.id)) cardMap[c.id] = c;
      });
    }
    return cardMap;
  }

  function _mergeSingleImportedFile(entry, fileIdx, shared) {
    const { data } = entry;
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const playerName = data.player_name || window.i18n.t("common_player_label");
    const groupName = data.group_name || window.i18n.t("common_group_word");
    shared.playersSet.add(playerName);

    const fileOwnerKey = `${fileIdx}_${playerName}_${data.game_id || ""}`;
    const cardMap = _collectBucketsAndCardMap(data, shared.allBucketsMap);
    const cidRemap = Object.create(null);
    const mergeCtx = {
      fileOwnerKey,
      threatsMap: shared.threatsMap,
      reservedFacIds: shared.reservedFacIds,
      cidRemap,
      playerName,
      groupName,
      lang
    };

    const triage = (data.triage && typeof data.triage === "object" && !Array.isArray(data.triage)) ? data.triage : {};
    let notesAdded = 0;
    Object.keys(triage).forEach(bucketName => {
      const bucketItems = triage[bucketName];
      if (!Array.isArray(bucketItems)) return;
      bucketItems.forEach(cItem => {
        notesAdded += _processTriageCardItem(cItem, cardMap, bucketName, mergeCtx);
      });
    });

    notesAdded += _processRootNotes(data.notes, cidRemap, shared.threatsMap, fileOwnerKey, playerName);
    return notesAdded;
  }

  function _finalizeAndSortThreats(threatsMap, offlineMergeHandled) {
    let conflictCount = 0;
    const threatsList = Object.values(threatsMap);
    threatsList.forEach(th => {
      if (window.workshopSummary.isCardHandledInMap(offlineMergeHandled, th.id) || offlineMergeHandled[String(th.id)] === false) {
        th.master_handled = window.workshopSummary.isCardHandledInMap(offlineMergeHandled, th.id);
      }
      const uniqueBuckets = new Set(
        th.placements
          .map(p => String(p.bucketId || p.bucket))
          .filter(b => window.workshopSummary.isAssignedBucketId(b))
      );
      if (uniqueBuckets.size > 1) {
        th.is_conflict = true;
        conflictCount++;
      }
    });

    threatsList.sort((a, b) => {
      if (a.is_conflict !== b.is_conflict) return a.is_conflict ? -1 : 1;
      if (window.utils?.compareCardIds) {
        return window.utils.compareCardIds(a.id, b.id);
      }
      return String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
    });

    return { threats: threatsList, conflictCount };
  }

  function recomputeMergedResults() {
    window.facilitator?.invalidateShowcaseCache?.();
    if (state.importedFiles.length === 0) return;

    const shared = {
      threatsMap: Object.create(null),
      playersSet: new Set(),
      allBucketsMap: Object.create(null),
      reservedFacIds: _loadReservedFacIds()
    };

    let totalNotes = 0;
    state.importedFiles.forEach((entry, fileIdx) => {
      totalNotes += _mergeSingleImportedFile(entry, fileIdx, shared);
    });

    _mergeOfflineFacilitatorCustomCards(shared.threatsMap);
    totalNotes += _mergeOfflineFacilitatorNotes(shared.threatsMap);

    const offlineMergeHandled = _loadOfflineMergeHandled();
    const { threats, conflictCount } = _finalizeAndSortThreats(shared.threatsMap, offlineMergeHandled);

    state.mergedResultData = {
      players: Array.from(shared.playersSet),
      threats,
      totalNotes,
      conflictCount,
      buckets: Object.values(shared.allBucketsMap)
    };

    window.merge?.renderMergedDashboard?.();
  }

  window.mergeEngine = {
    _state: state,
    initMergeView,
    handleImportedFiles,
    clearMergedData,
    removeImportedFile,
    recomputeMergedResults
  };
})(window);
