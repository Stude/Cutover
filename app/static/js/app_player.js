/**
 * Player Workspace Loader, Sandbox Demo, Avatar Picker & Filter Bar Module for Cutover.
 * Part of Cutover Application Controller Suite.
 */

(function (window) {
  "use strict";

  let _activePlayerAvatarCtx = null;
  let _currentGameDeckCards = null;

  function _setupPlayerAvatarContext(data, gameId, playerToken) {
    const pAvatar = (window.avatars?.getForPlayer)
      ? window.avatars.getForPlayer(playerToken || data.player_id, data.avatar)
      : null;

    const effectiveGameId = data.game_id || gameId;
    const playerId = data.player_id || "player";
    let currentAvatarId = data.avatar || (pAvatar ? pAvatar.id : "fenrir");
    const avatarKey = `cutover_avatar_${effectiveGameId}_${playerId}`;
    const savedLocal = window.utils?.storage?.get
      ? window.utils.storage.get(avatarKey)
      : null;
    if (savedLocal && window.avatars?.get(savedLocal)) {
      currentAvatarId = savedLocal;
    }

    _activePlayerAvatarCtx = {
      gameId,
      effectiveGameId,
      playerId,
      playerToken,
      allowServerSync: data.allow_server_sync === true,
      currentAvatarId
    };
    updateActivePlayerAvatarUI(currentAvatarId);
    return effectiveGameId;
  }

  function _initPlayerWorkspace(data, effectiveGameId, playerToken, e2eeLocked = false) {
    if (Array.isArray(data.deck_cards) && data.deck_cards.length > 0) {
      _currentGameDeckCards = data.deck_cards;
      if (window.cardComponent?.registerCards) window.cardComponent.registerCards(data.deck_cards);
    }

    if (data.cards && window.cardComponent?.registerCards) {
      window.cardComponent.registerCards(data.cards);
    }

    renderCategoryFilterPills(data.cards || []);

    if (window.timer?.initGameTimer) {
      window.timer.initGameTimer(effectiveGameId, false);
    }
    if (data.timer_state && window.timer?.applyServerTimerState) {
      window.timer.applyServerTimerState(data.timer_state, data.server_time);
    }

    if (window.dnd) {
      window.dnd.playerIndex = data.player_index || null;
      window.dnd.playerId = data.player_id || "";
    }

    window.dnd.init(
      effectiveGameId,
      playerToken,
      data.cards || [],
      data.buckets || [],
      data.player_name || "",
      data.group_name || "",
      {
        serverTriageState: data.triage_state || null,
        allowServerSync: data.allow_server_sync === true,
        e2eeLocked
      }
    );
  }

  function _clearFacilitatorSessionCredentials(gameId) {
    window.utils?.storage?.removeSession("master_token_" + gameId);
    window.utils?.storage?.removeSession("last_active_facilitator_game_id");
  }

  function _clearPlayerSessionCredentials(gameId, effectiveGameId) {
    const ids = new Set([gameId, effectiveGameId].filter(Boolean));
    ids.forEach((id) => {
      window.utils?.storage?.removeSession("player_token_" + id);
      window.cutoverCrypto?.clearKey?.(id);
    });
    const lastActive = window.utils?.storage?.getSession("last_active_game_id");
    if (lastActive && ids.has(lastActive)) {
      window.utils?.storage?.removeSession("last_active_game_id");
      window.utils?.storage?.removeSession("last_active_player_hash");
    }
  }

  function handlePlayerViewNotFound(customMsg = null) {
    window.timer?.stopGameTimerSync?.();
    window.utils?.showToast?.(
      customMsg || window.i18n.t("player_cards_not_found_err"),
      "error"
    );
    if (window.history?.replaceState) {
      window.history.replaceState(null, "", "/#home");
    } else {
      window.location.hash = "#home";
    }
    if (window.app?.showView) window.app.showView("home");
  }

  function _renderPlayerInfoHeaders(data) {
    const nameEl = document.getElementById("player-name-display");
    const groupEl = document.getElementById("player-group-display");
    if (nameEl) nameEl.textContent = data.player_name || window.i18n.t("common_player_label");
    if (groupEl) groupEl.textContent = data.group_name || "-";
  }

  const _PERMANENT_PLAYER_LOAD_ERROR_STATUSES = new Set([400, 401, 403, 404]);

  async function _handlePlayerLoadError(resp, gameId) {
    const errData = await resp.json().catch(() => ({}));
    const msg = window.utils?.getApiErrorMessage
      ? window.utils.getApiErrorMessage(errData, resp.status)
      : window.i18n.t("player_cards_not_found_err");
    if (_PERMANENT_PLAYER_LOAD_ERROR_STATUSES.has(resp.status)) {
      _clearPlayerSessionCredentials(gameId, gameId);
    }
    handlePlayerViewNotFound(msg);
  }

  async function _resolvePlayerTriageE2ee(data, effectiveGameId, gameId, e2eeKey) {
    const cryptoSupported = Boolean(window.cutoverCrypto?.isSupported?.());
    if (data.allow_server_sync !== true) {
      data.triage_state = null;
      return { e2eeLocked: false, cryptoSupported };
    }
    const activeKey = e2eeKey || window.cutoverCrypto?.getKey?.(effectiveGameId) || window.cutoverCrypto?.getKey?.(gameId);
    if (!cryptoSupported || !data.player_id) {
      data.triage_state = null;
      return { e2eeLocked: true, cryptoSupported };
    }
    if (data.triage_state?.e2ee) {
      const aadStr = `${effectiveGameId}:${data.player_id}`;
      if (activeKey && window.cutoverCrypto?.decrypt) {
        try {
          data.triage_state = await window.cutoverCrypto.decrypt(data.triage_state, activeKey, aadStr);
          return { e2eeLocked: false, cryptoSupported };
        } catch (decErr) {
          console.warn("Failed to decrypt server triage state:", decErr);
        }
      }
      data.triage_state = null;
      return { e2eeLocked: true, cryptoSupported };
    }
    const hasPlaintextState = data.triage_state && typeof data.triage_state === "object" && Object.keys(data.triage_state).length > 0;
    if (hasPlaintextState) {
      console.warn("Security warning: rejected unencrypted server triage state in E2EE mode.");
      data.triage_state = null;
      return { e2eeLocked: true, cryptoSupported };
    }
    if (!activeKey) {
      return { e2eeLocked: true, cryptoSupported };
    }
    return { e2eeLocked: false, cryptoSupported };
  }

  async function loadPlayerView(gameId, playerToken, e2eeKey = null) {
    _clearFacilitatorSessionCredentials(gameId);
    if (e2eeKey && window.cutoverCrypto?.setKey) {
      window.cutoverCrypto.setKey(gameId, e2eeKey);
    }

    try {
      const resp = await fetch(`/api/games/${encodeURIComponent(gameId)}/player`, {
        headers: {
          "X-Player-Token": playerToken
        }
      });
      if (!resp.ok) {
        await _handlePlayerLoadError(resp, gameId);
        return;
      }
      const data = await resp.json();
      const effectiveGameId = data.game_id || gameId;
      const { e2eeLocked, cryptoSupported } = await _resolvePlayerTriageE2ee(data, effectiveGameId, gameId, e2eeKey);
      if (e2eeLocked) {
        const lockMsg = window.i18n.t(
          !cryptoSupported ? "e2ee_https_required_player" : "e2ee_key_missing_or_invalid"
        );
        _clearPlayerSessionCredentials(gameId, effectiveGameId);
        handlePlayerViewNotFound(lockMsg);
        return;
      }

      _renderPlayerInfoHeaders(data);
      _setupPlayerAvatarContext(data, gameId, playerToken);
      _initPlayerWorkspace(data, effectiveGameId, playerToken, false);
      window.app?.showView?.("player");
    } catch (err) {
      console.error("Player view load error:", err);
      handlePlayerViewNotFound(window.i18n.t("player_network_error_err"));
    }
  }

  let _sandboxDemoConfig = { fallback_cards: [], buckets: [] };

  function setSandboxDemoConfig(demoCfg) {
    if (!demoCfg || typeof demoCfg !== "object") return;
    _sandboxDemoConfig = {
      fallback_cards: Array.isArray(demoCfg.fallback_cards) ? demoCfg.fallback_cards : [],
      buckets: Array.isArray(demoCfg.buckets) ? demoCfg.buckets : []
    };
  }

  function _getSandboxFallbackCards() {
    return Array.isArray(_sandboxDemoConfig.fallback_cards)
      ? _sandboxDemoConfig.fallback_cards.map(c => ({ ...c }))
      : [];
  }

  function _buildSandboxDemoBuckets(lang) {
    const source = Array.isArray(_sandboxDemoConfig.buckets) && _sandboxDemoConfig.buckets.length > 0
      ? _sandboxDemoConfig.buckets
      : (window.utils?.DEFAULT_WORKSHOP_BUCKETS || []);
    return source.map(d => {
      const nameSource = (d.name && typeof d.name === "object") ? d.name : d;
      const localized = window.utils.getLocalizedText(nameSource, lang, d.id || "");
      return {
        ...d,
        name: localized
      };
    });
  }

  function _resolveSandboxDemoCards(loaded) {
    if (!Array.isArray(loaded) || loaded.length === 0) {
      return _getSandboxFallbackCards();
    }
    if (typeof window.utils?.inspectDeckLanguages === "function") {
      const langSummary = window.utils.inspectDeckLanguages(loaded);
      if (!langSummary.isCompatible) {
        return _getSandboxFallbackCards();
      }
    }
    return loaded.slice(0, 8);
  }

  async function startSandboxDemo() {
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const loaded = window.appModals?.populateLookupCache
      ? await window.appModals.populateLookupCache()
      : [];
    const sampleCards = _resolveSandboxDemoCards(loaded);
    const demoData = {
      game_id: "sandbox_demo",
      player_id: "sandbox_demo",
      game_name: window.i18n.t("player_sandbox_game_name"),
      player_name: window.i18n.t("player_sandbox_player_name"),
      group_name: window.i18n.t("player_sandbox_group_name"),
      avatar: "anubis",
      allow_server_sync: false,
      cards: sampleCards,
      buckets: _buildSandboxDemoBuckets(lang)
    };

    _setupPlayerAvatarContext(demoData, "sandbox_demo", "demo_token");
    _renderPlayerInfoHeaders(demoData);
    _initPlayerWorkspace(demoData, "sandbox_demo", "demo_token");
    window.app?.showView?.("player");
    if (window.location.hash !== "#sandbox") {
      window.app?.setSuppressNextHashChange?.(true);
      window.location.hash = "#sandbox";
    }
    window.utils?.showToast?.(window.i18n.t("player_sandbox_loaded_toast"), "info");
  }

  function updateActivePlayerAvatarUI(avId) {
    const avatarBadgeEl = document.getElementById("player-avatar-badge");
    const avObj = window.avatars ? window.avatars.get(avId) : null;
    if (!avObj) return;
    if (_activePlayerAvatarCtx) _activePlayerAvatarCtx.currentAvatarId = avId;
    const langKey = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const loc = (obj, l) => window.utils.getLocalizedText(obj, l, "");
    const aName = loc(avObj.name, langKey);
    const aTitle = loc(avObj.title, langKey);
    const aMyth = loc(avObj.mythology, langKey);
    const aDesc = loc(avObj.description, langKey);
    const clickHint = window.i18n.t("avatar_click_hint");
    if (avatarBadgeEl) {
      const esc = window.utils?.escapeHtml || ((s) => String(s ?? ""));
      avatarBadgeEl.innerHTML = `<img src="${esc(window.avatars.getUrl(avObj.id))}" alt="${esc(aName)}" class="avatar-svg-img" width="40" height="40" decoding="async">`;
      avatarBadgeEl.title = aDesc
        ? `${avObj.symbol} ${aName} – ${aTitle} (${aMyth})\n${aDesc} • ${clickHint}`
        : `${avObj.symbol} ${aName} – ${aTitle} (${aMyth}) • ${clickHint}`;
      avatarBadgeEl.setAttribute("aria-label", `${aName} — ${clickHint}`);
      avatarBadgeEl.style.cursor = "pointer";
    }
  }

  async function _syncPlayerAvatarToServer(ctx, newAvId) {
    if (!ctx.allowServerSync) return;
    try {
      await fetch(`/api/games/${encodeURIComponent(ctx.effectiveGameId)}/player/avatar`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Player-Token": ctx.playerToken
        },
        body: JSON.stringify({ avatar: newAvId })
      });
    } catch (_) {}
  }

  function _showAvatarChangedToast(newAvId) {
    if (!window.utils?.showToast) return;
    const av = window.avatars.get(newAvId);
    const langKey = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const name = window.utils.getLocalizedText(av.name, langKey, "");
    window.utils.showToast(window.i18n.t("avatar_changed_toast", { name }), "success");
  }

  function openAvatarModal() {
    if (!_activePlayerAvatarCtx || !window.avatars?.openPicker) return;
    const ctx = _activePlayerAvatarCtx;
    window.avatars.openPicker(ctx.currentAvatarId, async (newAvId) => {
      updateActivePlayerAvatarUI(newAvId);
      const avatarKey = `cutover_avatar_${ctx.effectiveGameId}_${ctx.playerId || "player"}`;
      const ttlMs = window.utils?.RETENTION_MS;
      if (window.utils?.storage?.set) {
        window.utils.storage.set(avatarKey, newAvId, ttlMs);
      }
      await _syncPlayerAvatarToServer(ctx, newAvId);
      _showAvatarChangedToast(newAvId);
    });
  }

  function _buildCategoryFilterEntry(c, lang) {
    const catDisplayName = window.utils?.resolveCardCategoryLabel
      ? window.utils.resolveCardCategoryLabel(c, lang, String(c.category))
      : String(c.category);
    const meta = window.utils?.getCardMeta ? window.utils.getCardMeta(c.category) : { icon: "" };
    return { name: catDisplayName, count: 0, icon: meta.icon || "" };
  }

  function _buildCategoryFilterMap(allCards, lang) {
    const catMap = new Map();
    for (const c of allCards) {
      if (!c.category) continue;
      if (!catMap.has(c.category)) {
        catMap.set(c.category, _buildCategoryFilterEntry(c, lang));
      }
      catMap.get(c.category).count++;
    }
    return catMap;
  }

  function _buildCategoryFilterOptionsHtml(catMap, totalCount, esc) {
    const allLabel = `${window.i18n.t("common_filter_all")} (${totalCount})`;
    let html = `<option value="ALL">${esc(allLabel)}</option>`;
    for (const [catKey, info] of catMap.entries()) {
      const iconPrefix = info.icon ? `${esc(info.icon)} ` : "";
      html += `<option value="${esc(catKey)}">${iconPrefix}${esc(info.name)} (${info.count})</option>`;
    }
    return html;
  }

  function renderCategoryFilterPills(cards) {
    const select = document.getElementById("category-filter-select");
    if (!select) return;

    const esc = window.utils?.escapeHtml || (s => s);
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const allCards = cards || window.dnd?.allCards || [];
    const catMap = _buildCategoryFilterMap(allCards, lang);

    const currentVal = select.value || window.dnd?.selectedCategory || "ALL";
    select.innerHTML = _buildCategoryFilterOptionsHtml(catMap, allCards.length, esc);
    select.value = (currentVal && (currentVal === "ALL" || catMap.has(currentVal))) ? currentVal : "ALL";
  }

  function setPlayerCatFilter(cat) {
    const select = document.getElementById("category-filter-select");
    if (select && select.value !== cat) {
      select.value = cat;
    }
    if (window.dnd) window.dnd.setCategoryFilter(cat);
  }

  function setPlayerStatusFilter(status, btn) {
    document.querySelectorAll(".filter-status-btn").forEach(b => {
      b.classList.remove("active");
      b.setAttribute("aria-pressed", "false");
    });
    if (btn) {
      btn.classList.add("active");
      btn.setAttribute("aria-pressed", "true");
    }
    if (window.dnd) window.dnd.setStatusFilter(status);
  }

  window.appPlayer = {
    setSandboxDemoConfig,
    loadPlayerView,
    startSandboxDemo,
    handlePlayerViewNotFound,
    updateActivePlayerAvatarUI,
    getActiveAvatarId: () => _activePlayerAvatarCtx?.currentAvatarId || null,
    getCurrentGameDeckCards: () => _currentGameDeckCards,
    setCurrentGameDeckCards: (cards) => { _currentGameDeckCards = cards; },
    clearActiveContext: () => {
      _activePlayerAvatarCtx = null;
      _currentGameDeckCards = null;
    },
    openAvatarModal,
    renderCategoryFilterPills,
    setPlayerCatFilter,
    setPlayerStatusFilter
  };
})(window);
