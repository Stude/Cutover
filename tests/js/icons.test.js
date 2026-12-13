import { describe, it, expect, beforeEach } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("icons.js unit tests", () => {
  beforeEach(() => {
    initTestEnvironment(["app/static/js/icons.js"]);
  });

  it("renders valid SVG markup for every defined icon without raw script tags", () => {
    const names = Object.keys(window.icons.ICONS);
    expect(names.length).toBeGreaterThan(30);
    for (const required of ["pin", "globe", "compass", "check-circle", "pause-circle", "wifi", "keyboard", "rocket", "award", "chevron-left", "chevron-right", "circle"]) {
      expect(window.icons.ICONS[required]).toBeTruthy();
    }

    for (const name of names) {
      const markup = window.icons.svg(name, 18, "extra-cls");
      expect(markup).toContain('<svg class="cutover-icon extra-cls"');
      expect(markup).toContain('width="18" height="18"');
      expect(markup).toContain('aria-hidden="true"');
      expect(markup).not.toContain("<script");
      expect(markup).not.toContain("onerror=");
    }
  });

  it("handles unknown icon names and non-numeric sizes safely", () => {
    const unknown = window.icons.svg("does-not-exist", "bad-size");
    expect(unknown).toContain('width="16" height="16"');
    expect(unknown).toContain("></svg>");
  });

  it("hydrates .icon-slot[data-icon] elements inside a given root element and skips invalid names", () => {
    document.body.innerHTML = `
      <div id="scope">
        <span class="icon-slot" data-icon="shield" data-icon-size="20"></span>
        <span class="icon-slot" data-icon="lock"></span>
        <span class="icon-slot" data-icon="nonexistent">fallback</span>
      </div>
      <span id="outside" class="icon-slot" data-icon="check">untouched</span>
    `;

    const scope = document.getElementById("scope");
    window.icons.hydrate(scope);

    const slots = scope.querySelectorAll(".icon-slot");
    expect(slots[0].innerHTML).toContain('width="20" height="20"');
    expect(slots[0].innerHTML).toContain("#icon-shield");
    expect(slots[1].innerHTML).toContain('width="15" height="15"');
    expect(slots[2].textContent).toBe("fallback");
    expect(document.getElementById("outside").textContent).toBe("untouched");

    // Default document scope hydration
    window.icons.hydrate();
    expect(document.getElementById("outside").innerHTML).toContain("#icon-check");
  });
});
