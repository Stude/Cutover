import { describe, it, expect, beforeEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("i18n.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment(["app/static/js/utils.js", "app/static/js/i18n.js"]);
  });

  it("switches languages cleanly between la and en, persists to localStorage, and ignores invalid langs", () => {
    const langListener = vi.fn();
    window.addEventListener("languageChanged", langListener);

    window.i18n.setLang("en");
    expect(window.i18n.getLang()).toBe("en");
    expect(document.documentElement.lang).toBe("en");
    expect(localStorage.getItem("cutover_lang")).toBe("en");
    expect(langListener).toHaveBeenCalledTimes(1);

    window.i18n.setLang("la");
    expect(window.i18n.getLang()).toBe("la");
    expect(document.documentElement.lang).toBe("la");
    expect(localStorage.getItem("cutover_lang")).toBe("la");
    expect(langListener).toHaveBeenCalledTimes(2);

    // Invalid language is ignored
    window.i18n.setLang("xx");
    expect(window.i18n.getLang()).toBe("la");
    expect(langListener).toHaveBeenCalledTimes(2);

    window.removeEventListener("languageChanged", langListener);
  });

  it("translates keys in both languages and falls back gracefully on unknown keys", () => {
    window.i18n.setLang("la");
    const laVal = window.i18n.t("card_handled_label");
    expect(laVal).toBeTruthy();
    expect(laVal).not.toBe("card_handled_label");

    window.i18n.setLang("en");
    const enVal = window.i18n.t("card_handled_label");
    expect(enVal).toBeTruthy();
    expect(enVal).not.toBe(laVal);

    expect(window.i18n.t("nonexistent_translation_key_xyz")).toBe(
      "NO TRANSLATION(nonexistent_translation_key_xyz)"
    );
    expect(window.i18n.hasTranslation("nonexistent_translation_key_xyz")).toBe(false);
    expect(window.i18n.hasTranslation("card_handled_label", "en")).toBe(true);
  });

  it("interpolates template placeholders cleanly via t(key, vars)", () => {
    window.i18n.setLang("la");
    expect(window.i18n.t("timer_remaining_aria", { minutes: 5, seconds: 30 })).toBe("Tempus reliquum: 5 minuta, 30 secunda");
    expect(window.i18n.t("card_number_label", { id: 42 })).toBe("Charta #42");

    window.i18n.setLang("en");
    expect(window.i18n.t("timer_remaining_aria", { minutes: 5, seconds: 30 })).toBe("Remaining time: 5 minutes, 30 seconds");
    expect(window.i18n.t("card_number_label", { id: 42 })).toBe("Card #42");
  });

  it("updates DOM elements for data-i18n, placeholder, title, aria-label, and .lang-btn state", () => {
    document.body.innerHTML = `
      <span id="lbl" data-i18n="card_handled_label"></span>
      <input id="inp" data-i18n-placeholder="card_note_placeholder" data-i18n-title="card_handled_label" data-i18n-aria-label="card_delete_note_title" />
      <button class="lang-btn" data-lang="la">LA</button>
      <button class="lang-btn" data-lang="en">EN</button>
    `;

    window.i18n.setLang("en");
    expect(document.getElementById("lbl").textContent).toBe(window.i18n.t("card_handled_label"));
    expect(document.getElementById("inp").getAttribute("placeholder")).toBe(window.i18n.t("card_note_placeholder"));
    expect(document.getElementById("inp").getAttribute("title")).toBe(window.i18n.t("card_handled_label"));
    expect(document.getElementById("inp").getAttribute("aria-label")).toBe(window.i18n.t("card_delete_note_title"));

    const laBtn = document.querySelector('.lang-btn[data-lang="la"]');
    const enBtn = document.querySelector('.lang-btn[data-lang="en"]');
    expect(enBtn.classList.contains("active")).toBe(true);
    expect(enBtn.getAttribute("aria-pressed")).toBe("true");
    expect(laBtn.classList.contains("active")).toBe(false);
    expect(laBtn.getAttribute("aria-pressed")).toBe("false");
  });

  it("auto-detects default language from navigator.language when localStorage is empty, and respects localStorage override", () => {
    const langSpy = vi.spyOn(navigator, "language", "get");
    try {
      localStorage.removeItem("cutover_lang");
      langSpy.mockReturnValue("la-VA");
      expect(window.i18n.detectDefaultLang()).toBe("la");

      langSpy.mockReturnValue("en-US");
      expect(window.i18n.detectDefaultLang()).toBe("en");

      localStorage.setItem("cutover_lang", "la");
      expect(window.i18n.detectDefaultLang()).toBe("la");
    } finally {
      langSpy.mockRestore();
    }
  });

  it("supports 1-N configurable languages, hides switcher for 1 lang, uses language-agnostic default, and renders select for >4 langs", () => {
    document.body.innerHTML = `<fieldset id="lang-switch" class="lang-switch"></fieldset>`;

    // 1-language mode hides switcher and rejects unconfigured languages
    window.i18n.configureLanguages(["la"]);
    expect(window.i18n.getDefaultLang()).toBe("la");
    expect(window.i18n.getLang()).toBe("la");
    const switcher = document.getElementById("lang-switch");
    expect(switcher.classList.contains("is-hidden")).toBe(true);
    window.i18n.setLang("en");
    expect(window.i18n.getLang()).toBe("la");

    // 3-language mode defaults to first configured language unless explicit default is given
    window.i18n.configureLanguages(["la", "en", "xx"]);
    expect(window.i18n.getDefaultLang()).toBe("la");
    expect(switcher.classList.contains("is-hidden")).toBe(false);
    expect(switcher.querySelectorAll(".lang-btn").length).toBe(3);

    window.i18n.configureLanguages(["la", "en", "xx"], "en");
    expect(window.i18n.getDefaultLang()).toBe("en");

    window.i18n.registerTranslations("xx", { card_handled_label: "Tractatum_XX" });
    window.i18n.setLang("xx");
    expect(window.i18n.t("card_handled_label")).toBe("Tractatum_XX");
    // Missing key in 'xx' falls back to explicit defaultLanguage ('en')
    expect(window.i18n.t("common_cancel_btn")).toBe("Cancel");

    // >4 languages renders <select class="lang-select">
    window.i18n.configureLanguages(["la", "en", "xx", "yy", "zz"]);
    expect(switcher.querySelector("select.lang-select")).not.toBeNull();
  });

  it("works purely with synthetic languages (no en/la), renders NO TRANSLATION(key) on missing keys, and updates meta content", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const vm = await import("node:vm");
    delete window.i18n;
    const i18nPath = path.resolve(process.cwd(), "app/static/js/i18n.js");
    const code = fs.readFileSync(i18nPath, "utf8");
    vm.runInThisContext(code, { filename: i18nPath });
    expect(window.i18n.getSupportedLanguages()).toEqual([]);
    expect(window.i18n.getDefaultLang()).toBe("");

    document.body.innerHTML = `
      <meta id="meta-desc" name="description" data-i18n-content="meta_key" content="old" />
      <span id="missing-span" data-i18n="missing_key">Fallback Text</span>
      <span id="present-span" data-i18n="greeting">Old</span>
    `;
    window.i18n.updateDOMTranslations();
    expect(document.getElementById("missing-span").textContent).toBe("NO TRANSLATION(missing_key)");
    expect(document.getElementById("meta-desc").getAttribute("content")).toBe("NO TRANSLATION(meta_key)");

    window.i18n.configureLanguages(["xx", "yy"], "xx");
    window.i18n.registerTranslations("xx", { greeting: "Salve {who}", meta_key: "Meta XX", only_xx: "Only XX" });
    window.i18n.registerTranslations("yy", { greeting: "Salut {who}" });
    // Register an unconfigured third dictionary 'zz' to prove it is never scanned as fallback
    window.i18n.registerTranslations("zz", { missing_everywhere: "Should Not Appear" });

    await window.i18n.setLang("yy");
    expect(window.i18n.t("greeting", { who: "Munde" })).toBe("Salut Munde");
    // Present in defaultLanguage ('xx') -> resolves to 'xx'
    expect(window.i18n.t("only_xx")).toBe("Only XX");
    // Absent in both currentLang ('yy') and defaultLanguage ('xx') -> NO TRANSLATION(key)
    expect(window.i18n.t("missing_everywhere")).toBe("NO TRANSLATION(missing_everywhere)");
    window.i18n.updateDOMTranslations();
    expect(document.getElementById("present-span").textContent).toBe("Salut {who}");
    expect(document.getElementById("meta-desc").getAttribute("content")).toBe("Meta XX");
  });

  it("initializes i18n with config, syncs .lang-select, and handles null config fallback", async () => {
    initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js"]);
    document.body.innerHTML = `<select class="lang-select"><option value="en">EN</option><option value="la">LA</option></select><div id="lang-switcher"></div>`;
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });

    await window.i18n.initI18n({
      asset_version: "42",
      supported_languages: ["en", "la"],
      default_language: "en",
      total_cards: 54
    });
    expect(window.utils.getCatalogTotalCards()).toBe(54);

    await window.i18n.setLang("la");
    expect(document.querySelector(".lang-select").value).toBe("la");

    await window.i18n.initI18n(null);
    globalThis.fetch = origFetch;
  });

  it("loads dynamic locale files on demand via setLang and exposes matchesAnyTranslation", async () => {
    initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js"]);
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ common_ok: "OK_XX" })
    }));
    await window.i18n.initI18n({ supported_languages: ["en", "la", "xx"], default_language: "en", asset_version: "v1" });
    expect(typeof window.i18n.matchesAnyTranslation("OK", "common_ok")).toBe("boolean");
    expect(await window.i18n.setLang("xx")).toBe(true);
    expect(await window.i18n.setLang("yy")).toBe(false);
    await window.i18n.setLang("en");
    globalThis.fetch = origFetch;
  });
});
