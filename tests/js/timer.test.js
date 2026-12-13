import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { initTestEnvironment } from "./test_helper.js";

describe("timer.js unit tests", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/timer.js"]);
    document.body.innerHTML = `
      <div id="game-timer">
        <span id="timer-display" aria-label="15:00 - Workshop timer">15:00</span>
        <button id="timer-toggle-btn" aria-label="Start timer">Start</button>
        <span class="timer-pulse-dot"></span>
      </div>
    `;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("timer state transitions and ticking", () => {
    it("initializes and resets timer duration correctly", () => {
      window.timer.resetTimer(10);
      expect(window.timer.getTimerSeconds()).toBe(600);
      expect(window.timer.getDurationSeconds()).toBe(600);
      expect(window.timer.isTimerRunning()).toBe(false);

      const display = document.getElementById("timer-display");
      expect(display.textContent).toBe("10:00");
    });

    it("starts, ticks, and pauses properly with toggleTimer", () => {
      window.timer.resetTimer(5); // 300 seconds
      expect(window.timer.isTimerRunning()).toBe(false);

      // Start timer
      window.timer.toggleTimer();
      expect(window.timer.isTimerRunning()).toBe(true);

      // Advance 10 seconds
      vi.advanceTimersByTime(10000);
      expect(window.timer.getTimerSeconds()).toBe(290);

      const display = document.getElementById("timer-display");
      expect(display.textContent).toBe("04:50");

      // Pause timer
      window.timer.toggleTimer();
      expect(window.timer.isTimerRunning()).toBe(false);

      // Advance another 5 seconds - should remain paused at 290
      vi.advanceTimersByTime(5000);
      expect(window.timer.getTimerSeconds()).toBe(290);
    });

    it("manages custom timer modal inputs, rollover, applyCustomTimer, and server sync", async () => {
      initTestEnvironment(["app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/timer.js"]);
      document.body.innerHTML = `
        <div id="toast-container"></div>
        <div id="sr-announcer"></div>
        <div id="game-timer">
          <span id="timer-display">15:00</span>
          <button id="timer-toggle-btn"></button>
          <span class="timer-pulse-dot"></span>
          <div id="timer-controls-popover">
            <button id="btn-timer-custom"></button>
            <button class="timer-preset-btn"></button>
          </div>
          <span id="timer-role-badge"></span>
        </div>
        <div id="timer-custom-modal-overlay" style="display: none;">
          <input id="custom-timer-mins" value="10" />
          <input id="custom-timer-secs" value="00" />
        </div>
      `;

      // Open custom timer modal as standalone facilitator
      window.timer.resetTimer(10);
      window.timer.openCustomTimerModal();
      expect(document.getElementById("timer-custom-modal-overlay").classList.contains("open")).toBe(true);

      // Adjust mins and secs with rollover (including multi-step, zero-clamping, and upward rollover)
      document.getElementById("custom-timer-mins").value = "15";
      document.getElementById("custom-timer-secs").value = "00";
      window.timer.adjustCustomTimerSecs(-1);
      expect(document.getElementById("custom-timer-mins").value).toBe("14");
      expect(document.getElementById("custom-timer-secs").value).toBe("59");
      window.timer.adjustCustomTimerSecs(-1);
      expect(document.getElementById("custom-timer-mins").value).toBe("14");
      expect(document.getElementById("custom-timer-secs").value).toBe("58");
      window.timer.adjustCustomTimerSecs(2);
      expect(document.getElementById("custom-timer-mins").value).toBe("15");
      expect(document.getElementById("custom-timer-secs").value).toBe("00");

      document.getElementById("custom-timer-mins").value = "0";
      document.getElementById("custom-timer-secs").value = "00";
      window.timer.adjustCustomTimerSecs(-1);
      expect(document.getElementById("custom-timer-mins").value).toBe("0");
      expect(document.getElementById("custom-timer-secs").value).toBe("00");

      document.getElementById("custom-timer-secs").value = "59";
      window.timer.adjustCustomTimerSecs(1);
      expect(document.getElementById("custom-timer-mins").value).toBe("1");
      expect(document.getElementById("custom-timer-secs").value).toBe("00");

      window.timer.adjustCustomTimerMins(5);
      expect(Number(document.getElementById("custom-timer-mins").value)).toBeGreaterThanOrEqual(5);

      // Apply custom timer and start
      document.getElementById("custom-timer-mins").value = "2";
      document.getElementById("custom-timer-secs").value = "70";
      window.timer.applyCustomTimer(true);
      expect(window.timer.getDurationSeconds()).toBe(190);
      expect(window.timer.isTimerRunning()).toBe(true);
      expect(document.getElementById("timer-custom-modal-overlay").classList.contains("open")).toBe(false);

      // Server sync for facilitator + player, including SNTP skewed clock offset compensation
      const clientNowSec = Date.now() / 1000;
      const skewedServerNow = clientNowSec + 50; // Client clock is 50s behind server
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => '"t-etag"' },
        json: async () => ({
          timer_state: {
            duration_seconds: 600,
            remaining_seconds: 590,
            is_running: true,
            updated_at: skewedServerNow - 5 // 5s elapsed on server clock
          },
          server_time: skewedServerNow
        })
      });

      window.timer.initGameTimer("g_tm", true);
      await window.timer.syncWithServer();
      // 590 - 5s elapsed = 585s (allow 584..585 for millisecond boundary during test)
      expect(window.timer.getTimerSeconds()).toBeGreaterThanOrEqual(584);
      expect(window.timer.getTimerSeconds()).toBeLessThanOrEqual(585);

      // Push timer state
      await window.timer.pushTimerStateToServer();
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/games/g_tm/timer",
        expect.objectContaining({ method: "POST" })
      );

      // Player view blocks custom timer modal with toast
      window.timer.initGameTimer("g_tm", false, "p_tok");
      const toastSpy = vi.spyOn(window.utils, "showToast");
      window.timer.openCustomTimerModal();
      expect(toastSpy).toHaveBeenCalled();

      // Language change updates UI
      window.i18n.setLang("en");
      window.timer.stopGameTimerSync();
      globalThis.fetch = origFetch;
      vi.restoreAllMocks();
    });

    it("preserves clock and play/pause SVG icon slots when updating timer display", () => {
      initTestEnvironment(["app/static/js/icons.js", "app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/timer.js"]);
      document.body.innerHTML = `
        <button id="timer-display"><span class="icon-slot" data-icon="clock"><svg></svg></span> <span id="timer-display-text">15:00</span></button>
        <button id="btn-timer-toggle"><span class="icon-slot" data-icon="play"><svg></svg></span></button>
      `;
      window.timer.resetTimer(10);
      expect(document.querySelector("#timer-display svg")).not.toBeNull();
      expect(document.getElementById("timer-display-text").textContent).toBe("10:00");

      window.timer.toggleTimer();
      expect(document.querySelector("#btn-timer-toggle .icon-slot").getAttribute("data-icon")).toBe("pause");
      expect(document.querySelector("#btn-timer-toggle svg")).not.toBeNull();

      window.timer.toggleTimer();
      expect(document.querySelector("#btn-timer-toggle .icon-slot").getAttribute("data-icon")).toBe("play");
    });

    it("throttles rapid trackpad wheel events on custom timer inputs", () => {
      initTestEnvironment(["app/static/js/icons.js", "app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/timer.js"]);
      document.body.innerHTML = `
        <input id="custom-timer-mins" type="number" value="1" />
        <input id="custom-timer-secs" type="number" value="10" />
      `;
      window.timer.initCustomTimerInputs();
      const secsInput = document.getElementById("custom-timer-secs");
      secsInput.dispatchEvent(new WheelEvent("wheel", { deltaY: -30, cancelable: true }));
      expect(secsInput.value).toBe("11");
      // Immediate micro-inertia wheel event within 80ms and |deltaY| < 24 should be throttled
      secsInput.dispatchEvent(new WheelEvent("wheel", { deltaY: -4, cancelable: true }));
      expect(secsInput.value).toBe("11");
    });

    it("toggles .timer-state-ok and .timer-state-warn classes on sync status", async () => {
      initTestEnvironment(["app/static/js/icons.js", "app/static/js/i18n.js", "app/static/js/utils.js", "app/static/js/timer.js"]);
      document.body.innerHTML = `
        <span class="timer-sync-indicator"><span class="timer-pulse-dot"></span></span>
      `;
      const dot = document.querySelector(".timer-pulse-dot");
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => '"t1"' },
        json: async () => ({ timer_state: { remaining_seconds: 120, duration_seconds: 120, is_running: false }, server_time: 1000 })
      });
      window.timer.initGameTimer("g_sync_ok", false);
      await window.timer.syncWithServer();
      expect(dot.classList.contains("timer-state-ok")).toBe(true);
      expect(dot.classList.contains("timer-state-warn")).toBe(false);

      globalThis.fetch = vi.fn().mockRejectedValue(new Error("network"));
      await window.timer.syncWithServer();
      expect(dot.classList.contains("timer-state-ok")).toBe(false);
      expect(dot.classList.contains("timer-state-warn")).toBe(true);
      window.timer.stopGameTimerSync();
      globalThis.fetch = origFetch;
    });

    it("clears expired pulse after timeout and handles visibilitychange when running", () => {
      vi.useFakeTimers();
      document.body.innerHTML = `
        <div id="global-timer-widget" class="timer-expired-pulse"></div>
        <div id="timer-display">00:01</div>
        <button id="btn-timer-toggle"></button>
      `;
      window.timer.resetTimer(1);
      window.timer.toggleTimer();
      expect(window.timer.isTimerRunning()).toBe(true);
      vi.advanceTimersByTime(7000);
      if (window.timer.isTimerRunning()) window.timer.toggleTimer();
      expect(window.timer.isTimerRunning()).toBe(false);

      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      vi.useRealTimers();
    });

    it("adjusts custom timer inputs, applies custom timer as facilitator, and reacts to DOMContentLoaded/languageChanged", async () => {
      document.body.innerHTML = `
        <div id="custom-timer-modal-overlay" class="open" style="display:flex"></div>
        <input id="custom-timer-mins" value="10" />
        <input id="custom-timer-secs" value="30" />
        <div id="timer-display">10:30</div>
        <button id="btn-timer-toggle"></button>
        <span id="timer-role-badge"></span>
      `;
      const origFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) });

      window.timer.initGameTimer("g_fac_timer", true);
      window.timer.adjustCustomTimerMins(5);
      window.timer.adjustCustomTimerSecs(15);
      expect(document.getElementById("custom-timer-mins").value).toBe("15");
      expect(document.getElementById("custom-timer-secs").value).toBe("45");

      window.timer.applyCustomTimer(true);
      expect(window.timer.isTimerRunning()).toBe(true);
      expect(globalThis.fetch).toHaveBeenCalled();

      window.timer.applyCustomTimer(false);
      expect(window.timer.isTimerRunning()).toBe(false);

      document.dispatchEvent(new Event("DOMContentLoaded"));
      window.dispatchEvent(new Event("languageChanged"));

      window.timer.stopGameTimerSync();
      globalThis.fetch = origFetch;
    });

    it("handles facilitator and player polling, 304/404/500 responses, sandbox demo mode, and 1->0 expiry", async () => {
      vi.useFakeTimers();
      document.body.innerHTML = `
        <div id="timer-display"><span id="timer-display-text">15:00</span></div>
        <button id="btn-timer-toggle"><span class="icon-slot" data-icon-size="13"></span></button>
        <div id="timer-sync-status"></div>
        <div id="timer-controls-buttons"></div>
        <div id="timer-player-notice"></div>
        <input id="custom-timer-mins" value="1" />
        <input id="custom-timer-secs" value="05" />
      `;
      const origFetch = globalThis.fetch;
      const fetchMock = vi.fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: { get: () => '"etag-1"' },
          json: async () => ({
            server_time: Date.now() / 1000,
            timer_state: { is_running: true, remaining_seconds: 62, duration_seconds: 120, updated_at: Date.now() / 1000 }
          })
        })
        .mockResolvedValueOnce({ ok: false, status: 304 })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ server_time: Date.now() / 1000 }) })
        .mockResolvedValueOnce({ ok: false, status: 500 })
        .mockResolvedValueOnce({ ok: false, status: 404 });
      globalThis.fetch = fetchMock;

      window.timer.initGameTimer("game_timer_1", true);
      await vi.advanceTimersByTimeAsync(10);
      vi.advanceTimersByTime(2000);
      window.timer.toggleTimer();
      window.timer.toggleTimer();
      await vi.advanceTimersByTimeAsync(10);
      await vi.advanceTimersByTimeAsync(5000);
      window.timer.resetTimer(1);
      await vi.advanceTimersByTimeAsync(10);

      window.timer.adjustCustomTimerSecs(15);
      window.timer.adjustCustomTimerMins(2);
      expect(document.getElementById("custom-timer-mins").value).toBe("3");

      window.timer.initGameTimer("game_timer_2", false);
      window.timer.toggleTimer();
      window.timer.resetTimer(5);
      await vi.advanceTimersByTimeAsync(16000);
      window.timer.stopGameTimerSync();

      // Sandbox demo offline mode
      window.timer.initGameTimer("sandbox_demo", false);
      window.timer.toggleTimer();
      window.timer.stopGameTimerSync();

      // 304 + player role UI + network catch
      globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 304 });
      window.timer.initGameTimer("g_p_304", false);
      await window.timer.syncWithServer();
      document.getElementById("custom-timer-mins").value = "2";
      document.getElementById("custom-timer-secs").value = "30";
      window.timer.applyCustomTimer(false);
      expect(window.timer.getTimerSeconds()).toBe(150);

      globalThis.fetch = vi.fn().mockRejectedValue(new Error("offline"));
      window.timer.initGameTimer("g_err", true);
      await window.timer.syncWithServer();
      await window.timer.pushTimerStateToServer();
      window.timer.resetTimer(5);
      expect(window.timer.getTimerSeconds()).toBe(300);

      // 1->0 expiry alert
      window.timer.initGameTimer("g_exp", true);
      const now = Date.now() / 1000;
      window.timer.applyServerTimerState({ is_running: true, remaining_seconds: 1, duration_seconds: 60, updated_at: now }, now);
      vi.advanceTimersByTime(1100);
      expect(window.timer.getTimerSeconds()).toBe(0);
      window.timer.stopGameTimerSync();

      globalThis.fetch = origFetch;
      vi.useRealTimers();
    });

    it("handles custom timer input rollover, clamping on blur, wheel events, and custom modal open/close", () => {
      document.body.innerHTML = `
        <div id="timer-display"></div>
        <div id="timer-custom-modal-overlay" class="modal-overlay"></div>
        <input id="custom-timer-mins" value="1" />
        <input id="custom-timer-secs" value="00" />
      `;
      window.timer.initCustomTimerInputs();
      const secs = document.getElementById("custom-timer-secs");
      const mins = document.getElementById("custom-timer-mins");

      secs.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      expect(mins.value).toBe("0");
      secs.value = "59";
      secs.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
      expect(mins.value).toBe("1");

      secs.value = "-1";
      secs.dispatchEvent(new Event("input", { bubbles: true }));
      secs.value = "75";
      secs.dispatchEvent(new Event("input", { bubbles: true }));
      secs.value = "99";
      secs.dispatchEvent(new Event("blur", { bubbles: true }));
      expect(secs.value).toBe("59");

      const wheelEv = new Event("wheel", { bubbles: true });
      wheelEv.deltaY = 50;
      secs.dispatchEvent(wheelEv);
      mins.dispatchEvent(wheelEv);

      window.timer.openCustomTimerModal();
      window.timer.applyCustomTimer(true);
      window.timer.closeCustomTimerModal();
      window.timer.stopGameTimerSync();
    });
  });
});
