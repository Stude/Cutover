/**
 * Workshop Timer Module for Cutover.
 * Provides a floating workshop countdown timer with custom durations, presets,
 * pause/resume controls, expiry alerts, and LAN clock synchronization between
 * facilitator and players.
 */

(function (window) {
  "use strict";

let timerSeconds = 15 * 60;
let durationSeconds = 15 * 60;
let timerRunning = false;
let timerInterval = null;
let activeGameId = null;
let isFacilitator = false;
let _isPushingTimer = false;
let serverTimeOffset = 0; // server_time - client_time
let timerSyncInterval = null;
let currentPollingIntervalMs = 5000;

function adjustPollingInterval(isRunning) {
  if (!activeGameId) return;
  const targetMs = isRunning ? 5000 : 15000;
  if (currentPollingIntervalMs === targetMs && timerSyncInterval) return;
  currentPollingIntervalMs = targetMs;
  if (timerSyncInterval) {
    clearInterval(timerSyncInterval);
    timerSyncInterval = setInterval(syncWithServer, targetMs);
  }
}

function updateTimerDisplay() {
  const el = document.getElementById("timer-display");
  if (!el) return;
  const m = Math.floor(timerSeconds / 60);
  const s = timerSeconds % 60;
  const timeStr = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  const textEl = document.getElementById("timer-display-text");
  if (textEl) {
    textEl.textContent = timeStr;
  } else {
    el.textContent = timeStr;
  }
  el.setAttribute(
    "aria-label",
    window.i18n.t("timer_remaining_aria", { minutes: m, seconds: s })
  );
}

function updateTimerToggleBtn() {
  const btn = document.getElementById("btn-timer-toggle");
  if (!btn) return;
  const label = timerRunning
    ? window.i18n.t("timer_pause_btn")
    : window.i18n.t("timer_start_btn");
  btn.setAttribute("title", label);
  btn.setAttribute("aria-label", label);
  const iconSlot = btn.querySelector(".icon-slot");
  if (iconSlot) {
    const iconName = timerRunning ? "pause" : "play";
    iconSlot.setAttribute("data-icon", iconName);
    if (window.icons?.svg) {
      iconSlot.innerHTML = window.icons.svg(iconName, iconSlot.getAttribute("data-icon-size") || 13);
    }
  } else {
    btn.textContent = label;
  }
}

function showTimerExpiredAlert() {
  const msg = window.i18n.t("timer_expired_toast");
  const display = document.getElementById("timer-display");
  if (display) {
    display.classList.add("timer-expired-pulse");
    setTimeout(() => display.classList.remove("timer-expired-pulse"), 5000);
  }
  if (window.utils?.announceToScreenReader) {
    window.utils.announceToScreenReader(msg);
  }
  if (window.utils?.showToast) {
    window.utils.showToast(msg, "warning", { duration: 6000 });
  } else if (window.utils?.showAppConfirm) {
    window.utils.showAppConfirm(window.i18n.t("timer_expired_title"), msg, true);
  }
}

function getFacilitatorCredentials() {
  if (!activeGameId) return { master_token: "" };
  const mt = window.utils?.storage?.getSession("master_token_" + activeGameId, "") || "";
  return { master_token: mt };
}

function _applyFacilitatorRoleUI(syncText, controlsButtons, playerNotice) {
  if (syncText) {
    syncText.textContent = window.i18n.t("timer_lan_sync_active_title");
    syncText.dataset.i18n = "timer_lan_sync_active_title";
  }
  if (controlsButtons) controlsButtons.style.display = "flex";
  if (playerNotice) playerNotice.style.display = "none";
}

function _applyPlayerRoleUI(syncText, controlsButtons, playerNotice) {
  if (syncText) {
    syncText.textContent = window.i18n.t("timer_lan_synced_badge");
    syncText.dataset.i18n = "timer_lan_synced_badge";
  }
  if (controlsButtons) controlsButtons.style.display = "none";
  if (playerNotice) playerNotice.style.display = "block";
}

function updateTimerRoleUI() {
  const indicator = document.getElementById("timer-sync-indicator");
  const syncText = document.getElementById("timer-sync-text");
  const controlsButtons = document.getElementById("timer-controls-buttons");
  const playerNotice = document.getElementById("timer-player-notice");

  if (!activeGameId) {
    if (indicator) indicator.style.display = "none";
    if (controlsButtons) controlsButtons.style.display = "flex";
    if (playerNotice) playerNotice.style.display = "none";
    return;
  }

  if (indicator) indicator.style.display = "flex";

  if (isFacilitator) {
    _applyFacilitatorRoleUI(syncText, controlsButtons, playerNotice);
  } else {
    _applyPlayerRoleUI(syncText, controlsButtons, playerNotice);
  }
}

function _styleSyncPulseDot(dot, isOk) {
  if (!dot) return;
  dot.classList.toggle("timer-state-ok", Boolean(isOk));
  dot.classList.toggle("timer-state-warn", !isOk);
  dot.textContent = isOk ? "" : "!";
}

function _getSyncStatusAriaLabel(isOk) {
  return window.i18n.t(isOk ? "timer_sync_ok_aria" : "timer_sync_warn_aria");
}

function updateSyncStatusUI(isOk) {
  const dot = document.querySelector(".timer-pulse-dot");
  const indicator = document.querySelector(".timer-sync-indicator");
  _styleSyncPulseDot(dot, isOk);
  if (indicator) {
    indicator.setAttribute("aria-label", _getSyncStatusAriaLabel(isOk));
  }
}

function applyServerTimerState(state, serverTime) {
  if (!state) return;
  const nowClient = Date.now() / 1000;
  if (typeof serverTime === "number") {
    serverTimeOffset = serverTime - nowClient;
  }
  durationSeconds = state.duration_seconds || durationSeconds;
  const serverNow = nowClient + serverTimeOffset;
  const updatedAt = typeof state.updated_at === "number" ? state.updated_at : serverNow;
  let rem = typeof state.remaining_seconds === "number" ? state.remaining_seconds : timerSeconds;

  if (state.is_running) {
    const elapsed = Math.max(0, serverNow - updatedAt);
    rem = Math.max(0, Math.floor(rem - elapsed));
  }

  const wasRunning = timerRunning;
  const prevSeconds = timerSeconds;

  timerSeconds = rem;
  timerRunning = Boolean(state.is_running && rem > 0);

  if (timerRunning) {
    if (!timerInterval) {
      timerInterval = setInterval(tickLocalTimer, 1000);
    }
  } else if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }

  updateTimerDisplay();
  updateTimerToggleBtn();
  adjustPollingInterval(timerRunning);

  if (prevSeconds > 0 && rem === 0 && wasRunning) {
    showTimerExpiredAlert();
  }
}

let _lastTimerEtag = null;

async function syncWithServer() {
  if (!activeGameId || _isPushingTimer || (typeof document !== "undefined" && document.hidden)) return;
  try {
    const tStart = Date.now() / 1000;
    const creds = getFacilitatorCredentials();
    const headers = { "Cache-Control": "no-cache" };
    if (creds?.master_token) {
      headers["X-Master-Token"] = creds.master_token;
    }
    if (_lastTimerEtag) {
      headers["If-None-Match"] = _lastTimerEtag;
    }
    const resp = await fetch(`/api/games/${encodeURIComponent(activeGameId)}/timer`, {
      headers
    });
    if (resp.status === 304) {
      updateSyncStatusUI(true);
      return;
    }
    if (!resp.ok) {
      updateSyncStatusUI(false);
      if (resp.status === 404) {
        stopGameTimerSync();
      }
      return;
    }
    const respEtag = resp.headers?.get?.("ETag");
    if (respEtag) {
      _lastTimerEtag = respEtag;
    }
    const tEnd = Date.now() / 1000;
    const data = await resp.json();
    const midpoint = (tStart + tEnd) / 2;
    serverTimeOffset = (data.server_time || midpoint) - midpoint;
    applyServerTimerState(data.timer_state, data.server_time);
    updateSyncStatusUI(true);
  } catch (_) {
    updateSyncStatusUI(false);
  }
}

async function pushTimerStateToServer() {
  if (!activeGameId || !isFacilitator) return;
  _isPushingTimer = true;
  const creds = getFacilitatorCredentials();
  try {
    const payload = {
      remaining_seconds: timerSeconds,
      duration_seconds: durationSeconds,
      is_running: timerRunning,
      master_token: creds.master_token
    };
    const resp = await fetch(`/api/games/${encodeURIComponent(activeGameId)}/timer`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Master-Token": creds.master_token || ""
      },
      body: JSON.stringify(payload)
    });
    if (resp.ok) {
      const data = await resp.json();
      if (data && typeof data.server_time === "number") {
        serverTimeOffset = data.server_time - (Date.now() / 1000);
      }
      updateSyncStatusUI(true);
    } else {
      updateSyncStatusUI(false);
    }
  } catch (err) {
    console.warn("Timer push error:", err);
    updateSyncStatusUI(false);
  } finally {
    _isPushingTimer = false;
  }
}

