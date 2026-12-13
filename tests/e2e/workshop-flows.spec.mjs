import { test, expect } from "@playwright/test";
import {
  assertCleanLayout,
  assertImagesLoaded,
  assertNoMissingTranslations,
  assertTriageWheelGeometry,
  createWorkshopViaWizard,
  readDownloadText,
  trackRuntimeErrors,
  waitForPlayerSyncSaved,
} from "./helpers.mjs";

test.describe("Cutover End-to-End UI, Layout & Functional Suite", () => {
  test("Home, i18n EN/LA, theme switching, guide/shortcuts & privacy modals, and layout checks", async ({ page }) => {
    const errors = trackRuntimeErrors(page);
    await page.goto("/");
    await expect(page.locator("#view-home")).toBeVisible();
    await assertCleanLayout(page, "Home View (EN, Dark)");
    await assertImagesLoaded(page, "#view-home img, .navbar img");

    // Dynamic language switch across all configured languages (e.g. en and la)
    const langButtons = page.locator('#lang-switch [data-action="set-lang"]');
    const langCount = await langButtons.count();
    expect(langCount).toBeGreaterThanOrEqual(2);
    const langs = [];
    for (let i = 0; i < langCount; i++) {
      const code = await langButtons.nth(i).getAttribute("data-arg");
      if (code) langs.push(code);
    }
    for (const code of [...langs, langs[0]]) {
      await page.click(`#lang-switch [data-action="set-lang"][data-arg="${code}"]`);
      await expect(page.locator("html")).toHaveAttribute("lang", code);
      const visibleText = await page.locator("body").innerText();
      assertNoMissingTranslations(visibleText);
    }
    await page.click('#lang-switch [data-action="set-lang"][data-arg="en"]');
    await expect(page.locator("#btn-hero-create")).toContainText(/Create|Workshop/i);
    await assertCleanLayout(page, "Home View (EN)");

    await page.click('#lang-switch [data-action="set-lang"][data-arg="la"]');
    await expect(page.locator("html")).toHaveAttribute("lang", "la");
    await page.click('#lang-switch [data-action="set-lang"][data-arg="en"]');
    await expect(page.locator("html")).toHaveAttribute("lang", "en");

    // Theme switching Light -> Dark
    await page.click("#theme-btn-light");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await assertCleanLayout(page, "Home View (Light theme)");

    await page.click("#theme-btn-dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // Guide & Shortcuts Modal
    await page.click("#nav-btn-guide");
    await expect(page.locator("#guide-modal-overlay")).toBeVisible();
    await assertCleanLayout(page, "Guide & Shortcuts Modal");
    await page.keyboard.press("Escape");
    await expect(page.locator("#guide-modal-overlay")).not.toBeVisible();

    // Privacy Modal from Footer
    await page.click('.app-footer [data-action="open-privacy-modal"]');
    await expect(page.locator("#privacy-modal-overlay")).toBeVisible();
    await assertCleanLayout(page, "Privacy Modal");
    await page.click("#privacy-modal-overlay .modal-close-btn");
    await expect(page.locator("#privacy-modal-overlay")).not.toBeVisible();

    expect(errors).toEqual([]);
  });

  test("Wizard customization: profiles, presets, custom buckets/categories/groups, validation & layout", async ({ page }) => {
    const errors = trackRuntimeErrors(page);
    await page.goto("/#create");
    await expect(page.locator("#view-create")).toBeVisible();

    // Apply Quick 45 min workshop profile
    await page.click('[data-profile="quick_45"]');
    await expect(page.locator('.deck-size-option[data-deck-size="24"]')).toHaveClass(/selected/);

    // Switch deck preset card (e.g. second preset)
    const presetCards = page.locator("#wizard-preset-deck-selector .deck-preset-card");
    const presetCount = await presetCards.count();
    expect(presetCount).toBeGreaterThanOrEqual(2);
    await presetCards.nth(1).click();
    await expect(presetCards.nth(1)).toHaveClass(/selected/);

    // Switch to Custom Deck and verify missing-language warning & zero-supported-language error
    const customPresetCard = page.locator('#wizard-preset-deck-selector .deck-preset-card[data-preset-id="custom"]');
    await expect(customPresetCard).toBeVisible();
    await customPresetCard.click();
    await expect(page.locator("#wizard-custom-deck-box")).toBeVisible();

    const partialDeck = [
      {
        id: "W-01",
        category: "Cloud Security",
        title: { en: "Partial Language Threat" },
        description: { en: "Only English translation provided so the wizard warns about a missing secondary language." },
      },
    ];
    await page.setInputFiles("#custom-deck-file-input", {
      name: "partial_en_only.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(partialDeck), "utf8"),
    });
    await expect(page.locator("#wizard-deck-lang-banner")).toBeVisible();
    await expect(page.locator("#wizard-deck-lang-banner")).toHaveClass(/is-warning/);

    const unsupportedDeck = [
      {
        id: "ERR-01",
        category: "Cloud Security",
        title: { zz: "Unsupported Only" },
        description: { zz: "Contains zero supported UI languages and must be rejected." },
      },
    ];
    await page.setInputFiles("#custom-deck-file-input", {
      name: "unsupported_zz.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(unsupportedDeck), "utf8"),
    });
    await expect(page.locator("#wizard-deck-lang-banner")).toBeVisible();
    await expect(page.locator("#wizard-deck-lang-banner")).toHaveClass(/is-error/);

    // Switch back to core deck and select custom deck size
    await presetCards.nth(0).click();
    await page.click('.deck-size-option[data-deck-size="custom"]');
    await expect(page.locator("#custom-deck-size-input-wrapper")).toBeVisible();
    await page.fill("#custom-deck-size-val", "20");

    // Open Advanced Accordion and add custom bucket & category
    await page.click(".wizard-advanced-summary");
    const initialBuckets = await page.locator("#wizard-buckets-list .wizard-bucket-row").count();
    await page.click('[data-action="add-bucket"]');
    await expect(page.locator("#wizard-buckets-list .wizard-bucket-row")).toHaveCount(initialBuckets + 1);

    const initialCats = await page.locator("#wizard-categories-list .wizard-item-row").count();
    await page.click('[data-action="add-category"]');
    await expect(page.locator("#wizard-categories-list .wizard-item-row")).toHaveCount(initialCats + 1);

    // Add a group & a player inside group 0
    const initialGroups = await page.locator("#wizard-groups-container .group-card").count();
    await page.click('[data-action="add-group"]');
    await expect(page.locator("#wizard-groups-container .group-card")).toHaveCount(initialGroups + 1);

    const group0Players = page.locator("#wizard-groups-container .group-card").first().locator('[data-player-input], input[type="text"]');
    const beforePlayers = await group0Players.count();
    await page.locator("#wizard-groups-container .group-card").first().locator('[data-action="add-player"]').click();
    const afterPlayers = await group0Players.count();
    expect(afterPlayers).toBe(beforePlayers + 1);

    // Group categories & forced cards are collapsed by default in <details> and expand cleanly
    const firstGroupDetails = page.locator("#wizard-groups-container .wizard-group-advanced-details").first();
    await expect(firstGroupDetails).not.toHaveAttribute("open", "");
    await firstGroupDetails.locator(".wizard-group-advanced-summary").click();
    await expect(firstGroupDetails).toHaveAttribute("open", "");
    await expect(firstGroupDetails.locator(".category-grid")).toBeVisible();

    // Inline validation marks empty workshop name with aria-invalid="true" and persistent error
    await page.fill("#wizard-game-name", "");
    await page.locator("#wizard-game-name").blur();
    await expect(page.locator("#wizard-game-name")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#wizard-game-name-error")).toBeVisible();
    await page.fill("#wizard-game-name", "Recovered Workshop Name");
    await expect(page.locator("#wizard-game-name")).toHaveAttribute("aria-invalid", "false");
    await expect(page.locator("#wizard-game-name-error")).toBeHidden();

    await assertCleanLayout(page, "Wizard with Expanded Advanced Settings & Extra Group");

    // Remove the newly added bucket so we restore standard 5 buckets
    await page.locator("#wizard-buckets-list .wizard-bucket-row").last().locator('[data-action="remove-bucket"]').click();
    await expect(page.locator("#wizard-buckets-list .wizard-bucket-row")).toHaveCount(initialBuckets);

    expect(errors).toEqual([]);
  });

  test("Player Workspace & Radial Triage Wheel: wheel geometry, drag/keyboard move, filters, card modal notes, custom threat, timer & export", async ({ page }) => {
    const errors = trackRuntimeErrors(page);
    await page.addInitScript(() => localStorage.setItem("cutover_lang", "la"));

    // Create a live workshop with server sync enabled so E2EE client encryption + sync also get exercised
    const { gameId, playerLinks } = await createWorkshopViaWizard(page, {
      gameName: "Player & Wheel E2E Workshop",
      allowServerSync: true,
    });

    const linkHash = new URL(playerLinks[0].href, "http://127.0.0.1").hash;
    const [, linkGameId, linkToken, linkSubkey] = linkHash.split(":");
    expect(linkGameId).toBe(gameId);
    expect(linkToken).toBeTruthy();
    expect(linkSubkey).toMatch(/^[0-9a-f]{64}$/i);

    // Open the first player invite link in the same browser context
    await page.goto(playerLinks[0].href);
    await expect(page.locator("#view-player")).toBeVisible();
    await expect(page.locator("#player-hand-grid .playing-card").first()).toBeVisible();

    // URL fragment scrubbing check: token & E2EE key must be scrubbed from address bar and kept in sessionStorage
    await expect.poll(() => new URL(page.url()).hash).toBe(`#player:${gameId}`);
    const storedSecrets = await page.evaluate((gId) => ({
      token: sessionStorage.getItem(`player_token_${gId}`),
      e2ee: sessionStorage.getItem(`cutover_e2ee_key_${gId}`),
    }), gameId);
    expect(storedSecrets.token).toBe(linkToken);
    expect(storedSecrets.e2ee).toBe(linkSubkey);

    await assertImagesLoaded(page, "#player-hand-grid .card-art-frame img, #player-avatar-badge img");
    await assertCleanLayout(page, "Player Workspace (Visual Cards)");

    // Check hand count > 0
    const initialHandCount = await page.locator("#player-hand-grid .playing-card").count();
    expect(initialHandCount).toBeGreaterThan(0);

    const firstCard = page.locator("#player-hand-grid .playing-card").first();
    const firstCardId = await firstCard.getAttribute("data-card-id");
    expect(firstCardId).toBeTruthy();

    // 1. Open Radial Triage Wheel via keyboard ('w')
    await firstCard.focus();
    await page.keyboard.press("w");
    await assertTriageWheelGeometry(page, 5);
    await assertCleanLayout(page, "Player Workspace with Radial Triage Wheel Open");

    // 2. Click node #1 on the Radial Triage Wheel -> should move card to bucket 0 and close wheel
    await page.locator("#triage-wheel-board .triage-wheel-node").first().click();
    await expect(page.locator("#triage-drag-dock.active")).toHaveCount(0);
    await expect(page.locator("#player-buckets-board .bucket-column").first().locator(`.playing-card[data-card-id="${firstCardId}"]`)).toBeVisible();
    await expect(page.locator("#player-hand-grid .playing-card")).toHaveCount(initialHandCount - 1);

    // 3. Re-open Radial Triage Wheel for the moved card and test Center Hub ("Keep in hand") click
    const movedCard = page.locator(`.playing-card[data-card-id="${firstCardId}"]`);
    await movedCard.focus();
    await page.keyboard.press("w");
    await assertTriageWheelGeometry(page, 5);
    await page.locator("#triage-wheel-board .triage-wheel-center").click();
    await expect(page.locator("#triage-drag-dock.active")).toHaveCount(0);
    await expect(page.locator("#player-hand-grid .playing-card")).toHaveCount(initialHandCount);

    // 4. Open Wheel in Light Theme too and close with Close Button
    await page.click("#theme-btn-light");
    await page.locator("#player-hand-grid .playing-card").first().focus();
    await page.keyboard.press("w");
    await assertTriageWheelGeometry(page, 5);
    await page.click(".triage-wheel-close-btn");
    await expect(page.locator("#triage-drag-dock.active")).toHaveCount(0);
    await page.click("#theme-btn-dark");

    // 5. Move card via Quick-Move dropdown & mark Handled
    const secondCard = page.locator("#player-hand-grid .playing-card").first();
    const secondCardId = await secondCard.getAttribute("data-card-id");
    const firstBucketOpt = await secondCard.locator(".card-quick-move option").nth(1).getAttribute("value");
    await secondCard.locator(".card-quick-move").selectOption(firstBucketOpt);
    await expect(page.locator("#player-buckets-board .bucket-column").first().locator(`.playing-card[data-card-id="${secondCardId}"]`)).toBeVisible();

    // Mark handled toggle
    const bucketCard = page.locator(`#player-buckets-board .playing-card[data-card-id="${secondCardId}"]`);
    await bucketCard.locator(".btn-handled-toggle").click();
    await expect(bucketCard).toHaveClass(/is-handled/);
    await expect(page.locator("#handled-progress-count")).toContainText("1 /");

    // 6. Test Compact Density view & Filter toolbar
    await page.click("#density-btn-compact");
    await expect(page.locator(".player-workspace")).toHaveClass(/is-compact-density/);
    await assertCleanLayout(page, "Player Workspace (Compact Density)");
    await page.click("#density-btn-cards");

    await page.fill("#card-search-input", String(secondCardId));
    await expect(page.locator("#filter-clear-btn")).toBeVisible();
    await expect(page.locator(`#view-player .playing-card[data-card-id="${secondCardId}"]:not(.card-filtered-out)`)).toBeVisible();
    expect(await page.locator("#view-player .playing-card.card-filtered-out").count()).toBeGreaterThan(0);
    await page.click("#filter-clear-btn");
    await expect(page.locator("#view-player .playing-card.card-filtered-out")).toHaveCount(0);

    // 7. Open Card Inspection Modal by clicking the card itself + Add Note + Toggle Bucket + Navigate Next
    await bucketCard.locator(".card-body-text").click();
    await expect(page.locator("#card-modal-overlay")).toBeVisible();
    await assertCleanLayout(page, "Card Inspection Modal");

    const noteText = "E2E test mitigation note with priority";
    await page.fill("#modal-new-note-input", noteText);
    const ownerInput = page.locator("#modal-new-note-owner");
    await expect(ownerInput).toBeVisible();
    await ownerInput.fill("CISO Team");
    await page.click('#card-modal-notes-sidebar [data-action="submit-new-note"]');
    await expect(page.locator("#card-modal-notes-sidebar")).toContainText(noteText);
    // First Escape blurs note input if focused; second Escape closes modal
    await page.keyboard.press("Escape");
    if (await page.locator("#card-modal-overlay").isVisible()) {
      await page.keyboard.press("Escape");
    }
    await expect(page.locator("#card-modal-overlay")).not.toBeVisible();

    // 8. Global Card Lookup Modal (Ctrl+K / button trigger)
    await page.click(".global-lookup-trigger-btn");
    await expect(page.locator("#global-lookup-modal-overlay")).toBeVisible();
    await page.fill("#global-card-search-input", "1");
    await expect(page.locator("#global-card-search-results .global-lookup-item").first()).toBeVisible();
    await assertCleanLayout(page, "Global Card Lookup Modal");
    await page.keyboard.press("Escape");

    // 9. Create Custom Threat Card
    await page.click('#view-player [data-action="open-custom-threat-modal"]');
    await expect(page.locator("#custom-threat-modal-overlay")).toBeVisible();
    await page.fill("#custom-threat-title", "E2E Custom Supply Chain Risk");
    await page.fill("#custom-threat-desc", "Custom threat added during E2E Playwright test run.");
    await assertCleanLayout(page, "Custom Threat Modal");
    await page.click('#custom-threat-form button[type="submit"]');
    await expect(page.locator("#custom-threat-modal-overlay")).not.toBeVisible();
    await expect(page.locator("#view-player")).toContainText("E2E Custom Supply Chain Risk");

    // 10. Avatar Picker Modal + persistence verification
    await page.click("#player-avatar-badge");
    await expect(page.locator("#avatar-picker-modal-overlay")).toBeVisible();
    await assertCleanLayout(page, "Avatar Picker Modal");
    const chosenAvatarCard = page.locator("#avatar-picker-modal-overlay .avatar-option-card").nth(1);
    const chosenAvatarId = await chosenAvatarCard.getAttribute("data-avatar-id");
    expect(chosenAvatarId).toBeTruthy();
    await chosenAvatarCard.click();
    await expect(page.locator("#avatar-picker-modal-overlay")).not.toBeVisible();
    await expect(page.locator("#player-avatar-badge img")).toHaveAttribute("src", new RegExp(`/avatars/${chosenAvatarId}\\.webp`));
    await waitForPlayerSyncSaved(page);

    // 11. Export Dropdown & F5 persistence reload check
    await page.click('[data-dropdown-target="export-dropdown-menu"]');
    await expect(page.locator("#export-dropdown-menu")).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.click('#export-dropdown-menu [data-action="export-triage-json"]'),
    ]);
    expect(download.suggestedFilename()).toContain(".json");

    // Reload page and confirm triage card, custom card, and avatar stay intact via session/localStorage + E2EE restore
    await page.reload();
    await expect(page.locator("#view-player")).toBeVisible();
    await expect(page.locator(`#player-buckets-board .playing-card[data-card-id="${secondCardId}"]`)).toBeVisible();
    await expect(page.locator("#player-avatar-badge img")).toHaveAttribute("src", new RegExp(`/avatars/${chosenAvatarId}\\.webp`));
    await expect(page.locator("#view-player")).toContainText("E2E Custom Supply Chain Risk");

    expect(errors).toEqual([]);
  });

  test("Facilitator Dashboard, Master Threat Register, Showcase Presentation Mode & Offline Merge", async ({ page }) => {
    const errors = trackRuntimeErrors(page);

    const { password, rootE2eeKey, playerLinks } = await createWorkshopViaWizard(page, {
      gameName: "Facilitator Showcase & Merge E2E",
      allowServerSync: true,
    });

    // Open Player 1 in a separate browser tab to triage, sync encrypted state, and export JSON
    const playerPage = await page.context().newPage();
    await playerPage.goto(playerLinks[0].href);
    await expect(playerPage.locator("#view-player")).toBeVisible();
    const pCard = playerPage.locator("#player-hand-grid .playing-card").first();
    const pCardId = await pCard.getAttribute("data-card-id");
    const bucketOpt = await pCard.locator(".card-quick-move option").nth(1).getAttribute("value");
    await pCard.locator(".card-quick-move").selectOption(bucketOpt);
    await waitForPlayerSyncSaved(playerPage);

    await playerPage.click('[data-dropdown-target="export-dropdown-menu"]');
    const [download1] = await Promise.all([
      playerPage.waitForEvent("download"),
      playerPage.click('#export-dropdown-menu [data-action="export-triage-json"]'),
    ]);
    const exportJson1 = await readDownloadText(download1);
    await playerPage.close();

    // Back in Facilitator tab: verify lock -> reload -> unlock flow via password modal + E2EE key recovery
    await expect(page.locator("#view-facilitator")).toBeVisible();
    const facUrl = page.url();
    await page.click('#view-facilitator [data-dropdown-target="fac-more-dropdown-menu"]');
    await page.click('[data-action="lock-facilitator"]');
    await expect(page.locator("#view-home")).toBeVisible();
    await page.goto(facUrl);
    await expect(page.locator("#unlock-modal-overlay")).toBeVisible();
    await assertCleanLayout(page, "Facilitator Unlock Modal");
    await page.fill("#unlock-password-input", password);
    await page.click('#unlock-game-form button[type="submit"]');
    await expect(page.locator("#unlock-modal-overlay")).not.toBeVisible();
    await expect(page.locator("#view-facilitator")).toBeVisible();

    // Since lock cleared E2EE keys, recovery banner must appear; restore key and verify decrypted results
    await expect(page.locator("#fac-e2ee-recovery-banner")).toBeVisible();
    await page.fill("#fac-e2ee-key-input", rootE2eeKey);
    await page.click("#btn-apply-fac-e2ee-key");
    await expect(page.locator("#fac-e2ee-recovery-banner")).toBeHidden();

    await assertCleanLayout(page, "Facilitator Dashboard");

    // Workshop Timer Modal (editable in Facilitator view)
    await page.click("#timer-display");
    await page.click("#btn-custom-timer");
    await expect(page.locator("#timer-custom-modal-overlay")).toBeVisible();
    await assertCleanLayout(page, "Custom Timer Modal");
    await page.click('#timer-custom-modal-overlay [data-action="custom-timer-adjust-mins"][data-arg="-5"]');
    await expect(page.locator("#custom-timer-mins")).toHaveValue("10");
    await page.locator("#custom-timer-secs").focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("#custom-timer-secs")).toHaveValue("59");
    await page.click("#timer-custom-modal-overlay .modal-close-btn");
    await expect(page.locator("#timer-custom-modal-overlay")).not.toBeVisible();

    // Verify KPIs, Risk Summary bar segment, and decrypted player placement in Master Threat Register
    await expect(page.locator("#fac-risk-summary-container .risk-summary-bar-track .risk-bar-segment").first()).toBeVisible();
    await expect(page.locator("#fac-master-threats-container")).toBeVisible();
    await expect(
      page.locator(`#fac-master-threats-container .facilitator-threat-card[data-card-id="${pCardId}"] .fac-placement-badge`)
    ).toBeVisible();

    // Update Facilitator Name & Master Threat Register Handled
    await page.fill("#fac-name-input", "Lead Security Architect");
    await page.locator("#fac-name-input").blur();

    const searchInp = page.locator("#fac-threat-search-input");
    await expect(searchInp).toBeVisible();
    await searchInp.fill(String(pCardId));
    const facHandledBtn = page.locator(
      `#fac-master-threats-container [data-action="facilitator-toggle-master-handled"][data-card-id="${pCardId}"]`
    ).first();
    await expect(facHandledBtn).toBeVisible();
    await facHandledBtn.click();

    // Verify Facilitator KPI numbers match exported Markdown Executive Summary (with 0 NO TRANSLATION markers)
    const kpiTriagedText = (await page.locator("#fac-summary-kpis .fac-kpi-card .kpi-value").nth(1).innerText()).trim();
    const triagedMatch = kpiTriagedText.match(/(\d+)\s*\/\s*(\d+)/);
    expect(triagedMatch).toBeTruthy();
    expect(triagedMatch[1]).toBe("1");

    await page.click("#btn-fac-export-menu");
    const [facMdDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.click('#fac-export-dropdown-menu [data-action="export-facilitator-markdown"]'),
    ]);
    const facMdContent = await readDownloadText(facMdDownload);
    assertNoMissingTranslations(facMdContent);
    expect(facMdContent).toContain("1 (4%)");
    const bodyTextInFac = await page.locator("body").innerText();
    assertNoMissingTranslations(bodyTextInFac);

    // Open Showcase Presentation Mode
    await page.click("#nav-btn-showcase");
    await expect(page.locator("#showcase-modal-overlay")).toBeVisible();
    await assertCleanLayout(page, "Showcase Presentation Modal");

    // Navigate showcase slides & add a sticky note in showcase
    const nextShowcaseBtn = page.locator('#showcase-modal-overlay [data-action="showcase-next"]');
    await nextShowcaseBtn.click();
    const scNoteInp = page.locator("#showcase-new-note-input");
    await expect(scNoteInp).toBeVisible();
    await scNoteInp.fill("Showcase discussion outcome");
    await page.locator('#showcase-modal-overlay [data-action="submit-showcase-note"]').click();
    await expect(page.locator("#showcase-notes-container")).toContainText("Showcase discussion outcome");

    // Close showcase (first Escape blurs focused note input if active, second closes modal)
    await page.keyboard.press("Escape");
    if (await page.locator("#showcase-modal-overlay").isVisible()) {
      await page.keyboard.press("Escape");
    }
    await expect(page.locator("#showcase-modal-overlay")).not.toBeVisible();

    // Test Offline Merge & Matrix (#merge) from the active facilitator dashboard
    await page.click("#nav-btn-merge");
    await expect(page.locator("#view-merge")).toBeVisible();
    await assertCleanLayout(page, "Offline Merge Dropzone");

    const rawJson1 = JSON.parse(exportJson1);
    const json2 = structuredClone(rawJson1);
    json2.player_name = "Bob Security";
    json2.player_id = "p_bob_e2e";
    json2.group_name = "Security";
    // Put the same card in a DIFFERENT bucket (with updated bucket_id / bucket_name) to trigger a conflict!
    const allBucketKeys = Object.keys(json2.triage).filter((k) => k !== "unassigned");
    expect(allBucketKeys.length).toBeGreaterThanOrEqual(2);
    const movedEntry = json2.triage[allBucketKeys[0]]?.pop();
    expect(movedEntry).toBeTruthy();
    const destDef = (json2.bucket_defs || [])[1];
    expect(destDef).toBeTruthy();
    movedEntry.bucket_id = destDef.id;
    movedEntry.bucket_name = destDef.name;
    json2.triage[allBucketKeys[1]] = json2.triage[allBucketKeys[1]] || [];
    json2.triage[allBucketKeys[1]].push(movedEntry);

    await page.setInputFiles("#merge-file-input", [
      {
        name: "player1.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(rawJson1), "utf8"),
      },
      {
        name: "player2.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(json2), "utf8"),
      },
    ]);

    await expect(page.locator("#standalone-merged-results")).toBeVisible();
    await expect(page.locator("#merge-risk-summary-container .risk-summary-bar-track .risk-bar-segment").first()).toBeVisible();
    await expect(page.locator("#standalone-merge-matrix")).toContainText(/Conflict/i);
    await assertCleanLayout(page, "Offline Merge Results Matrix");

    // Test adding a facilitator note inside merged threat matrix
    const firstQuickNote = page.locator("#standalone-merge-matrix .merged-quick-note-input").first();
    await firstQuickNote.fill("Final merge resolution");
    await firstQuickNote.press("Enter");
    await expect(page.locator("#standalone-merge-matrix")).toContainText("Final merge resolution");

    expect(errors).toEqual([]);
  });

  test("Compact Laptop Viewport (1280x800): all forms, fields, modals, and Radial Triage Wheel fit without overflow", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const errors = trackRuntimeErrors(page);

    await page.goto("/");
    await assertCleanLayout(page, "1280x800 Home");

    await page.click("#btn-hero-create");
    await assertCleanLayout(page, "1280x800 Create Wizard");

    // Start instant Sandbox Demo on 1280x800 and inspect Player Workspace + Triage Wheel + Card Modal
    await page.goto("/");
    await page.click("#btn-sandbox-demo");
    await expect(page.locator("#view-player")).toBeVisible();
    await assertCleanLayout(page, "1280x800 Player Workspace");

    const card = page.locator("#player-hand-grid .playing-card").first();
    await card.focus();
    await page.keyboard.press("w");
    await assertTriageWheelGeometry(page, 4);
    await assertCleanLayout(page, "1280x800 Triage Wheel Open");
    await page.keyboard.press("Escape");

    await card.locator(".card-body-text").click();
    await expect(page.locator("#card-modal-overlay")).toBeVisible();
    await assertCleanLayout(page, "1280x800 Card Modal");
    await page.keyboard.press("Escape");

    expect(errors).toEqual([]);
  });
});
