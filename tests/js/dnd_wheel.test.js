import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("dnd_wheel.js unit tests", () => {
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
      "app/static/js/dnd.js"
    ]);
    window.i18n.setLang("en");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("handles arrow navigation, Space/Enter/w actions, and 1/0 quick-move shortcuts", () => {
    document.body.innerHTML = `
      <div id="view-player" style="display: block"><div class="player-workspace"></div><div id="triage-board">
        <div class="playing-card" data-card-id="1" tabindex="0"></div>
        <div class="playing-card" data-card-id="2" tabindex="0"></div>
      </div></div>
      <div id="triage-wheel-panel"></div>
      <div id="card-modal-overlay" class="modal-overlay">
        <div id="card-modal-playing-card"></div>
        <div id="card-modal-notes-sidebar"></div>
      </div>
    `;
    window.dnd.init(
      "g_wheel_kb",
      "tok_wheel_kb",
      [
        { id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } },
        { id: 2, category: "Data", title: { en: "C2" }, description: { en: "D2" } }
      ],
      [
        { id: "hand", name: { en: "Hand" } },
        { id: "fix_now", name: { en: "Fix" } }
      ],
      "Alice",
      "Team A"
    );
    const c1 = document.querySelector('.playing-card[data-card-id="1"]');
    document.querySelectorAll(".playing-card").forEach(el => { el.scrollIntoView = vi.fn(); });
    c1.focus();

    const cards = Array.from(document.querySelectorAll(".playing-card"));
    const mockMgr = {
      focusedCardId: 1,
      buckets: [{ id: "hand" }, { id: "fix_now" }],
      focusCardElement: vi.fn(),
      toggleHandled: vi.fn(),
      toggleTriageWheel: vi.fn(),
      closeTriageWheel: vi.fn(),
      moveCard: vi.fn()
    };
    ["ArrowRight", "ArrowLeft"].forEach(key => {
      window.dndWheel.handleDndArrowNavigation({ key, preventDefault: vi.fn() }, 0, cards, mockMgr);
    });
    [{ code: "Space", key: " " }, { key: "Enter" }, { key: "w" }].forEach(ev => {
      window.dndWheel.handleDndCardActions({ ...ev, preventDefault: vi.fn() }, 0, cards, Number, mockMgr);
    });
    ["1", "0"].forEach(key => {
      window.dndWheel.handleDndNumberQuickMove({ key, preventDefault: vi.fn() }, 0, cards, Number, mockMgr.buckets, mockMgr);
    });
    expect(mockMgr.moveCard).toHaveBeenCalledTimes(2);
  });

  it("renders 5-bucket wheel geometry across all quadrants and updates wheel header card preview", () => {
    document.body.innerHTML = `<div id="triage-drag-dock"></div>`;
    const dock = document.getElementById("triage-drag-dock");
    const buckets = [
      { id: "b1", name: { en: "Fix Now" }, color: "#D55E00" },
      { id: "b2", name: { en: "Next Sprint" }, color: "#E69F00" },
      { id: "b3", name: { en: "Monitor" }, color: "#0072B2" },
      { id: "b4", name: { en: "Defer" }, color: "#009E73" },
      { id: "b5", name: { en: "Accept" }, color: "#CC79A7" }
    ];
    const cards = [
      { id: 10, category: "Access", title: { en: "Credential Leak" }, description: { en: "Exposed keys" } }
    ];
    window.dnd.init("g_wheel5", "tok_wheel5", cards, buckets, "Alice", "Team A");
    window.dndWheel.renderTriageWheel(dock, buckets, { b1: [10] }, "en");

    const nodes = dock.querySelectorAll(".triage-wheel-node");
    expect(nodes.length).toBe(5);
    expect(dock.querySelector(".triage-wheel-center")).not.toBeNull();

    window.dndWheel.updateTriageWheelHeader(cards, 10);
    expect(document.getElementById("triage-wheel-header-title").textContent).toContain("Credential Leak");
    expect(document.getElementById("triage-wheel-card-preview").innerHTML).toContain("Credential Leak");
  });
});
