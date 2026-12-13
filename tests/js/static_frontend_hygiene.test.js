import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { initTestEnvironment } from "./test_helper.js";

function walkStaticFiles(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkStaticFiles(full, exts));
    } else if (exts.some(ext => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function sRgbToLinear(channel) {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function hexLuminance(hex) {
  let clean = hex.replace(/^#/, "").trim();
  if (clean.length === 3) {
    clean = clean.split("").map(ch => ch + ch).join("");
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return 0.2126 * sRgbToLinear(r) + 0.7152 * sRgbToLinear(g) + 0.0722 * sRgbToLinear(b);
}

function contrastRatio(hex1, hex2) {
  const l1 = hexLuminance(hex1);
  const l2 = hexLuminance(hex2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractCssVarBlock(css, selectorPattern) {
  const m = css.match(selectorPattern);
  if (!m) return {};
  const vars = {};
  const re = /(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\b/g;
  let vm;
  while ((vm = re.exec(m[1])) !== null) {
    vars[vm[1]] = vm[2];
  }
  return vars;
}

describe("Static HTML / CSS / JS CSP, i18n & Accessibility Contract Tests", () => {
  const staticRoot = path.resolve(process.cwd(), "app/static");
  const htmlPath = path.join(staticRoot, "index.html");
  const cssDir = path.join(staticRoot, "css");
  const tokensCssPath = path.join(cssDir, "tokens.css");

  it("enforces strict CSP hygiene: zero inline event handlers and zero inline styles across app/static/", () => {
    const files = walkStaticFiles(staticRoot, [".html", ".js"]);
    const handlerRe = /\son(click|change|submit|keydown|keyup|keypress|focus|blur|input|load|error|reset|scroll|resize|mouse[a-z]+|drag[a-z]+|touch[a-z]+)\s*=\s*["']/i;
    const inlineStyleRe = /(\sstyle\s*=\s*["'`]|<style\b|\.style\.cssText\b|setAttribute\(\s*["']style["'])/i;

    const handlerViolations = [];
    const styleViolations = [];

    for (const file of files) {
      const content = fs.readFileSync(file, "utf-8");
      if (handlerRe.test(content)) {
        handlerViolations.push(path.relative(process.cwd(), file));
      }
      if (inlineStyleRe.test(content)) {
        styleViolations.push(path.relative(process.cwd(), file));
      }
    }

    expect(handlerViolations).toEqual([]);
    expect(styleViolations).toEqual([]);
  });

  it("defines every HTML data-i18n* attribute key and JS i18n.t() key across all i18n/*.json locales", () => {
    initTestEnvironment(["app/static/js/i18n.js"]);
    const i18nDir = path.resolve(process.cwd(), "app/static/i18n");
    const localeFiles = fs.readdirSync(i18nDir).filter(f => f.endsWith(".json")).sort();
    expect(localeFiles.length).toBeGreaterThanOrEqual(2);
    const langs = localeFiles.map(f => f.slice(0, -5));
    window.i18n.configureLanguages(langs, langs.includes("en") ? "en" : langs[0]);

    const html = fs.readFileSync(htmlPath, "utf-8");
    const keys = new Set();
    const attrRe = /data-i18n(?:-(?:placeholder|title|aria-label|content))?=["']([^"']+)["']/g;
    let m;
    while ((m = attrRe.exec(html)) !== null) {
      keys.add(m[1]);
    }
    expect(keys.size).toBeGreaterThan(20);

    for (const lang of langs) {
      window.i18n.setLang(lang);
      for (const key of keys) {
        const translated = window.i18n.t(key);
        expect(window.i18n.hasTranslation(key, lang), `Missing "${key}" translation in lang=${lang}`).toBe(true);
        expect(translated, `Unexpected missing placeholder for "${key}" in lang=${lang}`).not.toMatch(/^NO TRANSLATION\(/);
        expect(translated.length).toBeGreaterThan(0);
      }
    }

    // Also verify all static i18n.t("...") calls (with or without vars) in app/static/js/*.js
    const jsDir = path.join(__dirname, "../../app/static/js");
    const jsKeys = new Set();
    const jsCallRe = /\bi18n(?:\?)?\.t\(\s*["']([a-z0-9_]+)["']/g;
    for (const file of fs.readdirSync(jsDir)) {
      if (!file.endsWith(".js")) continue;
      const content = fs.readFileSync(path.join(jsDir, file), "utf-8");
      let jm;
      while ((jm = jsCallRe.exec(content)) !== null) {
        jsKeys.add(jm[1]);
      }
    }
    expect(jsKeys.size).toBeGreaterThan(100);
    for (const lang of langs) {
      window.i18n.setLang(lang);
      for (const key of jsKeys) {
        const translated = window.i18n.t(key);
        expect(window.i18n.hasTranslation(key, lang), `Missing JS i18n.t("${key}") translation in lang=${lang}`).toBe(true);
        expect(translated, `Unexpected missing placeholder for "${key}" in lang=${lang}`).not.toMatch(/^NO TRANSLATION\(/);
        expect(translated.length).toBeGreaterThan(0);
      }
    }

    // Verify 100% key parity across all locales in app/static/i18n/
    const baseDict = JSON.parse(fs.readFileSync(path.join(i18nDir, localeFiles[0]), "utf-8"));
    const baseKeys = Object.keys(baseDict).sort();
    expect(baseKeys.length).toBeGreaterThan(200);
    for (const file of localeFiles.slice(1)) {
      const dict = JSON.parse(fs.readFileSync(path.join(i18nDir, file), "utf-8"));
      expect(Object.keys(dict).sort(), `Key parity mismatch for ${file}`).toEqual(baseKeys);
    }
  });

  it("wires modal backdrop closes in index.html cleanly to closeModal handlers", () => {
    const html = fs.readFileSync(htmlPath, "utf-8");
    const modalIds = [
      "card-modal-overlay",
      "guide-modal-overlay",
      "showcase-modal-overlay",
      "unlock-modal-overlay",
      "global-lookup-modal-overlay",
      "timer-custom-modal-overlay",
      "note-detail-modal-overlay",
      "custom-threat-modal-overlay",
      "confirm-reset-modal-overlay",
      "privacy-modal-overlay"
    ];
    for (const id of modalIds) {
      expect(html).toContain(`id="${id}"`);
      expect(html).toContain(`data-backdrop-close="${id}"`);
    }
    expect(html).toContain('id="wizard-game-password"');
    expect(html).toContain('minlength="8"');
    expect(html).not.toContain('id="wizard-allow-server-sync" checked');
    expect(html).not.toContain("navigateTo('#home')");

    // Privacy modal & actions
    expect(html).toContain('id="privacy-modal-overlay"');
    expect(html).toContain('data-action="open-privacy-modal"');
    expect(html).toContain('data-action="purge-all-browser-storage"');
    expect(html).toContain('data-action="prompt-delete-game-server"');

    // Footer attributions & required UI controls
    expect(html).toContain("Cutover &copy; 2026. MIT License.");
    expect(html).toContain("Google Gemini");
    expect(html).toContain("Antigravity");
    expect(html).toContain('id="custom-timer-secs"');
    expect(html).toContain('id="custom-timer-secs" min="0" max="59"');
    expect(html).toContain('data-action="custom-timer-adjust-mins"');
    expect(html).toContain('id="fac-name-input"');
    expect(html).toContain('id="wizard-facilitator-name"');
    expect(html).toContain('id="btn-merge-back"');
    expect(html).toContain('id="showcase-bucket-filter-select"');
    expect(html).toContain('id="nav-btn-merge"');
    expect(html).toContain('id="nav-btn-showcase"');

    // index.html has no hardcoded ?v= cachebusters (backend injects content-hash ?v= dynamically) & linked CSS modules exist
    const vMatches = [...html.matchAll(/\?v=([a-zA-Z0-9_.-]+)/g)].map(m => m[1]);
    expect(vMatches.length).toBe(0);
    const cssLinks = [...html.matchAll(/href="\/static\/(css\/[^"?]+\.css)"/g)].map(m => m[1]);
    expect(cssLinks.length).toBeGreaterThanOrEqual(8);
    for (const relCss of cssLinks) {
      expect(fs.existsSync(path.join(staticRoot, relCss)), `Missing linked stylesheet ${relCss}`).toBe(true);
    }
  });

  it("enforces WCAG AA contrast ratios for Dark & Light CSS theme palettes and required a11y/print media rules", () => {
    const tokensCss = fs.readFileSync(tokensCssPath, "utf-8");
    const cssFiles = walkStaticFiles(cssDir, [".css"]);
    const css = cssFiles.map(f => fs.readFileSync(f, "utf-8")).join("\n");

    const darkVars = extractCssVarBlock(tokensCss, /:root\s*\{([\s\S]*?)\}/);
    const lightVars = extractCssVarBlock(tokensCss, /\[data-theme="light"\]\s*\{([\s\S]*?)\}/);

    const bgs = ["--bg-primary", "--bg-secondary", "--bg-card", "--bg-tertiary"];
    const fgs = ["--text-main", "--text-muted", "--text-dim", "--text-heading", "--accent-blue-text"];

    for (const [themeName, vars] of [["dark", darkVars], ["light", lightVars]]) {
      for (const fg of fgs) {
        for (const bg of bgs) {
          expect(vars[fg], `${themeName} missing ${fg}`).toBeTruthy();
          expect(vars[bg], `${themeName} missing ${bg}`).toBeTruthy();
          const cr = contrastRatio(vars[fg], vars[bg]);
          expect(cr, `${themeName} ${fg} (${vars[fg]}) on ${bg} (${vars[bg]}) = ${cr.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }

    const lightBadges = [
      ["#1e40af", "#dbeafe"],
      ["#065f46", "#d1fae5"],
      ["#92400e", "#fef3c7"],
      ["#5b21b6", "#ede9fe"],
      ["#9f1239", "#ffe4e6"],
      ["#334155", "#f1f5f9"],
      ["#0369a1", "#e0f2fe"],
      ["#4338ca", "#e0e7ff"]
    ];
    for (const [fg, bg] of lightBadges) {
      expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }

    expect(css).toContain("@media print {");
    expect(css).toContain("size: A4 portrait;");
    expect(css).toContain("break-inside: avoid !important;");
    expect(css).toContain("print-color-adjust: exact !important;");
    expect(css).toContain("@media (prefers-contrast: more)");
    expect(css).toContain("@media (forced-colors: active)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("data-active-view");
    expect(css).toContain(".wizard-step-card");

    const html = fs.readFileSync(htmlPath, "utf-8");
    const wizardCardCount = (html.match(/class="wizard-step-card"/g) || []).length;
    expect(wizardCardCount).toBe(2);

    // Verify no data-i18n elements have non-empty preload text, and no hardcoded placeholder/title/aria-label alongside data-i18n-*
    const i18nTagRe = /<([a-z0-9-]+)\b[^>]*\bdata-i18n=["'][^"']+["'][^>]*>([\s\S]*?)<\/\1>/g;
    let tm;
    while ((tm = i18nTagRe.exec(html)) !== null) {
      expect(tm[2].trim(), `Non-empty preload text in <${tm[1]} data-i18n=...>`).toBe("");
    }
    const i18nAttrRe = /<[a-z0-9-]+\b[^>]*\bdata-i18n-(placeholder|title|aria-label)=[^>]*>/g;
    let am;
    while ((am = i18nAttrRe.exec(html)) !== null) {
      const attr = am[1];
      expect(am[0], `Hardcoded ${attr} alongside data-i18n-${attr}`).not.toMatch(new RegExp(`\\s${attr}=["']`));
    }

    // Verify no direct localStorage/sessionStorage references in app/static/js/*.js except utils.js
    const jsDir = path.join(__dirname, "../../app/static/js");
    for (const file of fs.readdirSync(jsDir)) {
      if (!file.endsWith(".js") || file === "utils.js") continue;
      const content = fs.readFileSync(path.join(jsDir, file), "utf-8");
      expect(content, `Direct storage call in ${file}`).not.toMatch(
        /\b(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem|clear|key|length)\b/
      );
      if (file !== "utils.js") {
        expect(content, `Duplicate 24h TTL literal in ${file}`).not.toMatch(/\b86400000\b|24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/);
      }
      if (file === "exporters.js") {
        expect(content, "Markdown exporter must not emit &amp; HTML entities").not.toContain('"&amp;"');
      }
    }
  });

  it("does not reintroduce removed unused window.* exports", () => {
    const jsDir = path.join(__dirname, "../../app/static/js");
    const removedExports = [
      ["app.js", "getActiveGameId"],
      ["app.js", "updateMergeBackButton"],
      ["app.js", "getPreferredTheme"],
      ["app_modals.js", "closeGlobalCardLookup"],
      ["app_modals.js", "closeGuideModal"],
      ["app_modals.js", "closeCustomThreatModal"],
      ["app_modals.js", "getTriageExportStatus"],
      ["app_modals.js", "closeConfirmResetModal"],
      ["dnd_board.js", "updateDndKPIs"],
      ["dnd_storage.js", "renderSyncStatusLocalOnly"],
      ["dnd_storage.js", "handleSyncE2eeLocked"],
      ["dnd_wheel.js", "getDndCardTitle"],
      ["events.js", "CutoverEvents"],
      ["exporters.js", "formatNotesForExport"],
      ["exporters.js", "downloadBlob"],
      ["facilitator_risk.js", "FACILITATOR_FRAMEWORK_PROMPTS"],
      ["facilitator_risk.js", "resolveLocalizedText"],
      ["facilitator_risk.js", "getBucketDisplayName"],
      ["facilitator_showcase.js", "applyShowcaseBucketFilter"],
      ["facilitator_showcase.js", "updateShowcaseFullscreenUI"],
      ["i18n.js", "formatMissingTranslation"],
      ["i18n.js", "initLangSwitch"],
      ["i18n.js", "loadLocale"],
      ["i18n.js", "renderLangSwitcher"],
      ["merge.js", "recomputeMergedResults"],
      ["merge_engine.js", "resolveRemappedCid"],
      ["merge_engine.js", "getCardPropertyText"],
      ["timer.js", "updateTimerDisplay"],
      ["utils.js", "BUCKET_PALETTE"],
      ["utils.js", "hydrateDynamicStyles"],
      ["wizard_form.js", "updateGroupAdvancedSummary"],
    ];

    for (const [file, prop] of removedExports) {
      const content = fs.readFileSync(path.join(jsDir, file), "utf-8");
      const exportBlockRe = file === "events.js"
        ? /window\.CutoverEvents\s*=/
        : new RegExp(`window\\.[a-zA-Z0-9_]+\\s*=\\s*\\{[\\s\\S]*?\\b${prop}\\b[\\s\\S]*?\\};`);
      expect(content, `Unexpected unused export ${prop} in ${file}`).not.toMatch(exportBlockRe);
    }
  });
});
