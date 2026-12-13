import fs from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const PORT = 18085;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const PYTHON_BIN = process.env.PYTHON || (fs.existsSync(".venv/bin/python") ? ".venv/bin/python" : "python3");
const E2E_STORAGE_DIR = process.env.E2E_STORAGE_DIR || "/tmp/cutover_e2e_data";
const SLOW_MO = Math.max(0, Number(process.env.E2E_SLOW_MO) || 0);

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.mjs",
  timeout: SLOW_MO > 0 ? Math.max(45_000, SLOW_MO * 500) : 45_000,
  expect: {
    timeout: 8_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    viewport: { width: 1440, height: 900 },
    ...(SLOW_MO > 0 ? { launchOptions: { slowMo: SLOW_MO } } : {}),
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
    },
  ],
  webServer: {
    command:
      `rm -rf "${E2E_STORAGE_DIR}" && mkdir -p "${E2E_STORAGE_DIR}" && ` +
      `HOST=127.0.0.1 PORT=${PORT} STORAGE_TYPE=local LOCAL_STORAGE_DIR="${E2E_STORAGE_DIR}" RATE_LIMIT_ENABLED=false SUPPORTED_LANGUAGES=en,la DEFAULT_LANGUAGE=en "${PYTHON_BIN}" -B -m app.main`,
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 20_000,
  },
});
