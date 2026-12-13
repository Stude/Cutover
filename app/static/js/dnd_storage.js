/**
 * Player Triage State Persistence, 24h Retention, E2EE Cloud Sync & Offline Resilience Module.
 * Part of Cutover Player Drag-and-Drop Suite.
 */

(function (window) {
  "use strict";

  function _getRetentionMs() {
    return window.utils?.RETENTION_MS;
  }
  let _pendingSyncInstance = null;

  const SYNC_TONE_CLASSES = [
    "sync-status--info",
    "sync-status--success",
    "sync-status--warning",
    "sync-status--danger"
  ];

  function _syncIcon(name, fallback = "") {
    return window.icons?.svg ? window.icons.svg(name, 14) : fallback;
  }

  function _setSyncBadgeTone(syncStatusEl, tone) {
    if (!syncStatusEl?.classList) return;
    syncStatusEl.classList.remove(...SYNC_TONE_CLASSES);
    if (tone) {
      syncStatusEl.classList.add(`sync-status--${tone}`);
    }
  }

  function _t(key) {
    return window.i18n.t(key);
  }

  function renderPlayerSyncPill(allowServerSync) {
    const syncStatusEl = document.getElementById("player-sync-status");
    if (!syncStatusEl) return;
    if (!allowServerSync) {
      const localText = _t("sync_local_only_badge");
      const tooltipText = _t("sync_local_tooltip");
      syncStatusEl.innerHTML = `${_syncIcon("shield")} <span data-i18n="sync_local_only_badge">${localText}</span>`;
      syncStatusEl.title = tooltipText;
      syncStatusEl.dataset.i18nTitle = "sync_local_tooltip";
      _setSyncBadgeTone(syncStatusEl, "info");
    } else {
      const savedText = _t("sync_saved_badge");
      syncStatusEl.innerHTML = `${_syncIcon("cloud")} <span data-i18n="sync_saved_badge">${savedText}</span>`;
      syncStatusEl.title = _t("sync_cloud_tooltip");
      syncStatusEl.dataset.i18nTitle = "sync_cloud_tooltip";
      _setSyncBadgeTone(syncStatusEl, "success");
    }
  }

  function renderSyncStatusLocalOnly(syncStatusEl) {
    if (!syncStatusEl) return;
    const localSavedText = _t("sync_local_saved_badge");
    const tooltipText = _t("sync_local_tooltip");
    const timeStr = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    syncStatusEl.innerHTML = `${_syncIcon("shield")} <span data-i18n="sync_local_saved_badge">${localSavedText}</span> <span class="sync-saved-time">(${timeStr})</span>`;
    syncStatusEl.title = tooltipText;
    syncStatusEl.dataset.i18nTitle = "sync_local_tooltip";
    _setSyncBadgeTone(syncStatusEl, "info");
  }

  function renderSyncStatusSaving(syncStatusEl) {
    if (!syncStatusEl) return;
    const savingText = _t("sync_saving_badge");
    syncStatusEl.innerHTML = `${_syncIcon("cloud")} <span data-i18n="sync_saving_badge">${savingText}</span>`;
    _setSyncBadgeTone(syncStatusEl, "warning");
  }

  function clearExpiredLocalSession(key, exportKey, modKey) {
    window.utils?.storage?.remove(key);
    window.utils?.storage?.remove(exportKey);
    window.utils?.storage?.remove(modKey);
  }

  function registerCustomDeckCards(customCards, allCards) {
    if (Array.isArray(customCards) && customCards.length > 0) {
      customCards.forEach(cc => {
        if (cc && !allCards.some(c => String(c.id) === String(cc.id))) {
          allCards.push(cc);
        }
      });
    }
  }

  function handleSyncForbidden(syncStatusEl, dndManager) {
    dndManager.allowServerSync = false;
    if (!syncStatusEl) return;
    const localText = _t("sync_local_only_badge");
    syncStatusEl.innerHTML = `${_syncIcon("shield")} <span data-i18n="sync_local_only_badge">${localText}</span>`;
    _setSyncBadgeTone(syncStatusEl, "info");
  }

  function handleSyncSuccess(syncStatusEl) {
    if (!syncStatusEl) return;
    const savedText = _t("sync_saved_badge");
    syncStatusEl.innerHTML = `${_syncIcon("cloud")} <span data-i18n="sync_saved_badge">${savedText}</span> (${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`;
    _setSyncBadgeTone(syncStatusEl, "success");
  }

  function handleSyncOffline(syncStatusEl, _err, dndInstance) {
    if (dndInstance) {
      dndInstance._pendingSyncRetry = true;
      _pendingSyncInstance = dndInstance;
    }
    if (!syncStatusEl) return;
    const offlineText = _t("sync_offline_badge");
    syncStatusEl.innerHTML = `${_syncIcon("alert-triangle")} <span data-i18n="sync_offline_badge">${offlineText}</span>`;
    _setSyncBadgeTone(syncStatusEl, "danger");
  }

  function handleSyncE2eeLocked(syncStatusEl, mgr) {
    const cryptoSupported = Boolean(window.cutoverCrypto?.isSupported?.());
    if (mgr) {
      mgr._e2eeLocked = true;
      if (!mgr._e2eeLockNotified) {
        mgr._e2eeLockNotified = true;
        const toastMsg = window.i18n.t(
          !cryptoSupported ? "e2ee_https_required_sync" : "sync_e2ee_missing_toast"
        );
        window.utils?.showToast?.(toastMsg, "error");
      }
    }
    if (!syncStatusEl) return;
    if (!cryptoSupported) {
      const httpsText = window.i18n.t("e2ee_https_required_badge");
      syncStatusEl.innerHTML = `${_syncIcon("lock")} <span data-i18n="e2ee_https_required_badge">${httpsText}</span>`;
      _setSyncBadgeTone(syncStatusEl, "danger");
      return;
    }
    const lockedText = window.i18n.t("sync_e2ee_locked_badge");
    syncStatusEl.innerHTML = `${_syncIcon("lock")} <span data-i18n="sync_e2ee_locked_badge">${lockedText}</span>`;
    _setSyncBadgeTone(syncStatusEl, "danger");
  }

  function _handleSyncExpired(syncStatusEl) {
    if (!syncStatusEl) return;
    const expiredText = _t("sync_expired_badge");
    syncStatusEl.innerHTML = `${_syncIcon("alert-triangle")} <span data-i18n="sync_expired_badge">${expiredText}</span>`;
    _setSyncBadgeTone(syncStatusEl, "danger");
  }

  function buildTriagePayload(mgr) {
    return {
      placements: mgr.cardPlacements,
      orders: mgr.bucketOrders,
      handled: mgr.handledCards,
      notes: mgr.cardNotes,
      custom_cards: mgr.customCards || []
    };
  }

  function saveLocalTriageSnapshot(mgr, key) {
    const retentionMs = _getRetentionMs();
    const data = {
      timestamp: Date.now(),
      modifiedAt: mgr.lastModifiedTime,
      lastExportTime: mgr.lastExportTime,
      expiresAt: Date.now() + retentionMs,
      placements: mgr.cardPlacements,
      orders: mgr.bucketOrders,
      handled: mgr.handledCards,
      notes: mgr.cardNotes,
      custom_cards: mgr.customCards || []
    };
    window.utils?.storage?.set(key, JSON.stringify(data), retentionMs);
    if (mgr.lastModifiedTime > 0) {
      window.utils?.storage?.set("cutover_modified_" + key, String(mgr.lastModifiedTime), retentionMs);
    }
  }

  function clearLocalTriageStorage(key) {
    window.utils?.storage?.remove(key);
    window.utils?.storage?.remove("cutover_exported_" + key);
    window.utils?.storage?.remove("cutover_modified_" + key);
  }

  function _getActiveE2eeKey(mgr) {
    return mgr.e2eeKey || (window.cutoverCrypto?.getKey ? window.cutoverCrypto.getKey(mgr.gameId) : null);
  }

  function _buildEncryptedTriageBody(mgr, enc) {
    return {
      e2ee: true,
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      ...(enc.aad_bound ? { aad_bound: true } : {}),
      triaged_count: Object.keys(mgr.cardPlacements || {}).length,
      handled_count: Object.values(mgr.handledCards || {}).filter(Boolean).length,
      notes_count: Object.keys(mgr.cardNotes || {}).length
    };
  }

  async function _encryptTriagePayload(mgr, syncStatusEl) {
    const e2eeKey = _getActiveE2eeKey(mgr);
    if (!e2eeKey || !mgr.playerId || !window.cutoverCrypto?.isSupported?.() || typeof window.cutoverCrypto?.encrypt !== "function") {
      console.warn("[Triage Sync] E2EE key, playerId, or Web Crypto unavailable; locking sync to prevent plaintext downgrade.");
      handleSyncE2eeLocked(syncStatusEl, mgr);
      return null;
    }
    try {
      const aadStr = `${mgr.gameId}:${mgr.playerId}`;
      const enc = await window.cutoverCrypto.encrypt(buildTriagePayload(mgr), e2eeKey, aadStr);
      return _buildEncryptedTriageBody(mgr, enc);
    } catch (encErr) {
      console.warn("[Triage Sync] E2EE encryption failed; aborting sync to prevent plaintext downgrade:", encErr);
      handleSyncE2eeLocked(syncStatusEl, mgr);
      return null;
    }
  }

  function _scheduleSyncRetry(mgr, currentSeq) {
    mgr._retryAttempt = (mgr._retryAttempt || 0) + 1;
    if (mgr._retryAttempt > 3) return;
    const delays = [2000, 5000, 15000];
    setTimeout(() => {
      if (mgr._retryAttempt > 0 && currentSeq === mgr._syncSeq) {
        mgr.syncToServer(true);
      }
    }, delays[mgr._retryAttempt - 1]);
  }

  function _handleTriageFetchResponse(resp, mgr, currentSeq, syncStatusEl) {
    if (currentSeq !== mgr._syncSeq) return null;
    if (resp.ok) return resp.json();
    if (resp.status === 403) {
      handleSyncForbidden(syncStatusEl, mgr);
      return null;
    }
    if (resp.status === 404) {
      _handleSyncExpired(syncStatusEl);
      return null;
    }
    throw new Error("HTTP status " + resp.status);
  }

  async function _sendEncryptedTriageRequest(mgr, currentSeq, syncStatusEl) {
    const finalPayload = await _encryptTriagePayload(mgr, syncStatusEl);
    if (!finalPayload) return;

    fetch(`/api/games/${encodeURIComponent(mgr.gameId)}/player/triage`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Player-Token": mgr.playerToken
      },
      body: JSON.stringify(finalPayload)
    })
      .then(resp => _handleTriageFetchResponse(resp, mgr, currentSeq, syncStatusEl))
      .then(res => {
        if (!res || currentSeq !== mgr._syncSeq) return;
        mgr._retryAttempt = 0;
        handleSyncSuccess(syncStatusEl);
      })
      .catch(err => {
        if (currentSeq !== mgr._syncSeq) return;
        handleSyncOffline(syncStatusEl, err, mgr);
        _scheduleSyncRetry(mgr, currentSeq);
      });
  }

  function syncTriageToServer(mgr, immediate = false) {
    const syncStatusEl = document.getElementById("player-sync-status");
    if (!mgr.allowServerSync) {
      renderSyncStatusLocalOnly(syncStatusEl);
      return;
    }
    if (mgr._e2eeLocked || !_getActiveE2eeKey(mgr)) {
      handleSyncE2eeLocked(syncStatusEl, mgr);
      return;
    }
    if (!mgr.gameId || !mgr.playerToken) {
      console.warn("[Triage Sync] Cannot sync: gameId or playerToken missing");
      return;
    }

    renderSyncStatusSaving(syncStatusEl);
    mgr._syncSeq = (mgr._syncSeq || 0) + 1;
    const currentSeq = mgr._syncSeq;

    if (mgr.syncTimeout) {
      clearTimeout(mgr.syncTimeout);
      mgr.syncTimeout = null;
    }

    const runSync = () => _sendEncryptedTriageRequest(mgr, currentSeq, syncStatusEl);
    if (immediate) {
      runSync();
    } else {
      mgr.syncTimeout = setTimeout(runSync, 200);
    }
  }

  function flushPendingOnPagehide(mgr) {
    if (!mgr?.syncTimeout || !mgr.allowServerSync || mgr._e2eeLocked || !mgr.gameId || !mgr.playerId || !mgr.playerToken) {
      return;
    }
    clearTimeout(mgr.syncTimeout);
    mgr.syncTimeout = null;
    const e2eeKey = _getActiveE2eeKey(mgr);
    if (!e2eeKey || !window.cutoverCrypto?.isSupported?.() || typeof window.cutoverCrypto?.encrypt !== "function") {
      return;
    }
    const payload = buildTriagePayload(mgr);
    const url = `/api/games/${encodeURIComponent(mgr.gameId)}/player/triage`;
    const headers = {
      "Content-Type": "application/json",
      "X-Player-Token": mgr.playerToken
    };
    const aadStr = `${mgr.gameId}:${mgr.playerId}`;
    window.cutoverCrypto.encrypt(payload, e2eeKey, aadStr)
      .then(enc => fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(_buildEncryptedTriageBody(mgr, enc)),
        keepalive: true
      }))
      .catch(() => { /* Never fall back to plaintext on E2EE failure */ });
  }

  let _triagePagehideBound = false;
  let _triageNetworkBound = false;

  function _bindPagehideSync() {
    if (_triagePagehideBound) return;
    _triagePagehideBound = true;
    window.addEventListener("pagehide", () => flushPendingOnPagehide(window.dnd));
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") flushPendingOnPagehide(window.dnd);
      });
    }
  }

  function _bindNetworkSync() {
    if (_triageNetworkBound || typeof window.addEventListener !== "function") return;
    _triageNetworkBound = true;
    window.addEventListener("offline", () => {
      const mgr = window.dnd;
      if (!mgr?.allowServerSync) return;
      const syncEl = document.getElementById("player-sync-status");
      if (syncEl) handleSyncOffline(syncEl, null, mgr);
    });
    window.addEventListener("online", () => {
      if (_pendingSyncInstance?._pendingSyncRetry) {
        const inst = _pendingSyncInstance;
        _pendingSyncInstance = null;
        inst._pendingSyncRetry = false;
        inst.syncToServer?.(true);
      }
      const mgr = window.dnd;
      if (mgr?.allowServerSync && mgr.gameId && mgr.playerToken) {
        mgr._pendingSyncRetry = false;
        mgr.syncToServer(true);
      }
    });
  }

  function bindGlobalStorageListeners() {
    if (typeof window === "undefined") return;
    _bindPagehideSync();
    _bindNetworkSync();
  }

  function calculateNextCustomCardId(allCards, baseId) {
    if (!Number.isSafeInteger(baseId) || baseId < 0) return null;
    const allUsedSet = new Set((allCards || []).map(c => {
      const id = Number(c.id);
      return Number.isSafeInteger(id) ? String(id) : String(c.id);
    }));
    for (let id = baseId + 1; id < baseId + 100; id++) {
      if (!allUsedSet.has(String(id))) return id;
    }
    return null;
  }

  function buildCustomThreatCard(cardData, nextId, playerName) {
    const defCat = window.i18n.t("common_general_category");
    const catObj = (window.utils?.getCategoryNameObject)
      ? window.utils.getCategoryNameObject(cardData.category_name || cardData.category)
      : window.utils.buildSupportedLanguageMap(cardData.category || defCat);
    const titleObj = typeof cardData.title === "object"
      ? cardData.title
      : window.utils.buildSupportedLanguageMap(cardData.title);
    const descObj = typeof cardData.description === "object"
      ? cardData.description
      : window.utils.buildSupportedLanguageMap(cardData.description || "");

    return {
      id: nextId,
      title: titleObj,
      category: cardData.category || defCat,
      category_name: cardData.category_name || catObj,
      description: descObj,
      image_url: window.utils.sanitizeImageUrl(cardData.image_url),
      is_custom: true,
      created_by: playerName || window.i18n.t("common_player_label")
    };
  }

  function _getBucketLocalizedName(bName, lang) {
    return window.utils.getLocalizedText(bName, lang, String(bName || ""));
  }

  function _mapExportCardItem(mgr, cardMap, id, bId, bNameObj) {
    const c = cardMap[id];
    return {
      id,
      bucket_id: bId,
      bucket_name: bNameObj,
      title: c ? c.title : window.i18n.t("card_number_label", { id }),
      category: c ? c.category : window.i18n.t("common_general_category"),
      category_name: c ? c.category_name : undefined,
      description: c ? c.description : "",
      is_custom: Boolean(c && (c.is_custom || c.custom)),
      created_by: c?.created_by || undefined,
      handled: mgr.isCardHandled(id),
      notes: mgr.getCardNotes(id)
    };
  }

  function buildTriageExportPackage(mgr) {
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const result = {
      game_id: mgr.gameId,
      game_name: mgr.gameName || window.facilitator?.getData?.()?.game_name || undefined,
      player_name: mgr.playerName,
      player_index: mgr.playerIndex ?? undefined,
      player_id: mgr.playerId || undefined,
      group_name: mgr.groupName,
      exported_at: new Date().toISOString(),
      buckets: mgr.buckets.map(b => _getBucketLocalizedName(b.name, lang)),
      bucket_defs: mgr.buckets,
      cards: mgr.allCards,
      custom_cards: mgr.customCards || [],
      notes: mgr.cardNotes || {},
      triage: {},
      stats: {
        total_cards: mgr.allCards.length,
        handled_cards: mgr.allCards.filter(c => mgr.isCardHandled(c.id)).length
      }
    };

    const cardMap = Object.fromEntries(mgr.allCards.map(c => [c.id, c]));
    mgr.buckets.forEach(b => {
      const bName = _getBucketLocalizedName(b.name, lang);
      const bIds = mgr.bucketOrders[b.id] || [];
      result.triage[bName] = bIds.map(id => _mapExportCardItem(mgr, cardMap, id, b.id, b.name));
    });

    const handIds = mgr.bucketOrders.hand || [];
    result.triage.unassigned = handIds.map(id => _mapExportCardItem(mgr, cardMap, id, "unassigned", "unassigned"));
    return result;
  }

  function exportTriageData(mgr, format = "json") {
    const result = buildTriageExportPackage(mgr);
    if (format === "raw_object") {
      return result;
    }
    if (format === "markdown") {
      mgr.exportMarkdownReport();
      return;
    }
    mgr.recordExport();
    if (window.exporters?.exportJson) {
      const safeName = `cutover_export_${(mgr.playerName || "player").replace(/\W/g, "_")}_${mgr.gameId}.json`;
      window.exporters.exportJson(result, safeName, mgr.getStorageKey());
    }
  }

  window.dndStorage = {
    get RETENTION_MS() { return _getRetentionMs(); },
    renderPlayerSyncPill,
    renderSyncStatusSaving,
    clearExpiredLocalSession,
    registerCustomDeckCards,
    handleSyncForbidden,
    handleSyncSuccess,
    handleSyncOffline,
    _handleSyncExpired,
    saveLocalTriageSnapshot,
    clearLocalTriageStorage,
    syncTriageToServer,
    bindGlobalStorageListeners,
    calculateNextCustomCardId,
    buildCustomThreatCard,
    exportTriageData
  };
})(window);
