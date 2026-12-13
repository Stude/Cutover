/**
 * Shared Utilities for Cutover Application.
 * Includes sanitization, XSS prevention, category styling, toast notifications, and helpers.
 * Okabe-Ito colorblind-safe high contrast palette and 15 unique geometric shapes.
 */

(function (window) {
  "use strict";

let _catalogTotalCards = 0;

function getApiErrorMessage(resData, status = 0) {
  const rawCode = (resData && typeof resData === "object" && typeof resData.error_code === "string")
    ? resData.error_code.trim()
    : "";
  const statusMap = {
    400: "bad_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    408: "request_timeout",
    409: "conflict_retry",
    413: "payload_too_large",
    415: "unsupported_media_type",
    429: "rate_limited",
    500: "internal_error",
    503: "storage_unavailable"
  };
  if (rawCode) {
    const key = `error_api_${rawCode}`;
    if (window.i18n?.hasTranslation?.(key)) {
      return window.i18n.t(key);
    }
  }
  if (resData && typeof resData === "object" && typeof resData.error === "string" && resData.error.trim()) {
    return resData.error.trim();
  }
  const statusCode = statusMap[status] || "";
  if (statusCode) {
    const key = `error_api_${statusCode}`;
    if (window.i18n?.hasTranslation?.(key)) {
      return window.i18n.t(key);
    }
  }
  return window.i18n?.t ? window.i18n.t("error_api_generic") : "Request failed.";
}

function setCatalogTotalCards(count) {
  if (typeof count === "number" && count > 0) {
    _catalogTotalCards = count;
  }
}

function getCatalogTotalCards() {
  return _catalogTotalCards;
}

const CATEGORY_META = Object.create(null);

// Okabe-Ito colorblind-safe high contrast palette with 15 unique geometric shapes
// Guarantees WCAG 1.4.1 compliance (color is never the sole visual indicator) for ANY custom category set
const DYNAMIC_PALETTE = [
  { symbol: "◆", icon: "◆", color: "#0072B2", border: "#00507D", bg: "rgba(0, 114, 178, 0.15)", textDark: "#38bdf8", textLight: "#00507d" }, // Okabe-Ito Blue
  { symbol: "▲", icon: "▲", color: "#E69F00", border: "#B37B00", bg: "rgba(230, 159, 0, 0.15)", textDark: "#fcd34d", textLight: "#92400e" }, // Okabe-Ito Orange
  { symbol: "●", icon: "●", color: "#009E73", border: "#007354", bg: "rgba(0, 158, 115, 0.15)", textDark: "#34d399", textLight: "#065f46" }, // Okabe-Ito Bluish Green
  { symbol: "■", icon: "■", color: "#CC79A7", border: "#A84B7E", bg: "rgba(204, 121, 167, 0.15)", textDark: "#f472b6", textLight: "#831843" }, // Okabe-Ito Reddish Purple
  { symbol: "★", icon: "★", color: "#56B4E9", border: "#2896D4", bg: "rgba(86, 180, 233, 0.15)", textDark: "#7dd3fc", textLight: "#0369a1" }, // Okabe-Ito Sky Blue
  { symbol: "✦", icon: "✦", color: "#D55E00", border: "#9E4500", bg: "rgba(213, 94, 0, 0.15)", textDark: "#fb923c", textLight: "#9e4500" }, // Okabe-Ito Vermilion
  { symbol: "✚", icon: "✚", color: "#F0E442", border: "#B8AD18", bg: "rgba(240, 228, 66, 0.18)", textDark: "#fde047", textLight: "#854d0e" }, // Okabe-Ito Yellow
  { symbol: "✕", icon: "✕", color: "#6366F1", border: "#4338CA", bg: "rgba(99, 102, 241, 0.15)", textDark: "#a5b4fc", textLight: "#3730a3" }, // Indigo
  { symbol: "▼", icon: "▼", color: "#0D9488", border: "#0F766E", bg: "rgba(13, 148, 136, 0.15)", textDark: "#5eead4", textLight: "#115e59" }, // Teal
  { symbol: "◈", icon: "◈", color: "#E11D48", border: "#9F1239", bg: "rgba(225, 29, 72, 0.15)", textDark: "#fda4af", textLight: "#9f1239" }, // Rose
  { symbol: "⬡", icon: "⬡", color: "#D97706", border: "#92400E", bg: "rgba(217, 119, 6, 0.15)", textDark: "#fcd34d", textLight: "#78350f" }, // Amber
  { symbol: "⬟", icon: "⬟", color: "#475569", border: "#1E293B", bg: "rgba(71, 85, 105, 0.15)", textDark: "#94a3b8", textLight: "#1e293b" }, // Slate
  { symbol: "▶", icon: "▶", color: "#a855f7", border: "#7e22ce", bg: "rgba(168, 85, 247, 0.15)", textDark: "#c084fc", textLight: "#6b21a8" }, // Purple
  { symbol: "❖", icon: "❖", color: "#0284c7", border: "#0369a1", bg: "rgba(2, 132, 199, 0.15)", textDark: "#38bdf8", textLight: "#075985" }, // Sky
  { symbol: "♠", icon: "♠", color: "#ec4899", border: "#be185d", bg: "rgba(236, 72, 153, 0.15)", textDark: "#f472b6", textLight: "#9d174d" }  // Pink
];
const BUCKET_PALETTE = DYNAMIC_PALETTE;

/**
 * Calculates WCAG 2.1 relative luminance and returns accessible contrast colors
 * for dark themes, light themes, and text drawn directly over the fill color.
 */
function _relativeLuminance(r255, g255, b255) {
  const toLinear = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * toLinear(r255 / 255) + 0.7152 * toLinear(g255 / 255) + 0.0722 * toLinear(b255 / 255);
}

function _parseHexRgb(hexColor) {
  if (!hexColor || typeof hexColor !== "string") return null;
  let c = hexColor.trim().replace(/^#/, "");
  if (c.length === 3) {
    c = c.split("").map(x => x + x).join("");
  }
  if (c.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(c)) return null;
  return [
    Number.parseInt(c.slice(0, 2), 16),
    Number.parseInt(c.slice(2, 4), 16),
    Number.parseInt(c.slice(4, 6), 16)
  ];
}

function _rgbToHex(r, g, b) {
  return "#" + [r, g, b].map(x => x.toString(16).padStart(2, "0")).join("");
}

function _stepContrastChannel(val, lighten) {
  return lighten
    ? Math.min(255, Math.round(val + (255 - val) * 0.2 + 1))
    : Math.max(0, Math.floor(val * 0.85));
}

function _contrastRatio(lum, bgLum, lighten) {
  return lighten ? (lum + 0.05) / (bgLum + 0.05) : (bgLum + 0.05) / (lum + 0.05);
}

function _canStepContrast(r, g, b, lighten) {
  return lighten ? (r < 255 || g < 255 || b < 255) : (r > 0 || g > 0 || b > 0);
}

function _adjustContrastHex(rgb, bgLum, lighten) {
  let [r, g, b] = rgb;
  let lum = _relativeLuminance(r, g, b);
  while (_contrastRatio(lum, bgLum, lighten) < 4.5 && _canStepContrast(r, g, b, lighten)) {
    r = _stepContrastChannel(r, lighten);
    g = _stepContrastChannel(g, lighten);
    b = _stepContrastChannel(b, lighten);
    lum = _relativeLuminance(r, g, b);
  }
  return _rgbToHex(r, g, b);
}

function getAccessibleColors(hexColor) {
  const rgb = _parseHexRgb(hexColor);
  if (!rgb) {
    return { textDark: "#38bdf8", textLight: "#00507d", onFill: "#ffffff" };
  }
  const [baseR, baseG, baseB] = rgb;
  const lum = _relativeLuminance(baseR, baseG, baseB);

  // Account for 15% alpha pill blending over worst-case dark (#1f2330) and light (#f1f5f9) surfaces
  const darkBgLum = _relativeLuminance(31 * 0.85 + baseR * 0.15, 35 * 0.85 + baseG * 0.15, 48 * 0.85 + baseB * 0.15);
  const lightBgLum = _relativeLuminance(241 * 0.85 + baseR * 0.15, 245 * 0.85 + baseG * 0.15, 249 * 0.85 + baseB * 0.15);

  const textDark = _adjustContrastHex(rgb, darkBgLum, true);
  const textLight = _adjustContrastHex(rgb, lightBgLum, false);

  const crWhite = (1.0 + 0.05) / (lum + 0.05);
  const crDark = (lum + 0.05) / 0.05;
  const onFill = crDark >= crWhite ? "#000000" : "#ffffff";
  return { textDark, textLight, onFill };
}

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function sanitizeImageUrl(url) {
  const fallback = "/card_assets/images/card_back.webp";
  if (!url || typeof url !== "string") {
    return fallback;
  }
  const clean = url.trim();
  if (clean.includes("..") || clean === "/card_assets/images/card_back.png") {
    return fallback;
  }
  if (/^\/(card_assets\/images|static)\/[a-z0-9._/-]+\.(png|webp|svg|jpg|jpeg)$/i.test(clean)) {
    return clean;
  }
  return fallback;
}

function sanitizeHexColor(val, fallback = "#0072B2") {
  if (!val || typeof val !== "string") return fallback;
  const clean = val.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
    return clean;
  }
  return fallback;
}

function safeJsonParse(text, fallback = null) {
  if (typeof text !== "string") return fallback;
  try {
    return JSON.parse(text, (key, value) => {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        return undefined;
      }
      return value;
    });
  } catch (_) {
    return fallback;
  }
}

// Card ID helpers (support numeric 1..108 and string IDs e.g. "SEC-01", "DORA-02")
function normalizeCardId(id) { // NOSONAR: numeric deck IDs remain Number for strict membership checks while custom IDs stay String
  if (id === null || id === undefined) return "";
  const s = String(id).trim();
  if (/^\d+$/.test(s)) {
    const num = Number.parseInt(s, 10);
    return Number.isNaN(num) ? s : num;
  }
  return s;
}

function compareCardIds(a, b) {
  const na = normalizeCardId(a);
  const nb = normalizeCardId(b);
  if (typeof na === "number" && typeof nb === "number") {
    return na - nb;
  }
  return String(na).localeCompare(String(nb), undefined, { numeric: true, sensitivity: "base" });
}

function getActiveLang() {
  return window.i18n?.getLang?.() || window.i18n?.getDefaultLang?.() || "";
}

function _normalizeLangCode(raw) {
  return raw ? String(raw).trim().toLowerCase() : "";
}

function _readI18nLangContext() {
  const i18n = window.i18n;
  const supported = i18n?.getSupportedLanguages ? i18n.getSupportedLanguages() : [];
  const defLang = i18n?.getDefaultLang ? i18n.getDefaultLang() : "";
  const activeLang = i18n?.getLang ? i18n.getLang() : defLang;
  return { supported, defLang, activeLang };
}

function _getOrderedSupportedCandidates(lang) {
  const { supported, defLang, activeLang } = _readI18nLangContext();
  const reqLang = (typeof lang === "string" && lang) ? _normalizeLangCode(lang) : activeLang;
  const ordered = [];
  for (const raw of [reqLang, activeLang, defLang, ...supported]) {
    const code = _normalizeLangCode(raw);
    const allowed = supported.length === 0 || supported.includes(code);
    if (code && allowed && !ordered.includes(code)) {
      ordered.push(code);
    }
  }
  return { supported, ordered };
}

function _findLocalizedValueInObject(val, lang) {
  const { supported, ordered } = _getOrderedSupportedCandidates(lang);
  for (const code of ordered) {
    if (typeof val[code] === "string" && val[code]) {
      return val[code];
    }
  }
  if (supported.length === 0) {
    return Object.values(val).find(v => typeof v === "string" && v) || null;
  }
  return null;
}

function getLocalizedText(val, lang, fallback = "") {
  if (val === null || val === undefined) return fallback;
  if (typeof val === "string") return val;
  if (typeof val === "object") {
    const found = _findLocalizedValueInObject(val, lang);
    if (found !== null) return found;
  }
  return fallback;
}

function buildSupportedLanguageMap(text) {
  const supported = window.i18n?.getSupportedLanguages ? window.i18n.getSupportedLanguages() : [];
  const defLang = window.i18n?.getDefaultLang ? window.i18n.getDefaultLang() : "";
  const activeLang = window.i18n?.getLang ? window.i18n.getLang() : "";
  const langs = Array.from(new Set([...supported, activeLang, defLang].filter(Boolean)));
  const strVal = String(text ?? "");
  if (langs.length === 0) return strVal;
  const map = {};
  for (const code of langs) {
    map[code] = strVal;
  }
  return map;
}

function _isNonEmptyLangStr(mapping, lang, allowEmptyStr = false) {
  if (!mapping || typeof mapping !== "object" || !Object.prototype.hasOwnProperty.call(mapping, lang)) {
    return false;
  }
  const val = mapping[lang];
  if (typeof val !== "string") return false;
  return allowEmptyStr ? true : val.trim().length > 0;
}

function _hasNonEmptyDict(obj) {
  return Boolean(obj && typeof obj === "object" && Object.keys(obj).length > 0);
}

function _resolveInspectTargetLangs(supportedLanguages) {
  const rawLangs = Array.isArray(supportedLanguages) && supportedLanguages.length > 0
    ? supportedLanguages
    : (window.i18n?.getSupportedLanguages ? window.i18n.getSupportedLanguages() : []);
  const langs = Array.from(new Set(rawLangs.map(_normalizeLangCode).filter(Boolean)));
  if (langs.length > 0) return langs;
  const active = _normalizeLangCode(window.i18n?.getLang?.());
  return active ? [active] : [];
}

function _deckHasLocalizedFields(cards) {
  return cards.some(c =>
    Boolean(c && typeof c === "object" && (_hasNonEmptyDict(c.title) || _hasNonEmptyDict(c.description) || _hasNonEmptyDict(c.category_name)))
  );
}

function _cardSupportsInspectLang(c, lang, requireNonEmptyDesc) {
  if (!c || typeof c !== "object") return false;
  if (_hasNonEmptyDict(c.title) && !_isNonEmptyLangStr(c.title, lang)) return false;
  if (_hasNonEmptyDict(c.category_name) && !_isNonEmptyLangStr(c.category_name, lang)) return false;
  if (_hasNonEmptyDict(c.description) && !_isNonEmptyLangStr(c.description, lang, !requireNonEmptyDesc)) return false;
  return true;
}

function _buildDeckInspectSummary(availableLanguages, missingLanguages) {
  const isCompatible = availableLanguages.length > 0;
  let status = "ok";
  if (!isCompatible) {
    status = "error";
  } else if (missingLanguages.length > 0) {
    status = "warning";
  }
  return {
    status,
    isLanguageNeutral: false,
    availableLanguages,
    missingLanguages,
    isCompatible
  };
}

function inspectDeckLanguages(cards, supportedLanguages, options = {}) {
  const effectiveLangs = _resolveInspectTargetLangs(supportedLanguages);
  const requireNonEmptyDesc = Boolean(options?.requireNonEmptyDesc);

  if (effectiveLangs.length === 0) {
    return { status: "ok", isLanguageNeutral: true, availableLanguages: [], missingLanguages: [], isCompatible: true };
  }
  if (!Array.isArray(cards) || cards.length === 0) {
    return { status: "error", isLanguageNeutral: false, availableLanguages: [], missingLanguages: effectiveLangs.slice(), isCompatible: false };
  }
  if (!_deckHasLocalizedFields(cards)) {
    return { status: "ok", isLanguageNeutral: true, availableLanguages: effectiveLangs.slice(), missingLanguages: [], isCompatible: true };
  }

  const availableLanguages = [];
  const missingLanguages = [];
  for (const lang of effectiveLangs) {
    const allOk = cards.every(c => _cardSupportsInspectLang(c, lang, requireNonEmptyDesc));
    (allOk ? availableLanguages : missingLanguages).push(lang);
  }
  return _buildDeckInspectSummary(availableLanguages, missingLanguages);
}

// Collision-free sequential dynamic allocation for custom categories
const _dynamicCategoryMap = new Map();
let _nextDynamicPaletteIdx = 0;

// Collision-free sequential dynamic allocation for custom buckets
const _dynamicBucketMap = new Map();
let _nextDynamicBucketIdx = 0;

function resetDynamicCategories() {
  _dynamicCategoryMap.clear();
  _nextDynamicPaletteIdx = 0;
  _dynamicBucketMap.clear();
  _nextDynamicBucketIdx = 0;
}

function getCardMeta(category) {
  if (!category) {
    return { symbol: "●", icon: "●", color: "#94a3b8", border: "#475569", bg: "rgba(148, 163, 184, 0.15)", textDark: "#cbd5e1", textLight: "#334155" };
  }
  if (typeof category === "string" && Object.hasOwn(CATEGORY_META, category)) {
    return CATEGORY_META[category];
  }
  const catObj = getCategoryNameObject(category);
  const variants = Array.from(new Set(
    Object.values(catObj)
      .filter(v => typeof v === "string" && v.trim())
      .map(v => v.trim())
  ));
  if (typeof category === "string" && category.trim() && !variants.includes(category.trim())) {
    variants.push(category.trim());
  }
  for (const variant of variants) {
    if (Object.hasOwn(CATEGORY_META, variant)) {
      return CATEGORY_META[variant];
    }
  }
  for (const variant of variants) {
    if (_dynamicCategoryMap.has(variant)) {
      return _dynamicCategoryMap.get(variant);
    }
  }
  const canonKey = variants[0] || String(category).trim();
  const assigned = DYNAMIC_PALETTE[_nextDynamicPaletteIdx % DYNAMIC_PALETTE.length];
  _nextDynamicPaletteIdx++;
  _dynamicCategoryMap.set(canonKey, assigned);
  for (const variant of variants) {
    _dynamicCategoryMap.set(variant, assigned);
  }
  return assigned;
}

// Bucket styling reuses DYNAMIC_PALETTE (defined above) to avoid duplicate Okabe-Ito palette tables.

function _collectLowerNameVariants(nameVal) {
  if (typeof nameVal === "string" && nameVal.trim()) {
    return [nameVal.trim().toLowerCase()];
  }
  if (nameVal && typeof nameVal === "object") {
    return Object.values(nameVal)
      .filter(v => typeof v === "string" && v.trim())
      .map(v => v.trim().toLowerCase());
  }
  return [];
}

function _parseBucketInput(bucketOrId) {
  let bId = "";
  let bColor = null;
  let bNames = [];
  if (typeof bucketOrId === "object" && bucketOrId !== null) {
    bId = String(bucketOrId.id || "");
    bColor = bucketOrId.color || null;
    bNames = _collectLowerNameVariants(bucketOrId.name);
  } else {
    bId = String(bucketOrId || "");
  }

  const canonicalId = bId.trim();
  return { bColor, bNames, canonicalId };
}

function _findBucketIndexInList(allBuckets, canonicalId, bNames) {
  return allBuckets.findIndex(b => {
    const cbid = typeof b === "object" ? String(b.id || "") : String(b || "");
    if (cbid === canonicalId) return true;
    if (bNames.length > 0 && typeof b === "object" && b?.name) {
      const targetNames = _collectLowerNameVariants(b.name);
      if (targetNames.some(n => bNames.includes(n))) return true;
    }
    return false;
  });
}

function _resolveBucketIndex(canonicalId, bNames, index, allBuckets) {
  let idx = (typeof index === "number" && index >= 0) ? index : -1;
  if (idx === -1 && Array.isArray(allBuckets)) {
    idx = _findBucketIndexInList(allBuckets, canonicalId, bNames);
  }

  if (idx === -1) {
    if (_dynamicBucketMap.has(canonicalId)) {
      idx = _dynamicBucketMap.get(canonicalId);
    } else {
      idx = _nextDynamicBucketIdx++;
      _dynamicBucketMap.set(canonicalId, idx);
    }
  }
  return idx;
}

function _computeBucketColors(pItem, bColor) {
  const isValidHex = typeof bColor === "string" && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(bColor.trim());
  const effectiveColor = isValidHex ? bColor.trim() : pItem.color;
  const accColors = getAccessibleColors(effectiveColor);

  let effectiveBorder = pItem.border;
  let effectiveBg = pItem.bg;
  if (effectiveColor.toLowerCase() !== pItem.color.toLowerCase()) {
    effectiveBorder = accColors.textLight;
    let hex = effectiveColor.replace(/^#/, "");
    if (hex.length === 3) hex = hex.split("").map(ch => ch + ch).join("");
    const cr = Number.parseInt(hex.slice(0, 2), 16) || 0;
    const cg = Number.parseInt(hex.slice(2, 4), 16) || 0;
    const cb = Number.parseInt(hex.slice(4, 6), 16) || 0;
    effectiveBg = `rgba(${cr}, ${cg}, ${cb}, 0.15)`;
  }
  return { effectiveColor, effectiveBorder, effectiveBg, accColors };
}

function getBucketMeta(bucketOrId, index, allBuckets) {
  const { bColor, bNames, canonicalId } = _parseBucketInput(bucketOrId);
  const idx = _resolveBucketIndex(canonicalId, bNames, index, allBuckets);
  const pItem = BUCKET_PALETTE[idx % BUCKET_PALETTE.length];
  const { effectiveColor, effectiveBorder, effectiveBg, accColors } = _computeBucketColors(pItem, bColor);

  return {
    index: idx + 1,
    symbol: pItem.symbol,
    color: effectiveColor,
    border: effectiveBorder,
    bg: effectiveBg,
    textDark: accColors.textDark,
    textLight: accColors.textLight,
    onFill: accColors.onFill
  };
}

function _createToastActionBtn(options, toast) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "toast-action-btn";
  btn.textContent = options.actionLabel;
  btn.addEventListener?.("click", (e) => {
    e.stopPropagation();
    try {
      options.onAction();
    } catch (err) {
      console.error("Toast action failed:", err);
    }
    toast.style.opacity = "0";
    toast.style.transform = "translateY(10px)";
    setTimeout(() => toast.remove(), 200);
  });
  return btn;
}

let _lastToastKey = "";
let _lastToastTime = 0;

function _getOrCreateToastContainer() {
  let container = document.getElementById("toast-container");
  if (container) return container;
  container = document.createElement("div");
  container.id = "toast-container";
  container.className = "toast-container";
  container.setAttribute("popover", "manual");
  container.setAttribute("role", "region");
  container.setAttribute("aria-label", window.i18n?.t ? window.i18n.t("common_notifications_aria") : "Notifications");
  container.dataset.i18nAriaLabel = "common_notifications_aria";
  document.body.appendChild(container);
  return container;
}

function _buildToastElement(message, type, options) {
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  const liveRole = (type === "error" || type === "warning") ? "alert" : "status";
  const iconNameMap = { success: "check-circle", warning: "alert-triangle", error: "x", info: "info" };
  const iconName = iconNameMap[type] || "info";
  if (typeof toast.appendChild !== "function") {
    toast.setAttribute("role", liveRole);
    toast.textContent = message;
    return toast;
  }
  if (window.icons?.svg) {
    const iconWrap = document.createElement("span");
    iconWrap.className = "toast-icon";
    iconWrap.setAttribute("aria-hidden", "true");
    iconWrap.innerHTML = window.icons.svg(iconName, 16);
    toast.appendChild(iconWrap);
  }
  const textSpan = document.createElement("span");
  textSpan.className = "toast-message";
  textSpan.setAttribute("role", liveRole);
  textSpan.textContent = message;
  toast.appendChild(textSpan);
  if (options?.actionLabel && typeof options.onAction === "function") {
    toast.classList.add("toast-with-action");
    toast.appendChild(_createToastActionBtn(options, toast));
  }
  return toast;
}

function _showToastPopover(container) {
  if (typeof container.showPopover !== "function") return;
  try {
    if (container.matches?.(":popover-open") && typeof container.hidePopover === "function") {
      container.hidePopover();
    }
    container.showPopover();
  } catch (_) {
    /* Fallback for unsupported/disconnected environments */
  }
}

function _hideToastPopoverIfEmpty(container) {
  if (
    container.children?.length === 0
    && typeof container.hidePopover === "function"
    && container.matches?.(":popover-open")
  ) {
    try {
      container.hidePopover();
    } catch (_) {
      /* Ignore */
    }
  }
}

function showToast(message, type = "info", options = {}) {
  const now = Date.now();
  const toastKey = `${type}:${message}`;
  if (toastKey === _lastToastKey && now - _lastToastTime < 1000 && !options?.actionLabel) {
    return;
  }
  _lastToastKey = toastKey;
  _lastToastTime = now;

  const container = _getOrCreateToastContainer();
  const toast = _buildToastElement(message, type, options);
  container.appendChild?.(toast);
  _showToastPopover(container);

  const rAF = (typeof requestAnimationFrame === "function")
    ? requestAnimationFrame
    : (fn => setTimeout(fn, 16));
  rAF(() => {
    toast.style.opacity = "1";
    toast.style.transform = "translateY(0)";
  });

  const defaultDuration = options?.actionLabel ? 5500 : 3500;
  const hasCustomDuration = typeof options?.duration === "number" && options.duration > 0;
  const duration = hasCustomDuration ? options.duration : defaultDuration;

  let dismissTimer = null;
  const dismissToast = () => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(10px)";
    setTimeout(() => {
      toast.remove();
      _hideToastPopoverIfEmpty(container);
    }, 300);
  };
  const scheduleDismiss = () => {
    clearTimeout(dismissTimer);
    dismissTimer = setTimeout(dismissToast, duration);
  };
  if (typeof toast.addEventListener === "function") {
    toast.addEventListener("mouseenter", () => clearTimeout(dismissTimer));
    toast.addEventListener("mouseleave", scheduleDismiss);
    toast.addEventListener("focusin", () => clearTimeout(dismissTimer));
    toast.addEventListener("focusout", scheduleDismiss);
  }
  scheduleDismiss();
}

