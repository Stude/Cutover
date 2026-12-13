import { expect } from "@playwright/test";
import fs from "node:fs";

/**
 * Tracks pageerror, console.error, and unexpected HTTP >= 400 responses.
 */
export function trackRuntimeErrors(page, { ignoreStatuses = [], ignoreUrlPatterns = [] } = {}) {
  const errors = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      if (ignoreStatuses.length > 0 && /Failed to load resource/i.test(txt)) {
        return;
      }
      errors.push(`console.error: ${txt}`);
    }
  });
  page.on("response", (resp) => {
    const status = resp.status();
    if (status < 400) return;
    if (ignoreStatuses.includes(status)) return;
    const url = resp.url();
    if (ignoreUrlPatterns.some((pat) => (pat instanceof RegExp ? pat.test(url) : url.includes(pat)))) {
      return;
    }
    errors.push(`http_${status}: ${url}`);
  });
  return errors;
}

/**
 * Verifies all visible images matching `selector` have finished loading with naturalWidth > 0.
 */
export async function assertImagesLoaded(page, selector = "img") {
  await expect
    .poll(
      async () =>
        page.evaluate((sel) => {
          const imgs = Array.from(document.querySelectorAll(sel));
          const issues = [];
          for (const img of imgs) {
            const style = window.getComputedStyle(img);
            if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
              continue;
            }
            const r = img.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            // Respect loading="lazy" on offscreen images in WebKit/Firefox
            if (img.loading === "lazy" && (r.bottom <= 0 || r.top >= window.innerHeight)) continue;
            if (!img.complete || img.naturalWidth <= 0) {
              issues.push(`Broken image: src=${img.getAttribute("src")}, complete=${img.complete}, naturalWidth=${img.naturalWidth}`);
            }
          }
          return issues;
        }, selector),
      { timeout: 5000, message: `Broken images for "${selector}"` }
    )
    .toEqual([]);
}

/**
 * Waits until the player sync badge enters the saved (success) state.
 */
export async function waitForPlayerSyncSaved(page) {
  await expect(page.locator("#player-sync-status")).toHaveClass(/sync-status--success/);
}

/**
 * Reads a Playwright Download object's contents as UTF-8 text.
 */
export async function readDownloadText(download) {
  const filePath = await download.path();
  return fs.readFileSync(filePath, "utf8");
}

/**
 * Asserts no missing i18n translation markers exist in the given text.
 */
export function assertNoMissingTranslations(text) {
  expect(text).not.toContain("NO TRANSLATION(");
}

/**
 * Creates a workshop via the Create Wizard UI and lands unlocked on the Facilitator dashboard.
 * Returns { gameId, gameName, password, rootE2eeKey, facilitatorUrl, playerLinks }.
 */
