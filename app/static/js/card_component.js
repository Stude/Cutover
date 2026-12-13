(function (window) {
  "use strict";

function _cardSvg(name, size = 14, fallback = "") {
  return window.icons?.svg ? window.icons.svg(name, size) : fallback;
}

function getNotesBadgeHtml(notesCount, cardId, notesTooltip, esc) {
  if (notesCount <= 0) return "";
  const countStr = notesCount > 1 ? ` <span>${notesCount}</span>` : "";
  return `<button type="button" class="card-note-badge" data-stop-propagation="true" data-action="open-card-modal" data-card-id="${esc(String(cardId))}" title="${notesTooltip}" aria-label="${notesTooltip}">${_cardSvg("file-text", 12)}${countStr}</button>`;
}

/**
 * Playing Card Component Renderer & Inspection Modal for Cutover.
 * Renders authentic playing cards with corner pips, vector art framing,
 * handled status indicators, notes badges, and bilingual descriptions.
 * XSS-hardened with utils.escapeHtml and utils.sanitizeImageUrl.
 */

const _cardComponentState = {
  globalCardsRegistry: Object.create(null)
};

function registerCards(cardsList) {
  if (!Array.isArray(cardsList)) return;
  const reg = window.cardComponent?.globalCardsRegistry || _cardComponentState.globalCardsRegistry;
  cardsList.forEach(c => {
    if (c?.id === undefined || c?.id === null) return;
    const key = String(c.id);
    if (key === "__proto__" || key === "constructor" || key === "prototype") return;
    reg[key] = c;
  });
}

function getRawCardTitle(card, lang) {
  return window.utils.getLocalizedText(card.title, lang, window.i18n.t("card_number_label", { id: card.id }));
}

function getRawCardDesc(card, lang) {
  return window.utils.getLocalizedText(card.description, lang, "");
}

function getCardCategoryName(card, lang) {
  return window.utils?.resolveCardCategoryLabel
    ? window.utils.resolveCardCategoryLabel(card, lang, "")
    : (card?.category || "");
}

function getCardFrameClass(extraClass, type) {
  if (extraClass === "modal-card-frame") return ` modal-${type}-frame`;
  if (extraClass === "showcase-card-frame") return ` showcase-${type}-frame`;
  return "";
}

function getCardNotesTooltip(count) {
  return window.i18n.t(count === 1 ? "card_sticky_note_one" : "card_sticky_note_many", { count });
}

function _buildInnerFrameOpts(opts, esc) {
  const clickAttrs = opts.dataAction
    ? ` data-action="${esc(opts.dataAction)}" data-card-id="${esc(String(opts.cardId))}"`
    : "";
  return {
    extraClass: opts.extraClass ? ` ${opts.extraClass}` : "",
    isHandled: Boolean(opts.isHandled),
    handledText: opts.handledText || esc(window.i18n.t("card_handled_label")),
    notesCount: opts.notesCount || 0,
    counterText: opts.counterText ? `<span class="modal-card-counter">${esc(opts.counterText)}</span>` : "",
    showcaseCounter: opts.showcaseCounter ? `<span class="showcase-counter">${esc(opts.showcaseCounter)}</span>` : "",
    clickAttrs,
    clickClass: opts.dataAction ? " cursor-pointer" : "",
    titleTag: opts.titleTag || "div",
    titleClass: opts.titleExtraClass ? `card-title ${opts.titleExtraClass}` : "card-title",
    descClass: opts.descExtraClass ? `card-desc ${opts.descExtraClass}` : "card-desc",
    artFrameMod: getCardFrameClass(opts.extraClass, "art"),
    bodyTextMod: getCardFrameClass(opts.extraClass, "body-text")
  };
}

function _buildInnerFrameContext(card, opts, esc) {
  const getMeta = window.utils?.getCardMeta || (() => ({ icon: "", color: "#94a3b8", border: "#475569" }));
  const sanitizeImg = window.utils?.sanitizeImageUrl || (u => u);
  const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
  const catName = getCardCategoryName(card, lang);
  const frameOpts = _buildInnerFrameOpts({ ...opts, cardId: card.id }, esc);
  return {
    ...frameOpts,
    meta: getMeta(catName || card.category),
    title: esc(getRawCardTitle(card, lang)),
    desc: esc(getRawCardDesc(card, lang)),
    category: esc(catName),
    imgUrl: sanitizeImg(card.image_url)
  };
}

function renderCardInnerFrameHTML(card, opts = {}) {
  if (card?.id === undefined) return "";
  const esc = window.utils?.escapeHtml || (s => s);
  const ctx = _buildInnerFrameContext(card, opts, esc);
  const notesTooltip = getCardNotesTooltip(ctx.notesCount);
  const handledBadgeHtml = ctx.isHandled
    ? `<div class="card-handled-badge" title="${ctx.handledText}">${_cardSvg("check", 12, "✓")} <span class="handled-label">${ctx.handledText}</span></div>`
    : "";
  const symbolHtml = ctx.meta.symbol ? `<span class="cat-symbol" aria-hidden="true">${ctx.meta.symbol}</span>` : "";

  return `
    <div class="card-inner-frame${ctx.extraClass}">
      <div class="card-corner corner-top-left">
        <span class="corner-rank">#${esc(card.id)}</span>
      </div>

      <div class="card-badges-top-right">
        ${handledBadgeHtml}
        ${getNotesBadgeHtml(ctx.notesCount, card.id, notesTooltip, esc)}
      </div>

      <div class="card-cat-header">
        <span class="cat-pill accessible-badge" title="${ctx.category}" data-border-color="${esc(ctx.meta.border || 'var(--border-color)')}" data-badge-dark="${esc(ctx.meta.textDark || ctx.meta.color)}" data-badge-light="${esc(ctx.meta.textLight || ctx.meta.border || ctx.meta.color)}">${symbolHtml}${ctx.category}</span>
        ${ctx.counterText}${ctx.showcaseCounter}
      </div>

      <div class="card-art-frame${ctx.artFrameMod}${ctx.clickClass}"${ctx.clickAttrs}>
        <img src="${esc(ctx.imgUrl)}" alt="" width="112" height="112" loading="lazy" decoding="async" />
      </div>

      <div class="card-body-text${ctx.bodyTextMod}${ctx.clickClass}"${ctx.clickAttrs}>
        <${ctx.titleTag} class="${ctx.titleClass}">${ctx.title}</${ctx.titleTag}>
        <p class="${ctx.descClass}">${ctx.desc}</p>
      </div>
    </div>
  `;
}

function _resolveBucketName(b, lang) {
  return window.utils.getLocalizedText(b.name, lang, String(b.id || ""));
}

function _buildQuickMoveOptions(buckets, currentBucketId, lang, esc) {
  let quickMoveOptions = "";
  if (currentBucketId !== null) {
    const moveBackText = window.i18n.t("card_move_back_to_hand_btn");
    quickMoveOptions += `<option value="hand">↩ ${esc(moveBackText)}</option>`;
  }
  buckets.forEach((b, idx) => {
    if (b.id !== currentBucketId) {
      const bName = _resolveBucketName(b, lang);
      const bMeta = (window.utils?.getBucketMeta) ? window.utils.getBucketMeta(b, idx, buckets) : { symbol: "●" };
      quickMoveOptions += `<option value="${esc(b.id)}">${idx + 1}. [${bMeta.symbol}] ${esc(bName)}</option>`;
    }
  });
  return quickMoveOptions;
}

function _getCardActionLabels(esc) {
  const t = (k) => esc(window.i18n.t(k));
  return {
    moveText: t("card_move_to_label"),
    handledText: t("card_handled_label"),
    markHandledText: t("card_mark_handled_btn"),
    unhandledText: t("card_mark_unhandled_btn"),
    moveUpText: t("card_move_up_title"),
    moveDownText: t("card_move_down_title")
  };
}

function _buildCardReorderButtonsHtml(cardId, currentBucketId, canMoveUp, canMoveDown, labels, esc) {
  if (!currentBucketId || currentBucketId === "hand" || (!canMoveUp && !canMoveDown)) {
    return "";
  }
  const idAttr = esc(String(cardId));
  const upIcon = _cardSvg("chevron-up", 13, "▲");
  const downIcon = _cardSvg("chevron-down", 13, "▼");
  return `
          <div class="card-reorder-buttons">
            <button type="button" class="btn btn-secondary btn-sm btn-icon" data-action="dnd-move-order" data-card-id="${idAttr}" data-delta="-1" title="${labels.moveUpText}" aria-label="${labels.moveUpText}" ${canMoveUp ? "" : "disabled"}>${upIcon}</button>
            <button type="button" class="btn btn-secondary btn-sm btn-icon" data-action="dnd-move-order" data-card-id="${idAttr}" data-delta="1" title="${labels.moveDownText}" aria-label="${labels.moveDownText}" ${canMoveDown ? "" : "disabled"}>${downIcon}</button>
          </div>`;
}

function _buildCardHandledBtnHtml(cardId, isHandled, labels, esc) {
  const toggleTitle = isHandled ? labels.unhandledText : labels.markHandledText;
  const toggleIcon = isHandled ? _cardSvg("check", 13, "✓") : _cardSvg("circle", 13, "○");
  const btnClass = isHandled ? "btn-success" : "btn-secondary";
  return `<button type="button" class="btn btn-sm ${btnClass} btn-handled-toggle" data-action="card-toggle-handled" data-card-id="${esc(String(cardId))}" aria-pressed="${isHandled ? 'true' : 'false'}" title="${toggleTitle}" aria-label="${toggleTitle}">${toggleIcon} ${labels.handledText}</button>`;
}

function renderCardHTML(card, buckets = [], currentBucketId = null, isHandled = false, canMoveUp = false, canMoveDown = false) {
  if (card?.id === undefined) return "";
  const reg = window.cardComponent?.globalCardsRegistry || _cardComponentState.globalCardsRegistry;
  reg[String(card.id)] = card;

  const esc = window.utils?.escapeHtml || (s => s);
  const getMeta = window.utils?.getCardMeta || (() => ({ icon: "", color: "#94a3b8", border: "#475569" }));
  const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
  const meta = getMeta(getCardCategoryName(card, lang) || card.category);
  const quickMoveOptions = _buildQuickMoveOptions(buckets, currentBucketId, lang, esc);
  const labels = _getCardActionLabels(esc);
  const notesCount = window.dnd ? window.dnd.getCardNotes(card.id).length : 0;
  const innerFrameHtml = renderCardInnerFrameHTML(card, {
    isHandled,
    handledText: labels.handledText,
    notesCount,
    dataAction: "open-card-modal",
    titleTag: "div"
  });
  const reorderHtml = _buildCardReorderButtonsHtml(card.id, currentBucketId, canMoveUp, canMoveDown, labels, esc);
  const handledBtnHtml = _buildCardHandledBtnHtml(card.id, isHandled, labels, esc);
  const rootClasses = `playing-card ${isHandled ? "is-handled" : ""} ${notesCount > 0 ? "has-note" : ""}`;

  return `
    <div class="${rootClasses}" tabindex="0" draggable="true" data-card-id="${esc(card.id)}" data-bucket-id="${esc(currentBucketId || 'hand')}" data-cat-color="${esc(meta.color)}" data-cat-border="${esc(meta.border)}">
      ${innerFrameHtml}

      <div class="card-action-bar">
        <div class="card-action-row">
          ${handledBtnHtml}
          <select class="card-quick-move" data-change-action="quick-move-select" data-card-id="${esc(String(card.id))}" aria-label="${labels.moveText}">
            <option value="" disabled selected>${labels.moveText}</option>
            ${quickMoveOptions}
          </select>
          ${reorderHtml}
        </div>
      </div>
    </div>
  `;
}

class CardModal {
  currentCard = null;

  constructor() {
    this._noteDrafts = Object.create(null);
    this.initEvents();
  }

  _captureActiveNoteDraft() {
    if (!this.currentCard) return;
    const input = document.getElementById("modal-new-note-input");
    if (!input) return;
    const prioEl = document.getElementById("modal-new-note-priority");
    const ownerEl = document.getElementById("modal-new-note-owner");
    const text = input.value || "";
    const priority = prioEl?.value || "";
    const owner = ownerEl?.value || "";
    const key = String(this.currentCard.id);
    if (text || priority || owner) {
      this._noteDrafts[key] = { text, priority, owner };
    } else {
      delete this._noteDrafts[key];
    }
  }

  _restoreActiveNoteDraft(activeElId = null, selStart = null, selEnd = null) {
    if (!this.currentCard) return;
    const draft = this._noteDrafts[String(this.currentCard.id)];
    const input = document.getElementById("modal-new-note-input");
    const prioEl = document.getElementById("modal-new-note-priority");
    const ownerEl = document.getElementById("modal-new-note-owner");
    if (draft) {
      if (input) input.value = draft.text || "";
      if (prioEl) prioEl.value = draft.priority || "";
      if (ownerEl) ownerEl.value = draft.owner || "";
    }
    const targetEl = activeElId ? document.getElementById(activeElId) : null;
    if (targetEl) {
      targetEl.focus();
      if (activeElId === "modal-new-note-input" && typeof selStart === "number" && typeof selEnd === "number") {
        targetEl.setSelectionRange?.(selStart, selEnd);
      }
    }
  }

  _clearActiveNoteDraft() {
    if (!this.currentCard) return;
    delete this._noteDrafts[String(this.currentCard.id)];
  }

  getOverlay() {
    return document.getElementById("card-modal-overlay");
  }

  getModalCard() {
    return document.getElementById("card-modal-playing-card");
  }

  getNotesSidebar() {
    return document.getElementById("card-modal-notes-sidebar");
  }

  _getFacilitatorCardSequence(norm) {
    const domCards = Array.from(document.querySelectorAll("#view-facilitator .facilitator-threat-card[data-card-id]"))
      .map(el => norm(el.dataset.cardId))
      .filter((v, i, a) => a.indexOf(v) === i);
    if (domCards.length > 0) return domCards;
    const facData = window.facilitator?.getData ? window.facilitator.getData() : null;
    if (facData && Array.isArray(facData.deck_cards) && facData.deck_cards.length > 0) {
      return facData.deck_cards.map(c => norm(c.id));
    }
    return [];
  }

  _getMergeCardSequence(norm) {
    const domCards = Array.from(document.querySelectorAll("#view-merge .merged-threat-card[data-card-id]"))
      .map(el => norm(el.dataset.cardId))
      .filter((v, i, a) => a.indexOf(v) === i);
    if (domCards.length > 0) return domCards;
    const mergedData = window.merge?.getMergedData?.() || window.mergeEngine?._state?.mergedResultData;
    if (mergedData && Array.isArray(mergedData.threats) && mergedData.threats.length > 0) {
      return mergedData.threats.map(t => norm(t.id));
    }
    return [];
  }

  _getPlayerCardSequence(norm) {
    const domCards = Array.from(document.querySelectorAll("#view-player .playing-card[data-card-id]:not(.card-filtered-out)"))
      .map(el => norm(el.dataset.cardId))
      .filter((v, i, a) => a.indexOf(v) === i);
    if (domCards.length > 0) return domCards;
    if (window.dnd?.allCards && window.dnd.allCards.length > 0) {
      return window.dnd.allCards.map(c => norm(c.id));
    }
    return [];
  }

  _getViewSequence(activeView, norm) {
    if (activeView === "facilitator") return this._getFacilitatorCardSequence(norm);
    if (activeView === "merge") return this._getMergeCardSequence(norm);
    return this._getPlayerCardSequence(norm);
  }

  getCardSequence() {
    const norm = window.utils?.normalizeCardId || (x => x);
    const activeView = document.body?.dataset?.activeView || "";
    const seq = this._getViewSequence(activeView, norm);
    const reg = window.cardComponent?.globalCardsRegistry || _cardComponentState.globalCardsRegistry;
    return seq.length > 0 ? seq : Object.keys(reg).map(k => norm(k));
  }

  prevCard() {
    if (!this.currentCard) return;
    this._captureActiveNoteDraft();
    const seq = this.getCardSequence();
    if (seq.length <= 1) return;
    const norm = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId : (x => x);
    const currentId = norm(this.currentCard.id);
    const idx = seq.findIndex(item => norm(item) === currentId);
    const prevIdx = idx > 0 ? idx - 1 : seq.length - 1;
    this.open(seq[prevIdx]);
  }

  nextCard() {
    if (!this.currentCard) return;
    this._captureActiveNoteDraft();
    const seq = this.getCardSequence();
    if (seq.length <= 1) return;
    const norm = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId : (x => x);
    const currentId = norm(this.currentCard.id);
    const idx = seq.findIndex(item => norm(item) === currentId);
    const nextIdx = idx !== -1 && idx < seq.length - 1 ? idx + 1 : 0;
    this.open(seq[nextIdx]);
  }

  _handleModalNavigationKey(e) {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      this.prevCard();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      this.nextCard();
    } else if (e.code === "Space" || e.key.toLowerCase() === "h") {
      e.preventDefault();
      const activeView = document.body?.dataset?.activeView || "";
      if ((activeView === "facilitator" || activeView === "merge") && window.facilitator?.toggleMasterHandled) {
        window.facilitator.toggleMasterHandled(this.currentCard.id);
        this.updateContent();
      } else if (this.currentCard && window.dnd) {
        window.dnd.toggleHandled(this.currentCard.id);
        this.updateContent();
      }
    }
  }

  _handleModalTriageKey(e) {
    const activeView = document.body?.dataset?.activeView || "player";
    if (activeView !== "player" || !this.currentCard || !window.dnd) return;

    if (e.key >= "1" && e.key <= "9" && Array.isArray(window.dnd.buckets)) {
      const bIdx = Number.parseInt(e.key, 10) - 1;
      if (window.dnd.buckets[bIdx]) {
        e.preventDefault();
        window.dnd.handleQuickMove(this.currentCard.id, window.dnd.buckets[bIdx].id);
        this.updateContent();
      }
    } else if (e.key === "0") {
      e.preventDefault();
      window.dnd.handleQuickMove(this.currentCard.id, "hand");
      this.updateContent();
    }
  }

  _handleNewNoteInputKeydown(e) {
    if (e.target?.id === "modal-new-note-input" && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      this.submitNewNote();
    }
  }

  _handleModalKeydown(e) {
    // Escape is handled centrally by events.js so only top-most modal closes per keypress
    if (e.key === "Escape") return;

    const noteDetailOverlay = document.getElementById("note-detail-modal-overlay");
    if (noteDetailOverlay?.classList?.contains("open")) return;

    const overlay = this.getOverlay();
    if (!overlay?.classList?.contains("open")) return;

    const activeTag = document.activeElement ? document.activeElement.tagName.toLowerCase() : "";
    if (activeTag === "input" || activeTag === "textarea" || activeTag === "select") return;

    const isInteractive = activeTag === "button" || activeTag === "a" || activeTag === "summary" ||
      (document.activeElement?.getAttribute("role") === "button");
    if (isInteractive && e.code === "Space") return;

    this._handleModalNavigationKey(e);
    this._handleModalTriageKey(e);
  }

  _handleLanguageChanged() {
    const overlay = this.getOverlay();
    if (this.currentCard && overlay?.classList?.contains("open")) {
      this.updateContent();
    }
  }

  initEvents() {
    document.addEventListener("keydown", (e) => this._handleNewNoteInputKeydown(e));
    window.addEventListener("keydown", (e) => this._handleModalKeydown(e));
    window.addEventListener("languageChanged", () => this._handleLanguageChanged());
  }

  _routeNewCardNote(cardId, text, priority, owner) {
    const activeView = document.body?.dataset?.activeView || "";
    const hasPlayerDnd = !!(window.dnd?.gameId && window.dnd.playerToken && !window.facilitator?.getData?.());
    const isPlayerSession = activeView === "player" || (!activeView && hasPlayerDnd);
    if (isPlayerSession && window.dnd?.addCardNote) {
      window.dnd.addCardNote(cardId, text, priority, owner);
    } else if (window.facilitator?.addMasterNote) {
      window.facilitator.addMasterNote(cardId, text, priority, owner);
    } else if (window.dnd?.addCardNote) {
      window.dnd.addCardNote(cardId, text, priority, owner);
    }
  }

  submitNewNote() {
    if (!this.currentCard) return;
    const input = document.getElementById("modal-new-note-input");
    const text = input?.value?.trim() || "";
    if (!text) return;

    const prioEl = document.getElementById("modal-new-note-priority");
    const priority = prioEl?.value || null;
    const ownerEl = document.getElementById("modal-new-note-owner");
    const owner = window.utils?.normalizeNoteOwner
      ? window.utils.normalizeNoteOwner(ownerEl?.value)
      : (ownerEl?.value?.trim() || null);

    this._routeNewCardNote(this.currentCard.id, text, priority, owner);

    input.value = "";
    if (ownerEl) ownerEl.value = "";
    if (prioEl) prioEl.value = "";
    this._clearActiveNoteDraft();
    this.updateNotesSidebar();

    document.getElementById("modal-new-note-input")?.focus();
    const scrollList = document.querySelector(".modal-notes-scroll-list");
    if (scrollList) {
      scrollList.scrollTop = scrollList.scrollHeight;
    }
  }

  _dispatchDeleteNote(cardId, noteId, activeView) {
    if (activeView === "player") {
      if (window.dnd?.deleteCardNote) {
        window.dnd.deleteCardNote(cardId, noteId);
      }
      return;
    }
    if (window.facilitator?.deleteOfflineFacilitatorNote) {
      window.facilitator.deleteOfflineFacilitatorNote(cardId, noteId);
    }
    const facData = window.facilitator?.getData?.() || null;
    if (window.facilitator?.deleteMasterNote && facData && activeView !== "merge") {
      window.facilitator.deleteMasterNote(cardId, noteId);
    }
  }

  deleteNote(noteId) {
    if (!this.currentCard) return;
    const activeView = window.utils?.detectActiveView ? window.utils.detectActiveView() : "";

    this._dispatchDeleteNote(this.currentCard.id, noteId, activeView);
    this.updateNotesSidebar();
    if (window.facilitator?.renderShowcaseCard) {
      const showcaseOverlay = document.getElementById("showcase-modal-overlay");
      if (showcaseOverlay?.classList?.contains("open")) {
        window.facilitator.renderShowcaseCard();
      }
    }
  }

  updateNoteText(noteId, text) {
    if (!this.currentCard) return;
    _persistNoteText(this.currentCard.id, noteId, text);
  }

  updateNoteMeta(noteId, metaPatch, refreshHeader = false) {
    if (!this.currentCard) return;
    _persistNoteText(this.currentCard.id, noteId, null, metaPatch);
    if (refreshHeader) {
      const notes = this._fetchCurrentCardNotes();
      const updatedNote = notes.find(n => n && (n.id === noteId || String(n.id) === String(noteId)));
      const sidebar = this.getNotesSidebar();
      const noteEl = sidebar?.querySelector(`.sticky-note-card[data-note-id="${window.utils?.escapeCssAttr ? window.utils.escapeCssAttr(noteId) : noteId}"]`);
      const metaSpan = noteEl?.querySelector(".sticky-note-meta-badges");
      if (metaSpan && updatedNote) {
        metaSpan.innerHTML = this._buildNoteMetaBadgesHtml(updatedNote);
      }
      if (window.facilitator?.renderShowcaseCard) {
        const showcaseOverlay = document.getElementById("showcase-modal-overlay");
        if (showcaseOverlay?.classList?.contains("open")) {
          window.facilitator.renderShowcaseCard();
        }
      }
    }
  }

  _findViewCard(idStr, activeView) {
    if (activeView === "player" && Array.isArray(window.dnd?.allCards)) {
      return window.dnd.allCards.find(item => String(item.id) === idStr);
    }
    if (activeView === "merge") {
      const threats = window.merge?.getMergedData?.()?.threats || window.mergeEngine?._state?.mergedResultData?.threats;
      if (Array.isArray(threats)) {
        return threats.find(t => String(t.id) === idStr);
      }
    }
    if (activeView === "facilitator") {
      const deckCards = window.facilitator?.getData?.()?.deck_cards;
      if (Array.isArray(deckCards)) {
        return deckCards.find(item => String(item.id) === idStr);
      }
    }
    return null;
  }

  _findCardAcrossViews(idStr, activeView) {
    const viewCard = this._findViewCard(idStr, activeView);
    if (viewCard) return viewCard;

    const reg = window.cardComponent?.globalCardsRegistry || _cardComponentState.globalCardsRegistry;
    const loadedMap = window.dnd?.currentLoadedCardsMap;
    return (reg?.[idStr]) || (loadedMap?.[idStr]) || null;
  }

  async _fetchCardFallback(idStr) {
    try {
      const resp = await fetch("/api/cards");
      if (!resp.ok) return null;
      const data = await resp.json();
      if (!data.cards) return null;
      registerCards(data.cards);
      const reg = window.cardComponent?.globalCardsRegistry || _cardComponentState.globalCardsRegistry;
      return reg[idStr] || null;
    } catch (err) {
      console.error("Failed to fetch card details:", err);
      return null;
    }
  }

  _showModalOverlay(overlay) {
    if (!overlay) return;
    window.utils.openDialog(overlay);
  }

  async open(cardId) {
    const idStr = String(cardId);
    const activeView = window.app?.getActiveView?.() || document.body?.dataset?.activeView || "";

    let card = this._findCardAcrossViews(idStr, activeView);
    if (!card) {
      card = await this._fetchCardFallback(idStr);
    }

    if (!card) {
      console.warn("Card not found for zoom inspection:", cardId);
      return;
    }

    this.currentCard = card;
    this.updateContent();
    this._showModalOverlay(this.getOverlay());
  }

  _buildNoteMetaBadgesHtml(n) {
    return window.utils?.buildNoteMetaBadgesHtml ? window.utils.buildNoteMetaBadgesHtml(n) : "";
  }

  _renderSingleNoteItemHtml(n, esc, labels, isFacilitatorView) {
    const isReadOnly = (n.readonly === true || n.editable === false || (n.isForeign && !isFacilitatorView));
    const metaBadgesHtml = this._buildNoteMetaBadgesHtml(n, esc);
    const cardIdAttr = esc(String(this.currentCard.id));
    const noteIdAttr = esc(n.id);
    const delBtn = isReadOnly ? "" : `<button type="button" class="sticky-note-del-btn" data-action="delete-note" data-note-id="${noteIdAttr}" title="${labels.deleteText}" aria-label="${labels.deleteText}">${_cardSvg("x", 13, "✕")}</button>`;
    const textareaAttr = isReadOnly ? "readonly" : 'data-input-action="update-note-text"';
    const metaEditHtml = (!isReadOnly && window.utils?.buildNoteMetaInputsHtml)
      ? `<div class="sticky-note-meta-edit-row">${window.utils.buildNoteMetaInputsHtml({
          noteId: n.id,
          priority: n.priority || "",
          owner: n.owner || "",
          priorityChangeAction: "update-note-priority",
          ownerInputAction: "update-note-owner",
          ownerChangeAction: "commit-note-owner"
        })}</div>`
      : "";
    return `
      <div class="sticky-note-card ${isReadOnly ? "readonly" : ""}" data-note-id="${noteIdAttr}">
        <div class="sticky-note-header">
          <span class="sticky-note-author">
            ${_cardSvg("pin", 13)} <strong>${esc(n.author || labels.playerFallback)}</strong>
            <span class="sticky-note-meta-badges">${metaBadgesHtml}</span>
            ${n.timestamp ? `<span class="sticky-note-time">${esc(n.timestamp)}</span>` : ""}
          </span>
          <div class="sticky-note-actions">
            <button type="button" class="sticky-note-expand-btn" data-action="open-enlarged-note-modal" data-card-id="${cardIdAttr}" data-note-id="${noteIdAttr}" title="${labels.expandText}" aria-label="${labels.expandText}">${_cardSvg("maximize", 13)}</button>
            ${delBtn}
          </div>
        </div>
        ${metaEditHtml}
        <textarea class="sticky-note-edit-textarea" rows="2" maxlength="5000" ${textareaAttr} data-note-id="${noteIdAttr}" placeholder="${labels.notePlaceholder}" aria-label="${labels.notePlaceholder}">${esc(n.text)}</textarea>
      </div>
    `;
  }

  _renderNotesListHtml(notes, esc, noNotesText) {
    if (notes.length === 0) {
      return `
        <div class="modal-empty-notes-hint">
          <div class="modal-empty-notes-icon">${_cardSvg("file-text", 28)}</div>
          <div>${esc(noNotesText)}</div>
        </div>
      `;
    }
    const labels = {
      expandText: esc(window.i18n.t("card_expand_note_title")),
      deleteText: esc(window.i18n.t("card_delete_note_title")),
      playerFallback: window.i18n.t("common_player_label"),
      notePlaceholder: esc(window.i18n.t("card_note_placeholder"))
    };
    const activeView = document.body?.dataset?.activeView || window.app?.getActiveView?.() || "";
    const isFacilitatorView = activeView === "facilitator" || (window.facilitator?.getData?.() && activeView !== "player");
    return notes.map(n => this._renderSingleNoteItemHtml(n, esc, labels, isFacilitatorView)).join("");
  }

  _fetchCurrentCardNotes() {
    if (window.facilitator?.getShowcaseNotes) {
      return (window.facilitator.getShowcaseNotes(this.currentCard.id) || []).slice();
    }
    if (window.dnd?.getCardNotes) {
      return (window.dnd.getCardNotes(this.currentCard.id) || []).slice();
    }
    return [];
  }

  updateNotesSidebar() {
    const sidebar = this.getNotesSidebar();
    if (!sidebar || !this.currentCard) return;

    this._captureActiveNoteDraft();
    const activeEl = document.activeElement;
    const activeElId = (activeEl && ["modal-new-note-input", "modal-new-note-priority", "modal-new-note-owner"].includes(activeEl.id))
      ? activeEl.id
      : null;
    const selStart = activeElId === "modal-new-note-input" ? activeEl.selectionStart : null;
    const selEnd = activeElId === "modal-new-note-input" ? activeEl.selectionEnd : null;
    const esc = (window.utils?.escapeHtml) || (s => s);
    const notes = this._fetchCurrentCardNotes();
    const labels = {
      panelTitle: window.i18n.t("card_notes_panel_title"),
      placeholder: window.i18n.t("card_new_note_placeholder"),
      addBtnText: window.i18n.t("card_add_note_btn"),
      noNotesText: window.i18n.t("card_no_notes_yet"),
      autoSavedText: window.i18n.t("common_auto_saved_label")
    };

    const notesListHtml = this._renderNotesListHtml(notes, esc, labels.noNotesText);
    const countBadgeText = window.i18n.t(notes.length === 1 ? "card_notes_badge_one" : "card_notes_badge_many", { count: notes.length });

    sidebar.innerHTML = `
      <div class="modal-notes-header">
        <div class="modal-notes-title-row">
          <div class="modal-notes-title-group">
            <span class="modal-notes-icon">${_cardSvg("file-text", 17)}</span>
            <h3 class="modal-notes-heading">${esc(labels.panelTitle)}</h3>
          </div>
          <span class="badge notes-count-badge">${esc(countBadgeText)}</span>
        </div>
        <div class="modal-notes-status-row">
          <span class="modal-notes-status-pill">${_cardSvg("zap", 12)} ${esc(labels.autoSavedText)}</span>
        </div>
      </div>

      <div class="modal-notes-scroll-list">
        ${notesListHtml}
      </div>

      <div class="modal-add-note-box">
        <div class="modal-note-meta-row">
          ${window.utils?.buildNoteMetaInputsHtml ? window.utils.buildNoteMetaInputsHtml({ priorityId: "modal-new-note-priority", ownerId: "modal-new-note-owner" }) : ""}
        </div>
        <textarea id="modal-new-note-input" class="form-control modal-new-note-textarea" rows="2" maxlength="5000" placeholder="${esc(labels.placeholder)}" aria-label="${esc(labels.placeholder)}"></textarea>
        <div class="modal-note-actions-row">
          <span class="modal-note-shortcut-hint">${esc(window.i18n.t("card_note_shortcut_hint"))}</span>
          <button type="button" class="btn btn-warning btn-sm" data-action="submit-new-note">
            + ${esc(labels.addBtnText)}
          </button>
        </div>
      </div>
    `;

    this._restoreActiveNoteDraft(activeElId, selStart, selEnd);
  }

  _isHandledInMap(map, cardId) {
    if (window.workshopSummary?.isCardHandledInMap) {
      return window.workshopSummary.isCardHandledInMap(map, cardId);
    }
    return Boolean(map[cardId] || map[String(cardId)]);
  }

  _readMergeHandledFlag(cardId) {
    const mergeHandled = window.utils?.storage?.getJson?.("cutover_offline_fac_handled_merge", {}) || {};
    return this._isHandledInMap(mergeHandled, cardId);
  }

  _resolveEffectiveHandled(activeView, isHandled) {
    if (activeView === "facilitator" && window.facilitator?.getData) {
      const mHandled = window.facilitator.getData()?.master_state?.handled || {};
      return this._isHandledInMap(mHandled, this.currentCard.id);
    }
    if (activeView === "merge") {
      return this._readMergeHandledFlag(this.currentCard.id);
    }
    return isHandled;
  }

  _renderModalBucketPillHtml(b, idx, modalBuckets, currentBucketId, lang, esc) {
    const bName = _resolveBucketName(b, lang);
    const bMeta = window.utils?.getBucketMeta ? window.utils.getBucketMeta(b, idx, modalBuckets) : { symbol: "●" };
    const bColor = window.utils?.sanitizeHexColor ? window.utils.sanitizeHexColor(b.color, "#0a84ff") : (b.color || "#0a84ff");
    const isAct = currentBucketId === b.id;
    return `
      <button type="button" class="quick-bucket-pill${isAct ? " active" : ""}" data-action="quick-move-bucket" data-card-id="${esc(String(this.currentCard.id))}" data-bucket-id="${esc(b.id)}" aria-pressed="${isAct ? "true" : "false"}" data-pill-dot="${esc(bColor)}" data-pill-on-fill="${esc(bMeta.onFill)}">
        <span class="quick-bucket-dot" aria-hidden="true">${bMeta.symbol || "●"}</span>
        <span class="quick-bucket-num">${idx + 1}.</span>
        <span class="quick-bucket-name">${esc(bName)}</span>
      </button>
    `;
  }

  _renderModalTriageBarHtml(activeView, isDealtCard, lang, esc) {
    const modalBuckets = (isDealtCard && Array.isArray(window.dnd?.buckets)) ? window.dnd.buckets : [];
    if (activeView !== "player" || modalBuckets.length === 0) return "";

    const currentBucketId = window.dnd?.cardPlacements?.[this.currentCard.id] || "hand";
    const inHandLabel = esc(window.i18n.t("player_in_hand_badge"));
    const triageLabel = esc(window.i18n.t("card_modal_triage_label"));
    const isHandActive = currentBucketId === "hand";

    return `
      <div class="modal-triage-bar">
        <div class="modal-triage-label">${triageLabel}</div>
        <div class="modal-triage-pills" role="group" aria-label="${triageLabel}">
          <button type="button" class="quick-bucket-pill${isHandActive ? " active" : ""}" data-action="quick-move-bucket" data-card-id="${esc(String(this.currentCard.id))}" data-bucket-id="hand" aria-pressed="${isHandActive ? "true" : "false"}">
            ${_cardSvg("hand", 13)} <span class="quick-bucket-name">${inHandLabel}</span>
          </button>
          ${modalBuckets.map((b, idx) => this._renderModalBucketPillHtml(b, idx, modalBuckets, currentBucketId, lang, esc)).join("")}
        </div>
      </div>
    `;
  }

  _getSequenceCounterText(cardId) {
    const seq = this.getCardSequence();
    const norm = window.utils?.normalizeCardId || (x => x);
    const currentId = norm(cardId);
    const currentIdx = seq.findIndex(item => norm(item) === currentId);
    return currentIdx !== -1 ? `${currentIdx + 1} / ${seq.length}` : `#${cardId}`;
  }

  _renderGlobalNoticeHtml(activeView, isDealtCard, esc) {
    if (activeView !== "player" || isDealtCard) return "";
    const noticeText = window.i18n.t("card_global_notice");
    return `
      <div class="modal-global-notice flex-row-gap-xs">
        ${_cardSvg("globe", 14)} <span>${esc(noticeText)}</span>
      </div>
    `;
  }

  _buildModalBodyHtml(activeView, lang, esc) {
    const isHandled = !!window.dnd?.isCardHandled(this.currentCard.id);
    const handledLabel = window.i18n.t("card_handled_label");
    const markLabel = window.i18n.t("card_mark_handled_btn");
    const hintsRaw = window.i18n.t("card_modal_shortcuts_hint");
    const handledText = esc(handledLabel);
    const markHandledText = esc(markLabel);

    const effectiveHandled = this._resolveEffectiveHandled(activeView, isHandled);
    const counterText = this._getSequenceCounterText(this.currentCard.id);
    const isDealtCard = window.dnd?.allCards?.some(c => String(c.id) === String(this.currentCard.id));
    const globalNoticeHtml = this._renderGlobalNoticeHtml(activeView, isDealtCard, esc);

    const modalInnerHtml = renderCardInnerFrameHTML(this.currentCard, {
      extraClass: "modal-card-frame",
      isHandled: effectiveHandled,
      handledText,
      counterText,
      titleTag: "h2",
      titleExtraClass: "modal-title",
      descExtraClass: "modal-desc"
    });
    const modalTriageBarHtml = this._renderModalTriageBarHtml(activeView, isDealtCard, lang, esc);
    const isMasterView = activeView === "merge" || activeView === "facilitator";
    const handledAction = isMasterView ? "facilitator-toggle-master-handled" : "card-toggle-handled";
    const btnClass = effectiveHandled ? "btn-success" : "btn-secondary";
    const checkSvg = _cardSvg("check", 14, "✓");
    const btnIconText = effectiveHandled ? `${checkSvg} ${handledText}` : `${_cardSvg("circle", 14, "○")} ${markHandledText}`;
    const handledBtnHtml = `<button type="button" class="btn ${btnClass} btn-inline-icon" data-action="${handledAction}" data-card-id="${esc(String(this.currentCard.id))}" aria-pressed="${effectiveHandled ? 'true' : 'false'}">${btnIconText}</button>`;
    const promptsHtml = isMasterView && window.facilitator?.getFacilitatorPromptsHtml
      ? window.facilitator.getFacilitatorPromptsHtml(this.currentCard)
      : "";

    return `
      ${globalNoticeHtml}
      ${modalInnerHtml}
      ${modalTriageBarHtml}
      ${promptsHtml}
      <div class="modal-card-footer-row">
        <div class="modal-card-shortcuts-hint">${esc(hintsRaw)}</div>
        ${handledBtnHtml}
      </div>
    `;
  }

  updateContent() {
    if (!this.currentCard) return;
    const esc = window.utils?.escapeHtml || (s => s);
    const getMeta = window.utils?.getCardMeta || (() => ({ icon: "", color: "#94a3b8", border: "#475569" }));
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const catName = getCardCategoryName(this.currentCard, lang);
    const meta = getMeta(catName || this.currentCard.category);
    const activeView = document.body?.dataset?.activeView || "";

    const modalCard = this.getModalCard();
    if (modalCard) {
      modalCard.style.setProperty("--cat-color", meta.color);
      modalCard.style.setProperty("--cat-border", meta.border);
      const modalCardHtml = this._buildModalBodyHtml(activeView, lang, esc);
      if (window.utils?.setHtml) {
        window.utils.setHtml(modalCard, modalCardHtml);
      } else {
        modalCard.innerHTML = modalCardHtml;
      }
    }

    this.updateNotesSidebar();
  }

  close() {
    this._captureActiveNoteDraft();
    const overlay = this.getOverlay();
    if (overlay) {
      window.utils.closeDialog(overlay);
    }
    this.currentCard = null;
  }
}

// Enlarged Note Modal Handlers
let activeEnlargedCardId = null;
let activeEnlargedNoteId = null;

function _findNoteAcrossContexts(cardId, noteId) {
  const idMatch = (n) => n && (n.id === noteId || String(n.id) === String(noteId));
  if (window.facilitator?.getShowcaseNotes) {
    const scNotes = window.facilitator.getShowcaseNotes(cardId) || [];
    const found = scNotes.find(idMatch);
    if (found) return found;
  }
  if (window.dnd?.getCardNotes) {
    const pNotes = window.dnd.getCardNotes(cardId) || [];
    const found = pNotes.find(idMatch);
    if (found) return found;
  }
  return null;
}

function _persistNoteText(cardId, noteId, val, metaPatch = null) {
  const activeView = window.app?.getActiveView?.() || document.body?.dataset?.activeView || "";
  const invokeUpdate = (fn) => (metaPatch ? fn(cardId, noteId, val, metaPatch) : fn(cardId, noteId, val));
  if (activeView === "player" || (!activeView && window.dnd)) {
    if (window.dnd?.updateCardNote) {
      invokeUpdate(window.dnd.updateCardNote.bind(window.dnd));
    }
    return;
  }
  if (window.dnd?.updateCardNote && activeView !== "merge" && activeView !== "facilitator") {
    invokeUpdate(window.dnd.updateCardNote.bind(window.dnd));
  }
  if (activeView !== "merge" && activeView !== "player" && window.facilitator?.updateMasterNote) {
    invokeUpdate(window.facilitator.updateMasterNote.bind(window.facilitator));
  }
  if (window.facilitator?.updateOfflineFacilitatorNote) {
    invokeUpdate(window.facilitator.updateOfflineFacilitatorNote.bind(window.facilitator));
  }
}

function handleEnlargedNoteInput(val) {
  const charCountEl = document.getElementById("enlarged-note-char-count");
  if (charCountEl) {
    const len = (val || "").length;
    charCountEl.textContent = window.i18n
      ? window.i18n.t("common_chars_count", { count: len })
      : `${len} chars`;
  }
  if (activeEnlargedCardId !== null && activeEnlargedNoteId !== null) {
    _persistNoteText(activeEnlargedCardId, activeEnlargedNoteId, val);
  }
}

function openEnlargedNoteModal(cardId, noteId) {
  activeEnlargedCardId = cardId;
  activeEnlargedNoteId = noteId;

  const overlay = document.getElementById("note-detail-modal-overlay");
  const textarea = document.getElementById("enlarged-note-textarea");
  const authorInfoEl = document.getElementById("enlarged-note-author-info");
  const cardMetaEl = document.getElementById("enlarged-note-card-meta");
  const charCountEl = document.getElementById("enlarged-note-char-count");
  if (!overlay || !textarea) return;

  const note = _findNoteAcrossContexts(cardId, noteId);
  if (!note) return;

  const esc = (window.utils?.escapeHtml) || (s => s);
  const textVal = note.text || "";
  textarea.value = textVal;
  const activeView = document.body?.dataset?.activeView || window.app?.getActiveView?.() || "";
  const isFacilitatorView = activeView === "facilitator" || (window.facilitator?.getData?.() && activeView !== "player");
  const isReadOnly = (note.readonly === true || note.editable === false || (note.isForeign && !isFacilitatorView));
  textarea.readOnly = isReadOnly;

  if (charCountEl) {
    charCountEl.textContent = window.i18n.t("common_chars_count", { count: textVal.length });
  }

  if (authorInfoEl) {
    authorInfoEl.innerHTML = `${_cardSvg("pin", 13)} <strong>${esc(note.author || window.i18n.t("common_player_label"))}</strong> &bull; <span>${esc(note.timestamp || '')}</span>`;
  }

  if (cardMetaEl) {
    cardMetaEl.textContent = window.i18n.t("card_number_label", { id: cardId });
  }

  window.utils.openDialog(overlay);
  textarea.focus();
}

function _syncEnlargedNoteViews(textareaValue) {
  _persistNoteText(activeEnlargedCardId, activeEnlargedNoteId, textareaValue);
  window.cardComponent?.cardModal?.updateNotesSidebar();
  const showcaseOverlay = document.getElementById("showcase-modal-overlay");
  if (showcaseOverlay?.classList?.contains("open") && window.facilitator?.renderShowcaseCard) {
    window.facilitator.renderShowcaseCard();
  }
}

function _hideEnlargedNoteOverlay(overlay) {
  if (!overlay) return;
  window.utils.closeDialog(overlay);
}

function closeEnlargedNoteModal() {
  const overlay = document.getElementById("note-detail-modal-overlay");
  const textarea = document.getElementById("enlarged-note-textarea");
  if (overlay && textarea && !textarea.readOnly && activeEnlargedCardId !== null && activeEnlargedNoteId !== null) {
    _syncEnlargedNoteViews(textarea.value);
  }
  _hideEnlargedNoteOverlay(overlay);
  activeEnlargedCardId = null;
  activeEnlargedNoteId = null;
}

const cardModal = new CardModal();

window.cardComponent = {
  globalCardsRegistry: _cardComponentState.globalCardsRegistry,
  cardModal,
  prevCard: () => cardModal.prevCard(),
  nextCard: () => cardModal.nextCard(),
  renderCardHTML,
  renderCardInnerFrameHTML,
  registerCards,
  openEnlargedNoteModal,
  closeEnlargedNoteModal,
  handleEnlargedNoteInput
};
})(window);
