/**
 * Cutover: Mythological Animal Deities Avatars
 * Metadata is hydrated from backend (/api/config -> avatars.json) with lightweight fallback IDs,
 * and artwork is served as isolated static WebP medallions under /static/avatars/<id>.webp.
 */

(function () {
  "use strict";

  let _avatarAssetVersion = "";
  const DEFAULT_AVATAR_IDS = [
    "fenrir", "garuda", "anubis", "qilin", "kitsune",
    "quetzalcoatl", "huginn", "phoenix", "baku", "sobek"
  ];

  function setAssetVersion(ver) {
    if (ver === "") {
      _avatarAssetVersion = "";
      return;
    }
    if (typeof ver === "string" && /^[a-zA-Z0-9._-]+$/.test(ver)) {
      _avatarAssetVersion = ver;
    }
  }

  function _toFallbackEntry(id) {
    const label = id.charAt(0).toUpperCase() + id.slice(1);
    return { id, name: label, mythology: "", title: "", description: "", symbol: "", colors: [] };
  }

  let _avatars = DEFAULT_AVATAR_IDS.map(_toFallbackEntry);

  function setAvatars(serverAvatars) {
    if (!Array.isArray(serverAvatars) || serverAvatars.length === 0) return;
    const valid = serverAvatars.filter(a => a && typeof a.id === "string" && /^[a-z0-9_]+$/.test(a.id));
    if (valid.length > 0) {
      _avatars = valid;
    }
  }

  function getAvatarUrl(id) {
    const safeId = /^[a-z0-9_]+$/.test(String(id || "")) ? id : _avatars[0].id;
    const verSuffix = _avatarAssetVersion ? `?v=${encodeURIComponent(_avatarAssetVersion)}` : "";
    return `/static/avatars/${safeId}.webp${verSuffix}`;
  }

  function getAvatar(id) {
    if (!id) return null;
    return _avatars.find(a => a.id === id) || null;
  }

  function getForPlayer(playerTokenOrName, explicitAvatarId) {
    if (explicitAvatarId) {
      const explicit = getAvatar(explicitAvatarId);
      if (explicit) return explicit;
    }
    if (!playerTokenOrName) return _avatars[0];
    let hash = 0;
    for (let i = 0; i < playerTokenOrName.length; i++) {
      hash = (hash * 31 + (playerTokenOrName.codePointAt(i) || 0)) % 1000000007;
    }
    return _avatars[Math.abs(hash) % _avatars.length];
  }

  function _resolveLoc(val, lang) {
    return window.utils.getLocalizedText(val, lang, "");
  }

  function _buildAvatarImgHtml(id, altText, esc) {
    return `<img src="${esc(getAvatarUrl(id))}" alt="${esc(altText)}" class="avatar-svg-img" width="64" height="64" decoding="async" loading="lazy">`;
  }

  function renderAvatar(id, size = 32, extraClass = "") {
    const esc = window.utils?.escapeHtml || (s => s);
    const av = getAvatar(id) || _avatars[0];
    const s = Number.parseInt(size, 10) || 32;
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const name = _resolveLoc(av.name, lang);
    const title = _resolveLoc(av.title, lang);
    const myth = _resolveLoc(av.mythology, lang);
    const desc = _resolveLoc(av.description, lang);
    const tooltipParts = [name];
    if (title) tooltipParts.push(`– ${title}`);
    if (myth) tooltipParts.push(`(${myth})`);
    if (desc) tooltipParts.push(`— ${desc}`);
    const tooltip = esc(tooltipParts.join(" "));
    return `
      <div class="player-avatar-icon ${esc(extraClass)}" data-avatar-size="${s}" title="${tooltip}">
        ${_buildAvatarImgHtml(av.id, name, esc)}
      </div>
    `;
  }

  function _buildAvatarGridHtml(currentAvatarId, langKey) {
    const esc = window.utils?.escapeHtml || (s => s);
    const selectedBadgeText = window.i18n.t("avatar_active_badge");
    return _avatars.map(a => {
      const isSelected = a.id === currentAvatarId;
      const name = _resolveLoc(a.name, langKey);
      const title = _resolveLoc(a.title, langKey);
      const myth = _resolveLoc(a.mythology, langKey);
      const desc = _resolveLoc(a.description, langKey);
      return `
        <button type="button" class="avatar-option-card ${isSelected ? "selected" : ""}" data-avatar-id="${esc(a.id)}" aria-pressed="${isSelected ? "true" : "false"}">
          <span class="avatar-option-icon">
            ${_buildAvatarImgHtml(a.id, name, esc)}
          </span>
          <span class="avatar-option-body">
            <span class="avatar-option-name">
              <span>${esc(name)}</span>
              ${isSelected ? `<span class="badge-avatar-active">${esc(selectedBadgeText)}</span>` : ""}
            </span>
            <span class="avatar-option-title">${esc(title)}</span>
            <span class="avatar-option-myth">${esc(myth)}</span>
            ${desc ? `<span class="avatar-option-desc">${esc(desc)}</span>` : ""}
          </span>
        </button>
      `;
    }).join("");
  }

  function _buildAvatarPickerMarkup(currentAvatarId, langKey) {
    const titleText = window.i18n.t("avatar_picker_title");
    const subText = window.i18n.t("avatar_picker_subtitle");
    const closeText = window.i18n.t("common_cancel_btn");
    const closeLabel = window.i18n.t("common_close_btn");
    const closeIcon = window.icons?.svg ? window.icons.svg("x", 16) : "✕";

    return `
      <div class="modal-box avatar-picker-modal-box">
        <div class="avatar-picker-header">
          <div>
            <h2 id="avatar-picker-modal-title" class="avatar-picker-title">${titleText}</h2>
            <p class="avatar-picker-subtitle">${subText}</p>
          </div>
          <button type="button" class="btn btn-secondary avatar-picker-close-x" id="avatar-picker-close-x" data-action="close-modal" data-arg="avatar-picker-modal-overlay" aria-label="${window.utils.escapeHtml(closeLabel)}">${closeIcon}</button>
        </div>
        <div class="avatar-picker-grid">
          ${_buildAvatarGridHtml(currentAvatarId, langKey)}
        </div>
        <div class="avatar-picker-footer">
          <button type="button" class="btn btn-secondary" id="avatar-picker-cancel-btn" data-action="close-modal" data-arg="avatar-picker-modal-overlay">${closeText}</button>
        </div>
      </div>
    `;
  }

  function _closeAvatarPickerOverlay(overlay) {
    if (window.utils?.closeDialog) {
      window.utils.closeDialog(overlay);
    } else {
      overlay.classList.remove("open");
      if (typeof overlay.close === "function") overlay.close();
    }
    setTimeout(() => { if (overlay.parentNode) overlay.remove(); }, 150);
  }

  function _bindAvatarCardEvents(overlay, onSelect) {
    overlay.querySelectorAll(".avatar-option-card").forEach(card => {
      const choose = () => {
        const chosenId = card.dataset.avatarId;
        _closeAvatarPickerOverlay(overlay);
        if (typeof onSelect === "function") {
          onSelect(chosenId);
        }
      };
      card.addEventListener("click", choose);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          choose();
        }
      });
    });
  }

  function openAvatarPicker(currentAvatarId, onSelect) {
    const existingModal = document.getElementById("avatar-picker-modal-overlay");
    if (existingModal) existingModal.remove();

    const langKey = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const overlay = document.createElement("dialog");
    overlay.id = "avatar-picker-modal-overlay";
    overlay.className = "modal-overlay modal-overlay-max";
    overlay.setAttribute("aria-labelledby", "avatar-picker-modal-title");
    overlay.setAttribute("data-backdrop-close", "avatar-picker-modal-overlay");
    overlay.innerHTML = _buildAvatarPickerMarkup(currentAvatarId, langKey);

    document.body.appendChild(overlay);
    if (window.utils?.openDialog) {
      window.utils.openDialog(overlay);
    } else {
      overlay.classList.add("open");
      if (typeof overlay.showModal === "function") overlay.showModal();
    }

    overlay.addEventListener("close", () => {
      setTimeout(() => { if (overlay.parentNode) overlay.remove(); }, 150);
    });
    _bindAvatarCardEvents(overlay, onSelect);
  }

  window.avatars = {
    get list() { return _avatars; },
    setAvatars,
    setAssetVersion,
    get: getAvatar,
    getForPlayer,
    render: renderAvatar,
    openPicker: openAvatarPicker,
    getUrl: getAvatarUrl
  };
})();