export async function createWorkshopViaWizard(page, opts = {}) {
  const gameName = opts.gameName || "E2E Security Workshop";
  const facilitatorName = opts.facilitatorName || "E2E Facilitator";
  const deckSize = opts.deckSize !== undefined ? String(opts.deckSize) : "24";
  const allowServerSync = Boolean(opts.allowServerSync);

  await page.goto("/");
  await page.click("#btn-hero-create");
  await expect(page.locator("#view-create")).toBeVisible();

  await page.fill("#wizard-game-name", gameName);
  await page.fill("#wizard-facilitator-name", facilitatorName);

  // Pre-generated strong password is already populated on wizard open
  const initialPw = await page.inputValue("#wizard-game-password");
  expect(initialPw.length).toBeGreaterThanOrEqual(12);

  // Regenerate strong password via inline wizard button (auto-reveals so admin can copy/verify)
  await page.click('[data-action="generate-strong-password"]');
  const password = await page.inputValue("#wizard-game-password");
  expect(password.length).toBeGreaterThanOrEqual(12);
  await expect(page.locator("#wizard-game-password")).toHaveAttribute("type", "text");

  // Toggle password visibility hide -> show
  await page.click('#view-create [data-action="toggle-password"]');
  await expect(page.locator("#wizard-game-password")).toHaveAttribute("type", "password");
  await page.click('#view-create [data-action="toggle-password"]');
  await expect(page.locator("#wizard-game-password")).toHaveAttribute("type", "text");

  if (opts.presetId) {
    const presetBtn = page.locator(`#wizard-preset-deck-selector .deck-preset-card[data-preset-id="${opts.presetId}"]`);
    await presetBtn.click();
    await expect(presetBtn).toHaveClass(/selected/);
  }

  if (deckSize === "custom" && opts.customDeckSize) {
    await page.click('.deck-size-option[data-deck-size="custom"]');
    await expect(page.locator("#custom-deck-size-input-wrapper")).toBeVisible();
    await page.fill("#custom-deck-size-val", String(opts.customDeckSize));
  } else {
    await page.click(`.deck-size-option[data-deck-size="${deckSize}"]`);
    await expect(page.locator(`.deck-size-option[data-deck-size="${deckSize}"]`)).toHaveClass(/selected/);
  }

  if (opts.forcedCardsByGroup) {
    const entries = Array.isArray(opts.forcedCardsByGroup)
      ? opts.forcedCardsByGroup.map((val, idx) => [idx, val])
      : Object.entries(opts.forcedCardsByGroup);
    for (const [gIdx, forcedVal] of entries) {
      if (!forcedVal) continue;
      const details = page.locator(`.wizard-group-advanced-details[data-gidx="${gIdx}"]`);
      if (!(await details.getAttribute("open"))) {
        await details.locator(".wizard-group-advanced-summary").click();
      }
      await details.locator(".wizard-forced-cards-input").fill(String(forcedVal));
    }
  }

  const syncCb = page.locator("#wizard-allow-server-sync");
  await expect(syncCb).toBeVisible();
  if (allowServerSync) {
    if (!(await syncCb.isChecked())) {
      await syncCb.check();
    }
    await expect(syncCb).toBeChecked();
  } else {
    if (await syncCb.isChecked()) {
      await syncCb.uncheck();
    }
    await expect(syncCb).not.toBeChecked();
  }

  if (opts.assertLayout !== false) {
    await assertCleanLayout(page, "Create Workshop Wizard");
  }

  await expect(page.locator("#wizard-sticky-summary #submit-create-btn")).toBeVisible();
  await page.click("#wizard-sticky-summary #submit-create-btn");
  await expect(page.locator("#view-facilitator")).toBeVisible();
  await expect(page.locator("#fac-game-name")).toContainText(gameName);

  const gameId = (await page.locator("#fac-game-id-text").innerText()).trim();
  expect(gameId).toMatch(/^game_/);

  const rootE2eeKey = await page.evaluate(
    (gId) => sessionStorage.getItem(`cutover_e2ee_key_${gId}`) || "",
    gameId
  );

  const playerLinks = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('#fac-player-links-list [data-action="open-player-link"]'));
    return btns.map((btn) => ({
      href: window.facilitator?.getResolvedPlayerLinkUrl?.(Number(btn.dataset.playerIndex)) || "",
      text: btn.textContent.trim(),
    }));
  });
  expect(playerLinks.length).toBeGreaterThanOrEqual(2);

  const linksDomHtml = await page.locator("#fac-player-links-list").innerHTML();
  for (const pl of playerLinks) {
    const hashPart = new URL(pl.href, "http://127.0.0.1").hash;
    const [, , tokenPart = "", subkeyPart = ""] = hashPart.split(":");
    if (tokenPart) expect(linksDomHtml).not.toContain(tokenPart);
    if (subkeyPart) expect(linksDomHtml).not.toContain(subkeyPart);
  }

  if (allowServerSync) {
    expect(rootE2eeKey).toMatch(/^[0-9a-f]{64}$/i);
    for (const pl of playerLinks) {
      const hashPart = new URL(pl.href, "http://127.0.0.1").hash;
      expect(hashPart).toMatch(/^#player:[^:]+:[^:]+:[0-9a-f]{64}$/i);
      expect(hashPart).not.toContain(rootE2eeKey);
    }
  }

  return {
    gameId,
    gameName,
    password,
    rootE2eeKey,
    facilitatorUrl: page.url(),
    playerLinks,
  };
}

