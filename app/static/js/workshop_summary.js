/**
 * Centralized Workshop Domain, Aggregation, Metrics & Formatting Module (workshop_summary.js).
 * Single source of truth for facilitator dashboard, threat register, risk summary, showcase,
 * offline merge dashboard, and Markdown/JSON exporters.
 */

(function (window) {
  "use strict";

  const PRIORITY_WEIGHTS = Object.freeze(Object.assign(Object.create(null), { P1: 1, P2: 2, P3: 3 }));

  function _t(key, vars) {
    return window.i18n?.t ? window.i18n.t(key, vars) : `NO TRANSLATION(${key})`;
  }

  function _loc(val, lang, fallback = "") {
    if (window.utils?.getLocalizedText) {
      return window.utils.getLocalizedText(val, lang, fallback);
    }
    return typeof val === "string" ? val : fallback;
  }

  function _normId(id) {
    return window.utils?.normalizeCardId ? window.utils.normalizeCardId(id) : id;
  }

  function _normIdStr(id) {
    return String(_normId(id));
  }

  function resolveLanguage(lang) {
    if (typeof lang === "string" && lang.trim()) {
      return lang.trim().toLowerCase();
    }
    return window.i18n?.getLang?.() || window.i18n?.getDefaultLang?.() || "";
  }

  function isAssignedBucketId(bucketId) {
    if (!bucketId) return false;
    const clean = String(bucketId).trim().toLowerCase();
    return Boolean(clean && clean !== "hand" && clean !== "unassigned");
  }

  function isCardHandledInMap(handledMap, cardId) {
    if (!handledMap || typeof handledMap !== "object") return false;
    const rawStr = String(cardId);
    const norm = _normId(cardId);
    const normStr = String(norm);
    return Boolean(handledMap[rawStr] || handledMap[normStr] || (typeof norm === "number" && handledMap[norm]));
  }

  function _collectNameVariants(nameVal) {
    return window.utils?.collectLowerNameVariants ? window.utils.collectLowerNameVariants(nameVal) : [];
  }

  function _addBucketLookupString(raw, list, byId, nameById) {
    const clean = raw.trim();
    if (!clean || byId.has(clean)) return;
    const item = { id: clean, name: clean, color: "#64748b", rawName: clean, variants: [clean.toLowerCase()] };
    list.push(item);
    byId.set(clean, item);
    nameById[clean] = clean;
  }

  function _addBucketLookupObject(raw, resolvedLang, list, byId, nameById) {
    if (!raw || typeof raw !== "object" || !raw.id) return;
    const bId = String(raw.id);
    if (byId.has(bId)) return;
    const displayName = _loc(raw.name, resolvedLang, bId) || bId;
    const item = {
      id: bId,
      name: displayName,
      color: raw.color || "#38bdf8",
      rawName: raw.name,
      variants: _collectNameVariants(raw.name)
    };
    list.push(item);
    byId.set(bId, item);
    nameById[bId] = displayName;
  }

  function _findBucketInList(list, byId, bucketOrId) {
    if (!bucketOrId) return null;
    if (typeof bucketOrId === "object") {
      if (bucketOrId.id && byId.has(String(bucketOrId.id))) {
        return byId.get(String(bucketOrId.id));
      }
      const objVariants = _collectNameVariants(bucketOrId.name || bucketOrId.bucket);
      return list.find(item => objVariants.some(v => item.variants.includes(v))) || null;
    }
    const key = String(bucketOrId).trim();
    if (byId.has(key)) return byId.get(key);
    const lower = key.toLowerCase();
    return list.find(item => item.id.toLowerCase() === lower || item.variants.includes(lower)) || null;
  }

  function _resolveBucketFromLookup(list, byId, bucketOrId, resolvedLang) {
    const found = _findBucketInList(list, byId, bucketOrId);
    if (found) return found.name;
    if (bucketOrId && typeof bucketOrId === "object") {
      return _loc(bucketOrId.name || bucketOrId.bucket, resolvedLang, String(bucketOrId.id || ""));
    }
    return String(bucketOrId || "");
  }

  function buildBucketLookup(buckets, lang) {
    const resolvedLang = resolveLanguage(lang);
    const list = [];
    const byId = new Map();
    const nameById = Object.create(null);

    for (const raw of (Array.isArray(buckets) ? buckets : [])) {
      if (typeof raw === "string") {
        _addBucketLookupString(raw, list, byId, nameById);
      } else {
        _addBucketLookupObject(raw, resolvedLang, list, byId, nameById);
      }
    }

    return {
      list,
      byId,
      nameById,
      findBucket: (bucketOrId) => _findBucketInList(list, byId, bucketOrId),
      resolveLabel: (bucketOrId) => _resolveBucketFromLookup(list, byId, bucketOrId, resolvedLang)
    };
  }

  function resolveBucketLabel(bucketOrId, buckets, lang) {
    return buildBucketLookup(buckets, lang).resolveLabel(bucketOrId);
  }

  function buildCardMap(cards, registry) {
    const map = Object.create(null);
    const addEntry = (c) => {
      if (!c || typeof c !== "object" || c.id === undefined || c.id === null) return;
      const norm = _normId(c.id);
      map[String(c.id)] = c;
      map[String(norm)] = c;
      if (typeof norm === "number") map[norm] = c;
    };
    if (registry && typeof registry === "object") {
      Object.values(registry).forEach(addEntry);
    }
    if (Array.isArray(cards)) {
      cards.forEach(addEntry);
    }
    return map;
  }

  function _findInCardMap(cid, map) {
    if (!map || cid === undefined || cid === null) return null;
    const norm = _normId(cid);
    return map[cid] || map[String(cid)] || map[String(norm)] || null;
  }

  function _lookupCardRef(cardOrId, cardMapOrRegistry) {
    if (cardOrId && typeof cardOrId === "object") {
      const found = _findInCardMap(cardOrId.id, cardMapOrRegistry);
      return found ? { ...found, ...cardOrId } : cardOrId;
    }
    const localReg = cardMapOrRegistry || window.cardComponent?.globalCardsRegistry || {};
    return _findInCardMap(cardOrId, localReg) || { id: cardOrId };
  }

  function resolveCardDisplay(cardOrId, cardMapOrRegistry, lang) {
    const resolvedLang = resolveLanguage(lang);
    const card = _lookupCardRef(cardOrId, cardMapOrRegistry);
    const cid = card?.id !== undefined ? card.id : (typeof cardOrId === "object" ? "" : cardOrId);
    const defaultTitle = _t("card_number_label", { id: cid });
    const title = _loc(card?.title, resolvedLang, "") || defaultTitle;
    const description = _loc(card?.description, resolvedLang, "");
    const rawCat = card?.category || "";
    const categoryLabel = window.utils?.resolveCardCategoryLabel
      ? window.utils.resolveCardCategoryLabel(card, resolvedLang, _t("common_general_category"))
      : (rawCat || _t("common_general_category"));

    return {
      id: cid,
      card,
      title,
      description,
      category: rawCat,
      categoryLabel,
      displayIdLabel: `#${cid}`
    };
  }

  function _readSessionFacName(gId) {
    if (!gId) return "";
    return window.utils?.storage?.getSession?.("cutover_fac_name_" + gId) || "";
  }

  function _readLocalFacName() {
    return window.utils?.storage?.get?.("cutover_facilitator_name") || "";
  }

  function resolveFacilitatorDisplayName(data) {
    const gId = data?.game_id || window.facilitator?.getGameId?.() || "";
    const candidate = (
      data?.master_state?.facilitator_name ||
      data?.facilitator_name ||
      _readSessionFacName(gId) ||
      _readLocalFacName() ||
      ""
    );
    const trimmed = String(candidate).trim();
    return trimmed || _t("common_facilitator_label");
  }

  function formatLocalizedDate(dateInput, lang) {
    const dateObj = dateInput ? new Date(dateInput) : new Date();
    const resolved = window.i18n?.hasTranslation?.("common_date_locale")
      ? _t("common_date_locale")
      : (resolveLanguage(lang) || undefined);
    try {
      return dateObj.toLocaleDateString(resolved || undefined);
    } catch (_) {
      return dateObj.toLocaleDateString();
    }
  }

  function _readOfflineFacilitatorNotesMap(gameId) {
    if (!gameId) return {};
    const parsed = window.utils?.storage?.getJson?.(`cutover_offline_fac_notes_${gameId}`, {});
    return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
  }

  function _ensureThreatRecord(map, cardObj, cidKey, masterHandled, touched) {
    if (!map[cidKey]) {
      const normId = _normId(cardObj.id !== undefined ? cardObj.id : cidKey);
      const isMasterH = isCardHandledInMap(masterHandled, normId);
      map[cidKey] = {
        id: normId,
        card: cardObj,
        title: cardObj.title,
        category: cardObj.category,
        category_name: cardObj.category_name,
        description: cardObj.description || "",
        placements: [],
        votes: Object.create(null),
        distinctBuckets: [],
        playerNotes: [],
        masterNotes: [],
        notes: [],
        allNotesCount: 0,
        isHandled: isMasterH,
        isMasterHandled: isMasterH,
        isTriaged: false,
        isConflict: false,
        wasDealtOrTouched: Boolean(touched || isMasterH || cardObj.is_custom || cardObj.custom)
      };
    } else if (touched) {
      map[cidKey].wasDealtOrTouched = true;
    }
    return map[cidKey];
  }

  function _buildPlayerNoteEntry(n, playerName) {
    if (!n) return null;
    if (typeof n !== "object") {
      const text = String(n).trim();
      return text ? { player: playerName, text, priority: null, owner: null, timestamp: "" } : null;
    }
    const text = n.text ? String(n.text).trim() : "";
    if (!text) return null;
    return {
      player: n.author || playerName,
      text,
      priority: n.priority || null,
      owner: n.owner || null,
      timestamp: n.timestamp || ""
    };
  }

  function _appendPlayerNotesToRecord(th, notesForCard, playerName) {
    const list = Array.isArray(notesForCard)
      ? notesForCard
      : (typeof notesForCard === "string" ? [notesForCard] : []);
    for (const n of list) {
      const entry = _buildPlayerNoteEntry(n, playerName);
      if (!entry) continue;
      th.wasDealtOrTouched = true;
      th.playerNotes.push(entry);
    }
  }

  function _buildMasterNoteEntry(item, cleanText, facName) {
    const obj = (item && typeof item === "object") ? item : null;
    return {
      id: obj?.id,
      author: obj?.author || facName,
      text: cleanText,
      priority: obj?.priority || null,
      owner: obj?.owner || null,
      timestamp: obj?.timestamp || ""
    };
  }

  function _appendMasterNoteItems(th, items, facName, deduplicateByText) {
    for (const item of items) {
      const rawText = typeof item === "string" ? item : item?.text;
      if (!rawText || !String(rawText).trim()) continue;
      const cleanText = String(rawText).trim();
      if (deduplicateByText && th.masterNotes.some(x => x.text === cleanText)) continue;
      th.masterNotes.push(_buildMasterNoteEntry(item, cleanText, facName));
    }
  }

  function _normalizeNoteItems(mList) {
    if (Array.isArray(mList)) return mList;
    return (typeof mList === "string" && mList.trim()) ? [mList] : [];
  }

  function _appendMasterNotesToMap(notesSource, threatsMap, cardMap, masterHandled, facName, deduplicateByText) {
    if (!notesSource || typeof notesSource !== "object") return;
    for (const rawCid of Object.keys(notesSource)) {
      const items = _normalizeNoteItems(notesSource[rawCid]);
      if (items.length === 0) continue;
      const cidKey = _normIdStr(rawCid);
      const cardRef = cardMap[rawCid] || cardMap[cidKey] || { id: _normId(rawCid) };
      const th = _ensureThreatRecord(threatsMap, cardRef, cidKey, masterHandled, true);
      _appendMasterNoteItems(th, items, facName, deduplicateByText);
    }
  }

  function _tallyPlacementVotes(placements, bucketLookup) {
    const votes = Object.create(null);
    const distinct = [];
    for (const p of placements) {
      const rawKey = p.bucketId || p.bucket;
      if (!isAssignedBucketId(rawKey)) continue;
      const matched = bucketLookup.findBucket(rawKey) || bucketLookup.findBucket(p.bucket);
      const canonBId = matched ? matched.id : String(rawKey);
      if (!votes[canonBId]) {
        votes[canonBId] = 0;
        distinct.push(canonBId);
      }
      votes[canonBId]++;
    }
    return { votes, distinct };
  }

  function _finalizeThreatRecords(records, bucketLookup) {
    for (const th of records) {
      const { votes, distinct } = _tallyPlacementVotes(th.placements, bucketLookup);
      th.votes = votes;
      th.distinctBuckets = distinct;
      th.isTriaged = th.placements.length > 0;
      th.isConflict = distinct.length > 1;
      th.notes = [...th.playerNotes, ...th.masterNotes];
      th.allNotesCount = th.playerNotes.length + th.masterNotes.length;
    }
    return records;
  }

  function _seedCardsIntoThreatMap(cards, threatsMap, cardMap, masterHandled, touched, customOnly = false) {
    for (const c of (cards || [])) {
      if (!c || c.id === undefined || c.id === null) continue;
      if (customOnly && !c.is_custom && !c.custom) continue;
      const cidKey = _normIdStr(c.id);
      _ensureThreatRecord(threatsMap, (touched && cardMap[cidKey]) || c, cidKey, masterHandled, touched);
    }
  }

  function _seedLiveThreatRecords(threatsMap, data, cardMap, masterHandled, includeAllDeck) {
    if (includeAllDeck) {
      const activeCards = (Array.isArray(data?.deck_cards) && data.deck_cards.length > 0)
        ? data.deck_cards
        : Object.values(cardMap);
      _seedCardsIntoThreatMap(activeCards, threatsMap, cardMap, masterHandled, false);
    }
    _seedCardsIntoThreatMap(data?.master_state?.custom_cards, threatsMap, cardMap, masterHandled, true);
    _seedCardsIntoThreatMap(data?.deck_cards, threatsMap, cardMap, masterHandled, true, true);
    _seedCardsIntoThreatMap(data?.player_custom_cards, threatsMap, cardMap, masterHandled, true);
  }

  function _recordPlayerPlacements(p, pPlacements, pHandled, threatsMap, cardMap, masterHandled, bucketLookup) {
    const playerLabel = p.player_name || _t("common_player_label");
    const groupLabel = p.group_name || "";
    for (const rawCid of Object.keys(pPlacements)) {
      const bId = pPlacements[rawCid];
      const cidKey = _normIdStr(rawCid);
      const cardRef = cardMap[rawCid] || cardMap[cidKey] || { id: _normId(rawCid) };
      const th = _ensureThreatRecord(threatsMap, cardRef, cidKey, masterHandled, true);
      if (isAssignedBucketId(bId)) {
        th.placements.push({
          player: playerLabel,
          group: groupLabel,
          bucketId: bId,
          bucket: bucketLookup.resolveLabel(bId),
          handled: isCardHandledInMap(pHandled, rawCid)
        });
      }
    }
  }

  function _recordPlayerNotesMap(pNotes, playerLabel, threatsMap, cardMap, masterHandled) {
    for (const rawCid of Object.keys(pNotes)) {
      const cidKey = _normIdStr(rawCid);
      const cardRef = cardMap[rawCid] || cardMap[cidKey] || { id: _normId(rawCid) };
      const th = _ensureThreatRecord(threatsMap, cardRef, cidKey, masterHandled, false);
      _appendPlayerNotesToRecord(th, pNotes[rawCid], playerLabel);
    }
  }

  function _recordSinglePlayerProgress(p, threatsMap, cardMap, masterHandled, bucketLookup) {
    const tstate = p.triage_state || {};
    const playerLabel = p.player_name || _t("common_player_label");
    _seedCardsIntoThreatMap(p.cards, threatsMap, cardMap, masterHandled, true);
    _recordPlayerPlacements(
      p, tstate.placements || {}, tstate.handled || {}, threatsMap, cardMap, masterHandled, bucketLookup
    );
    _recordPlayerNotesMap(tstate.notes || {}, playerLabel, threatsMap, cardMap, masterHandled);
  }

  function _appendOfflineFacNotesIfRequested(options, data, threatsMap, cardMap, masterHandled, facName) {
    if (!options.includeOfflineFacNotes) return;
    const gId = data?.game_id || window.facilitator?.getGameId?.() || "";
    _appendMasterNotesToMap(_readOfflineFacilitatorNotesMap(gId), threatsMap, cardMap, masterHandled, facName, true);
  }

  function _aggregateLiveThreats(data, options, bucketLookup) {
    const deckCards = data?.deck_cards || [];
    const customCards = data?.master_state?.custom_cards || [];
    const cardMap = buildCardMap(
      [...(options.extraCards || []), ...deckCards, ...customCards, ...(data?.player_custom_cards || [])],
      options.cardRegistry || window.cardComponent?.globalCardsRegistry
    );
    const masterHandled = data?.master_state?.handled || {};
    const facName = options.facilitatorName || resolveFacilitatorDisplayName(data);
    const includeAllDeck = options.includeAllDeckCards !== false;

    const threatsMap = Object.create(null);
    _seedLiveThreatRecords(threatsMap, data, cardMap, masterHandled, includeAllDeck);
    for (const p of (data?.player_progress || [])) {
      _recordSinglePlayerProgress(p, threatsMap, cardMap, masterHandled, bucketLookup);
    }

    _appendMasterNotesToMap(data?.master_state?.notes || {}, threatsMap, cardMap, masterHandled, facName, false);
    _appendOfflineFacNotesIfRequested(options, data, threatsMap, cardMap, masterHandled, facName);

    const records = Object.values(threatsMap);
    const filtered = includeAllDeck ? records : records.filter(r => r.wasDealtOrTouched);
    return _finalizeThreatRecords(filtered, bucketLookup);
  }

  function _mapMergedPlacement(p, bucketLookup) {
    return {
      player: p.player || _t("common_player_label"),
      group: p.group || "",
      bucketId: p.bucketId || p.bucket || "",
      bucket: p.bucketId ? bucketLookup.resolveLabel(p.bucketId) : (p.bucket || ""),
      handled: Boolean(p.handled)
    };
  }

  function _mapMergedThreatToRecord(th, bucketLookup) {
    const placements = (th.placements || []).map(p => _mapMergedPlacement(p, bucketLookup));
    const notes = Array.isArray(th.notes) ? th.notes.slice() : [];
    const allPlayersHandled = placements.length > 0 && placements.every(p => p.handled);
    const isMasterHandled = Boolean(th.master_handled);
    return {
      id: _normId(th.id),
      card: th,
      title: th.title,
      category: th.category,
      category_name: th.category_name,
      description: th.description || "",
      placements,
      votes: Object.create(null),
      distinctBuckets: [],
      playerNotes: notes,
      masterNotes: [],
      notes,
      allNotesCount: notes.length,
      isMasterHandled,
      isHandled: Boolean(isMasterHandled || allPlayersHandled),
      isTriaged: placements.length > 0,
      isConflict: Boolean(th.is_conflict),
      wasDealtOrTouched: true
    };
  }

  function _aggregateMergedThreats(mergedData, options, bucketLookup) {
    const threats = Array.isArray(mergedData?.threats) ? mergedData.threats : [];
    const records = threats.map(th => _mapMergedThreatToRecord(th, bucketLookup));
    _finalizeThreatRecords(records, bucketLookup);
    threats.forEach((orig, idx) => {
      if (orig.is_conflict) {
        records[idx].isConflict = true;
      }
    });
    return records;
  }

  function _resolveWorkshopBuckets(sourceData, options) {
    if (Array.isArray(options.buckets)) return options.buckets;
    if (Array.isArray(sourceData.buckets) && sourceData.buckets.length > 0) return sourceData.buckets;
    return window.utils?.DEFAULT_WORKSHOP_BUCKETS || [];
  }

  function _compareRecordCardIds(a, b) {
    if (window.utils?.compareCardIds) return window.utils.compareCardIds(a.id, b.id);
    return String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
  }

  function aggregateWorkshopThreats(sourceData, options = {}) {
    if (!sourceData || typeof sourceData !== "object") return [];
    const lang = resolveLanguage(options.lang);
    const bucketLookup = buildBucketLookup(_resolveWorkshopBuckets(sourceData, options), lang);

    const isMerged = Array.isArray(sourceData.threats) && !Array.isArray(sourceData.deck_cards);
    const detectedMode = options.mode || (isMerged ? "merged" : "live");
    const records = detectedMode === "merged"
      ? _aggregateMergedThreats(sourceData, options, bucketLookup)
      : _aggregateLiveThreats(sourceData, options, bucketLookup);

    if (options.sortById) records.sort(_compareRecordCardIds);
    return records;
  }

  function _findTopVotedBucket(votedBucketIds, votes) {
    let maxVotes = 0;
    let topBucket = votedBucketIds[0] || "";
    for (const bId of votedBucketIds) {
      if ((votes[bId] || 0) > maxVotes) {
        maxVotes = votes[bId];
        topBucket = bId;
      }
    }
    return topBucket;
  }

  function _recordConflictKpi(th, distinct, stats) {
    if (!th.isConflict && distinct.length <= 1) return;
    stats.conflictCount++;
    stats.contestedList.push({
      card: th.card || th,
      distinctBuckets: distinct.length || 2,
      votes: th.votes || {},
      topBucket: _findTopVotedBucket(distinct, th.votes || {})
    });
  }

  function _accumulateThreatKpi(th, stats, bucketCounts) {
    if (th.isHandled) stats.handledCount++;
    if (th.isMasterHandled) stats.masterHandledCount++;
    stats.totalNotesCount += th.allNotesCount || 0;

    const distinct = Array.isArray(th.distinctBuckets) ? th.distinctBuckets : [];
    if (th.isTriaged || distinct.length > 0) stats.triagedCount++;
    else stats.unassignedCount++;

    _recordConflictKpi(th, distinct, stats);
    for (const bId of distinct) {
      bucketCounts[bId] = (bucketCounts[bId] || 0) + 1;
    }
  }

  function computeWorkshopKpis(aggregatedThreats, options = {}) {
    const threats = Array.isArray(aggregatedThreats) ? aggregatedThreats : [];
    const buckets = Array.isArray(options.buckets) ? options.buckets : [];
    const bucketCounts = Object.create(null);
    buckets.forEach(b => { if (b?.id) bucketCounts[b.id] = 0; });

    const totalCards = typeof options.totalCards === "number" ? options.totalCards : threats.length;
    const playerCount = typeof options.playerCount === "number" ? options.playerCount : 0;
    const stats = {
      triagedCount: 0,
      handledCount: 0,
      masterHandledCount: 0,
      conflictCount: 0,
      unassignedCount: 0,
      totalNotesCount: 0,
      contestedList: []
    };

    for (const th of threats) {
      _accumulateThreatKpi(th, stats, bucketCounts);
    }
    stats.contestedList.sort((a, b) => b.distinctBuckets - a.distinctBuckets);

    const consensusCount = Math.max(0, totalCards - stats.conflictCount);
    const triagedPct = totalCards > 0 ? Math.round((stats.triagedCount / totalCards) * 100) : 0;
    const handledPct = totalCards > 0 ? Math.round((stats.handledCount / totalCards) * 100) : 0;
    const consensusPct = totalCards > 0 ? Math.round((consensusCount / totalCards) * 100) : 100;

    return {
      totalCards,
      evaluatedCount: totalCards,
      playerCount,
      triagedCount: stats.triagedCount,
      triagedPct,
      handledCount: stats.handledCount,
      handledPct,
      masterHandledCount: stats.masterHandledCount,
      conflictCount: stats.conflictCount,
      consensusCount,
      consensusPct,
      unassignedCount: stats.unassignedCount,
      totalNotesCount: stats.totalNotesCount,
      bucketCounts,
      topContested: stats.contestedList.slice(0, 3)
    };
  }

  function _appendActionItems(items, cardId, notesList, fallbackAuthor) {
    if (!Array.isArray(notesList)) return;
    for (const n of notesList) {
      const validPriority = (typeof n?.priority === "string" && Object.hasOwn(PRIORITY_WEIGHTS, n.priority)) ? n.priority : null;
      if (!n?.text || (!validPriority && !n.owner)) continue;
      items.push({
        cardId,
        text: n.text,
        priority: validPriority,
        owner: n.owner || null,
        author: n.player || n.author || fallbackAuthor
      });
    }
  }

  function _collectLiveActionItems(sourceData, options, items) {
    const threats = Array.isArray(options.aggregatedThreats)
      ? options.aggregatedThreats
      : aggregateWorkshopThreats(sourceData, { ...options, mode: "live", includeAllDeckCards: false });
    for (const th of threats) {
      _appendActionItems(items, th.id, th.playerNotes || th.notes || [], "");
      _appendActionItems(items, th.id, th.masterNotes || [], "");
    }
  }

  function _collectActionItemsForMode(sourceData, options, mode, items) {
    if (mode === "player") {
      const playerName = sourceData.player_name || _t("common_player_label");
      const notesMap = sourceData.notes || {};
      for (const cid of Object.keys(notesMap)) {
        _appendActionItems(items, cid, notesMap[cid], playerName);
      }
      return;
    }
    if (mode === "merged") {
      for (const th of (Array.isArray(sourceData.threats) ? sourceData.threats : [])) {
        _appendActionItems(items, th.id, th.notes || [], "");
      }
      return;
    }
    _collectLiveActionItems(sourceData, options, items);
  }

  function collectActionItems(sourceData, options = {}) {
    if (!sourceData || typeof sourceData !== "object") return [];
    const mode = options.mode || (
      Array.isArray(sourceData.threats) && !Array.isArray(sourceData.deck_cards) ? "merged" : "facilitator"
    );
    const items = [];
    _collectActionItemsForMode(sourceData, options, mode, items);
    items.sort((a, b) => (PRIORITY_WEIGHTS[a.priority] || 99) - (PRIORITY_WEIGHTS[b.priority] || 99));
    return items;
  }

  function formatHandledLabel(isHandled, variant = "short") {
    if (variant === "export" || variant === "export_full") {
      if (isHandled) {
        return _t(variant === "export_full" ? "export_status_handled_full" : "export_status_handled");
      }
      return _t("export_status_open");
    }
    return _t(isHandled ? "card_handled_label" : "card_mark_handled_short_btn");
  }

  function formatConsensusLabel(isConflict, variant = "export") {
    if (variant === "badge") {
      return _t(isConflict ? "fac_conflict_label" : "merge_unanimous_badge");
    }
    return _t(isConflict ? "export_conflict_yes" : "export_conflict_no");
  }

  function buildExecutiveSummaryRows(kpis) {
    if (!kpis) return [];
    return [
      {
        key: "evaluated",
        label: _t("merge_evaluated_threats_word"),
        valueText: String(kpis.totalCards),
        rawValue: kpis.totalCards
      },
      {
        key: "handled",
        label: _t("fac_kpi_workshop_handled"),
        valueText: `${kpis.handledCount} / ${kpis.totalCards} (${kpis.handledPct}%)`,
        rawValue: kpis.handledCount,
        pct: kpis.handledPct
      },
      {
        key: "conflicts",
        label: _t("fac_kpi_conflicts"),
        valueText: String(kpis.conflictCount),
        rawValue: kpis.conflictCount
      },
      {
        key: "consensus",
        label: _t("export_md_consensus_short", { consensus: `${kpis.consensusPct}%` }),
        valueText: `${kpis.consensusPct}%`,
        rawValue: kpis.consensusCount,
        pct: kpis.consensusPct
      },
      {
        key: "notes",
        label: _t("export_notes_label"),
        valueText: String(kpis.totalNotesCount),
        rawValue: kpis.totalNotesCount
      }
    ];
  }

  window.workshopSummary = {
    resolveLanguage,
    isAssignedBucketId,
    isCardHandledInMap,
    buildBucketLookup,
    resolveBucketLabel,
    buildCardMap,
    resolveCardDisplay,
    resolveFacilitatorDisplayName,
    formatLocalizedDate,
    aggregateWorkshopThreats,
    computeWorkshopKpis,
    collectActionItems,
    formatHandledLabel,
    formatConsensusLabel,
    buildExecutiveSummaryRows
  };
})(window);
