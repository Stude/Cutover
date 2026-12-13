/**
 * Cutover - Language-Agnostic 1-N Localization Engine (i18n.js)
 * Loads locale dictionaries from /static/i18n/<lang>.json and manages UI localization
 * without assuming any hardcoded fallback language.
 */

(function(window) {
"use strict";

const translations = Object.create(null);
const _inFlightLocales = new Map();

let supportedLanguages = [];
let defaultLanguage = "";
let languagesConfigured = false;

function _normalizeCode(lang) {
  return typeof lang === "string" ? lang.trim().toLowerCase() : "";
}

function _resolveDefault(langs, explicitDefault) {
  const list = Array.isArray(langs) && langs.length > 0 ? langs : [];
  const def = _normalizeCode(explicitDefault);
  if (def && (list.length === 0 || list.includes(def))) return def;
  return list[0] || "";
}

function registerTranslations(lang, dict) {
  const code = _normalizeCode(lang);
  if (!code || !dict || typeof dict !== "object") return;
  translations[code] = Object.assign(Object.create(null), translations[code] || {}, dict);
}

function getSupportedLanguages() {
  return supportedLanguages.slice();
}

function getDefaultLang() {
  return defaultLanguage;
}

function detectDefaultLang() {
  const saved = _normalizeCode(window.utils?.storage?.get("cutover_lang"));
  if (saved && supportedLanguages.includes(saved)) return saved;
  const navLang = typeof navigator !== "undefined" ? _normalizeCode(navigator.language) : "";
  if (navLang) {
    if (supportedLanguages.includes(navLang)) return navLang;
    const prefix = navLang.split("-")[0];
    if (supportedLanguages.includes(prefix)) return prefix;
  }
  return defaultLanguage || supportedLanguages[0] || "";
}

let currentLang = detectDefaultLang();

function getLang() {
  return currentLang || defaultLanguage || supportedLanguages[0] || "";
}

function _normalizeSupportedLanguages(langs) {
  const normalized = [];
  const seen = new Set();
  for (const item of langs) {
    const code = _normalizeCode(String(item || ""));
    if (code && !seen.has(code)) {
      seen.add(code);
      normalized.push(code);
    }
  }
  return normalized;
}

function configureLanguages(langs, explicitDefault) {
  const wasConfigured = languagesConfigured;
  if (Array.isArray(langs) && langs.length > 0) {
    const normalized = _normalizeSupportedLanguages(langs);
    if (normalized.length > 0) {
      supportedLanguages = normalized;
      languagesConfigured = true;
    }
  }
  defaultLanguage = _resolveDefault(supportedLanguages, explicitDefault);
  if (!wasConfigured || !supportedLanguages.includes(currentLang)) {
    currentLang = detectDefaultLang();
  }
  renderLangSwitcher();
}

let _assetVersion = "";

function setAssetVersion(ver) {
  if (typeof ver === "string" && /^[a-zA-Z0-9._-]+$/.test(ver)) {
    _assetVersion = ver;
  }
}

async function _fetchLocaleDict(code) {
  try {
    const verSuffix = _assetVersion ? `?v=${encodeURIComponent(_assetVersion)}` : "";
    const res = await fetch(`/static/i18n/${encodeURIComponent(code)}.json${verSuffix}`);
    if (!res || !res.ok) return false;
    const dict = await res.json();
    if (!dict || typeof dict !== "object") return false;
    registerTranslations(code, dict);
    return true;
  } catch (_) {
    return false;
  } finally {
    _inFlightLocales.delete(code);
  }
}

async function loadLocale(lang) {
  const code = _normalizeCode(String(lang || ""));
  if (!code) return false;
  if (translations[code]) return true;
  if (_inFlightLocales.has(code)) {
    return _inFlightLocales.get(code);
  }
  if (typeof fetch !== "function") return false;

  const promise = _fetchLocaleDict(code);
  _inFlightLocales.set(code, promise);
  return promise;
}

function _applyLangChange(code) {
  currentLang = code;
  window.utils?.storage?.set("cutover_lang", code);
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = code;
  }
  updateDOMTranslations();
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent("languageChanged", { detail: { lang: code } }));
  }
}

function setLang(lang) {
  const code = _normalizeCode(String(lang || ""));
  if (!supportedLanguages.includes(code)) return Promise.resolve(false);
  if (translations[code]) {
    _applyLangChange(code);
    return Promise.resolve(true);
  }
  return loadLocale(code).then(loaded => {
    _applyLangChange(code);
    return loaded;
  });
}

function _lookupRawTranslation(key, lang) {
  if (!key || !lang) return "";
  const dict = translations[lang];
  if (!dict || !Object.prototype.hasOwnProperty.call(dict, key)) return "";
  const val = dict[key];
  return (typeof val === "string" && val !== "") ? val : "";
}

function formatMissingTranslation(key) {
  return `NO TRANSLATION(${String(key ?? "")})`;
}

function hasTranslation(key, lang) {
  const targetLang = _normalizeCode(lang);
  if (targetLang) {
    return _lookupRawTranslation(key, targetLang) !== "";
  }
  const active = getLang();
  return (
    _lookupRawTranslation(key, active) !== "" ||
    (Boolean(defaultLanguage) && _lookupRawTranslation(key, defaultLanguage) !== "")
  );
}

