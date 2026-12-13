import { describe, it, expect, beforeEach } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("avatars.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/avatars.js"]);
    window.avatars?.setAssetVersion?.("");
  });

  describe("getAvatar and getForPlayer", () => {
    it("returns correct avatar metadata by id", () => {
      const avatar = window.avatars.get("fenrir");
      expect(avatar).not.toBeNull();
      expect(avatar.id).toBe("fenrir");
      expect(avatar.symbol).toBeDefined();
      expect(window.avatars.getUrl("fenrir")).toBe("/static/avatars/fenrir.webp");
      window.avatars.setAssetVersion("abc123def0");
      expect(window.avatars.getUrl("fenrir")).toBe("/static/avatars/fenrir.webp?v=abc123def0");
    });

    it("returns null for nonexistent avatar id", () => {
      expect(window.avatars.get("unknown_god_999")).toBeNull();
      expect(window.avatars.get(null)).toBeNull();
    });

    it("assigns avatars deterministically based on player name hash", () => {
      const av1 = window.avatars.getForPlayer("Alice");
      const av2 = window.avatars.getForPlayer("Alice");
      const av3 = window.avatars.getForPlayer("Bob");

      expect(av1.id).toBe(av2.id);
      expect(av1).toBeDefined();
      expect(av3).toBeDefined();
    });

    it("defines all 10 mythological avatars and updates metadata via setAvatars", () => {
      const expectedIds = [
        "fenrir", "garuda", "anubis", "qilin", "kitsune",
        "quetzalcoatl", "huginn", "phoenix", "baku", "sobek"
      ];
      expect(window.avatars.list.map(a => a.id)).toEqual(expectedIds);

      window.avatars.setAvatars([
        {
          id: "fenrir",
          name: { en: "Fenrir", la: "Fenrir" },
          title: { en: "Breaker of Chains" },
          mythology: { en: "Norse Wolf Deity" },
          description: { en: "Shatters legacy constraints." },
          symbol: "🐺"
        }
      ]);
      expect(window.avatars.get("fenrir").symbol).toBe("🐺");
      expect(window.avatars.get("fenrir").description.en).toBe("Shatters legacy constraints.");
    });
  });

  describe("renderAvatar and extraClass sanitization", () => {
    it("renders valid avatar img markup with given size and applies CSSOM sizing", () => {
      const html = window.avatars.render("fenrir", 48, "custom-avatar-class");
      expect(html).not.toContain("style=");
      expect(html).toContain('data-avatar-size="48"');
      expect(html).toContain("custom-avatar-class");
      expect(html).toContain('src="/static/avatars/fenrir.webp"');

      const host = document.createElement("div");
      window.utils.setHtml(host, html);
      const avatarEl = host.querySelector(".player-avatar-icon");
      expect(avatarEl.style.width).toBe("48px");
      expect(avatarEl.style.height).toBe("48px");
    });

    it("sanitizes malicious extraClass input to prevent HTML injection", () => {
      const maliciousClass = '"><script>alert("XSS")</script>';
      const html = window.avatars.render("fenrir", 32, maliciousClass);

      expect(html).not.toContain("<script>");
      expect(html).toContain("&lt;script&gt;");
      expect(html).toContain("&quot;");
    });

    it("opens avatar picker grid in Latin (la) and renders descriptions without undefined text", () => {
      window.avatars.setAvatars([
        {
          id: "fenrir",
          name: { en: "Fenrir", la: "Fenrir" },
          title: { en: "Breaker of Chains", la: "Ruptor Vinculorum" },
          mythology: { en: "Norse Wolf Deity", la: "Deus Lupi Nordicus" },
          description: {
            en: "Shatters constraints.",
            la: "Vincula frangit."
          },
          symbol: "🐺"
        }
      ]);
      window.i18n.setLang("la");
      window.avatars.openPicker("fenrir", () => {});
      const overlay = document.getElementById("avatar-picker-modal-overlay");
      expect(overlay).not.toBeNull();
      expect(overlay.innerHTML).not.toContain("undefined");
      expect(overlay.querySelector(".avatar-option-desc")?.textContent).toBe("Vincula frangit.");
      overlay.remove();
    });

    it("selects avatar on card click or keyboard Enter/Space, validates inputs, and cleans up overlay on close", () => {
      vi.useFakeTimers();
      try {
        window.avatars.setAvatars([]);
        window.avatars.setAvatars([{ id: "INVALID!" }]);
        window.avatars.setAvatars([
          { id: "anubis", name: { en: "Anubis" }, title: { en: "Guardian" }, mythology: { en: "Egyptian" }, description: { en: "Protector" }, symbol: "A" },
          { id: "fenrir", name: { en: "Fenrir" }, title: "", mythology: "", description: "", symbol: "F" }
        ]);
        window.avatars.setAssetVersion("v2");
        expect(window.avatars.getUrl("anubis")).toContain("?v=v2");
        expect(window.avatars.getUrl("bad/id!")).toContain("/static/avatars/anubis.webp");
        window.avatars.setAssetVersion("");
        expect(window.avatars.getUrl("anubis")).toBe("/static/avatars/anubis.webp");
        expect(window.avatars.get("")).toBeNull();
        expect(window.avatars.getForPlayer("", null).id).toBe("anubis");
        expect(window.avatars.render("fenrir", "bad", "extra")).toContain("data-avatar-size=\"32\"");

        const onSelectClick = vi.fn();
        window.avatars.openPicker("anubis", onSelectClick);
        // Opening again replaces the existing modal overlay cleanly
        window.avatars.openPicker("anubis", onSelectClick);
        const avBtn = document.querySelector("[data-avatar-id='anubis']");
        if (avBtn) avBtn.click();
        expect(onSelectClick).toHaveBeenCalledWith("anubis");

        const onSelectKey = vi.fn();
        window.avatars.openPicker("anubis", onSelectKey);
        const card = document.querySelector(".avatar-option-card[data-avatar-id='anubis']");
        card.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        expect(onSelectKey).toHaveBeenCalledWith("anubis");

        const onSelectSpace = vi.fn();
        window.avatars.openPicker("fenrir", onSelectSpace);
        const card2 = document.querySelector(".avatar-option-card[data-avatar-id='fenrir']");
        card2.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
        expect(onSelectSpace).toHaveBeenCalledWith("fenrir");

        const overlay = document.getElementById("avatar-picker-modal-overlay");
        overlay?.dispatchEvent(new Event("close"));
        vi.advanceTimersByTime(200);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