function _announceOneMinuteLeft() {
  if (timerSeconds !== 60 || !window.utils?.announceToScreenReader) return;
  window.utils.announceToScreenReader(window.i18n.t("timer_one_min_remaining_toast"));
}

function tickLocalTimer() {
  if (!timerRunning) return;
  if (timerSeconds <= 0) {
    timerRunning = false;
    updateTimerToggleBtn();
    return;
  }
  timerSeconds--;
  updateTimerDisplay();
  _announceOneMinuteLeft();
  if (timerSeconds === 0) {
    timerRunning = false;
    updateTimerToggleBtn();
    showTimerExpiredAlert();
    if (activeGameId && isFacilitator) {
      pushTimerStateToServer();
    }
  }
}

function initGameTimer(gameId, isFac) {
  const isDemo = gameId === "sandbox_demo";
  activeGameId = isDemo ? null : gameId;
  isFacilitator = isDemo ? true : Boolean(isFac);
  _lastTimerEtag = null;

  updateTimerRoleUI();

  if (timerRunning && !timerInterval) {
    timerInterval = setInterval(tickLocalTimer, 1000);
  }

  if (timerSyncInterval) {
    clearInterval(timerSyncInterval);
    timerSyncInterval = null;
  }

  // Do not poll server for demo / offline sandbox
  if (!activeGameId) {
    return;
  }

  // Initial immediate fetch
  syncWithServer();

  // Adaptive polling interval: 5000ms when running, 15000ms when paused
  currentPollingIntervalMs = timerRunning ? 5000 : 15000;
  timerSyncInterval = setInterval(syncWithServer, currentPollingIntervalMs);
}

