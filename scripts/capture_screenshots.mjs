#!/usr/bin/env node
/**
 * Reproducible Playwright screenshot generator for Cutover v1.0.0 documentation.
 * Produces 5 1440x900 PNGs under docs/screenshots/:
 *   1. workspace-dark.png
 *   2. triage-wheel-dark.png
 *   3. card-detail-notes-dark.png
 *   4. showcase-light.png
 *   5. facilitator-dashboard-dark.png
 */
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 18086;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUT_DIR = path.join(REPO_ROOT, "docs", "screenshots");

async function waitForServer(url, server, getStderr, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (server.exitCode !== null) {
      throw new Error(`Cutover server exited early (code=${server.exitCode}): ${getStderr()}`);
    }
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Cutover server at ${url}. stderr: ${getStderr()}`);
}

async function stopServer(server) {
  if (!server || server.exitCode !== null) return;
  const exited = new Promise((resolve) => server.once("exit", resolve));
  server.kill("SIGTERM");
  await Promise.race([
    exited,
    new Promise((resolve) => setTimeout(() => {
      if (server.exitCode === null) server.kill("SIGKILL");
      resolve();
    }, 3000)),
  ]);
}

async function clearToasts(page) {
  await page.evaluate(() => {
    const tc = document.getElementById("toast-container");
    if (tc) tc.innerHTML = "";
  });
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "cutover-screenshots-"));
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const venvPy = path.join(REPO_ROOT, ".venv", "bin", "python");
  const pyBin = fs.existsSync(venvPy) ? venvPy : "python3";
  const server = spawn(pyBin, ["-B", "-m", "app.main"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(PORT),
      STORAGE_TYPE: "local",
      LOCAL_STORAGE_DIR: dataDir,
      RATE_LIMIT_ENABLED: "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderrTail = "";
  const appendTail = (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-4096);
  };
  server.stdout.on("data", () => {});
  server.stderr.on("data", appendTail);

  let browser;
  try {
    await waitForServer(BASE_URL, server, () => stderrTail.trim());
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem("cutover_lang", "en");
      localStorage.setItem("cutover_theme", "dark");
    });

    // 1. Create a realistic 2-group workshop via the wizard UI
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.click("#btn-hero-create");
    await page.waitForSelector("#view-create");
    await page.fill("#wizard-game-name", "Q4 SaaS & AI Migration Threat Model");
    await page.fill("#wizard-facilitator-name", "Lead Security Architect");
    await page.fill("#wizard-game-password", "WorkshopDemo!2026");

    // Select 24-card deck size
    await page.click('.deck-size-option[data-deck-size="24"]');

    // Pin Card #45 (Over-Scoped Integration API Key) & #14 (Prompt Injection) to Group 1
    // so sticky notes in screenshots match the exact threat card shown.
    await page.click('.wizard-group-advanced-details[data-gidx="0"] > summary');
    await page.fill('.wizard-forced-cards-input[data-gidx="0"]', "45, 14");

    // Ensure Cloud Sync is enabled for live dashboard & showcase screenshots
    const syncCb = page.locator("#wizard-allow-server-sync");
    if (await syncCb.isVisible() && !(await syncCb.isChecked())) {
      await syncCb.check();
    }

    await page.click("#wizard-sticky-summary #submit-create-btn");
    await page.waitForSelector("#view-facilitator");
    await page.waitForSelector('#fac-player-links-list [data-action="open-player-link"]');

    // Collect player invite links via resolved facilitator helper (secrets are excluded from DOM attributes)
    const playerLinks = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll('#fac-player-links-list [data-action="open-player-link"]'));
      return btns
        .map((btn) => ({ href: window.facilitator?.getResolvedPlayerLinkUrl?.(Number(btn.dataset.playerIndex)) || "" }))
        .filter((item) => Boolean(item.href));
    });
    if (playerLinks.length === 0) {
      throw new Error("No player invite links found in facilitator view");
    }

    // 2. Open the Group 1 player who received pinned Card #45
    const playerPage = await context.newPage();
    await playerPage.goto(playerLinks[0].href, { waitUntil: "networkidle" });
    await playerPage.waitForSelector("#view-player");
    await playerPage.waitForSelector("#player-hand-grid .playing-card");
    if ((await playerPage.locator('#player-hand-grid .playing-card[data-card-id="45"]').count()) === 0 && playerLinks[1]) {
      await playerPage.goto(playerLinks[1].href, { waitUntil: "networkidle" });
      await playerPage.waitForSelector("#view-player");
      await playerPage.waitForSelector("#player-hand-grid .playing-card");
    }

    // Move pinned Card #45 into "Requires Code Changes" (bucket index 2)
    const notedCardId = "45";
    const card45 = playerPage.locator('#player-hand-grid .playing-card[data-card-id="45"]');
    const codeChangesVal = await card45.locator(".card-quick-move option").nth(2).getAttribute("value");
    await card45.locator(".card-quick-move").selectOption(codeChangesVal);

    // Move 3 other cards into 3 other triage columns (option indices 1, 3, 4)
    const otherMovedIds = [];
    for (const optIdx of [1, 3, 4]) {
      const card = playerPage.locator('#player-hand-grid .playing-card:not([data-card-id="14"])').first();
      const cid = await card.getAttribute("data-card-id");
      const targetBucket = await card.locator(".card-quick-move option").nth(optIdx).getAttribute("value");
      await card.locator(".card-quick-move").selectOption(targetBucket);
      otherMovedIds.push(cid);
    }

    // Mark the first other moved card as Handled
    const handledCard = playerPage.locator(`#player-buckets-board .playing-card[data-card-id="${otherMovedIds[0]}"]`);
    await handledCard.locator(".btn-handled-toggle").click();

    // Add 2 contextually accurate sticky notes directly addressing Card #45 (Over-Scoped Integration API Key)
    const notedCard = playerPage.locator(`#player-buckets-board .playing-card[data-card-id="${notedCardId}"]`);
    await notedCard.locator(".card-body-text").click();
    await playerPage.waitForSelector("#card-modal-overlay.open");

    await playerPage.selectOption("#modal-new-note-priority", "P1");
    await playerPage.fill("#modal-new-note-owner", "@SecOps");
    await playerPage.fill("#modal-new-note-input", "Replace Admin API keys with scoped OAuth tokens and enforce 90-day rotation before cutover.");
    await playerPage.click('[data-action="submit-new-note"]');

    await playerPage.selectOption("#modal-new-note-priority", "P2");
    await playerPage.fill("#modal-new-note-owner", "@Platform");
    await playerPage.fill("#modal-new-note-input", "Add API gateway scope checks and SIEM alerts if a token calls unauthorized endpoints.");
    await playerPage.click('[data-action="submit-new-note"]');

    // Screenshot 3: Card Detail Modal + Sticky Notes (Dark Mode)
    await clearToasts(playerPage);
    await playerPage.evaluate(() => document.activeElement?.blur?.());
    await playerPage.screenshot({ path: path.join(OUT_DIR, "card-detail-notes-dark.png") });

    // Close modal for workspace & wheel shots
    await playerPage.keyboard.press("Escape");
    await playerPage.waitForSelector("#card-modal-overlay", { state: "hidden" });

    // Screenshot 1: Player Workspace (Dark Mode)
    await clearToasts(playerPage);
    await playerPage.evaluate(() => window.scrollTo(0, 0));
    await playerPage.screenshot({ path: path.join(OUT_DIR, "workspace-dark.png") });

    // Screenshot 2: Radial Triage Wheel (Dark Mode)
    const wheelCard = playerPage.locator("#player-hand-grid .playing-card").first();
    await wheelCard.focus();
    await playerPage.keyboard.press("w");
    await playerPage.waitForFunction(() => {
      const d = document.getElementById("triage-drag-dock");
      const preview = document.querySelector("#triage-wheel-card-preview .triage-wheel-preview-card");
      const img = preview?.querySelector("img");
      const imgReady = !img || (img.complete && img.naturalWidth > 0);
      return d && d.classList.contains("active") && parseFloat(getComputedStyle(d).opacity) >= 0.99 && !!preview && imgReady;
    });
    // Hover over a prominent outer wheel node so spoke & header highlight
    const targetNode = playerPage.locator("#triage-wheel-board .triage-wheel-node").nth(1);
    const box = await targetNode.boundingBox();
    if (box) {
      await playerPage.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await playerPage.waitForTimeout(260);
    }
    await clearToasts(playerPage);
    await playerPage.screenshot({ path: path.join(OUT_DIR, "triage-wheel-dark.png") });

    await playerPage.keyboard.press("Escape");
    await playerPage.waitForSelector("#triage-drag-dock.active", { state: "detached" });
    await playerPage.waitForTimeout(400);
    await playerPage.close();

    // 3. Refresh Facilitator Dashboard to pull latest synced player progress
    await page.bringToFront();
    await page.evaluate(async () => {
      const gid = window.facilitator?.getGameId?.();
      if (gid && window.facilitator?.loadFacilitatorView) {
        await window.facilitator.loadFacilitatorView(gid);
      }
    });
    await page.waitForFunction(() => {
      const kpis = document.getElementById("fac-summary-kpis");
      return kpis && kpis.innerText.includes("4 /");
    });

    // Screenshot 5: Facilitator Dashboard (Dark Mode, mask local LAN IP)
    await clearToasts(page);
    await page.evaluate(() => {
      const lanBtn = document.querySelector('[data-action="set-facilitator-host-pref"][data-arg="lan"]');
      if (lanBtn) lanBtn.innerHTML = lanBtn.innerHTML.replace(/\d+\.\d+\.\d+\.\d+/g, "192.168.1.50");
      const kpis = document.getElementById("fac-summary-kpis");
      if (kpis) {
        const navH = document.querySelector(".navbar")?.getBoundingClientRect().height || 64;
        const y = kpis.getBoundingClientRect().top + window.scrollY - navH - 12;
        window.scrollTo({ top: Math.max(0, y), behavior: "instant" });
      }
    });
    await page.screenshot({ path: path.join(OUT_DIR, "facilitator-dashboard-dark.png") });

    // 4. Switch to Light Theme & open Showcase for the noted card
    await page.click("#theme-btn-light");
    await page.evaluate((cid) => {
      window.facilitator?.openShowcaseForCard?.(cid);
    }, notedCardId);
    await page.waitForSelector("#showcase-modal-overlay.open");
    await clearToasts(page);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.screenshot({ path: path.join(OUT_DIR, "showcase-light.png") });

    const files = fs.readdirSync(OUT_DIR).filter((f) => f.endsWith(".png")).sort();
    for (const f of files) {
      const kb = (fs.statSync(path.join(OUT_DIR, f)).size / 1024).toFixed(1);
      console.log(`Captured ${f}: ${kb} KB`);
    }
  } finally {
    if (browser) await browser.close();
    await stopServer(server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
