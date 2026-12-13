import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  trackRuntimeErrors,
  createWorkshopViaWizard,
  readDownloadText,
  assertNoMissingTranslations,
} from "./helpers.mjs";

test.describe("Wizard, Facilitator, Live Timer, Auth & Offline Merge E2E", () => {
  test("Wizard presets (owasp_llm), custom CSV/JSON decks, Must-Triage forced cards, custom buckets & negative validations", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    // 1. Negative validations on /#create
    await page.goto("/#create");
    await expect(page.locator("#view-create")).toBeVisible();

    await page.fill("#wizard-game-name", "Wizard Validation E2E");
    await page.fill("#wizard-game-password", "abc");
    await page.locator("#wizard-game-password").blur();
    await expect(page.locator("#wizard-game-password")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#wizard-game-password-error")).toBeVisible();
    await expect(page.locator("#password-strength-label")).toContainText(/weak/i);
    const weakWidth = await page.locator("#password-strength-bar").evaluate((el) => el.style.width);

    await page.fill("#wizard-game-password", "MediumPass1!");
    const medWidth = await page.locator("#password-strength-bar").evaluate((el) => el.style.width);
    await page.fill("#wizard-game-password", "StrongWorkshopPass2026!#");
    const strongWidth = await page.locator("#password-strength-bar").evaluate((el) => el.style.width);
    expect(Number.parseFloat(medWidth)).toBeGreaterThan(Number.parseFloat(weakWidth));
    expect(Number.parseFloat(strongWidth)).toBeGreaterThanOrEqual(Number.parseFloat(medWidth));

    // Custom preset without file -> error
    await page.click('#wizard-preset-deck-selector .deck-preset-card[data-preset-id="custom"]');
    await page.click("#wizard-sticky-summary #submit-create-btn");
    await expect(page.locator("#custom-deck-upload-error")).toBeVisible();

    // Invalid JSON (duplicate ID) -> upload status error
    await page.setInputFiles("#custom-deck-file-input", {
      name: "bad-duplicate.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          cards: [
            { id: 1, category: "Sec", title: "Dup A", description: "Desc A" },
            { id: 1, category: "Sec", title: "Dup B", description: "Desc B" },
          ],
        }),
        "utf8"
      ),
    });
    await expect(page.locator("#custom-deck-upload-status")).toContainText(/Error:/i);

    // Empty group 0 name -> aria-invalid; then valid group 0 name + cleared categories -> #wizard-group-cats-error-0 visible
    await page.click('#wizard-preset-deck-selector .deck-preset-card[data-preset-id="core"]');
    await page.fill("#wizard-group-name-0", "");
    await page.click("#wizard-sticky-summary #submit-create-btn");
    await expect(page.locator("#wizard-group-name-0")).toHaveAttribute("aria-invalid", "true");

    await page.fill("#wizard-group-name-0", "Core Reviewers");
    await page.locator('.wizard-group-advanced-details[data-gidx="0"]').evaluate((el) => {
      el.open = true;
    });
    await expect(page.locator('[data-action="clear-all-group-categories"][data-gidx="0"]')).toBeVisible();
    await page.click('[data-action="clear-all-group-categories"][data-gidx="0"]');
    await page.click("#wizard-sticky-summary #submit-create-btn");
    await expect(page.locator("#wizard-group-cats-error-0")).toBeVisible();

    await page.click('[data-action="select-all-group-categories"][data-gidx="0"]');
    await expect(page.locator("#wizard-group-cats-error-0")).toBeHidden();

    // Switch back to custom preset & load validated CSV deck + custom bucket + Must-Triage forced cards (#1, #2) + deckSize=6
    await page.click('#wizard-preset-deck-selector .deck-preset-card[data-preset-id="custom"]');
    const csvPath = path.resolve("examples/custom_deck_template.csv");
    const csvBuf = fs.readFileSync(csvPath);
    await page.setInputFiles("#custom-deck-file-input", {
      name: "custom_deck_template.csv",
      mimeType: "text/csv",
      buffer: csvBuf,
    });
    await expect(page.locator("#custom-deck-upload-status")).toContainText("12");
    await expect(page.locator("#custom-deck-upload-status")).toContainText("4");

    await page.click(".wizard-advanced-summary");
    await page.locator('#wizard-buckets-list input[data-input-action="update-bucket-name"]').first().fill("Priority Escalation");

    await page.locator('.wizard-forced-cards-input[data-gidx="0"]').fill("#1, #2");
    await page.click('.deck-size-option[data-deck-size="custom"]');
    await page.fill("#custom-deck-size-val", "8");

    await page.click("#wizard-sticky-summary #submit-create-btn");
    await expect(page.locator("#view-facilitator")).toBeVisible();
    await expect(page.locator("#fac-master-threats-container")).toContainText("#1");
    await expect(page.locator("#fac-master-threats-container")).toContainText("#2");

    const csvPlayer0Url = await page.evaluate(() => window.facilitator?.getResolvedPlayerLinkUrl?.(0) || "");
    const csvPlayer1Url = await page.evaluate(() => window.facilitator?.getResolvedPlayerLinkUrl?.(1) || "");
    await page.goto(csvPlayer0Url);
    await expect(page.locator("#view-player")).toBeVisible();
    await expect(page.locator(".bucket-column").first()).toContainText("Priority Escalation");
    const p0Name = await page.locator("#player-name-display").innerText();
    const p0Ids = await page.locator("#player-hand-grid .playing-card").evaluateAll((els) => els.map((e) => e.getAttribute("data-card-id")));

    await page.goto(csvPlayer1Url);
    await expect(page.locator("#view-player")).toBeVisible();
    await expect(page.locator("#player-name-display")).not.toHaveText(p0Name);
    const p1Ids = await page.locator("#player-hand-grid .playing-card").evaluateAll((els) => els.map((e) => e.getAttribute("data-card-id")));
    const group0Ids = new Set([...p0Ids, ...p1Ids]);
    expect(group0Ids.has("1")).toBe(true);
    expect(group0Ids.has("2")).toBe(true);

    // 3. Built-in preset (owasp_llm) via workshop profile (fresh load to reset wizard state)
    await page.goto("/");
    await page.click("#btn-hero-create");
    await expect(page.locator("#view-create")).toBeVisible();
    await page.click('[data-profile="owasp_llm"]');
    await expect(page.locator('#wizard-preset-deck-selector .deck-preset-card[data-preset-id="owasp_llm"]')).toHaveClass(/selected/);
    await expect(page.locator("#timer-display-text")).toHaveText("90:00");
    await expect(page.locator("#wizard-deck-lang-banner")).toBeHidden();

    await page.fill("#wizard-game-name", "OWASP LLM Profile E2E");
    await page.fill("#wizard-game-password", "StrongLlmWorkshop2026!");
    await page.click("#wizard-sticky-summary #submit-create-btn");
    await expect(page.locator("#view-facilitator")).toBeVisible();
    await expect(page.locator("#fac-master-threats-container")).toContainText("LLM01");

    const llmPlayerUrl = await page.evaluate(() => window.facilitator?.getResolvedPlayerLinkUrl?.(0) || "");
    await page.goto(llmPlayerUrl);
    await expect(page.locator("#view-player")).toBeVisible();
    await expect(page.locator("#player-hand-grid")).toContainText("LLM");

    expect(errors).toEqual([]);
  });

  test("Facilitator live timer sync to player, Master Threat Register CRUD, Showcase deep controls & Master JSON token redaction", async ({
    page,
    browser,
  }) => {
    const errors = trackRuntimeErrors(page);

    // Spy clipboard.writeText to avoid headless WebKit/Firefox clipboard read permission popups
    await page.addInitScript(() => {
      window.__copiedClipboardTexts = [];
      if (navigator.clipboard) {
        navigator.clipboard.writeText = async (txt) => {
          window.__copiedClipboardTexts.push(String(txt));
        };
      }
    });

    const { playerLinks } = await createWorkshopViaWizard(page, {
      gameName: "Facilitator & Timer E2E",
      allowServerSync: true,
      deckSize: "24",
    });

    // Open player 1 in parallel browser context
    const playerCtx = await browser.newContext();
    const playerPage = await playerCtx.newPage();
    const playerErrors = trackRuntimeErrors(playerPage);

    try {
      await playerPage.goto(playerLinks[0].href);
      await expect(playerPage.locator("#view-player")).toBeVisible();

      // 1. Live timer sync from facilitator to player
      await page.click("#timer-display");
      await page.click("#btn-custom-timer");
      await expect(page.locator("#timer-custom-modal-overlay")).toBeVisible();
      await page.fill("#custom-timer-mins", "2");
      await page.fill("#custom-timer-secs", "0");
      await page.click('[data-action="custom-timer-apply"][data-arg="true"]');
      await expect(page.locator("#timer-custom-modal-overlay")).toBeHidden();
      await expect
        .poll(async () => page.locator("#timer-display-text").innerText(), { timeout: 6_000 })
        .toMatch(/^01:[45]\d$/);

      await playerPage.click("#timer-display");
      await expect(playerPage.locator("#timer-controls-buttons")).toBeHidden();
      await expect(playerPage.locator("#timer-player-notice")).toBeVisible();
      await playerPage.evaluate(() => window.timer?.syncWithServer?.());
      await expect
        .poll(async () => playerPage.locator("#timer-display-text").innerText(), { timeout: 6_000 })
        .toMatch(/^01:[345]\d$/);

      await page.click("#timer-display");
      await page.click("#btn-timer-toggle");
      await page.click('[data-action="reset-workshop-timer"][data-arg="10"]');
      await expect(page.locator("#timer-display-text")).toHaveText("10:00");

      // Close facilitator timer dropdown before interacting with register
      await page.keyboard.press("Escape");

      // 2. Master Threat Register: custom threat, quick note (P1/@CISO), Handled toggle, filters & reload persistence
      await page.click("#btn-add-custom-threat-fac");
      await expect(page.locator("#custom-threat-modal-overlay")).toBeVisible();
      await page.fill("#custom-threat-title", "Facilitator Board Risk");
      await page.click('#custom-threat-form [type="submit"]');
      await expect(page.locator("#custom-threat-modal-overlay")).toBeHidden();
      await expect(page.locator("#fac-master-threats-container")).toContainText("Facilitator Board Risk");

      const firstThreatRow = page.locator("#fac-master-threats-container .facilitator-threat-card").first();
      const targetCid = await firstThreatRow.getAttribute("data-card-id");
      await firstThreatRow.locator(".fac-quick-note-priority").selectOption("P1");
      await firstThreatRow.locator(".fac-quick-note-owner").fill("CISO");
      await firstThreatRow.locator(".fac-quick-note-input").fill("Board escalation required");
      await firstThreatRow.locator('[data-action="submit-facilitator-quick-note"]').click();
      await expect(firstThreatRow).toContainText("Board escalation required");
      await expect(firstThreatRow).toContainText("@CISO");

      await firstThreatRow.locator('[data-action="facilitator-toggle-master-handled"]').click();
      await expect(
        page.locator(`#fac-master-threats-container .facilitator-threat-card[data-card-id="${targetCid}"]`)
      ).toHaveClass(/is-handled/);

      const allCountBefore = await page.locator("#fac-master-threats-container .facilitator-threat-card").count();
      await page.click('[data-action="facilitator-filter-bucket"][data-arg="UNASSIGNED"]');
      const unassignedCount = await page.locator("#fac-master-threats-container .facilitator-threat-card").count();
      expect(unassignedCount).toBeLessThanOrEqual(allCountBefore);
      await page.click('[data-action="facilitator-filter-bucket"][data-arg="ALL"]');
      await expect(page.locator("#fac-master-threats-container .facilitator-threat-card")).toHaveCount(allCountBefore);
      await page.fill("#fac-threat-search-input", "Board escalation");
      await expect(page.locator("#fac-threat-search-clear-btn")).toBeVisible();
      await page.click("#fac-threat-search-clear-btn");
      await expect(page.locator("#fac-threat-search-input")).toHaveValue("");

      // Reload & verify server persistence of master_state
      await page.reload();
      await expect(page.locator("#view-facilitator")).toBeVisible();
      await expect(page.locator("#fac-master-threats-container")).toContainText("Facilitator Board Risk");
      await expect(page.locator("#fac-master-threats-container")).toContainText("Board escalation required");

      // Delete facilitator note
      await page.locator('#fac-master-threats-container [data-action="delete-master-note"]').first().click();
      await expect(page.locator("#fac-master-threats-container")).not.toContainText("Board escalation required");

      // 3. Link masking, copy buttons & Master JSON token redaction
      const facLinkInput = page.locator("input.facilitator-link-input").first();
      await expect(facLinkInput).toHaveValue(/••••/);

      await page.click('[data-action="copy-teams-slack-invite"]');
      await expect(page.locator("#toast-container .toast-success").first()).toBeVisible();
      await page.locator('[data-action="copy-player-link"]').first().click();
      const copied = await page.evaluate(() => window.__copiedClipboardTexts);
      expect(copied.some((t) => t.includes("#player:"))).toBe(true);

      await page.click("#btn-fac-export-menu");
      const [masterJsonDl] = await Promise.all([
        page.waitForEvent("download"),
        page.click('#fac-export-dropdown-menu [data-action="export-facilitator-json"]'),
      ]);
      const masterJson = JSON.parse(await readDownloadText(masterJsonDl));
      expect(masterJson.schema_version).toBe("1.0");
      expect(masterJson.master_token).toBeUndefined();
      const serialized = JSON.stringify(masterJson);
      expect(serialized).not.toContain(playerLinks[0].href.split(":")[2]);

      // 4. Showcase deep controls: open specific card, prompts toggle, bucket filter, keyboard nav, note CRUD
      await page.locator('#fac-master-threats-container [data-action="showcase-card"]').first().click();
      await expect(page.locator("#showcase-modal-overlay")).toBeVisible();

      await page.click("#showcase-prompts-toggle-btn");
      await expect(page.locator("#showcase-modal-overlay .facilitator-prompts-box")).toBeHidden();
      await page.click("#showcase-prompts-toggle-btn");
      await expect(page.locator("#showcase-modal-overlay .facilitator-prompts-box")).toBeVisible();

      await page.selectOption("#showcase-bucket-filter-select", "UNASSIGNED");
      await page.selectOption("#showcase-bucket-filter-select", "ALL");
      await page.locator("#showcase-card-container").click();

      const counterBefore = await page.locator("#showcase-counter").innerText();
      await page.keyboard.press("ArrowRight");
      await expect(page.locator("#showcase-counter")).not.toHaveText(counterBefore);
      await page.keyboard.press("ArrowLeft");
      await expect(page.locator("#showcase-counter")).toHaveText(counterBefore);
      const handledBadge = page.locator("#showcase-card-container .card-handled-badge");
      const wasHandled = await handledBadge.isVisible();
      await page.keyboard.press("Space");
      await (wasHandled ? expect(handledBadge).toBeHidden() : expect(handledBadge).toBeVisible());
      await page.keyboard.press("Space");
      await (wasHandled ? expect(handledBadge).toBeVisible() : expect(handledBadge).toBeHidden());

      await page.fill("#showcase-new-note-input", "Showcase action item");
      await page.selectOption("#showcase-new-note-priority", "P1");
      await page.fill("#showcase-new-note-owner", "Lead");
      await page.click('#showcase-modal-overlay [data-action="submit-showcase-note"]');
      await expect(page.locator("#showcase-modal-overlay")).toContainText("Showcase action item");
      await expect(page.locator("#showcase-modal-overlay .note-priority-badge.priority-p1")).toBeVisible();
      await page.locator('#showcase-modal-overlay [data-change-action="update-showcase-note-priority"]').first().selectOption("P2");
      await expect(page.locator("#showcase-modal-overlay .note-priority-badge.priority-p2")).toBeVisible();
      await page.locator('#showcase-modal-overlay [data-action="delete-showcase-note"]').first().click();
      await expect(page.locator("#showcase-modal-overlay")).not.toContainText("Showcase action item");

      await page.keyboard.press("Escape");
      if (await page.locator("#showcase-modal-overlay").isVisible()) {
        await page.keyboard.press("Escape");
      }
      await expect(page.locator("#showcase-modal-overlay")).toBeHidden();

      expect(playerErrors).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await playerCtx.close();
    }
  });

  test("Auth, routing & session-resume edge cases (401/404 unlock, cancel, #merge guard, /game/<id>, invalid player token)", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page, { ignoreStatuses: [401, 404] });

    // 1. Direct /#merge in empty session redirects to #view-home with info toast
    await page.goto("/#merge");
    await expect(page.locator("#view-home")).toBeVisible();
    await expect(page.locator("#toast-container .toast-info").first()).toBeVisible();

    // 2. Invalid player link redirects to #view-home with error toast and clears session credentials
    await page.goto(`/#player:game_nonexistent123:invalidtoken:${"a".repeat(64)}`);
    await expect(page.locator("#view-home")).toBeVisible();
    await expect(page.locator("#toast-container .toast-error").first()).toBeVisible();
    await expect(page.locator("#hero-resume-container")).toBeHidden();
    const storedCreds = await page.evaluate(() => ({
      token: sessionStorage.getItem("player_token_game_nonexistent123"),
      e2eeKey: sessionStorage.getItem("cutover_e2ee_key_game_nonexistent123"),
      lastHash: sessionStorage.getItem("last_active_player_hash"),
    }));
    expect(storedCreds).toEqual({ token: null, e2eeKey: null, lastHash: null });

    // 3. Create workshop, capture credentials, lock facilitator
    const { gameId, password } = await createWorkshopViaWizard(page, {
      gameName: "Auth & Routing E2E",
      allowServerSync: true,
      deckSize: "custom",
      customDeckSize: 12,
    });

    await page.click("#btn-fac-more-menu");
    await page.click('#fac-more-dropdown-menu [data-action="lock-facilitator"]');
    await expect(page.locator("#view-home")).toBeVisible();

    // 4. Unlock modal: wrong password (401), nonexistent game (404), cancel, then valid unlock
    await page.click('[data-action="open-unlock-modal"]');
    await expect(page.locator("#unlock-modal-overlay")).toBeVisible();

    await page.fill("#unlock-game-id-input", gameId);
    await page.fill("#unlock-password-input", "WrongPass999!");
    await page.click('#unlock-modal-overlay [type="submit"]');
    await expect(page.locator("#toast-container .toast-error").first()).toBeVisible();
    await expect(page.locator("#unlock-password-input")).toHaveValue("");
    await expect(page.locator("#unlock-modal-overlay")).toBeVisible();

    await page.fill("#unlock-game-id-input", "game_nonexistent123");
    await page.fill("#unlock-password-input", password);
    await page.click('#unlock-modal-overlay [type="submit"]');
    await expect(page.locator("#toast-container .toast-error").first()).toBeVisible();

    await page.click('#unlock-modal-overlay [data-action="close-modal"]');
    await expect(page.locator("#unlock-modal-overlay")).toBeHidden();
    await expect(page.locator("#view-home")).toBeVisible();

    await page.click('[data-action="open-unlock-modal"]');
    await page.fill("#unlock-game-id-input", gameId);
    await page.fill("#unlock-password-input", password);
    await page.click('#unlock-modal-overlay [type="submit"]');
    await expect(page.locator("#view-facilitator")).toBeVisible();

    // 5. #home shows #hero-resume-container & #hero-resume-btn -> resumes facilitator
    await page.goto("/#home");
    await expect(page.locator("#view-home")).toBeVisible();
    await expect(page.locator("#hero-resume-container")).toBeVisible();
    await page.click("#hero-resume-btn");
    await expect(page.locator("#view-facilitator")).toBeVisible();

    // 6. Direct /game/<gameId> route loads facilitator view
    await page.goto(`/game/${gameId}`);
    await expect(page.locator("#view-facilitator")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("Offline Merge full workflow: filters, custom ID collision remapping, exports, Showcase, file removal, reset & back navigation", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    await createWorkshopViaWizard(page, {
      gameName: "Offline Merge E2E",
      allowServerSync: false,
      deckSize: "custom",
      customDeckSize: 12,
    });

    await page.click("#nav-btn-merge");
    await expect(page.locator("#view-merge")).toBeVisible();

    // 1. Invalid .txt and structurally invalid .json keep #standalone-merged-results hidden
    await page.setInputFiles("#merge-file-input", {
      name: "not-json.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("hello world", "utf8"),
    });
    await expect(page.locator("#standalone-merged-results")).toBeHidden();

    await page.setInputFiles("#merge-file-input", {
      name: "invalid-empty.json",
      mimeType: "application/json",
      buffer: Buffer.from("{}", "utf8"),
    });
    await expect(page.locator("#standalone-merged-results")).toBeHidden();

    // 2. Import 2 player JSON packages with conflict on card #2, colliding custom card ID 501, and P1/@Ops note
    const pkgAlice = {
      schema_version: "1.0",
      player_name: "Alice",
      player_id: "p_alice",
      group_name: "Merge Team",
      bucket_defs: [
        { id: "testing", name: "Requires Testing" },
        { id: "accepted", name: "Risk Accepted" },
      ],
      triage: {
        "Requires Testing": [
          {
            id: 2,
            title: "The Runaway Historical Import",
            category: "Migration & Cutover Chaos",
            bucket_id: "testing",
            bucket_name: "Requires Testing",
            handled: true,
            notes: [{ id: "n1", text: "Alice merge action item", priority: "P1", owner: "Ops", ts: 1700000000000 }],
          },
          {
            id: 501,
            title: "Alice Custom 501",
            category: "Custom",
            bucket_id: "testing",
            bucket_name: "Requires Testing",
            is_custom: true,
          },
        ],
      },
      cards: [{ id: 501, is_custom: true, category: "Custom", title: "Alice Custom 501", description: "Custom threat A" }],
    };
    const pkgBob = {
      schema_version: "1.0",
      player_name: "Bob",
      player_id: "p_bob",
      group_name: "Merge Team",
      bucket_defs: [
        { id: "testing", name: "Requires Testing" },
        { id: "accepted", name: "Risk Accepted" },
      ],
      triage: {
        "Risk Accepted": [
          {
            id: 2,
            title: "The Runaway Historical Import",
            category: "Migration & Cutover Chaos",
            bucket_id: "accepted",
            bucket_name: "Risk Accepted",
          },
          {
            id: 501,
            title: "Bob Custom 501",
            category: "Custom",
            bucket_id: "accepted",
            bucket_name: "Risk Accepted",
            is_custom: true,
          },
        ],
      },
      cards: [{ id: 501, is_custom: true, category: "Custom", title: "Bob Custom 501", description: "Custom threat B" }],
    };

    await page.setInputFiles("#merge-file-input", [
      { name: "alice.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(pkgAlice), "utf8") },
      { name: "bob.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(pkgBob), "utf8") },
    ]);

    await expect(page.locator("#standalone-merged-results")).toBeVisible();
    await expect(page.locator("#standalone-merged-results")).toContainText("Alice Custom 501");
    await expect(page.locator("#standalone-merged-results")).toContainText("Bob Custom 501");
    await expect(page.locator("#standalone-merged-results")).toContainText("#502");

    // 3. Filters (CONFLICTS, HANDLED, OPEN, ALL) + search + clear
    await page.click('#standalone-merged-results [data-action="merge-filter-status"][data-arg="CONFLICTS"]');
    const conflictCount = await page.locator("#standalone-merged-results .merged-threat-card").count();
    expect(conflictCount).toBeGreaterThanOrEqual(1);

    await page.click('#standalone-merged-results [data-action="merge-filter-status"][data-arg="HANDLED"]');
    await expect(page.locator("#standalone-merged-results .merged-threat-card")).toHaveCount(0);
    await page.click('#standalone-merged-results [data-action="merge-filter-status"][data-arg="OPEN"]');
    await expect(page.locator("#standalone-merged-results .merged-threat-card")).toHaveCount(3);
    await page.click('#standalone-merged-results [data-action="merge-filter-status"][data-arg="ALL"]');
    await expect(page.locator("#standalone-merged-results .merged-threat-card")).toHaveCount(3);

    await page.fill("#merge-threat-search-input", "Bob Custom 501");
    await expect(page.locator("#standalone-merged-results .merged-threat-card")).toHaveCount(1);
    await page.fill("#merge-threat-search-input", "");

    // 4. Master handled toggle, card modal inspection, Showcase & Merge custom threat
    const firstMergedCard = page.locator("#standalone-merged-results .merged-threat-card").first();
    await firstMergedCard.locator('[data-action="facilitator-toggle-master-handled"]').click();
    await expect(firstMergedCard).toHaveClass(/is-handled/);

    await firstMergedCard.locator(".merged-threat-title-btn").click();
    await expect(page.locator("#card-modal-overlay")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#card-modal-overlay")).toBeHidden();

    await firstMergedCard.locator('[data-action="showcase-card"]').click();
    await expect(page.locator("#showcase-modal-overlay")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#showcase-modal-overlay")).toBeHidden();

    await page.click('#standalone-merged-results [data-action="open-custom-threat-modal"][data-arg="merge"]');
    await expect(page.locator("#custom-threat-modal-overlay")).toBeVisible();
    await page.fill("#custom-threat-title", "Merged Workshop Risk");
    await page.click('#custom-threat-form [type="submit"]');
    await expect(page.locator("#standalone-merged-results")).toContainText("Merged Workshop Risk");

    // 5. Facilitator name update + Merged Markdown & JSON exports
    await page.fill("#merge-fac-name-input", "Merge Lead Architect");
    await page.locator("#merge-fac-name-input").blur();

    const [mergedMdDl] = await Promise.all([
      page.waitForEvent("download"),
      page.click('#standalone-merged-results [data-action="export-merged-markdown"]'),
    ]);
    const mergedMd = await readDownloadText(mergedMdDl);
    assertNoMissingTranslations(mergedMd);
    expect(mergedMd).toContain("Merge Lead Architect");
    expect(mergedMd).toContain("P1");
    expect(mergedMd).toContain("Ops");

    const [mergedJsonDl] = await Promise.all([
      page.waitForEvent("download"),
      page.click('#standalone-merged-results [data-action="export-merged-json"]'),
    ]);
    const mergedJson = JSON.parse(await readDownloadText(mergedJsonDl));
    expect(mergedJson.schema_version).toBe("1.0");

    // 6. Remove 2nd imported file -> conflicts drop to 0 (CONFLICTS filter button disappears)
    await page.locator(".imported-file-remove-btn").nth(1).click();
    await expect(page.locator("#standalone-merged-results")).not.toContainText("Bob Custom 501");
    await expect(page.locator('#standalone-merged-results [data-action="merge-filter-status"][data-arg="CONFLICTS"]')).toHaveCount(0);

    // 7. Reset merge -> results hidden; Back button -> returns to facilitator
    await page.click('#standalone-merged-results [data-action="prompt-reset-triage"][data-arg="merge"]');
    await expect(page.locator("#confirm-reset-modal-overlay")).toBeVisible();
    await page.click('#confirm-reset-modal-overlay [data-action="confirm-reset-triage"]');
    await expect(page.locator("#confirm-reset-modal-overlay")).toBeHidden();
    await expect(page.locator("#standalone-merged-results")).toBeHidden();

    await page.click("#btn-merge-back");
    await expect(page.locator("#view-facilitator")).toBeVisible();

    expect(errors).toEqual([]);
  });
});
