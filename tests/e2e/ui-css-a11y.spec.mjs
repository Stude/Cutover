import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { assertCleanLayout, createWorkshopViaWizard, trackRuntimeErrors, waitForPlayerSyncSaved } from "./helpers.mjs";

/**
 * Shared WCAG AA (>= 4.5:1) computed contrast checker for a list of { name, selector } targets.
 */
async function assertWcagContrast(page, theme, targetSpecs) {
  await page.locator(`#theme-btn-${theme}`).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

  // Allow 150ms CSS background/color transitions to complete before reading computed styles
  await expect(async () => {
    const contrastResults = await page.evaluate((specs) => {
      function parseRgb(str) {
        const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
        return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
      }
      function lin(c) {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      }
      function lum([r, g, b]) {
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      }
      function effectiveBg(el) {
        let cur = el;
        while (cur) {
          const bg = getComputedStyle(cur).backgroundColor;
          if (bg && !bg.includes("rgba(0, 0, 0, 0)") && bg !== "transparent") {
            const alphaMatch = bg.match(/rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/i);
            if (!alphaMatch || parseFloat(alphaMatch[1]) >= 0.9) {
              return bg;
            }
          }
          cur = cur.parentElement;
        }
        return getComputedStyle(document.body).backgroundColor;
      }

      function isVisible(el) {
        if (!el) return false;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) return false;
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }

      const results = [];
      for (const { name, selector } of specs) {
        const el = selector === "body"
          ? document.body
          : Array.from(document.querySelectorAll(selector)).find(isVisible);
        if (!el) continue;
        const style = getComputedStyle(el);
        const fgStr = style.color;
        const bgStr = effectiveBg(el);
        const fg = parseRgb(fgStr);
        const bg = parseRgb(bgStr);
        if (!fg || !bg) continue;
        const l1 = lum(fg);
        const l2 = lum(bg);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        results.push({ name, fgStr, bgStr, ratio: Number(ratio.toFixed(2)) });
      }
      return results;
    }, targetSpecs);

    expect(contrastResults.map((r) => r.name).sort()).toEqual(targetSpecs.map((t) => t.name).sort());
    for (const item of contrastResults) {
      expect(
        item.ratio,
        `${theme} theme ${item.name} contrast ratio ${item.ratio}:1 (${item.fgStr} on ${item.bgStr}) below WCAG AA 4.5:1`
      ).toBeGreaterThanOrEqual(4.5);
    }
  }).toPass({ timeout: 3000 });
}

/**
 * Frontend CSS, Layout, Theme Contrast & Accessibility E2E Tests.
 * Runs in real Chromium, WebKit, and Firefox via Playwright.
 */