/**
 * Inspects rendered geometry across all visible inputs, selects, textareas,
 * buttons, modals, and the document root to verify there is no horizontal
 * overflow, no crushed/truncated form fields, and no off-screen clipping.
 */
export async function assertCleanLayout(page, label) {
  const report = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const issues = [];

    const docScrollW = document.documentElement.scrollWidth;
    if (docScrollW > vw + 2) {
      issues.push(`Document horizontal overflow: scrollWidth=${docScrollW} > innerWidth=${vw}`);
    }

    const isVisible = (el) => {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    // Check visible form controls: text inputs, number/password/search inputs, textareas, selects
    const controls = document.querySelectorAll("input, textarea, select");
    for (const el of controls) {
      if (!isVisible(el)) continue;
      if (el.closest(".is-hidden")) continue;
      if (el.closest("dialog:not([open]):not(.open)")) continue;
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (["hidden", "checkbox", "radio", "color", "file"].includes(type)) continue;

      const r = el.getBoundingClientRect();
      const idOrCls = el.id ? `#${el.id}` : el.className || el.tagName;

      if (r.right > vw + 2 || r.left < -2) {
        issues.push(`Control ${idOrCls} overflows viewport horizontally: left=${Math.round(r.left)}, right=${Math.round(r.right)}, vw=${vw}`);
      }

      const tag = el.tagName.toLowerCase();
      if (tag === "textarea") {
        if (r.width < 140 || r.height < 42) {
          issues.push(`Textarea ${idOrCls} too small: ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
      } else if (type === "number") {
        if (r.width < 52 || r.height < 26) {
          issues.push(`Number input ${idOrCls} too small: ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
      } else if (tag === "select") {
        if (r.width < 65 || r.height < 22) {
          issues.push(`Select ${idOrCls} too small: ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
      } else {
        if (r.width < 100 || r.height < 26) {
          issues.push(`Input ${idOrCls} too cramped: ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
      }

      // Check containment within parent modal/panel if inside one
      const container = el.closest(".modal-box, .panel, .group-card, .facilitator-threat-card, .merged-threat-card");
      if (container && isVisible(container)) {
        const cr = container.getBoundingClientRect();
        if (r.right > cr.right + 4 || r.left < cr.left - 4) {
          issues.push(`Control ${idOrCls} overflows its container (${container.className}): elRight=${Math.round(r.right)} > containerRight=${Math.round(cr.right)}`);
        }
      }
    }

    // Check open modal dialogs stay inside viewport
    const openDialogs = document.querySelectorAll("dialog.modal-overlay.open, dialog.modal-overlay[open]");
    for (const dlg of openDialogs) {
      if (!isVisible(dlg)) continue;
      const box = dlg.querySelector(".modal-card-wrapper, .modal-box");
      if (box && isVisible(box)) {
        const r = box.getBoundingClientRect();
        if (r.left < -2 || r.right > vw + 2) {
          issues.push(`Open modal ${dlg.id} overflows horizontally: left=${Math.round(r.left)}, right=${Math.round(r.right)}, vw=${vw}`);
        }
        if (r.top < -2 || r.bottom > vh + 4) {
          issues.push(`Open modal ${dlg.id} overflows vertically: top=${Math.round(r.top)}, bottom=${Math.round(r.bottom)}, vh=${vh}`);
        }
        if (box.scrollWidth > box.clientWidth + 4) {
          issues.push(`Open modal ${dlg.id} internal horizontal scroll: scrollWidth=${box.scrollWidth} > clientWidth=${box.clientWidth}`);
        }
      }
    }

    return { vw, vh, docScrollW, issues };
  });

  expect(report.issues, `Layout issues in "${label}":\n${report.issues.join("\n")}`).toEqual([]);
}

/**
 * Verifies the Radial Triage Wheel (#triage-drag-dock.active) renders properly:
 * header sits above board, board is square/centered, spokes & nodes form a
 * non-overlapping radial ring inside the viewport, and labels are not clipped.
 */
export async function assertTriageWheelGeometry(page, expectedBuckets) {
  await expect(page.locator("#triage-drag-dock.active")).toBeVisible();
  await expect(page.locator("#triage-wheel-board")).toBeVisible();
  await page.waitForFunction(() => {
    const d = document.getElementById("triage-drag-dock");
    return d && d.classList.contains("active") && parseFloat(getComputedStyle(d).opacity) >= 0.99;
  });

  const metrics = await page.evaluate((expCount) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const dock = document.getElementById("triage-drag-dock");
    const wrapper = dock.querySelector(".triage-wheel-wrapper");
    const header = dock.querySelector(".triage-wheel-header");
    const closeBtn = dock.querySelector(".triage-wheel-close-btn");
    const board = document.getElementById("triage-wheel-board");
    const svg = board.querySelector(".triage-wheel-svg");
    const center = board.querySelector(".triage-wheel-center");
    const nodes = Array.from(board.querySelectorAll(".triage-wheel-node"));
    const spokes = Array.from(svg.querySelectorAll("line"));

    const dockStyle = window.getComputedStyle(dock);
    const dockRect = dock.getBoundingClientRect();
    const wrapperRect = wrapper.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const closeRect = closeBtn.getBoundingClientRect();
    const boardRect = board.getBoundingClientRect();
    const centerRect = center.getBoundingClientRect();

    const issues = [];
    if (parseFloat(dockStyle.opacity) < 0.99 || dockStyle.visibility !== "visible") {
      issues.push(`Dock not visible: opacity=${dockStyle.opacity}, visibility=${dockStyle.visibility}`);
    }
    if (dockRect.width < vw - 10 || dockRect.height < vh - 10) {
      issues.push(`Dock is not fullscreen overlay: ${Math.round(dockRect.width)}x${Math.round(dockRect.height)} vs ${vw}x${vh}`);
    }
    if (headerRect.bottom > boardRect.top + 8) {
      issues.push(`Wheel header overlaps board instead of sitting above: headerBottom=${Math.round(headerRect.bottom)}, boardTop=${Math.round(boardRect.top)}`);
    }
    if (closeRect.width < 60 || closeRect.right > vw + 2) {
      issues.push(`Wheel close button broken: width=${Math.round(closeRect.width)}, right=${Math.round(closeRect.right)}`);
    }
    if (boardRect.width < 320 || boardRect.height < 320 || Math.abs(boardRect.width - boardRect.height) > 8) {
      issues.push(`Wheel board is not a square wheel: ${Math.round(boardRect.width)}x${Math.round(boardRect.height)}`);
    }
    if (spokes.length !== expCount) {
      issues.push(`Expected ${expCount} SVG spokes, got ${spokes.length}`);
    }
    if (nodes.length !== expCount) {
      issues.push(`Expected ${expCount} wheel nodes, got ${nodes.length}`);
    }

    const boardCx = boardRect.left + boardRect.width / 2;
    const boardCy = boardRect.top + boardRect.height / 2;
    const centerCx = centerRect.left + centerRect.width / 2;
    const centerCy = centerRect.top + centerRect.height / 2;
    if (Math.hypot(centerCx - boardCx, centerCy - boardCy) > 10) {
      issues.push(`Center hub not centered in board: (${Math.round(centerCx)},${Math.round(centerCy)}) vs (${Math.round(boardCx)},${Math.round(boardCy)})`);
    }
    if (centerRect.width < 95 || centerRect.height < 95) {
      issues.push(`Center hub too small: ${Math.round(centerRect.width)}x${Math.round(centerRect.height)}`);
    }

    const angles = [];
    const nodeBoxes = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const nr = node.getBoundingClientRect();
      const nCx = nr.left + nr.width / 2;
      const nCy = nr.top + nr.height / 2;
      const dist = Math.hypot(nCx - boardCx, nCy - boardCy);
      angles.push(Math.atan2(nCy - boardCy, nCx - boardCx));
      nodeBoxes.push({ idx: i, rect: nr, dist, name: node.dataset.bucketName });

      if (nr.width < 80 || nr.height < 28) {
        issues.push(`Wheel node ${i} (${node.dataset.bucketName}) too small/squashed: ${Math.round(nr.width)}x${Math.round(nr.height)}`);
      }
      if (dist < 100) {
        issues.push(`Wheel node ${i} (${node.dataset.bucketName}) collapsed too close to center (dist=${Math.round(dist)}px)`);
      }
      if (nr.left < -4 || nr.right > vw + 4 || nr.top < -4 || nr.bottom > vh + 4) {
        issues.push(`Wheel node ${i} (${node.dataset.bucketName}) clipped outside viewport: (${Math.round(nr.left)},${Math.round(nr.top)},${Math.round(nr.right)},${Math.round(nr.bottom)}) in ${vw}x${vh}`);
      }

      // Check overlap with center hub
      const cx = (centerRect.left + centerRect.right) / 2;
      const cy = (centerRect.top + centerRect.bottom) / 2;
      const hubRadius = Math.min(centerRect.width, centerRect.height) / 2 - 4;
      const closestX = Math.max(nr.left, Math.min(cx, nr.right));
      const closestY = Math.max(nr.top, Math.min(cy, nr.bottom));
      const overlapCenter = (cx - closestX) ** 2 + (cy - closestY) ** 2 < hubRadius * hubRadius;
      if (overlapCenter) {
        issues.push(`Wheel node ${i} (${node.dataset.bucketName}) overlaps center hub`);
      }

      // Check name text isn't horribly overflowing the pill node
      const nameEl = node.querySelector(".wheel-node-name");
      if (nameEl && nameEl.scrollWidth > nr.width + 6) {
        issues.push(`Wheel node ${i} name overflows pill: nameScrollW=${nameEl.scrollWidth}, nodeW=${Math.round(nr.width)}`);
      }
    }

    // Verify angles are separated around the wheel
    angles.sort((a, b) => a - b);
    for (let i = 0; i < angles.length; i++) {
      const next = i === angles.length - 1 ? angles[0] + Math.PI * 2 : angles[i + 1];
      const diffDeg = ((next - angles[i]) * 180) / Math.PI;
      if (diffDeg < 15) {
        issues.push(`Two wheel nodes stacked at near-identical angle (sep=${diffDeg.toFixed(1)}deg)`);
      }
    }

    // Verify active card preview beside the wheel on desktop (>= 1120px)
    const previewCard = dock.querySelector("#triage-wheel-card-preview .triage-wheel-preview-card");
    if (vw >= 1120) {
      if (!previewCard) {
        issues.push("Missing #triage-wheel-card-preview .triage-wheel-preview-card on desktop viewport");
      } else {
        const previewStyle = window.getComputedStyle(previewCard);
        const previewRect = previewCard.getBoundingClientRect();
        if (previewStyle.display === "none" || previewStyle.visibility === "hidden" || previewRect.width < 120 || previewRect.height < 120) {
          issues.push(`Wheel preview card hidden or undersized: ${Math.round(previewRect.width)}x${Math.round(previewRect.height)}`);
        }
        if (previewCard.getAttribute("data-card-id") !== null || previewCard.getAttribute("tabindex") !== null) {
          issues.push("Wheel preview card must not expose data-card-id or tabindex attributes");
        }
        const previewImg = previewCard.querySelector("img");
        if (!previewImg || !previewImg.complete || previewImg.naturalWidth <= 0) {
          issues.push("Wheel preview card image failed to load");
        }
        const overlapsBoard =
          previewRect.left < boardRect.right - 2 &&
          previewRect.right > boardRect.left + 2 &&
          previewRect.top < boardRect.bottom - 2 &&
          previewRect.bottom > boardRect.top + 2;
        if (overlapsBoard) {
          issues.push("Wheel preview card overlaps #triage-wheel-board");
        }
      }
    }

    return {
      vw,
      vh,
      wrapperRect: { w: Math.round(wrapperRect.width), h: Math.round(wrapperRect.height) },
      boardRect: { w: Math.round(boardRect.width), h: Math.round(boardRect.height) },
      nodesCount: nodes.length,
      issues,
    };
  }, expectedBuckets);

  expect(metrics.issues, `Triage Wheel geometry issues:\n${metrics.issues.join("\n")}`).toEqual([]);
  return metrics;
}