function _showCopySuccess(successMsg) {
  showToast(successMsg || (window.i18n ? window.i18n.t("common_copied_toast") : "Copied!"), "success");
}

function _showCopyFailure() {
  showToast(window.i18n?.t ? window.i18n.t("common_copy_failed_toast") : "Copy failed", "error");
}

function copyToClipboard(textOrPromise, successMsg) {
  if (textOrPromise && typeof textOrPromise.then === "function") {
    if (typeof globalThis.ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const blobPromise = textOrPromise.then((t) => new Blob([String(t)], { type: "text/plain" }));
      navigator.clipboard.write([new globalThis.ClipboardItem({ "text/plain": blobPromise })])
        .then(() => _showCopySuccess(successMsg))
        .catch(() => textOrPromise.then((t) => fallbackCopy(String(t), successMsg)).catch(_showCopyFailure));
      return;
    }
    textOrPromise.then((t) => copyToClipboard(String(t), successMsg)).catch(_showCopyFailure);
    return;
  }
  const text = String(textOrPromise ?? "");
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      _showCopySuccess(successMsg);
    }).catch(() => fallbackCopy(text, successMsg));
  } else {
    fallbackCopy(text, successMsg);
  }
}

function fallbackCopy(text, successMsg) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.readOnly = true;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  if (typeof ta.setSelectionRange === "function") {
    ta.setSelectionRange(0, text.length);
  }
  try {
    const ok = document.execCommand("copy"); // NOSONAR: Legacy fallback when navigator.clipboard is unavailable
    if (ok) {
      _showCopySuccess(successMsg);
    } else {
      _showCopyFailure();
    }
  } catch (_) {
    _showCopyFailure();
  }
  ta.remove();
}

