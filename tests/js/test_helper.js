import fs from "fs";
import path from "path";
import vm from "vm";

const loadedScripts = new Set();

export function loadScript(relativePath) {
  const fullPath = path.resolve(process.cwd(), relativePath);
  if (loadedScripts.has(fullPath)) return;
  loadedScripts.add(fullPath);
  const code = fs.readFileSync(fullPath, "utf-8");
  const script = new vm.Script(code, { filename: fullPath });
  script.runInThisContext();
}

class StorageMock {
  constructor() {
    this.store = {};
  }
  getItem(key) {
    return Object.prototype.hasOwnProperty.call(this.store, key) ? this.store[key] : null;
  }
  setItem(key, value) {
    this.store[key] = String(value);
  }
  removeItem(key) {
    delete this.store[key];
  }
  clear() {
    this.store = {};
  }
  get length() {
    return Object.keys(this.store).length;
  }
  key(index) {
    return Object.keys(this.store)[index] || null;
  }
}

export function initTestEnvironment(scripts = []) {
  if (!window.localStorage || typeof window.localStorage.clear !== "function") {
    const ls = new StorageMock();
    Object.defineProperty(window, "localStorage", { value: ls, writable: true, configurable: true });
    Object.defineProperty(globalThis, "localStorage", { value: ls, writable: true, configurable: true });
  } else {
    window.localStorage.clear();
  }

  if (!window.sessionStorage || typeof window.sessionStorage.clear !== "function") {
    const ss = new StorageMock();
    Object.defineProperty(window, "sessionStorage", { value: ss, writable: true, configurable: true });
    Object.defineProperty(globalThis, "sessionStorage", { value: ss, writable: true, configurable: true });
  } else {
    window.sessionStorage.clear();
  }

  if (!window.URL || typeof window.URL.createObjectURL !== "function") {
    window.URL = window.URL || {};
    window.URL.createObjectURL = () => "blob:mock-url";
    window.URL.revokeObjectURL = () => {};
    globalThis.URL = window.URL;
  }

  document.body.innerHTML = "";
  for (const script of scripts) {
    loadScript(script);
    if (script.endsWith("i18n.js") && window.i18n?.registerTranslations) {
      const i18nDir = path.resolve(process.cwd(), "app/static/i18n");
      const registeredLangs = [];
      if (fs.existsSync(i18nDir)) {
        for (const file of fs.readdirSync(i18nDir)) {
          if (!file.endsWith(".json")) continue;
          const langCode = file.slice(0, -5);
          const dict = JSON.parse(fs.readFileSync(path.join(i18nDir, file), "utf-8"));
          window.i18n.registerTranslations(langCode, dict);
          registeredLangs.push(langCode);
        }
      }
      if (registeredLangs.length > 0 && window.i18n.getSupportedLanguages?.().length === 0) {
        window.i18n.configureLanguages(registeredLangs);
      }
    }
    if (script.endsWith("utils.js") && window.utils?.setConfigData) {
      const dataDir = path.resolve(process.cwd(), "app/data");
      const bucketsPath = path.join(dataDir, "default_buckets.json");
      const metaPath = path.join(dataDir, "category_meta.json");
      const cardsPath = path.join(dataDir, "cards.json");
      const cfg = {};
      if (fs.existsSync(bucketsPath)) {
        cfg.default_buckets = JSON.parse(fs.readFileSync(bucketsPath, "utf-8"));
      }
      if (fs.existsSync(metaPath)) {
        cfg.category_meta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
      }
      if (fs.existsSync(cardsPath)) {
        const cards = JSON.parse(fs.readFileSync(cardsPath, "utf-8"));
        const catMap = new Map();
        for (const c of cards) {
          if (c?.category && !catMap.has(c.category)) {
            catMap.set(c.category, {
              id: c.category,
              name: (c.category_name && typeof c.category_name === "object") ? c.category_name : { en: c.category }
            });
          }
        }
        cfg.standard_categories = Array.from(catMap.values());
        cfg.total_cards = cards.length;
      }
      const presetsMetaPath = path.join(dataDir, "presets", "presets_metadata.json");
      if (fs.existsSync(presetsMetaPath)) {
        const rawMeta = JSON.parse(fs.readFileSync(presetsMetaPath, "utf-8"));
        cfg.presets = rawMeta.map(item => {
          const entry = { ...item };
          const fname = entry.filename;
          delete entry.filename;
          if (entry.id !== "core" && fname && fs.existsSync(path.join(dataDir, "presets", fname))) {
            const pCards = JSON.parse(fs.readFileSync(path.join(dataDir, "presets", fname), "utf-8"));
            const seenCats = new Set();
            entry.default_categories = [];
            for (const c of pCards) {
              if (!c?.category || seenCats.has(c.category)) continue;
              seenCats.add(c.category);
              entry.default_categories.push({ id: c.category, name: c.category_name || { en: c.category } });
            }
          }
          return entry;
        });
      }
      window.utils.setConfigData(cfg);
    }
    if (script.endsWith("facilitator_risk.js") && window.facilitatorRisk?.setPrompts) {
      const promptsPath = path.resolve(process.cwd(), "app/data/facilitator_prompts.json");
      if (fs.existsSync(promptsPath)) {
        window.facilitatorRisk.setPrompts(JSON.parse(fs.readFileSync(promptsPath, "utf-8")));
      }
    }
    if (script.endsWith("app_player.js") && window.appPlayer?.setSandboxDemoConfig) {
      const demoPath = path.resolve(process.cwd(), "app/data/sandbox_demo.json");
      if (fs.existsSync(demoPath)) {
        window.appPlayer.setSandboxDemoConfig(JSON.parse(fs.readFileSync(demoPath, "utf-8")));
      }
    }
    if (script.endsWith("wizard_presets.js") && window.wizardPresets?.setPresets) {
      const presetsDir = path.resolve(process.cwd(), "app/data/presets");
      const metaPath = path.join(presetsDir, "presets_metadata.json");
      if (fs.existsSync(metaPath)) {
        const rawMeta = JSON.parse(fs.readFileSync(metaPath, "utf-8"));
        const hydrated = rawMeta.map(item => {
          const entry = { ...item };
          const fname = entry.filename;
          delete entry.filename;
          if (entry.id !== "core" && fname && fs.existsSync(path.join(presetsDir, fname))) {
            const pCards = JSON.parse(fs.readFileSync(path.join(presetsDir, fname), "utf-8"));
            const seenCats = new Set();
            entry.default_categories = [];
            for (const c of pCards) {
              if (!c?.category || seenCats.has(c.category)) continue;
              seenCats.add(c.category);
              entry.default_categories.push({ id: c.category, name: c.category_name || { en: c.category } });
            }
          }
          return entry;
        });
        window.wizardPresets.setPresets(hydrated);
      }
    }
  }
}
