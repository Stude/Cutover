/**
 * Wizard Presets, Custom Deck Upload (JSON/CSV) & Password Strength Module for Cutover.
 * Part of Cutover Game Creation Wizard Suite.
 */

(function (window) {
  "use strict";

  const state = {
    deckSize: 54,
    categories: [],
    selectedPreset: "core",
    buckets: [],
    groups: [],
    uploadedCustomDeck: null
  };

  let _presetSearchReqId = 0;
  let _presetsCatalog = [];

  function setPresets(presetsList) {
    if (!Array.isArray(presetsList)) return;
    _presetsCatalog = presetsList.filter(p => p && typeof p === "object" && p.id);
    if (_presetsCatalog.length > 0 && state.selectedPreset !== "custom") {
      const hasSelected = _presetsCatalog.some(p => p.id === state.selectedPreset);
      if (!hasSelected) {
        state.selectedPreset = _presetsCatalog[0].id;
      }
    }
  }

  function getPresetCardCount(presetId) {
    if (!presetId) return null;
    const found = _presetsCatalog.find(p => p.id === presetId);
    return (found && typeof found.card_count === "number" && found.card_count > 0)
      ? found.card_count
      : null;
  }

  function _getDefaultCoreCategories(lang) {
    if (window.utils?.getDefaultCoreCategories) {
      return window.utils.getDefaultCoreCategories(lang);
    }
    return [];
  }

  function _getDeckSizeOptionsList(total) {
    if (typeof document === "undefined") return [];
    return Array.from(document.querySelectorAll(".deck-size-option"))
      .map(o => Number.parseInt(o.dataset.deckSize, 10))
      .filter(n => !Number.isNaN(n) && n > 0 && (total <= 0 || n <= total))
      .sort((a, b) => a - b);
  }

  function _readFallbackDeckSizeInput() {
    const inputEl = typeof document !== "undefined" ? document.getElementById("custom-deck-size-val") : null;
    const inputVal = inputEl ? Number.parseInt(inputEl.value, 10) : Number.NaN;
    return (!Number.isNaN(inputVal) && inputVal > 0) ? inputVal : 1;
  }

  function _getDefaultCoreDeckSize(catalogTotal) {
    const total = (typeof catalogTotal === "number" && catalogTotal > 0)
      ? catalogTotal
      : (window.utils?.getCatalogTotalCards?.() || 0);
    const opts = _getDeckSizeOptionsList(total);
    if (opts.length > 0) return opts[Math.floor(opts.length / 2)];
    if (total > 0) return Math.max(1, Math.round(total / 2));
    return _readFallbackDeckSizeInput();
  }

  function _renderDeckLangBanner(inspection) {
    const banner = typeof document !== "undefined" ? document.getElementById("wizard-deck-lang-banner") : null;
    if (!banner) return;
    if (!inspection || inspection.status === "ok") {
      banner.classList.add("is-hidden");
      banner.textContent = "";
      banner.classList.remove("is-warning", "is-error");
      return;
    }
    const supported = (window.i18n?.getSupportedLanguages?.() || []).map(c => c.toUpperCase()).join(", ");
    if (!inspection.isCompatible || inspection.status === "error") {
      banner.classList.remove("is-hidden", "is-warning");
      banner.classList.add("is-error");
      banner.textContent = window.i18n.t("deck_err_no_supported_languages", { languages: supported });
      return;
    }
    if (inspection.status === "warning" && Array.isArray(inspection.missingLanguages) && inspection.missingLanguages.length > 0) {
      const missing = inspection.missingLanguages.map(c => c.toUpperCase()).join(", ");
      banner.classList.remove("is-hidden", "is-error");
      banner.classList.add("is-warning");
      banner.textContent = window.i18n.t("deck_warn_missing_languages", { languages: missing });
    }
  }

  function _inspectPresetCatalogEntry(presetId) {
    const found = _presetsCatalog.find(p => p.id === presetId);
    if (!found || !Array.isArray(found.missing_languages)) return null;
    const supported = window.i18n?.getSupportedLanguages?.() || [];
    const available = Array.isArray(found.available_languages) ? found.available_languages : [];
    if (supported.length > 0 && available.length === 0) {
      return { status: "error", isCompatible: false, availableLanguages: [], missingLanguages: supported };
    }
    if (found.missing_languages.length > 0) {
      return { status: "warning", isCompatible: true, availableLanguages: available, missingLanguages: found.missing_languages };
    }
    return { status: "ok", isCompatible: true, availableLanguages: available, missingLanguages: [] };
  }

  function _syncSingleDeckSizeOpt(opt, cap, fixedValues) {
    if (opt.dataset.fullDeck === "true" || opt.dataset.deckSize === "custom") return;
    const n = Number.parseInt(opt.dataset.deckSize, 10);
    if (Number.isNaN(n)) return;
    const visible = n <= cap;
    opt.style.display = visible ? "" : "none";
    if (visible) fixedValues.add(n);
  }

  function _syncFullDeckSizeOpt(cap, fixedValues) {
    const fullOpt = document.querySelector('.deck-size-option[data-full-deck="true"]');
    if (!fullOpt) return;
    fullOpt.dataset.deckSize = String(cap);
    const valEl = fullOpt.querySelector(".deck-size-val");
    if (valEl) valEl.textContent = String(cap);
    fullOpt.style.display = fixedValues.has(cap) ? "none" : "";
  }

  function _syncDeckSizeOptionsForMax(maxCards) {
    if (typeof document === "undefined") return;
    const cap = (typeof maxCards === "number" && maxCards > 0) ? Math.min(200, maxCards) : 108;
    const customInput = document.getElementById("custom-deck-size-val");
    if (customInput) customInput.max = String(cap);
    const fixedValues = new Set();
    document.querySelectorAll(".deck-size-option").forEach(opt => _syncSingleDeckSizeOpt(opt, cap, fixedValues));
    _syncFullDeckSizeOpt(cap, fixedValues);
  }

  function _extractCatalogCategories(categories, lang) {
    if (!Array.isArray(categories) || categories.length === 0) return;
    state.categories = categories.map(c =>
      (typeof c === "object" && c !== null) ? window.utils.getLocalizedText(c.name || c, lang, String(c.id || "")) : c
    );
  }

  function _applyCoreCatalogPayload(data, lang, fallbackTotal) {
    let catalogTotal = fallbackTotal;
    const fetchedTotal = data.total_cards || (Array.isArray(data.cards) ? data.cards.length : 0);
    if (fetchedTotal > 0) {
      catalogTotal = fetchedTotal;
      window.utils?.setCatalogTotalCards?.(fetchedTotal);
    }
    if (Array.isArray(data.cards) && data.cards.length > 0 && window.utils?.inspectDeckLanguages) {
      _renderDeckLangBanner(window.utils.inspectDeckLanguages(data.cards));
    }
    _extractCatalogCategories(data.categories, lang);
    return catalogTotal;
  }

  async function _handleCorePresetSelection(lang, deckSizeSection) {
    if (deckSizeSection) deckSizeSection.style.display = "block";
    state.uploadedCustomDeck = null;
    _renderDeckLangBanner(_inspectPresetCatalogEntry("core"));
    let catalogTotal = window.utils?.getCatalogTotalCards?.() || 0;
    state.categories = [];
    try {
      const resp = await fetch("/api/cards");
      if (resp.ok) {
        catalogTotal = _applyCoreCatalogPayload(await resp.json(), lang, catalogTotal);
      }
    } catch (_) {
      /* Best-effort category prefetch fallback */
    }

    if (state.categories.length === 0) {
      state.categories = _getDefaultCoreCategories(lang);
    }

    state.groups.forEach(g => { g.categories = [...state.categories]; });
    window.wizardForm?.renderCategoriesList?.();
    window.wizardForm?.renderGroupsList?.();

    _syncDeckSizeOptionsForMax(catalogTotal || 108);
    _setDeckSizeExplicit(_getDefaultCoreDeckSize(catalogTotal));
  }

  function _extractPresetDefaultCategories(found, lang) {
    if (!Array.isArray(found?.default_categories)) return [];
    return found.default_categories.map(c => {
      if (typeof c === "string") return c;
      return window.utils.getLocalizedText(c.name || c, lang, String(c.id || ""));
    }).filter(Boolean);
  }

  function _getSpecialPresetDefaults(presetId) {
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const found = _presetsCatalog.find(p => p.id === presetId);
    if (!found) {
      return { deckSize: _getDefaultCoreDeckSize(), categories: [] };
    }
    const deckSize = (typeof found.card_count === "number" && found.card_count > 0)
      ? found.card_count
      : _getDefaultCoreDeckSize();
    return {
      deckSize,
      categories: _extractPresetDefaultCategories(found, lang)
    };
  }

  function _applySpecialPresetLoadedCards(cards, lang) {
    state.uploadedCustomDeck = cards;
    const loadedCap = Math.min(200, Math.max(1, cards.length));
    _syncDeckSizeOptionsForMax(loadedCap);
    _setDeckSizeExplicit(loadedCap);
    if (window.cardComponent?.registerCards) window.cardComponent.registerCards(cards);

    const newCats = Array.from(new Set(cards.map(c => {
      if (c.category_name && typeof c.category_name === "object") {
        return window.utils.getLocalizedText(c.category_name, lang, c.category || "");
      }
      return c.category;
    }).filter(Boolean)));

    if (newCats.length > 0) {
      state.categories = newCats;
    }
    state.groups.forEach(g => {
      g.categories = [...state.categories];
    });

    window.wizardForm?.renderCategoriesList?.();
    window.wizardForm?.renderGroupsList?.();

    if (window.utils?.showToast) {
      window.utils.showToast(
        window.i18n.t("deck_preset_loaded_toast", { count: cards.length }),
        "info"
      );
    }
  }

  function _initSpecialPresetGroups() {
    if (state.groups && state.groups.length > 0) {
      state.groups.forEach(g => { g.categories = [...state.categories]; });
    } else if (window.wizard?.getDefaultGroups) {
      state.groups = window.wizard.getDefaultGroups(state.categories);
    }
    window.wizardForm?.renderCategoriesList?.();
    window.wizardForm?.renderGroupsList?.();
  }

  function _checkSpecialPresetCompatibility(cards) {
    if (!window.utils?.inspectDeckLanguages) return true;
    const inspection = window.utils.inspectDeckLanguages(cards);
    _renderDeckLangBanner(inspection);
    if (inspection.isCompatible) return true;
    state.uploadedCustomDeck = null;
    const languages = (window.i18n?.getSupportedLanguages?.() || []).map(c => c.toUpperCase()).join(", ");
    window.utils?.showToast?.(window.i18n.t("deck_err_no_supported_languages", { languages }), "error");
    return false;
  }

  async function _handlePresetFetchFailure(resp) {
    const errData = await resp.json().catch(() => ({}));
    if (errData?.error_code === "deck_no_supported_languages") {
      _renderDeckLangBanner({ status: "error", isCompatible: false });
    }
    if (window.utils?.getApiErrorMessage && window.utils?.showToast) {
      window.utils.showToast(window.utils.getApiErrorMessage(errData, resp.status), "error");
    }
  }

  async function _handleSpecialPresetSelection(presetId, lang, deckSizeSection) {
    const def = _getSpecialPresetDefaults(presetId);
    if (deckSizeSection) deckSizeSection.style.display = "block";
    _syncDeckSizeOptionsForMax(def.deckSize);
    _setDeckSizeExplicit(def.deckSize);
    state.categories = def.categories;
    _initSpecialPresetGroups();

    const reqId = ++_presetSearchReqId;
    try {
      const resp = await fetch(`/api/decks/presets/${encodeURIComponent(presetId)}`);
      if (reqId !== _presetSearchReqId) return;
      if (!resp.ok) {
        await _handlePresetFetchFailure(resp);
        return;
      }
      const data = await resp.json();
      if (reqId !== _presetSearchReqId) return;
      const cards = data.cards || [];
      if (_checkSpecialPresetCompatibility(cards)) {
        _applySpecialPresetLoadedCards(cards, lang);
      }
    } catch (err) {
      if (reqId !== _presetSearchReqId) return;
      console.error("Error loading preset deck:", err);
    }
  }

  function refreshSelectedPresetLangBanner() {
    if (state.selectedPreset === "custom") {
      const inspection = Array.isArray(state.uploadedCustomDeck) && state.uploadedCustomDeck.length > 0
        ? window.utils?.inspectDeckLanguages?.(state.uploadedCustomDeck)
        : null;
      _renderDeckLangBanner(inspection);
      return;
    }
    _renderDeckLangBanner(_inspectPresetCatalogEntry(state.selectedPreset));
  }

  async function selectPresetDeck(presetId) {
    state.selectedPreset = presetId;
    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";

    renderPresetDecksSelector();

    const uploadBox = document.getElementById("wizard-custom-deck-box");
    const deckSizeSection = document.getElementById("wizard-deck-size-group");

    if (presetId === "custom") {
      state.uploadedCustomDeck = null;
      _renderDeckLangBanner(null);
      if (uploadBox) uploadBox.style.display = "block";
      if (deckSizeSection) deckSizeSection.style.display = "block";
      window.wizard?.updateStickySummary?.();
      return;
    }
    if (uploadBox) uploadBox.style.display = "none";
    window.wizard?.clearCustomDeckError?.();

    if (presetId === "core") {
      await _handleCorePresetSelection(lang, deckSizeSection);
      window.wizard?.updateStickySummary?.();
      return;
    }

    await _handleSpecialPresetSelection(presetId, lang, deckSizeSection);
    window.wizard?.updateStickySummary?.();
  }

  function _mapCatalogPresetForSelector(p, lang) {
    const rawName = window.utils.getLocalizedText(p.name, lang, p.id);
    const cleanName = String(rawName || "").replace(/\s*\(\d+\s+[^)]+\)\s*$/, "");
    const countVal = p.id === "core"
      ? (window.utils?.getCatalogTotalCards?.() || p.card_count || 0)
      : (p.card_count || 0);
    const badgeText = (typeof p.badge === "object" && p.badge !== null)
      ? window.utils.getLocalizedText(p.badge, lang, p.id.toUpperCase())
      : (p.badge || p.id.toUpperCase());
    return {
      id: p.id,
      name: cleanName || p.id,
      count: countVal > 0 ? countVal : null,
      badge: badgeText,
      desc: window.utils.getLocalizedText(p.description, lang, "")
    };
  }

  function _renderPresetCardItemHtml(p, countSuffix, esc) {
    const isSel = state.selectedPreset === p.id;
    const countBadge = p.count ? `<span class="preset-card-count">${p.count} ${esc(countSuffix)}</span>` : "";
    return `
        <button type="button" class="deck-preset-card ${isSel ? "selected" : ""}" data-action="select-preset-deck" data-preset-id="${esc(p.id)}" aria-pressed="${isSel ? "true" : "false"}">
          <div>
            <div class="preset-card-header">
              <span class="preset-card-badge">${esc(p.badge)}</span>
              <div class="preset-card-meta">
                ${countBadge}
                ${isSel ? `<span class="preset-card-check">${window.icons?.svg ? window.icons.svg("check", 13) : "✓"}</span>` : ""}
              </div>
            </div>
            <div class="preset-card-title">${esc(p.name)}</div>
            <div class="preset-card-desc">${esc(p.desc)}</div>
          </div>
        </button>
      `;
  }

  function _syncWorkshopProfileButtons() {
    if (typeof document === "undefined" || _presetsCatalog.length === 0) return;
    document.querySelectorAll('button[data-action="apply-workshop-profile"][data-profile]').forEach(btn => {
      const profile = WORKSHOP_PROFILES[btn.dataset.profile];
      if (!profile) return;
      const enabled = _presetsCatalog.some(p => p.id === profile.deck);
      btn.classList.toggle("is-hidden", !enabled);
    });
  }

  function renderPresetDecksSelector() {
    const container = document.getElementById("wizard-preset-deck-selector");
    if (!container) return;

    const lang = window.utils?.getActiveLang ? window.utils.getActiveLang() : "";
    const esc = window.utils?.escapeHtml || (s => String(s ?? ""));
    const presets = _presetsCatalog.map(p => _mapCatalogPresetForSelector(p, lang));
    presets.push({
      id: "custom",
      name: window.i18n.t("deck_preset_custom_name"),
      count: null,
      badge: window.i18n.t("deck_preset_custom_badge"),
      desc: window.i18n.t("deck_preset_custom_desc")
    });

    const countSuffix = window.i18n.t("deck_preset_count_unit");
    container.innerHTML = presets.map(p => _renderPresetCardItemHtml(p, countSuffix, esc)).join("");
    _syncWorkshopProfileButtons();
    window.wizard?.updateStickySummary?.();
  }

  // ---------------- Custom Deck File Upload ----------------
  function _parseCustomDeckContent(fname, text) {
    if (fname.endsWith(".json")) {
      const parse = window.utils?.safeJsonParse || JSON.parse;
      const res = parse(text);
      if (!res) {
        throw new Error(window.i18n.t("deck_err_invalid_json"));
      }
      return res;
    }
    if (fname.endsWith(".csv")) {
      return parseCSVDeck(text);
    }
    throw new Error(window.i18n.t("deck_err_file_ext"));
  }

  function _validateSingleDeckCard(c, i, seenIds) {
    if (c?.id === null || c?.id === undefined || String(c.id).trim() === "") {
      throw new Error(window.i18n.t("deck_err_missing_id", { row: i + 1 }));
    }
    const cidStr = String(c.id).trim();
    if (cidStr === "__proto__" || cidStr === "constructor" || cidStr === "prototype") {
      throw new Error(window.i18n.t("deck_err_invalid_id", { id: cidStr }));
    }
    if (!c.category || String(c.category).trim() === "") {
      throw new Error(window.i18n.t("deck_err_missing_category", { id: cidStr }));
    }
    if (seenIds.has(cidStr)) {
      throw new Error(window.i18n.t("deck_err_duplicate_id", { id: cidStr }));
    }
    seenIds.add(cidStr);
  }

  function _validateCustomDeckCards(cards) {
    if (!Array.isArray(cards) || cards.length === 0) {
      throw new Error(window.i18n.t("deck_err_empty"));
    }
    if (cards.length > 500) {
      throw new Error(window.i18n.t("deck_err_too_many"));
    }
    const seenIds = new Set();
    cards.forEach((c, i) => _validateSingleDeckCard(c, i, seenIds));
  }

  function _applyCustomDeckCards(cards, statusEl) {
    state.uploadedCustomDeck = cards;
    const customCap = Math.min(200, Math.max(1, cards.length));
    _syncDeckSizeOptionsForMax(customCap);
    _setDeckSizeExplicit(customCap);
    const customSizeInput = document.getElementById("custom-deck-size-val");
    if (customSizeInput) {
      customSizeInput.max = String(customCap);
      customSizeInput.value = String(state.deckSize);
    }
    if (window.cardComponent?.registerCards) window.cardComponent.registerCards(cards);

    const defCat = window.i18n.t("common_general_category");
    const newCats = Array.from(new Set(cards.map(c => c.category || defCat).filter(Boolean)));
    if (newCats.length > 0) {
      state.categories = newCats;
      state.groups.forEach(g => {
        g.categories = [...state.categories];
      });
      window.wizardForm?.renderCategoriesList?.();
      window.wizardForm?.renderGroupsList?.();
    }

    if (statusEl) {
      statusEl.style.display = "block";
      statusEl.style.color = "var(--status-success-text)";
      statusEl.textContent = window.i18n.t("deck_loaded_summary", {
        cards: cards.length,
        categories: newCats.length
      });
    }
    if (window.utils?.showToast) {
      window.utils.showToast(window.i18n.t("deck_loaded_success_toast"), "success");
    }
    window.wizard?.clearCustomDeckError?.();
  }

  function _showCustomUploadStatusError(statusEl, msg) {
    if (statusEl) {
      statusEl.style.display = "block";
      statusEl.style.color = "var(--status-danger-text)";
      statusEl.textContent = msg;
    }
    window.utils?.showToast?.(msg, "error");
  }

  function _processCustomDeckLoadResult(fileName, rawText, statusEl) {
    try {
      const text = (typeof rawText === "string" && rawText.codePointAt(0) === 0xFEFF) ? rawText.slice(1) : rawText;
      const cards = _parseCustomDeckContent((fileName || "").toLowerCase(), text);
      _validateCustomDeckCards(cards);
      if (window.utils?.inspectDeckLanguages) {
        const inspection = window.utils.inspectDeckLanguages(cards);
        _renderDeckLangBanner(inspection);
        if (!inspection.isCompatible) {
          const languages = (window.i18n?.getSupportedLanguages?.() || []).map(c => c.toUpperCase()).join(", ");
          throw new Error(window.i18n.t("deck_err_no_supported_languages", { languages }));
        }
      }
      _applyCustomDeckCards(cards, statusEl);
    } catch (err) {
      _showCustomUploadStatusError(statusEl, window.i18n.t("error_with_message", { message: err.message }));
    }
  }

  function handleCustomDeckFile(file) {
    if (!file) return;
    const statusEl = document.getElementById("custom-deck-upload-status");
    if (file.size > 256 * 1024) {
      _showCustomUploadStatusError(statusEl, window.i18n.t("deck_err_file_size"));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => _showCustomUploadStatusError(statusEl, window.i18n.t("deck_err_read"));
    reader.onabort = () => _showCustomUploadStatusError(statusEl, window.i18n.t("deck_err_abort"));
    reader.onload = (e) => _processCustomDeckLoadResult(file.name, e.target.result, statusEl);
    reader.readAsText(file, "UTF-8");
  }

  function _flushCSVRow(rows, currentRow, currentField) {
    currentRow.push(currentField.trim());
    if (currentRow.some(f => f.length > 0)) {
      rows.push(currentRow);
    }
  }

  function _detectCSVDelimiter(text) {
    const firstLine = text.split("\n")[0] || "";
    const semicolons = (firstLine.match(/;/g) || []).length;
    const commas = (firstLine.match(/,/g) || []).length;
    return semicolons > commas ? ";" : ",";
  }

  function _stepCsvTokenizer(csvState, char, nextChar, delimiter) {
    if (char === '"') {
      if (csvState.inQuotes && nextChar === '"') {
        csvState.currentField += '"';
        return 1;
      }
      csvState.inQuotes = !csvState.inQuotes;
      return 0;
    }
    if (!csvState.inQuotes && char === delimiter) {
      csvState.currentRow.push(csvState.currentField.trim());
      csvState.currentField = "";
      return 0;
    }
    if (!csvState.inQuotes && char === "\n") {
      _flushCSVRow(csvState.rows, csvState.currentRow, csvState.currentField);
      csvState.currentRow = [];
      csvState.currentField = "";
      return 0;
    }
    csvState.currentField += char;
    return 0;
  }

  function _tokenizeCSVLines(cleanText) {
    const delimiter = _detectCSVDelimiter(cleanText);
    const csvState = { rows: [], currentRow: [], currentField: "", inQuotes: false };
    for (let i = 0; i < cleanText.length; i++) {
      i += _stepCsvTokenizer(csvState, cleanText[i], cleanText[i + 1], delimiter);
      if (csvState.rows.length > 501) {
        throw new Error(window.i18n.t("deck_err_too_many"));
      }
    }
    if (csvState.currentField.length > 0 || csvState.currentRow.length > 0) {
      _flushCSVRow(csvState.rows, csvState.currentRow, csvState.currentField);
    }
    return csvState.rows;
  }

  function _collectCsvLangColumnMap(row, headerMap, prefix) {
    const map = {};
    const langPrefix = `${prefix}_`;
    for (const [colKey, idx] of Object.entries(headerMap)) {
      if (!colKey.startsWith(langPrefix)) continue;
      const langCode = colKey.slice(langPrefix.length).trim();
      const val = row[idx] !== undefined ? String(row[idx]).trim() : "";
      if (/^[a-z]{2}(-[a-z]{2})?$/.test(langCode) && val) {
        map[langCode] = val;
      }
    }
    return map;
  }

  function _extractLocalizedCsvField(row, headerMap, prefix, fallbackText = "") {
    const map = _collectCsvLangColumnMap(row, headerMap, prefix);
    const bareIdx = headerMap[prefix];
    const bareVal = (bareIdx !== undefined && row[bareIdx] !== undefined) ? String(row[bareIdx]).trim() : "";
    const defLang = window.i18n?.getDefaultLang?.() || window.i18n?.getLang?.() || "";
    if (bareVal && defLang && !map[defLang]) {
      map[defLang] = bareVal;
    }
    const canonical = (defLang && map[defLang]) || bareVal || Object.values(map)[0] || fallbackText;
    if (Object.keys(map).length === 0 && fallbackText && defLang) {
      map[defLang] = fallbackText;
    }
    return { map, canonical };
  }

  function _mapCSVRowToCard(row, headerMap, i) {
    const getVal = (field) => {
      const idx = headerMap[field.toLowerCase()];
      return (idx !== undefined && row[idx] !== undefined) ? row[idx] : "";
    };

    const rawId = getVal("id") || i;
    const cid = (window.utils?.normalizeCardId) ? window.utils.normalizeCardId(rawId) : rawId;
    const catField = _extractLocalizedCsvField(row, headerMap, "category", window.i18n.t("common_general_category"));
    const titleField = _extractLocalizedCsvField(row, headerMap, "title", window.i18n.t("card_number_label", { id: cid }));
    const descField = _extractLocalizedCsvField(row, headerMap, "description", "");

    return {
      id: cid,
      category: catField.canonical,
      category_name: catField.map,
      title: titleField.map,
      description: descField.map,
      image_url: getVal("image_url") || "/card_assets/images/card_back.webp"
    };
  }

  function parseCSVDeck(csvText) {
    let raw = csvText;
    if (typeof raw === "string" && raw.codePointAt(0) === 0xFEFF) {
      raw = raw.slice(1);
    }
    const cleanText = raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
    if (!cleanText) return [];

    const rows = _tokenizeCSVLines(cleanText);
    if (rows.length < 2) return [];

    const rawHeader = rows[0];
    const headerMap = Object.create(null);
    rawHeader.forEach((h, idx) => {
      headerMap[h.trim().toLowerCase()] = idx;
    });

    const cards = [];
    for (let i = 1; i < rows.length; i++) {
      cards.push(_mapCSVRowToCard(rows[i], headerMap, i));
    }
    return cards;
  }

  // ---------------- Password Generation & Strength Meter ----------------
  function _getSecureRandomInt(maxExclusive) {
    if (maxExclusive <= 1) return 0;
    const maxValid = Math.floor(256 / maxExclusive) * maxExclusive;
    const buf = new Uint8Array(1);
    while (true) {
      window.crypto.getRandomValues(buf);
      if (buf[0] < maxValid) return buf[0] % maxExclusive;
    }
  }

  function _getSecureRandomChar(charset) {
    return charset[_getSecureRandomInt(charset.length)];
  }

  function _applyGeneratedPasswordToInput(pw, silent) {
    const input = document.getElementById("wizard-game-password");
    if (!input) return;
    input.value = pw;
    if (!silent) {
      input.type = "text";
      const toggleBtn = document.querySelector(`.btn-toggle-password[data-target="${input.id}"]`);
      if (toggleBtn) {
        toggleBtn.innerHTML = window.icons?.svg ? window.icons.svg("eye-off", 16) : "";
        const lbl = window.i18n.t("common_hide_password");
        toggleBtn.title = lbl;
        toggleBtn.setAttribute("aria-label", lbl);
        toggleBtn.setAttribute("aria-pressed", "true");
        toggleBtn.dataset.i18nTitle = "common_hide_password";
        toggleBtn.dataset.i18nAriaLabel = "common_hide_password";
      }
    }
    updatePasswordStrength(pw);
    window.wizard?.validateFieldOnInput?.(input);
    if (!silent) {
      input.focus();
      window.utils?.showToast?.(window.i18n.t("wizard_pw_generated_toast"), "success");
    }
  }

  function generateStrongPassword(options = {}) {
    const LOWER = "abcdefghijkmnopqrstuvwxyz";
    const UPPER = "ABCDEFGHJKLMNOPQRSTUVWXYZ";
    const DIGITS = "23456789";
    const SPECIAL = "!@#$%^&*()_+~=";
    const ALL = LOWER + UPPER + DIGITS + SPECIAL;

    if (!window.crypto?.getRandomValues) {
      console.error("Secure crypto API unavailable");
      return "";
    }

    const chars = [
      _getSecureRandomChar(UPPER),
      _getSecureRandomChar(LOWER),
      _getSecureRandomChar(DIGITS),
      _getSecureRandomChar(SPECIAL)
    ];
    for (let i = 0; i < 12; i++) {
      chars.push(_getSecureRandomChar(ALL));
    }
    for (let i = chars.length - 1; i > 0; i--) {
      const j = _getSecureRandomInt(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }

    const pw = chars.join("");
    _applyGeneratedPasswordToInput(pw, Boolean(options?.silent));
    return pw;
  }

  function _calcPasswordScore(pw) {
    let score = 0;
    if (pw.length >= 8) score++;
    if (pw.length >= 12) score++;
    if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
    if (/\d/.test(pw)) score++;
    if (/[^A-Za-z0-9]/.test(pw)) score++;
    return score;
  }

  function _getPasswordStrengthPresentation(score) {
    if (score <= 2) {
      return {
        width: "25%",
        color: "var(--status-danger-text, #f87171)",
        text: window.i18n.t("wizard_pw_strength_weak")
      };
    }
    if (score <= 4) {
      return {
        width: "65%",
        color: "var(--status-warning-text, #fbbf24)",
        text: window.i18n.t("wizard_pw_strength_moderate")
      };
    }
    return {
      width: "100%",
      color: "var(--status-success-text, #2dd4bf)",
      text: window.i18n.t("wizard_pw_strength_strong")
    };
  }

  function updatePasswordStrength(pw) {
    const bar = document.getElementById("password-strength-bar");
    const label = document.getElementById("password-strength-label");
    if (!bar || !label) return;

    if (!pw) {
      bar.style.width = "0%";
      bar.style.backgroundColor = "transparent";
      label.textContent = "";
      return;
    }

    const score = _calcPasswordScore(pw);
    const presentation = _getPasswordStrengthPresentation(score);

    bar.style.width = presentation.width;
    bar.style.backgroundColor = presentation.color;
    label.textContent = presentation.text;
    label.style.color = presentation.color;
  }

  function _toggleCustomDeckSizeInput(matched, size) {
    const customWrap = document.getElementById("custom-deck-size-input-wrapper");
    const customInput = document.getElementById("custom-deck-size-val");
    if (matched) {
      if (customWrap) customWrap.style.display = "none";
      return;
    }
    document.querySelectorAll('.deck-size-option[data-deck-size="custom"]').forEach(opt => {
      opt.classList.add("selected");
      opt.setAttribute("aria-pressed", "true");
    });
    if (customWrap) customWrap.style.display = "block";
    if (customInput) customInput.value = String(size);
  }

  function _setDeckSizeExplicit(size) {
    state.deckSize = size;
    let matched = false;
    document.querySelectorAll(".deck-size-option").forEach(opt => {
      const isMatch = Number.parseInt(opt.dataset.deckSize, 10) === size;
      opt.classList.toggle("selected", isMatch);
      opt.setAttribute("aria-pressed", isMatch ? "true" : "false");
      if (isMatch) matched = true;
    });
    _toggleCustomDeckSizeInput(matched, size);
  }

  const WORKSHOP_PROFILES = {
    quick_45: { gameKey: "wizard_profile_quick_45_game", size: 24, mins: 45, deck: "core", toastKey: "wizard_profile_quick_45_toast" },
    standard_90: { gameKey: "wizard_profile_standard_90_game", size: null, mins: 90, deck: "core", toastKey: "wizard_profile_standard_90_toast" },
    owasp_top10: { gameKey: "wizard_profile_owasp_top10_game", size: null, mins: 90, deck: "owasp_top10", toastKey: "wizard_profile_owasp_top10_toast" },
    owasp_llm: { gameKey: "wizard_profile_owasp_llm_game", size: null, mins: 90, deck: "owasp_llm", toastKey: "wizard_profile_owasp_llm_toast" }
  };

  async function applyWorkshopProfile(profileId) {
    const profile = WORKSHOP_PROFILES[profileId];
    if (!profile || (_presetsCatalog.length > 0 && !_presetsCatalog.some(p => p.id === profile.deck))) {
      window.wizard?.updateStickySummary?.();
      return;
    }
    const nameInput = document.getElementById("wizard-game-name");
    if (nameInput) {
      nameInput.value = window.i18n.t(profile.gameKey);
    }
    const initialSize = typeof profile.size === "number"
      ? profile.size
      : (profile.deck === "core" ? _getDefaultCoreDeckSize() : (getPresetCardCount(profile.deck) || _getDefaultCoreDeckSize()));
    _setDeckSizeExplicit(initialSize);
    window.timer?.setTimerMinutes?.(profile.mins);
    try { await selectPresetDeck(profile.deck); } catch (_) {}
    if (typeof profile.size === "number") {
      _setDeckSizeExplicit(profile.size);
    }
    window.utils?.showToast?.(window.i18n.t(profile.toastKey), "success");
    window.wizard?.updateStickySummary?.();
  }

  window.addEventListener("languageChanged", () => {
    const pwInput = document.getElementById("wizard-game-password");
    if (pwInput && pwInput.value) {
      updatePasswordStrength(pwInput.value);
    }
  });

  window.wizardPresets = {
    _state: state,
    setPresets,
    getPresetCardCount,
    getDefaultCoreDeckSize: _getDefaultCoreDeckSize,
    refreshSelectedPresetLangBanner,
    selectPresetDeck,
    renderPresetDecksSelector,
    handleCustomDeckFile,
    parseCSVDeck,
    _validateCustomDeckCards,
    generateStrongPassword,
    updatePasswordStrength,
    applyWorkshopProfile
  };
})(window);