function stopGameTimerSync() {
  if (timerSyncInterval) {
    clearInterval(timerSyncInterval);
    timerSyncInterval = null;
  }
  activeGameId = null;
  isFacilitator = false;
  _lastTimerEtag = null;
  updateTimerRoleUI();
}

let _timerVisibilityBound = false;
if (typeof document !== "undefined" && !_timerVisibilityBound) {
  _timerVisibilityBound = true;
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && activeGameId) {
      syncWithServer();
    }
  });
}

function _notifyPlayerTimerSynced() {
  const msg = window.i18n.t("timer_player_synced_toast");
  window.utils?.announceToScreenReader?.(msg);
  window.utils?.showToast?.(msg, "info");
}

function toggleTimer() {
  if (activeGameId && !isFacilitator) {
    _notifyPlayerTimerSynced();
    return;
  }

  timerRunning = !timerRunning;
  if (timerRunning) {
    if (!timerInterval) {
      timerInterval = setInterval(tickLocalTimer, 1000);
    }
  } else if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  updateTimerToggleBtn();
  adjustPollingInterval(timerRunning);

  if (activeGameId && isFacilitator) {
    pushTimerStateToServer();
  }
}

function resetTimer(mins = 15) {
  if (activeGameId && !isFacilitator) return;
  timerRunning = false;
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  timerSeconds = mins * 60;
  durationSeconds = mins * 60;
  updateTimerDisplay();
  updateTimerToggleBtn();
  adjustPollingInterval(false);
  if (activeGameId && isFacilitator) {
    pushTimerStateToServer();
  }
}

