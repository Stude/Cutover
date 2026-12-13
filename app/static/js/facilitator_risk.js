/**
 * Shared Facilitator & Merge Executive Risk Summary, Category Discussion Prompts
 * and UI Rendering Helpers for Cutover.
 * Eliminates duplication between facilitator.js and merge.js.
 */

(function (window) {
  "use strict";

  window.facilitator = window.facilitator || {};

  const DEFAULT_WORKSHOP_BUCKETS = window.utils?.DEFAULT_WORKSHOP_BUCKETS || [];

  const FACILITATOR_FRAMEWORK_PROMPTS = Object.create(null);

  function setPrompts(promptsMap) {
    if (!promptsMap || typeof promptsMap !== "object") return;
    for (const key of Object.keys(FACILITATOR_FRAMEWORK_PROMPTS)) {
      delete FACILITATOR_FRAMEWORK_PROMPTS[key];
    }
    for (const [k, v] of Object.entries(promptsMap)) {
      if (k && v && typeof v === "object") {
        FACILITATOR_FRAMEWORK_PROMPTS[k] = v;
      }
    }
  }

  function resolveLocalizedText(val, lang, fallback = "") {
    return window.utils.getLocalizedText(val, lang, fallback);
  }

  function _collectPromptLookupKeys(category) {
    const catObj = window.utils?.getCategoryNameObject ? window.utils.getCategoryNameObject(category) : null;
    if (catObj && typeof catObj === "object") {
      const vals = Object.values(catObj).filter(v => typeof v === "string" && v);
      return catObj.id ? [catObj.id, ...vals] : vals;
    }
    if (typeof category === "object") {
      return Object.values(category).filter(v => typeof v === "string" && v);
    }
    return [category];
  }

  function _findPromptEntryByKeys(keys) {
    for (const k of keys) {
      const normKey = String(k).trim().toLowerCase();
      if (Object.hasOwn(FACILITATOR_FRAMEWORK_PROMPTS, normKey)) {
        return FACILITATOR_FRAMEWORK_PROMPTS[normKey];
      }
    }
    return null;
  }

  function _resolvePromptList(promptsMap, resolvedLang) {
    if (!promptsMap || typeof promptsMap !== "object") return [];
    const supported = window.i18n?.getSupportedLanguages ? window.i18n.getSupportedLanguages() : [];
    const defLang = window.i18n?.getDefaultLang?.() || "";
    const candidates = [resolvedLang, defLang, ...supported].filter(Boolean);
    for (const code of candidates) {
      if (Array.isArray(promptsMap[code])) return promptsMap[code];
    }
    return supported.length === 0 ? (Object.values(promptsMap).find(Array.isArray) || []) : [];
  }

  function getFacilitatorCategoryPrompts(category, lang) {
    if (!category) return null;
    const entry = _findPromptEntryByKeys(_collectPromptLookupKeys(category));
    if (!entry) return null;
    const resolvedLang = window.workshopSummary?.resolveLanguage
      ? window.workshopSummary.resolveLanguage(typeof lang === "string" ? lang : "")
      : (typeof lang === "string" && lang ? lang.trim().toLowerCase() : (window.utils?.getActiveLang?.() || ""));
    const prompts = _resolvePromptList(entry.prompts, resolvedLang);
    const framework = window.utils.getLocalizedText(entry.framework, resolvedLang, "");
    return { prompts, framework };
  }

  function getFacilitatorPromptsHtml(card) {
    if (!card?.category) return "";
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const data = getFacilitatorCategoryPrompts(card.category, lang);
    if (!data) return "";
    const esc = (window.utils?.escapeHtml) || (s => s);
    const title = window.i18n.t("fac_discussion_prompts_title");
    const refLabel = window.i18n.t("common_reference_label");
    const items = data.prompts.map(p => `<li>${esc(p)}</li>`).join("");
    return `
      <div class="facilitator-prompts-box">
        <div class="facilitator-prompts-title flex-row-gap-xs">
          ${window.icons?.svg ? window.icons.svg("lightbulb", 15) : ""} ${esc(title)}
        </div>
        <ul class="facilitator-prompts-list">
          ${items}
        </ul>
        <div class="facilitator-prompts-ref">
          ${refLabel} ${esc(data.framework)}
        </div>
      </div>
    `;
  }

  function renderCategoryPillHtml(category, categoryName, lang, extraClass, esc) {
    const meta = (window.utils?.getCardMeta)
      ? window.utils.getCardMeta(category)
      : { icon: "", color: "#94a3b8", border: "#475569" };
    const catText = resolveLocalizedText(categoryName, lang, "") ||
      ((window.utils?.translateCategory) ? window.utils.translateCategory(category, lang) : category) || "";
    const symbolHtml = meta.symbol ? `<span class="cat-symbol" aria-hidden="true">${meta.symbol}</span>` : "";
    return `<span class="cat-pill accessible-badge ${extraClass}" data-cat-color="${esc(meta.color)}" data-cat-border="${esc(meta.border || meta.color)}" data-badge-dark="${esc(meta.textDark || meta.color)}" data-badge-light="${esc(meta.textLight || meta.border || meta.color)}">${symbolHtml}${esc(catText)}</span>`;
  }

  function renderHandledToggleBtnHtml(isHandled, actionName, cid, extraClass = "", pendingIcon = "") {
    const esc = window.utils?.escapeHtml || (s => String(s ?? ""));
    const checkIcon = window.icons?.svg ? window.icons.svg("check", 12) : "✓";
    let label;
    if (isHandled) {
      label = `${checkIcon} ${window.i18n.t("card_handled_label")}`;
    } else {
      const base = window.i18n.t("card_mark_handled_short_btn");
      label = pendingIcon ? `${pendingIcon} ${base}` : base;
    }
    const cls = `btn ${isHandled ? "btn-success" : "btn-secondary"} btn-xs btn-inline-icon${extraClass ? " " + extraClass : ""}`;
    return `<button type="button" class="${esc(cls)}" data-action="${esc(actionName)}" data-card-id="${esc(cid)}" aria-pressed="${isHandled ? "true" : "false"}">${label}</button>`;
  }

  function captureDraftInputState(container, selector, keyResolver) {
    const draftValues = {};
    let activeKey = null;
    let activeStart = null;
    let activeEnd = null;
    container.querySelectorAll(selector).forEach(inp => {
      const k = keyResolver(inp);
      if (k && inp.value) draftValues[k] = inp.value;
      if (document.activeElement === inp) {
        activeKey = k;
        activeStart = typeof inp.selectionStart === "number" ? inp.selectionStart : null;
        activeEnd = typeof inp.selectionEnd === "number" ? inp.selectionEnd : null;
      }
    });
    return { draftValues, activeKey, activeStart, activeEnd };
  }

  function restoreDraftInputState(container, state, elementFinder) {
    if (!state) return;
    Object.keys(state.draftValues).forEach(k => {
      const el = elementFinder(container, k);
      if (el) el.value = state.draftValues[k];
    });
    if (state.activeKey) {
      const activeEl = elementFinder(container, state.activeKey);
      if (activeEl) {
        activeEl.focus();
        if (typeof state.activeStart === "number" && typeof state.activeEnd === "number" && typeof activeEl.setSelectionRange === "function") {
          try {
            activeEl.setSelectionRange(state.activeStart, state.activeEnd);
          } catch (_) {
            /* Ignore focus selection error */
          }
        }
      }
    }
  }

  function _renderRiskBarHtml(buckets, bucketCounts, totalCategorized, lang, esc) {
    const getBMeta = window.utils?.getBucketMeta;
    const bucketLookup = window.workshopSummary?.buildBucketLookup
      ? window.workshopSummary.buildBucketLookup(buckets, lang)
      : null;
    const barAriaParts = [];
    const barSegments = buckets.map(b => {
      const count = bucketCounts[b.id] || 0;
      if (count === 0 || totalCategorized === 0) return "";
      const pct = (count / totalCategorized) * 100;
      const bMeta = getBMeta ? getBMeta(b, -1, buckets) : { symbol: "◆", color: b.color || "#0072B2", onFill: "#ffffff" };
      const name = bucketLookup ? bucketLookup.resolveLabel(b) : resolveLocalizedText(b.name, lang, b.id);
      barAriaParts.push(`${name}: ${count} (${Math.round(pct)}%)`);
      const symLabel = pct >= 4 ? `<span class="risk-bar-symbol" aria-hidden="true">${esc(bMeta.symbol || "")}</span>` : "";
      return `<div class="risk-bar-segment" data-bg-color="${esc(bMeta.color)}" data-text-color="${esc(bMeta.onFill || "#ffffff")}" data-flex-grow="${count}" title="${esc(name)}: ${count} (${Math.round(pct)}%)">${symLabel}</div>`;
    }).join("");

    const barAriaLabel = barAriaParts.length > 0
      ? barAriaParts.join(", ")
      : window.i18n.t("fac_no_categorized_threats_yet");
    return { barSegments, barAriaLabel };
  }

  function _renderRiskLegendHtml(buckets, bucketCounts, totalCategorized, lang, esc) {
    const getBMeta = window.utils?.getBucketMeta;
    const bucketLookup = window.workshopSummary?.buildBucketLookup
      ? window.workshopSummary.buildBucketLookup(buckets, lang)
      : null;
    return buckets.map(b => {
      const count = bucketCounts[b.id] || 0;
      const pct = totalCategorized > 0 ? Math.round((count / totalCategorized) * 100) : 0;
      const bMeta = getBMeta ? getBMeta(b, -1, buckets) : { index: 1, symbol: "◆", color: b.color || "#0072B2" };
      const name = bucketLookup ? bucketLookup.resolveLabel(b) : resolveLocalizedText(b.name, lang, b.id);
      return `
        <div class="risk-legend-item">
          <span class="risk-legend-swatch" data-bg-color="${esc(bMeta.color)}"></span>
          <span>${bMeta.index}&nbsp;${bMeta.symbol}&nbsp;${esc(name)}: <strong>${count}</strong> (${pct}%)</span>
        </div>
      `;
    }).join("");
  }

  function _renderContestedThreatRow(ct, buckets, lang, esc) {
    const getBMeta = window.utils?.getBucketMeta;
    const cardObj = ct.card;
    const display = window.workshopSummary?.resolveCardDisplay
      ? window.workshopSummary.resolveCardDisplay(cardObj, null, lang)
      : { id: cardObj.id, title: resolveLocalizedText(cardObj.title, lang, window.i18n.t("card_number_label", { id: cardObj.id })) };
    const bucketLookup = window.workshopSummary?.buildBucketLookup
      ? window.workshopSummary.buildBucketLookup(buckets, lang)
      : null;
    const bList = Object.keys(ct.votes).map(bId => {
      const bObj = buckets.find(b => b.id === bId) || { name: bId };
      const bMeta = getBMeta ? getBMeta(bObj, -1, buckets) : { symbol: "◆", color: "#64748b", onFill: "#ffffff" };
      const bName = bucketLookup ? bucketLookup.resolveLabel(bObj) : resolveLocalizedText(bObj.name, lang, bId);
      return `<span class="badge risk-contested-badge" data-bg-color="${esc(bMeta.color)}" data-text-color="${esc(bMeta.onFill || "#fff")}">${esc(bMeta.symbol || "")} ${esc(bName)}: ${ct.votes[bId]}</span>`;
    }).join(" ");
    return `
      <div class="risk-contested-row">
        <span>#${esc(display.id)} <strong>${esc(display.title)}</strong></span>
        <div class="risk-contested-badges">${bList}</div>
      </div>
    `;
  }

  function _renderContestedThreatsHtml(topContested, buckets, lang, esc) {
    if (topContested.length === 0) return "";
    const contestedItems = topContested.map(ct => _renderContestedThreatRow(ct, buckets, lang, esc)).join("");
    return `
      <div class="risk-contested-section">
        <div class="risk-contested-heading flex-row-gap-xs">
          ${window.icons?.svg ? window.icons.svg("alert-triangle", 15) : ""} ${window.i18n.t("fac_top_contested_threats_title")}
        </div>
        ${contestedItems}
      </div>
    `;
  }

  function renderExecutiveRiskSummary(data, containerId = "fac-risk-summary-container") {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!data) {
      container.innerHTML = "";
      return;
    }

    const lang = window.workshopSummary?.resolveLanguage
      ? window.workshopSummary.resolveLanguage()
      : (window.i18n?.getLang?.() || "");
    const esc = (window.utils?.escapeHtml) || (s => s);
    const buckets = (Array.isArray(data.buckets) && data.buckets.length > 0)
      ? data.buckets
      : DEFAULT_WORKSHOP_BUCKETS;

    const aggregated = window.workshopSummary.aggregateWorkshopThreats(data, {
      lang,
      buckets,
      includeAllDeckCards: true,
      cardRegistry: window.dnd?.currentLoadedCardsMap || window.cardComponent?.globalCardsRegistry
    });

    if (aggregated.length === 0) {
      container.innerHTML = "";
      return;
    }

    const totalThreats = aggregated.length;
    const { bucketCounts, conflictCount, triagedCount: triagedThreatsCount, topContested } =
      window.workshopSummary.computeWorkshopKpis(aggregated, { totalCards: totalThreats, buckets });
    const totalCategorized = buckets.reduce((sum, b) => sum + (bucketCounts[b.id] || 0), 0);
    const { barSegments, barAriaLabel } = _renderRiskBarHtml(buckets, bucketCounts, totalCategorized, lang, esc);
    const legendItems = _renderRiskLegendHtml(buckets, bucketCounts, totalCategorized, lang, esc);
    const contestedHtml = _renderContestedThreatsHtml(topContested, buckets, lang, esc);

    const riskSummaryHtml = `
      <div class="facilitator-risk-summary-card">
        <div class="risk-summary-header">
          <h2 class="risk-summary-title flex-row-gap-xs">${window.icons?.svg ? window.icons.svg("bar-chart", 16) : ""} ${window.i18n.t("fac_exec_risk_landscape_title")}</h2>
          <span class="risk-summary-meta">${triagedThreatsCount}/${totalThreats} ${window.i18n.t("fac_triaged_short_label")} · ${conflictCount} ${window.i18n.t("fac_conflicts_short_partitive")}</span>
        </div>
        <div class="risk-summary-bar-track" role="img" aria-label="${esc(barAriaLabel)}">
          ${barSegments}
        </div>
        <div class="risk-summary-legend">
          ${legendItems}
        </div>
        ${contestedHtml}
      </div>
    `;
    if (window.utils?.setHtml) {
      window.utils.setHtml(container, riskSummaryHtml);
    } else {
      container.innerHTML = riskSummaryHtml;
    }
  }

  window.facilitatorRisk = {
    setPrompts,
    getFacilitatorCategoryPrompts,
    getFacilitatorPromptsHtml,
    renderCategoryPillHtml,
    renderHandledToggleBtnHtml,
    captureDraftInputState,
    restoreDraftInputState,
    renderExecutiveRiskSummary
  };

  Object.assign(window.facilitator, {
    getFacilitatorCategoryPrompts,
    getFacilitatorPromptsHtml,
    renderExecutiveRiskSummary
  });
})(window);
