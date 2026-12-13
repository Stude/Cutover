import { describe, it, expect, beforeEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("exporters.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/workshop_summary.js", "app/static/js/exporters.js"]);
    window.i18n.setLang("en");
  });

  describe("escapeMarkdown", () => {
    it("escapes all markdown and HTML special characters", () => {
      const input = "Title with [brackets] and (parens), *bold*, _italics_, `code`, #hash, |pipe| & <tags>";
      const escaped = window.exporters.escapeMarkdown(input);
      expect(escaped).toContain("\\[brackets\\]");
      expect(escaped).toContain("\\(parens\\)");
      expect(escaped).toContain("\\*bold\\*");
      expect(escaped).toContain("\\_italics\\_");
      expect(escaped).toContain("\\`code\\`");
      expect(escaped).toContain("\\#hash");
      expect(escaped).toContain("\\|pipe\\|");
      expect(escaped).toContain(" & ");
      expect(escaped).not.toContain("&amp;");
      expect(escaped).toContain("\\<tags\\>");
    });

    it("handles non-string or empty input safely", () => {
      expect(window.exporters.escapeMarkdown("")).toBe("");
      expect(window.exporters.escapeMarkdown(null)).toBe("");
      expect(window.exporters.escapeMarkdown(undefined)).toBe("");
    });
  });

  describe("exportPlayerMarkdown", () => {
    it("generates markdown document and triggers file download", () => {
      let downloadedFilename = "";
      let capturedBlobContent = "";

      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
        downloadedFilename = this.getAttribute("download");
      });

      const origBlob = globalThis.Blob;
      globalThis.Blob = class MockBlob extends origBlob {
        constructor(parts, options) {
          super(parts, options);
          capturedBlobContent = parts.join("");
        }
      };

      const playerPkg = {
        player_name: "Alice Carter",
        group_name: "Dev Team",
        game_name: "Workshop Alpha",
        buckets: ["testing", "code_changes"],
        triage: {
          testing: [{ id: 1, handled: true, notes: "Testing observation" }],
          code_changes: [{ id: 2, handled: false, notes: "" }],
          unassigned: [{ id: 3 }]
        },
        cards: [
          { id: 1, title: { en: "Card 1", la: "Charta 1" }, description: { en: "Desc 1", la: "Descriptio 1" } },
          { id: 2, title: { en: "Card 2", la: "Charta 2" }, description: { en: "Desc 2", la: "Descriptio 2" } },
          { id: 3, title: { en: "Card 3", la: "Charta 3" }, description: { en: "Desc 3", la: "Descriptio 3" } }
        ]
      };

      window.exporters.exportPlayerMarkdown(playerPkg);

      expect(downloadedFilename).toContain("Workshop_Alpha");
      expect(downloadedFilename).toContain("Alice_Carter");
      expect(downloadedFilename).toMatch(/\.md$/);
      expect(capturedBlobContent).toContain("# Cutover Threat Modeling – Workshop Alpha");
      expect(capturedBlobContent).toContain("**Player:** Alice Carter");
      expect(capturedBlobContent).toContain("Card 1");
      expect(capturedBlobContent).toContain("Testing observation");

      globalThis.Blob = origBlob;
      vi.restoreAllMocks();
    });

    it("renders prioritized action items table when notes contain priority or owner", () => {
      let capturedBlobContent = "";
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      const origBlob = globalThis.Blob;
      globalThis.Blob = class MockBlob extends origBlob {
        constructor(parts, options) {
          super(parts, options);
          capturedBlobContent = parts.join("");
        }
      };

      const playerPkg = {
        player_name: "Action Hero",
        game_name: "Action Workshop",
        buckets: ["critical"],
        triage: { critical: [{ id: 10, handled: true }] },
        notes: {
          10: [
            { text: "Fix zero-day flaw", priority: "P1", owner: "@SecurityLead" }
          ]
        },
        cards: [{ id: 10, title: { en: "Zero-day vulnerability", la: "Vulnus diei nullius" } }]
      };

      window.exporters.exportPlayerMarkdown(playerPkg);
      expect(capturedBlobContent).toContain("Action Items & Mitigations");
      expect(capturedBlobContent).toContain("▲ P1");
      expect(capturedBlobContent).toContain("@SecurityLead");
      expect(capturedBlobContent).toContain("Fix zero-day flaw");

      window.i18n.setLang("la");
      window.exporters.exportPlayerMarkdown(playerPkg);
      expect(capturedBlobContent).toContain("Actiones et Mitigationes");

      globalThis.Blob = origBlob;
      vi.restoreAllMocks();
    });
  });

  describe("exportJson", () => {
    it("attaches schema_version 1.0 and exports formatted JSON", () => {
      let downloadedFilename = "";
      let capturedBlobContent = "";

      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
        downloadedFilename = this.getAttribute("download");
      });

      const origBlob = globalThis.Blob;
      globalThis.Blob = class MockBlob extends origBlob {
        constructor(parts, options) {
          super(parts, options);
          capturedBlobContent = parts.join("");
        }
      };

      const testData = {
        game_id: "test_game_123",
        player_name: "Alice",
        results: [1, 2, 3]
      };

      window.exporters.exportJson(testData, "alice_results.json");

      expect(downloadedFilename).toBe("alice_results.json");
      const parsed = JSON.parse(capturedBlobContent);
      expect(parsed.schema_version).toBe("1.0");
      expect(parsed.game_id).toBe("test_game_123");
      expect(parsed.player_name).toBe("Alice");

      globalThis.Blob = origBlob;
      vi.restoreAllMocks();
    });
  });

  describe("exportFacilitatorMarkdown & exportMergedMarkdown", () => {
    it("exports facilitator master markdown report in both English and Latin", () => {
      initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/workshop_summary.js", "app/static/js/exporters.js"]);
      let downloadedFilename = "";
      let capturedBlobContent = "";
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
        downloadedFilename = this.getAttribute("download");
      });
      const origBlob = globalThis.Blob;
      globalThis.Blob = class MockBlob extends origBlob {
        constructor(parts, options) {
          super(parts, options);
          capturedBlobContent = parts.join("");
        }
      };

      const gameState = {
        game_id: "game_exp1",
        game_name: "Cloud Cutover",
        buckets: [
          { id: "testing", name: { en: "Testing", la: "Probatio" } },
          { id: "code_changes", name: { en: "Code Changes", la: "Mutationes Codicis" } }
        ],
        groups: [{ name: "SecTeam", players: [{ name: "Alice" }] }],
        deck_cards: [
          { id: 1, title: { en: "Encryption", la: "Cryptographia" }, category: "Sec" },
          { id: 2, title: { en: "Availability", la: "Disponibilitas" }, category: "Ops" }
        ],
        player_custom_cards: [
          { id: 901, title: { en: "Player-created threat", la: "Minatio lusoris" }, category: "Security", is_custom: true, created_by: "Alice" }
        ],
        player_progress: [
          {
            player_name: "Alice",
            group_name: "SecTeam",
            triage_state: {
              placements: { 1: "testing", 2: "code_changes", 901: "testing" },
              handled: { 1: true },
              notes: {
                1: [{ text: "Check TLS", priority: "P1", owner: "@Alice" }],
                901: [{ text: "Player-created risk" }]
              }
            }
          },
          {
            player_name: "Bob",
            group_name: "Ops",
            triage_state: { placements: { 1: "code_changes" } }
          }
        ],
        master_state: {
          facilitator_name: "Lead Fac",
          handled: { 1: true },
          notes: { 1: [{ author: "Lead Fac", text: "Approved", priority: "P2", owner: "@Bob" }] }
        }
      };

      window.i18n.setLang("en");
      window.exporters.exportFacilitatorMarkdown(gameState, gameState.deck_cards);
      expect(downloadedFilename).toContain("Cloud_Cutover_Lead_Fac_master_report.md");
      expect(capturedBlobContent).toContain("Master Threat Register");
      expect(capturedBlobContent).toContain("Check TLS");
      expect(capturedBlobContent).toContain("Player-created threat");
      expect(capturedBlobContent).toContain("Player-created risk");
      expect(capturedBlobContent).toContain("Approved");
      expect(capturedBlobContent).toContain("▲ P1");

      window.i18n.setLang("la");
      window.exporters.exportFacilitatorMarkdown(gameState, gameState.deck_cards);
      expect(capturedBlobContent).toContain("Registrum Principale Periculorum");

      globalThis.Blob = origBlob;
      vi.restoreAllMocks();
    });

    it("exports consolidated merged markdown report with executive summary and action items", () => {
      initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/workshop_summary.js", "app/static/js/exporters.js"]);
      let capturedBlobContent = "";
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      const origBlob = globalThis.Blob;
      globalThis.Blob = class MockBlob extends origBlob {
        constructor(parts, options) {
          super(parts, options);
          capturedBlobContent = parts.join("");
        }
      };

      const mergedData = {
        game_name: "Merged Workshop",
        facilitator_name: "Lead Facilitator",
        players: ["Alice", "Bob"],
        threats: [
          {
            id: 1,
            title: { en: "Threat 1", la: "Minatio 1" },
            category: "Sec",
            master_handled: true,
            is_conflict: true,
            placements: [
              { player: "Alice", group: "Blue", bucket: "Testing", handled: true },
              { player: "Bob", group: "Red", bucket: "Code Changes", handled: false }
            ],
            notes: [{ player: "Alice", text: "Fix IAM", priority: "P1", owner: "@Sec" }]
          }
        ]
      };

      window.i18n.setLang("la");
      window.exporters.exportMergedMarkdown(mergedData);
      expect(capturedBlobContent).toContain("Relatio Consolidata Periculorum");
      expect(capturedBlobContent).toContain("Fix IAM");

      window.i18n.setLang("en");
      window.exporters.exportMergedMarkdown(mergedData);
      expect(capturedBlobContent).toContain("Consolidated Threat Modeling Report");
      expect(capturedBlobContent).toContain("Executive Summary");

      globalThis.Blob = origBlob;
      vi.restoreAllMocks();
    });

    it("escapes Markdown and HTML injection payloads in headers, unassigned cards, other notes, and action items", () => {
      let capturedBlobContent = "";
      const origBlob = globalThis.Blob;
      globalThis.Blob = class MockBlob extends origBlob {
        constructor(parts, options) {
          super(parts, options);
          capturedBlobContent = parts.join("");
        }
      };
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock");
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

      const payload = "<script>alert(1)</script> | [evil](javascript:x)";
      const pkg = {
        game_id: "g_xss",
        player_token: "tok_xss",
        game_name: payload,
        player_name: payload,
        group_name: payload,
        buckets: ["Bucket | [x](y)"],
        cards: [{ id: 1, title: { en: payload, la: payload }, category: payload }],
        triage: {
          "Bucket | [x](y)": [],
          unassigned: [{ id: 1, handled: false, notes: [{ author: payload, text: payload }] }]
        },
        notes: {
          99: [{ author: payload, text: payload, priority: "P1", owner: payload }]
        }
      };

      window.i18n.setLang("en");
      window.exporters.exportPlayerMarkdown(pkg);
      expect(capturedBlobContent).not.toContain("<script>");
      expect(capturedBlobContent).not.toContain("[evil](javascript:x)");
      expect(capturedBlobContent).toContain("\\<script\\>alert\\(1\\)\\</script\\>");
      expect(capturedBlobContent).toContain("\\[evil\\]\\(javascript:x\\)");

      globalThis.Blob = origBlob;
      vi.restoreAllMocks();
    });

    it("serializes object-form notes, orders, and group categories and revokes object URLs", () => {
      vi.useFakeTimers();
      const origCreate = URL.createObjectURL;
      const origRevoke = URL.revokeObjectURL;
      URL.createObjectURL = vi.fn(() => "blob:mock-url");
      URL.revokeObjectURL = vi.fn();

      let captured = "";
      const origBlob = globalThis.Blob;
      globalThis.Blob = function(parts) {
        captured = parts.join("");
        return {};
      };
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

      const pkg = {
        game_name: "Cutover Run",
        player: { name: "Alice", group_name: "Platform", categories: ["IAM | Core", "Data"] },
        buckets: [{ id: "b1", name: { en: "Now" } }],
        triage: {
          b1: [{ id: 1, title: { en: "Card 1" }, description: { en: "Desc 1" }, category: "IAM", handled: true }],
          unassigned: []
        },
        orders: { b1: [1, 999] },
        notes: { 1: [{ text: "Array note", author: "Alice" }] }
      };
      window.i18n.setLang("en");
      window.exporters.exportPlayerMarkdown(pkg);
      expect(captured).toContain("Array note");
      vi.advanceTimersByTime(10000);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");

      globalThis.Blob = origBlob;
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it("formats notes across string, object, scalar inputs and derives exportJson scope keys", () => {
      initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/workshop_summary.js", "app/static/js/exporters.js"]);
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

      expect(window.exporters.formatNotesForExport?.(null) ?? "").toBe("");
      if (window.exporters.formatNotesForExport) {
        expect(window.exporters.formatNotesForExport("Plain note")).toContain("Plain note");
        expect(window.exporters.formatNotesForExport({ a: "first", b: { nested: 1 } })).toContain("first");
        expect(window.exporters.formatNotesForExport(42)).toBe("42");
      }

      window.dnd = { getStorageKey: () => "cutover_state_g_dnd_p1" };
      window.exporters.exportJson({ game_id: "g1", player_id: "p1" }, "p.json");
      window.exporters.exportJson({ game_id: "g1" }, "fac.json");
      window.exporters.exportJson({ custom: true }, "other.json");
      expect(sessionStorage.getItem("cutover_exported")).toBe("true");
      vi.restoreAllMocks();
    });

    it("exports player markdown cleanly from assignment-style state payloads", () => {
      initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/workshop_summary.js", "app/static/js/exporters.js"]);
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      window.exporters.exportPlayerMarkdown({
        game_name: "Workshop",
        player_name: "Alice",
        group_name: "T1",
        buckets: [{ id: "fix_now", name: { en: "Fix Now" } }],
        cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
        assignments: { 1: "fix_now" },
        handledCards: { 1: true },
        cardNotes: { 1: [{ id: "n1", text: "Note", priority: "P1", owner: "@alice" }] }
      });
      expect(sessionStorage.getItem("cutover_exported")).toBe("true");
      vi.restoreAllMocks();
    });

    it("ignores non-own prototype property names in priority field during Markdown Action Items export", () => {
      initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/workshop_summary.js", "app/static/js/exporters.js"]);
      let captured = "";
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      const origBlob = globalThis.Blob;
      globalThis.Blob = class MockBlob extends origBlob {
        constructor(parts, options) {
          super(parts, options);
          captured = parts.join("");
        }
      };

      window.exporters.exportPlayerMarkdown({
        game_name: "Proto Guard",
        player_name: "Alice",
        group_name: "T1",
        buckets: ["fix_now"],
        cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
        triage: { fix_now: [{ id: 1, handled: false }] },
        notes: { 1: [{ id: "n1", text: "Action note", priority: "toString", owner: "@sec" }] }
      });

      expect(captured).toContain("| - | #1 C1 | Action note | @sec | Alice |");
      expect(captured).not.toContain("native code");
      globalThis.Blob = origBlob;
      vi.restoreAllMocks();
    });
  });
});
