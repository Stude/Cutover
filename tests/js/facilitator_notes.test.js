import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("facilitator_notes.js unit tests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/icons.js",
      "app/static/js/utils.js",
      "app/static/js/crypto.js",
      "app/static/js/card_component.js",
      "app/static/js/dnd_storage.js",
      "app/static/js/dnd_board.js",
      "app/static/js/dnd_wheel.js",
      "app/static/js/dnd.js",
      "app/static/js/workshop_summary.js",
      "app/static/js/merge_engine.js",
      "app/static/js/merge.js",
      "app/static/js/facilitator_risk.js",
      "app/static/js/facilitator_notes.js",
      "app/static/js/facilitator_links.js",
      "app/static/js/facilitator_register.js",
      "app/static/js/facilitator_showcase.js",
      "app/static/js/facilitator_auth.js",
      "app/static/js/facilitator.js"
    ]);
    window.i18n.setLang("en");
  });

  afterEach(() => {
    delete document.body.dataset.activeView;
    vi.unstubAllGlobals();
  });

  it("parses HH:MM:SS and HH:MM timestamps when collecting showcase notes", () => {
    const prevGetData = window.facilitator.getData;
    window.facilitator.getData = () => ({
      deck_cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
      master_state: {
        notes: {
          "1": [
            { id: "n_1700000000000", text: "A", timestamp: "12:34:56" },
            { id: "n2", text: "B", timestamp: "09:15" }
          ]
        }
      }
    });
    const notes = window.facilitatorNotes.getShowcaseNotes(1);
    window.facilitator.getData = prevGetData;
    expect(notes).toHaveLength(2);
  });

  it("manages offline facilitator note CRUD and facilitator display name persistence", () => {
    window.facilitatorNotes.updateOfflineFacilitatorNote(1, "n_off", "Updated");
    window.facilitatorNotes.deleteOfflineFacilitatorNote(1, "n_off");
    window.facilitatorNotes.clearOfflineFacilitatorNotes();
    window.facilitatorNotes.updateFacilitatorName("Lead Facilitator");
    expect(window.facilitatorNotes.getFacilitatorName()).toBe("Lead Facilitator");
  });

  it("adds, updates, and deletes master notes in local mode", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
    window.facilitator.renderFacilitatorDashboard({
      game_id: "g_fn",
      game_name: "Workshop",
      allow_server_sync: false,
      deck_cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
      buckets: [{ id: "fix_now", name: { en: "Fix" } }],
      groups: [],
      master_state: { notes: { "1": [{ id: "mn1", text: "Old" }] } }
    });
    await window.facilitatorNotes.addMasterNote(1, "New", "P1", "@alice");
    await window.facilitatorNotes.updateMasterNote(1, "mn1", "Updated", { priority: "P2" });
    expect(window.facilitator.getData().master_state.notes["1"].find(n => n.id === "mn1")?.text).toBe("Updated");
    await window.facilitatorNotes.deleteMasterNote(1, "mn1");
    await window.facilitatorNotes.deleteShowcaseNote(1, "mn1");
    expect(window.facilitator.getData().master_state.notes["1"].map(n => n.text)).toEqual(["New"]);
    expect(window.facilitator.getData().game_id).toBe("g_fn");
  });

  it("handles server-sync CRUD errors and NoteStore operations in merge view", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error_code: "server_error" }) }));
    window.facilitator.renderFacilitatorDashboard({
      game_id: "g_fns",
      game_name: "Workshop",
      allow_server_sync: true,
      deck_cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
      buckets: [{ id: "fix_now", name: { en: "Fix" } }],
      groups: [],
      master_state: { notes: { "1": [{ id: "mn_s1", text: "Note" }] } }
    });
    await window.facilitatorNotes.updateMasterNote(1, "mn_s1", "Edit");
    expect(window.facilitator.getData().master_state.notes["1"][0].text).toBe("Edit");
    await window.facilitatorNotes.deleteMasterNote(1, "mn_s1");
    expect(window.facilitator.getData().master_state.notes["1"]).toBeUndefined();

    document.body.dataset.activeView = "merge";
    await window.facilitatorNotes.NoteStore.add(1, "Merge note", "P1", "@alice");
    const offNotes = window.facilitatorNotes.getOfflineFacilitatorNotes();
    expect(typeof offNotes).toBe("object");
  });

  it("adds, updates, and removes offline merge notes via NoteStore", async () => {
    document.body.innerHTML = `<div id="view-merge" style="display: block"></div>`;
    await window.facilitatorNotes.NoteStore.add(42, "Offline merge note", "P1", "@alice");
    const list = window.facilitatorNotes.getOfflineFacilitatorNotes(42);
    expect(list.length).toBeGreaterThanOrEqual(1);
    const nid = list[0].id;
    window.facilitatorNotes.NoteStore.update(42, nid, "Edited merge note", { priority: "P2" });
    await window.facilitatorNotes.NoteStore.remove(42, nid);
    expect(window.facilitatorNotes.getOfflineFacilitatorNotes(42).length).toBe(list.length - 1);
  });

  it("parses player and master timestamps in facilitator view and delegates NoteStore.remove in player view", async () => {
    const prevGetActiveView = window.app?.getActiveView;
    if (window.app) window.app.getActiveView = () => "facilitator";
    document.body.dataset.activeView = "facilitator";
    document.body.innerHTML = `<div id="view-facilitator" style="display: block"></div>`;
    window.facilitator.renderFacilitatorDashboard({
      game_id: "g_ts",
      game_name: "Workshop",
      allow_server_sync: true,
      deck_cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
      buckets: [],
      groups: [],
      player_progress: [{
        player_id: "p1",
        player_name: "Alice",
        group_name: "T1",
        triage_state: {
          notes: {
            "1": [
              { id: "n_ts1", author: "Alice", text: "Hello", timestamp: "14:05:30" },
              { id: "n_ts2", author: "Alice", text: "World", timestamp: "9:30" }
            ]
          }
        }
      }],
      master_state: {
        notes: {
          "1": [
            { id: "n_ts1", text: "Hello", timestamp: "14:05:30" },
            { id: "n_ts2", text: "World", timestamp: "9:30" }
          ]
        }
      }
    });
    const mergedNotes = window.facilitatorNotes.getShowcaseNotes(1);
    expect(mergedNotes.length).toBeGreaterThanOrEqual(2);
    if (window.app && prevGetActiveView) window.app.getActiveView = prevGetActiveView;

    if (window.app) window.app.getActiveView = () => "player";
    document.body.dataset.activeView = "player";
    document.body.innerHTML = `<div id="view-player" style="display: block"></div>`;
    const delSpy = vi.spyOn(window.dnd, "deleteCardNote").mockImplementation(() => {});
    expect(await window.facilitatorNotes.NoteStore.remove(1, "n_ts1")).toBe(true);
    expect(delSpy).toHaveBeenCalledWith(1, "n_ts1");
    if (window.app && prevGetActiveView) window.app.getActiveView = prevGetActiveView;
  });
});