function t(key, vars) {
  const active = getLang();
  let str = _lookupRawTranslation(key, active);
  if (!str && defaultLanguage && defaultLanguage !== active) {
    str = _lookupRawTranslation(key, defaultLanguage);
  }
  if (!str) {
    return formatMissingTranslation(key);
  }
  if (vars && typeof vars === "object") {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v ?? ""));
    }
  }
  return str;
}

function matchesAnyTranslation(key, value) {
  if (!key || !value) return false;
  const trimmed = String(value).trim();
  if (!trimmed) return false;
  const codes = supportedLanguages.length > 0 ? supportedLanguages : Object.keys(translations);
  for (const code of codes) {
    const dict = translations[code];
    if (dict && Object.prototype.hasOwnProperty.call(dict, key) && dict[key] === trimmed) {
      return true;
    }
  }
  return false;
}

function _buildLangButtonsFragment(active) {
  const frag = document.createDocumentFragment();
  supportedLanguages.forEach(code => {
    const isCurrent = code === active;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `lang-btn${isCurrent ? " active" : ""}`;
    btn.dataset.lang = code;
    btn.dataset.action = "set-lang";
    btn.dataset.arg = code;
    btn.setAttribute("aria-pressed", isCurrent ? "true" : "false");
    btn.textContent = code.toUpperCase();
    frag.appendChild(btn);
  });
  return frag;
}

function _buildLangSelectEl(active) {
  const select = document.createElement("select");
  select.className = "form-control lang-select";
  select.dataset.changeAction = "set-lang-select";
  select.dataset.i18nAriaLabel = "nav_lang_switch_aria";
  if (hasTranslation("nav_lang_switch_aria")) {
    select.setAttribute("aria-label", t("nav_lang_switch_aria"));
  }
  supportedLanguages.forEach(code => {
    const opt = document.createElement("option");
    opt.value = code;
    opt.selected = code === active;
    opt.textContent = code.toUpperCase();
    select.appendChild(opt);
  });
  return select;
}

function renderLangSwitcher() {
  if (typeof document === "undefined") return;
  const container = document.getElementById("lang-switch") || document.querySelector(".lang-switch");
  if (!container) return;

  if (supportedLanguages.length <= 1) {
    container.classList.add("is-hidden");
    container.innerHTML = "";
    return;
  }

  const active = getLang();
  container.classList.remove("is-hidden");
  container.textContent = "";
  const child = supportedLanguages.length <= 4
    ? _buildLangButtonsFragment(active)
    : _buildLangSelectEl(active);
  container.appendChild(child);
}

function initLangSwitch() {
  renderLangSwitcher();
}

function _applyTranslatedAttributes() {
  const attrMappings = [
    { selector: "[data-i18n-placeholder]", dataKey: "i18nPlaceholder", attr: "placeholder" },
    { selector: "[data-i18n-title]", dataKey: "i18nTitle", attr: "title" },
    { selector: "[data-i18n-aria-label]", dataKey: "i18nAriaLabel", attr: "aria-label" },
    { selector: "[data-i18n-content]", dataKey: "i18nContent", attr: "content" }
  ];
  document.querySelectorAll("[data-i18n]").forEach(el => {
    const key = el.dataset.i18n;
    if (key) el.textContent = t(key);
  });
  attrMappings.forEach(({ selector, dataKey, attr }) => {
    document.querySelectorAll(selector).forEach(el => {
      const key = el.dataset[dataKey];
      if (key) el.setAttribute(attr, t(key));
    });
  });
}

function updateDOMTranslations() {
  if (typeof document === "undefined") return;
  const active = getLang();
  if (document.documentElement && active) {
    document.documentElement.lang = active;
  }

  _applyTranslatedAttributes();

  document.querySelectorAll(".lang-btn").forEach(btn => {
    const isCurrent = btn.dataset.lang === active;
    btn.classList.toggle("active", isCurrent);
    btn.setAttribute("aria-pressed", isCurrent ? "true" : "false");
  });

  const langSelect = document.querySelector(".lang-select");
  if (langSelect && active && langSelect.value !== active) {
    langSelect.value = active;
  }
}

async function initI18n(config) {
  if (config && typeof config === "object") {
    setAssetVersion(config.asset_version);
    configureLanguages(config.supported_languages, config.default_language);
    if (typeof config.total_cards === "number" && config.total_cards > 0) {
      window.utils?.setCatalogTotalCards?.(config.total_cards);
    }
  } else {
    renderLangSwitcher();
  }
  const toLoad = Array.from(new Set([getLang(), defaultLanguage].filter(Boolean)));
  await Promise.all(toLoad.map(code => loadLocale(code)));
  updateDOMTranslations();
}

function _onDomReady() {
  initLangSwitch();
  if (languagesConfigured || Object.keys(translations).length > 0) {
    updateDOMTranslations();
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", _onDomReady);
  } else {
    _onDomReady();
  }
}

window.i18n = {
  getLang,
  setLang,
  t,
  hasTranslation,
  matchesAnyTranslation,
  updateDOMTranslations,
  detectDefaultLang,
  getSupportedLanguages,
  getDefaultLang,
  configureLanguages,
  registerTranslations,
  initI18n
};
})(window);
