import { describe, it, expect, beforeEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("wizard.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/utils.js",
      "app/static/js/wizard_presets.js",
      "app/static/js/wizard_form.js",
      "app/static/js/wizard.js"
    ]);
    window.i18n.setLang("en");
  });

  describe("generateStrongPassword", () => {
    it("generates 16-char passwords containing all 4 character classes (50 iterations)", () => {
      const UPPER = /[A-Z]/;
      const LOWER = /[a-z]/;
      const DIGIT = /[0-9]/;
      const SPECIAL = /[!@#$%^&*()_+~=]/;

      for (let i = 0; i < 50; i++) {
        const pw = window.wizard.generateStrongPassword();
        expect(pw).toHaveLength(16);
        expect(UPPER.test(pw)).toBe(true);
        expect(LOWER.test(pw)).toBe(true);
        expect(DIGIT.test(pw)).toBe(true);
        expect(SPECIAL.test(pw)).toBe(true);
      }
    });
  });

  describe("parseCSVDeck", () => {
    it("parses comma-separated CSV with headers properly", () => {
      const csv = `ID,Category,Title_LA,Title_EN,Description_LA,Description_EN
1,Sec,Titulus LA,Title EN,Descriptio LA,Desc EN
2,AI,Periculum AI,AI Card,Descriptio AI,AI Desc`;

      const cards = window.wizard.parseCSVDeck(csv);
      expect(cards).toHaveLength(2);
      expect(cards[0].id).toBe(1);
      expect(cards[0].category).toBe("Sec");
      expect(cards[0].title.la).toBe("Titulus LA");
      expect(cards[0].title.en).toBe("Title EN");
    });

    it("parses semicolon-separated CSV with quotes properly", () => {
      const csv = `ID;Category;Title_LA;Title_EN;Description_LA;Description_EN
101;Sovereignty;"Titulus; complexus";"Complex; title";"Descriptio, cum commatibus";"Desc, with commas"`;

      const cards = window.wizard.parseCSVDeck(csv);
      expect(cards).toHaveLength(1);
      expect(cards[0].id).toBe(101);
      expect(cards[0].title.la).toBe("Titulus; complexus");
      expect(cards[0].description.la).toBe("Descriptio, cum commatibus");
    });

    it("returns empty array for empty or invalid CSV", () => {
      expect(window.wizard.parseCSVDeck("")).toEqual([]);
      expect(window.wizard.parseCSVDeck("only header line")).toEqual([]);
    });
  });

  describe("_validateCustomDeckCards", () => {
    it("validates a healthy array of cards", () => {
      const cards = [
        { id: 1, category: "Sec", title: "Card 1", description: "Desc 1" },
        { id: 2, category: "AI", title: "Card 2", description: "Desc 2" }
      ];
      expect(() => window.wizard._validateCustomDeckCards(cards, false)).not.toThrow();
    });

    it("throws on empty deck or non-array", () => {
      expect(() => window.wizard._validateCustomDeckCards([], false)).toThrow(/contains no cards/);
      expect(() => window.wizard._validateCustomDeckCards(null, false)).toThrow();
    });

    it("throws when exceeding maximum limit of 500 cards", () => {
      const largeDeck = Array.from({ length: 501 }, (_, i) => ({
        id: i + 1,
        category: "Test",
        title: `Card ${i}`,
        description: `Desc ${i}`
      }));
      expect(() => window.wizard._validateCustomDeckCards(largeDeck, false)).toThrow(/too many cards/);
    });

    it("throws on duplicate card IDs", () => {
      const duplicateDeck = [
        { id: 1, category: "Sec", title: "A", description: "Desc A" },
        { id: 1, category: "AI", title: "B", description: "Desc B" }
      ];
      expect(() => window.wizard._validateCustomDeckCards(duplicateDeck, false)).toThrow(/Duplicate card ID/);
    });

    it("protects against prototype pollution and invalid card objects", () => {
      const maliciousDeck = [
        JSON.parse('{"id": 1, "category": "Sec", "title": "Safe", "description": "Safe", "__proto__": {"polluted": true}}')
      ];
      window.wizard._validateCustomDeckCards(maliciousDeck, false);
      expect(({}).polluted).toBeUndefined();
    });
  });

  describe("applyWorkshopProfile", () => {
    it("applies quick_45 profile setting 24 cards and name", () => {
      document.body.innerHTML = `
        <input type="text" id="wizard-game-name" value="">
        <button class="deck-size-option" data-deck-size="24"></button>
        <button class="deck-size-option" data-deck-size="54"></button>
        <div id="custom-deck-size-input-wrapper" style="display: none;"></div>
        <input type="number" id="custom-deck-size-val" value="54">
      `;
      window.wizard.applyWorkshopProfile("quick_45");
      const nameInput = document.getElementById("wizard-game-name");
      expect(nameInput.value).toContain("45 min");
      const btn24 = document.querySelector('[data-deck-size="24"]');
      expect(btn24.classList.contains("selected")).toBe(true);
      expect(btn24.getAttribute("aria-pressed")).toBe("true");
    });

    it("applies standard_90 profile setting 54 cards", () => {
      document.body.innerHTML = `
        <input type="text" id="wizard-game-name" value="">
        <button class="deck-size-option" data-deck-size="24"></button>
        <button class="deck-size-option" data-deck-size="54"></button>
        <div id="custom-deck-size-input-wrapper" style="display: none;"></div>
        <input type="number" id="custom-deck-size-val" value="24">
      `;
      window.wizard.applyWorkshopProfile("standard_90");
      const nameInput = document.getElementById("wizard-game-name");
      expect(nameInput.value).toContain("90 min");
      const btn54 = document.querySelector('[data-deck-size="54"]');
      expect(btn54.classList.contains("selected")).toBe(true);
    });
  });

  describe("initCreateWizard, CRUD lists, password strength, and submitCreateGame", () => {
    it("initializes wizard, manages categories/buckets/groups/players, and updates password strength", async () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/utils.js",
        "app/static/js/crypto.js",
        "app/static/js/wizard_presets.js",
        "app/static/js/wizard_form.js",
        "app/static/js/wizard.js"
      ]);
      document.body.innerHTML = `
        <div id="toast-container"></div>
        <div id="wizard-preset-deck-selector"></div>
        <div id="wizard-categories-list"></div>
        <div id="wizard-buckets-list"></div>
        <div id="wizard-groups-container"></div>
        <div id="wizard-summary-text"></div>
        <input id="wizard-game-name" value="Test Workshop" />
        <input id="wizard-facilitator-name" value="Alice" />
        <input id="wizard-game-password" value="" />
        <div id="password-strength-bar"></div>
        <div id="password-strength-label"></div>
        <input type="checkbox" id="wizard-allow-server-sync" checked />
        <button id="submit-create-btn"></button>
        <div id="custom-deck-size-input-wrapper" style="display: none;"></div>
        <input id="custom-deck-size-val" value="54" />
      `;

      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockImplementation((url) => {
        if (url === "/api/cards") {
          return Promise.resolve({
            ok: true,
            json: async () => ({ cards: [{ id: 1, category: "Security, Identity & IAM", title: { en: "C1", la: "C1" } }] })
          });
        }
        if (url === "/api/presets") {
          return Promise.resolve({
            ok: true,
            json: async () => ({ presets: [{ id: "owasp_llm", name: { en: "OWASP LLM", la: "OWASP LLM" }, card_count: 10 }] })
          });
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({ game_id: "g_wiz1", master_token: "m_tok_w1" })
        });
      });

      await window.wizard.initCreateWizard();
      expect(document.getElementById("wizard-categories-list").innerHTML).toContain("Security");
      expect(document.getElementById("wizard-buckets-list").children.length).toBeGreaterThan(0);
      expect(document.getElementById("wizard-groups-container").children.length).toBeGreaterThan(0);

      // Category CRUD
      window.wizard.addCategory();
      window.wizard.updateCategoryName(0, "Renamed Cat");
      window.wizard.removeCategory(0);

      // Bucket CRUD
      window.wizard.addBucket();
      window.wizard.updateBucketColor(0, "#123456");
      window.wizard.updateBucketName(0, "Renamed Bucket");
      window.wizard.removeBucket(0);

      // Group & Player CRUD
      window.wizard.addGroup();
      window.wizard.updateGroupName(0, "Blue Team");
      window.wizard.addPlayer(0);
      window.wizard.updatePlayerName(0, 0, "Bob");
      window.wizard.toggleGroupCategory(0, "Renamed Cat", true);
      window.wizard.selectAllGroupCategories(0);
      window.wizard.clearAllGroupCategories(0);
      window.wizard.updateGroupForcedCards(0, "1, 2");
      window.wizard.removePlayer(0, 0);
      window.wizard.removeGroup(1);
      window.wizard.selectAllGroupCategories(0);
      window.wizard.addPlayer(0);

      // Password strength meter
      window.wizard.updatePasswordStrength("");
      expect(document.getElementById("password-strength-bar").style.width).toBe("0%");
      window.wizard.updatePasswordStrength("abc");
      expect(document.getElementById("password-strength-label").textContent).toContain("Weak");
      window.wizard.updatePasswordStrength("Abcdef12");
      expect(document.getElementById("password-strength-label").textContent).toContain("Moderate");
      window.wizard.updatePasswordStrength("StrongPass!1234");
      expect(document.getElementById("password-strength-label").textContent).toContain("Strong");

      // Submit game
      window.app = { showView: vi.fn(), setSuppressNextHashChange: vi.fn() };
      window.facilitator = { loadFacilitatorView: vi.fn().mockResolvedValue(undefined) };
      document.getElementById("wizard-game-password").value = "StrongPass!1234";
      await window.wizard.submitCreateGame({ preventDefault: () => {} });
      expect(sessionStorage.getItem("master_token_g_wiz1")).toBe("m_tok_w1");
      expect(window.facilitator.loadFacilitatorView).toHaveBeenCalledWith("g_wiz1");

      globalThis.fetch = origFetch;
      vi.restoreAllMocks();
    });

    it("applies owasp_llm profile, selects custom preset, and uploads custom CSV/JSON deck files", async () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/utils.js",
        "app/static/js/wizard_presets.js",
        "app/static/js/wizard_form.js",
        "app/static/js/wizard.js"
      ]);
      document.body.innerHTML = `
        <div id="toast-container"></div>
        <div id="wizard-preset-deck-selector"></div>
        <div id="wizard-custom-deck-box" style="display: none;"></div>
        <div id="wizard-deck-size-group"></div>
        <div id="custom-deck-size-input-wrapper" style="display: none;"></div>
        <input id="custom-deck-size-val" value="54" />
        <div id="custom-deck-upload-status" style="display: none;"></div>
        <div id="wizard-categories-list"></div>
        <div id="wizard-groups-container"></div>
        <input id="wizard-game-name" value="" />
        <input id="wizard-game-password" value="StrongPass!1234" />
        <div id="password-strength-bar"></div>
        <div id="password-strength-label"></div>
      `;

      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          cards: [{ id: "LLM-1", category: "LLM Prompt Injection & Output Handling", title: { en: "Injection", la: "Iniectio" } }]
        })
      });

      await window.wizard.applyWorkshopProfile("owasp_llm");
      expect(document.getElementById("wizard-game-name").value).toContain("OWASP");
      expect(document.getElementById("wizard-deck-size-group").style.display).toBe("block");

      await window.wizard.applyWorkshopProfile("owasp_top10");
      expect(document.getElementById("wizard-game-name").value).toContain("OWASP Top 10:2025");

      await window.wizard.selectPresetDeck("custom");
      expect(document.getElementById("wizard-custom-deck-box").style.display).toBe("block");

      // Trigger languageChanged password meter update
      window.dispatchEvent(new CustomEvent("languageChanged"));
      expect(document.getElementById("password-strength-label").textContent).toBeTruthy();

      // Test oversized file rejection
      window.wizardPresets.handleCustomDeckFile({ name: "huge.csv", size: 300 * 1024 });
      expect(document.getElementById("custom-deck-upload-status").textContent).toContain("256");

      // Test valid CSV upload via FileReader mock
      class MockDeckReader {
        readAsText() {
          setTimeout(() => this.onload?.({
            target: {
              result: "id;category;title_en;title_la\n101;CustomSec;Custom card;Charta propria\n"
            }
          }), 5);
        }
      }
      globalThis.FileReader = MockDeckReader;
      window.wizardPresets.handleCustomDeckFile({ name: "custom.csv", size: 120 });
      await new Promise(r => setTimeout(r, 30));
      expect(window.wizard._state.uploadedCustomDeck).toHaveLength(1);
      expect(window.wizard._state.uploadedCustomDeck[0].id).toBe(101);

      globalThis.fetch = origFetch;
      vi.restoreAllMocks();
    });

    it("renders compact sticky summary with accurate preset and custom deck card counts while preserving CTA", () => {
      document.body.innerHTML = `
        <div id="wizard-sticky-summary" class="wizard-sticky-summary is-hidden">
          <span id="wizard-sticky-summary-text"></span>
          <button type="submit" id="submit-create-btn">Deal Cards & Create Game</button>
        </div>
        <input type="checkbox" id="wizard-allow-server-sync" />
      `;
      const state = window.wizard._state;
      state.groups = [
        { name: "G1", players: ["P1", "P2"] },
        { name: "G2", players: ["P3", "P4"] }
      ];
      state.deckSize = 54;
      state.selectedPreset = "dora";
      window.wizard.updateStickySummary();
      const summary = document.getElementById("wizard-sticky-summary");
      const textEl = document.getElementById("wizard-sticky-summary-text");
      expect(summary.classList.contains("is-hidden")).toBe(false);
      expect(textEl.textContent).toContain("54 cards");
      expect(textEl.textContent).toContain("2 groups");
      expect(textEl.textContent).toContain("4 players");
      expect(textEl.textContent).toContain("~13–14 cards/player");
      expect(document.getElementById("submit-create-btn")).not.toBeNull();

      state.deckSize = 24;
      state.selectedPreset = "nis2";
      window.wizard.updateStickySummary();
      expect(textEl.textContent).toContain("24 cards");

      state.deckSize = 60;
      state.selectedPreset = "owasp_top10";
      window.wizard.updateStickySummary();
      expect(textEl.textContent).toContain("60 cards");

      state.selectedPreset = "custom";
      state.uploadedCustomDeck = [{ id: 1 }, { id: 2 }, { id: 3 }];
      window.wizard.updateStickySummary();
      expect(textEl.textContent).toContain("3 cards");
    });

    it("pre-generates strong password on initCreateWizard, collapses group categories in details, and enforces inline validation", async () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/utils.js",
        "app/static/js/wizard_presets.js",
        "app/static/js/wizard_form.js",
        "app/static/js/wizard.js"
      ]);
      document.body.innerHTML = `
        <div id="toast-container"></div>
        <div id="sr-announcer"></div>
        <form id="create-game-form" novalidate>
          <input id="wizard-game-name" value="Test Workshop" aria-invalid="false" data-error="wizard-game-name-error" />
          <div id="wizard-game-name-error" class="wizard-field-error is-hidden"></div>
          <input id="wizard-facilitator-name" value="" />
          <input id="wizard-game-password" type="password" value="" aria-invalid="false" aria-describedby="wizard-game-password-hint" data-error="wizard-game-password-error" />
          <div id="password-strength-bar"></div>
          <div id="password-strength-label"></div>
          <div id="wizard-game-password-error" class="wizard-field-error is-hidden"></div>
          <div id="wizard-game-password-hint">Hint</div>
          <div id="wizard-preset-deck-selector"></div>
          <div id="wizard-categories-list"></div>
          <div id="wizard-buckets-list"></div>
          <div id="wizard-groups-container"></div>
          <div id="wizard-sticky-summary"><span id="wizard-sticky-summary-text"></span><button id="submit-create-btn" type="submit">Submit</button></div>
        </form>
      `;

      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ categories: ["Security, Identity & IAM", "Deep AI & Autonomy"] })
      });

      window.wizard._state.categories = [];
      window.wizard._state.groups = [];
      window.wizard._state.selectedPreset = "core";
      window.wizard._state.uploadedCustomDeck = null;

      await window.wizard.initCreateWizard();

      // 1. Pre-generated password on init (remains masked until revealed)
      const pwInput = document.getElementById("wizard-game-password");
      expect(pwInput.value).toHaveLength(16);
      expect(pwInput.type).toBe("password");

      // 2. Group categories & forced cards collapsed inside native <details>
      const details = document.querySelector(".wizard-group-advanced-details");
      expect(details).not.toBeNull();
      expect(details.open).toBe(false);
      expect(details.querySelector(".wizard-group-advanced-summary").textContent).toContain("1/2");

      // Preserves open state across group re-renders
      details.open = true;
      details.dispatchEvent(new Event("toggle"));
      window.wizard.addPlayer(0);
      expect(document.querySelector(".wizard-group-advanced-details").open).toBe(true);

      // Live summary update on category toggle
      window.wizard.toggleGroupCategoryByIdx(0, 1, true);
      expect(document.querySelector(".wizard-group-advanced-summary").textContent).toContain("2/2");

      // 3. Inline validation on submit (empty name + short password + empty categories)
      const nameInput = document.getElementById("wizard-game-name");
      nameInput.value = "";
      pwInput.value = "short";
      window.wizard.clearAllGroupCategories(0);
      document.querySelector(".wizard-group-advanced-details").open = false;

      await window.wizard.submitCreateGame({ preventDefault: () => {} });

      expect(nameInput.getAttribute("aria-invalid")).toBe("true");
      expect(nameInput.getAttribute("aria-describedby")).toContain("wizard-game-name-error");
      expect(document.getElementById("wizard-game-name-error").classList.contains("is-hidden")).toBe(false);

      expect(pwInput.getAttribute("aria-invalid")).toBe("true");
      expect(pwInput.getAttribute("aria-describedby")).toContain("wizard-game-password-hint");
      expect(pwInput.getAttribute("aria-describedby")).toContain("wizard-game-password-error");
      expect(document.getElementById("wizard-game-password-error").classList.contains("is-hidden")).toBe(false);

      // Empty categories auto-opens group details
      expect(document.querySelector(".wizard-group-advanced-details").open).toBe(true);
      expect(document.getElementById("wizard-group-cats-error-0").classList.contains("is-hidden")).toBe(false);

      // Typing valid input clears errors
      nameInput.value = "Valid Name";
      window.wizard.validateFieldOnInput(nameInput);
      expect(nameInput.getAttribute("aria-invalid")).toBe("false");
      expect(document.getElementById("wizard-game-name-error").classList.contains("is-hidden")).toBe(true);

      pwInput.value = "ValidStrongPass!1";
      window.wizard.validateFieldOnInput(pwInput);
      expect(pwInput.getAttribute("aria-invalid")).toBe("false");
      expect(pwInput.getAttribute("aria-describedby")).toBe("wizard-game-password-hint");

      // CSV parser aborts early above 501 rows (header + 500 cards)
      const hugeCsv = ["id,category,title_en,description_en"]
        .concat(Array.from({ length: 505 }, (_, i) => `${i + 1},Sec,Title ${i},Description for card ${i}`))
        .join("\n");
      expect(() => window.wizardPresets.parseCSVDeck(hugeCsv)).toThrow();

      globalThis.fetch = origFetch;
      vi.restoreAllMocks();
    });

    it("hydrates default buckets when DEFAULT_WORKSHOP_BUCKETS is populated after script load", async () => {
      const state = window.wizard._state;
      state.buckets = [];
      state.categories = ["Identity & Access"];
      state.groups = [{ name: "Team A", categories: ["Identity & Access"], players: [] }];
      window.utils.setConfigData({
        default_buckets: [
          { id: "critical", name: { en: "Critical" }, color: "#ef4444" },
          { id: "high", name: { en: "High" }, color: "#f97316" },
          { id: "medium", name: { en: "Medium" }, color: "#eab308" },
          { id: "low", name: { en: "Low" }, color: "#22c55e" },
          { id: "info", name: { en: "Info" }, color: "#3b82f6" }
        ]
      });

      await window.wizard.initCreateWizard();
      expect(state.buckets.length).toBe(5);
      expect(state.buckets[0].id).toBe("critical");
    });

    it("auto-selects first enabled preset when core is excluded and hides disabled profile buttons", () => {
      document.body.innerHTML += `
        <div id="wizard-preset-deck-selector"></div>
        <button type="button" data-action="apply-workshop-profile" data-profile="quick_45"></button>
        <button type="button" data-action="apply-workshop-profile" data-profile="owasp_llm"></button>
      `;
      window.wizardPresets._state.selectedPreset = "core";
      window.wizardPresets.setPresets([
        {
          id: "owasp_llm",
          name: { en: "OWASP LLM" },
          description: { en: "LLM deck" },
          card_count: 54,
          badge: { en: "AI" }
        }
      ]);
      expect(window.wizardPresets._state.selectedPreset).toBe("owasp_llm");

      window.wizardPresets.renderPresetDecksSelector();
      const quickBtn = document.querySelector('[data-profile="quick_45"]');
      const llmBtn = document.querySelector('[data-profile="owasp_llm"]');
      expect(quickBtn.classList.contains("is-hidden")).toBe(true);
      expect(llmBtn.classList.contains("is-hidden")).toBe(false);
    });

    it("reads fallback custom-deck-size-val and rejects custom deck without supported languages", async () => {
      document.body.innerHTML += `
        <input id="custom-deck-size-val" value="18" />
        <div id="wizard-deck-lang-banner" class="is-hidden"></div>
        <div id="custom-deck-upload-status"></div>
      `;
      document.querySelectorAll(".deck-size-option").forEach(el => el.remove());
      window.wizardForm.toggleGroupCategory(0, "IAM", false);
      const totalSpy = vi.spyOn(window.utils, "getCatalogTotalCards").mockReturnValue(0);
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockRejectedValue(new Error("offline"));
      await window.wizardPresets.selectPresetDeck("core");
      globalThis.fetch = origFetch;
      totalSpy.mockRestore();
      expect(document.getElementById("custom-deck-size-val").value).toBe("18");

      const unsupportedCards = [{ id: 1, title: { de: "Nur Deutsch" }, category: "IAM" }];
      class UnsupportedReader {
        readAsText() {
          setTimeout(() => this.onload?.({ target: { result: JSON.stringify(unsupportedCards) } }), 5);
        }
      }
      globalThis.FileReader = UnsupportedReader;
      window.wizardPresets.handleCustomDeckFile({ name: "de_only.json", size: 64 });
      await new Promise(r => setTimeout(r, 30));
      expect(document.getElementById("custom-deck-upload-status").textContent).toBeTruthy();
    });

    it("handles bucket, category, group, and player CRUD limits and updates", () => {
      document.body.innerHTML += `
        <div id="wizard-categories-list"></div>
        <div id="wizard-buckets-list"></div>
        <div id="wizard-groups-list"></div>
        <input id="wizard-group-name-0" value="Team A" />
      `;
      const toastSpy = vi.spyOn(window.utils, "showToast");

      // Buckets: add, update color/name, remove down to 1 -> toast
      window.wizardForm.addBucket();
      const bCount = window.wizardForm._state.buckets.length;
      expect(bCount).toBeGreaterThanOrEqual(2);
      window.wizardForm.updateBucketColor(0, "#123456");
      window.wizardForm.updateBucketName(0, "Urgent");
      window.wizardForm.updateBucketName(999, "Ignored");
      while (window.wizardForm._state.buckets.length > 1) {
        window.wizardForm.removeBucket(0);
      }
      window.wizardForm.removeBucket(0);
      expect(toastSpy).toHaveBeenCalled();

      // Categories: remove down to 1 -> toast
      while (window.wizardForm._state.categories.length > 1) {
        window.wizardForm.removeCategory(0);
      }
      toastSpy.mockClear();
      window.wizardForm.removeCategory(0);
      expect(toastSpy).toHaveBeenCalled();

      // Groups & players: add, update, category toggles, remove down to 1 -> toast
      window.wizardForm.addGroup();
      expect(window.wizardForm._state.groups.length).toBeGreaterThanOrEqual(2);
      window.wizardForm.updateGroupForcedCards(0, "1, 2");
      window.wizardForm.updateGroupName(0, "Alpha");
      window.wizardForm.clearAllGroupCategories(0);
      expect(window.wizardForm._state.groups[0].categories).toEqual([]);
      window.wizardForm.selectAllGroupCategories(0);
      expect(window.wizardForm._state.groups[0].categories.length).toBeGreaterThanOrEqual(1);
      window.wizardForm.toggleGroupCategoryByIdx(0, 0, false);
      window.wizardForm.toggleGroupCategoryByIdx(0, 999, true);

      window.wizardForm.addPlayer(0);
      window.wizardForm.updatePlayerName(0, 0, "Alice");
      while (window.wizardForm._state.groups[0].players.length > 1) {
        window.wizardForm.removePlayer(0, 0);
      }
      toastSpy.mockClear();
      window.wizardForm.removePlayer(0, 0);
      expect(toastSpy).toHaveBeenCalled();

      while (window.wizardForm._state.groups.length > 1) {
        window.wizardForm.removeGroup(0);
      }
      toastSpy.mockClear();
      window.wizardForm.removeGroup(0);
      expect(toastSpy).toHaveBeenCalled();
      toastSpy.mockRestore();
    });

    it("validates custom deck upload error cases (size, empty, too many, missing/invalid/duplicate id, missing category)", async () => {
      document.body.innerHTML += `<div id="custom-deck-upload-status"></div>`;
      const statusEl = document.getElementById("custom-deck-upload-status");

      // File > 256 KB
      window.wizardPresets.handleCustomDeckFile({ name: "big.json", size: 300 * 1024 });
      expect(statusEl.textContent).toBeTruthy();

      const cases = [
        [],
        Array.from({ length: 501 }, (_, i) => ({ id: i + 1, title: "T", category: "IAM" })),
        [{ id: "", title: "No ID", category: "IAM" }],
        [{ id: "__proto__", title: "Proto", category: "IAM" }],
        [{ id: "1", title: "No Cat", category: "" }],
        [{ id: "1", title: "Dup 1", category: "IAM" }, { id: "1", title: "Dup 2", category: "IAM" }]
      ];

      for (const payload of cases) {
        class MockReader {
          readAsText() {
            setTimeout(() => this.onload?.({ target: { result: JSON.stringify(payload) } }), 2);
          }
        }
        globalThis.FileReader = MockReader;
        window.wizardPresets.handleCustomDeckFile({ name: "bad.json", size: 128 });
        await new Promise(r => setTimeout(r, 15));
        expect(statusEl.textContent).toBeTruthy();
      }
    });

    it("handles submitCreateGame validation errors and HTTPS E2EE fallback warning on create", async () => {
      document.body.innerHTML += `
        <input id="wizard-game-name" value="" />
        <input id="wizard-game-password" value="short" />
        <input id="wizard-facilitator-name" value="Lead Facilitator" />
        <input type="checkbox" id="wizard-allow-server-sync" checked />
        <button id="btn-create-game">Create</button>
      `;
      // Invalid form prevents fetch
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn();
      await window.wizard.submitCreateGame();
      expect(globalThis.fetch).not.toHaveBeenCalled();

      // Valid form with allow_server_sync and cutoverCrypto.isSupported() === false
      document.getElementById("wizard-game-name").value = "Security Workshop";
      document.getElementById("wizard-game-password").value = "StrongPass!2026";
      window.wizardPresets._state.selectedPreset = "core";
      window.wizardForm._state.groups = [{ name: "Sec", categories: ["IAM"], players: ["Alice"] }];

      const origIsSupported = window.cutoverCrypto?.isSupported;
      if (window.cutoverCrypto) window.cutoverCrypto.isSupported = () => false;
      const toastSpy = vi.spyOn(window.utils, "showToast");
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          game_id: "g_created_1",
          master_token: "mtok_1",
          allow_server_sync: true,
          player_links: []
        })
      });
      await window.wizard.submitCreateGame();
      expect(toastSpy).toHaveBeenCalled();
      expect(window.location.hash).toBe("#facilitator:g_created_1");

      if (window.cutoverCrypto && origIsSupported) window.cutoverCrypto.isSupported = origIsSupported;
      toastSpy.mockRestore();
      globalThis.fetch = origFetch;
    });

    it("applies core catalog payload with object and string categories from /api/cards", async () => {
      document.body.innerHTML += `<div id="wizard-deck-lang-banner" class="is-hidden"></div>`;
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          total_cards: 20,
          categories: [{ id: "IAM", name: { en: "Identity" } }, "Data"],
          cards: [{ id: 1, title: { en: "Threat 1" }, category: "IAM" }]
        })
      });
      await window.wizardPresets.selectPresetDeck("core");
      expect(window.wizardForm._state.categories).toEqual(["Identity", "Data"]);
      globalThis.fetch = origFetch;
    });

    it("initializes create wizard online and offline, validates blur/input fields, and syncs on languageChanged", async () => {
      document.body.innerHTML = `
        <div id="view-create" style="display: block">
          <form id="create-game-form">
            <input id="wizard-game-name" value="Workshop" />
            <div id="wizard-game-name-error" class="wizard-field-error is-hidden"></div>
            <input id="wizard-game-password" value="short" />
            <div id="wizard-game-password-error" class="wizard-field-error is-hidden"></div>
            <input id="wizard-facilitator-name" value="" />
            <input type="checkbox" id="wizard-allow-server-sync" />
            <div id="wizard-server-sync-enabled-box"></div>
            <div id="wizard-server-sync-disabled-pill"></div>
            <div id="wizard-groups-container"></div>
            <div id="wizard-buckets-container"></div>
            <div id="wizard-sticky-summary"></div>
            <span id="wizard-advanced-summary-badge"></span>
          </form>
        </div>
      `;
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (url) => ({
        ok: true,
        json: async () => url.includes("/api/config")
          ? { allow_server_sync: false }
          : { categories: ["Access", "Data"] }
      }));
      try {
        await window.wizard.initCreateWizard();
        await Promise.resolve();
        await Promise.resolve();

        const nameEl = document.getElementById("wizard-game-name");
        const pwEl = document.getElementById("wizard-game-password");
        const syncEl = document.getElementById("wizard-allow-server-sync");
        syncEl.dispatchEvent(new Event("change", { bubbles: true }));
        nameEl.value = "";
        window.wizard.validateFieldOnBlur(nameEl);
        expect(nameEl.getAttribute("aria-invalid")).toBe("true");
        window.wizard.validateFieldOnBlur(pwEl);
        window.wizard.clearAllWizardErrors();
        expect(nameEl.getAttribute("aria-invalid")).toBe("false");
        nameEl.value = "Workshop";
        pwEl.value = "LongEnoughPassword123!";
        window.wizard.validateFieldOnInput(nameEl);
        window.wizard.validateFieldOnInput(pwEl);

        window.dispatchEvent(new Event("languageChanged"));
        window.wizard.updateWizardAdvancedSummaryBadge();
        expect(document.getElementById("wizard-game-name-error").classList.contains("is-hidden")).toBe(true);
        expect(window.wizard.getDefaultGroups(["Access"]).length).toBe(2);

        // Cached window.app.getConfig branch
        const prevApp = window.app;
        window.app = { getConfig: () => ({ allow_server_sync: false }) };
        await window.wizard.initCreateWizard();
        window.app = prevApp;

        // Offline init fallback restores saved facilitator name from storage
        window.utils.storage.set("cutover_facilitator_name", "Saved Facilitator");
        globalThis.fetch = vi.fn().mockRejectedValue(new Error("offline"));
        window.wizard._state.categories = [];
        window.wizard._state.buckets = [];
        window.wizard._state.groups = [];
        await window.wizard.initCreateWizard();
        expect(document.getElementById("wizard-facilitator-name").value).toBe("Saved Facilitator");
      } finally {
        globalThis.fetch = origFetch;
      }
    });

    it("enforces minimum group/player constraints and handles custom deck size options in wizardForm", () => {
      document.body.innerHTML = `
        <div id="wizard-groups-container"></div>
        <div id="wizard-deck-size-group">
          <button type="button" class="deck-size-option" data-deck-size="18">18</button>
          <button type="button" class="deck-size-option" data-deck-size="custom">Custom</button>
        </div>
        <div id="custom-deck-size-input-wrapper" style="display: none">
          <input id="custom-deck-size-val" value="25" />
        </div>
      `;
      window.wizard._state.groups = [{ name: "G1", players: ["Alice"], categories: ["Access"] }];
      window.wizard._state.buckets = [{ id: "b1", name: "Now", color: "#0072B2" }];
      window.wizardForm.updateBucketName(0, "Priority 1");
      expect(window.wizard._state.buckets[0].name.en).toBe("Priority 1");
      document.body.innerHTML += `<span id="wizard-bucket-badge-0"></span>`;
      window.wizardForm.updateBucketColor(0, "#009E73");
      expect(window.wizard._state.buckets[0].color).toBe("#009E73");
      window.wizardForm.addBucket();
      expect(window.wizard._state.buckets.length).toBe(2);

      window.wizardForm.removeGroup(0);
      window.wizardForm.removePlayer(0, 0);
      window.wizardForm.removePlayer(99, 0);
      window.wizardForm.selectAllGroupCategories(99);
      window.wizardForm.clearAllGroupCategories(99);
      window.wizardForm.addPlayer(99);
      window.wizardForm.addPlayer(0);
      window.wizardForm.updatePlayerName(0, 1, "Bob");
      window.wizardForm.removePlayer(0, 1);

      window.wizardForm.setupDeckSizeOptions();
      // Repeat setup call is idempotent
      window.wizardForm.setupDeckSizeOptions();
      document.querySelector('.deck-size-option[data-deck-size="18"]').click();
      expect(document.getElementById("custom-deck-size-input-wrapper").style.display).toBe("none");
      expect(window.wizard._state.deckSize).toBe(18);

      document.querySelector('.deck-size-option[data-deck-size="custom"]').click();
      const customInput = document.getElementById("custom-deck-size-val");
      customInput.value = "30";
      customInput.dispatchEvent(new Event("input", { bubbles: true }));
      expect(document.getElementById("custom-deck-size-input-wrapper").style.display).toBe("block");

      // Custom deck cap clamping when uploadedCustomDeck is present
      window.wizard._state.uploadedCustomDeck = Array.from({ length: 12 }, (_, idx) => ({ id: idx + 1 }));
      customInput.value = "99";
      customInput.dispatchEvent(new Event("input", { bubbles: true }));
      expect(window.wizard._state.deckSize).toBe(12);
      window.wizard._state.uploadedCustomDeck = null;
    });

    it("validates group names, missing custom decks, empty players, and submits games with and without E2EE sync", async () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/crypto.js",
        "app/static/js/wizard_presets.js",
        "app/static/js/wizard_form.js",
        "app/static/js/wizard.js"
      ]);
      document.body.innerHTML = `
        <form id="create-game-form">
          <input id="wizard-game-name" value="" />
          <div id="wizard-game-name-error" class="wizard-field-error is-hidden"></div>
          <input id="wizard-game-password" value="123" />
          <div id="wizard-game-password-error" class="wizard-field-error is-hidden"></div>
          <input id="wizard-facilitator-name" value="Alice" />
          <input type="checkbox" id="wizard-allow-server-sync" />
          <input id="custom-deck-file-input" type="file" />
          <div id="custom-deck-upload-error" class="wizard-field-error is-hidden"></div>
          <div class="group-card" data-gidx="0"><button data-action="add-player"></button></div>
          <input id="wizard-group-name-0" data-gidx="0" value="" />
          <div id="wizard-group-name-error-0" class="wizard-field-error is-hidden"></div>
          <div id="wizard-group-cats-0"><input type="checkbox" /></div>
          <div id="wizard-group-cats-error-0" class="wizard-field-error is-hidden"></div>
          <div id="wizard-group-players-error-0" class="wizard-field-error is-hidden"></div>
          <button type="submit" id="btn-create-game-submit">Create</button>
        </form>
      `;

      const gInput = document.getElementById("wizard-group-name-0");
      window.wizard.validateGroupNameOnBlur(gInput);
      gInput.value = "Team A";
      window.wizard.validateGroupNameOnBlur(gInput);

      // Missing uploaded custom deck
      window.wizard._state.selectedPreset = "custom";
      window.wizard._state.uploadedCustomDeck = null;
      window.wizard._state.groups = [{ name: "", categories: [], players: [] }];
      await window.wizard.submitCreateGame({ preventDefault: vi.fn() });
      expect(document.getElementById("custom-deck-upload-error").classList.contains("is-hidden")).toBe(false);

      // Empty players error
      document.getElementById("wizard-game-name").value = "Security Workshop";
      document.getElementById("wizard-game-password").value = "StrongPass123!";
      window.wizard._state.selectedPreset = "core";
      window.wizard._state.deckSize = 18;
      window.wizard._state.categories = ["Access"];
      window.wizard._state.buckets = [{ id: "fix_now", name: { en: "Fix" } }];
      window.wizard._state.groups = [{ name: "Team A", players: [], categories: ["Access"] }];
      await window.wizard.submitCreateGame({ preventDefault: vi.fn() });

      const origFetch = globalThis.fetch;
      const prevFac = window.facilitator;
      window.facilitator = { loadFacilitatorView: vi.fn() };
      try {
        // HTTP 400 error response
        window.wizard._state.groups = [{ name: "Team A", players: ["Alice"], categories: ["Access"] }];
        globalThis.fetch = vi.fn().mockResolvedValueOnce({
          ok: false,
          status: 400,
          json: async () => ({ error_code: "bad_request" })
        });
        await window.wizard.submitCreateGame({ preventDefault: vi.fn() });

        // HTTP 201 offline workshop success
        globalThis.fetch = vi.fn().mockResolvedValueOnce({
          ok: true,
          status: 201,
          json: async () => ({ game_id: "g_new", master_token: "mt_123" })
        });
        await window.wizard.submitCreateGame({ preventDefault: vi.fn() });
        expect(window.utils.storage.getSession("master_token_g_new")).toBe("mt_123");
        expect(document.getElementById("wizard-game-password").value).toBe("");

        // HTTP 201 server-sync workshop generates E2EE root key
        document.getElementById("wizard-game-password").value = "StrongPass123!";
        document.getElementById("wizard-allow-server-sync").checked = true;
        globalThis.fetch = vi.fn().mockResolvedValueOnce({
          ok: true,
          status: 201,
          json: async () => ({ game_id: "g_sync_ok", master_token: "mt_ok" })
        });
        await window.wizard.submitCreateGame({ preventDefault: vi.fn() });
        expect(window.cutoverCrypto.getKey("g_sync_ok")).toBeTruthy();
      } finally {
        window.facilitator = prevFac;
        globalThis.fetch = origFetch;
      }
    });
  });
});
