import { test, expect } from "@playwright/test";
import {
  trackRuntimeErrors,
  createWorkshopViaWizard,
  waitForPlayerSyncSaved,
  readDownloadText,
  assertNoMissingTranslations,
  assertTriageWheelGeometry,
} from "./helpers.mjs";

test.describe("Player Interactions Deep E2E", () => {
  test("Keyboard-only triage, DragEvent to Radial Triage Wheel, Undo/Redo, priority reorder & filters", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    const { playerLinks } = await createWorkshopViaWizard(page, {
      gameName: "Keyboard & Wheel E2E",
      allowServerSync: false,
      deckSize: "custom",
      customDeckSize: 12,
    });

    await page.goto(playerLinks[0].href);
    await expect(page.locator("#view-player")).toBeVisible();
    await expect(page.locator("#player-hand-grid .playing-card")).toHaveCount(3);

    // 1. Keyboard navigation & triage: ArrowRight, ArrowLeft, '1', Space, 'h', '0', Enter -> Escape
    const handCards = page.locator("#player-hand-grid .playing-card");
    const firstCardId = await handCards.nth(0).getAttribute("data-card-id");
    const secondCardId = await handCards.nth(1).getAttribute("data-card-id");

    await handCards.nth(0).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator(`#player-hand-grid .playing-card[data-card-id="${secondCardId}"]`)).toHaveClass(
      /is-keyboard-focused/
    );

    await page.keyboard.press("ArrowLeft");
    await expect(page.locator(`#player-hand-grid .playing-card[data-card-id="${firstCardId}"]`)).toHaveClass(
      /is-keyboard-focused/
    );

    const firstBucket = page.locator(".bucket-column").first();
    const firstBucketId = await firstBucket.getAttribute("data-bucket-id");

    await page.keyboard.press("1");
    const movedCardInBucket = firstBucket.locator(`.playing-card[data-card-id="${firstCardId}"]`);
    await expect(movedCardInBucket).toBeVisible();
    await expect(page.locator("#toast-container .toast-action-btn").first()).toBeVisible();

    await movedCardInBucket.focus();
    await page.keyboard.press("Space");
    await expect(movedCardInBucket).toHaveClass(/is-handled/);

    await movedCardInBucket.focus();
    await page.keyboard.press("h");
    await expect(movedCardInBucket).not.toHaveClass(/is-handled/);

    await movedCardInBucket.focus();
    await page.keyboard.press("0");
    await expect(page.locator(`#player-hand-grid .playing-card[data-card-id="${firstCardId}"]`)).toBeVisible();

    await page.locator(`#player-hand-grid .playing-card[data-card-id="${firstCardId}"]`).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#card-modal-overlay")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#card-modal-overlay")).toBeHidden();

    // 2. Undo via toast button, then Undo/Redo via Control+z / Control+Shift+z
    await page.locator(`#player-hand-grid .playing-card[data-card-id="${firstCardId}"]`).focus();
    await page.keyboard.press("1");
    await expect(firstBucket.locator(`.playing-card[data-card-id="${firstCardId}"]`)).toBeVisible();
    await page.locator("#toast-container .toast-action-btn").first().click();
    await expect(page.locator(`#player-hand-grid .playing-card[data-card-id="${firstCardId}"]`)).toBeVisible();

    await page.locator(`#player-hand-grid .playing-card[data-card-id="${firstCardId}"]`).focus();
    await page.keyboard.press("1");
    await expect(firstBucket.locator(`.playing-card[data-card-id="${firstCardId}"]`)).toBeVisible();

    await page.keyboard.press("Control+z");
    await expect(page.locator(`#player-hand-grid .playing-card[data-card-id="${firstCardId}"]`)).toBeVisible();

    await page.keyboard.press("Control+Shift+z");
    await expect(firstBucket.locator(`.playing-card[data-card-id="${firstCardId}"]`)).toBeVisible();

    // 3. Cross-browser DragEvent to Radial Triage Wheel + dragend cancellation
    const cancelCardId = await page.locator("#player-hand-grid .playing-card").first().getAttribute("data-card-id");
    await page.evaluate((cid) => {
      const card = document.querySelector(`#player-hand-grid .playing-card[data-card-id="${cid}"]`);
      const dt = new DataTransfer();
      card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, cancelCardId);
    await expect(page.locator("#triage-drag-dock")).toHaveClass(/active/);
    await assertTriageWheelGeometry(page, 5);

    await page.evaluate((cid) => {
      const card = document.querySelector(`#player-hand-grid .playing-card[data-card-id="${cid}"]`);
      card.dispatchEvent(new DragEvent("dragend", { bubbles: true, cancelable: true }));
    }, cancelCardId);
    await expect(page.locator("#triage-drag-dock")).not.toHaveClass(/active/);
    await expect(page.locator(`#player-hand-grid .playing-card[data-card-id="${cancelCardId}"]`)).toBeVisible();

    await page.evaluate((cid) => {
      const card = document.querySelector(`#player-hand-grid .playing-card[data-card-id="${cid}"]`);
      const dt = new DataTransfer();
      window.__e2eDragDt = dt;
      card.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, cancelCardId);
    await expect(page.locator("#triage-drag-dock")).toHaveClass(/active/);
    await assertTriageWheelGeometry(page, 5);

    await page.evaluate((bucketId) => {
      const node = document.querySelector(`#triage-drag-dock .triage-wheel-node[data-dock-bucket="${bucketId}"]`);
      const dt = window.__e2eDragDt || new DataTransfer();
      node.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
      node.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, firstBucketId);
    await expect(page.locator("#triage-drag-dock")).not.toHaveClass(/active/);
    await expect(firstBucket.locator(`.playing-card[data-card-id="${cancelCardId}"]`)).toBeVisible();

    // 4. Priority reorder inside bucket & persistence across reload
    const initialOrder = await firstBucket
      .locator(".playing-card")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-card-id")));
    expect(initialOrder.length).toBeGreaterThanOrEqual(2);
    const [idA, idB] = initialOrder;

    const secondBucketCard = firstBucket.locator(`.playing-card[data-card-id="${idB}"]`);
    await secondBucketCard.hover();
    await secondBucketCard.locator('[data-action="dnd-move-order"][data-delta="-1"]').click();
    const reordered = await firstBucket
      .locator(".playing-card")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-card-id")));
    expect(reordered.slice(0, 2)).toEqual([idB, idA]);

    await page.reload();
    await expect(page.locator("#view-player")).toBeVisible();
    const persistedOrder = await page
      .locator(".bucket-column")
      .first()
      .locator(".playing-card")
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-card-id")));
    expect(persistedOrder.slice(0, 2)).toEqual([idB, idA]);

    // 5. Category & Status filters (HANDLED / UNHANDLED / ALL)
    const targetCategory = await page
      .locator("#category-filter-select option")
      .nth(1)
      .getAttribute("value");
    await page.selectOption("#category-filter-select", targetCategory);
    const mismatchVisible = await page.evaluate((cat) => {
      return Array.from(document.querySelectorAll("#view-player .playing-card:not(.card-filtered-out)")).filter(
        (el) => !el.querySelector(".cat-pill")?.textContent?.includes(cat)
      ).length;
    }, targetCategory);
    expect(mismatchVisible).toBe(0);
    await page.selectOption("#category-filter-select", "ALL");

    await page.locator(`.bucket-column .playing-card[data-card-id="${idB}"] [data-action="card-toggle-handled"]`).click();
    await expect(page.locator(`.bucket-column .playing-card[data-card-id="${idB}"]`)).toHaveClass(/is-handled/);

    await page.click('.filter-status-btn[data-status="HANDLED"]');
    await expect(page.locator(`.bucket-column .playing-card[data-card-id="${idB}"]`)).not.toHaveClass(/card-filtered-out/);
    await expect(page.locator(`.bucket-column .playing-card[data-card-id="${idA}"]`)).toHaveClass(/card-filtered-out/);

    await page.click('.filter-status-btn[data-status="UNHANDLED"]');
    await expect(page.locator(`.bucket-column .playing-card[data-card-id="${idB}"]`)).toHaveClass(/card-filtered-out/);
    await expect(page.locator(`.bucket-column .playing-card[data-card-id="${idA}"]`)).not.toHaveClass(/card-filtered-out/);

    await page.click('.filter-status-btn[data-status="ALL"]');
    await expect(page.locator(`.bucket-column .playing-card[data-card-id="${idB}"]`)).not.toHaveClass(/card-filtered-out/);

    expect(errors).toEqual([]);
  });

  test("Card Inspection Modal deep flow, Enlarged Note Editor, draft preservation, Ctrl+K undealt card & custom category threat", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page);

    const { playerLinks } = await createWorkshopViaWizard(page, {
      gameName: "Modal & Notes E2E",
      allowServerSync: false,
      deckSize: "custom",
      customDeckSize: 12,
    });

    await page.goto(playerLinks[0].href);
    await expect(page.locator("#view-player")).toBeVisible();

    // 1. Open card modal, navigate Next + ArrowLeft
    const firstCard = page.locator("#player-hand-grid .playing-card").first();
    const firstCardId = await firstCard.getAttribute("data-card-id");
    await firstCard.locator(".card-title").click();
    await expect(page.locator("#card-modal-overlay")).toBeVisible();

    const counterBefore = await page.locator("#card-modal-overlay .modal-card-counter").innerText();
    await page.locator("#card-modal-overlay .modal-nav-fixed-btn.next").click();
    const counterAfterNext = await page.locator("#card-modal-overlay .modal-card-counter").innerText();
    expect(counterAfterNext).not.toBe(counterBefore);

    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#card-modal-overlay .modal-card-counter")).toHaveText(counterBefore);

    // 2. Quick bucket pills + '0' back to hand
    const firstPill = page.locator('#card-modal-overlay .quick-bucket-pill:not([data-bucket-id="hand"])').first();
    const pillBucketId = await firstPill.getAttribute("data-bucket-id");
    await firstPill.click();
    await expect(firstPill).toHaveClass(/active/);

    await page.keyboard.press("0");
    await expect(page.locator('#card-modal-overlay .quick-bucket-pill[data-bucket-id="hand"]')).toHaveClass(/active/);

    // 3. Draft preservation across modal triage DOM updates
    await page.fill("#modal-new-note-input", "Draft note survives triage");
    await page.selectOption("#modal-new-note-priority", "P1");
    await page.fill("#modal-new-note-owner", "SecOps");
    await page.locator(`#card-modal-overlay .quick-bucket-pill[data-bucket-id="${pillBucketId}"]`).click();

    await expect(page.locator("#modal-new-note-input")).toHaveValue("Draft note survives triage");
    await expect(page.locator("#modal-new-note-priority")).toHaveValue("P1");
    await expect(page.locator("#modal-new-note-owner")).toHaveValue("SecOps");

    // 4. Submit note & verify priority/owner badges
    await page.click('#card-modal-overlay [data-action="submit-new-note"]');
    const noteItem = page.locator("#card-modal-overlay .sticky-note-card").first();
    await expect(noteItem.locator(".note-priority-badge.priority-p1")).toBeVisible();
    await expect(noteItem.locator(".note-owner-badge")).toContainText("@SecOps");

    // 5. Post-edit priority P1 -> P2 and owner @SecOps -> @AppSec, edit textarea, Enlarged Note Modal & stacked Escape
    await noteItem.locator(".sticky-note-meta-edit-row select").selectOption("P2");
    await expect(noteItem.locator(".note-priority-badge.priority-p2")).toBeVisible();
    await noteItem.locator(".sticky-note-meta-edit-row input").fill("AppSec");
    await noteItem.locator(".sticky-note-meta-edit-row input").dispatchEvent("change");
    await expect(noteItem.locator(".note-owner-badge")).toContainText("@AppSec");
    await noteItem.locator(".sticky-note-edit-textarea").fill("Edited inline note");

    await noteItem.locator(".sticky-note-expand-btn").click();
    await expect(page.locator("#note-detail-modal-overlay")).toBeVisible();
    await page.fill("#enlarged-note-textarea", "Enlarged modal updated text");
    await expect(page.locator("#enlarged-note-char-count")).toContainText("27");

    // First Escape blurs textarea (if focused) or closes enlarged modal; second closes enlarged modal while keeping card modal open
    await page.keyboard.press("Escape");
    if (await page.locator("#note-detail-modal-overlay").isVisible()) {
      await page.keyboard.press("Escape");
    }
    await expect(page.locator("#note-detail-modal-overlay")).toBeHidden();
    await expect(page.locator("#card-modal-overlay")).toBeVisible();
    await expect(page.locator("#card-modal-overlay .sticky-note-edit-textarea").first()).toHaveValue(
      "Enlarged modal updated text"
    );

    // 6. Delete note -> close card modal -> Control+z restores card note badge
    await page.locator("#card-modal-overlay .sticky-note-del-btn").first().click();
    await expect(page.locator("#card-modal-overlay .sticky-note-card")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("#card-modal-overlay")).toBeHidden();

    await page.keyboard.press("Control+z");
    await expect(
      page.locator(`.bucket-column .playing-card[data-card-id="${firstCardId}"] .card-note-badge`)
    ).toBeVisible();

    // 7. Ctrl+K Global Card Lookup -> undealt card shows .modal-global-notice & hides .modal-triage-bar
    const dealtIds = await page
      .locator("#view-player .playing-card")
      .evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-card-id"))));
    await page.keyboard.press("Control+k");
    await expect(page.locator("#global-lookup-modal-overlay")).toBeVisible();
    await page.fill("#global-card-search-input", "a");
    await expect(page.locator("#global-card-search-results .global-lookup-item").first()).toBeVisible();

    const undealtId = await page.evaluate((dealt) => {
      const items = Array.from(document.querySelectorAll("#global-card-search-results .global-lookup-item"));
      const found = items.find((el) => !dealt.includes(Number(el.getAttribute("data-card-id"))));
      return found ? found.getAttribute("data-card-id") : null;
    }, dealtIds);
    expect(undealtId).toBeTruthy();

    await page.locator(`#global-card-search-results .global-lookup-item[data-card-id="${undealtId}"]`).click();
    await expect(page.locator("#card-modal-overlay")).toBeVisible();
    await expect(page.locator("#card-modal-overlay .modal-global-notice")).toBeVisible();
    await expect(page.locator("#card-modal-overlay .modal-triage-bar")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("#card-modal-overlay")).toBeHidden();

    // 8. Custom threat with empty-title validation + custom category + target bucket
    await page.click('[data-action="open-custom-threat-modal"][data-arg="player"]');
    await expect(page.locator("#custom-threat-modal-overlay")).toBeVisible();
    await page.click('#custom-threat-form [type="submit"]');
    await expect(page.locator("#custom-threat-modal-overlay")).toBeVisible();

    await page.fill("#custom-threat-title", "Zero-Day Vendor Breach");
    await expect(page.locator("#custom-threat-title")).toHaveValue("Zero-Day Vendor Breach");
    await page.selectOption("#custom-threat-category-select", "__custom__");
    await expect(page.locator("#custom-threat-category-custom")).toBeVisible();
    await page.locator("#custom-threat-category-custom").click();
    await page.locator("#custom-threat-category-custom").fill("Vendor Supply");
    await expect(page.locator("#custom-threat-category-custom")).toHaveValue("Vendor Supply");
    await expect(page.locator("#custom-threat-title")).toHaveValue("Zero-Day Vendor Breach");
    const targetBucketOpt = await page.locator("#custom-threat-bucket option").nth(1).getAttribute("value");
    await page.selectOption("#custom-threat-bucket", targetBucketOpt);
    await page.click('#custom-threat-form [type="submit"]');
    await expect(page.locator("#custom-threat-modal-overlay")).toBeHidden();

    const targetBucketCol = page.locator(`.bucket-column[data-bucket-id="${targetBucketOpt}"]`);
    await expect(targetBucketCol).toContainText("Zero-Day Vendor Breach");
    await expect(page.locator('#category-filter-select option[value="Vendor Supply"]')).toHaveCount(1);

    expect(errors).toEqual([]);
  });

  test("Reset Answers 3-state guard, Empty Hand celebration, Player Markdown report & offline sync recovery", async ({
    page,
  }) => {
    const errors = trackRuntimeErrors(page, { ignoreUrlPatterns: ["/player/triage"] });

    const { playerLinks } = await createWorkshopViaWizard(page, {
      gameName: "Reset & Offline E2E",
      allowServerSync: true,
      deckSize: "custom",
      customDeckSize: 12,
    });

    await page.goto(playerLinks[0].href);
    await expect(page.locator("#view-player")).toBeVisible();
    await expect(page.locator("#player-hand-grid .playing-card")).toHaveCount(3);

    // Triage 1 card + add P1 / @Lead note
    const firstCard = page.locator("#player-hand-grid .playing-card").first();
    const bucketVal = await firstCard.locator(".card-quick-move option").nth(1).getAttribute("value");
    await firstCard.locator(".card-quick-move").selectOption(bucketVal);
    await waitForPlayerSyncSaved(page);

    await page.locator(`.bucket-column[data-bucket-id="${bucketVal}"] .card-title`).first().click();
    await expect(page.locator("#card-modal-overlay")).toBeVisible();
    await page.fill("#modal-new-note-input", "Urgent cutover mitigation");
    await page.selectOption("#modal-new-note-priority", "P1");
    await page.fill("#modal-new-note-owner", "Lead");
    await page.click('#card-modal-overlay [data-action="submit-new-note"]');
    await page.keyboard.press("Escape");
    if (await page.locator("#card-modal-overlay").isVisible()) {
      await page.keyboard.press("Escape");
    }
    await expect(page.locator("#card-modal-overlay")).toBeHidden();

    // Reset Modal State 1 (not_exported)
    await page.click("#btn-player-export-menu");
    await page.click('#export-dropdown-menu [data-action="prompt-reset-triage"]');
    await expect(page.locator("#confirm-reset-modal-overlay")).toBeVisible();
    await expect(page.locator("#reset-export-warning")).toBeVisible();
    await expect(page.locator("#reset-already-exported-info")).toBeHidden();
    await expect(page.locator("#reset-modified-warning")).toBeHidden();

    // Export First -> downloads .md with Action Items table & transitions to State 2 (exported)
    const [mdDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#reset-modal-export-btn"),
    ]);
    const mdText = await readDownloadText(mdDownload);
    assertNoMissingTranslations(mdText);
    expect(mdText).toContain("P1");
    expect(mdText).toContain("Lead");

    await expect(page.locator("#reset-already-exported-info")).toBeVisible();
    await expect(page.locator("#reset-export-warning")).toBeHidden();
    await page.click('#confirm-reset-modal-overlay [data-action="close-modal"]');
    await expect(page.locator("#confirm-reset-modal-overlay")).toBeHidden();

    // Triage remaining hand cards -> Empty Hand celebration appears
    while ((await page.locator("#player-hand-grid .playing-card").count()) > 0) {
      const c = page.locator("#player-hand-grid .playing-card").first();
      const opt = await c.locator(".card-quick-move option").nth(1).getAttribute("value");
      await c.locator(".card-quick-move").selectOption(opt);
    }
    await waitForPlayerSyncSaved(page);
    await expect(page.locator("#player-hand-grid .empty-hand-celebration")).toBeVisible();

    // Reset Modal State 3 (modified) -> confirm reset clears everything back to hand
    await page.click("#btn-player-export-menu");
    await page.click('#export-dropdown-menu [data-action="prompt-reset-triage"]');
    await expect(page.locator("#reset-modified-warning")).toBeVisible();
    await page.click('#confirm-reset-modal-overlay [data-action="confirm-reset-triage"]');
    await expect(page.locator("#confirm-reset-modal-overlay")).toBeHidden();

    await expect(page.locator("#player-hand-grid .playing-card")).toHaveCount(3);
    await expect(page.locator("#triage-progress-count")).toContainText("0 /");
    await expect(page.locator("#player-hand-grid .card-note-badge")).toHaveCount(0);

    // Offline sync resilience deterministically across Chromium/WebKit/Firefox via page.route
    await page.route("**/api/games/*/player/triage", (route) => route.abort("internetdisconnected"));
    const offlineCard = page.locator("#player-hand-grid .playing-card").first();
    const offlineBucket = await offlineCard.locator(".card-quick-move option").nth(1).getAttribute("value");
    await offlineCard.locator(".card-quick-move").selectOption(offlineBucket);
    await expect(page.locator("#player-sync-status")).toHaveClass(/sync-status--danger/);

    await page.unroute("**/api/games/*/player/triage");
    const onlineCard = page.locator("#player-hand-grid .playing-card").first();
    const onlineBucket = await onlineCard.locator(".card-quick-move option").nth(1).getAttribute("value");
    await onlineCard.locator(".card-quick-move").selectOption(onlineBucket);
    await waitForPlayerSyncSaved(page);

    expect(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/i.test(e))).toEqual([]);
  });
});
