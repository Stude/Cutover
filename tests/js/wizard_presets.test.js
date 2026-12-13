import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("wizard_presets.js unit tests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/icons.js",
      "app/static/js/utils.js",
      "app/static/js/card_component.js",
      "app/static/js/wizard_presets.js"
    ]);
    window.i18n.setLang("en");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("handles preset selection, deck language banners, workshop profiles, and comma CSV parsing", async () => {
    document.body.innerHTML = `
      <input id="wizard-game-name" value="" />
      <div id="wizard-preset-deck-selector"></div>
      <div id="wizard-deck-lang-banner" class="is-hidden"></div>
      <div class="deck-size-option" data-deck-size="18"></div>
      <div class="deck-size-option" data-deck-size="36"></div>
      <div class="deck-size-option" data-deck-size="custom"></div>
      <div class="deck-size-option" data-full-deck="true" data-deck-size="54"></div>
      <input id="custom-deck-size-val" value="24" />
    `;

    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      json: async () => ({
        cards: url.includes("broken_lang")
          ? [{ id: 1, category: "Sec", title: { zz: "X" }, description: { zz: "Y" } }]
          : url.includes("owasp_llm")
            ? [{ id: 1, category: "LLM01", title: { en: "T" }, description: { en: "D" } }]
            : [{ id: 1, category: "Access", title: { en: "T", la: "T" }, description: { en: "D", la: "D" } }]
      })
    })));

    window.i18n.configureLanguages(["en", "la"], "en");
    window.wizardPresets.setPresets([
      { id: "core", card_count: 108, available_languages: ["en", "la"], missing_languages: [] },
      { id: "owasp_llm", card_count: 24, available_languages: ["en"], missing_languages: ["la"] },
      { id: "broken_lang", card_count: 10, available_languages: [], missing_languages: ["en", "la"] }
    ]);

    expect(window.wizardPresets.getPresetCardCount("owasp_llm")).toBe(24);
    expect(window.wizardPresets.getPresetCardCount("")).toBeNull();

    window.wizardPresets.renderPresetDecksSelector();
    await window.wizardPresets.selectPresetDeck("owasp_llm");
    const banner = document.getElementById("wizard-deck-lang-banner");
    expect(banner.classList.contains("is-warning")).toBe(true);

    await window.wizardPresets.selectPresetDeck("broken_lang");
    expect(banner.textContent.length).toBeGreaterThan(0);

    await window.wizardPresets.applyWorkshopProfile("quick_45");
    expect(banner.classList.contains("is-hidden")).toBe(true);

    const parsedCsv = window.wizardPresets.parseCSVDeck("Category,Title_EN,Description_EN\nSec,T1,Desc 123456");
    expect(parsedCsv.length).toBe(1);
  });

  it("validates custom deck file uploads across error and success cases", async () => {
    document.body.innerHTML = `
      <div id="wizard-custom-deck-box"></div>
      <div id="custom-deck-upload-status"></div>
      <input id="custom-deck-size-val" value="18" />
    `;
    const statusEl = document.getElementById("custom-deck-upload-status");

    vi.stubGlobal("FileReader", class MockFileReader {
      readAsText(file) {
        this.onload?.({ target: { result: file._content } });
      }
    });

    const runUpload = async (name, content) => {
      await window.wizardPresets.handleCustomDeckFile({ target: { files: [{ name, _content: content }] } });
    };

    await runUpload("bad.txt", "hello");
    expect(statusEl.style.display).toBe("block");

    await runUpload("bad.json", "{not-json");
    await runUpload("empty.json", "[]");
    await runUpload("proto.json", JSON.stringify([{ id: "__proto__", category: "Sec" }]));
    await runUpload("nocat.json", JSON.stringify([{ id: 1, category: "" }]));
    await runUpload("dup.json", JSON.stringify([{ id: 1, category: "Sec" }, { id: 1, category: "Sec" }]));
    await runUpload("ok.json", JSON.stringify([{
      id: 1,
      category: "Sec",
      title: { en: "T1", la: "T1" },
      description: { en: "Valid desc", la: "Valid desc" }
    }]));
    expect(statusEl.style.display).toBe("block");
  });

  it("parses semicolon and tab CSVs, handles preset fetch errors, and generates/scores passwords", async () => {
    document.body.innerHTML = `
      <input id="wizard-game-password" type="password" value="" />
      <button type="button" class="btn-toggle-password" data-target="wizard-game-password"></button>
      <div id="password-strength-bar"></div>
      <div id="password-strength-text"></div>
      <div id="password-strength-label"></div>
      <div id="wizard-deck-lang-banner"></div>
      <div id="custom-deck-upload-status"></div>
      <input id="custom-deck-size-val" value="22" />
    `;

    const semiRows = window.wizardPresets.parseCSVDeck('ID;Category;Title_EN;Description_EN\n1;Sec;"T;1";"Desc 123456"');
    expect(semiRows.length).toBe(1);

    const tabCsv = 'ID\tCategory\tTitle_EN\tDescription_EN\n1\tAccess\t"A ""B"""\t"Line1\nLine2"';
    expect(window.wizardPresets.parseCSVDeck(tabCsv).length).toBe(1);
    expect(window.wizardPresets.parseCSVDeck("")).toEqual([]);
    expect(window.wizardPresets.getDefaultCoreDeckSize(10)).toBeGreaterThanOrEqual(1);
    expect(window.wizardPresets.getDefaultCoreDeckSize(0)).toBeGreaterThanOrEqual(1);

    // Preset HTTP 400 and network failure
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error_code: "deck_no_supported_languages" })
    }));
    await window.wizardPresets.selectPresetDeck("owasp_llm");

    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("net")));
    await window.wizardPresets.selectPresetDeck("owasp_llm");

    // Nonexistent profile and FileReader error/abort
    await window.wizardPresets.applyWorkshopProfile("nonexistent_profile");
    vi.stubGlobal("FileReader", class ErrReader {
      readAsText() { this.onerror?.(); this.onabort?.(); }
    });
    window.wizardPresets.handleCustomDeckFile({ target: { files: [{ name: "a.json" }] } });

    // Password strength tiers & generator with toggle button and missing crypto fallback
    ["abc", "Abc12345", "Str0ng!Pass#2026"].forEach(pw => window.wizardPresets.updatePasswordStrength(pw));
    window.wizardPresets.generateStrongPassword();
    expect(document.getElementById("wizard-game-password").value.length).toBeGreaterThanOrEqual(12);

    document.getElementById("wizard-game-password").type = "password";
    window.wizardPresets.generateStrongPassword({ silent: false });
    expect(document.getElementById("wizard-game-password").type).toBe("text");

    const origGetRand = window.crypto.getRandomValues;
    Object.defineProperty(window.crypto, "getRandomValues", { value: undefined, configurable: true });
    expect(window.wizardPresets.generateStrongPassword()).toBe("");
    Object.defineProperty(window.crypto, "getRandomValues", { value: origGetRand, configurable: true });
  });
});
