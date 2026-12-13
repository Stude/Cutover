/**
 * Radial Triage Wheel & Keyboard Navigation Module for Cutover.
 * Part of Cutover Player Drag-and-Drop Suite.
 */

(function (window) {
  "use strict";

  function getKeepInHandText() {
    return window.i18n.t("dnd_wheel_keep_in_hand_btn");
  }

  function getCenterHintText() {
    return window.i18n.t("dnd_wheel_center_hint");
  }

  function getCancelBtnText() {
    return window.i18n.t("dnd_wheel_cancel_btn");
  }

  function getDndCardTitle(c, cardId, lang) {
    const fallback = window.i18n.t("card_number_label", { id: cardId });
    if (!c) return fallback;
    return window.utils.getLocalizedText(c.title, lang, fallback);
  }

  function getWheelNodeContent(nodeConfig, esc) {
    const { isFlipped, deg, bColor, nodeOnFill, bMeta, idx, bName, count, arrowChar } = nodeConfig;
    const symbolPrefix = bMeta.symbol ? `${bMeta.symbol} ` : "";
    const badgeHtml = `<span class="wheel-node-badge" data-bg-color="${bColor}" data-text-color="${nodeOnFill}">${symbolPrefix}${idx + 1}</span>`;
    const nameHtml = `<span class="wheel-node-name" title="${esc(bName)}">${esc(bName)}</span>`;
    const countHtml = `<span class="wheel-node-count">${count}</span>`;
    const arrowHtml = `<span class="wheel-node-arrow" aria-hidden="true">${arrowChar}</span>`;

    if (isFlipped || (Math.abs(deg) === 90 && deg < 0)) {
      return `
        ${badgeHtml}
        ${nameHtml}
        ${countHtml}
        ${arrowHtml}
      `;
    }
    return `
      ${arrowHtml}
      ${countHtml}
      ${nameHtml}
      ${badgeHtml}
    `;
  }

  function _normalizeWheelDeg(rad) {
    let deg = (rad * 180) / Math.PI;
    while (deg > 180) deg -= 360;
    while (deg < -180) deg += 360;
    return deg;
  }

  function _computeWheelNodeGeometry(idx, numBuckets, centerCoord, radius, totalSize) {
    const theta = (2 * Math.PI * idx) / numBuckets - Math.PI / 2;
    const x = Math.round(centerCoord + radius * Math.cos(theta));
    const y = Math.round(centerCoord + radius * Math.sin(theta));
    const leftPct = ((x / totalSize) * 100).toFixed(2);
    const topPct = ((y / totalSize) * 100).toFixed(2);
    const deg = _normalizeWheelDeg(theta);

    if (Math.abs(deg) === 90) {
      return { leftPct, topPct, deg, rotDeg: 0, isFlipped: false, arrowChar: deg < 0 ? "▼" : "▲" };
    }
    if (deg > 90) {
      return { leftPct, topPct, deg, rotDeg: deg - 180, isFlipped: true, arrowChar: "▶" };
    }
    if (deg < -90) {
      return { leftPct, topPct, deg, rotDeg: deg + 180, isFlipped: true, arrowChar: "▶" };
    }
    return { leftPct, topPct, deg, rotDeg: deg, isFlipped: false, arrowChar: "◀" };
  }

  function _renderWheelSvgDefsAndSpokes(buckets, centerCoord, radius, sanitizeHex, esc) {
    const numBuckets = buckets.length;
    const arrowDefs = buckets.map((b, idx) => {
      const bColor = esc(sanitizeHex(b.color, "#0a84ff"));
      return `
        <marker id="spoke-arrow-${idx}" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
          <path d="M1,1.5 L6.5,4 L1,6.5 Z" fill="${bColor}" opacity="0.85" />
        </marker>
      `;
    }).join("");

    const spokesSvg = buckets.map((b, idx) => {
      const theta = (2 * Math.PI * idx) / numBuckets - Math.PI / 2;
      const xOuter = Math.round(centerCoord + (radius + 40) * Math.cos(theta));
      const yOuter = Math.round(centerCoord + (radius + 40) * Math.sin(theta));
      const xInner = Math.round(centerCoord + 80 * Math.cos(theta));
      const yInner = Math.round(centerCoord + 80 * Math.sin(theta));
      const bColor = esc(sanitizeHex(b.color, "#0a84ff"));
      return `<line x1="${xOuter}" y1="${yOuter}" x2="${xInner}" y2="${yInner}" stroke="${bColor}" stroke-width="2" stroke-dasharray="4 3" opacity="0.45" marker-end="url(#spoke-arrow-${idx})" />`;
    }).join("");

    return { arrowDefs, spokesSvg };
  }

  function _renderWheelNodeHtml(b, idx, ctx) {
    const { buckets, bucketOrders, lang, centerCoord, radius, totalSize, sanitizeHex, esc } = ctx;
    const geom = _computeWheelNodeGeometry(idx, buckets.length, centerCoord, radius, totalSize);
    const bName = window.utils.getLocalizedText(b.name, lang, String(b.id || ""));
    const count = (bucketOrders[b.id] || []).length;
    const bColor = esc(sanitizeHex(b.color, "#0a84ff"));
    const bMeta = (window.utils?.getBucketMeta) ? window.utils.getBucketMeta(b, idx, buckets) : { symbol: "" };
    const nodeOnFill = esc(sanitizeHex(bMeta.onFill, "#ffffff"));
    const innerContent = getWheelNodeContent(
      { isFlipped: geom.isFlipped, deg: geom.deg, bColor, nodeOnFill, bMeta, idx, bName, count, arrowChar: geom.arrowChar },
      esc
    );

    return `
      <button type="button" class="triage-wheel-node drag-dock-item" data-action="wheel-node-click" data-dock-bucket="${esc(b.id)}" data-bucket-name="${esc(bName)}" data-bucket-num="${idx + 1}" data-top-pct="${geom.topPct}" data-left-pct="${geom.leftPct}" data-node-color="${bColor}" data-node-on-fill="${nodeOnFill}" data-node-rot="${geom.rotDeg.toFixed(1)}deg">
        ${innerContent}
      </button>
    `;
  }

  function renderTriageWheel(dragDock, buckets, bucketOrders, lang) {
    const esc = (window.utils?.escapeHtml) || (s => s);
    const dockLabel = esc(window.i18n.t("player_drag_dock_label"));
    const keepInHandText = esc(getKeepInHandText());
    const centerHint = esc(getCenterHintText());
    const cancelBtnText = esc(getCancelBtnText());

    const totalSize = 640;
    const centerCoord = 320;
    const radius = 225; // Generous radial spacing from center; board has overflow: visible so full category names remain legible
    const sanitizeHex = window.utils?.sanitizeHexColor || ((c, fb) => c || fb);

    const { arrowDefs, spokesSvg } = _renderWheelSvgDefsAndSpokes(buckets, centerCoord, radius, sanitizeHex, esc);
    const nodeCtx = { buckets, bucketOrders, lang, centerCoord, radius, totalSize, sanitizeHex, esc };
    const nodesHtml = buckets.map((b, idx) => _renderWheelNodeHtml(b, idx, nodeCtx)).join("");

    const wheelSvg = (name, size = 15) => (window.icons?.svg ? window.icons.svg(name, size) : "");
    const wheelHtml = `
      <div class="triage-wheel-wrapper">
        <div class="triage-wheel-header">
          <span class="triage-wheel-title flex-row-gap-xs" id="triage-wheel-header-title">${wheelSvg("compass", 16)} ${dockLabel}</span>
          <button type="button" class="triage-wheel-close-btn" data-action="close-wheel" title="${cancelBtnText}">
            <span>${cancelBtnText}</span>
            ${window.icons?.svg ? window.icons.svg("x", 13) : '<span aria-hidden="true">✕</span>'}
          </button>
        </div>
        <div class="triage-wheel-stage">
          <div class="triage-wheel-card-preview" id="triage-wheel-card-preview" aria-hidden="true"></div>
          <div class="triage-wheel-board" id="triage-wheel-board">
            <svg class="triage-wheel-svg" viewBox="0 0 640 640" aria-hidden="true">
              <defs>
                ${arrowDefs}
              </defs>
              <circle cx="${centerCoord}" cy="${centerCoord}" r="${radius}" class="triage-wheel-orbit" />
              <circle cx="${centerCoord}" cy="${centerCoord}" r="75" class="triage-wheel-inner-orbit" />
              ${spokesSvg}
            </svg>
            <button type="button" class="triage-wheel-center drag-dock-item" data-action="wheel-node-click" data-dock-bucket="hand" title="${keepInHandText} • ${centerHint}">
              <div class="wheel-center-icon">${wheelSvg("hand", 22)}</div>
              <div class="wheel-center-title">${keepInHandText}</div>
              <div class="wheel-center-hint">${centerHint}</div>
            </button>
            ${nodesHtml}
          </div>
        </div>
      </div>
    `;
    if (window.utils?.setHtml) {
      window.utils.setHtml(dragDock, wheelHtml);
    } else {
      dragDock.innerHTML = wheelHtml;
    }
  }

  function _handleWheelCenterHover(centerItem, centerTitleEl, cardTitleEl, cardId, keepInHandText, dndManager, esc) {
    if (centerItem) centerItem.classList.add("drag-over");
    dndManager.activeWheelDropBucket = "hand";
    if (cardTitleEl && cardId) {
      const handSvg = window.icons?.svg ? window.icons.svg("hand", 15) : "";
      cardTitleEl.innerHTML = `${handSvg} #${esc(cardId)} ➔ <strong>${esc(keepInHandText)}</strong>`;
    }
    if (centerTitleEl) {
      centerTitleEl.textContent = keepInHandText;
    }
  }

  function _handleWheelNodeHover(dx, dy, nodeItems, dndManager, uiCtx) {
    const { cardTitleEl, centerTitleEl, cardId, esc } = uiCtx;
    const angle = Math.atan2(dy, dx);
    let normAngle = angle + Math.PI / 2;
    if (normAngle < 0) normAngle += 2 * Math.PI;

    const sectorSize = (2 * Math.PI) / nodeItems.length;
    const idx = Math.floor((normAngle + sectorSize / 2) / sectorSize) % nodeItems.length;
    const targetNode = nodeItems[idx];
    if (targetNode) {
      targetNode.classList.add("drag-over");
      dndManager.activeWheelDropBucket = targetNode.dataset.dockBucket;
      const bName = targetNode.dataset.bucketName || "";
      const bNum = targetNode.dataset.bucketNum || (idx + 1);
      if (cardTitleEl && cardId) {
        const targetSvg = window.icons?.svg ? window.icons.svg("target", 15) : "";
        cardTitleEl.innerHTML = `${targetSvg} #${esc(cardId)} ➔ <strong class="wheel-target-bucket-name">${esc(bNum)}. ${esc(bName)}</strong>`;
      }
      if (centerTitleEl) {
        centerTitleEl.textContent = `${bNum}. ${bName}`;
      }
    }
  }

  function _findWheelCardById(allCards, dndManager, cardId) {
    if (!Array.isArray(allCards) || !cardId) return null;
    const targetNorm = dndManager._normId(cardId);
    return allCards.find(x => dndManager._normId(x.id) === targetNorm) || null;
  }

  function _handleWheelDeadZoneHover(cardTitleEl, centerTitleEl, cardId, keepInHandText, dndManager, esc) {
    dndManager.activeWheelDropBucket = null;
    if (cardTitleEl) {
      const c = _findWheelCardById(dndManager.allCards, dndManager, cardId);
      if (c) {
        const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
        const cTitle = getDndCardTitle(c, cardId, lang);
        const compassSvg = window.icons?.svg ? window.icons.svg("compass", 15) : "";
        cardTitleEl.innerHTML = `${compassSvg} #${esc(cardId)} ${esc(cTitle)}`;
      }
    }
    if (centerTitleEl) {
      centerTitleEl.textContent = keepInHandText;
    }
  }

  function handleWheelDragOver(e, board, dndManager) {
    const rect = board.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    const dist = Math.hypot(dx, dy);

    board.querySelectorAll(".drag-dock-item").forEach(it => it.classList.remove("drag-over"));

    const centerItem = board.querySelector(".triage-wheel-center");
    const nodeItems = Array.from(board.querySelectorAll(".triage-wheel-node"));
    const cardTitleEl = document.getElementById("triage-wheel-header-title");
    const centerTitleEl = centerItem?.querySelector(".wheel-center-title") || null;
    const cardId = dndManager.draggedCardId || dndManager.focusedCardId;
    const keepInHandText = getKeepInHandText();

    const centerRadius = (95 / 640) * rect.width;
    const innerDeadZone = (145 / 640) * rect.width;
    const maxRadius = (380 / 640) * rect.width;
    const esc = window.utils?.escapeHtml || (s => String(s || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"));

    if (dist <= centerRadius) {
      _handleWheelCenterHover(centerItem, centerTitleEl, cardTitleEl, cardId, keepInHandText, dndManager, esc);
    } else if (dist > innerDeadZone && dist <= maxRadius && nodeItems.length > 0) {
      _handleWheelNodeHover(dx, dy, nodeItems, dndManager, { cardTitleEl, centerTitleEl, cardId, esc });
    } else {
      _handleWheelDeadZoneHover(cardTitleEl, centerTitleEl, cardId, keepInHandText, dndManager, esc);
    }
  }

  function _resolveWheelCardBorder(card) {
    const lang = window.utils.getActiveLang();
    const catName = window.utils.getLocalizedText(card.category_name || card.category, lang, card.category || "");
    const meta = window.utils.getCardMeta(catName || card.category);
    return meta.border || "var(--border-color)";
  }

  function _renderWheelCardPreview(card) {
    const previewEl = document.getElementById("triage-wheel-card-preview");
    if (!previewEl) return;
    if (!card || !window.cardComponent?.renderCardInnerFrameHTML) {
      previewEl.textContent = "";
      return;
    }
    const esc = window.utils.escapeHtml;
    const isHandled = Boolean(window.dnd?.handledCards?.[card.id] || window.dnd?.handledCards?.[String(card.id)]);
    const notesCount = window.dnd?.getCardNotes ? window.dnd.getCardNotes(card.id).length : 0;
    const innerHtml = window.cardComponent.renderCardInnerFrameHTML(card, {
      isHandled,
      notesCount,
      clickable: false
    });
    const borderColor = esc(_resolveWheelCardBorder(card));
    const previewHtml = `<div class="playing-card triage-wheel-preview-card${isHandled ? " is-handled" : ""}" data-border-color="${borderColor}">${innerHtml}</div>`;
    window.utils.setHtml(previewEl, previewHtml);
  }

  function updateTriageWheelHeader(allCards, cid) {
    const cardTitleEl = document.getElementById("triage-wheel-header-title");
    if (!cardTitleEl || !allCards || !cid) return;
    const norm = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId : (s => String(s));
    const c = allCards.find(x => norm(x.id) === norm(cid));
    if (c) {
      const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
      const cTitle = getDndCardTitle(c, cid, lang);
      const esc = window.utils?.escapeHtml || (s => String(s || ""));
      const compassSvg = window.icons?.svg ? window.icons.svg("compass", 15) : "";
      cardTitleEl.innerHTML = `${compassSvg} #${esc(cid)} ${esc(cTitle)}`;
    }
    _renderWheelCardPreview(c || null);
  }

  function _isAllowedWheelKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = String(e.key || "").toLowerCase();
    return k === "w" || (k >= "0" && k <= "9");
  }

  function _isFormOrInteractiveKey(e) {
    const active = document.activeElement;
    const activeTag = active ? active.tagName.toLowerCase() : "";
    if (activeTag === "input" || activeTag === "textarea" || activeTag === "select") return true;
    const isInteractive = activeTag === "button" || activeTag === "a" || activeTag === "summary" ||
      (active?.getAttribute("role") === "button" && !active.classList.contains("playing-card"));
    return isInteractive && (e.code === "Space" || e.key === "Enter");
  }

  function _isPlayerViewHidden() {
    const playerView = document.getElementById("view-player");
    if (!playerView) return true;
    if (playerView.style.display === "none") return true;
    return !playerView.style.display && playerView.classList.contains("is-hidden");
  }

  function shouldIgnoreDndKeydown(e) {
    if (e.defaultPrevented) return true;
    if (_isFormOrInteractiveKey(e)) return true;
    if (document.querySelector(".modal-overlay.open, .dropdown-menu.open")) return true;
    if (document.querySelector("#triage-drag-dock.active") && !_isAllowedWheelKey(e)) return true;
    return _isPlayerViewHidden();
  }

  function handleDndArrowNavigation(e, currentIdx, cards, dndManager) {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      const nextIdx = (currentIdx === -1) ? 0 : (currentIdx + 1) % cards.length;
      dndManager.focusCardElement(cards[nextIdx], true);
      return true;
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      const prevIdx = (currentIdx === -1) ? (cards.length - 1) : (currentIdx - 1 + cards.length) % cards.length;
      dndManager.focusCardElement(cards[prevIdx], true);
      return true;
    }
    return false;
  }

  function handleDndCardActions(e, currentIdx, cards, norm, dndManager) {
    if (currentIdx !== -1 && (e.code === "Space" || e.key.toLowerCase() === "h")) {
      e.preventDefault();
      const cid = norm(cards[currentIdx].dataset.cardId);
      dndManager.focusedCardId = cid;
      dndManager.toggleHandled(cid);
      return true;
    }
    if (currentIdx !== -1 && (e.key === "Enter" || e.key.toLowerCase() === "z")) {
      e.preventDefault();
      const cid = norm(cards[currentIdx].dataset.cardId);
      dndManager.focusedCardId = cid;
      if (window.cardComponent?.cardModal) window.cardComponent.cardModal.open(cid);
      return true;
    }
    if (e.key.toLowerCase() === "w" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const cardEl = currentIdx !== -1 ? cards[currentIdx] : cards[0];
      if (cardEl) {
        e.preventDefault();
        const cid = norm(cardEl.dataset.cardId);
        dndManager.focusedCardId = cid;
        dndManager.toggleTriageWheel(cid);
        return true;
      }
    }
    return false;
  }

  function handleDndNumberQuickMove(e, currentIdx, cards, norm, buckets, dndManager) {
    if (currentIdx === -1) return false;
    const cid = norm(cards[currentIdx].dataset.cardId);
    if (e.key >= "1" && e.key <= "9") {
      const bucketIndex = Number.parseInt(e.key, 10) - 1;
      if (buckets[bucketIndex]) {
        e.preventDefault();
        dndManager.closeTriageWheel({ restoreFocus: false });
        dndManager.moveCard(cid, buckets[bucketIndex].id, null);
        return true;
      }
    } else if (e.key === "0") {
      e.preventDefault();
      dndManager.closeTriageWheel({ restoreFocus: false });
      dndManager.moveCard(cid, "hand", null);
      return true;
    }
    return false;
  }

  window.dndWheel = {
    renderTriageWheel,
    handleWheelDragOver,
    updateTriageWheelHeader,
    shouldIgnoreDndKeydown,
    handleDndArrowNavigation,
    handleDndCardActions,
    handleDndNumberQuickMove
  };
})(window);
