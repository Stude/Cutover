import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

const THEME_INIT_PATH = path.resolve(process.cwd(), "app/static/js/theme_init.js");
const THEME_INIT_CODE = fs.readFileSync(THEME_INIT_PATH, "utf-8");

function runThemeInit() {
  new vm.Script(THEME_INIT_CODE, { filename: THEME_INIT_PATH }).runInThisContext();
}

describe("theme_init.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment([]);
    delete document.documentElement.dataset.theme;
  });

  it("applies explicit light and dark themes and updates meta theme-color", () => {
    const meta = document.createElement("meta");
    meta.id = "meta-theme-color";
    document.head.appendChild(meta);

    window.utils = { storage: { get: vi.fn(() => "light") } };
    runThemeInit();
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(meta.getAttribute("content")).toBe("#f8fafc");

    window.utils = { storage: { get: vi.fn(() => "dark") } };
    runThemeInit();
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(meta.getAttribute("content")).toBe("#0b0c10");
  });

  it("resolves auto theme using prefers-color-scheme matchMedia", () => {
    window.utils = { storage: { get: vi.fn(() => "auto") } };
    window.matchMedia = vi.fn(() => ({ matches: true }));
    runThemeInit();
    expect(document.documentElement.dataset.theme).toBe("light");

    window.matchMedia = vi.fn(() => ({ matches: false }));
    runThemeInit();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("handles storage errors gracefully without throwing", () => {
    window.utils = {
      storage: {
        get: vi.fn(() => {
          throw new Error("storage unavailable");
        }),
      },
    };
    expect(() => runThemeInit()).not.toThrow();
  });
});
