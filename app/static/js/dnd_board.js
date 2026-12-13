/**
 * Player Board DOM Rendering, KPIs, Drag-and-Drop Ghost & Dropzone Handlers for Cutover.
 * Part of Cutover Player Drag-and-Drop Suite.
 */

(function (window) {
  "use strict";

  function _boardSvg(name, size = 14, fallback = "") {
    return window.icons?.svg ? window.icons.svg(name, size) : fallback;
  }

  function syncCardNoteBadge(cardEl, cardId, notes) {
    const badgesContainer = cardEl.querySelector(".card-badges-top-right");
    const frameEl = cardEl.querySelector(".card-inner-frame");
    const targetParent = badgesContainer || frameEl;
    let existingBadge = cardEl.querySelector(".card-note-badge");
    if (notes.length > 0) {
      cardEl.classList.add("has-note");
      if (!existingBadge && targetParent) {
        existingBadge = document.createElement("button");
        existingBadge.type = "button";
        existingBadge.className = "card-note-badge";
        existingBadge.dataset.stopPropagation = "true";
        existingBadge.dataset.action = "open-card-modal";
        existingBadge.dataset.cardId = String(cardId);
        targetParent.appendChild(existingBadge);
      }
      if (existingBadge) {
        const noteIcon = _boardSvg("file-text", 12);
        existingBadge.innerHTML = notes.length > 1 ? `${noteIcon} <span>${notes.length}</span>` : noteIcon;
        const labelText = window.i18n.t(notes.length === 1 ? "card_sticky_note_one" : "card_sticky_note_many", { count: notes.length });
        existingBadge.title = labelText;
        existingBadge.setAttribute("aria-label", labelText);
      }
    } else {
      cardEl.classList.remove("has-note");
      if (existingBadge) existingBadge.remove();
    }
  }

  function updateDndKPIs(totalCards, triagedCards, totalHandled) {
    const progressEl = document.getElementById("triage-progress-count");
    const progressFill = document.getElementById("triage-progress-fill");
    if (progressEl) progressEl.textContent = `${triagedCards} / ${totalCards}`;
    if (progressFill) progressFill.style.width = `${totalCards > 0 ? (triagedCards / totalCards) * 100 : 0}%`;

    const handledProgressEl = document.getElementById("handled-progress-count");
    if (handledProgressEl) {
      handledProgressEl.textContent = `${totalHandled} / ${totalCards}`;
    }
  }

  function renderDndHandHTML(mgr, handCards) {
    if (handCards.length === 0) {
      return `
        <div class="bucket-empty-state empty-hand-celebration">
          <div class="empty-hand-icon">${_boardSvg("award", 36)}</div>
          <div class="empty-hand-title">
            ${window.i18n.t("player_all_cards_triaged_title")}
          </div>
          <p class="empty-hand-desc">
            ${window.i18n.t("player_all_cards_triaged_desc")}
          </p>
          <div class="empty-hand-actions">
            <button type="button" class="btn btn-primary btn-sm btn-inline-icon" data-action="export-triage-json">
              ${_boardSvg("download", 14)} ${window.i18n.t("player_download_results_json_btn")}
            </button>
            <button type="button" class="btn btn-secondary btn-sm btn-inline-icon" data-action="export-triage-markdown">
              ${_boardSvg("file-text", 14)} ${window.i18n.t("export_report_markdown_btn")}
            </button>
          </div>
        </div>
      `;
    }
    return handCards.map((c, idx) => {
      const isHandled = mgr.isCardHandled(c.id);
      const canMoveUp = idx > 0;
      const canMoveDown = idx < handCards.length - 1;
      return window.cardComponent?.renderCardHTML ? window.cardComponent.renderCardHTML(c, mgr.buckets, null, isHandled, canMoveUp, canMoveDown) : "";
    }).join("");
  }

  function _renderBucketCardsListHtml(mgr, bCards, bucketId) {
    if (bCards.length === 0) {
      return `<div class="bucket-empty-state">${window.i18n.t("card_empty_bucket_hint")}</div>`;
    }
    if (!window.cardComponent?.renderCardHTML) return "";
    return bCards.map((c, idx) =>
      window.cardComponent.renderCardHTML(c, mgr.buckets, bucketId, mgr.isCardHandled(c.id), idx > 0, idx < bCards.length - 1)
    ).join("");
  }

  function renderDndSingleBucket(mgr, b, bIdx, bCards, esc, lang) {
    const bName = window.utils.getLocalizedText(b.name, lang, String(b.id || ""));
    const handledLabel = window.i18n.t("card_handled_label");
    const bHandledCount = bCards.filter(c => mgr.isCardHandled(c.id)).length;
    const handledBadgeHtml = bHandledCount > 0 ? `<span class="badge badge-handled" title="${esc(handledLabel)}">${_boardSvg("check", 12, "✓")}&nbsp;${bHandledCount}</span>` : "";
    const bMeta = window.utils?.getBucketMeta
      ? window.utils.getBucketMeta(b, bIdx, mgr.buckets)
      : { index: bIdx + 1, symbol: "◆", color: b.color || "#0072B2" };
    const cardsHtml = _renderBucketCardsListHtml(mgr, bCards, b.id);

    return `
      <div class="bucket-column" data-bucket-id="${esc(b.id)}" data-border-top-color="${esc(bMeta.color)}">
        <div class="bucket-header">
          <div class="bucket-title-wrapper">
            <span class="badge accessible-badge bucket-index-badge" data-bg-color="${esc(bMeta.bg || "rgba(0,114,178,0.15)")}" data-badge-dark="${esc(bMeta.textDark || bMeta.color)}" data-badge-light="${esc(bMeta.textLight || bMeta.color)}" data-border-color="${esc(bMeta.border || bMeta.color)}">
              ${bMeta.index}&nbsp;${bMeta.symbol}
            </span>
            <span class="bucket-title">${esc(bName)}</span>
          </div>
          <div class="bucket-header-badges">
            ${handledBadgeHtml}
            <span class="badge badge-gray">${bCards.length}</span>
          </div>
        </div>
        <div class="bucket-cards-list" data-bucket-id="${esc(b.id)}">
          ${cardsHtml}
        </div>
      </div>
    `;
  }

  function _applyRenderedBoardHtml(handContainer, bucketsBoard, handHtml, bucketsHtml) {
    if (window.utils?.setHtml) {
      window.utils.setHtml(handContainer, handHtml);
      window.utils.setHtml(bucketsBoard, bucketsHtml);
    } else {
      handContainer.innerHTML = handHtml;
      bucketsBoard.innerHTML = bucketsHtml;
    }
  }

  function renderBoard(mgr) {
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const handContainer = document.getElementById("player-hand-grid");
    const bucketsBoard = document.getElementById("player-buckets-board");
    if (!handContainer || !bucketsBoard) return;

    mgr.ensureConsistency();
    mgr.setViewDensity(mgr.viewDensity, { skipLocalWrite: Boolean(mgr._skipLocalWrite) });

    const cardMap = {};
    mgr.allCards.forEach(c => { cardMap[c.id] = c; });

    const handCards = (mgr.bucketOrders.hand || []).map(id => cardMap[id]).filter(Boolean);
    const handCountEl = document.getElementById("unassigned-hand-count");
    if (handCountEl) handCountEl.textContent = String(handCards.length);

    const dragDock = document.getElementById("triage-drag-dock");
    if (dragDock && window.dndWheel?.renderTriageWheel) {
      window.dndWheel.renderTriageWheel(dragDock, mgr.buckets, mgr.bucketOrders, lang);
    }

    const esc = (window.utils?.escapeHtml) || (s => s);
    const totalHandled = mgr.allCards.filter(c => mgr.isCardHandled(c.id)).length;
    updateDndKPIs(mgr.allCards.length, mgr.allCards.length - handCards.length, totalHandled);

    const handHtml = renderDndHandHTML(mgr, handCards);
    const bucketsHtml = mgr.buckets.map((b, bIdx) => {
      const bCards = (mgr.bucketOrders[b.id] || []).map(id => cardMap[id]).filter(Boolean);
      return renderDndSingleBucket(mgr, b, bIdx, bCards, esc, lang);
    }).join("");

    _applyRenderedBoardHtml(handContainer, bucketsBoard, handHtml, bucketsHtml);
    attachDragEvents(mgr);
    restoreFocus(mgr);
    mgr.applyFilters();
  }

  function focusCardElement(mgr, el, shouldScroll = false) {
    if (!el) return;
    document.querySelectorAll(".playing-card.is-keyboard-focused").forEach(c => c.classList.remove("is-keyboard-focused"));
    el.classList.add("is-keyboard-focused");
    el.focus({ preventScroll: !shouldScroll });
    mgr.focusedCardId = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId(el.dataset.cardId) : el.dataset.cardId;
    if (shouldScroll) {
      el.scrollIntoView({ behavior: window.utils?.getScrollBehavior?.() || "smooth", block: "nearest", inline: "nearest" });
    }
  }

  function restoreFocus(mgr) {
    if (mgr.focusedCardId !== null && mgr.focusedCardId !== undefined) {
      const escapedId = window.utils.escapeCssAttr(mgr.focusedCardId);
      const el = document.querySelector(`#view-player .playing-card[data-card-id="${escapedId}"]`);
      if (el) {
        document.querySelectorAll(".playing-card.is-keyboard-focused").forEach(c => c.classList.remove("is-keyboard-focused"));
        el.classList.add("is-keyboard-focused");
        el.focus({ preventScroll: true });
      }
    }
  }

  function _createDragGhost(el, e) {
    try {
      if (e.dataTransfer.setDragImage) {
        const ghost = el.cloneNode(true);
        ghost.id = "cutover-drag-ghost";
        ghost.style.position = "fixed";
        ghost.style.top = "0";
        ghost.style.left = "0";
        ghost.style.width = "180px";
        ghost.style.maxWidth = "180px";
        ghost.style.opacity = "0.48";
        ghost.style.pointerEvents = "none";
        ghost.style.borderRadius = "12px";
        ghost.style.boxShadow = "0 8px 24px rgba(0, 0, 0, 0.45)";
        ghost.style.transform = "scale(0.85)";
        ghost.style.transformOrigin = "top left";
        ghost.style.zIndex = "-1";
        document.body.appendChild(ghost);

        e.dataTransfer.setDragImage(ghost, 90, 25);
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            ghost.remove();
          });
        });
      }
    } catch (_) {
      /* Ignore drag ghost creation failure */
    }
  }

  function _getCardIdFromEl(el) {
    return (window.utils?.normalizeCardId) ? window.utils.normalizeCardId(el.dataset.cardId) : el.dataset.cardId;
  }

  function _setFocusedCard(el, cardId, mgr) {
    document.querySelectorAll(".playing-card.is-keyboard-focused").forEach(c => c.classList.remove("is-keyboard-focused"));
    el.classList.add("is-keyboard-focused");
    mgr.focusedCardId = cardId;
  }

  function _handleCardDragStart(el, cardId, mgr, e) {
    mgr.draggedCardId = cardId;
    mgr.focusedCardId = cardId;
    el.classList.add("dragging");
    e.dataTransfer.setData("text/plain", mgr.draggedCardId);
    e.dataTransfer.effectAllowed = "move";

    _createDragGhost(el, e);

    const dragDock = document.getElementById("triage-drag-dock");
    if (!dragDock) return;
    requestAnimationFrame(() => {
      if (mgr.draggedCardId !== cardId) return;
      dragDock.classList.add("active");
      dragDock.setAttribute("open", "");
      dragDock.removeAttribute("aria-modal");
      dragDock.setAttribute("aria-hidden", "false");
    });
    const cardTitleEl = document.getElementById("triage-wheel-header-title");
    if (cardTitleEl && mgr.allCards && window.dndWheel?.updateTriageWheelHeader) {
      window.dndWheel.updateTriageWheelHeader(mgr.allCards, cardId);
    }
  }

  function _handleCardDragEnd(el, mgr) {
    document.getElementById("cutover-drag-ghost")?.remove();
    el.classList.remove("dragging");
    mgr.draggedCardId = null;
    document.querySelectorAll(".bucket-column, .unassigned-section, .playing-card").forEach(node => {
      node.classList.remove("drag-over", "drop-target-before", "drop-target-after");
    });

    const dragDock = document.getElementById("triage-drag-dock");
    if (!dragDock) return;
    dragDock.classList.remove("active");
    dragDock.removeAttribute("open");
    dragDock.removeAttribute("aria-modal");
    dragDock.setAttribute("aria-hidden", "true");
    dragDock.querySelectorAll(".drag-dock-item").forEach(item => item.classList.remove("drag-over"));
    const centerTitleEl = dragDock.querySelector(".wheel-center-title");
    if (centerTitleEl) {
      centerTitleEl.textContent = window.i18n.t("dnd_wheel_keep_in_hand_btn");
    }
  }

  function _handleCardDragOver(el, mgr, e) {
    e.preventDefault();
    e.stopPropagation();
    const normCid = _getCardIdFromEl(el);
    if (mgr.draggedCardId === normCid) return;
    const rect = el.getBoundingClientRect();
    const isBefore = (e.clientY - rect.top) < (rect.height / 2);
    el.classList.remove("drop-target-before", "drop-target-after");
    el.classList.add(isBefore ? "drop-target-before" : "drop-target-after");
  }

  function _computeDropTargetIndex(el, droppedCardId, targetCardId, targetBucketId, isBefore, mgr) {
    const list = mgr.bucketOrders[targetBucketId] || [];
    let targetIndex = list.indexOf(targetCardId);
    if (targetIndex === -1) {
      targetIndex = list.length;
    } else if (!isBefore) {
      targetIndex += 1;
    }

    const normDropped = mgr._normId ? mgr._normId(droppedCardId) : droppedCardId;
    const srcBucketId = mgr.cardPlacements[normDropped] || mgr.cardPlacements[String(droppedCardId)] || "hand";
    if (srcBucketId === targetBucketId) {
      const oldIdx = list.findIndex(id => (mgr._normId ? mgr._normId(id) : id) === normDropped);
      if (oldIdx !== -1 && oldIdx < targetIndex) {
        targetIndex -= 1;
      }
    }
    return targetIndex;
  }

  function _handleCardDrop(el, mgr, e) {
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove("drop-target-before", "drop-target-after");

    const targetCardId = _getCardIdFromEl(el);
    const targetBucketId = el.dataset.bucketId || "hand";
    const rawVal = e.dataTransfer.getData("text/plain") || mgr.draggedCardId;
    const droppedCardId = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId(rawVal) : rawVal;

    if (!droppedCardId || droppedCardId === targetCardId) return;

    const rect = el.getBoundingClientRect();
    const isBefore = (e.clientY - rect.top) < (rect.height / 2);
    const targetIndex = _computeDropTargetIndex(el, droppedCardId, targetCardId, targetBucketId, isBefore, mgr);
    mgr.moveCard(droppedCardId, targetBucketId, targetIndex);
  }

  function _attachCardDragEvents(mgr) {
    document.querySelectorAll(".playing-card").forEach(el => {
      const cardId = _getCardIdFromEl(el);
      el.addEventListener("focus", () => _setFocusedCard(el, cardId, mgr));
      el.addEventListener("click", () => _setFocusedCard(el, cardId, mgr));
      el.addEventListener("dragstart", (e) => _handleCardDragStart(el, cardId, mgr, e));
      el.addEventListener("dragend", () => _handleCardDragEnd(el, mgr));
      el.addEventListener("dragover", (e) => _handleCardDragOver(el, mgr, e));
      el.addEventListener("dragleave", (e) => {
        if (!el.contains(e.relatedTarget)) {
          el.classList.remove("drop-target-before", "drop-target-after");
        }
      });
      el.addEventListener("drop", (e) => _handleCardDrop(el, mgr, e));
    });
  }

  function _extractDroppedCardId(e, mgr) {
    const rawVal = e.dataTransfer.getData("text/plain") || mgr.draggedCardId;
    return (window.utils?.normalizeCardId) ? window.utils.normalizeCardId(rawVal) : rawVal;
  }

  function _bindBucketColumnDropzone(col, mgr) {
    col.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      col.classList.add("drag-over");
    });
    col.addEventListener("dragleave", (e) => {
      if (!col.contains(e.relatedTarget)) col.classList.remove("drag-over");
    });
    col.addEventListener("drop", (e) => {
      e.preventDefault();
      col.classList.remove("drag-over");
      const cardId = _extractDroppedCardId(e, mgr);
      const bucketId = col.dataset.bucketId;
      if (cardId && bucketId) mgr.moveCard(cardId, bucketId, null);
    });
  }

  function _bindHandSectionDropzone(mgr) {
    const handSection = document.getElementById("unassigned-hand-section");
    if (!handSection || handSection._dndBound) return;
    handSection._dndBound = true;
    handSection.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      handSection.style.borderColor = "var(--accent-blue)";
    });
    handSection.addEventListener("dragleave", (e) => {
      if (!handSection.contains(e.relatedTarget)) handSection.style.borderColor = "var(--border-color)";
    });
    handSection.addEventListener("drop", (e) => {
      e.preventDefault();
      handSection.style.borderColor = "var(--border-color)";
      const cardId = _extractDroppedCardId(e, mgr);
      if (cardId) mgr.moveCard(cardId, "hand", null);
    });
  }

  function _attachBucketAndHandDropzones(mgr) {
    document.querySelectorAll(".bucket-column").forEach(col => _bindBucketColumnDropzone(col, mgr));
    _bindHandSectionDropzone(mgr);
  }

  function _bindDragDockElement(dragDock, mgr) {
    if (!dragDock || dragDock._wheelEventsBound) return;
    dragDock._wheelEventsBound = true;
    dragDock.addEventListener("click", (e) => {
      if (e.target === dragDock) mgr.closeTriageWheel();
    });
    dragDock.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const board = document.getElementById("triage-wheel-board");
      if (board && window.dndWheel?.handleWheelDragOver) {
        window.dndWheel.handleWheelDragOver(e, board, mgr);
      }
    });
    dragDock.addEventListener("drop", (e) => {
      e.preventDefault();
      const targetBucket = mgr.activeWheelDropBucket;
      const cardId = _extractDroppedCardId(e, mgr);
      dragDock.classList.remove("active");
      dragDock.removeAttribute("open");
      dragDock.removeAttribute("aria-modal");
      dragDock.setAttribute("aria-hidden", "true");
      if (cardId && targetBucket) mgr.moveCard(cardId, targetBucket, null);
    });
  }

  function _attachWheelDropzones(mgr) {
    const dragDock = document.getElementById("triage-drag-dock");
    _bindDragDockElement(dragDock, mgr);

    document.querySelectorAll("#triage-drag-dock .drag-dock-item").forEach(item => {
      item.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        item.classList.add("drag-over");
        mgr.activeWheelDropBucket = item.dataset.dockBucket;
      });
      item.addEventListener("dragleave", (e) => {
        e.stopPropagation();
        if (item.contains(e.relatedTarget)) return;
        item.classList.remove("drag-over");
      });
      item.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        item.classList.remove("drag-over");
        if (dragDock) {
          dragDock.classList.remove("active");
          dragDock.removeAttribute("open");
          dragDock.removeAttribute("aria-modal");
          dragDock.setAttribute("aria-hidden", "true");
        }
        const rawTransfer = e.dataTransfer.getData("text/plain");
        const rawVal = rawTransfer || mgr.draggedCardId;
        const cardId = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId(rawVal) : rawVal;
        const targetBucket = item.dataset.dockBucket;
        if (cardId && targetBucket) {
          mgr.moveCard(cardId, targetBucket, null);
        }
      });
    });
  }

  function attachDragEvents(mgr) {
    _attachCardDragEvents(mgr);
    _attachBucketAndHandDropzones(mgr);
    _attachWheelDropzones(mgr);
  }

  window.dndBoard = {
    syncCardNoteBadge,
    renderBoard,
    focusCardElement,
    restoreFocus,
    attachDragEvents
  };
})(window);