const STANDARD_CATEGORIES = [];

const DEFAULT_WORKSHOP_BUCKETS = [];

function _normalizeCategoryStyle(entry) {
  const symbol = entry?.symbol || entry?.icon || "●";
  return {
    symbol,
    icon: entry?.icon || symbol,
    color: entry?.color || "#0072B2",
    border: entry?.border || "#00507D",
    bg: entry?.bg || "rgba(0, 114, 178, 0.15)",
    textDark: entry?.textDark || "#38bdf8",
    textLight: entry?.textLight || "#00507d"
  };
}

function _normalizeDefaultBucket(b) {
  const hasNameObj = Boolean(b.name && typeof b.name === "object");
  return {
    id: String(b.id || ""),
    name: hasNameObj ? { ...b.name } : buildSupportedLanguageMap(b.name || ""),
    color: b.color || "#0072B2"
  };
}

function _applyDefaultBuckets(defaultBuckets) {
  if (!Array.isArray(defaultBuckets)) return;
  DEFAULT_WORKSHOP_BUCKETS.length = 0;
  for (const b of defaultBuckets) {
    if (b && typeof b === "object") {
      DEFAULT_WORKSHOP_BUCKETS.push(_normalizeDefaultBucket(b));
    }
  }
}

function _applyStandardCategories(standardCategories) {
  if (!Array.isArray(standardCategories)) return;
  STANDARD_CATEGORIES.length = 0;
  for (const c of standardCategories) {
    if (!c || typeof c !== "object" || !c.id) continue;
    const names = (c.name && typeof c.name === "object") ? { ...c.name } : {};
    STANDARD_CATEGORIES.push({ id: String(c.id), name: names, ...names });
  }
}