function adjustCustomTimerSecs(delta) {
  const minsInput = document.getElementById("custom-timer-mins");
  const secsInput = document.getElementById("custom-timer-secs");
  let m = Number.parseInt(minsInput ? minsInput.value : "0", 10);
  let s = Number.parseInt(secsInput ? secsInput.value : "0", 10);
  if (Number.isNaN(m) || m < 0) m = 0;
  if (Number.isNaN(s) || s < 0) s = 0;

  const totalSecs = Math.max(0, m * 60 + s + delta);
  const newM = Math.floor(totalSecs / 60);
  const newS = totalSecs % 60;

  if (minsInput) minsInput.value = newM;
  if (secsInput) secsInput.value = newS < 10 ? `0${newS}` : String(newS);
}

function adjustCustomTimerMins(delta) {
  adjustCustomTimerSecs(delta * 60);
}

function _triggerInputEvent(el) {
  if (el?.dispatchEvent && typeof Event !== "undefined") {
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

function _handleSecsArrowDown(minsInput, secsInput, m) {
  minsInput.value = m > 0 ? m - 1 : 0;
  secsInput.value = m > 0 ? "59" : "00";
  _triggerInputEvent(secsInput);
}

function _handleSecsArrowUp(minsInput, secsInput, m) {
  minsInput.value = m + 1;
  secsInput.value = "00";
  _triggerInputEvent(secsInput);
}

function _handleSecsKeydown(e, secsInput, minsInput) {
  const s = Number.parseInt(secsInput.value || "0", 10);
  let m = Number.parseInt(minsInput.value || "0", 10);
  if (Number.isNaN(m) || m < 0) m = 0;

  if (e.key === "ArrowDown" && s <= 0) {
    e.preventDefault?.();
    _handleSecsArrowDown(minsInput, secsInput, m);
  } else if (e.key === "ArrowUp" && s >= 59) {
    e.preventDefault?.();
    _handleSecsArrowUp(minsInput, secsInput, m);
  }
}

function _handleSecsInputChange(secsInput, minsInput) {
  const raw = (secsInput.value || "").toString().trim();
  if (raw === "") return;
  let s = Number.parseInt(raw, 10);
  let m = Number.parseInt(minsInput.value || "0", 10);
  if (Number.isNaN(m) || m < 0) m = 0;

  if (s < 0) {
    if (m > 0) {
      m -= 1;
      s = 59;
    } else {
      s = 0;
    }
  } else if (s >= 60) {
    m += Math.floor(s / 60);
    s = s % 60;
  }
  minsInput.value = m;
  secsInput.value = s < 10 ? `0${s}` : String(s);
}

function _createThrottledWheelHandler(adjustFn) {
  let lastStepAt = 0;
  let accumY = 0;
  return (e) => {
    if (e.preventDefault) e.preventDefault();
    const now = Date.now();
    const dy = Number(e.deltaY) || 0;
    if (dy === 0) return;
    accumY += dy;
    if (now - lastStepAt < 80 && Math.abs(accumY) < 24) {
      return;
    }
    const dir = accumY > 0 ? -1 : 1;
    accumY = 0;
    lastStepAt = now;
    adjustFn(dir);
  };
}

function _bindSecsInputListeners(secsInput, minsInput) {
  secsInput.addEventListener("keydown", (e) => _handleSecsKeydown(e, secsInput, minsInput));

  const onInput = () => _handleSecsInputChange(secsInput, minsInput);
  secsInput.addEventListener("input", onInput);
  secsInput.addEventListener("change", onInput);

  secsInput.addEventListener("blur", () => {
    let s = Number.parseInt(secsInput.value || "0", 10);
    if (Number.isNaN(s) || s < 0) s = 0;
    if (s > 59) s = 59;
    secsInput.value = s < 10 ? `0${s}` : String(s);
  });

  secsInput.addEventListener("wheel", _createThrottledWheelHandler(adjustCustomTimerSecs), { passive: false });
}

function initCustomTimerInputs() {
  const minsInput = document.getElementById("custom-timer-mins");
  const secsInput = document.getElementById("custom-timer-secs");
  if (!secsInput || !minsInput) return;
  if (secsInput.dataset?.rolloverBound) return;
  if (secsInput.dataset) secsInput.dataset.rolloverBound = "true";

  if (secsInput.removeAttribute) {
    secsInput.removeAttribute("min");
  }

  if (secsInput.addEventListener) {
    _bindSecsInputListeners(secsInput, minsInput);
  }

  if (minsInput?.addEventListener) {
    minsInput.addEventListener("wheel", _createThrottledWheelHandler(adjustCustomTimerMins), { passive: false });
  }
}

function _populateCustomTimerModalInputs(minsInput, secsInput) {
  const m = Math.floor(timerSeconds / 60);
  const s = timerSeconds % 60;
  if (minsInput) minsInput.value = m;
  if (secsInput) secsInput.value = s < 10 ? `0${s}` : String(s);
}

function openCustomTimerModal() {
  if (activeGameId && !isFacilitator) {
    _notifyPlayerTimerSynced();
    return;
  }
  if (window.app?.closeTimerControls) {
    window.app.closeTimerControls();
  }
  const overlay = document.getElementById("timer-custom-modal-overlay");
  if (!overlay) return;

  const minsInput = document.getElementById("custom-timer-mins");
  const secsInput = document.getElementById("custom-timer-secs");
  _populateCustomTimerModalInputs(minsInput, secsInput);

  window.utils.openDialog(overlay);
  initCustomTimerInputs();
  if (minsInput?.select) minsInput.select();
}

function closeCustomTimerModal() {
  const overlay = document.getElementById("timer-custom-modal-overlay");
  if (!overlay) return;
  window.utils.closeDialog(overlay);
}

function applyCustomTimer(andStart = false) {
  const minsInput = document.getElementById("custom-timer-mins");
  const secsInput = document.getElementById("custom-timer-secs");
  let mins = Number.parseInt(minsInput ? minsInput.value : "15", 10);
  let secs = Number.parseInt(secsInput ? secsInput.value : "0", 10);
  if (Number.isNaN(mins) || mins < 0) mins = 0;
  if (Number.isNaN(secs) || secs < 0) secs = 0;
  if (secs > 59) {
    mins += Math.floor(secs / 60);
    secs = secs % 60;
  }
  const total = mins * 60 + secs;
  if (total <= 0) return;

  timerSeconds = total;
  durationSeconds = total;
  timerRunning = Boolean(andStart);
  updateTimerDisplay();
  updateTimerToggleBtn();
  closeCustomTimerModal();

  if (timerRunning) {
    if (!timerInterval) {
      timerInterval = setInterval(tickLocalTimer, 1000);
    }
  } else if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  adjustPollingInterval(timerRunning);

  if (activeGameId && isFacilitator) {
    pushTimerStateToServer();
  }
}

// Global initialization
if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("DOMContentLoaded", () => {
    updateTimerDisplay();
    initCustomTimerInputs();
  });
}

if (typeof window !== "undefined" && window.addEventListener) {
  window.addEventListener("languageChanged", () => {
    updateTimerDisplay();
    updateTimerToggleBtn();
    updateTimerRoleUI();
  });
}

window.timer = {
  toggleTimer,
  resetTimer,
  adjustCustomTimerSecs,
  adjustCustomTimerMins,
  initCustomTimerInputs,
  setTimerMinutes: resetTimer,
  openCustomTimerModal,
  closeCustomTimerModal,
  applyCustomTimer,
  initGameTimer,
  stopGameTimerSync,
  applyServerTimerState,
  syncWithServer,
  pushTimerStateToServer,
  getTimerSeconds: () => timerSeconds,
  getDurationSeconds: () => durationSeconds,
  isTimerRunning: () => timerRunning
};
})(window);