test.describe("UI, CSS Layout, Contrast & Media E2E", () => {
  test("contextual navbar actions, banner dropdown stacking, compact art hiding, theme contrast & print media", async ({
    page,
    request,
  }) => {
    const errors = trackRuntimeErrors(page);

    const cardsResp = await request.get("/api/cards");
    expect(cardsResp.status()).toBe(200);
    const catalog = await cardsResp.json();
    const firstCategory = catalog.categories[0]?.id || catalog.categories[0];

    const resp = await request.post("/api/games", {
      data: {
        name: "CSS A11y E2E Workshop",
        password: "StrongE2ePassword!123",
        deck_size: Math.min(20, catalog.total_cards),
        allow_server_sync: true,
        groups: [
          {
            name: "Security",
            categories: [firstCategory],
            players: ["Ada"],
          },
        ],
      },
    });
    expect(resp.status()).toBe(201);
    const game = await resp.json();
    const gameId = game.game_id;
    const masterToken = game.master_token;
    const playerToken = game.player_links[0].token;

    // 1. Facilitator view shows Merge and Showcase actions in navbar
    await page.goto("/");
    await page.evaluate(
      ({ gId, mTok }) => {
        sessionStorage.setItem(`master_token_${gId}`, mTok);
        window.location.hash = `#facilitator:${gId}`;
      },
      { gId: gameId, mTok: masterToken }
    );
    await expect(page.locator("#view-facilitator")).toBeVisible();
    await expect(page.locator("#nav-btn-merge")).toBeVisible();
    await expect(page.locator("#nav-btn-showcase")).toBeVisible();
    await assertCleanLayout(page, "facilitator css/a11y view");

    // Verify computed font sizes in facilitator dashboard (>= 12px)
    const facFontCheck = await page.evaluate(() => {
      const checks = [
        document.body,
        document.querySelector("#fac-game-name"),
        document.querySelector("#nav-btn-merge"),
      ];
      return checks
        .filter(Boolean)
        .map((el) => parseFloat(getComputedStyle(el).fontSize));
    });
    for (const fs of facFontCheck) {
      expect(fs).toBeGreaterThanOrEqual(12);
    }

    // 2. Player view hides facilitator-only navbar buttons
    const playerE2eeKey = crypto.randomBytes(32).toString("hex");
    await page.goto(`/#player:${gameId}:${playerToken}:${playerE2eeKey}`);
    await expect(page.locator("#view-player")).toBeVisible();
    await expect(page.locator("#player-hand-grid .playing-card").first()).toBeVisible();
    await expect(page.locator("#nav-btn-merge")).toBeHidden();
    await expect(page.locator("#nav-btn-showcase")).toBeHidden();
    await assertCleanLayout(page, "player css/a11y view");

    // 3. Banner control height uniformity
    const bannerHeights = await page.evaluate(() => {
      const els = [
        document.querySelector(".player-banner-actions .btn"),
        document.querySelector(".player-sync-badge"),
        document.querySelector(".player-stat-pill"),
      ].filter(Boolean);
      return els.map((el) => Math.round(el.getBoundingClientRect().height));
    });
    expect(bannerHeights.length).toBeGreaterThanOrEqual(2);
    for (const h of bannerHeights) {
      expect(h).toBeGreaterThanOrEqual(24);
      expect(h).toBeLessThanOrEqual(40);
    }

    // 4. Export dropdown stacks above filter toolbar (not occluded by toolbar)
    const exportBtn = page.locator('button[data-dropdown-target="export-dropdown-menu"]');
    await exportBtn.click();
    const dropdownMenu = page.locator("#export-dropdown-menu");
    await expect(dropdownMenu).toBeVisible();
    const stackingOk = await page.evaluate(() => {
      const menu = document.getElementById("export-dropdown-menu");
      const item = menu?.querySelector(".dropdown-item");
      if (!menu || !item) return false;
      const r = item.getBoundingClientRect();
      const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!topEl && (topEl === item || menu.contains(topEl));
    });
    expect(stackingOk).toBe(true);
    await exportBtn.click();
    await expect(dropdownMenu).toBeHidden();

    // 5. Card density mode: normal shows .card-art-frame on hand and sorted cards; compact hides it
    const firstArtFrame = page.locator("#player-hand-grid .card-art-frame").first();
    await expect(firstArtFrame).toBeVisible();

    const cardToSort = page.locator("#player-hand-grid .playing-card").first();
    const sortedCardId = await cardToSort.getAttribute("data-card-id");
    const firstBucketId = await cardToSort.locator(".card-quick-move option").nth(1).getAttribute("value");
    await cardToSort.locator(".card-quick-move").selectOption(firstBucketId);
    const sortedCard = page.locator(`#player-buckets-board .playing-card[data-card-id="${sortedCardId}"]`);
    const sortedArtFrame = sortedCard.locator(".card-art-frame");
    await expect(sortedArtFrame).toBeVisible();

    await sortedCard.locator(".btn-handled-toggle").click();
    await expect(sortedCard).toHaveClass(/is-handled/);
    const handledBadgeCoversPill = await sortedCard.evaluate((card) => {
      const pill = card.querySelector(".cat-pill").getBoundingClientRect();
      const badge = card.querySelector(".card-handled-badge").getBoundingClientRect();
      return pill.left < badge.right && badge.left < pill.right && pill.top < badge.bottom && badge.top < pill.bottom;
    });
    expect(handledBadgeCoversPill).toBe(false);

    await page.locator("#density-btn-compact").click();
    await expect(page.locator(".player-workspace")).toHaveClass(/is-compact-density/);
    await expect(firstArtFrame).toBeHidden();
    await expect(sortedArtFrame).toBeHidden();

    await page.locator("#density-btn-cards").click();
    await expect(firstArtFrame).toBeVisible();
    await expect(sortedArtFrame).toBeVisible();
    // Keep sortedCard handled during contrast check so .btn-success is visible & verified
    await expect(sortedCard).toHaveClass(/is-handled/);

    // 6. Verify computed WCAG AA contrast ratios in BOTH Dark & Light themes
    const playerTargets = [
      { name: "body", selector: "body" },
      { name: "card-title", selector: "#player-hand-grid .card-title" },
      { name: "card-desc", selector: "#player-hand-grid .card-desc" },
      { name: "timer-display", selector: "#timer-display" },
      { name: "filter-status-btn.active", selector: ".filter-status-btn.active" },
      { name: "density-btn.active", selector: ".density-btn.active" },
      { name: "btn-primary", selector: ".btn-primary" },
      { name: "btn-success", selector: ".btn-success" },
      { name: "badge-gray", selector: ".badge-gray" },
      { name: "form-hint", selector: ".form-hint" },
      { name: "cat-pill", selector: "#player-hand-grid .cat-pill" },
    ];
    for (const theme of ["dark", "light"]) {
      await assertWcagContrast(page, theme, playerTargets);
    }

    await sortedCard.locator(".btn-handled-toggle").click();
    await expect(sortedCard).not.toHaveClass(/is-handled/);

    // 7. Print stylesheet emulation hides nav & banner actions
    await page.emulateMedia({ media: "print" });
    await expect(page.locator(".navbar")).toBeHidden();
    await page.emulateMedia({ media: "screen" });
    await expect(page.locator(".navbar")).toBeVisible();

    // 8. Reduced-motion emulation check
    await page.emulateMedia({ reducedMotion: "reduce" });
    const transitionDur = await page.evaluate(() => {
      const card = document.querySelector("#player-hand-grid .playing-card");
      return card ? getComputedStyle(card).transitionDuration : "0s";
    });
    expect(Number.parseFloat(transitionDur)).toBeLessThanOrEqual(0.001);
    await page.emulateMedia({ reducedMotion: "no-preference" });

    expect(errors).toEqual([]);
  });

  test("modal focus trap, dropdown keyboard navigation, ? help shortcut, auto theme persistence & facilitator/merge contrast", async ({
    page,
    browser,
    request,
  }) => {
    const errors = trackRuntimeErrors(page);

    // 1. Auto theme responds to prefers-color-scheme & explicit theme persists across F5
    await page.goto("/");
    await expect(page.locator("#view-home")).toBeVisible();

    await page.emulateMedia({ colorScheme: "light" });
    await page.click("#theme-btn-auto");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    await page.click("#theme-btn-light");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator("#theme-btn-light")).toHaveAttribute("aria-pressed", "true");
    await page.emulateMedia({ colorScheme: null });
    await page.click("#theme-btn-dark");

    // 2. Global '?' help shortcut + <dialog> ModalFocusTrap + focus restoration
    await page.locator("#btn-hero-create").focus();
    await page.keyboard.press("?");
    await expect(page.locator("#guide-modal-overlay")).toBeVisible();

    const trapBounds = await page.evaluate(() => {
      const overlay = document.getElementById("guide-modal-overlay");
      const focusables = Array.from(
        overlay.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((node) => {
        const style = window.getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden") return false;
        return node.offsetParent !== null || style.position === "fixed";
      });
      return {
        inDialogOnOpen: Boolean(overlay?.contains(document.activeElement)),
        count: focusables.length,
      };
    });
    expect(trapBounds.inDialogOnOpen).toBe(true);
    expect(trapBounds.count).toBeGreaterThanOrEqual(2);

    // Focus last focusable element in dialog and press Tab -> wraps to first inside dialog
    await page.evaluate(() => {
      const overlay = document.getElementById("guide-modal-overlay");
      const focusables = Array.from(
        overlay.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((node) => {
        const style = window.getComputedStyle(node);
        return style.display !== "none" && style.visibility !== "hidden" && (node.offsetParent !== null || style.position === "fixed");
      });
      focusables.at(-1)?.focus();
    });
    await page.keyboard.press("Tab");
    const wrappedForward = await page.evaluate(() =>
      Boolean(document.getElementById("guide-modal-overlay")?.contains(document.activeElement))
    );
    expect(wrappedForward).toBe(true);

    // Focus first focusable element in dialog and press Shift+Tab -> wraps to last inside dialog
    await page.evaluate(() => {
      const overlay = document.getElementById("guide-modal-overlay");
      const focusables = Array.from(
        overlay.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((node) => {
        const style = window.getComputedStyle(node);
        return style.display !== "none" && style.visibility !== "hidden" && (node.offsetParent !== null || style.position === "fixed");
      });
      focusables[0]?.focus();
    });
    await page.keyboard.press("Shift+Tab");
    const wrappedBackward = await page.evaluate(() =>
      Boolean(document.getElementById("guide-modal-overlay")?.contains(document.activeElement))
    );
    expect(wrappedBackward).toBe(true);

    await page.keyboard.press("Escape");
    await expect(page.locator("#guide-modal-overlay")).toBeHidden();
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("btn-hero-create");

    // '?' must NOT open guide modal when typing inside an input
    await page.click("#btn-sandbox-demo");
    await expect(page.locator("#view-player")).toBeVisible();
    await page.locator("#card-search-input").focus();
    await page.keyboard.type("?");
    await expect(page.locator("#guide-modal-overlay")).toBeHidden();
    await page.fill("#card-search-input", "");

    // 3. Dropdown menu keyboard navigation (ArrowDown / End / Home / Escape)
    const exportTrigger = page.locator("#btn-player-export-menu");
    await exportTrigger.focus();
    await expect(exportTrigger).toBeFocused();
    await exportTrigger.press("ArrowDown");
    await expect(exportTrigger).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#export-dropdown-menu")).toBeVisible();

    const menuActions = await page.$$eval('#export-dropdown-menu [role="menuitem"]', (els) =>
      els.map((e) => e.getAttribute("data-action"))
    );
    expect(menuActions.length).toBeGreaterThanOrEqual(3);
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-action"))).toBe(menuActions[0]);

    await page.keyboard.press("End");
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-action"))).toBe(menuActions.at(-1));

    await page.keyboard.press("Home");
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-action"))).toBe(menuActions[0]);

    await page.keyboard.press("ArrowDown");
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-action"))).toBe(menuActions[1]);

    await page.keyboard.press("Escape");
    await expect(page.locator("#export-dropdown-menu")).toBeHidden();
    await expect(exportTrigger).toHaveAttribute("aria-expanded", "false");
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("btn-player-export-menu");

    // 4. WCAG AA contrast in Facilitator & Offline Merge views (both Dark & Light)
    const cardsResp = await request.get("/api/cards");
    expect(cardsResp.status()).toBe(200);
    const catalog = await cardsResp.json();

    const game = await createWorkshopViaWizard(page, {
      gameName: "Fac Merge Contrast Workshop",
      allowServerSync: true,
      deckSize: "custom",
      customDeckSize: 12,
    });

    // Triage 1 card as a player so .fac-placement-badge is rendered on the facilitator dashboard
    const pCtx = await browser.newContext();
    const pPage = await pCtx.newPage();
    try {
      await pPage.goto(game.playerLinks[0].href);
      await expect(pPage.locator("#view-player")).toBeVisible();
      const firstCard = pPage.locator("#player-hand-grid .playing-card").first();
      const firstBucketOpt = await firstCard.locator(".card-quick-move option").nth(1).getAttribute("value");
      await firstCard.locator(".card-quick-move").selectOption(firstBucketOpt);
      await waitForPlayerSyncSaved(pPage);
    } finally {
      await pCtx.close();
    }

    await page.reload();
    await expect(page.locator("#view-facilitator")).toBeVisible();
    await expect(page.locator("#fac-master-threats-container .fac-placement-badge").first()).toBeVisible();

    const facTargets = [
      { name: "fac-kpi-value", selector: ".fac-kpi-card .kpi-value" },
      { name: "fac-kpi-label", selector: ".fac-kpi-card .kpi-label" },
      { name: "facilitator-threat-title", selector: ".facilitator-threat-title" },
      { name: "fac-placement-badge", selector: ".fac-placement-badge" },
      { name: "fac-game-id-badge", selector: "#fac-game-id-badge" },
    ];
    for (const theme of ["dark", "light"]) {
      await assertWcagContrast(page, theme, facTargets);
    }

    // Navigate to Offline Merge and populate 2 conflicting player exports
    await page.click("#nav-btn-merge");
    await expect(page.locator("#view-merge")).toBeVisible();

    const cardSample = catalog.cards[0];
    const basePkg = (playerName, bucketId, bucketName) => ({
      game_id: game.game_id,
      game_name: "Fac Merge Contrast Workshop",
      player_name: playerName,
      group_name: "Security",
      buckets: [bucketName],
      bucket_defs: [
        { id: "testing", name: { en: "Requires Testing", la: "Probationem Postulat" }, color: "#0072B2" },
        { id: "code", name: { en: "Requires Code Changes", la: "Mutationes Codicis Postulat" }, color: "#E69F00" },
      ],
      cards: [cardSample],
      triage: {
        [bucketName]: [{ id: cardSample.id, bucket_id: bucketId, bucket_name: bucketName, title: cardSample.title, category: cardSample.category, handled: false, notes: [] }],
      },
      notes: {},
    });

    await page.setInputFiles("#merge-file-input", [
      { name: "p1.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(basePkg("Ada", "testing", "Requires Testing")), "utf8") },
      { name: "p2.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(basePkg("Bob", "code", "Requires Code Changes")), "utf8") },
    ]);
    await expect(page.locator("#standalone-merged-results")).toBeVisible();
    await expect(page.locator("#standalone-merge-matrix .merged-threat-card").first()).toBeVisible();

    const mergeTargets = [
      { name: "merged-threat-title-btn", selector: ".merged-threat-title-btn" },
      { name: "stat-pill", selector: ".stat-pill" },
      { name: "merged-placement-badge", selector: ".merged-placement-badge" },
      { name: "badge-danger", selector: ".merged-threat-card .badge-danger" },
      { name: "btn-danger", selector: "#standalone-merged-results .btn-danger" },
    ];
    for (const theme of ["dark", "light"]) {
      await assertWcagContrast(page, theme, mergeTargets);
    }

    expect(errors).toEqual([]);
  });
});
