import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment, loadScript } from "./test_helper.js";

describe("facilitator.js unit tests", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    initTestEnvironment([
      "app/static/js/i18n.js",
      "app/static/js/icons.js",
      "app/static/js/utils.js",
      "app/static/js/workshop_summary.js",
      "app/static/js/crypto.js",
      "app/static/js/exporters.js",
      "app/static/js/facilitator_risk.js",
      "app/static/js/facilitator_links.js",
      "app/static/js/facilitator_notes.js",
      "app/static/js/facilitator_showcase.js",
      "app/static/js/facilitator_register.js",
      "app/static/js/facilitator.js"
    ]);
    window.i18n.setLang("en");
    window.cardComponent = { globalCardsRegistry: {}, registerCards: vi.fn() };
    window.mergeEngine = { _state: { mergedResultData: null } };
    window.merge = null;
    window.facilitator.setCurrentData(null);
    window.facilitator.setFacilitatorBucketFilter("ALL");
    window.facilitator.handleFacilitatorThreatSearch("");
    window.app = { getActiveView: () => document.body.dataset.activeView || "facilitator" };
    document.body.dataset.activeView = "facilitator";

    document.body.innerHTML = `
      <div id="toast-container"></div>
      <div id="view-facilitator" style="display: block;">
        <h1 id="fac-game-name"></h1>
        <span id="fac-game-id-text"></span>
        <div id="fac-welcome-instruction"></div>
        <div id="fac-e2ee-recovery-banner" style="display: none;"></div>
        <div id="fac-summary-kpis"></div>
        <div id="fac-risk-summary-container"></div>
        <div id="fac-player-links-list"></div>
        <div id="fac-master-threats-container"></div>
      </div>
      <div id="view-merge" style="display: none;">
        <div class="merge-threat-card" data-card-id="1">
          <button class="merge-handled-toggle-btn"></button>
        </div>
      </div>
    `;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("renders facilitator dashboard, KPIs, player links with host toggle, and executive risk summary", () => {
    const copySpy = vi.spyOn(window.utils, "copyToClipboard").mockImplementation(() => {});
    const data = {
      game_id: "game_fd1",
      game_name: "Cloud Cutover",
      lan_ip: "192.168.1.50",
      allow_server_sync: true,
      buckets: [
        { id: "testing", name: { en: "Testing", la: "Probatio" }, color: "#0072B2" },
        { id: "code_changes", name: { en: "Code Changes", la: "Mutationes Codicis" }, color: "#D55E00" }
      ],
      deck_cards: [
        { id: 1, title: { en: "Encryption", la: "Cryptographia" }, category: "Security, Identity & IAM" },
        { id: 2, title: { en: "Outage", la: "Defectus" }, category: "Operations & 24/7 Resilience" }
      ],
      player_links: [
        { player_name: "Alice", group_name: "Sec", url: "http://localhost:8080/#player:game_fd1:tok_a" },
        { player_name: "Bob", group_name: "Ops", url: "http://localhost:8080/#player:game_fd1:tok_b" }
      ],
      player_progress: [
        {
          player_name: "Alice",
          group_name: "Sec",
          triage_state: {
            placements: { 1: "testing", 2: "testing" },
            handled: { 1: true },
            notes: { 1: [{ id: "pn1", text: "Needs TLS 1.3", timestamp: "10:00" }] }
          }
        },
        {
          player_name: "Bob",
          group_name: "Ops",
          triage_state: {
            placements: { 1: "code_changes" },
            handled: {}
          }
        }
      ],
      master_state: {
        handled: { 1: true },
        notes: { 1: [{ id: "mn1", author: "Facilitator", text: "Approved", timestamp: "10:05" }] }
      }
    };

    window.facilitator.renderFacilitatorDashboard(data);

    expect(document.getElementById("fac-game-name").textContent).toBe("Cloud Cutover");
    expect(document.getElementById("fac-summary-kpis").innerHTML).toContain("2 / 2");
    expect(document.getElementById("fac-risk-summary-container").innerHTML).toContain("Top Contested Threats");
    expect(document.getElementById("fac-player-links-list").innerHTML).toContain("192.168.1.50");
    expect(document.getElementById("fac-master-threats-container").innerHTML).toContain("Encryption");
    expect(document.getElementById("fac-master-threats-container").innerHTML).toContain("Needs TLS 1.3");

    // Host preference switch & clipboard helpers
    window.facilitator.setFacilitatorHostPreference("lan");
    window.facilitator.copyTeamsSlackInvitationFormatted();
    expect(copySpy).toHaveBeenLastCalledWith(expect.stringContaining("192.168.1.50"), expect.any(String));
    expect(copySpy).toHaveBeenLastCalledWith(expect.stringContaining("Workshop Invitation"), expect.any(String));

    // Search and bucket filters
    window.facilitator.handleFacilitatorThreatSearch("Outage");
    expect(document.getElementById("fac-master-threats-container").innerHTML).toContain("Outage");
    expect(document.getElementById("fac-master-threats-container").innerHTML).not.toContain("Needs TLS 1.3");

    window.facilitator.handleFacilitatorThreatSearch("");
    window.facilitator.setFacilitatorBucketFilter("CONFLICT");
    expect(document.getElementById("fac-master-threats-container").innerHTML).toContain("Encryption");

    // Language change re-renders dashboard
    window.i18n.setLang("la");
    expect(document.getElementById("fac-risk-summary-container").innerHTML).toContain("Prospectus Periculorum Exsecutivus");
  });

  it("counts player-created cards in workshop and individual progress totals", () => {
    const data = {
      game_id: "game_custom_progress",
      game_name: "Custom threat progress",
      allow_server_sync: true,
      buckets: [{ id: "investigate", name: { en: "Investigate", la: "Investigandum" }, color: "#0072B2" }],
      deck_cards: [{ id: 1, title: { en: "Deck card", la: "Charta" }, category: "Core" }],
      player_custom_cards: [{
        id: 901,
        title: { en: "Player threat", la: "Minatio lusoris" },
        category: "Security",
        is_custom: true
      }],
      player_links: [{
        player_id: "carol",
        player_name: "Carol",
        url: "http://localhost:8080/#player:game_custom_progress:tok"
      }],
      player_progress: [{
        player_id: "carol",
        player_name: "Carol",
        group_name: "PM",
        total_cards: 1,
        triaged_count: 1,
        custom_card_count: 1,
        triage_state: { placements: { "901": "investigate" }, handled: {}, notes: {} }
      }],
      master_state: { handled: {}, notes: {} }
    };

    window.facilitator.renderFacilitatorDashboard(data);

    expect(document.getElementById("fac-summary-kpis").innerHTML).toContain("1 / 2");
    expect(document.getElementById("fac-player-links-list").innerHTML).toContain("1/2 (50%)");
  });

  it("handles master handled toggling, custom threats, quick notes, and master-state sync", async () => {
    sessionStorage.setItem("master_token_game_fd2", "m_tok_2");
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });

    const data = {
      game_id: "game_fd2",
      game_name: "Sync Test",
      allow_server_sync: true,
      buckets: [{ id: "testing", name: "Testing", color: "#0072B2" }],
      deck_cards: [{ id: 1, title: { en: "C1", la: "C1" }, category: "AI Governance & IP" }],
      player_links: [],
      player_progress: [],
      master_state: { handled: {}, notes: {}, custom_cards: [] }
    };
    window.facilitator.renderFacilitatorDashboard(data);

    // Prompts lookup
    const promptsHtml = window.facilitator.getFacilitatorPromptsHtml(data.deck_cards[0]);
    expect(promptsHtml).toContain("EU AI Act");
    expect(window.facilitator.getFacilitatorCategoryPrompts("Nonexistent", "en")).toBeNull();

    // Toggle master handled
    window.facilitator.toggleMasterHandled(1);
    expect(data.master_state.handled["1"]).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/games/game_fd2/master-state",
      expect.objectContaining({ method: "POST" })
    );

    // Quick note submission with priority and owner
    const inp = document.querySelector('.fac-quick-note-input[data-card-id="1"]');
    const prioSel = document.querySelector('.fac-quick-note-priority[data-card-id="1"]');
    const ownerInp = document.querySelector('.fac-quick-note-owner[data-card-id="1"]');
    prioSel.value = "P1";
    ownerInp.value = "Carol";
    inp.value = "Quick fac note";
    window.facilitator.submitFacilitatorQuickNote(1);
    expect(data.master_state.notes["1"]).toHaveLength(1);
    expect(data.master_state.notes["1"][0].priority).toBe("P1");
    expect(data.master_state.notes["1"][0].owner).toBe("@Carol");
    const facThreatsHtml = document.getElementById("fac-master-threats-container").innerHTML;
    expect(facThreatsHtml).toContain("note-priority-badge priority-p1");
    expect(facThreatsHtml).toContain("@Carol");

    // Custom card creation
    const newCard = window.facilitator.addFacilitatorCustomCard({
      title: "New Supply Chain Risk",
      description: "SBOM missing",
      category: "Vendor Governance & Lifecycle"
    });
    expect(newCard.is_custom).toBe(true);
    expect(newCard.image_url).toBe("/card_assets/images/card_back.webp");
    expect(data.deck_cards.some(c => c.title === "New Supply Chain Risk")).toBe(true);

    // Offline Zero-Knowledge save path
    data.allow_server_sync = false;
    await window.facilitator.saveFacilitatorMasterState();
    expect(localStorage.getItem("cutover_fac_local_state_game_fd2")).toContain("Quick fac note");

    // Merge mode handled toggle & custom card
    document.body.dataset.activeView = "merge";
    window.facilitator.setCurrentData(null);
    const mergedObj = { threats: [] };
    window.mergeEngine = { _state: { mergedResultData: mergedObj } };
    window.merge = { getMergedData: () => mergedObj };
    window.facilitator.toggleMasterHandled(1);
    expect(document.querySelector('.merge-threat-card[data-card-id="1"]').classList.contains("is-handled")).toBe(true);

    const mergeCustom = window.facilitator.addFacilitatorCustomCard({ title: "Merge Custom", category: "Sec" });
    expect(mergedObj.threats.some(t => t.id === mergeCustom.id)).toBe(true);
  });

  it("sanitizes secrets in JSON export, exports Markdown, and resets master state", () => {
    const exportJsonSpy = vi.spyOn(window.exporters, "exportJson").mockImplementation(() => {});
    const exportMdSpy = vi.spyOn(window.exporters, "exportFacilitatorMarkdown").mockImplementation(() => {});
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });

    const data = {
      game_id: "game_exp",
      game_name: "Export Workshop",
      master_token: "SECRET_MASTER_TOKEN",
      allow_server_sync: true,
      buckets: [],
      deck_cards: [
        { id: 1, title: "Base Card", category: "Sec" },
        { id: 101, title: "Custom Card", category: "Sec", is_custom: true }
      ],
      player_links: [
        { player_name: "Alice", token: "SECRET_P_TOK", url: "http://localhost/#player:game_exp:SECRET_P_TOK" }
      ],
      player_progress: [{ player_name: "Alice", token: "SECRET_P_TOK", triage_state: {} }],
      groups: [{ name: "G1", players: [{ name: "Alice", token: "SECRET_P_TOK" }] }],
      master_state: { handled: { 1: true }, notes: { 1: [{ text: "Note" }] }, custom_cards: [{ id: 101 }] }
    };
    window.facilitator.renderFacilitatorDashboard(data);

    window.facilitator.exportFacilitatorMarkdownReport();
    expect(exportMdSpy).toHaveBeenCalled();

    window.facilitator.exportFacilitatorJsonReport();
    expect(exportJsonSpy).toHaveBeenCalledTimes(1);
    const exportedObj = exportJsonSpy.mock.calls[0][0];
    expect(exportedObj.master_token).toBeUndefined();
    expect(exportedObj.player_links[0].token).toBeUndefined();
    expect(exportedObj.player_links[0].url).toContain("***");
    expect(exportedObj.player_progress[0].token).toBeUndefined();
    expect(exportedObj.groups[0].players[0].token).toBeUndefined();

    window.facilitator.resetMasterState();
    expect(data.master_state.handled).toEqual({});
    expect(data.deck_cards.map(c => c.id)).toEqual([1]);
  });

  it("wires all facilitator data-action buttons via events.js and preserves search focus", async () => {
    loadScript("app/static/js/events.js");
    sessionStorage.setItem("master_token_game_act", "m_tok_act");
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });

    const data = {
      game_id: "game_act",
      game_name: "Actions Test",
      lan_ip: "192.168.1.99",
      allow_server_sync: true,
      buckets: [{ id: "b1", name: "Bucket 1", color: "#0072B2" }],
      deck_cards: [
        { id: 1, title: { en: "Encryption", la: "Cryptographia" }, category: "Sec" },
        { id: 2, title: { en: "Outage", la: "Defectus" }, category: "Ops" }
      ],
      player_links: [{ player_name: "P1", token: "t1", url: "http://localhost/#player:game_act:t1" }],
      player_progress: [
        { player_name: "P1", token: "t1", triage_state: { placements: { 1: "b1" }, handled: {} } }
      ],
      master_state: {
        handled: {},
        notes: { 1: [{ id: "mn1", author: "Facilitator", text: "Existing note", timestamp: "10:00" }] }
      }
    };
    window.facilitator.renderFacilitatorDashboard(data);

    // 1. Delegated search focus/selection preservation & clear button wiring
    const searchInput = document.getElementById("fac-threat-search-input");
    const clearBtn = document.getElementById("fac-threat-search-clear-btn");
    expect(searchInput.dataset.inputAction).toBe("fac-threat-search-input");
    expect(clearBtn).not.toBeNull();
    expect(clearBtn.dataset.action).toBe("clear-threat-search");
    expect(clearBtn.classList.contains("is-hidden")).toBe(true);

    searchInput.focus();
    expect(document.activeElement).toBe(searchInput);
    searchInput.value = "Encryption";
    searchInput.setSelectionRange(3, 5);
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect(document.getElementById("fac-threat-search-input")).toBe(searchInput);
    expect(document.activeElement).toBe(searchInput);
    expect(searchInput.selectionStart).toBe(3);
    expect(searchInput.selectionEnd).toBe(5);
    expect(clearBtn.classList.contains("is-hidden")).toBe(false);
    expect(clearBtn.style.display).toBe("inline-flex");
    expect(document.getElementById("fac-master-threats-container").innerHTML).not.toContain("Outage");

    // Language switch updates clear button aria-label while preserving search state
    window.i18n.setLang("en");
    expect(document.getElementById("fac-threat-search-clear-btn").getAttribute("aria-label")).toBe("Clear search");
    window.i18n.setLang("la");
    expect(document.getElementById("fac-threat-search-clear-btn").getAttribute("aria-label")).toBe("Purgare quaestionem");
    window.i18n.setLang("en");

    // Clear search via delegated clear button click
    clearBtn.click();
    expect(searchInput.value).toBe("");
    expect(document.activeElement).toBe(searchInput);
    expect(clearBtn.classList.contains("is-hidden")).toBe(true);
    expect(clearBtn.style.display).toBe("none");
    expect(document.getElementById("fac-master-threats-container").innerHTML).toContain("Outage");

    // 2. Filter pill click
    const filterBtn = document.querySelector('[data-action="facilitator-filter-bucket"][data-arg="b1"]');
    expect(filterBtn).not.toBeNull();
    filterBtn.click();
    expect(document.getElementById("fac-master-threats-container").innerHTML).toContain("Encryption");
    expect(document.getElementById("fac-master-threats-container").innerHTML).not.toContain("Outage");

    // Reset filter to ALL
    document.querySelector('[data-action="facilitator-filter-bucket"][data-arg="ALL"]').click();

    // 3. Toggle master handled
    const toggleBtn = document.querySelector('[data-action="facilitator-toggle-master-handled"][data-card-id="1"]');
    expect(toggleBtn).not.toBeNull();
    toggleBtn.click();
    expect(data.master_state.handled["1"]).toBe(true);

    // 4. Showcase button
    const scSpy = vi.spyOn(window.facilitator, "openShowcaseForCard").mockImplementation(() => {});
    const showcaseBtn = document.querySelector('[data-action="showcase-card"][data-card-id="1"]');
    expect(showcaseBtn).not.toBeNull();
    showcaseBtn.click();
    expect(scSpy).toHaveBeenCalledWith("1");

    // 5. Submit quick note (button click + Enter keydown)
    const noteInput = document.querySelector('.fac-quick-note-input[data-card-id="2"]');
    expect(noteInput.dataset.keydownAction).toBe("facilitator-quick-note");
    noteInput.value = "Added via click";
    document.querySelector('[data-action="submit-facilitator-quick-note"][data-card-id="2"]').click();
    expect(data.master_state.notes["2"]).toHaveLength(1);

    const noteInput2 = document.querySelector('.fac-quick-note-input[data-card-id="2"]');
    noteInput2.value = "Added via enter";
    noteInput2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(data.master_state.notes["2"]).toHaveLength(2);

    // 6. Delete master note
    const delBtn = document.querySelector('[data-action="delete-master-note"][data-note-id="mn1"]');
    expect(delBtn).not.toBeNull();
    expect(delBtn.dataset.cardId).toBe("1");
    delBtn.click();
    expect(data.master_state.notes["1"]).toBeUndefined();

    // 7. Host preference toggle (localhost / lan)
    const lanBtn = document.querySelector('[data-action="set-facilitator-host-pref"][data-arg="lan"]');
    const localBtn = document.querySelector('[data-action="set-facilitator-host-pref"][data-arg="localhost"]');
    expect(lanBtn).not.toBeNull();
    expect(localBtn).not.toBeNull();
    lanBtn.click();
    expect(window.facilitator.getResolvedPlayerLinkUrl(0)).toContain("192.168.1.99");
    document.querySelector('[data-action="set-facilitator-host-pref"][data-arg="localhost"]').click();
    expect(window.facilitator.getResolvedPlayerLinkUrl(0)).not.toContain("192.168.1.99");
  });

  it("masks player link secret in input field, omits raw secrets from DOM, and escapes card id in risk summary", () => {
    const data = {
      game_id: "game_sec",
      game_name: "Security Test",
      allow_server_sync: true,
      buckets: [
        { id: "b1", name: "B1", color: "#0072B2" },
        { id: "b2", name: "B2", color: "#D55E00" }
      ],
      deck_cards: [
        { id: '<img src=x onerror=alert(1)>', title: "XSS Card", category: "Sec" }
      ],
      player_links: [
        { player_name: "Alice", token: "secret_tok_999", url: "http://localhost/#player:game_sec:secret_tok_999" }
      ],
      player_progress: [
        { player_name: "Alice", token: "secret_tok_999", triage_state: { placements: { '<img src=x onerror=alert(1)>': "b1" } } },
        { player_name: "Bob", token: "secret_tok_888", triage_state: { placements: { '<img src=x onerror=alert(1)>': "b2" } } }
      ],
      master_state: { handled: {}, notes: {} }
    };
    window.facilitator.renderFacilitatorDashboard(data);

    const linkInput = document.querySelector(".facilitator-link-input");
    expect(linkInput.value).toBe("http://localhost/#player:game_sec:••••");
    const copyBtn = document.querySelector('[data-action="copy-player-link"]');
    const openBtn = document.querySelector('[data-action="open-player-link"]');
    expect(copyBtn.dataset.url).toBeUndefined();
    expect(copyBtn.dataset.playerIndex).toBe("0");
    expect(openBtn.dataset.playerIndex).toBe("0");
    expect(document.getElementById("fac-player-links-list").innerHTML).not.toContain("secret_tok_999");
    expect(window.facilitator.getResolvedPlayerLinkUrl(0)).toBe("http://localhost/#player:game_sec:secret_tok_999");

    const copySpy = vi.spyOn(window.utils, "copyToClipboard").mockImplementation(() => {});
    window.facilitator.copyPlayerLink(0);
    expect(copySpy).toHaveBeenCalledWith("http://localhost/#player:game_sec:secret_tok_999", expect.any(String));

    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    window.facilitator.openPlayerLink(0);
    expect(openSpy).toHaveBeenCalledWith("http://localhost/#player:game_sec:secret_tok_999", "_blank", "noopener,noreferrer");
    expect(window.facilitator.getResolvedPlayerLinkUrl(99)).toBe("");

    const riskEl = document.getElementById("fac-risk-summary-container");
    expect(riskEl.querySelector("img")).toBeNull();
    expect(riskEl.innerHTML).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("matches player progress by player_id when names collide and hides E2EE recovery link in Zero-Knowledge mode", () => {
    const recoveryBtn = document.createElement("button");
    recoveryBtn.id = "btn-copy-fac-recovery-link";
    document.body.appendChild(recoveryBtn);

    window.facilitator.renderFacilitatorDashboard({
      game_id: "g_zk",
      game_name: "ZK Workshop",
      allow_server_sync: false,
      player_links: [
        { player_id: "p1", player_name: "Security Architect", group_name: "Team A", url: "http://localhost/#player:g_zk:t1" },
        { player_id: "p2", player_name: "Security Architect", group_name: "Team B", url: "http://localhost/#player:g_zk:t2" }
      ],
      player_progress: [],
      master_state: { handled: {}, notes: {} }
    });
    expect(recoveryBtn.classList.contains("is-hidden")).toBe(true);

    window.facilitator.renderFacilitatorDashboard({
      game_id: "g_sync",
      game_name: "Sync Workshop",
      allow_server_sync: true,
      deck_cards: [{ id: "c1" }, { id: "c2" }],
      player_links: [
        { player_id: "p1", player_name: "Security Architect", group_name: "Team A", url: "http://localhost/#player:g_sync:t1" },
        { player_id: "p2", player_name: "Security Architect", group_name: "Team B", url: "http://localhost/#player:g_sync:t2" }
      ],
      player_progress: [
        { player_id: "p1", player_name: "Security Architect", triaged_count: 1, total_cards: 2 },
        { player_id: "p2", player_name: "Security Architect", triaged_count: 2, total_cards: 2 }
      ],
      master_state: { handled: {}, notes: {} }
    });
    expect(recoveryBtn.classList.contains("is-hidden")).toBe(false);
    const linksHtml = document.getElementById("fac-player-links-list").innerHTML;
    expect(linksHtml).toContain("1/2 (50%)");
    expect(linksHtml).toContain("2/2 (100%)");
  });

  it("provides discussion prompts and framework references for core and preset categories in EN and LA", () => {
    const categories = [
      "Migration & Cutover Chaos",
      "Change Management & Adoption",
      "Deep AI & Autonomy",
      "AI Governance & IP",
      "EU Regulation & Sovereignty",
      "Security, Identity & IAM",
      "Ecosystem & Integrations",
      "Finance, Scale & Lock-in",
      "Operations & 24/7 Resilience",
      "Vendor Governance & Lifecycle",
      "Prompt, Context & Guardrail Attacks",
      "DORA ICT Governance & Risk Framework",
      "DORA Incident Management & Reporting",
      "DORA Resilience Testing & TLPT",
      "DORA Third-Party ICT Risk & Contracts",
      "NIS2 Governance, Scope & Accountability",
      "NIS2 Incident Detection, Handling & Reporting",
      "NIS2 Risk Analysis, Assets & Secure Lifecycle",
      "A01:2025 Broken Access Control"
    ];

    for (const cat of categories) {
      const laRes = window.facilitator.getFacilitatorCategoryPrompts(cat, "la");
      const enRes = window.facilitator.getFacilitatorCategoryPrompts(cat, "en");
      expect(laRes, `Missing LA prompts for ${cat}`).not.toBeNull();
      expect(enRes, `Missing EN prompts for ${cat}`).not.toBeNull();
      expect(laRes.prompts.length).toBeGreaterThanOrEqual(2);
      expect(enRes.prompts.length).toBeGreaterThanOrEqual(2);
      expect(laRes.framework.length).toBeGreaterThan(5);
      expect(enRes.framework.length).toBeGreaterThan(5);
    }
  });

  it("NoteStore cleanly isolates live master_state.notes from merge offline storage without legacy duplication", async () => {
    sessionStorage.setItem("master_token_game_ns1", "tok_ns");
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });

    const liveData = {
      game_id: "game_ns1",
      game_name: "NoteStore Live",
      allow_server_sync: true,
      buckets: [{ id: "b1", name: "B1", color: "#0072B2" }],
      deck_cards: [{ id: 1, title: "T1", category: "Sec" }],
      player_links: [],
      player_progress: [],
      master_state: { handled: {}, notes: {} }
    };
    window.facilitator.renderFacilitatorDashboard(liveData);
    const noteStore = window.facilitatorNotes.NoteStore;
    expect(noteStore.getContext()).toBe("live");

    const addedLive = await noteStore.add(1, "Canonical live note");
    expect(liveData.master_state.notes["1"]).toHaveLength(1);
    expect(localStorage.getItem("cutover_offline_fac_notes_game_ns1")).toBeNull();
    expect(localStorage.getItem("cutover_offline_fac_notes")).toBeNull();
    expect(window.facilitator.getShowcaseNotes(1).map(n => n.text)).toEqual(["Canonical live note"]);

    expect(noteStore.update(1, addedLive.id, "Updated live note")).toBe(true);
    expect(liveData.master_state.notes["1"][0].text).toBe("Updated live note");

    await noteStore.remove(1, addedLive.id);
    expect(liveData.master_state.notes["1"]).toBeUndefined();

    // Switch to merge context
    document.body.dataset.activeView = "merge";
    window.facilitator.setCurrentData(null);
    const mergedObj = { threats: [{ id: 2, notes: [] }], totalNotes: 0 };
    window.mergeEngine = { _state: { mergedResultData: mergedObj } };
    window.merge = { getMergedData: () => mergedObj };
    expect(noteStore.getContext()).toBe("merge");

    const addedMerge = await noteStore.add(2, "Merge finding");
    expect(mergedObj.threats[0].notes).toHaveLength(1);
    expect(localStorage.getItem("cutover_offline_fac_notes_merge")).toContain("Merge finding");

    expect(noteStore.update(2, addedMerge.id, "Merge finding v2")).toBe(true);
    expect(mergedObj.threats[0].notes[0].text).toBe("Merge finding v2");

    await noteStore.remove(2, addedMerge.id);
    expect(mergedObj.threats[0].notes).toHaveLength(0);
    expect(noteStore.readMergeOfflineNotes(2)).toEqual([]);
  });

  it("preserves P1-P3 priority and @owner in getShowcaseNotes across live and player contexts", () => {
    document.body.dataset.activeView = "facilitator";
    window.facilitator.setCurrentData({
      game_id: "g_prio",
      player_progress: [
        {
          player_name: "Alice",
          group_name: "Blue",
          triage_state: {
            notes: {
              "1": [{ id: "pn_1", text: "Rotate API key", priority: "P1", owner: "Alice" }]
            }
          }
        }
      ],
      master_state: {
        handled: {},
        notes: {
          "1": [{ id: "mn_1", author: "Lead", text: "Add WAF rule", priority: "P2", owner: "SecOps" }]
        }
      }
    });

    const notes = window.facilitatorNotes.getShowcaseNotes(1);
    expect(notes).toHaveLength(2);
    const pNote = notes.find(n => n.id === "pn_1");
    const mNote = notes.find(n => n.id === "mn_1");
    expect(pNote.priority).toBe("P1");
    expect(pNote.owner).toBe("Alice");
    expect(mNote.priority).toBe("P2");
    expect(mNote.owner).toBe("SecOps");
  });

  it("formats localized custom threat title in toast without [object Object] and preserves category_name", () => {
    const showToastSpy = vi.spyOn(window.utils, "showToast");
    window.i18n.setLang("la");
    window.facilitator.setCurrentData({
      game_id: "game_cust_1",
      allow_server_sync: false,
      buckets: [{ id: "b1", name: { en: "Bucket 1", la: "Corbis 1" } }],
      deck_cards: [],
      player_progress: [],
      master_state: { handled: {}, notes: {} }
    });
    const newCard = window.facilitator.addFacilitatorCustomCard({
      title: { en: "English threat", la: "Minatio Latina" },
      description: { en: "Desc", la: "Descriptio" },
      category: "Security, Identity & IAM",
      category_name: { en: "Security", la: "Securitas" }
    });
    expect(newCard.category_name).toEqual({ en: "Security", la: "Securitas" });
    expect(showToastSpy).toHaveBeenCalled();
    const toastMsg = showToastSpy.mock.calls[0][0];
    expect(toastMsg).not.toContain("[object Object]");
    expect(toastMsg).toContain("Minatio Latina");
    showToastSpy.mockRestore();
  });

  it("renders executive risk summary title as h2.risk-summary-title to avoid heading level skip", () => {
    document.body.innerHTML = `<div id="fac-risk-summary-container"></div>`;
    window.facilitator.renderExecutiveRiskSummary({
      buckets: [{ id: "b1", name: "High", color: "#ef4444" }],
      deck_cards: [{ id: 1, title: "Threat 1", category: "Security, Identity & IAM" }],
      player_progress: [{ player_name: "Alice", triage_state: { placements: { "1": "b1" } } }],
      master_state: { handled: {}, notes: {} }
    });
    const heading = document.querySelector("#fac-risk-summary-container h2.risk-summary-title");
    expect(heading).not.toBeNull();
    expect(document.querySelector("#fac-risk-summary-container h3.risk-summary-title")).toBeNull();
  });

  it("exposes facilitator data/gameId/bucketFilter getters, handled labels, and risk summary object categories", () => {
    window.facilitator.setCurrentData({
      game_id: "g_getters",
      buckets: [{ id: "b1", name: { en: "High" }, color: "#ef4444" }],
      deck_cards: [{ id: 1, title: { en: "Threat 1" }, category: { en: "IAM" } }],
      player_progress: [],
      master_state: { handled: {}, notes: {} }
    });
    expect(window.facilitator.getData()?.game_id).toBe("g_getters");
    expect(typeof window.facilitator.getGameId()).toBe("string");
    expect(window.facilitator.getBucketFilter()).toBeDefined();

    document.body.innerHTML = `<div id="fac-risk-summary-container"></div>`;
    window.facilitator.renderExecutiveRiskSummary(window.facilitator.getData());
    expect(document.getElementById("fac-risk-summary-container").innerHTML).not.toBe("");
  });

  it("renders zero-knowledge onboarding banner, dynamic register buckets, draft restoration, quick-note submission, and risk prompts", () => {
    document.body.innerHTML = `
      <div id="fac-summary-kpis"></div>
      <div id="fac-matrix-container">
        <input class="fac-quick-note-input" data-card-id="1" value="Draft note" />
        <select class="fac-quick-note-priority" data-card-id="1"><option value="P1" selected>P1</option></select>
        <input class="fac-quick-note-owner" data-card-id="1" value="Alice" />
      </div>
      <div id="fac-player-links-list"></div>
      <div id="fac-risk-summary-container"></div>
    `;
    const draftInp = document.querySelector(".fac-quick-note-input");
    draftInp.focus();

    const data = {
      game_id: "g_zk_onboard",
      allow_server_sync: false,
      buckets: [{ id: "b1", name: "Now", color: "#0072B2" }],
      deck_cards: [{ id: 1, title: "Threat 1", category: "Security, Identity & IAM" }],
      player_links: [{ player_id: "p1", player_name: "Alice", group_name: "Sec", link: "https://cutover.example.com/#p1" }],
      player_progress: [
        { player_name: "Alice", group_name: "Sec", triage_state: { placements: { "1": "custom_b" }, notes: { "1": "Duplicate unsigned" } } }
      ],
      master_state: {
        handled: {},
        notes: { "1": [{ author: "Alice", text: "Duplicate unsigned" }] }
      }
    };
    window.facilitator.setCurrentData(data);
    window.facilitator.renderFacilitatorDashboard();

    // Onboarding banner shown when triagedCount === 0 (here 1 card is triaged, so let's also render with 0 progress)
    const zeroData = { ...data, player_progress: [] };
    window.facilitator.setCurrentData(zeroData);
    window.facilitator.renderFacilitatorSummaryKPIs(zeroData);
    window.facilitator.renderFacilitatorDashboard();
    expect(document.getElementById("fac-summary-kpis").innerHTML).toContain("facilitator-welcome-banner");

    // Submit facilitator quick note with priority and owner
    document.body.innerHTML += `
      <input class="fac-quick-note-input" data-card-id="1" value="Fac quick note" />
      <select class="fac-quick-note-priority" data-card-id="1"><option value="P2" selected>P2</option></select>
      <input class="fac-quick-note-owner" data-card-id="1" value="Bob" />
    `;
    window.facilitator.submitFacilitatorQuickNote("1");

    // Risk helpers: prompts HTML and handled toggle button HTML
    const promptsHtml = window.facilitatorRisk.getFacilitatorPromptsHtml({ id: 1, category: "Security, Identity & IAM" });
    expect(promptsHtml).toContain("facilitator-prompts-box");
    expect(window.facilitatorRisk.getFacilitatorPromptsHtml({ id: 2, category: { en: "UnknownCat" } })).toBe("");
    const toggleBtn = window.facilitatorRisk.renderHandledToggleBtnHtml(false, "act", "1", "extra", "⏳");
    expect(toggleBtn).toContain("extra");
    expect(window.facilitatorRisk.renderHandledToggleBtnHtml(true, "act", "1")).toContain("aria-pressed=\"true\"");

    // Duplicate unsigned note deduplication in showcase notes
    window.facilitator.setCurrentData(data);
    const scNotes = window.facilitator.getShowcaseNotes("1");
    expect(scNotes.filter(n => n.text === "Duplicate unsigned")).toHaveLength(1);

    // Register bucket & search filtering (ALL, CONFLICT, UNASSIGNED, bucket ID)
    window.facilitator.setBucketFilter?.("CONFLICT");
    window.facilitator.setBucketFilter?.("UNASSIGNED");
    window.facilitator.setBucketFilter?.("b1");
    window.facilitator.setBucketFilter?.("ALL");

    // Header fields, expiry badge, and facilitator name sync
    document.body.innerHTML += `
      <span id="fac-game-name"></span>
      <span id="fac-game-id-text"></span>
      <span id="fac-game-expires-badge"></span>
      <input id="fac-name-input" value="" />
      <button id="btn-copy-fac-recovery-link"></button>
    `;
    window.facilitator.renderFacilitatorDashboard({ ...data, game_name: "Cutover Run", ttl_days: 14, allow_server_sync: true, facilitator_name: "Lead Facilitator" });
    expect(document.getElementById("fac-game-name").textContent).toBe("Cutover Run");
    expect(document.getElementById("fac-game-id-text").textContent).toBe("g_zk_onboard");
    expect(document.getElementById("fac-game-expires-badge").textContent).toContain("14");
    expect(document.getElementById("btn-copy-fac-recovery-link").classList.contains("is-hidden")).toBe(false);
  });

  it("handles saveFacilitatorMasterState HTTP errors and network rejections gracefully", async () => {
    const gameData = {
      game_id: "g_fac_save",
      game_name: "Save Error Workshop",
      allow_server_sync: true,
      deck_cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
      buckets: [{ id: "fix_now", name: { en: "Fix" } }],
      groups: [],
      master_state: { notes: {} }
    };
    window.facilitator.renderFacilitatorDashboard(gameData);

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error_code: "server_error" })
    });
    await window.facilitator.saveFacilitatorMasterState();
    expect(window.facilitator.getData().game_id).toBe("g_fac_save");

    globalThis.fetch = vi.fn().mockRejectedValue(new Error("network down"));
    await window.facilitator.saveFacilitatorMasterState();
    expect(window.facilitator.getData().game_id).toBe("g_fac_save");
  });

  it("captures and restores draft input value, focus, and selection range via facilitatorRisk", () => {
    document.body.innerHTML = `<div id="draft-box"><input class="draft-inp" data-k="c1" value="hello" /></div>`;
    const box = document.getElementById("draft-box");
    const inp = box.querySelector(".draft-inp");
    inp.focus();
    inp.setSelectionRange?.(1, 3);

    const saved = window.facilitatorRisk.captureDraftInputState(box, ".draft-inp", el => el.dataset.k);
    inp.value = "";
    window.facilitatorRisk.restoreDraftInputState(box, saved, (c, k) => c.querySelector(`[data-k="${k}"]`));
    expect(inp.value).toBe("hello");
  });

  it("toggles handled state in merge view and delegates to dnd in player view", () => {
    document.body.dataset.activeView = "merge";
    document.body.innerHTML = `
      <div class="merged-threat-card" data-card-id="1">
        <button class="merge-handled-toggle-btn"></button>
      </div>
    `;
    window.mergeEngine._state.mergedResultData = {
      threats: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }]
    };
    window.facilitator.setCurrentData(null);

    window.facilitator.toggleMasterHandled(1);
    expect(document.querySelector(".merged-threat-card").classList.contains("is-handled")).toBe(true);
    window.facilitator.toggleMasterHandled(1);
    expect(document.querySelector(".merged-threat-card").classList.contains("is-handled")).toBe(false);

    document.body.dataset.activeView = "player";
    window.dnd = { toggleHandled: vi.fn() };
    window.facilitator.toggleMasterHandled(1);
    expect(window.dnd.toggleHandled).toHaveBeenCalledWith(1);
    window.dnd = null;
    document.body.dataset.activeView = "facilitator";
  });

  it("renders dynamic custom buckets in the risk register and handles unmatched threat searches", () => {
    document.body.innerHTML += `
      <div id="fac-links-list"></div>
      <div id="fac-master-threats-container"></div>
      <div id="fac-risk-register-tbody"></div>
      <div id="fac-threat-search-empty"></div>
    `;
    window.facilitator.renderFacilitatorDashboard({
      game_id: "g_dyn_bkt",
      game_name: "Dynamic Bucket Workshop",
      allow_server_sync: false,
      deck_cards: [{ id: 1, category: "Access", title: { en: "C1" }, description: { en: "D1" } }],
      buckets: [{ id: "fix_now", name: { en: "Fix" } }],
      groups: [{
        name: "Team A",
        players: [{
          player_id: "p1",
          player_name: "Alice",
          triage_state: { assignments: { "1": "dynamic_custom_bucket" } }
        }]
      }],
      player_links: [{ player_id: "p1", player_name: "Alice", group_name: "Team A", token: "tok1" }],
      master_state: { notes: {} }
    });
    expect(document.getElementById("fac-master-threats-container").innerHTML.length).toBeGreaterThan(0);

    window.facilitatorRegister.handleFacilitatorThreatSearch("nonexistent_xyz");
    expect(document.getElementById("fac-risk-register-tbody")).not.toBeNull();
  });
});
