/**
 * Facilitator Player Links, Host Selection & E2EE Recovery Module for Cutover.
 * Part of Cutover Facilitator Suite.
 */

(function (window) {
  "use strict";

  window.facilitator = window.facilitator || {};

  let facilitatorHostPreference = "localhost";

  function getFacilitatorOnboardingStep3(isSyncEnabled) {
    const esc = (window.utils?.escapeHtml) || (s => String(s ?? ""));
    const title = window.i18n.t(isSyncEnabled ? "fac_welcome_realtime_step3_title" : "fac_welcome_local_step3_title");
    const body = window.i18n.t(isSyncEnabled ? "fac_welcome_realtime_step3_body" : "fac_welcome_local_step3_body");
    return `3. <strong>${esc(title)}</strong> ${esc(body)}`;
  }

  function _getFacilitatorHostToggleHtml(hasLan, hostPref, loc, lanIp, copyAllBtnHtml, esc) {
    if (!hasLan) {
      return `<div class="ml-auto">${copyAllBtnHtml}</div>`;
    }
    const isPlainHttp = loc?.protocol === "http:";
    const lanTitle = window.i18n.t(
      isPlainHttp ? "fac_lan_http_title" : "fac_lan_https_title",
      { ip: lanIp }
    );
    return `
      <div class="facilitator-host-toggle-wrapper">
        <label class="facilitator-host-toggle-label">${esc(window.i18n.t("fac_link_host_label"))}</label>
        <div class="btn-group" role="group" aria-label="${esc(window.i18n.t("fac_link_host_aria"))}">
          <button type="button" class="btn btn-xs ${hostPref === "localhost" ? "btn-primary" : "btn-secondary"}"
                  data-action="set-facilitator-host-pref" data-arg="localhost"
                  aria-pressed="${hostPref === "localhost" ? "true" : "false"}"
                  title="${esc(window.i18n.t("fac_localhost_title"))}">
            ${esc(loc.hostname || "localhost")}
          </button>
          <button type="button" class="btn btn-xs btn-inline-icon ${hostPref === "lan" ? "btn-primary" : "btn-secondary"}"
                  data-action="set-facilitator-host-pref" data-arg="lan"
                  aria-pressed="${hostPref === "lan" ? "true" : "false"}"
                  title="${esc(lanTitle)}">
            ${window.icons?.svg ? window.icons.svg("wifi", 13) : ""} LAN (${esc(lanIp)})${isPlainHttp && window.icons?.svg ? " " + window.icons.svg("alert-triangle", 13) : ""}
          </button>
        </div>
        ${copyAllBtnHtml}
      </div>
    `;
  }

  function _maskPlayerLinkUrl(url) {
    if (!url || typeof url !== "string") return "";
    const marker = "#player:";
    const idx = url.indexOf(marker);
    if (idx === -1) return url;
    const prefix = url.slice(0, idx + marker.length);
    const rest = url.slice(idx + marker.length);
    const colonIdx = rest.indexOf(":");
    if (colonIdx === -1) return `${prefix}••••`;
    const gameIdPart = rest.slice(0, colonIdx);
    return `${prefix}${gameIdPart}:••••`;
  }

  function _resolvePlayerLinkUrl(rawUrl, e2eeKey, lanIp, hostPref, loc) {
    let finalUrl = rawUrl || "";
    if (e2eeKey && !finalUrl.includes(e2eeKey)) {
      finalUrl = finalUrl + ":" + e2eeKey;
    }
    if (lanIp && hostPref === "lan") {
      try {
        const u = new URL(finalUrl, loc.origin);
        u.hostname = lanIp;
        finalUrl = u.toString();
      } catch (_) {}
    } else if (hostPref === "localhost") {
      try {
        const u = new URL(finalUrl, loc.origin);
        u.hostname = loc.hostname;
        finalUrl = u.toString();
      } catch (_) {}
    }
    return finalUrl;
  }

  function setFacilitatorHostPreference(pref) {
    facilitatorHostPreference = pref;
    const curData = window.facilitator.getData?.();
    if (curData) {
      renderPlayerLinksList(curData);
    }
  }

  function _getPlayerSubkey(rootKey, gameId, playerId) {
    if (!rootKey || !gameId || !playerId || !window.cutoverCrypto?.getCachedPlayerKey) {
      return "";
    }
    return window.cutoverCrypto.getCachedPlayerKey(rootKey, gameId, playerId) || "";
  }

  function _ensureSubkeysAndCopy(curData, curGameId, e2eeKey, buildCopyText, toastMsg) {
    const links = curData.player_links || [];
    const hasUncached = Boolean(
      e2eeKey &&
      curGameId &&
      window.cutoverCrypto?.getCachedPlayerKey &&
      window.cutoverCrypto?.prederivePlayerKeys &&
      links.some(pl => pl?.player_id && !window.cutoverCrypto.getCachedPlayerKey(e2eeKey, curGameId, pl.player_id))
    );
    if (!window.utils?.copyToClipboard) return;
    if (hasUncached) {
      const textPromise = window.cutoverCrypto
        .prederivePlayerKeys(e2eeKey, curGameId, links)
        .then(buildCopyText, buildCopyText);
      window.utils.copyToClipboard(textPromise, toastMsg);
      return;
    }
    window.utils.copyToClipboard(buildCopyText(), toastMsg);
  }

  function getResolvedPlayerLinkUrl(playerIdx) {
    const idx = Number(playerIdx);
    const curData = window.facilitator.getData?.();
    const links = curData?.player_links || [];
    if (!Number.isInteger(idx) || idx < 0 || idx >= links.length) return "";
    const pl = links[idx];
    if (!pl?.url) return "";
    const curGameId = window.facilitator.getGameId?.() || curData?.game_id || "";
    const e2eeKey = window.cutoverCrypto?.getKey?.(curGameId) || "";
    const playerKey = _getPlayerSubkey(e2eeKey, curGameId, pl.player_id);
    const finalUrl = _resolvePlayerLinkUrl(pl.url, playerKey, curData.lan_ip || "", facilitatorHostPreference, window.location);
    return /^(https?:\/\/|\/(?!\/))/.test(finalUrl) ? finalUrl : "";
  }

  function copyPlayerLink(playerIdx) {
    const curData = window.facilitator.getData?.();
    const curGameId = window.facilitator.getGameId?.() || curData?.game_id || "";
    const links = curData?.player_links || [];
    const idx = Number(playerIdx);
    if (!curData || !Number.isInteger(idx) || idx < 0 || idx >= links.length) return;
    const e2eeKey = window.cutoverCrypto?.getKey?.(curGameId) || "";
    _ensureSubkeysAndCopy(
      curData,
      curGameId,
      e2eeKey,
      () => getResolvedPlayerLinkUrl(idx),
      window.i18n.t("fac_player_link_copied_toast")
    );
  }

  function openPlayerLink(playerIdx) {
    const url = getResolvedPlayerLinkUrl(playerIdx);
    if (!url) return;
    window.open?.(url, "_blank", "noopener,noreferrer");
  }

  function copyTeamsSlackInvitationFormatted() {
    const curData = window.facilitator.getData?.();
    const curGameId = window.facilitator.getGameId?.();
    if (!curData?.player_links?.length) return;
    const loc = window.location;
    const lanIp = curData.lan_ip || "";
    const e2eeKey = window.cutoverCrypto?.getKey?.(curGameId) || "";

    const buildText = () => {
      const gameName = curData.game_name || window.i18n.t("export_default_workshop_name");
      const lines = [
        window.i18n.t("fac_invite_title", { gameName }),
        "",
        window.i18n.t("fac_invite_intro"),
        "",
        window.i18n.t("fac_invite_links_heading")
      ];

      curData.player_links.forEach(pl => {
        const playerKey = _getPlayerSubkey(e2eeKey, curGameId, pl.player_id);
        const finalUrl = _resolvePlayerLinkUrl(pl.url, playerKey, lanIp, facilitatorHostPreference, loc);
        const grp = pl.group_name ? ` (${pl.group_name})` : "";
        lines.push(`• **${pl.player_name}**${grp}: ${finalUrl}`);
      });

      lines.push("");
      lines.push(window.i18n.t("fac_invite_instructions"));
      return lines.join("\n");
    };

    _ensureSubkeysAndCopy(
      curData,
      curGameId,
      e2eeKey,
      buildText,
      window.i18n.t("fac_teams_slack_copied")
    );
  }

  function _triggerMissingSubkeyPrederivation(links, data, curGameId, e2eeKey) {
    if (!e2eeKey || !curGameId || !window.cutoverCrypto?.getCachedPlayerKey || !window.cutoverCrypto?.prederivePlayerKeys) {
      return;
    }
    const missingSubkey = links.some(
      pl => pl?.player_id && !window.cutoverCrypto.getCachedPlayerKey(e2eeKey, curGameId, pl.player_id)
    );
    if (!missingSubkey) return;
    window.cutoverCrypto.prederivePlayerKeys(e2eeKey, curGameId, links).then(() => {
      if (window.facilitator.getData?.() === data) {
        renderPlayerLinksList(data);
      }
    }).catch(() => {});
  }

  function _renderPlayerStatusBadge(data, pProgress, svgIcon) {
    if (data.allow_server_sync === false) {
      return `<span class="badge badge-secondary badge-sm" title="${window.i18n.t("fac_local_privacy_tooltip")}">${svgIcon("lock", 12)} ${window.i18n.t("fac_local_privacy_badge")}</span>`;
    }
    if (!pProgress) return "";
    const triaged = pProgress.triaged_count || 0;
    const baseTotal = Number.isFinite(pProgress.total_cards)
      ? pProgress.total_cards
      : (data.deck_cards?.length || 0);
    const total = baseTotal + (pProgress.custom_card_count || 0);
    const pct = total > 0 ? Math.round((triaged / total) * 100) : 0;
    const lockIcon = pProgress?.triage_state?.e2ee === true ? `${svgIcon("lock", 12)} ` : "";
    if (pct === 100) {
      return `<span class="badge badge-success badge-sm">${lockIcon}${svgIcon("check-circle", 12, "✓")} ${triaged}/${total} (100%)</span>`;
    }
    if (triaged > 0) {
      return `<span class="badge badge-warning badge-sm">${lockIcon}${svgIcon("clock", 12)} ${triaged}/${total} (${pct}%)</span>`;
    }
    return `<span class="badge badge-secondary badge-sm">${lockIcon}${svgIcon("pause-circle", 12)} 0/${total} (0%)</span>`;
  }

  function _renderPlayerLinkCard(pl, ctx, idx) {
    const { data, e2eeKey, curGameId, lanIp, loc, copyText, openText, esc, svgIcon } = ctx;
    const playerKey = _getPlayerSubkey(e2eeKey, curGameId, pl.player_id);
    const finalUrl = _resolvePlayerLinkUrl(pl.url, playerKey, lanIp, facilitatorHostPreference, loc);
    const pProgress = (data.player_progress || []).find(
      p => (p.player_id && pl.player_id ? p.player_id === pl.player_id : p.player_name === pl.player_name)
    );
    const statusBadge = _renderPlayerStatusBadge(data, pProgress, svgIcon);

    return `
      <div class="facilitator-link-card">
        <div class="facilitator-link-card-header">
          <div class="flex-row-gap-xs">
            <span class="facilitator-link-name flex-row-gap-xs">${svgIcon("user", 14)} ${esc(pl.player_name)}</span>
            ${pl.group_name ? `<span class="badge badge-outline badge-sm">${esc(pl.group_name)}</span>` : ""}
          </div>
          ${statusBadge}
        </div>
        <div class="facilitator-link-card-url">
          <input type="text" readonly value="${esc(_maskPlayerLinkUrl(finalUrl))}" aria-label="${esc(pl.player_name)} — ${esc(copyText)}" class="form-input facilitator-link-input" />
        </div>
        <div class="facilitator-link-card-actions">
          <button type="button" class="btn btn-secondary btn-xs btn-inline-icon" data-action="copy-player-link" data-player-index="${idx}">${svgIcon("copy", 13)} ${esc(copyText)}</button>
          <button type="button" class="btn btn-ghost btn-xs" data-action="open-player-link" data-player-index="${idx}">↗ ${esc(openText)}</button>
        </div>
      </div>
    `;
  }

  function renderPlayerLinksList(data) {
    const container = document.getElementById("fac-player-links-list");
    if (!container) return;
    const esc = (window.utils?.escapeHtml) || (s => s);
    const links = data.player_links || [];
    const loc = window.location;
    const lanIp = data.lan_ip || "";

    if (links.length === 0) {
      container.innerHTML = `<p class="text-muted">${esc(window.i18n.t("fac_no_player_links"))}</p>`;
      return;
    }

    const copyText = window.i18n.t("fac_copy_link_btn");
    const openText = window.i18n.t("common_open_view_label");
    const copyTeamsSlackText = window.i18n.t("fac_copy_invites_teams_slack");
    const curGameId = window.facilitator.getGameId?.() || data.game_id || "";
    const e2eeKey = window.cutoverCrypto?.getKey?.(curGameId) || "";

    _triggerMissingSubkeyPrederivation(links, data, curGameId, e2eeKey);

    const svgIcon = (name, size = 14, fb = "") => (window.icons?.svg ? window.icons.svg(name, size) : fb);
    const copyAllBtnHtml = `
      <button type="button" class="btn btn-secondary btn-xs btn-inline-icon" data-action="copy-teams-slack-invite">
        ${svgIcon("copy", 13)} ${esc(copyTeamsSlackText)}
      </button>
    `;
    const hostToggleHtml = _getFacilitatorHostToggleHtml(
      Boolean(lanIp), facilitatorHostPreference, loc, lanIp, copyAllBtnHtml, esc
    );

    const cardCtx = { data, e2eeKey, curGameId, lanIp, loc, copyText, openText, esc, svgIcon };
    const cardsHtml = links.map((pl, idx) => _renderPlayerLinkCard(pl, cardCtx, idx)).join("");
    container.innerHTML = `<div class="facilitator-links-header">${hostToggleHtml}</div><div class="facilitator-links-grid">${cardsHtml}</div>`;
  }

  // ---------------- E2EE Recovery Link & Second-Device Decryption ----------------
  function copyFacilitatorRecoveryLink() {
    const curData = window.facilitator.getData?.();
    const gameId = window.facilitator.getGameId?.() || curData?.game_id;
    if (!gameId) return;
    const e2eeKey = window.cutoverCrypto?.getKey ? window.cutoverCrypto.getKey(gameId) : null;
    if (!e2eeKey) {
      window.utils?.showToast?.(window.i18n.t("fac_e2ee_no_active_key"), "warning");
      return;
    }
    const origin = (window.location?.origin && window.location.origin !== "null") ? window.location.origin : "";
    const recoveryUrl = `${origin}/#facilitator:${gameId}:${e2eeKey}`;
    if (window.utils?.copyToClipboard) {
      window.utils.copyToClipboard(recoveryUrl, window.i18n.t("fac_e2ee_recovery_copied"));
    }
  }

  function _parseE2eeKeyInput(rawInput, expectedGameId) {
    const trimmed = String(rawInput || "").trim();
    if (!trimmed) return { error: "empty" };

    let candidate = trimmed;
    const hashIdx = trimmed.indexOf("#facilitator:");
    const normalized = hashIdx !== -1 ? trimmed.slice(hashIdx + 1) : trimmed;
    if (normalized.startsWith("facilitator:")) {
      const parts = normalized.split(":");
      if (parts.length >= 3) {
        if (expectedGameId && parts[1] && parts[1] !== expectedGameId) {
          return { error: "game_id_mismatch" };
        }
        candidate = parts[2].trim();
      }
    }

    const isValid = window.cutoverCrypto?.isValidKey
      ? window.cutoverCrypto.isValidKey(candidate)
      : /^[0-9a-fA-F]{64}$/.test(candidate);
    if (!isValid) {
      return { error: "invalid_format" };
    }
    return { key: candidate.toLowerCase() };
  }

  function _buildE2eePlaintextWarningHtml() {
    const alertIcon = window.icons?.svg ? window.icons.svg("alert-triangle", 16) : "";
    const warnTitle = window.i18n.t("fac_e2ee_plaintext_warn_title");
    const warnDesc = window.i18n.t("fac_e2ee_plaintext_warn_desc");
    return `
        <div class="e2ee-plaintext-warning" role="alert">
          <div class="e2ee-recovery-title">${alertIcon} <span>${warnTitle}</span></div>
          <div class="e2ee-recovery-desc">${warnDesc}</div>
        </div>
      `;
  }

  function _buildE2eeKeyInputBannerHtml() {
    const keyIcon = window.icons?.svg ? window.icons.svg("key", 16) : "";
    const eyeIcon = window.icons?.svg ? window.icons.svg("eye", 15) : "";
    const title = window.i18n.t("fac_e2ee_banner_title");
    const desc = window.i18n.t("fac_e2ee_banner_desc");
    const placeholder = window.i18n.t("fac_e2ee_input_placeholder");
    const btnText = window.i18n.t("fac_e2ee_decrypt_btn");
    const toggleAria = window.i18n.t("fac_e2ee_toggle_aria");

    return `
        <div class="e2ee-recovery-title">${keyIcon} <span>${title}</span></div>
        <div class="e2ee-recovery-desc">${desc}</div>
        <div class="e2ee-recovery-controls">
          <div class="e2ee-recovery-input-wrap">
            <input type="password" id="fac-e2ee-key-input" class="form-control" autocomplete="off" spellcheck="false" placeholder="${window.utils.escapeHtml(placeholder)}" aria-label="${window.utils.escapeHtml(placeholder)}" data-keydown-action="submit-e2ee-key-on-enter" />
            <button type="button" class="btn-toggle-pw" data-action="toggle-password" data-target="fac-e2ee-key-input" aria-pressed="false" aria-label="${window.utils.escapeHtml(toggleAria)}" title="${window.utils.escapeHtml(toggleAria)}">${eyeIcon}</button>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btn-apply-fac-e2ee-key" data-action="apply-facilitator-e2ee-key">${btnText}</button>
        </div>
      `;
  }

  function renderE2eeRecoveryBanner(data) {
    const banner = document.getElementById("fac-e2ee-recovery-banner");
    if (!banner) return;
    const pList = data?.player_progress || [];
    const hasUndecrypted = Boolean(data?._hasUndecryptedE2ee) || pList.some(p => p?.triage_state?.e2ee === true);
    const hasRejectedPlaintext =
      Boolean(data?._hasRejectedPlaintext) || pList.some(p => p?.triage_state?._plaintextRejected === true);

    if (!hasUndecrypted && !hasRejectedPlaintext) {
      banner.style.display = "none";
      banner.innerHTML = "";
      return;
    }

    let html = hasRejectedPlaintext ? _buildE2eePlaintextWarningHtml() : "";
    if (hasUndecrypted) html += _buildE2eeKeyInputBannerHtml();
    banner.innerHTML = html;
    banner.style.display = "block";
  }

  async function applyFacilitatorE2eeKey() {
    const curData = window.facilitator.getData?.();
    const gameId = window.facilitator.getGameId?.() || curData?.game_id;
    const inputEl = document.getElementById("fac-e2ee-key-input");
    if (!gameId || !inputEl) return;

    const parsed = _parseE2eeKeyInput(inputEl.value, gameId);
    if (parsed.error) {
      const msg = window.i18n.t(
        parsed.error === "game_id_mismatch" ? "fac_e2ee_game_mismatch" : "fac_e2ee_invalid_key"
      );
      window.utils?.showToast?.(msg, "error");
      inputEl.focus();
      return;
    }

    const candidateKey = parsed.key;
    const pList = curData?.player_progress || [];
    const hasEncrypted = pList.some(p => p?.triage_state?.e2ee === true);
    const sampleEncrypted = pList.find(p => p?.triage_state?.e2ee === true && p?.player_id);
    if (hasEncrypted && (!sampleEncrypted || !window.cutoverCrypto?.derivePlayerKey || !window.cutoverCrypto?.decrypt)) {
      window.utils?.showToast?.(window.i18n.t("fac_e2ee_wrong_key"), "error");
      inputEl.focus();
      return;
    }
    if (sampleEncrypted) {
      const sampleAad = `${gameId}:${sampleEncrypted.player_id}`;
      try {
        const sampleDecryptKey = await window.cutoverCrypto.derivePlayerKey(candidateKey, gameId, sampleEncrypted.player_id);
        await window.cutoverCrypto.decrypt(sampleEncrypted.triage_state, sampleDecryptKey, sampleAad);
      } catch (_) {
        window.utils?.showToast?.(window.i18n.t("fac_e2ee_wrong_key"), "error");
        inputEl.focus();
        return;
      }
    }

    if (window.cutoverCrypto?.setKey) {
      window.cutoverCrypto.setKey(gameId, candidateKey);
    }

    if (curData && window.facilitator.decryptPlayerProgress) {
      await window.facilitator.decryptPlayerProgress(curData, gameId);
    }
    inputEl.value = "";
    window.facilitator.renderFacilitatorDashboard?.(curData);
    window.utils?.showToast?.(window.i18n.t("fac_e2ee_restored_toast"), "success");
  }

  const linkMethods = {
    getFacilitatorOnboardingStep3,
    setFacilitatorHostPreference,
    getResolvedPlayerLinkUrl,
    copyPlayerLink,
    openPlayerLink,
    copyTeamsSlackInvitationFormatted,
    renderPlayerLinksList,
    copyFacilitatorRecoveryLink,
    applyFacilitatorE2eeKey,
    renderE2eeRecoveryBanner
  };

  window.facilitatorLinks = linkMethods;
  Object.assign(window.facilitator, linkMethods);
})(window);
