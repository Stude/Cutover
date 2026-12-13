/**
 * Facilitator Authentication, Locking, GDPR Deletion & Polling Module for Cutover.
 * Part of Cutover Facilitator Suite.
 */

(function (window) {
  "use strict";

  window.facilitator = window.facilitator || {};

  let facilitatorPollingTimer = null;
  let _inFlightFacLoad = null;

  function _getSession(key) {
    return window.utils?.storage?.getSession(key) ?? null;
  }

  function _setSession(key, val) {
    window.utils?.storage?.setSession(key, val);
  }

  function _removeSession(key) {
    window.utils?.storage?.removeSession(key);
  }

  function _getLocal(key) {
    return window.utils?.storage?.get(key) ?? null;
  }

  function _removeLocal(key) {
    window.utils?.storage?.remove(key);
  }

  async function loadFacilitatorView(gameId) {
    if (_inFlightFacLoad && _inFlightFacLoad.gameId === gameId) {
      return _inFlightFacLoad.promise;
    }
    const promise = (async () => {
      try {
        if (window.facilitator.setCurrentGameId) {
          window.facilitator.setCurrentGameId(gameId);
        }
        if (window.facilitator.setCurrentData) {
          window.facilitator.setCurrentData(null);
        }

        // Clear previous dashboard DOM containers before authentication to prevent data leakage
        const kpis = document.getElementById("fac-summary-kpis");
        if (kpis) kpis.innerHTML = "";
        const links = document.getElementById("fac-player-links-list");
        if (links) links.innerHTML = "";
        const threats = document.getElementById("fac-master-threats-container");
        if (threats) threats.innerHTML = "";

        const masterToken = _getSession("master_token_" + gameId);

        if (!masterToken) {
          openUnlockModal(gameId);
          return;
        }

        await fetchFacilitatorData(masterToken);
      } finally {
        if (_inFlightFacLoad && _inFlightFacLoad.gameId === gameId) {
          _inFlightFacLoad = null;
        }
      }
    })();
    _inFlightFacLoad = { gameId, promise };
    return promise;
  }

  function openUnlockModal(gameId) {
    const modal = document.getElementById("unlock-modal-overlay");
    const hiddenInput = document.getElementById("unlock-game-id-hidden");
    const group = document.getElementById("unlock-game-id-group");
    const idInput = document.getElementById("unlock-game-id-input");
    const pwInput = document.getElementById("unlock-password-input");

    const effectiveId = gameId || (window.facilitator.getGameId ? window.facilitator.getGameId() : "") || "";
    if (hiddenInput) hiddenInput.value = effectiveId;

    if (group) group.style.display = "block";
    if (effectiveId) {
      if (idInput) idInput.value = effectiveId;
    } else {
      const lastId = _getSession("last_active_facilitator_game_id") || "";
      if (idInput) idInput.value = lastId;
    }

    if (modal) {
      window.utils.openDialog(modal);
    }

    if (!effectiveId && idInput && !idInput.value) {
      idInput.focus();
    } else if (pwInput) {
      pwInput.value = "";
      pwInput.focus();
    }
  }

  function closeUnlockModal() {
    window.utils?.clearPasswordInput?.("unlock-password-input");
    const modal = document.getElementById("unlock-modal-overlay");
    if (modal) {
      window.utils.closeDialog(modal);
    }
  }

  function cancelUnlockModal() {
    closeUnlockModal();
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    if (!curData) {
      if (window.location.pathname?.startsWith("/game/") && window.history?.replaceState) {
        window.history.replaceState(null, "", "/#home");
      } else {
        window.location.hash = "#home";
      }
      if (window.app?.showView) window.app.showView("home");
    }
  }

  function _clearFacilitatorLockSession(gameId) {
    if (gameId) {
      _removeSession("master_token_" + gameId);
      _removeSession("cutover_fac_name_" + gameId);
      _removeLocal("cutover_fac_name_" + gameId);
    }
    _removeLocal("cutover_facilitator_name");
    if (window.cutoverCrypto && typeof window.cutoverCrypto.clearAllKeys === "function") {
      window.cutoverCrypto.clearAllKeys();
    }
    _removeSession("last_active_facilitator_game_id");
    const lastActive = _getSession("last_active_game_id");
    if (lastActive && (!gameId || lastActive === gameId)) {
      _removeSession("last_active_game_id");
    }
  }

  function _clearFacilitatorDashboardDom() {
    [
      "fac-threat-rows",
      "fac-player-links-list",
      "fac-master-threats-container",
      "fac-summary-kpis",
      "fac-risk-summary-container"
    ].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = "";
    });
    const facNameInput = document.getElementById("fac-name-input");
    if (facNameInput) facNameInput.value = "";
    const recoveryBanner = document.getElementById("fac-e2ee-recovery-banner");
    if (recoveryBanner) {
      recoveryBanner.style.display = "none";
      recoveryBanner.innerHTML = "";
    }
    const gameName = document.getElementById("fac-game-name");
    if (gameName) gameName.textContent = "";
    const gameIdText = document.getElementById("fac-game-id-text");
    if (gameIdText) gameIdText.textContent = "";
    window.utils?.clearPasswordInput?.("unlock-password-input");
  }

  function _redirectHomeAfterLock(opts = {}) {
    if (!opts.silent && window.utils?.showToast) {
      window.utils.showToast(window.i18n.t("fac_dashboard_locked"), "info");
    }
    if (opts.skipRedirect) return;
    if (window.location.pathname?.startsWith("/game/") && window.history?.replaceState) {
      window.history.replaceState(null, "", "/#home");
    } else {
      window.location.hash = "#home";
    }
    if (window.app?.showView) window.app.showView("home");
  }

  function lockFacilitatorDashboard(opts = {}) {
    const gameId = window.facilitator.getGameId ? window.facilitator.getGameId() : null;
    _clearFacilitatorLockSession(gameId);
    window.facilitator.setCurrentData?.(null);
    window.facilitator.setCurrentGameId?.(null);
    window.facilitator.invalidateShowcaseCache?.();
    stopFacilitatorPolling();
    _clearFacilitatorDashboardDom();
    _lastDashboardEtag = null;
    _redirectHomeAfterLock(opts);
  }

  async function promptDeleteGameServer() {
    const gameId = window.facilitator.getGameId ? window.facilitator.getGameId() : null;
    if (!gameId) return;

    const title = window.i18n.t("fac_delete_game_server_confirm_title");
    const desc = window.i18n.t("fac_delete_game_server_confirm_desc");

    const confirmed = window.utils?.showAppConfirm
      ? await window.utils.showAppConfirm(title, desc)
      : window.confirm(`${title}\n\n${desc}`);

    if (confirmed) {
      executeDeleteGameFromServer(gameId);
    }
  }

  function _clearGameStorageKeys(gameId) {
    _removeSession("master_token_" + gameId);
    _removeSession("last_active_facilitator_game_id");
    if (_getSession("last_active_game_id") === gameId) {
      _removeSession("last_active_game_id");
    }
    if (window.cutoverCrypto?.clearKey) {
      window.cutoverCrypto.clearKey(gameId);
    }
    _removeLocal("cutover_fac_exported_" + gameId);
    _removeLocal("cutover_fac_modified_" + gameId);
    _removeLocal("cutover_fac_local_state_" + gameId);
    _removeLocal("cutover_offline_fac_custom_cards_" + gameId);
    _removeLocal("cutover_offline_fac_notes_" + gameId);
    _removeSession("cutover_fac_name_" + gameId);
    _removeLocal("cutover_fac_name_" + gameId);
    _removeLocal("cutover_facilitator_name");
  }

  function _clearDashboardContainers() {
    _clearFacilitatorDashboardDom();
    window.facilitator.invalidateShowcaseCache?.();
  }

  function _finalizeServerGameDeletion(gameId) {
    _clearGameStorageKeys(gameId);
    stopFacilitatorPolling();
    window.timer?.stopGameTimerSync?.();
    _clearDashboardContainers();

    window.facilitator.setCurrentData?.(null);
    window.facilitator.setCurrentGameId?.(null);

    const successMsg = window.i18n.t("fac_delete_game_server_success_toast");
    window.utils?.showToast?.(successMsg, "success");

    if (window.app?.navigateTo) {
      window.app.navigateTo("#home");
    } else {
      window.location.hash = "#home";
    }
  }

  async function _handleDeleteGameFailure(res) {
    const errData = await res.json().catch(() => ({}));
    const errMsg = window.utils?.getApiErrorMessage
      ? window.utils.getApiErrorMessage(errData, res.status)
      : (errData.error || window.i18n.t("fac_delete_game_server_error_toast"));
    window.utils?.showToast?.(errMsg, "error");
  }

  async function executeDeleteGameFromServer(gameId) {
    const token = _getSession("master_token_" + gameId) || "";
    const headers = { "Content-Type": "application/json" };
    if (token) headers["X-Master-Token"] = token;

    try {
      const res = await fetch(`/api/games/${encodeURIComponent(gameId)}/delete`, {
        method: "POST",
        headers,
        body: JSON.stringify({ master_token: token })
      });
      if (res.ok) {
        _finalizeServerGameDeletion(gameId);
      } else {
        await _handleDeleteGameFailure(res);
      }
    } catch (err) {
      window.utils?.showToast?.(window.i18n.t("error_network_message", { error: err.message }), "error");
    }
  }

  function _getUnlockGameId() {
    const idInput = document.getElementById("unlock-game-id-input");
    const hiddenInput = document.getElementById("unlock-game-id-hidden");
    if (idInput?.value?.trim()) return idInput.value.trim();
    if (hiddenInput?.value?.trim()) return hiddenInput.value.trim();
    return (window.facilitator.getGameId ? window.facilitator.getGameId() : "") || "";
  }

  const UNLOCK_ERROR_CONFIG = {
    401: { key: "unlock_err_invalid_password_toast", type: "error" },
    404: { key: "unlock_err_not_found_toast", type: "error" },
    429: { key: "unlock_err_rate_limit_toast", type: "warning" }
  };

  function _handleUnlockError(status) {
    const cfg = UNLOCK_ERROR_CONFIG[status] || { key: "unlock_err_failed_toast", type: "error" };
    window.utils?.showToast(window.i18n.t(cfg.key), cfg.type);
  }

  function _applyUnlockSuccess(data, gameId) {
    if (window.facilitator.setCurrentData) window.facilitator.setCurrentData(data);
    if (data.master_token) {
      _setSession("master_token_" + gameId, data.master_token);
    }
    _setSession("last_active_game_id", gameId);
    _setSession("last_active_facilitator_game_id", gameId);
    closeUnlockModal();
    if (window.app?.showView) window.app.showView("facilitator");
    const targetHash = "#facilitator:" + gameId;
    if (window.location.hash !== targetHash) {
      window.app?.setSuppressNextHashChange?.(true);
      window.location.hash = targetHash;
    }
    if (window.facilitator.renderFacilitatorDashboard) {
      window.facilitator.renderFacilitatorDashboard(data);
    }
    startFacilitatorPolling();
  }

  function _validateUnlockGameId(gameId) {
    if (gameId) return true;
    window.utils?.showToast?.(window.i18n.t("unlock_enter_game_id_toast"), "warning");
    document.getElementById("unlock-game-id-input")?.focus();
    return false;
  }

  async function _handleUnlockResponseError(resp, input) {
    const errData = (typeof resp?.json === "function") ? await resp.json().catch(() => ({})) : {};
    if (errData?.error_code && window.utils?.getApiErrorMessage) {
      const toastType = resp.status === 429 ? "warning" : "error";
      window.utils?.showToast?.(window.utils.getApiErrorMessage(errData, resp.status), toastType);
    } else {
      _handleUnlockError(resp.status);
    }
    if (input) {
      input.value = "";
      input.focus();
    }
  }

  async function submitUnlockGame() {
    const gameId = _getUnlockGameId();

    if (!_validateUnlockGameId(gameId)) return;

    const input = document.getElementById("unlock-password-input");
    const pw = input ? input.value.trim() : "";
    if (!pw) {
      input?.focus();
      return;
    }

    if (window.facilitator.setCurrentGameId) window.facilitator.setCurrentGameId(gameId);
    try {
      const resp = await fetch("/api/games/" + encodeURIComponent(gameId) + "/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pw })
      });
      if (!resp.ok) {
        await _handleUnlockResponseError(resp, input);
        return;
      }
      const data = await resp.json();
      await _decryptFacilitatorPlayerProgress(data, gameId);
      _applyUnlockSuccess(data, gameId);
    } catch (err) {
      console.error("Unlock error:", err);
      window.utils?.showToast(window.i18n.t("unlock_network_error_toast"), "error");
    }
  }

  async function _decryptSinglePlayerState(p, gameId, key, allowServerSync) {
    if (allowServerSync !== true) {
      if (p?.triage_state && typeof p.triage_state === "object" && Object.keys(p.triage_state).length > 0) {
        p.triage_state = {};
      }
      return { undecrypted: false, plaintextRejected: false };
    }
    if (p?.triage_state?.e2ee === true) {
      if (!key || !p.player_id || !window.cutoverCrypto?.derivePlayerKey || !window.cutoverCrypto?.decrypt) {
        return { undecrypted: true, plaintextRejected: false };
      }
      const aadStr = `${gameId}:${p.player_id}`;
      try {
        const decryptKey = await window.cutoverCrypto.derivePlayerKey(key, gameId, p.player_id);
        p.triage_state = await window.cutoverCrypto.decrypt(p.triage_state, decryptKey, aadStr);
        return { undecrypted: false, plaintextRejected: false };
      } catch (decErr) {
        console.warn("Facilitator failed to decrypt player triage:", decErr);
        return { undecrypted: true, plaintextRejected: false };
      }
    }
    if (
      p?.triage_state &&
      typeof p.triage_state === "object" &&
      Object.keys(p.triage_state).length > 0
    ) {
      console.warn("Security warning: rejected unencrypted server triage payload for player", p.player_id || p.player_name);
      p.triage_state = { _plaintextRejected: true };
      return { undecrypted: false, plaintextRejected: true };
    }
    return { undecrypted: false, plaintextRejected: false };
  }

  function _getPlayerIndex(data, player) {
    const link = (data.player_links || []).find(candidate => (
      player.player_id && candidate.player_id
        ? player.player_id === candidate.player_id
        : player.player_name && candidate.player_name === player.player_name
    ));
    const playerIndex = Number(player.player_index ?? link?.player_index);
    return Number.isSafeInteger(playerIndex) && playerIndex > 0 ? playerIndex : null;
  }

  function _extractPlayerCustomCards(player, playerIndex, reservedIds) {
    const stateCards = player.triage_state?.custom_cards;
    if (!Array.isArray(stateCards)) return [];

    const minId = 500 + playerIndex * 100;
    const maxId = minId + 100;
    const extracted = [];

    for (const card of stateCards) {
      const id = Number(card?.id);
      const isValidSlot = Number.isSafeInteger(id) && id > minId && id < maxId;
      if (!card || !isValidSlot || !card.title || reservedIds.has(String(id))) {
        continue;
      }
      extracted.push({
        ...card,
        id,
        image_url: window.utils?.sanitizeImageUrl?.(card.image_url),
        is_custom: true,
        created_by: player.player_name || window.i18n.t("common_player_label")
      });
      reservedIds.add(String(id));
    }
    return extracted;
  }

  function _collectPlayerCustomCards(data) {
    const reservedIds = new Set([
      ...(data.deck_cards || []),
      ...(data.master_state?.custom_cards || [])
    ].map(card => {
      const id = Number(card?.id);
      return Number.isSafeInteger(id) ? String(id) : String(card?.id);
    }));
    const playerCustomCards = [];

    for (const player of (data.player_progress || [])) {
      player.custom_card_count = 0;
      const playerIndex = _getPlayerIndex(data, player);
      if (!playerIndex) continue;

      const extracted = _extractPlayerCustomCards(player, playerIndex, reservedIds);
      playerCustomCards.push(...extracted);
      player.custom_card_count = extracted.length;
    }

    data.player_custom_cards = playerCustomCards;
    window.cardComponent?.registerCards?.(playerCustomCards);
  }

  async function _decryptFacilitatorPlayerProgress(data, gameId) {
    if (!data) return false;
    const pList = data.player_progress || [];
    let hasUndecrypted = false;
    let hasRejectedPlaintext = false;
    const key = window.cutoverCrypto?.getKey ? window.cutoverCrypto.getKey(gameId) : null;
    if (key && window.cutoverCrypto?.prederivePlayerKeys) {
      const allPlayers = [...(data.player_links || []), ...pList];
      try {
        await window.cutoverCrypto.prederivePlayerKeys(key, gameId, allPlayers);
      } catch (derivErr) {
        console.warn("Facilitator failed to prederive player subkeys:", derivErr);
      }
    }
    for (const p of pList) {
      const res = await _decryptSinglePlayerState(p, gameId, key, data.allow_server_sync);
      if (res.undecrypted) hasUndecrypted = true;
      if (res.plaintextRejected) hasRejectedPlaintext = true;
    }
    _collectPlayerCustomCards(data);
    data._hasUndecryptedE2ee = hasUndecrypted;
    data._hasRejectedPlaintext = hasRejectedPlaintext;
    if (hasRejectedPlaintext && window.utils?.showToast) {
      window.utils.showToast(window.i18n.t("fac_rejected_plaintext_toast"), "error");
    }
    return !hasUndecrypted && !hasRejectedPlaintext;
  }

  function _mergeFacilitatorLocalState(data, gameId) {
    if (data.allow_server_sync === true) return;
    try {
      const localSaved = _getLocal("cutover_fac_local_state_" + gameId);
      if (!localSaved) return;
      const parsed = typeof localSaved === "string"
        ? (window.utils?.safeJsonParse ? window.utils.safeJsonParse(localSaved, null) : JSON.parse(localSaved))
        : localSaved;
      if (!parsed || typeof parsed !== "object") return;
      data.master_state = data.master_state || {};
      if (parsed.handled) data.master_state.handled = { ...data.master_state.handled, ...parsed.handled };
      if (parsed.notes) data.master_state.notes = { ...data.master_state.notes, ...parsed.notes };
      if (parsed.custom_cards) data.master_state.custom_cards = parsed.custom_cards;
      if (parsed.facilitator_name) data.master_state.facilitator_name = parsed.facilitator_name;
    } catch (_) {
      /* Ignore local state parsing error in Zero-Knowledge mode */
    }
  }

  async function _handleFacilitatorFetchError(resp, silent, gameId) {
    if (resp.status === 404) {
      stopFacilitatorPolling();
    }
    if (!silent) {
      if (resp.status === 401 || resp.status === 403) {
        openUnlockModal(gameId);
      } else {
        const errData = (typeof resp?.json === "function") ? await resp.json().catch(() => ({})) : {};
        const msg = (errData?.error_code && window.utils?.getApiErrorMessage)
          ? window.utils.getApiErrorMessage(errData, resp.status)
          : window.i18n.t("unlock_err_not_found_toast");
        window.utils?.showToast(msg, "error");
      }
    }
  }

  let _lastDashboardEtag = null;
  let _lastDashboardGameId = null;

  function _applyFacilitatorDashboardResponse(data, gameId, silent) {
    const isDirty = window.facilitator.isMasterStateDirty ? window.facilitator.isMasterStateDirty() : false;
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    if (isDirty && curData?.master_state) {
      data.master_state = curData.master_state;
    }
    window.facilitator.setCurrentData?.(data);
    if (!silent) window.app?.showView?.("facilitator");
    _mergeFacilitatorLocalState(data, gameId);

    const lastTimerId = window.facilitator.getLastTimerInitGameId ? window.facilitator.getLastTimerInitGameId() : null;
    if (window.timer?.initGameTimer && (!silent || lastTimerId !== gameId)) {
      window.facilitator.setLastTimerInitGameId?.(gameId);
      window.timer.initGameTimer(gameId, true);
    }
    if (data.timer_state) {
      window.timer?.applyServerTimerState?.(data.timer_state, data.server_time);
    }
    window.facilitator.renderFacilitatorDashboard?.(data);
    if (!silent) startFacilitatorPolling();
  }

  async function fetchFacilitatorData(masterToken, silent = false) {
    const gameId = window.facilitator.getGameId ? window.facilitator.getGameId() : null;
    if (!gameId) return false;
    if (_lastDashboardGameId !== gameId) {
      _lastDashboardEtag = null;
      _lastDashboardGameId = gameId;
    }

    const url = `/api/games/${encodeURIComponent(gameId)}`;
    const headers = {};
    if (masterToken) headers["X-Master-Token"] = masterToken;
    if (silent && _lastDashboardEtag) headers["If-None-Match"] = _lastDashboardEtag;

    try {
      const resp = await fetch(url, { headers });
      if (resp.status === 304) return true;
      if (!resp.ok) {
        await _handleFacilitatorFetchError(resp, silent, gameId);
        return false;
      }
      const respEtag = resp.headers?.get?.("ETag");
      if (respEtag) _lastDashboardEtag = respEtag;
      const data = await resp.json();
      await _decryptFacilitatorPlayerProgress(data, gameId);
      _applyFacilitatorDashboardResponse(data, gameId, silent);
      return true;
    } catch (err) {
      if (!silent) {
        console.error("Facilitator fetch error:", err);
        window.utils?.showToast(window.i18n.t("fac_fetch_network_error"), "error");
      }
      return false;
    }
  }

  function startFacilitatorPolling() {
    stopFacilitatorPolling();
    const curData = window.facilitator.getData ? window.facilitator.getData() : null;
    const pollInterval = (curData?.allow_server_sync === false) ? 60000 : 8000;
    facilitatorPollingTimer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      if (window.app?.getActiveView && window.app.getActiveView() !== "facilitator") return;
      const gameId = window.facilitator.getGameId ? window.facilitator.getGameId() : null;
      if (!gameId) return;
      const masterToken = _getSession("master_token_" + gameId);
      if (masterToken) fetchFacilitatorData(masterToken, true);
    }, pollInterval);
  }

  function stopFacilitatorPolling() {
    if (facilitatorPollingTimer) {
      clearInterval(facilitatorPollingTimer);
      facilitatorPollingTimer = null;
    }
  }

  let _facilitatorVisibilityBound = false;
  if (typeof document !== "undefined" && !_facilitatorVisibilityBound) {
    _facilitatorVisibilityBound = true;
    document.addEventListener("visibilitychange", () => {
      const gameId = window.facilitator.getGameId ? window.facilitator.getGameId() : null;
      if (!document.hidden && gameId && (!window.app?.getActiveView || window.app.getActiveView() === "facilitator")) {
        const masterToken = _getSession("master_token_" + gameId);
        if (masterToken) {
          fetchFacilitatorData(masterToken, true);
        }
      }
    });
  }

  // Exports to window.facilitatorAuth and window.facilitator
  window.facilitatorAuth = {
    loadFacilitatorView,
    openUnlockModal,
    closeUnlockModal,
    cancelUnlockModal,
    lockFacilitatorDashboard,
    promptDeleteGameServer,
    executeDeleteGameFromServer,
    submitUnlockGame,
    fetchFacilitatorData,
    decryptPlayerProgress: _decryptFacilitatorPlayerProgress,
    startFacilitatorPolling,
    stopFacilitatorPolling
  };

  Object.assign(window.facilitator, window.facilitatorAuth);

})(window);