function _registerSingleCategoryNames(item) {
  const canonId = item?.id;
  const baseStyle = typeof canonId === "string" && Object.hasOwn(CATEGORY_META, canonId) ? CATEGORY_META[canonId] : null;
  if (!baseStyle || !item?.name || typeof item.name !== "object") return;
  for (const locName of Object.values(item.name)) {
    if (typeof locName === "string" && locName && !Object.hasOwn(CATEGORY_META, locName)) {
      CATEGORY_META[locName] = baseStyle;
    }
  }
}

function _registerLocalizedCategoryStyles(items) {
  if (!Array.isArray(items)) return;
  for (const item of items) {
    _registerSingleCategoryNames(item);
  }
}

function _applyCategoryMeta(categoryMeta, presets) {
  if (!categoryMeta || typeof categoryMeta !== "object") return;
  for (const key of Object.keys(CATEGORY_META)) {
    delete CATEGORY_META[key];
  }
  for (const [canon, entry] of Object.entries(categoryMeta)) {
    if (entry && typeof entry === "object") {
      CATEGORY_META[canon] = _normalizeCategoryStyle(entry);
    }
  }
  _registerLocalizedCategoryStyles(STANDARD_CATEGORIES);
  if (Array.isArray(presets)) {
    for (const preset of presets) {
      _registerLocalizedCategoryStyles(preset?.default_categories);
    }
  }
}

