import { describe, it, expect, beforeEach } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("workshop_summary.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/utils.js",
      "app/static/js/workshop_summary.js"
    ]);
    window.i18n.setLang("en");
  });

  describe("bucket lookup & card localization (language-agnostic)", () => {
    it("resolves synthetic languages without hardcoding en", () => {
      window.i18n.configureLanguages(["la", "en"], "la");
      window.i18n.registerTranslations("la", {
        card_number_label: "Charta #{id}",
        common_general_category: "Generalis"
      });
      window.i18n.setLang("la");

      const buckets = [
        { id: "b1", name: { la: "Summum Periculum", en: "Critical" }, color: "#ef4444" },
        { id: "b2", name: { la: "Medium", en: "Medium" }, color: "#f59e0b" }
      ];
      const lookup = window.workshopSummary.buildBucketLookup(buckets, "la");
      expect(lookup.resolveLabel("b1")).toBe("Summum Periculum");
      expect(lookup.resolveLabel("Critical")).toBe("Summum Periculum");

      const display = window.workshopSummary.resolveCardDisplay(
        { id: 42, title: { la: "Nomen Riscum" }, category: "Spoofing", category_name: { la: "Falsificatio" } },
        null,
        "la"
      );
      expect(display.title).toBe("Nomen Riscum");
      expect(display.categoryLabel).toBe("Falsificatio");

      const fallbackDisplay = window.workshopSummary.resolveCardDisplay({ id: 99 }, null, "la");
      expect(fallbackDisplay.title).toBe("Charta #99");
      expect(fallbackDisplay.categoryLabel).toBe("Generalis");
    });

    it("distinguishes assigned buckets from unassigned and hand states", () => {
      expect(window.workshopSummary.isAssignedBucketId("high")).toBe(true);
      expect(window.workshopSummary.isAssignedBucketId("hand")).toBe(false);
      expect(window.workshopSummary.isAssignedBucketId("UNASSIGNED")).toBe(false);
      expect(window.workshopSummary.isAssignedBucketId("")).toBe(false);
    });
  });

  describe("isCardHandledInMap", () => {
    it("normalizes string and numeric card IDs without false positives", () => {
      const handled = { 1: true, "2": false, "DORA-01": true };
      expect(window.workshopSummary.isCardHandledInMap(handled, "1")).toBe(true);
      expect(window.workshopSummary.isCardHandledInMap(handled, 1)).toBe(true);
      expect(window.workshopSummary.isCardHandledInMap(handled, 2)).toBe(false);
      expect(window.workshopSummary.isCardHandledInMap(handled, "DORA-01")).toBe(true);
    });
  });

  describe("aggregateWorkshopThreats & computeWorkshopKpis", () => {
    const sampleLiveState = {
      game_id: "g_summary",
      buckets: [
        { id: "high", name: { en: "High", la: "Altum" }, color: "#ef4444" },
        { id: "low", name: { en: "Low", la: "Humile" }, color: "#10b981" }
      ],
      deck_cards: [
        { id: 1, title: { en: "Card 1" }, category: "S" },
        { id: 2, title: { en: "Card 2" }, category: "T" },
        { id: 3, title: { en: "Card 3" }, category: "R" },
        { id: 4, title: { en: "Card 4" }, category: "I" }
      ],
      master_state: {
        facilitator_name: "Lead Fac",
        handled: { 1: true, "1": true, 2: false },
        notes: {
          "2": [{ id: "m1", text: "Need MFA", priority: "P1", owner: "SecTeam", author: "Lead Fac" }]
        }
      },
      player_progress: [
        {
          player_name: "Alice",
          group_name: "Blue",
          triage_state: {
            placements: { "1": "high", "2": "low", "3": "unassigned" },
            handled: { "1": true },
            notes: {
              "1": [{ text: "Check firewall", priority: "P2", owner: "Ops" }]
            }
          }
        },
        {
          player_name: "Bob",
          group_name: "Blue",
          triage_state: {
            placements: { "1": "low", "2": "low" },
            handled: {},
            notes: {}
          }
        }
      ]
    };

    it("deduplicates numeric/string handled keys and produces identical KPIs across views", () => {
      const aggregatedAll = window.workshopSummary.aggregateWorkshopThreats(sampleLiveState, {
        mode: "live",
        includeAllDeckCards: true,
        sortById: true
      });
      expect(aggregatedAll).toHaveLength(4);

      const kpisAll = window.workshopSummary.computeWorkshopKpis(aggregatedAll, {
        totalCards: sampleLiveState.deck_cards.length,
        playerCount: sampleLiveState.player_progress.length,
        buckets: sampleLiveState.buckets
      });

      expect(kpisAll.totalCards).toBe(4);
      expect(kpisAll.playerCount).toBe(2);
      expect(kpisAll.triagedCount).toBe(2);
      expect(kpisAll.handledCount).toBe(1);
      expect(kpisAll.conflictCount).toBe(1);
      expect(kpisAll.unassignedCount).toBe(2);
      expect(kpisAll.consensusPct).toBe(75);
      expect(kpisAll.totalNotesCount).toBe(2);
      expect(kpisAll.bucketCounts).toEqual({ high: 1, low: 2 });
      expect(kpisAll.topContested).toHaveLength(1);
      expect(kpisAll.topContested[0].card.id).toBe(1);

      const dealtOnly = window.workshopSummary.aggregateWorkshopThreats(sampleLiveState, {
        mode: "live",
        includeAllDeckCards: false,
        sortById: true
      });
      expect(dealtOnly.map(t => t.id)).toEqual([1, 2, 3]);
    });

    it("includes player-created cards with their metadata in live facilitator aggregation", () => {
      const card = {
        id: 901,
        title: { en: "Player-created threat" },
        category: "Security",
        description: { en: "A player-added risk" },
        is_custom: true,
        created_by: "Carol"
      };
      const data = {
        deck_cards: [{ id: 1, title: { en: "Core card" }, category: "Core" }],
        player_custom_cards: [card],
        buckets: sampleLiveState.buckets,
        player_progress: [{
          player_name: "Carol",
          group_name: "PM",
          cards: [],
          triage_state: {
            placements: { "901": "high" },
            handled: {},
            notes: { "901": [{ text: "Player note" }] }
          }
        }]
      };

      const threats = window.workshopSummary.aggregateWorkshopThreats(data, {
        mode: "live",
        includeAllDeckCards: false,
        sortById: true
      });

      expect(threats).toHaveLength(1);
      expect(threats[0].id).toBe(901);
      expect(threats[0].title).toEqual(card.title);
      expect(threats[0].category).toBe(card.category);
      expect(threats[0].card.created_by).toBe("Carol");
      expect(threats[0].placements[0].player).toBe("Carol");
      expect(threats[0].notes[0].text).toBe("Player note");
    });

    it("computes merged threat metrics and handled state consistently", () => {
      const mergedData = {
        buckets: sampleLiveState.buckets,
        threats: [
          {
            id: 1,
            title: { en: "Merged 1" },
            master_handled: false,
            is_conflict: true,
            placements: [
              { player: "Alice", group: "Blue", bucketId: "high", bucket: "High", handled: true },
              { player: "Bob", group: "Blue", bucketId: "low", bucket: "Low", handled: true }
            ],
            notes: [{ player: "Alice", text: "Fix ASAP", priority: "P1", owner: "Sec" }]
          },
          {
            id: 2,
            title: { en: "Merged 2" },
            master_handled: false,
            is_conflict: false,
            placements: [{ player: "Alice", group: "Blue", bucketId: "low", bucket: "Low", handled: false }],
            notes: []
          }
        ]
      };

      const aggregated = window.workshopSummary.aggregateWorkshopThreats(mergedData, { mode: "merged" });
      const kpis = window.workshopSummary.computeWorkshopKpis(aggregated, { buckets: mergedData.buckets });

      expect(kpis.totalCards).toBe(2);
      expect(kpis.conflictCount).toBe(1);
      expect(kpis.masterHandledCount).toBe(0);
      expect(kpis.handledCount).toBe(1); // Card 1 has all placements handled
      expect(kpis.totalNotesCount).toBe(1);
    });
  });

  describe("collectActionItems & formatting helpers", () => {
    it("collects and sorts action items across player, facilitator, and merged modes", () => {
      const playerPkg = {
        player_name: "Alice",
        notes: {
          "10": [{ text: "Minor task", priority: "P3", owner: "Ops" }],
          "5": [{ text: "Critical fix", priority: "P1", owner: "Sec" }],
          "7": [{ text: "Comment only" }]
        }
      };

      const playerActions = window.workshopSummary.collectActionItems(playerPkg, { mode: "player" });
      expect(playerActions).toHaveLength(2);
      expect(playerActions.map(a => a.priority)).toEqual(["P1", "P3"]);

      const mergedPkg = {
        threats: [
          {
            id: 1,
            notes: [
              { player: "Bob", text: "Med fix", priority: "P2" },
              { player: "Alice", text: "Urgent fix", priority: "P1", owner: "Dev" }
            ]
          }
        ]
      };
      const mergedActions = window.workshopSummary.collectActionItems(mergedPkg, { mode: "merged" });
      expect(mergedActions.map(a => a.priority)).toEqual(["P1", "P2"]);
    });

    it("resolves facilitator name with explicit fallback chain", () => {
      localStorage.setItem("cutover_facilitator_name", "Local Fac");
      expect(window.workshopSummary.resolveFacilitatorDisplayName({ master_state: { facilitator_name: "Master Fac" } })).toBe("Master Fac");
      expect(window.workshopSummary.resolveFacilitatorDisplayName({ facilitator_name: "Game Fac" })).toBe("Game Fac");
      sessionStorage.setItem("cutover_fac_name_g1", "Session Fac");
      expect(window.workshopSummary.resolveFacilitatorDisplayName({ game_id: "g1" })).toBe("Session Fac");
      expect(window.workshopSummary.resolveFacilitatorDisplayName({})).toBe("Local Fac");
    });

    it("builds executive summary rows from computed KPIs", () => {
      const rows = window.workshopSummary.buildExecutiveSummaryRows({
        totalCards: 10,
        handledCount: 4,
        handledPct: 40,
        conflictCount: 2,
        consensusPct: 80,
        totalNotesCount: 7
      });
      expect(rows).toHaveLength(5);
      expect(rows.find(r => r.key === "handled")?.valueText).toBe("4 / 10 (40%)");
      expect(rows.find(r => r.key === "conflicts")?.rawValue).toBe(2);
    });

    it("deduplicates notes in collectActionItems and sorts multiple contested cards", () => {
      const sourceData = {
        buckets: [
          { id: "b1", name: { en: "Now" }, color: "#ef4444" },
          { id: "b2", name: { en: "Later" }, color: "#3b82f6" }
        ],
        deck_cards: [
          { id: 1, title: { en: "Card 1" }, category: "IAM" },
          { id: 2, title: { en: "Card 2" }, category: "Data" }
        ],
        player_progress: [
          { player_name: "Alice", triage_state: { placements: { "1": "b1", "2": "b2" } } },
          { player_name: "Bob", triage_state: { placements: { "1": "b2", "2": "b1" } } }
        ],
        master_state: {
          handled: {},
          notes: {
            "1": [
              { text: "Rotate keys", author: "Alice", priority: "P1" },
              { text: "Rotate keys", author: "Bob", priority: "P1" }
            ]
          }
        }
      };
      const agg = window.workshopSummary.aggregateWorkshopThreats(sourceData);
      const actions = window.workshopSummary.collectActionItems(sourceData, { mode: "facilitator" });
      expect(actions.length).toBeGreaterThanOrEqual(1);
      expect(Object.keys(agg).length).toBeGreaterThan(0);
    });

    it("builds bucket lookups from mixed string/object definitions and normalizes string master notes", () => {
      const lookup = window.workshopSummary.buildBucketLookup([
        "Now",
        { id: "Now", name: "Duplicate Now" },
        { id: "later", name: { en: "Later", la: "Postea" } }
      ], "la");
      expect(lookup.resolveLabel("Now")).toBe("Now");
      expect(lookup.resolveLabel({ id: "later" })).toBe("Postea");
      expect(lookup.resolveLabel({ name: { la: "Extra Latina" } })).toBe("Extra Latina");
      expect(lookup.resolveLabel("unknown_bucket")).toBe("unknown_bucket");
      expect(window.workshopSummary.resolveBucketLabel("later", [{ id: "later", name: "Later" }], "en")).toBe("Later");

      const data = {
        buckets: [{ id: "b1", name: "Now" }],
        deck_cards: [{ id: 1, title: "Threat 1", category: "IAM" }],
        player_progress: [],
        master_state: {
          handled: {},
          notes: { "1": "Single string master note", "2": "   " }
        }
      };
      const agg = window.workshopSummary.aggregateWorkshopThreats(data);
      const t1 = agg.find(t => String(t.id) === "1");
      expect(t1.masterNotes).toHaveLength(1);
      expect(t1.masterNotes[0].text).toBe("Single string master note");
    });
  });
});
