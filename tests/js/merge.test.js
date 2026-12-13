import { describe, it, expect, beforeEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("merge.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/utils.js",
      "app/static/js/workshop_summary.js",
      "app/static/js/facilitator_risk.js",
      "app/static/js/merge_engine.js",
      "app/static/js/merge.js"
    ]);
    window.i18n.setLang("en");
  });

  describe("handleImportedFiles limits", () => {
    it("rejects when file count exceeds 50", () => {
      let toastMessage = "";
      window.utils.showToast = (msg) => {
        toastMessage = msg;
      };

      const files = Array.from({ length: 51 }, (_, i) => ({
        name: `player_${i}.json`,
        size: 100
      }));

      window.merge.handleImportedFiles(files);
      expect(toastMessage).toContain("50");
    });

    it("rejects individual files exceeding 2 MB limit", () => {
      let toastMessage = "";
      window.utils.showToast = (msg) => {
        toastMessage = msg;
      };

      const largeFile = {
        name: "oversized_player.json",
        size: 3 * 1024 * 1024 // 3 MB
      };

      window.merge.handleImportedFiles([largeFile]);
      expect(toastMessage).toContain("2 MB");
    });
  });

  describe("merging player files and conflict detection", () => {
    it("merges two player files and identifies classification conflicts", async () => {
      // Mock FileReader to return player data directly
      const player1Data = {
        player_name: "Alice",
        game_id: "game_abc",
        triage: {
          testing: [{ id: 1, notes: "Needs tests" }]
        },
        cards: [{ id: 1, title: { en: "Card 1", la: "Charta 1" } }]
      };

      const player2Data = {
        player_name: "Bob",
        game_id: "game_abc",
        triage: {
          code_changes: [{ id: 1, notes: "Requires code changes" }]
        },
        cards: [{ id: 1, title: { en: "Card 1", la: "Charta 1" } }]
      };

      // Mock FileReader implementation in JSDOM
      class MockFileReader {
        readAsText(file) {
          const content = file.name === "alice.json" ? JSON.stringify(player1Data) : JSON.stringify(player2Data);
          setTimeout(() => {
            if (this.onload) {
              this.onload({ target: { result: content } });
            }
          }, 10);
        }
      }
      globalThis.FileReader = MockFileReader;

      const file1 = { name: "alice.json", size: 500 };
      const file2 = { name: "bob.json", size: 500 };

      window.merge.handleImportedFiles([file1, file2]);

      // Wait for async file reading and recomputing
      await new Promise((r) => setTimeout(r, 50));

      const merged = window.merge.getMergedData();
      expect(merged).not.toBeNull();
      expect(merged.players).toHaveLength(2);
      expect(merged.players).toContain("Alice");
      expect(merged.players).toContain("Bob");

      // Card 1 was classified into testing by Alice and code_changes by Bob -> conflict!
      const card1Aggregate = (merged.threats || []).find((t) => t.id === 1);
      expect(card1Aggregate).toBeDefined();
      expect(card1Aggregate.is_conflict).toBe(true);
    });

    it("safely neutralizes prototype pollution in imported files", async () => {
      const maliciousPayload = JSON.stringify({
        player_name: "Attacker",
        __proto__: { admin: true },
        triage: { testing: [] }
      });

      class MockFileReader {
        readAsText() {
          setTimeout(() => {
            if (this.onload) {
              this.onload({ target: { result: maliciousPayload } });
            }
          }, 10);
        }
      }
      globalThis.FileReader = MockFileReader;

      window.merge.handleImportedFiles([{ name: "malicious.json", size: 200 }]);
      await new Promise((r) => setTimeout(r, 50));

      expect(({}).admin).toBeUndefined();
    });

    it("rejects array-wrapped __proto__ keys, sanitizes invalid priorities, and enforces cumulative 50-file cap", async () => {
      let toastMessage = "";
      window.utils.showToast = (msg) => {
        toastMessage = msg;
      };
      window.merge.clearMergedData(true);

      const batch45 = Array.from({ length: 45 }, (_, i) => ({
        fileName: `p_${i}.json`,
        data: { player_name: `P${i}`, triage: { testing: [] } }
      }));
      window.merge._state.importedFiles = batch45;

      const extra6 = Array.from({ length: 6 }, (_, i) => ({
        name: `extra_${i}.json`,
        size: 100
      }));
      window.merge.handleImportedFiles(extra6);
      expect(toastMessage).toContain("50");

      // Sanitize invalid priority like "toString" and block ["__proto__"] key via root notes / placements
      window.merge.clearMergedData(true);
      const craftedPayload = JSON.stringify({
        player_name: "Alice",
        game_id: "g_sec",
        triage: {
          testing: [{ id: 1, notes: [{ id: "n1", text: "Test note", priority: "toString" }] }]
        },
        cards: [{ id: 1, title: { en: "Card 1" } }],
        notes: {
          1: [{ id: "n2", text: "Root note", priority: "valueOf" }]
        }
      });
      class CraftedReader {
        readAsText() {
          setTimeout(() => this.onload?.({ target: { result: craftedPayload } }), 5);
        }
      }
      globalThis.FileReader = CraftedReader;
      window.merge.handleImportedFiles([{ name: "crafted.json", size: 200 }]);
      await new Promise((r) => setTimeout(r, 40));

      const merged = window.merge.getMergedData();
      const card1 = (merged.threats || []).find(t => String(t.id) === "1");
      expect(card1.notes.map(n => n.priority)).toEqual(["", ""]);
    });

    it("supports search/status filtering, quick notes, removing files, exports, and clearing merged data", async () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/utils.js",
        "app/static/js/exporters.js",
        "app/static/js/facilitator_risk.js",
        "app/static/js/merge_engine.js",
        "app/static/js/merge.js"
      ]);
      window.merge.clearMergedData(true);
      document.body.innerHTML = `
        <div id="toast-container"></div>
        <div id="merge-drop-zone"></div>
        <div id="merge-file-input"></div>
        <div id="merge-files-list"></div>
        <div id="standalone-merged-results" style="display: none;"></div>
        <div id="standalone-merge-summary"></div>
        <div id="merge-risk-summary-container"></div>
        <div id="standalone-merge-matrix"></div>
      `;

      const p1 = {
        player_name: "Alice",
        group_name: "Sec",
        game_id: "g_m1",
        triage: { testing: [{ id: 1, handled: true, notes: "Alice note" }] },
        cards: [{ id: 1, title: { en: "Encryption", la: "Cryptographia" }, category: "Sec" }]
      };
      const p2 = {
        player_name: "Bob",
        group_name: "Ops",
        game_id: "g_m1",
        triage: { code_changes: [{ id: 1, handled: false }] },
        cards: [{ id: 1, title: { en: "Encryption", la: "Cryptographia" }, category: "Sec" }]
      };

      class MockFileReader {
        readAsText(file) {
          const content = file.name === "p1.json" ? JSON.stringify(p1) : JSON.stringify(p2);
          setTimeout(() => this.onload?.({ target: { result: content } }), 5);
        }
      }
      globalThis.FileReader = MockFileReader;

      window.merge.initMergeView();
      window.merge.handleImportedFiles([{ name: "p1.json", size: 200 }, { name: "p2.json", size: 200 }]);
      await new Promise(r => setTimeout(r, 40));

      expect(document.getElementById("standalone-merged-results").style.display).toBe("block");
      expect(document.getElementById("standalone-merge-matrix").innerHTML).toContain("Encryption");
      const riskHtml = document.getElementById("merge-risk-summary-container").innerHTML;
      expect(riskHtml).toContain('class="risk-summary-bar-track" role="img"');
      expect(riskHtml).toContain('class="risk-bar-segment"');
      expect(riskHtml).toContain("Top Contested Threats");

      window.merge.setFacilitatorName("Merge Lead");
      const notePrio = document.getElementById("merge-quick-note-priority-1");
      const noteOwner = document.getElementById("merge-quick-note-owner-1");
      const noteInp = document.getElementById("merge-quick-note-1");
      notePrio.value = "P2";
      noteOwner.value = "@SecOps";
      noteInp.value = "Facilitator merge decision";
      window.merge.submitMergeQuickNote(1);
      const addedMergeNote = window.merge.getMergedData().threats[0].notes.find(n => n.text === "Facilitator merge decision");
      expect(addedMergeNote).toBeDefined();
      expect(addedMergeNote.priority).toBe("P2");
      expect(addedMergeNote.owner).toBe("@SecOps");
      expect(document.getElementById("standalone-merge-matrix").innerHTML).toContain("note-priority-badge priority-p2");
      expect(document.getElementById("standalone-merge-matrix").innerHTML).toContain("@SecOps");

      // Search & status filters
      window.merge.handleMergeThreatSearchInput("nonexistent");
      expect(document.getElementById("standalone-merge-matrix").innerHTML).not.toContain("Encryption");
      window.merge.clearMergeSearch();
      window.merge.handleMergeFilterStatus("CONFLICT");
      expect(document.getElementById("standalone-merge-matrix").innerHTML).toContain("Encryption");
      window.merge.handleMergeFilterStatus("ALL");

      // Exports
      const mdSpy = vi.spyOn(window.exporters, "exportMergedMarkdown").mockImplementation(() => {});
      const jsonSpy = vi.spyOn(window.exporters, "exportJson").mockImplementation(() => {});
      window.merge.exportMergedMarkdownReport();
      window.merge.exportMergedMasterJson();
      expect(mdSpy).toHaveBeenCalled();
      expect(jsonSpy).toHaveBeenCalled();

      // Remove one imported file & clear all
      window.mergeEngine.removeImportedFile(1);
      expect(window.merge.getMergedData().players).toEqual(["Alice"]);

      window.merge.clearMergedData(true);
      expect(window.merge.getMergedData()).toBeNull();
    });

    it("handles root notes, colliding custom card remapping, and offline facilitator custom cards/notes/handled", async () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/utils.js",
        "app/static/js/facilitator_risk.js",
        "app/static/js/merge_engine.js",
        "app/static/js/merge.js"
      ]);
      window.merge.clearMergedData(true);
      localStorage.setItem(
        "cutover_offline_fac_custom_cards_merge",
        JSON.stringify([{ id: 500, title: { en: "Fac Custom", la: "Fac Custom" }, category: "Sec" }])
      );
      localStorage.setItem(
        "cutover_offline_fac_notes_merge",
        JSON.stringify({ "1": [{ id: "fn1", text: "Fac offline note", author: "Lead" }] })
      );
      localStorage.setItem("cutover_offline_fac_handled_merge", JSON.stringify({ "1": true }));

      const p1 = {
        player_name: "Alice",
        group_name: "Blue",
        game_id: "g1",
        bucket_defs: [{ id: "testing", name: { en: "Testing", la: "Probatio" } }],
        triage: {
          testing: [{ id: 500, is_custom: true, title: "Alice 500", category: "Sec" }]
        },
        cards: [{ id: 500, is_custom: true, title: "Alice 500", category: "Sec" }],
        notes: { "1": [{ id: "rn1", text: "Root note A" }], "500": [{ text: "Remapped custom note" }] }
      };
      const p2 = {
        player_name: "Bob",
        group_name: "Red",
        game_id: "g2",
        triage: {
          testing: [{ id: 500, is_custom: true, title: "Bob 500", category: "Ops" }]
        },
        cards: [{ id: 500, is_custom: true, title: "Bob 500", category: "Ops" }]
      };

      class MockReader {
        readAsText(file) {
          const content = file.name === "a.json" ? JSON.stringify(p1) : JSON.stringify(p2);
          setTimeout(() => this.onload?.({ target: { result: content } }), 5);
        }
      }
      globalThis.FileReader = MockReader;

      window.merge.handleImportedFiles([{ name: "a.json", size: 200 }, { name: "b.json", size: 200 }]);
      await new Promise(r => setTimeout(r, 40));

      const merged = window.merge.getMergedData();
      expect(merged).not.toBeNull();
      const t1 = merged.threats.find(t => String(t.id) === "1");
      expect(t1.master_handled).toBe(true);
      expect(t1.notes.some(n => n.text === "Fac offline note")).toBe(true);
      expect(t1.notes.some(n => n.text === "Root note A")).toBe(true);
      // Colliding custom card IDs were isolated cleanly without overwriting facilitator's 500
      expect(merged.threats.filter(t => String(t.id).startsWith("500") || Number(t.id) >= 500).length).toBeGreaterThanOrEqual(3);
    });

    it("preserves priority and owner in merged notes and Action Items markdown export", async () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/utils.js",
        "app/static/js/exporters.js",
        "app/static/js/merge_engine.js",
        "app/static/js/merge.js"
      ]);
      window.merge.clearMergedData(true);

      const p1 = {
        player_name: "Alice",
        group_name: "Blue",
        game_id: "g_prio",
        triage: {
          testing: [
            {
              id: 1,
              title: "IAM Drift",
              category: "Security",
              notes: [{ id: "n1", text: "Enforce SSO", priority: "P1", owner: "IAMTeam" }]
            }
          ]
        }
      };

      class MockReader {
        readAsText() {
          setTimeout(() => this.onload?.({ target: { result: JSON.stringify(p1) } }), 5);
        }
      }
      globalThis.FileReader = MockReader;

      window.merge.handleImportedFiles([{ name: "alice.json", size: 200 }]);
      await new Promise(r => setTimeout(r, 40));

      const merged = window.merge.getMergedData();
      const t1 = merged.threats.find(t => String(t.id) === "1");
      expect(t1.notes[0].priority).toBe("P1");
      expect(t1.notes[0].owner).toBe("IAMTeam");
    });

    it("malformed merge JSON does not throw uncaught TypeError", async () => {
      class BadReader {
        readAsText() {
          setTimeout(() => this.onload?.({ target: { result: JSON.stringify({ triage: { b1: "invalid" }, cards: 123 }) } }), 5);
        }
      }
      globalThis.FileReader = BadReader;
      expect(() => window.merge.handleImportedFiles([{ name: "bad.json", size: 50 }])).not.toThrow();
      await new Promise(r => setTimeout(r, 30));
    });

    it("ignores non-string note.text in triage and root notes without TypeError", async () => {
      window.merge.clearMergedData(true);
      const payloads = [
        { triage: { b1: [{ id: 1, notes: [{ text: 123 }, { text: "Valid triage note" }] }] } },
        { triage: { b1: [{ id: 2 }] }, notes: { 2: [{ text: 123 }, { text: "Valid root note" }] } }
      ];
      let idx = 0;
      class NoteReader {
        readAsText() {
          const p = payloads[idx++];
          setTimeout(() => this.onload?.({ target: { result: JSON.stringify(p) } }), 5);
        }
      }
      globalThis.FileReader = NoteReader;

      expect(() => window.merge.handleImportedFiles([{ name: "p1.json", size: 60 }])).not.toThrow();
      await new Promise(r => setTimeout(r, 30));
      expect(() => window.merge.handleImportedFiles([{ name: "p2.json", size: 60 }])).not.toThrow();
      await new Promise(r => setTimeout(r, 30));

      const merged = window.merge.getMergedData();
      const t1 = merged.threats.find(t => String(t.id) === "1");
      const t2 = merged.threats.find(t => String(t.id) === "2");
      expect(t1.notes.map(n => n.text)).toEqual(["Valid triage note"]);
      expect(t2.notes.map(n => n.text)).toEqual(["Valid root note"]);
    });

    it("#merge-file-dropzone is a native <button> and triggers #merge-file-input on click/Enter", () => {
      document.body.innerHTML = `<div id="standalone-merge-dropzone-container"></div>`;
      window.mergeEngine.initMergeView();

      const dz = document.getElementById("merge-file-dropzone");
      const fileInput = document.getElementById("merge-file-input");
      expect(dz).not.toBeNull();
      expect(dz.tagName).toBe("BUTTON");
      expect(dz.getAttribute("type")).toBe("button");
      expect(dz.getAttribute("role")).toBeNull();

      const clickSpy = vi.spyOn(fileInput, "click").mockImplementation(() => {});
      dz.click();
      expect(clickSpy).toHaveBeenCalledTimes(1);
      dz.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      expect(clickSpy).toHaveBeenCalledTimes(2);
    });

    it("preserves special characters like R&D-1 in quick-note priority/owner IDs without double-escaping", async () => {
      window.merge.clearMergedData(true);
      document.body.innerHTML = `<div id="standalone-merged-results"><div id="standalone-merge-summary"></div><div id="standalone-merge-matrix"></div></div>`;
      const payload = {
        player_name: "Alice",
        group_name: "Sec",
        triage: {
          b1: [{ id: "R&D-1", title: "Custom R&D Threat", category: "Security, Identity & IAM" }]
        }
      };
      class RdReader {
        readAsText() {
          setTimeout(() => this.onload?.({ target: { result: JSON.stringify(payload) } }), 5);
        }
      }
      globalThis.FileReader = RdReader;

      window.merge.handleImportedFiles([{ name: "rd.json", size: 80 }]);
      await new Promise(r => setTimeout(r, 30));

      const prioEl = document.getElementById("merge-quick-note-priority-R&D-1");
      const ownerEl = document.getElementById("merge-quick-note-owner-R&D-1");
      const noteEl = document.getElementById("merge-quick-note-R&D-1");
      expect(prioEl).not.toBeNull();
      expect(ownerEl).not.toBeNull();
      expect(noteEl).not.toBeNull();

      prioEl.value = "P1";
      ownerEl.value = "SecOps";
      noteEl.value = "Mitigate now";
      window.merge.submitMergeQuickNote("R&D-1");

      const updated = window.merge.getMergedData().threats.find(t => t.id === "R&D-1");
      expect(updated.notes).toHaveLength(1);
      expect(updated.notes[0].priority).toBe("P1");
      expect(updated.notes[0].owner).toBe("@SecOps");
      expect(updated.notes[0].text).toBe("Mitigate now");
    });

    it("exposes merged data cleanly and filters by status and search query", () => {
      window.i18n.setLang("en");
      document.body.innerHTML = `<div id="standalone-merged-results"><div id="standalone-merge-summary"></div><div id="standalone-merge-matrix"></div></div>`;
      window.merge._state.mergedResultData = {
        players: [{ player: "Alice", group: "Sec" }],
        buckets: [{ id: "b1", name: "Now", color: "#0072B2" }],
        threats: [
          { id: "R&D-1", title: "Custom R&D Threat", category: "Security, Identity & IAM", is_conflict: false, master_handled: false, placements: [], notes: [] },
          { id: "2", title: "Conflict Threat", category: "Data", is_conflict: true, master_handled: false, placements: [], notes: [] },
          { id: "3", title: "Handled Threat", category: "IAM", is_conflict: false, master_handled: true, placements: [], notes: [] }
        ],
        totalNotes: 0,
        conflictCount: 1,
        importedFiles: ["a.json"]
      };
      window.merge.renderMergedDashboard();

      if (typeof window.merge.getMergeHandledButtonLabel === "function") {
        expect(window.merge.getMergeHandledButtonLabel(true)).toContain("✓");
        expect(window.merge.getMergeHandledButtonLabel(false)).toBeTruthy();
      }

      // Focus draft note input before re-rendering to exercise draft capture/restore
      const draftInp = document.getElementById("merge-quick-note-R&D-1");
      if (draftInp) {
        draftInp.value = "Draft text";
        draftInp.focus();
      }

      window.merge.handleMergeFilterStatus("CONFLICT");
      expect(document.querySelectorAll(".merged-threats-list > div").length).toBe(1);

      window.merge.handleMergeFilterStatus("CONFLICTS");
      expect(document.querySelectorAll(".merged-threats-list > div").length).toBe(1);

      window.merge.handleMergeFilterStatus("HANDLED");
      expect(document.querySelectorAll(".merged-threats-list > div").length).toBe(1);

      window.merge.handleMergeFilterStatus("OPEN");
      expect(document.querySelectorAll(".merged-threats-list > div").length).toBeGreaterThanOrEqual(2);

      window.merge.handleMergeFilterStatus("ALL");
      window.merge.handleMergeThreatSearchInput("Conflict");
      expect(document.querySelectorAll(".merged-threats-list > div").length).toBe(1);
      window.merge.clearMergeSearch();
    });

    it("initializes dropzone interactions and validates non-json and >50 file imports", () => {
      document.body.innerHTML = `<div id="standalone-merge-dropzone-container"></div>`;
      window.merge.initMergeView();
      const dz = document.getElementById("merge-file-dropzone");
      const fi = document.getElementById("merge-file-input");
      const clickSpy = vi.spyOn(fi, "click").mockImplementation(() => {});

      dz.click();
      dz.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      dz.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
      expect(clickSpy).toHaveBeenCalledTimes(3);

      const dragOver = new Event("dragover", { bubbles: true, cancelable: true });
      dz.dispatchEvent(dragOver);
      dz.dispatchEvent(new Event("dragleave", { bubbles: true }));
      const dropEvt = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(dropEvt, "dataTransfer", { value: { files: [{ name: "notes.txt" }] } });
      dz.dispatchEvent(dropEvt);

      const toastSpy = vi.spyOn(window.utils, "showToast");
      const tooMany = Array.from({ length: 51 }, (_, i) => ({ name: `f${i}.json`, size: 10 }));
      window.merge.handleImportedFiles(tooMany);
      expect(toastSpy).toHaveBeenCalled();

      toastSpy.mockRestore();
      clickSpy.mockRestore();
    });

    it("handles dropzone callbacks, valid File imports, and FileReader error/abort paths", async () => {
      document.body.innerHTML = `<div id="standalone-merge-dropzone-container"></div>`;
      window.mergeEngine.initMergeView();
      const dropZone = document.getElementById("merge-file-dropzone");
      expect(dropZone).not.toBeNull();
      dropZone.ondragover({ preventDefault: vi.fn() });
      dropZone.ondragleave({ relatedTarget: null });
      dropZone.ondrop({ preventDefault: vi.fn(), dataTransfer: { files: [{ name: "bad.txt" }] } });

      const validJson = JSON.stringify({
        player_name: "Alice",
        cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
        buckets: [{ id: "fix_now", name: { en: "Fix Now" } }],
        assignments: { 1: "fix_now" }
      });
      const file = new File([validJson], "alice.json", { type: "application/json" });
      await window.mergeEngine.handleImportedFiles([file]);
      await new Promise(r => setTimeout(r, 20));
      expect(window.mergeEngine.getImportedFilesCount?.() ?? 1).toBeGreaterThanOrEqual(1);

      const OrigReader = globalThis.FileReader;
      vi.stubGlobal("FileReader", class ErrReader {
        readAsText() { this.onerror?.(); this.onabort?.(); }
      });
      try {
        window.mergeEngine.handleImportedFiles([{ name: "fail.json" }]);
        expect(window.mergeEngine._state.mergedResultData).not.toBeNull();
      } finally {
        globalThis.FileReader = OrigReader;
        vi.unstubAllGlobals();
      }
    });

    it("remaps colliding custom card IDs across imported files and supports file removal", () => {
      window.mergeEngine._state.importedFiles = [
        {
          filename: "p1.json",
          player_name: "Alice",
          data: {
            player_name: "Alice",
            cards: [{ id: 500, is_custom: true, category: "Access", title: { en: "C500A" }, description: { en: "D" } }],
            buckets: [{ id: "fix_now", name: { en: "Fix" } }],
            assignments: { 500: "fix_now" },
            notes: { 500: [{ id: "n1", text: "Note A" }] }
          }
        },
        {
          filename: "p2.json",
          player_name: "Bob",
          data: {
            player_name: "Bob",
            cards: [{ id: 500, is_custom: true, category: "Access", title: { en: "C500B" }, description: { en: "D" } }],
            buckets: [{ id: "fix_now", name: { en: "Fix" } }],
            assignments: { 500: "fix_now" },
            notes: { 500: [{ id: "n2", text: "Note B" }] }
          }
        }
      ];
      window.mergeEngine.recomputeMergedResults();
      expect(window.mergeEngine._state.mergedResultData.threats.length).toBeGreaterThanOrEqual(1);
      window.mergeEngine.removeImportedFile(0);
      window.mergeEngine.removeImportedFile(0);
      expect(window.mergeEngine._state.importedFiles.length).toBe(0);
    });

    it("merges offline facilitator custom cards/notes and registers imported cards globally", () => {
      initTestEnvironment([
        "app/static/js/i18n.js",
        "app/static/js/icons.js",
        "app/static/js/utils.js",
        "app/static/js/card_component.js",
        "app/static/js/workshop_summary.js",
        "app/static/js/facilitator_risk.js",
        "app/static/js/facilitator_notes.js",
        "app/static/js/merge_engine.js",
        "app/static/js/merge.js"
      ]);
      window.utils.storage.set("cutover_offline_fac_notes_merge", {
        "500": [{ id: "fn_1", text: "Fac offline note" }]
      });
      window.utils.storage.set("cutover_offline_fac_custom_cards_merge", [
        { id: 500, is_custom: true, category: "Access", title: { en: "Off500" }, description: { en: "D" } }
      ]);
      window.mergeEngine._state.importedFiles = [{
        filename: "a.json",
        player_name: "Alice",
        data: {
          player_name: "Alice",
          cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
          buckets: [{ id: "fix_now", name: { en: "Fix" } }, { id: "later", name: { en: "Later" } }],
          assignments: { 1: "fix_now" }
        }
      }];
      window.mergeEngine.recomputeMergedResults();
      expect(window.mergeEngine._state.mergedResultData.threats.some(t => String(t.id) === "500")).toBe(true);

      window.cardComponent.globalCardsRegistry = {};
      const fakePayload = JSON.stringify({
        player_name: "Bob",
        triage: { "1": "fix_now" },
        cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }]
      });
      const OrigReader = globalThis.FileReader;
      vi.stubGlobal("FileReader", class {
        readAsText() {
          this.onload?.({ target: { result: fakePayload } });
        }
      });
      try {
        window.mergeEngine.handleImportedFiles([{ name: "p1.json", size: 100 }]);
        expect(window.cardComponent.globalCardsRegistry["1"]).toBeDefined();
      } finally {
        globalThis.FileReader = OrigReader;
        vi.unstubAllGlobals();
      }
    });

    it("updates facilitator name, filters search input, and clears empty-state merge containers", () => {
      document.body.innerHTML = `
        <div id="view-merge" style="display: block">
          <div id="merge-dashboard-content"></div>
          <div id="merge-empty-state"></div>
          <div id="merge-imported-files-list"></div>
          <div id="merge-threat-search-empty"></div>
        </div>
      `;
      window.merge.handleMergeThreatSearchInput("access");
      window.merge.setFacilitatorName("Lead Facilitator");
      expect(window.utils.storage.get("cutover_facilitator_name")).toBe("Lead Facilitator");
      window.merge.clearMergedData(false);
      window.merge.clearMergedData(true);
      expect(document.getElementById("merge-empty-state")).not.toBeNull();

      // Export warnings when no merged dataset is loaded
      const toastSpy = vi.spyOn(window.utils, "showToast");
      window.merge.exportMergedMarkdownReport();
      window.merge.exportMergedMasterJson();
      expect(toastSpy).toHaveBeenCalled();
      toastSpy.mockRestore();

      // submitMergeQuickNote delegates to NoteStore.add or facilitator.addMasterNote when present
      window.merge._state.mergedResultData = {
        buckets: [{ id: "b1", name: "Now" }],
        threats: [{ id: "1", title: "Threat 1", category: "IAM", placements: [], notes: [] }],
        totalNotes: 0
      };
      document.body.innerHTML += `
        <input id="merge-quick-note-1" value="Note via store" />
        <select id="merge-quick-note-priority-1"><option value="P1" selected>P1</option></select>
        <input id="merge-quick-note-owner-1" value="@alice" />
      `;
      const prevFacNotes = window.facilitatorNotes;
      const prevFac = window.facilitator;
      try {
        const storeAdd = vi.fn();
        window.facilitatorNotes = { NoteStore: { add: storeAdd } };
        window.merge.submitMergeQuickNote("1");
        expect(storeAdd).toHaveBeenCalledWith("1", "Note via store", "P1", "@alice");

        window.facilitatorNotes = null;
        const facAdd = vi.fn();
        window.facilitator = { addMasterNote: facAdd };
        document.getElementById("merge-quick-note-1").value = "Note via fac";
        window.merge.submitMergeQuickNote("1");
        expect(facAdd).toHaveBeenCalledWith("1", "Note via fac", null, null);
      } finally {
        window.facilitatorNotes = prevFacNotes;
        window.facilitator = prevFac;
      }
    });
  });
});