function setConfigData(cfg) {
  if (!cfg || typeof cfg !== "object") return;
  if (typeof cfg.total_cards === "number" && cfg.total_cards > 0) {
    setCatalogTotalCards(cfg.total_cards);
  }
  _applyDefaultBuckets(cfg.default_buckets);
  _applyStandardCategories(cfg.standard_categories);
  _applyCategoryMeta(cfg.category_meta, cfg.presets);
}

function getDefaultCoreCategories(lang) {
  const defLang = window.i18n?.getDefaultLang ? window.i18n.getDefaultLang() : "";
  const activeLang = window.i18n?.getLang ? window.i18n.getLang() : defLang;
  const resolvedLang = (typeof lang === "string" && lang) ? lang : activeLang;
  return STANDARD_CATEGORIES.map(c => getLocalizedText(c.name || c, resolvedLang, c.id || ""));
}

function _isViewDisplayed(el) {
  return Boolean(el && (el.style?.display === "block" || el.style?.display === "flex"));
}

function detectActiveView() {
  const fromApp = window.app?.getActiveView?.() || document.body?.dataset?.activeView;
  if (fromApp) return fromApp;
  if (_isViewDisplayed(document.getElementById("view-merge"))) return "merge";
  if (_isViewDisplayed(document.getElementById("view-facilitator"))) return "facilitator";
  return "";
}

function escapeCssAttr(val) {
  const str = String(val ?? "");
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(str);
  }
  return str.replace(/["\\\]\n\r\t]/g, "\\$&");
}

function _extractStringsMap(obj, defaults = {}) {
  const out = { ...defaults };
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "string" && v) out[k] = v;
  }
  return out;
}

function _findRegistryCategoryName(clean) {
  const registry = window.cardComponent?.globalCardsRegistry;
  if (!registry) return null;
  for (const card of Object.values(registry)) {
    if (!card?.category_name || typeof card.category_name !== "object") continue;
    const vals = Object.values(card.category_name).filter(v => typeof v === "string");
    if (card.category === clean || vals.includes(clean)) {
      return _extractStringsMap(card.category_name);
    }
  }
  return null;
}

function _findStandardCategoryNames(clean) {
  const matched = STANDARD_CATEGORIES.find(sc => {
    if (sc.id === clean) return true;
    const names = sc.name || sc;
    return Object.values(names).some(v => v === clean);
  });
  return matched ? _extractStringsMap(matched.name || matched) : null;
}

function getCategoryNameObject(catInput) {
  if (!catInput) return {};
  if (typeof catInput === "object") {
    return _extractStringsMap(catInput);
  }
  const clean = String(catInput).trim();
  if (!clean) return {};
  const fromStd = _findStandardCategoryNames(clean);
  if (fromStd) return fromStd;
  const fromReg = _findRegistryCategoryName(clean);
  if (fromReg) return fromReg;
  const fallbackMap = buildSupportedLanguageMap(clean);
  return typeof fallbackMap === "object" ? fallbackMap : {};
}

function translateCategory(category, targetLang) {
  const catObj = getCategoryNameObject(category);
  const lang = targetLang || (window.i18n?.getLang ? window.i18n.getLang() : "");
  const fallback = typeof category === "string" ? category : "";
  return getLocalizedText(catObj, lang, fallback);
}

function resolveCardCategoryLabel(card, lang, fallback = "") {
  if (!card) return fallback;
  if (card.category_name) {
    const cn = getLocalizedText(card.category_name, lang, "");
    if (cn) return cn;
  }
  if (card.category) {
    const tr = translateCategory(card.category, lang);
    if (tr) return tr;
  }
  if (typeof card.category === "object" && card.category !== null) {
    return getLocalizedText(card.category, lang, fallback);
  }
  return card.category || fallback;
}

function getPasswordToggleLabel(isHide) {
  if (isHide) {
    return window.i18n.t("common_hide_password");
  }
  return window.i18n.t("common_show_password");
}

function _applyPasswordToggleButtonState(btn, isRevealed) {
  if (!btn) return;
  const iconName = isRevealed ? "eye-off" : "eye";
  const key = isRevealed ? "common_hide_password" : "common_show_password";
  btn.innerHTML = window.icons?.svg ? window.icons.svg(iconName, 16) : "";
  const lbl = getPasswordToggleLabel(isRevealed);
  btn.title = lbl;
  btn.setAttribute("aria-label", lbl);
  btn.setAttribute("aria-pressed", isRevealed ? "true" : "false");
  btn.dataset.i18nTitle = key;
  btn.dataset.i18nAriaLabel = key;
}

function togglePasswordVisibility(inputId, btn) {
  const input = typeof inputId === "string" ? document.getElementById(inputId) : inputId;
  if (!input) return;
  const isRevealed = input.type === "password";
  input.type = isRevealed ? "text" : "password";
  _applyPasswordToggleButtonState(btn, isRevealed);
}

