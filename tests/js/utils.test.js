import { describe, it, expect, beforeEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("utils.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js"]);
  });

  describe("escapeHtml", () => {
    it("escapes special HTML characters properly", () => {
      const input = `<script>alert("XSS & 'quotes'")</script>`;
      const output = window.utils.escapeHtml(input);
      expect(output).not.toContain("<script>");
      expect(output).toContain("&lt;script&gt;");
      expect(output).toContain("&amp;");
      expect(output).toContain("&quot;");
      expect(output).toContain("&#039;");
    });

    it("handles non-string values safely", () => {
      expect(window.utils.escapeHtml(null)).toBe("");
      expect(window.utils.escapeHtml(undefined)).toBe("");
      expect(window.utils.escapeHtml(12345)).toBe("12345");
    });
  });

  describe("sanitizeHexColor", () => {
    it("accepts valid 6-char hex color", () => {
      expect(window.utils.sanitizeHexColor("#0072B2")).toBe("#0072B2");
      expect(window.utils.sanitizeHexColor("#d55e00")).toBe("#d55e00");
    });

    it("rejects 3-char hex color and falls back to fallback", () => {
      expect(window.utils.sanitizeHexColor("#abc", "#0072B2")).toBe("#0072B2");
    });

    it("falls back to default color on invalid hex", () => {
      expect(window.utils.sanitizeHexColor("red", "#6366F1")).toBe("#6366F1");
      expect(window.utils.sanitizeHexColor("#12345", "#6366F1")).toBe("#6366F1");
      expect(window.utils.sanitizeHexColor("<script>", "#6366F1")).toBe("#6366F1");
      expect(window.utils.sanitizeHexColor(null, "#6366F1")).toBe("#6366F1");
    });
  });

  describe("sanitizeImageUrl", () => {
    it("allows valid local paths", () => {
      expect(window.utils.sanitizeImageUrl("/static/avatars/fenrir.webp")).toBe("/static/avatars/fenrir.webp");
      expect(window.utils.sanitizeImageUrl("/card_assets/images/card_001.webp")).toBe("/card_assets/images/card_001.webp");
    });

    it("resolves legacy saved card-back URLs to the available WebP artwork", () => {
      expect(window.utils.sanitizeImageUrl("/card_assets/images/card_back.png")).toBe("/card_assets/images/card_back.webp");
    });

    it("blocks javascript, external urls, and dangerous schemes with fallback", () => {
      const fallback = "/card_assets/images/card_back.webp";
      expect(window.utils.sanitizeImageUrl("javascript:alert(1)")).toBe(fallback);
      expect(window.utils.sanitizeImageUrl("data:text/html,<script>alert(1)</script>")).toBe(fallback);
      expect(window.utils.sanitizeImageUrl("https://evil.example.com/card.png")).toBe(fallback);
      expect(window.utils.sanitizeImageUrl("/static/../etc/passwd")).toBe(fallback);
      expect(window.utils.sanitizeImageUrl(null)).toBe(fallback);
    });
  });

  describe("safeJsonParse", () => {
    it("parses valid JSON string", () => {
      const parsed = window.utils.safeJsonParse('{"name": "Cutover", "version": 1}', null);
      expect(parsed).toEqual({ name: "Cutover", version: 1 });
    });

    it("returns fallback on malformed JSON", () => {
      const fallback = { error: true };
      const parsed = window.utils.safeJsonParse("{not valid json", fallback);
      expect(parsed).toBe(fallback);
    });

    it("neutralizes prototype pollution payloads", () => {
      const maliciousJson = '{"__proto__": {"polluted": true}, "normal": 42}';
      const parsed = window.utils.safeJsonParse(maliciousJson, {});
      expect(parsed.normal).toBe(42);
      expect(({}).polluted).toBeUndefined();
    });
  });

  describe("getBucketMeta", () => {
    it("returns correct metadata for standard buckets", () => {
      const meta = window.utils.getBucketMeta("testing");
      expect(meta).toBeDefined();
      expect(meta.symbol).toBeDefined();
      expect(meta.color).toBeDefined();
    });

    it("handles unknown bucket gracefully", () => {
      const meta = window.utils.getBucketMeta("nonexistent_bucket_id");
      expect(meta).toBeDefined();
      expect(meta.symbol).toBeDefined();
    });
  });

  describe("showAppConfirm", () => {
    beforeEach(() => {
      document.body.innerHTML = `
        <dialog id="app-dialog-modal">
          <h2 id="app-dialog-title"></h2>
          <p id="app-dialog-desc"></p>
          <button id="app-dialog-cancel-btn"></button>
          <button id="app-dialog-confirm-btn"></button>
        </dialog>
      `;
      document.getElementById("app-dialog-cancel-btn").addEventListener("click", () => {
        window.utils.closeAppDialog(false);
      });
      document.getElementById("app-dialog-confirm-btn").addEventListener("click", () => {
        window.utils.closeAppDialog(true);
      });
    });

    it("resolves previous confirmation on concurrent open and resolves false on native cancel event", async () => {
      const p1 = window.utils.showAppConfirm("Title 1", "Msg 1", false);
      const p2 = window.utils.showAppConfirm("Title 2", "Msg 2", true);
      expect(await p1).toBe(false);

      const dlg = document.getElementById("app-dialog-modal");
      dlg.dispatchEvent(new Event("cancel", { cancelable: true }));
      expect(await p2).toBe(false);
    });

    it("opens dialog modal and resolves true when confirmed", async () => {
      const confirmPromise = window.utils.showAppConfirm("Test Title", "Test Message");

      const titleEl = document.getElementById("app-dialog-title");
      expect(titleEl.textContent).toBe("Test Title");

      const confirmBtn = document.getElementById("app-dialog-confirm-btn");
      confirmBtn.click();

      const result = await confirmPromise;
      expect(result).toBe(true);
    });

    it("resolves false when cancel button is clicked", async () => {
      const confirmPromise = window.utils.showAppConfirm("Test Cancel", "Test Cancel Message");

      const cancelBtn = document.getElementById("app-dialog-cancel-btn");
      cancelBtn.click();

      const result = await confirmPromise;
      expect(result).toBe(false);
    });
  });

  describe("hydrateDynamicStyles and setHtml (strict CSP CSSOM hydration)", () => {
    it("hydrates dynamic CSSOM properties and custom variables while blocking unsafe CSS tokens", () => {
      const container = document.createElement("div");
      window.utils.setHtml(
        container,
        `<div class="triage-wheel-node" data-top-pct="25" data-left-pct="75" data-node-color="#0072B2" data-node-on-fill="#ffffff" data-node-rot="45deg" data-border-left-color="#D55E00" data-badge-dark="#38bdf8"></div>` +
        `<div class="unsafe" data-bg-color="red; background-image: url(https://evil.example.com)"></div>`
      );

      const node = container.querySelector(".triage-wheel-node");
      expect(node.style.top).toBe("25%");
      expect(node.style.left).toBe("75%");
      expect(node.style.getPropertyValue("--node-color")).toBe("#0072B2");
      expect(node.style.getPropertyValue("--node-on-fill")).toBe("#ffffff");
      expect(node.style.getPropertyValue("--node-rot")).toBe("45deg");
      expect(node.style.getPropertyValue("--badge-text-dark")).toBe("#38bdf8");
      expect(node.style.borderLeftColor).toBeTruthy();

      const unsafe = container.querySelector(".unsafe");
      expect(unsafe.style.backgroundColor).toBe("");
    });
  });

  describe("getAccessibleColors, Okabe-Ito palette, category translation, IDs & TTL storage", () => {
    it("computes WCAG AA accessible colors and guards against malformed hex inputs", () => {
      const paletteSamples = ["#0072B2", "#D55E00", "#E69F00", "#009E73", "#CC79A7", "#F0E442", "#000000", "#FFFFFF", "#56B4E9"];
      for (const hex of paletteSamples) {
        const res = window.utils.getAccessibleColors(hex);
        expect(res.textDark).toMatch(/^#[0-9a-f]{6}$/i);
        expect(res.textLight).toMatch(/^#[0-9a-f]{6}$/i);
        expect(["#ffffff", "#000000"]).toContain(res.onFill);
      }

      const coreEnCategories = [
        "Migration & Cutover Chaos",
        "Deep AI & Autonomy",
        "AI Governance & IP",
        "EU Regulation & Sovereignty",
        "Security, Identity & IAM",
        "Ecosystem & Integrations",
        "Finance, Scale & Lock-in",
        "Change Management & Adoption",
        "Operations & 24/7 Resilience",
        "Vendor Governance & Lifecycle"
      ];
      const colors = new Set(coreEnCategories.map(c => window.utils.CATEGORY_META[c].color));
      const symbols = new Set(coreEnCategories.map(c => window.utils.CATEGORY_META[c].symbol));
      expect(colors.size).toBe(10);
      expect(symbols.size).toBe(10);

      const bad = window.utils.getAccessibleColors("not-a-hex");
      expect(bad).toEqual({ textDark: "#38bdf8", textLight: "#00507d", onFill: "#ffffff" });
      const nanFree = window.utils.getAccessibleColors("#12");
      expect(nanFree.textDark).not.toContain("NaN");
      expect(nanFree.textLight).not.toContain("NaN");
    });

    it("deterministically assigns Okabe-Ito symbols and translates standard categories", () => {
      window.utils.resetDynamicCategories();
      const meta1 = window.utils.getCardMeta("Custom Quantum Risk A");
      const meta2 = window.utils.getCardMeta("Custom Quantum Risk B");
      expect(meta1.symbol).toBeTruthy();
      expect(meta1.color).toMatch(/^#/);
      expect(meta2.symbol).not.toBe(meta1.symbol);

      window.utils.setConfigData({
        standard_categories: [
          {
            id: "Migration & Cutover Chaos",
            name: { en: "Migration & Cutover Chaos", la: "Migratio et Chaos Commutationis" }
          }
        ]
      });
      expect(window.utils.translateCategory("Migration & Cutover Chaos", "la")).toBe("Migratio et Chaos Commutationis");
      expect(window.utils.translateCategory("Migratio et Chaos Commutationis", "en")).toBe("Migration & Cutover Chaos");
    });

    it("generates unique IDs and sweeps expired localStorage entries", () => {
      const id1 = window.utils.generateSecureId("n");
      const id2 = window.utils.generateSecureId("n");
      expect(id1).not.toBe(id2);

      localStorage.setItem("expired_ttl_item", JSON.stringify({ _hasTtl: true, expiresAt: Date.now() - 1000 }));
      localStorage.setItem("active_ttl_item", JSON.stringify({ _hasTtl: true, expiresAt: Date.now() + 60000 }));
      window.utils.storage.sweepExpired();
      expect(localStorage.getItem("expired_ttl_item")).toBeNull();
      expect(localStorage.getItem("active_ttl_item")).not.toBeNull();

      // Storage wrapper TTL set/get/remove & session storage
      window.utils.storage.set("ttl_obj", { ok: true }, 60000);
      expect(window.utils.storage.get("ttl_obj")).toEqual({ ok: true });
      window.utils.storage.remove("ttl_obj");
      expect(window.utils.storage.get("ttl_obj")).toBeNull();
      window.utils.storage.setSession("sess_k", "v1");
      expect(window.utils.storage.getSession("sess_k")).toBe("v1");
      window.utils.storage.removeSession("sess_k");
      expect(window.utils.storage.getSession("sess_k")).toBeNull();
    });
  });

  describe("getScrollBehavior", () => {
    it("returns 'auto' when prefers-reduced-motion is reduce, otherwise 'smooth'", () => {
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = () => ({ matches: true });
      expect(window.utils.getScrollBehavior()).toBe("auto");

      window.matchMedia = () => ({ matches: false });
      expect(window.utils.getScrollBehavior()).toBe("smooth");

      window.matchMedia = originalMatchMedia;
    });
  });

  describe("showToast popover Top Layer", () => {
    it("creates toast-container with popover=manual and invokes showPopover", () => {
      const existing = document.getElementById("toast-container");
      if (existing) existing.remove();

      const showSpy = vi.fn();
      const origCreate = document.createElement.bind(document);
      const createSpy = vi.spyOn(document, "createElement").mockImplementation((tag) => {
        const el = origCreate(tag);
        if (tag === "div") {
          el.showPopover = showSpy;
        }
        return el;
      });

      window.utils.showToast("Top layer toast", "info");
      createSpy.mockRestore();

      const container = document.getElementById("toast-container");
      expect(container).not.toBeNull();
      expect(container.getAttribute("popover")).toBe("manual");
      expect(showSpy).toHaveBeenCalled();
    });
  });

  describe("getLocalizedText & inspectDeckLanguages language-agnostic resolution", () => {
    it("resolves configured supported languages cleanly and rejects unsupported languages", () => {
      window.i18n.configureLanguages(["en", "la"], "en");
      const map = { en: "English", la: "Latina" };
      expect(window.utils.getLocalizedText(map, "la")).toBe("Latina");
      expect(window.utils.getLocalizedText(map, "de")).toBe("English");
      expect(window.utils.getLocalizedText({ de: "Deutsch" }, "fr")).toBe("");
      expect(window.utils.getLocalizedText({ de: "Deutsch" }, "de", "Fallback")).toBe("Fallback");
      expect(window.utils.getLocalizedText({}, "en", "Fallback")).toBe("Fallback");
      expect(window.utils.getLocalizedText("Neutral custom text", "la")).toBe("Neutral custom text");
    });

    it("inspects deck languages returning ok, warning (partial), error (0 supported), and neutral status", () => {
      const okDeck = [
        { id: 1, title: { en: "T", la: "Ti" }, description: { en: "D", la: "De" }, category_name: { en: "C", la: "Cat" } }
      ];
      expect(window.utils.inspectDeckLanguages(okDeck, ["en", "la"])).toEqual({
        status: "ok",
        isLanguageNeutral: false,
        availableLanguages: ["en", "la"],
        missingLanguages: [],
        isCompatible: true
      });

      const laOnlyDeck = [
        { id: 1, title: { la: "Titulus" }, description: { la: "Descriptio" }, category_name: { la: "Cat" } }
      ];
      expect(window.utils.inspectDeckLanguages(laOnlyDeck, ["en", "la"])).toEqual({
        status: "warning",
        isLanguageNeutral: false,
        availableLanguages: ["la"],
        missingLanguages: ["en"],
        isCompatible: true
      });

      const unsupportedDeck = [
        { id: 1, title: { de: "Titel" }, description: { de: "Beschreibung" }, category_name: { de: "Kat" } }
      ];
      expect(window.utils.inspectDeckLanguages(unsupportedDeck, ["en", "la"])).toEqual({
        status: "error",
        isLanguageNeutral: false,
        availableLanguages: [],
        missingLanguages: ["en", "la"],
        isCompatible: false
      });

      const neutralDeck = [{ id: 1, title: "Plain Title", description: "Plain Desc", category: "Sec" }];
      expect(window.utils.inspectDeckLanguages(neutralDeck, ["en", "la"])).toEqual({
        status: "ok",
        isLanguageNeutral: true,
        availableLanguages: ["en", "la"],
        missingLanguages: [],
        isCompatible: true
      });
    });

    it("builds language maps dynamically across configured supported languages", () => {
      window.i18n.configureLanguages(["xx", "yy"], "xx");
      expect(window.utils.buildSupportedLanguageMap("Sec")).toEqual({ xx: "Sec", yy: "Sec" });
    });
  });

  describe("Safari clipboard, ModalFocusTrap fixed elements & dialog cancel", () => {
    it("shows error toast when execCommand('copy') returns false and supports Promise input", async () => {
      const origClipboard = navigator.clipboard;
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
      const origExec = document.execCommand;
      document.execCommand = vi.fn().mockReturnValue(false);

      document.body.innerHTML = "";
      window.utils.copyToClipboard("hello", "Copied!");
      const errToast = document.querySelector(".toast-error");
      const okToast = document.querySelector(".toast-success");
      expect(errToast).not.toBeNull();
      expect(okToast).toBeNull();

      document.execCommand = vi.fn().mockReturnValue(true);
      document.body.innerHTML = "";
      window.utils.copyToClipboard(Promise.resolve("async-text"), "Async copied!");
      await new Promise(r => setTimeout(r, 15));
      expect(document.querySelector(".toast-success")).not.toBeNull();

      document.execCommand = origExec;
      Object.defineProperty(navigator, "clipboard", { value: origClipboard, configurable: true });
    });

    it("includes position: fixed buttons in ModalFocusTrap._getFocusable even when offsetParent is null", () => {
      document.body.innerHTML = `
        <div id="trap-modal">
          <button id="fixed-nav" style="position: fixed;">Next</button>
          <button id="hidden-btn" style="display: none;">Hidden</button>
        </div>
      `;
      const modal = document.getElementById("trap-modal");
      const focusable = window.utils.ModalFocusTrap._getFocusable(modal);
      expect(focusable.map(n => n.id)).toEqual(["fixed-nav"]);
    });

    it("blurs focused input on dialog cancel instead of closing, and calls close() before aria-hidden", () => {
      document.body.innerHTML = `
        <dialog id="test-dlg">
          <input id="dlg-input" type="text" />
        </dialog>
      `;
      const dlg = document.getElementById("test-dlg");
      const input = document.getElementById("dlg-input");
      const callOrder = [];
      dlg.showModal = () => { dlg.setAttribute("open", ""); };
      dlg.close = () => {
        callOrder.push(`close:aria-hidden=${dlg.getAttribute("aria-hidden")}`);
        dlg.removeAttribute("open");
      };

      window.utils.openDialog(dlg);
      input.focus();
      const blurSpy = vi.spyOn(input, "blur");
      dlg.dispatchEvent(new Event("cancel", { cancelable: true }));
      expect(blurSpy).toHaveBeenCalled();
      expect(dlg.classList.contains("open")).toBe(true);

      window.utils.closeDialog(dlg);
      expect(callOrder).toEqual(["close:aria-hidden=null"]);
      expect(dlg.getAttribute("aria-hidden")).toBe("true");
    });

    it("rejects non-image static paths in sanitizeImageUrl", () => {
      expect(window.utils.sanitizeImageUrl("/static/js/app.js")).toBe("/card_assets/images/card_back.webp");
    });

    it("ensures getAccessibleColors().onFill meets WCAG 2.2 AA (>= 4.5:1) for all palette and midtone colors", () => {
      function relLum(hex) {
        const clean = hex.replace("#", "");
        const [r, g, b] = [0, 2, 4].map(i => {
          const v = Number.parseInt(clean.slice(i, i + 2), 16) / 255;
          return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      }
      function contrast(hexA, hexB) {
        const l1 = relLum(hexA);
        const l2 = relLum(hexB);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      }

      const samples = [
        ...window.utils.DYNAMIC_PALETTE.map(p => (typeof p === "string" ? p : p.color)),
        "#808080",
        "#6366f1",
        "#0284c7"
      ];
      for (const hex of samples) {
        const { onFill } = window.utils.getAccessibleColors(hex);
        expect(contrast(onFill, hex)).toBeGreaterThanOrEqual(4.5);
      }
    });

    it("supports storage.removeByPrefixes and storage.clearSession including SecurityError fallback", () => {
      window.utils.storage.clearMemory();
      window.utils.storage.set("cutover_alpha", "1");
      window.utils.storage.set("other_beta", "2");
      window.utils.storage.setSession("cutover_e2ee_key_g1", "abc");
      window.utils.storage.setSession("keep_me", "yes");

      window.utils.storage.removeByPrefixes(["cutover_"], "local");
      expect(window.utils.storage.get("cutover_alpha")).toBeNull();
      expect(window.utils.storage.get("other_beta")).toBe("2");

      window.utils.storage.removeByPrefixes(["cutover_e2ee_key_"], "session");
      expect(window.utils.storage.getSession("cutover_e2ee_key_g1")).toBeNull();
      expect(window.utils.storage.getSession("keep_me")).toBe("yes");

      window.utils.storage.clearSession();
      expect(window.utils.storage.getSession("keep_me")).toBeNull();

      // Simulate SecurityError on window.localStorage / window.sessionStorage
      const origLocal = window.localStorage;
      const origSession = window.sessionStorage;
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get() { throw new DOMException("Blocked", "SecurityError"); }
      });
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get() { throw new DOMException("Blocked", "SecurityError"); }
      });
      try {
        window.utils.storage.set("cutover_mem", "ok");
        window.utils.storage.setSession("sess_mem", "ok");
        expect(() => window.utils.storage.removeByPrefixes(["cutover_"], "local")).not.toThrow();
        expect(window.utils.storage.get("cutover_mem")).toBeNull();
        expect(() => window.utils.storage.clearSession()).not.toThrow();
        expect(window.utils.storage.getSession("sess_mem")).toBeNull();
      } finally {
        Object.defineProperty(window, "localStorage", { configurable: true, value: origLocal });
        Object.defineProperty(window, "sessionStorage", { configurable: true, value: origSession });
      }
    });

    it("places toast action button outside live-region role=status/role=alert", () => {
      document.body.innerHTML = "";
      window.utils.showToast("Card moved", "info", {
        actionLabel: "Undo",
        onAction: () => {}
      });
      const toast = document.querySelector("#toast-container .toast");
      expect(toast).not.toBeNull();
      expect(toast.getAttribute("role")).toBeNull();
      const liveMsg = toast.querySelector(".toast-message");
      expect(liveMsg.getAttribute("role")).toBe("status");
      const actionBtn = toast.querySelector(".toast-action-btn");
      expect(actionBtn).not.toBeNull();
      expect(liveMsg.contains(actionBtn)).toBe(false);
    });

    it("expands 3-char hex colors, resolves localized fallback text, and builds note meta badges", () => {
      const lum = window.utils.getColorLuminance ? window.utils.getColorLuminance("#abc") : 0;
      expect(typeof lum).toBe("number");
      const origSupported = window.i18n.getSupportedLanguages;
      window.i18n.getSupportedLanguages = () => [];
      expect(window.utils.getLocalizedText({ en: "", la: "Textus Latinus" }, "en")).toBe("Textus Latinus");
      window.i18n.getSupportedLanguages = origSupported;

      const badges = window.utils.buildNoteMetaBadgesHtml({ priority: "P1", owner: "@Alice" }, "en");
      expect(badges).toContain("P1");
      expect(badges).toContain("@Alice");

      const dlg = document.createElement("div");
      dlg.id = "custom-test-dialog";
      document.body.appendChild(dlg);
      window.utils.closeDialog(dlg);
      expect(dlg.getAttribute("aria-hidden")).toBe("true");
    });

    it("resolves card category labels, toggles password visibility, and handles storage TTL/JSON edge cases", () => {
      window.i18n?.setLang?.("en");
      expect(window.utils.resolveCardCategoryLabel(null, "en", "Fallback")).toBe("Fallback");
      expect(window.utils.resolveCardCategoryLabel({ category_name: "Custom Name" }, "en")).toBe("Custom Name");
      expect(window.utils.resolveCardCategoryLabel({ category: { en: "Security" } }, "en", "SecFallback")).toBeTruthy();
      expect(window.utils.resolveCardCategoryLabel({ category: "IAM" }, "en")).toBe("IAM");
      expect(window.utils.resolveCardCategoryLabel({ category: "" }, "en", "Def")).toBe("Def");

      document.body.innerHTML = `<input id="pw-field" type="password" value="abc" /><button id="pw-btn"></button>`;
      const btn = document.getElementById("pw-btn");
      window.utils.togglePasswordVisibility("pw-field", btn);
      expect(document.getElementById("pw-field").type).toBe("text");
      expect(btn.getAttribute("aria-pressed")).toBe("true");
      window.utils.togglePasswordVisibility(document.getElementById("pw-field"), btn);
      expect(document.getElementById("pw-field").type).toBe("password");
      expect(btn.getAttribute("aria-pressed")).toBe("false");
      window.utils.togglePasswordVisibility("missing-field", btn);

      // TTL expiry and getJson fallback
      const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1000);
      window.utils.storage.set("ttl_item", { ok: true }, 50);
      expect(window.utils.storage.getJson("ttl_item", null)).toEqual({ ok: true });
      nowSpy.mockReturnValue(2000);
      expect(window.utils.storage.get("ttl_item", "expired")).toBe("expired");
      nowSpy.mockRestore();

      expect(window.utils.storage.getJson("nonexistent_json_key", { fb: 1 })).toEqual({ fb: 1 });
    });

    it("handles toast action button errors, popover API calls, and screen reader announcements", () => {
      vi.useFakeTimers();
      const origCreate = document.createElement.bind(document);
      const spyErr = vi.spyOn(console, "error").mockImplementation(() => {});
      const createSpy = vi.spyOn(document, "createElement").mockImplementation((tag) => {
        const el = origCreate(tag);
        if (tag === "div") {
          el.showPopover = vi.fn();
          el.hidePopover = vi.fn();
          el.matches = vi.fn(() => true);
        }
        return el;
      });
      try {
        document.body.innerHTML = `<div id="sr-live-region"></div><div id="sr-announcer"></div>`;
        const onAction = vi.fn(() => {
          throw new Error("action-failed");
        });
        window.utils.showToast("Action message", "warning", {
          duration: 300,
          actionLabel: "Undo",
          onAction
        });
        const btn = document.querySelector(".toast-action-btn");
        expect(btn).not.toBeNull();
        btn.click();
        expect(onAction).toHaveBeenCalledTimes(1);
        expect(spyErr).toHaveBeenCalled();

        vi.advanceTimersByTime(600);
        window.utils.announceToScreenReader("SR alert");
        vi.advanceTimersByTime(200);
        expect(document.getElementById("sr-announcer").textContent).toBe("SR alert");
      } finally {
        createSpy.mockRestore();
        spyErr.mockRestore();
        vi.useRealTimers();
      }
    });

    it("copies async and sync text via ClipboardItem, writeText, and execCommand fallbacks", async () => {
      const origClipboard = navigator.clipboard;
      const origExec = document.execCommand;
      vi.stubGlobal("ClipboardItem", class MockClipboardItem {
        constructor(data) { this.data = data; }
      });
      try {
        const writeMock = vi.fn().mockResolvedValue(undefined);
        const writeTextMock = vi.fn().mockRejectedValue(new Error("denied"));
        Object.defineProperty(navigator, "clipboard", {
          value: { write: writeMock, writeText: writeTextMock },
          configurable: true
        });
        document.execCommand = vi.fn(() => false);

        window.utils.copyToClipboard(Promise.resolve("async-secret"), "Copied!");
        await new Promise(r => setTimeout(r, 10));
        expect(writeMock).toHaveBeenCalled();

        window.utils.copyToClipboard("sync-secret");
        await new Promise(r => setTimeout(r, 10));
        expect(writeTextMock).toHaveBeenCalledWith("sync-secret");

        Object.defineProperty(navigator, "clipboard", {
          value: { writeText: vi.fn().mockResolvedValue(undefined) },
          configurable: true
        });
        window.utils.copyToClipboard("hello", "Copied OK");
        await new Promise(r => setTimeout(r, 10));
        expect(document.querySelector(".toast-success")).not.toBeNull();
      } finally {
        document.execCommand = origExec;
        Object.defineProperty(navigator, "clipboard", { value: origClipboard, configurable: true });
        vi.unstubAllGlobals();
      }
    });

    it("falls back to window.alert and window.confirm when #app-dialog-modal is absent", async () => {
      document.body.innerHTML = "";
      const origAlert = window.alert;
      const origConfirm = window.confirm;
      window.alert = vi.fn();
      window.confirm = vi.fn(() => true);
      try {
        expect(await window.utils.showAppConfirm("T", "M", true)).toBe(true);
        expect(await window.utils.showAppConfirm("T", "M", false)).toBe(true);
        expect(window.confirm).toHaveBeenCalled();
        expect(window.alert).toHaveBeenCalled();
      } finally {
        window.alert = origAlert;
        window.confirm = origConfirm;
      }
    });

    it("traps Tab/Shift+Tab focus, exits fullscreen on cancel, and tolerates throwing showModal/close", () => {
      document.body.innerHTML = `
        <dialog id="trap-dlg">
          <button id="trap-b1" style="position: fixed">One</button>
          <button id="trap-b2" style="position: fixed">Two</button>
        </dialog>
      `;
      const dlg = document.getElementById("trap-dlg");
      const b1 = document.getElementById("trap-b1");
      const b2 = document.getElementById("trap-b2");
      window.utils.openDialog(dlg, b1);
      b2.focus();
      b2.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      b1.focus();
      b1.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }));
      window.utils.closeDialog(dlg);

      document.body.innerHTML = `<dialog id="fs-dlg"></dialog>`;
      const fsDlg = document.getElementById("fs-dlg");
      window.utils.openDialog(fsDlg);
      Object.defineProperty(document, "fullscreenElement", { value: fsDlg, configurable: true });
      document.exitFullscreen = vi.fn().mockResolvedValue(undefined);
      try {
        fsDlg.dispatchEvent(new Event("cancel", { cancelable: true }));
        expect(document.exitFullscreen).toHaveBeenCalled();
      } finally {
        Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
      }

      document.body.innerHTML = `<dialog id="throw-dlg"></dialog>`;
      const throwDlg = document.getElementById("throw-dlg");
      throwDlg.showModal = () => { throw new Error("unsupported"); };
      throwDlg.close = () => { throw new Error("unsupported"); };
      expect(() => window.utils.openDialog(throwDlg)).not.toThrow();
      expect(() => window.utils.closeDialog(throwDlg)).not.toThrow();
    });

    it("sweeps expired TTL keys and handles localStorage/sessionStorage error fallbacks", () => {
      window.localStorage.setItem("expired_k", JSON.stringify({ _hasTtl: true, expiresAt: Date.now() - 5000, val: "old" }));
      expect(window.utils.storage.get("expired_k", "def")).toBe("def");
      window.localStorage.setItem("expired_k2", JSON.stringify({ _hasTtl: true, expiresAt: Date.now() - 5000, val: "old" }));
      window.localStorage.setItem("plain_non_json", "not-json");
      window.localStorage.setItem("plain_json_no_ttl", JSON.stringify({ a: 1 }));
      window.utils.storage.sweepExpired();
      expect(window.localStorage.getItem("expired_k2")).toBeNull();
      expect(window.localStorage.getItem("plain_non_json")).toBe("not-json");
      expect(window.localStorage.getItem("plain_json_no_ttl")).toBe(JSON.stringify({ a: 1 }));

      window.utils.storage.setSession("s_obj", { a: 1 });
      expect(window.utils.storage.getSession("s_obj")).toContain("1");
      window.utils.storage.removeSession("s_obj");

      const origSS = window.sessionStorage;
      const origLS = window.localStorage;
      Object.defineProperty(window, "sessionStorage", {
        value: {
          setItem: () => { throw new Error("quota"); },
          getItem: () => { throw new Error("quota"); },
          removeItem: () => { throw new Error("quota"); }
        },
        configurable: true
      });
      Object.defineProperty(window, "localStorage", {
        value: {
          getItem: () => { throw new Error("sec"); },
          setItem: () => { throw new Error("sec"); },
          removeItem: () => { throw new Error("sec"); },
          get length() { throw new Error("sec"); }
        },
        configurable: true
      });
      try {
        expect(window.utils.storage.setSession("s_fail", "v")).toBe(false);
        expect(window.utils.storage.getSession("s_fail")).toBe("v");
        expect(window.utils.storage.removeSession("s_fail")).toBe(false);
        expect(window.utils.storage.set("k_err", "v")).toBe(false);
        expect(window.utils.storage.get("k_err")).toBe("v");
        expect(window.utils.storage.remove("k_err")).toBe(false);
        expect(() => window.utils.storage.sweepExpired()).not.toThrow();
      } finally {
        Object.defineProperty(window, "sessionStorage", { value: origSS, configurable: true });
        Object.defineProperty(window, "localStorage", { value: origLS, configurable: true });
      }
    });

    it("provides card ID sorting, CSS escaping, deck inspection, 3-digit hex metadata, and API error messages", () => {
      delete document.body.dataset.activeView;
      document.body.innerHTML = `<div id="view-merge" style="display: block"></div>`;
      expect(window.utils.detectActiveView()).toBe("merge");
      document.body.innerHTML = `<div id="view-facilitator" style="display: block"></div>`;
      expect(window.utils.detectActiveView()).toBe("facilitator");
      document.body.innerHTML = "";
      expect(window.utils.detectActiveView()).toBe("");
      expect(window.utils.compareCardIds("2", "10")).toBeLessThan(0);
      expect(window.utils.escapeCssAttr('a"b')).toContain('\\"');
      expect(window.utils.safeJsonParse("{bad", null)).toBeNull();

      [400, 401, 403, 404, 429, 500].forEach(code => {
        expect(window.utils.getApiErrorMessage({}, code).length).toBeGreaterThan(0);
      });
      expect(window.utils.getApiErrorMessage({ error_code: "rate_limited" }, 429)).toBeTruthy();
      expect(window.utils.getApiErrorMessage({ detail: "custom detail" }, 400)).toBeTruthy();

      window.i18n.configureLanguages(["en", "la"], "en");
      expect(window.utils.inspectDeckLanguages([]).isCompatible).toBe(false);
      expect(window.utils.inspectDeckLanguages([{ id: 1, title: { en: "T" }, description: { en: "D" } }]).status).toBe("warning");
      expect(window.utils.getCardMeta("UnknownCat")).toBeTruthy();
      expect(window.utils.getCardMeta(null)).toBeTruthy();
      expect(window.utils.getCategoryNameObject({ en: "Sec" })).toEqual({ en: "Sec" });

      window.utils.setConfigData({
        category_meta: { ShortHex: { color: "#abc", icon: "shield", symbol: "S" } }
      });
      expect(window.utils.getCardMeta("ShortHex").color).toBe("#abc");
      expect(window.utils.getAccessibleColors("#abc").onFill).toMatch(/^#/);
    });
  });
});
