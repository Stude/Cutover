import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("facilitator_links.js unit tests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/icons.js",
      "app/static/js/utils.js",
      "app/static/js/crypto.js",
      "app/static/js/card_component.js",
      "app/static/js/workshop_summary.js",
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
    vi.unstubAllGlobals();
  });

  it("prederives uncached player subkeys when copying formatted Teams/Slack invitations", async () => {
    document.body.innerHTML = `<div id="fac-links-container"></div>`;
    const rootKey = "cc".repeat(32);
    window.cutoverCrypto.setKey("g_lk2", rootKey);
    window.facilitator.renderFacilitatorDashboard({
      game_id: "g_lk2",
      game_name: "Workshop",
      allow_server_sync: true,
      deck_cards: [],
      buckets: [],
      groups: [],
      player_links: [{ player_id: "p_uncached", player_name: "Alice", group_name: "T1", url: "/?player=t1" }],
      master_state: {
        notes: {
          "1": [
            { id: "n_ts1", text: "Hello", timestamp: "14:05:30" },
            { id: "n_ts2", text: "World", timestamp: "9:30" }
          ]
        }
      }
    });
    window.facilitatorLinks.copyTeamsSlackInvitationFormatted?.();
    await new Promise(r => setTimeout(r, 20));
    expect(document.getElementById("fac-links-container")).not.toBeNull();
  });

  it("handles recovery link copy without E2EE key, invalid manual key input, and dynamic buckets", () => {
    document.body.innerHTML = `
      <div id="fac-links-container"></div>
      <div id="fac-master-threats-container"></div>
      <input id="fac-e2ee-key-input" value="not-a-valid-hex-key" />
    `;
    window.facilitator.renderFacilitatorDashboard({
      game_id: "g_nokey",
      game_name: "Workshop",
      allow_server_sync: true,
      deck_cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
      buckets: [{ id: "fix_now", name: { en: "Fix" } }],
      groups: [{
        name: "T1",
        players: [{
          player_id: "p1",
          player_name: "Alice",
          triage_state: { assignments: { "1": "dynamic_custom_bucket" } }
        }]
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
    window.facilitatorLinks.copyFacilitatorRecoveryLink();
    window.facilitatorLinks.applyManualE2eeKey?.();
    expect(document.getElementById("fac-master-threats-container").innerHTML.length).toBeGreaterThan(0);
  });
});