function clearPasswordInput(inputId) {
  const input = typeof inputId === "string" ? document.getElementById(inputId) : inputId;
  if (!input) return;
  input.value = "";
  input.type = "password";
  const toggleBtn = input.id
    ? document.querySelector(`.btn-toggle-password[data-target="${escapeCssAttr(input.id)}"]`)
    : null;
  _applyPasswordToggleButtonState(toggleBtn, false);
  if (input.id === "wizard-game-password") {
    if (window.wizardPresets?.updatePasswordStrength) {
      window.wizardPresets.updatePasswordStrength("");
    } else {
      const bar = document.getElementById("password-strength-bar");
      const label = document.getElementById("password-strength-label");
      if (bar) {
        bar.style.width = "0%";
        bar.style.backgroundColor = "transparent";
      }
      if (label) {
        label.textContent = "";
      }
    }
  }
}

const ModalFocusTrap = {
  _trapStack: [],
  activate(modalEl) {
    if (!modalEl) return;
    if (this._trapStack.length > 0 && this._trapStack.at(-1)?.modalEl === modalEl) {
      return;
    }
    const previousFocused = document.activeElement;
    this._trapStack.push({ modalEl, previousFocused });
    const focusable = this._getFocusable(modalEl);
    if (focusable.length > 0) {
      const preferred = focusable.find(el => el.hasAttribute("autofocus"))
        || focusable.find(el => el.matches?.(".modal-close-floating-btn, .modal-close-btn, [data-action*='close']"))
        || focusable.find(el => !el.classList?.contains("modal-nav-fixed-btn"))
        || focusable[0];
      preferred.focus();
    }
  },
  deactivate(specificModalEl = null, options = {}) {
    if (this._trapStack.length === 0) return;
    let entry;
    if (specificModalEl) {
      const idx = this._trapStack.findIndex(item => item.modalEl === specificModalEl);
      if (idx !== -1) {
        entry = this._trapStack.splice(idx, 1)[0];
      } else {
        return;
      }
    } else {
      entry = this._trapStack.pop();
    }
    if (options?.restoreFocus !== false && typeof entry?.previousFocused?.focus === "function" && entry.previousFocused.isConnected !== false) {
      try {
        entry.previousFocused.focus();
      } catch (_) {
        /* Best-effort element focus restore */
      }
    }
  },
  _getFocusable(el) {
    return Array.from(el.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter(node => {
      const style = window.getComputedStyle ? window.getComputedStyle(node) : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) return false;
      return node.offsetParent !== null || style?.position === "fixed";
    });
  },
  handleKey(e) {
    if (e.key !== "Tab" || this._trapStack.length === 0) return;
    const current = this._trapStack.at(-1);
    const focusable = this._getFocusable(current.modalEl);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (e.shiftKey) {
      if (document.activeElement === first || !current.modalEl.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !current.modalEl.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  }
};
let _monotonicCounter = 0;
function generateSecureId(prefix = "id") {
  const timeMs = Date.now();
  _monotonicCounter = (_monotonicCounter + 1) % 1000000;
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const arr = new Uint32Array(2);
    crypto.getRandomValues(arr);
    return `${prefix}_${timeMs}_${arr[0].toString(36)}${arr[1].toString(36).slice(0, 4)}_${_monotonicCounter.toString(36)}`;
  }
  return `${prefix}_${timeMs}_${_monotonicCounter.toString(36)}`;
}

function _isStorageEntryExpired(raw, now) {
  if (!raw) return false;
  const parsed = safeJsonParse(raw, null);
  return !!(
    parsed
    && typeof parsed === "object"
    && (parsed._hasTtl || parsed.expiresAt)
    && typeof parsed.expiresAt === "number"
    && now > parsed.expiresAt
  );
}

function _parseTtlStoredValue(key, raw, defaultValue) {
  if (!raw.startsWith("{")) return raw;
  const parsed = safeJsonParse(raw, null);
  if (!parsed || typeof parsed !== "object" || !parsed._hasTtl || typeof parsed.expiresAt !== "number") {
    return raw;
  }
  if (Date.now() > parsed.expiresAt) {
    window.localStorage.removeItem(key);
    return defaultValue;
  }
  return parsed.val;
}

const RETENTION_MS = 24 * 60 * 60 * 1000;

const storage = {
  _inMemoryLocal: {},
  _inMemorySession: {},

  clearMemory() {
    this._inMemoryLocal = {};
    this._inMemorySession = {};
  },

  get(key, defaultValue = null) {
    try {
      if (typeof window === "undefined" || !window.localStorage) {
        return this._inMemoryLocal[key] !== undefined ? this._inMemoryLocal[key] : defaultValue;
      }
      const raw = window.localStorage.getItem(key);
      if (raw === null || raw === undefined) return defaultValue;
      return _parseTtlStoredValue(key, raw, defaultValue);
    } catch (_) {
      return this._inMemoryLocal[key] !== undefined ? this._inMemoryLocal[key] : defaultValue;
    }
  },

  getJson(key, fallback = null) {
    const val = this.get(key, null);
    if (val === null || val === undefined) return fallback;
    if (typeof val === "string") return safeJsonParse(val, fallback);
    return val;
  },

  set(key, value, ttlMs = null) {
    try {
      let storeVal = value;
      if (typeof ttlMs === "number" && ttlMs > 0) {
        storeVal = JSON.stringify({
          _hasTtl: true,
          expiresAt: Date.now() + ttlMs,
          val: value
        });
      } else if (typeof value !== "string") {
        storeVal = JSON.stringify(value);
      }
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(key, storeVal);
      }
      this._inMemoryLocal[key] = value;
      return true;
    } catch (_) {
      this._inMemoryLocal[key] = value;
      return false;
    }
  },

  remove(key) {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(key);
      }
      delete this._inMemoryLocal[key];
      return true;
    } catch (_) {
      delete this._inMemoryLocal[key];
      return false;
    }
  },

  getSession(key, defaultValue = null) {
    try {
      if (typeof window === "undefined" || !window.sessionStorage) {
        return this._inMemorySession[key] !== undefined ? this._inMemorySession[key] : defaultValue;
      }
      const raw = window.sessionStorage.getItem(key);
      return (raw !== null && raw !== undefined) ? raw : defaultValue;
    } catch (_) {
      return this._inMemorySession[key] !== undefined ? this._inMemorySession[key] : defaultValue;
    }
  },

  setSession(key, value) {
    try {
      const storeVal = (typeof value === "string") ? value : JSON.stringify(value);
      if (typeof window !== "undefined" && window.sessionStorage) {
        window.sessionStorage.setItem(key, storeVal);
      }
      this._inMemorySession[key] = value;
      return true;
    } catch (_) {
      this._inMemorySession[key] = value;
      return false;
    }
  },

  removeSession(key) {
    try {
      if (typeof window !== "undefined" && window.sessionStorage) {
        window.sessionStorage.removeItem(key);
      }
      delete this._inMemorySession[key];
      return true;
    } catch (_) {
      delete this._inMemorySession[key];
      return false;
    }
  },

  sweepExpired() {
    try {
      if (typeof window === "undefined" || !window.localStorage) return;
      const now = Date.now();
      const keysToPurge = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && _isStorageEntryExpired(window.localStorage.getItem(k), now)) {
          keysToPurge.push(k);
        }
      }
      keysToPurge.forEach(k => window.localStorage.removeItem(k));
    } catch (_) {
      /* Best-effort TTL sweep; ignore SecurityError in restricted contexts */
    }
  },

  removeByPrefixes(prefixes, area = "local") {
    if (!Array.isArray(prefixes) || prefixes.length === 0) return;
    const isSession = area === "session";
    const memMap = isSession ? this._inMemorySession : this._inMemoryLocal;
    for (const k of Object.keys(memMap)) {
      if (prefixes.some(p => k.startsWith(p))) delete memMap[k];
    }
    try {
      const store = typeof window !== "undefined" ? (isSession ? window.sessionStorage : window.localStorage) : null;
      if (!store) return;
      const toRemove = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && prefixes.some(p => k.startsWith(p))) toRemove.push(k);
      }
      toRemove.forEach(k => store.removeItem(k));
    } catch (_) {
      /* Best-effort prefix removal; ignore SecurityError in restricted contexts */
    }
  },

  clearSession() {
    this._inMemorySession = {};
    try {
      if (typeof window !== "undefined" && window.sessionStorage) {
        window.sessionStorage.clear();
      }
    } catch (_) {
      /* Best-effort session clear; ignore SecurityError in restricted contexts */
    }
  }
};

