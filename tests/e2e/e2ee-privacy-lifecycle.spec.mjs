import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  assertCleanLayout,
  createWorkshopViaWizard,
  trackRuntimeErrors,
  waitForPlayerSyncSaved,
} from "./helpers.mjs";

const E2E_STORAGE_DIR = process.env.E2E_STORAGE_DIR || "/tmp/cutover_e2e_data";

test.describe("E2EE, Zero-Knowledge Privacy & GDPR Lifecycle E2E", () => {
  test("Default Zero-Knowledge mode: zero server sync calls, local persistence & ZK facilitator dashboard", async ({
    page,
    browser,
  }) => {
    const errors = trackRuntimeErrors(page);

    // Verify allow_server_sync is unchecked by default in Create Wizard
    await page.goto("/#create");
    await expect(page.locator("#view-create")).toBeVisible();
    await expect(page.locator("#wizard-allow-server-sync")).not.toBeChecked();
    await expect(page.locator("#wizard-sticky-summary-text")).toContainText(/Local|browser/i);

    const { gameId, playerLinks } = await createWorkshopViaWizard(page, {
      gameName: "Zero-Knowledge E2E Workshop",
      allowServerSync: false,
    });

    // ZK Facilitator dashboard checks
    await expect(page.locator(".fac-kpi-card-privacy")).toBeVisible();
    await expect(page.locator(".fac-kpi-card-privacy")).toContainText("Zero-Knowledge");
    await expect(page.locator("#fac-player-links-list .badge").first()).toBeVisible();
    await expect(page.locator('#fac-summary-kpis [data-action="navigate"][data-arg="#merge"]')).toBeVisible();

    await page.click("#btn-fac-more-menu");
    await expect(page.locator("#btn-copy-fac-recovery-link")).toHaveClass(/is-hidden/);
    await page.keyboard.press("Escape");

    // Open Player 1 in an isolated browser context and assert 0 sync POST requests
    const pCtx = await browser.newContext();
    const pPage = await pCtx.newPage();
    const pErrors = trackRuntimeErrors(pPage);
    let syncPostCount = 0;
    pPage.on("request", (req) => {
      if (req.method() === "POST" && /\/player\/(triage|avatar)/.test(req.url())) {
        syncPostCount += 1;
      }
    });

    try {
      await pPage.goto(playerLinks[0].href);
      await expect(pPage.locator("#view-player")).toBeVisible();
      await expect(pPage.locator("#player-sync-status")).toHaveClass(/sync-status--info/);

      const firstCard = pPage.locator("#player-hand-grid .playing-card").first();
      const firstCardId = await firstCard.getAttribute("data-card-id");
      const firstBucketOpt = await firstCard.locator(".card-quick-move option").nth(1).getAttribute("value");
      await firstCard.locator(".card-quick-move").selectOption(firstBucketOpt);
      await expect(
        pPage.locator(`#player-buckets-board .bucket-column .playing-card[data-card-id="${firstCardId}"]`)
      ).toBeVisible();

      // Add a note in Card Modal
      await pPage.locator(`.playing-card[data-card-id="${firstCardId}"] .card-body-text`).click();
      await expect(pPage.locator("#card-modal-overlay")).toBeVisible();
      await pPage.fill("#modal-new-note-input", "ZK local-only note");
      await pPage.click('#card-modal-notes-sidebar [data-action="submit-new-note"]');
      await expect(pPage.locator("#card-modal-notes-sidebar")).toContainText("ZK local-only note");
      await pPage.keyboard.press("Escape");
      if (await pPage.locator("#card-modal-overlay").isVisible()) {
        await pPage.keyboard.press("Escape");
      }
      await expect(pPage.locator("#card-modal-overlay")).toBeHidden();

      // Change avatar
      await pPage.click("#player-avatar-badge");
      await expect(pPage.locator("#avatar-picker-modal-overlay")).toBeVisible();
      const chosenAvatarCard = pPage.locator("#avatar-picker-modal-overlay .avatar-option-card").nth(2);
      const chosenAvatarId = await chosenAvatarCard.getAttribute("data-avatar-id");
      await chosenAvatarCard.click();
      await expect(pPage.locator("#player-avatar-badge img")).toHaveAttribute(
        "src",
        new RegExp(`/avatars/${chosenAvatarId}\\.webp`)
      );

      expect(syncPostCount).toBe(0);

      // F5 reload preserves card placement, note, and avatar strictly from localStorage
      await pPage.reload();
      await expect(pPage.locator("#view-player")).toBeVisible();
      await expect(
        pPage.locator(`#player-buckets-board .bucket-column .playing-card[data-card-id="${firstCardId}"]`)
      ).toBeVisible();
      await expect(
        pPage.locator(`.playing-card[data-card-id="${firstCardId}"] .card-note-badge`)
      ).toBeVisible();
      await expect(pPage.locator("#player-avatar-badge img")).toHaveAttribute(
        "src",
        new RegExp(`/avatars/${chosenAvatarId}\\.webp`)
      );
      expect(syncPostCount).toBe(0);
      expect(pErrors).toEqual([]);
    } finally {
      await pCtx.close();
    }

    // Confirm server bundle has no plaintext triage for ZK game
    const bundlePath = path.join(E2E_STORAGE_DIR, `${gameId}.json`);
    expect(fs.existsSync(bundlePath)).toBe(true);
    expect(fs.readFileSync(bundlePath, "utf8")).not.toContain("ZK local-only note");

    expect(errors).toEqual([]);
  });

  test("Live multi-player E2EE sync: HKDF subkey isolation, zero-duplicate deal, ciphertext-at-rest & second-device recovery", async ({
    page,
    browser,
  }) => {
    const errors = trackRuntimeErrors(page);

    const { gameId, password, rootE2eeKey, playerLinks } = await createWorkshopViaWizard(page, {
      gameName: "Multi-Player E2EE & HKDF Workshop",
      allowServerSync: true,
      deckSize: "24",
    });

    const hash1 = new URL(playerLinks[0].href, "http://127.0.0.1").hash;
    const hash2 = new URL(playerLinks[1].href, "http://127.0.0.1").hash;
    const subkey1 = hash1.split(":")[3];
    const subkey2 = hash2.split(":")[3];
    expect(subkey1).toMatch(/^[0-9a-f]{64}$/i);
    expect(subkey2).toMatch(/^[0-9a-f]{64}$/i);
    expect(subkey1).not.toBe(subkey2);
    expect(subkey1).not.toBe(rootE2eeKey);
    expect(subkey2).not.toBe(rootE2eeKey);

    const p1Ctx = await browser.newContext();
    const p2Ctx = await browser.newContext();
    const p1Page = await p1Ctx.newPage();
    const p2Page = await p2Ctx.newPage();
    const p1Errors = trackRuntimeErrors(p1Page);
    const p2Errors = trackRuntimeErrors(p2Page);

    let p1CardId = "";
    let p2CardId = "";

    try {
      await p1Page.goto(playerLinks[0].href);
      await p2Page.goto(playerLinks[1].href);
      await expect(p1Page.locator("#view-player")).toBeVisible();
      await expect(p2Page.locator("#view-player")).toBeVisible();

      // Zero-duplicate invariant across dealt hands
      const p1Ids = await p1Page.$$eval("#player-hand-grid .playing-card", (els) =>
        els.map((e) => e.getAttribute("data-card-id"))
      );
      const p2Ids = await p2Page.$$eval("#player-hand-grid .playing-card", (els) =>
        els.map((e) => e.getAttribute("data-card-id"))
      );
      expect(p1Ids.length).toBeGreaterThan(0);
      expect(p2Ids.length).toBeGreaterThan(0);
      const overlap = p1Ids.filter((id) => p2Ids.includes(id));
      expect(overlap).toEqual([]);

      // Player 1 triages c1 -> bucket 0, adds P1/@Alice note, creates custom threat
      p1CardId = p1Ids[0];
      const p1Card = p1Page.locator(`#player-hand-grid .playing-card[data-card-id="${p1CardId}"]`);
      const p1Bucket0 = await p1Card.locator(".card-quick-move option").nth(1).getAttribute("value");
      await p1Card.locator(".card-quick-move").selectOption(p1Bucket0);

      await p1Page.locator(`.playing-card[data-card-id="${p1CardId}"] .card-body-text`).click();
      await expect(p1Page.locator("#card-modal-overlay")).toBeVisible();
      await p1Page.selectOption("#modal-new-note-priority", "P1");
      await p1Page.fill("#modal-new-note-owner", "Alice");
      await p1Page.fill("#modal-new-note-input", "E2EE_SECRET_NOTE_ALPHA");
      await p1Page.click('#card-modal-notes-sidebar [data-action="submit-new-note"]');
      await expect(p1Page.locator("#card-modal-notes-sidebar")).toContainText("E2EE_SECRET_NOTE_ALPHA");
      await p1Page.keyboard.press("Escape");
      if (await p1Page.locator("#card-modal-overlay").isVisible()) {
        await p1Page.keyboard.press("Escape");
      }
      await expect(p1Page.locator("#card-modal-overlay")).toBeHidden();

      await p1Page.click('#view-player [data-action="open-custom-threat-modal"]');
      await p1Page.fill("#custom-threat-title", "E2EE_CUSTOM_THREAT_P1");
      await p1Page.click('#custom-threat-form button[type="submit"]');
      await expect(p1Page.locator("#view-player")).toContainText("E2EE_CUSTOM_THREAT_P1");
      await waitForPlayerSyncSaved(p1Page);

      // Player 2 triages c2 -> bucket 1, adds P2/@Bob note, creates custom threat
      p2CardId = p2Ids[0];
      const p2Card = p2Page.locator(`#player-hand-grid .playing-card[data-card-id="${p2CardId}"]`);
      const p2Bucket1 = await p2Card.locator(".card-quick-move option").nth(2).getAttribute("value");
      await p2Card.locator(".card-quick-move").selectOption(p2Bucket1);

      await p2Page.locator(`.playing-card[data-card-id="${p2CardId}"] .card-body-text`).click();
      await expect(p2Page.locator("#card-modal-overlay")).toBeVisible();
      await p2Page.selectOption("#modal-new-note-priority", "P2");
      await p2Page.fill("#modal-new-note-owner", "Bob");
      await p2Page.fill("#modal-new-note-input", "E2EE_SECRET_NOTE_BETA");
      await p2Page.click('#card-modal-notes-sidebar [data-action="submit-new-note"]');
      await expect(p2Page.locator("#card-modal-notes-sidebar")).toContainText("E2EE_SECRET_NOTE_BETA");
      await p2Page.keyboard.press("Escape");
      if (await p2Page.locator("#card-modal-overlay").isVisible()) {
        await p2Page.keyboard.press("Escape");
      }
      await expect(p2Page.locator("#card-modal-overlay")).toBeHidden();

      await p2Page.click('#view-player [data-action="open-custom-threat-modal"]');
      await p2Page.fill("#custom-threat-title", "E2EE_CUSTOM_THREAT_P2");
      await p2Page.click('#custom-threat-form button[type="submit"]');
      await expect(p2Page.locator("#view-player")).toContainText("E2EE_CUSTOM_THREAT_P2");
      await waitForPlayerSyncSaved(p2Page);

      expect(p1Errors).toEqual([]);
      expect(p2Errors).toEqual([]);
    } finally {
      await p1Ctx.close();
      await p2Ctx.close();
    }

    // Ciphertext-at-rest check on disk
    const bundlePath = path.join(E2E_STORAGE_DIR, `${gameId}.json`);
    const diskContent = fs.readFileSync(bundlePath, "utf8");
    for (const secret of [
      "E2EE_SECRET_NOTE_ALPHA",
      "E2EE_SECRET_NOTE_BETA",
      "E2EE_CUSTOM_THREAT_P1",
      "E2EE_CUSTOM_THREAT_P2",
    ]) {
      expect(diskContent).not.toContain(secret);
    }

    // Original facilitator reloads and decrypts both players' states automatically
    await page.reload();
    await expect(page.locator("#view-facilitator")).toBeVisible();
    await expect(page.locator("#fac-e2ee-recovery-banner")).toBeHidden();
    await expect(page.locator("#fac-summary-kpis .fac-kpi-card .kpi-value").nth(1)).toContainText("2 /");
    await expect(page.locator("#fac-risk-summary-container .risk-bar-segment")).toHaveCount(2);

    const register = page.locator("#fac-master-threats-container");
    await expect(register).toContainText("E2EE_SECRET_NOTE_ALPHA");
    await expect(register).toContainText("E2EE_SECRET_NOTE_BETA");
    await expect(register).toContainText("E2EE_CUSTOM_THREAT_P1");
    await expect(register).toContainText("E2EE_CUSTOM_THREAT_P2");

    // Second-device E2EE recovery flow in fresh context
    const dev2Ctx = await browser.newContext();
    const dev2Page = await dev2Ctx.newPage();
    const dev2Errors = trackRuntimeErrors(dev2Page);
    try {
      await dev2Page.goto(`/#facilitator:${gameId}`);
      await expect(dev2Page.locator("#unlock-modal-overlay")).toBeVisible();
      await dev2Page.fill("#unlock-password-input", password);
      await dev2Page.click('#unlock-game-form button[type="submit"]');
      await expect(dev2Page.locator("#view-facilitator")).toBeVisible();

      await expect(dev2Page.locator("#fac-e2ee-recovery-banner")).toBeVisible();
      await assertCleanLayout(dev2Page, "Facilitator E2EE Recovery Banner");
      await expect(dev2Page.locator("#fac-master-threats-container")).not.toContainText("E2EE_SECRET_NOTE_ALPHA");

      // Wrong 64-hex key
      await dev2Page.fill("#fac-e2ee-key-input", "a".repeat(64));
      await dev2Page.click("#btn-apply-fac-e2ee-key");
      await expect(dev2Page.locator("#toast-container .toast-error").last()).toBeVisible();
      await expect(dev2Page.locator("#fac-e2ee-recovery-banner")).toBeVisible();

      // Wrong game_id in recovery URL
      await dev2Page.fill("#fac-e2ee-key-input", `/#facilitator:game_wrongid:${rootE2eeKey}`);
      await dev2Page.click("#btn-apply-fac-e2ee-key");
      await expect(dev2Page.locator("#toast-container .toast-error").last()).toBeVisible();
      await expect(dev2Page.locator("#fac-e2ee-recovery-banner")).toBeVisible();

      // Valid recovery URL
      await dev2Page.fill("#fac-e2ee-key-input", `/#facilitator:${gameId}:${rootE2eeKey}`);
      await dev2Page.click("#btn-apply-fac-e2ee-key");
      await expect(dev2Page.locator("#fac-e2ee-recovery-banner")).toBeHidden();
      await expect(dev2Page.locator("#fac-master-threats-container")).toContainText("E2EE_SECRET_NOTE_ALPHA");
      await expect(dev2Page.locator("#fac-master-threats-container")).toContainText("E2EE_SECRET_NOTE_BETA");
      await expect(dev2Page.locator("#fac-master-threats-container")).toContainText("E2EE_CUSTOM_THREAT_P1");
      await expect(dev2Page.locator("#fac-master-threats-container")).toContainText("E2EE_CUSTOM_THREAT_P2");
      expect(dev2Errors).toEqual([]);
    } finally {
      await dev2Ctx.close();
    }

    // Third device: direct recovery link scrubs key from URL and decrypts immediately after unlock
    const dev3Ctx = await browser.newContext();
    const dev3Page = await dev3Ctx.newPage();
    const dev3Errors = trackRuntimeErrors(dev3Page);
    try {
      await dev3Page.goto(`/#facilitator:${gameId}:${rootE2eeKey}`);
      await expect(dev3Page.locator("#unlock-modal-overlay")).toBeVisible();
      await expect.poll(() => new URL(dev3Page.url()).hash).toBe(`#facilitator:${gameId}`);

      await dev3Page.fill("#unlock-password-input", password);
      await dev3Page.click('#unlock-game-form button[type="submit"]');
      await expect(dev3Page.locator("#view-facilitator")).toBeVisible();
      await expect(dev3Page.locator("#fac-e2ee-recovery-banner")).toBeHidden();
      await expect(dev3Page.locator("#fac-master-threats-container")).toContainText("E2EE_SECRET_NOTE_ALPHA");
      expect(dev3Errors).toEqual([]);
    } finally {
      await dev3Ctx.close();
    }

    expect(errors).toEqual([]);
  });

  test("Player missing E2EE key lockout prevents plaintext downgrade", async ({ page, browser }) => {
    const errors = trackRuntimeErrors(page);

    const { gameId, playerLinks } = await createWorkshopViaWizard(page, {
      gameName: "Missing E2EE Key Lockout Workshop",
      allowServerSync: true,
    });

    const hashParts = new URL(playerLinks[0].href, "http://127.0.0.1").hash.split(":");
    const playerToken = hashParts[2];
    expect(playerToken).toBeTruthy();

    const pCtx = await browser.newContext();
    const pPage = await pCtx.newPage();
    const pErrors = trackRuntimeErrors(pPage);
    let triagePostCount = 0;
    pPage.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes(`/api/games/${gameId}/player/triage`)) {
        triagePostCount += 1;
      }
    });

    try {
      // Navigate WITHOUT the :e2eeKey segment -> must block player workspace and show error toast on home view
      await pPage.goto(`/#player:${gameId}:${playerToken}`);
      await expect(pPage.locator("#view-home")).toBeVisible();
      await expect(pPage.locator("#view-player")).toBeHidden();
      await expect(pPage.locator("#player-hand-grid .playing-card")).toHaveCount(0);
      await expect(pPage.locator("#toast-container .toast-error").first()).toBeVisible();
      await expect(pPage.locator("#hero-resume-container")).toBeHidden();
      expect(triagePostCount).toBe(0);
      expect(pErrors).toEqual([]);
    } finally {
      await pCtx.close();
    }

    expect(errors).toEqual([]);
  });

  test("GDPR Art. 17 server game deletion & Privacy modal browser storage purge", async ({ page, request }) => {
    const errors = trackRuntimeErrors(page);

    const { gameId } = await createWorkshopViaWizard(page, {
      gameName: "GDPR Deletion E2E Workshop",
      allowServerSync: true,
    });

    const bundlePath = path.join(E2E_STORAGE_DIR, `${gameId}.json`);
    expect(fs.existsSync(bundlePath)).toBe(true);

    // 1. Cancel deletion keeps game intact
    await page.click("#btn-fac-more-menu");
    await page.click("#btn-delete-game-server");
    await expect(page.locator("#app-dialog-modal")).toBeVisible();
    await assertCleanLayout(page, "GDPR Delete Confirm Dialog");
    await page.click("#app-dialog-cancel-btn");
    await expect(page.locator("#app-dialog-modal")).toBeHidden();
    await expect(page.locator("#view-facilitator")).toBeVisible();
    expect(fs.existsSync(bundlePath)).toBe(true);

    // 2. Confirm deletion erases server bundle & redirects home
    await page.click("#btn-fac-more-menu");
    await page.click("#btn-delete-game-server");
    await expect(page.locator("#app-dialog-modal")).toBeVisible();
    await page.click("#app-dialog-confirm-btn");
    await expect(page.locator("#view-home")).toBeVisible();
    await expect(page.locator("#toast-container .toast-success").last()).toBeVisible();

    const timerAfterDelete = await request.get(`/api/games/${gameId}/timer`);
    expect(timerAfterDelete.status()).toBe(404);
    expect(fs.existsSync(bundlePath)).toBe(false);

    // 3. Sandbox Demo + Privacy modal purgeAllBrowserStorage
    await page.click("#btn-sandbox-demo");
    await expect(page.locator("#view-player")).toBeVisible();
    const card = page.locator("#player-hand-grid .playing-card").first();
    const bucketOpt = await card.locator(".card-quick-move option").nth(1).getAttribute("value");
    await card.locator(".card-quick-move").selectOption(bucketOpt);

    const prePurgeKeys = await page.evaluate(() => ({
      local: Object.keys(localStorage).filter((k) => k.startsWith("cutover_")),
      session: Object.keys(sessionStorage),
    }));
    expect(prePurgeKeys.local.length).toBeGreaterThan(0);

    await page.click('.app-footer [data-action="open-privacy-modal"]');
    await expect(page.locator("#privacy-modal-overlay")).toBeVisible();
    await page.click('[data-action="purge-all-browser-storage"]');
    await expect(page.locator("#privacy-modal-overlay")).toBeHidden();
    await expect(page.locator("#toast-container .toast-info").last()).toBeVisible();

    const postPurgeState = await page.evaluate(() => ({
      localSensitive: Object.keys(localStorage).filter((k) =>
        ["cutover_", "master_", "fac_", "last_active_"].some((p) => k.startsWith(p))
      ),
      sessionLen: sessionStorage.length,
      playerName: document.getElementById("player-name-display")?.textContent || "",
    }));
    expect(postPurgeState.localSensitive).toEqual([]);
    expect(postPurgeState.sessionLen).toBe(0);
    expect(postPurgeState.playerName).toBe("");

    expect(errors).toEqual([]);
  });
});