let _appDialogResolver = null;
let _appDialogCancelBound = false;

function _getConfirmButtonText(isAlert) {
  if (!window.i18n?.t) {
    return isAlert ? "NO TRANSLATION(common_ok_btn)" : "NO TRANSLATION(common_confirm_btn)";
  }
  return isAlert ? window.i18n.t("common_ok_btn") : window.i18n.t("common_confirm_btn");
}

function _populateConfirmDialog(title, message, isAlert) {
  const titleEl = document.getElementById("app-dialog-title");
  const descEl = document.getElementById("app-dialog-desc");
  const cancelBtn = document.getElementById("app-dialog-cancel-btn");
  const confirmBtn = document.getElementById("app-dialog-confirm-btn");

  if (titleEl) titleEl.textContent = title || window.i18n.t("common_confirmation_title");
  if (descEl) descEl.textContent = message || "";
  if (cancelBtn) cancelBtn.style.display = isAlert ? "none" : "inline-block";
  if (confirmBtn) {
    confirmBtn.textContent = _getConfirmButtonText(isAlert);
  }
}

function showAppConfirm(title, message, isAlert = false) {
  return new Promise((resolve) => {
    const dialog = document.getElementById("app-dialog-modal");
    if (!dialog) {
      if (isAlert) {
        window.alert(`${title}\n\n${message}`);
        resolve(true);
      } else {
        resolve(window.confirm(`${title}\n\n${message}`));
      }
      return;
    }

    if (_appDialogResolver) {
      const prevResolver = _appDialogResolver;
      _appDialogResolver = null;
      prevResolver(false);
    }

    _populateConfirmDialog(title, message, isAlert);

    if (!_appDialogCancelBound) {
      _appDialogCancelBound = true;
      dialog._cancelBound = true;
      dialog.addEventListener("cancel", (e) => {
        e.preventDefault();
        closeAppDialog(false);
      });
    }

    _appDialogResolver = resolve;
    openDialog(dialog);
    const confirmBtn = document.getElementById("app-dialog-confirm-btn");
    if (confirmBtn) {
      confirmBtn.focus();
    }
  });
}

function closeAppDialog(confirmed = false) {
  const dialog = document.getElementById("app-dialog-modal");
  if (dialog) {
    closeDialog(dialog);
  }
  if (_appDialogResolver) {
    const r = _appDialogResolver;
    _appDialogResolver = null;
    r(confirmed);
  }
}

const _dialogOpenerMap = new WeakMap();

function _handleDialogCancel(dialog, e) {
  e.preventDefault();
  const activeEl = document.activeElement;
  const tag = activeEl?.tagName ? activeEl.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA") {
    activeEl.blur();
    return;
  }
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    if (typeof document.exitFullscreen === "function") {
      document.exitFullscreen().catch(() => {});
    } else if (typeof document.webkitExitFullscreen === "function") {
      document.webkitExitFullscreen();
    }
    return;
  }
  if (window.appModals?.closeModal) {
    window.appModals.closeModal(dialog.id);
  } else {
    closeDialog(dialog);
  }
}

function openDialog(dialogOrId, openerEl) {
  const dialog = typeof dialogOrId === "string" ? document.getElementById(dialogOrId) : dialogOrId;
  if (!dialog) return;

  const opener = openerEl || document.activeElement;
  if (opener && typeof opener === "object") {
    _dialogOpenerMap.set(dialog, opener);
  }

  if (!dialog._cancelBound) {
    dialog._cancelBound = true;
    dialog.addEventListener("cancel", (e) => _handleDialogCancel(dialog, e));
  }

  dialog.removeAttribute("aria-hidden");
  dialog.classList.add("open");
  dialog.style.display = "flex";

  if (typeof dialog.showModal === "function" && !dialog.open) {
    try {
      dialog.showModal();
    } catch (_) {
      /* Fallback for environments without showModal */
    }
  }

  ModalFocusTrap.activate(dialog);
}

function closeDialog(dialogOrId) {
  const dialog = typeof dialogOrId === "string" ? document.getElementById(dialogOrId) : dialogOrId;
  if (!dialog) return;

  ModalFocusTrap.deactivate(dialog, { restoreFocus: false });

  dialog.classList.remove("open");
  dialog.style.display = "none";

  if (typeof dialog.close === "function" && dialog.open) {
    try {
      dialog.close();
    } catch (_) {
      /* Fallback */
    }
  }

  dialog.setAttribute("aria-hidden", "true");

  const opener = _dialogOpenerMap.get(dialog);
  if (opener && typeof opener.focus === "function") {
    _dialogOpenerMap.delete(dialog);
    try {
      opener.focus();
    } catch (_) {
      /* Ignore focus restore failure */
    }
  }
}

function announceToScreenReader(message) {
  const el = document.getElementById("sr-announcer");
  if (!el || !message) return;
  el.textContent = "";
  setTimeout(() => {
    el.textContent = message;
  }, 50);
}

document.addEventListener("keydown", (e) => ModalFocusTrap.handleKey(e));

// Automatically sweep expired local storage entries on script load
try {
  storage.sweepExpired();
} catch (_) {}

const _DYNAMIC_STYLE_PROPS = [
  ["data-bg-color", "backgroundColor", ""],
  ["data-text-color", "color", ""],
  ["data-border-color", "borderColor", ""],
  ["data-border-left-color", "borderLeftColor", ""],
  ["data-border-top-color", "borderTopColor", ""],
  ["data-top-pct", "top", "%"],
  ["data-left-pct", "left", "%"],
  ["data-flex-grow", "flexGrow", ""]
];

const _DYNAMIC_CSS_VARS = [
  ["data-badge-dark", "--badge-text-dark"],
  ["data-badge-light", "--badge-text-light"],
  ["data-cat-color", "--cat-color"],
  ["data-cat-border", "--cat-border"],
  ["data-pill-dot", "--pill-dot"],
  ["data-pill-on-fill", "--pill-on-fill"],
  ["data-node-color", "--node-color"],
  ["data-node-on-fill", "--node-on-fill"],
  ["data-node-rot", "--node-rot"]
];

const _DYNAMIC_STYLE_SELECTOR = [
  ..._DYNAMIC_STYLE_PROPS.map(([attr]) => `[${attr}]`),
  ..._DYNAMIC_CSS_VARS.map(([attr]) => `[${attr}]`),
  "[data-avatar-size]"
].join(",");

function _isSafeCssValue(val) {
  if (typeof val !== "string" || !val.trim()) return false;
  return !/[;{}]|expression\s*\(|url\s*\(/i.test(val);
}

function _applyDynamicStylesToEl(el) {
  if (!el?.style || typeof el.getAttribute !== "function") return;
  for (const [attr, prop, suffix] of _DYNAMIC_STYLE_PROPS) {
    const val = el.getAttribute(attr);
    if (_isSafeCssValue(val)) {
      el.style[prop] = suffix ? `${val}${suffix}` : val;
    }
  }
  for (const [attr, cssVar] of _DYNAMIC_CSS_VARS) {
    const val = el.getAttribute(attr);
    if (_isSafeCssValue(val)) {
      el.style.setProperty(cssVar, val);
    }
  }
  const avatarSize = el.dataset?.avatarSize;
  if (avatarSize && /^\d+$/.test(avatarSize.trim())) {
    const px = `${avatarSize.trim()}px`;
    el.style.width = px;
    el.style.height = px;
    el.style.minWidth = px;
  }
}

function hydrateDynamicStyles(root) {
  if (!root) return;
  if (typeof root.matches === "function" && root.matches(_DYNAMIC_STYLE_SELECTOR)) {
    _applyDynamicStylesToEl(root);
  }
  if (typeof root.querySelectorAll === "function") {
    root.querySelectorAll(_DYNAMIC_STYLE_SELECTOR).forEach(_applyDynamicStylesToEl);
  }
}

function getScrollBehavior() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth";
}

function normalizeNoteOwner(rawOwner) {
  const trimmed = typeof rawOwner === "string" ? rawOwner.trim() : "";
  if (!trimmed) return null;
  return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

function buildNoteMetaBadgesHtml(note) {
  if (!note || typeof note !== "object") return "";
  let html = "";
  if (note.priority && ["P1", "P2", "P3"].includes(note.priority)) {
    const prioSymbols = { P1: "▲", P2: "◆", P3: "●" };
    html += ` <span class="badge note-priority-badge priority-${note.priority.toLowerCase()}">${prioSymbols[note.priority]} ${note.priority}</span>`;
  }
  if (note.owner) {
    const userIcon = window.icons?.svg ? window.icons.svg("user", 12) : "";
    html += ` <span class="badge note-owner-badge">${userIcon} ${escapeHtml(note.owner)}</span>`;
  }
  return html;
}

function _buildOptionalAttr(name, val) {
  if (val === undefined || val === null || val === "") return "";
  return ` ${name}="${escapeHtml(String(val))}"`;
}

function _buildPriorityOptionsHtml(selectedPrio) {
  const prioNone = window.i18n?.t ? window.i18n.t("card_note_priority_none") : "-";
  const options = [
    ["", prioNone],
    ["P1", "▲ P1"],
    ["P2", "◆ P2"],
    ["P3", "● P3"]
  ];
  return options
    .map(([val, label]) => `<option value="${val}"${selectedPrio === val ? " selected" : ""}>${escapeHtml(label)}</option>`)
    .join("");
}

function applyNoteMetaPatch(note, metaPatch) {
  if (!note || !metaPatch || typeof metaPatch !== "object") return;
  if ("priority" in metaPatch) {
    if (metaPatch.priority && ["P1", "P2", "P3"].includes(metaPatch.priority)) {
      note.priority = metaPatch.priority;
    } else {
      delete note.priority;
    }
  }
  if ("owner" in metaPatch) {
    const normOwner = normalizeNoteOwner(metaPatch.owner);
    if (normOwner) {
      note.owner = normOwner;
    } else {
      delete note.owner;
    }
  }
}

function buildNoteMetaInputsHtml(opts = {}) {
  const t = (key, fallback) => (window.i18n?.t ? window.i18n.t(key) : fallback);
  const prioIdAttr = _buildOptionalAttr("id", opts.priorityId);
  const ownerIdAttr = _buildOptionalAttr("id", opts.ownerId);
  const cardAttr = _buildOptionalAttr("data-card-id", opts.dataCardId);
  const noteAttr = _buildOptionalAttr("data-note-id", opts.noteId);
  const prioChangeAttr = _buildOptionalAttr("data-change-action", opts.priorityChangeAction);
  const ownerInputAttr = _buildOptionalAttr("data-input-action", opts.ownerInputAction);
  const ownerChangeAttr = _buildOptionalAttr("data-change-action", opts.ownerChangeAction);
  const prioCls = opts.priorityClass ? ` ${escapeHtml(opts.priorityClass)}` : "";
  const ownerCls = opts.ownerClass ? ` ${escapeHtml(opts.ownerClass)}` : "";
  const selectedPrio = typeof opts.priority === "string" ? opts.priority : "";
  const ownerValAttr = _buildOptionalAttr("value", opts.owner);
  const prioOptions = _buildPriorityOptionsHtml(selectedPrio);
  return `
    <select${prioIdAttr} class="form-control form-control-sm modal-note-priority-select${prioCls}"${cardAttr}${noteAttr}${prioChangeAttr} aria-label="${escapeHtml(t("card_note_priority_aria", "Priority"))}">
      ${prioOptions}
    </select>
    <input type="text"${ownerIdAttr} class="form-control form-control-sm modal-note-owner-input${ownerCls}"${cardAttr}${noteAttr}${ownerInputAttr}${ownerChangeAttr}${ownerValAttr} placeholder="${escapeHtml(t("card_note_owner_placeholder", "@owner"))}" aria-label="${escapeHtml(t("card_note_owner_aria", "Owner"))}" maxlength="64">
  `;
}

function setHtml(el, html) {
  if (!el) return;
  el.innerHTML = html;
  hydrateDynamicStyles(el);
}

window.utils = {
  RETENTION_MS,
  CATEGORY_META,
  generateSecureId,
  storage,
  escapeHtml,
  escapeCssAttr,
  detectActiveView,
  DEFAULT_WORKSHOP_BUCKETS,
  getDefaultCoreCategories,
  sanitizeImageUrl,
  sanitizeHexColor,
  safeJsonParse,
  getCardMeta,
  getBucketMeta,
  getAccessibleColors,
  ModalFocusTrap,
  resetDynamicCategories,
  showToast,
  copyToClipboard,
  togglePasswordVisibility,
  clearPasswordInput,
  STANDARD_CATEGORIES,
  getCategoryNameObject,
  translateCategory,
  resolveCardCategoryLabel,
  getActiveLang,
  normalizeCardId,
  compareCardIds,
  getLocalizedText,
  buildSupportedLanguageMap,
  inspectDeckLanguages,
  DYNAMIC_PALETTE,
  showAppConfirm,
  closeAppDialog,
  openDialog,
  closeDialog,
  announceToScreenReader,
  setHtml,
  getScrollBehavior,
  setConfigData,
  getApiErrorMessage,
  setCatalogTotalCards,
  getCatalogTotalCards,
  collectLowerNameVariants: _collectLowerNameVariants,
  normalizeNoteOwner,
  applyNoteMetaPatch,
  buildNoteMetaBadgesHtml,
  buildNoteMetaInputsHtml
};
})(window);
