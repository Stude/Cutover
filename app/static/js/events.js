/**
 * Cutover - Centralized Event Delegation Module (events.js)
 * Enforces strict Content Security Policy (script-src-attr 'none').
 * Zero inline event handlers (no onclick, onsubmit, onchange, oninput, onkeydown, onblur).
 */
(function() {
  "use strict";

  // Action registry for delegated clicks
  const clickActions = {
    "resume-active-session": () => {
      if (window.app?.resumeActiveSession) window.app.resumeActiveSession();
    },
    "navigate": (el, e) => {
      e.preventDefault();
      const target = el.dataset.arg;
      if (target && window.app?.navigateTo) {
        window.app.navigateTo(target);
      } else if (target) {
        window.location.hash = target;
      }
    },
    "set-theme": (el) => {
      const theme = el.dataset.arg;
      if (window.app?.setTheme) window.app.setTheme(theme, true);
    },
    "set-lang": (el) => {
      const lang = el.dataset.arg;
      if (window.i18n?.setLang) window.i18n.setLang(lang);
    },
    "toggle-timer-controls": (el, e) => {
      if (window.app?.toggleTimerControls) window.app.toggleTimerControls(e);
    },
    "toggle-workshop-timer": () => {
      if (window.app?.toggleWorkshopTimer) window.app.toggleWorkshopTimer();
    },
    "reset-workshop-timer": (el) => {
      const mins = Number.parseInt(el.dataset.arg || "15", 10);
      if (window.app?.resetWorkshopTimer) window.app.resetWorkshopTimer(mins);
    },
    "open-custom-timer-modal": () => {
      if (window.timer?.openCustomTimerModal) window.timer.openCustomTimerModal();
    },
    "custom-timer-adjust-mins": (el) => {
      const delta = Number.parseInt(el.dataset.arg || "0", 10);
      if (window.app?.adjustCustomTimerMins) window.app.adjustCustomTimerMins(delta);
    },
    "custom-timer-preset": (el) => {
      const mins = Number.parseInt(el.dataset.mins || "15", 10);
      const secs = Number.parseInt(el.dataset.secs || "0", 10);
      if (window.app?.setCustomTimerInputs) window.app.setCustomTimerInputs(mins, secs);
    },
    "custom-timer-apply": (el) => {
      const start = el.dataset.arg === "true";
      if (window.timer?.applyCustomTimer) window.timer.applyCustomTimer(start);
    },
    "toggle-password": (el) => {
      const targetId = el.dataset.target || el.dataset.arg;
      if (targetId && window.utils?.togglePasswordVisibility) {
        window.utils.togglePasswordVisibility(targetId, el);
      }
    },
    "generate-strong-password": () => {
      if (window.wizard?.generateStrongPassword) window.wizard.generateStrongPassword();
    },
    "copy-wizard-password": () => {
      const input = document.getElementById("wizard-game-password");
      if (!input || !input.value) {
        window.utils?.showToast?.(window.i18n.t("common_no_password_to_copy_toast"), "warning");
        return;
      }
      if (window.utils?.copyToClipboard) {
        window.utils.copyToClipboard(input.value, window.i18n.t("common_password_copied_toast"));
      } else if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(input.value).catch(() => {});
      }
    },
    "start-sandbox-demo": () => {
      if (window.appPlayer?.startSandboxDemo) window.appPlayer.startSandboxDemo();
    },
    "close-app-dialog": () => {
      if (window.utils?.closeAppDialog) window.utils.closeAppDialog(false);
    },
    "confirm-app-dialog": () => {
      if (window.utils?.closeAppDialog) window.utils.closeAppDialog(true);
    },
    "close-modal": (el) => {
      const modalId = el.dataset.arg;
      if (modalId && window.appModals?.closeModal) {
        window.appModals.closeModal(modalId);
      } else if (modalId) {
        const m = document.getElementById(modalId);
        if (m) {
          m.classList.remove("open");
          m.style.display = "none";
          m.setAttribute("aria-hidden", "true");
        }
      }
    },
    "open-guide-modal": () => {
      if (window.appModals?.openGuideModal) window.appModals.openGuideModal();
    },
    "open-privacy-modal": () => {
      if (typeof window.appModals?.openPrivacyModal === "function") window.appModals.openPrivacyModal();
    },
    "close-privacy-modal": () => {
      if (typeof window.appModals?.closePrivacyModal === "function") window.appModals.closePrivacyModal();
    },
    "purge-all-browser-storage": () => {
      if (typeof window.appModals?.purgeAllBrowserStorage === "function") window.appModals.purgeAllBrowserStorage();
    },
    "prompt-delete-game-server": () => {
      if (window.facilitator && typeof window.facilitator.promptDeleteGameServer === "function") {
        window.facilitator.promptDeleteGameServer();
      }
    },
    "open-showcase-mode": () => {
      if (window.app?.openShowcaseMode) {
        window.app.openShowcaseMode();
      }
    },
    "showcase-card": (el) => {
      const cardId = el.dataset.cardId || el.dataset.arg;
      if (cardId && window.facilitator?.openShowcaseForCard) {
        window.facilitator.openShowcaseForCard(cardId);
      }
    },
    "open-card-modal": (el) => {
      const cardId = el.dataset.cardId || el.dataset.arg;
      if (cardId && window.cardComponent?.cardModal?.open) {
        window.cardComponent.cardModal.open(cardId);
      }
    },
    "facilitator-toggle-master-handled": (el) => {
      const cardId = el.dataset.cardId || el.dataset.arg;
      if (cardId && window.facilitator?.toggleMasterHandled) {
        window.facilitator.toggleMasterHandled(cardId);
      }
    },
    "showcase-bucket-filter-all": () => {
      if (window.facilitator?.setShowcaseBucketFilter) window.facilitator.setShowcaseBucketFilter("ALL");
    },
    "delete-showcase-note": (el) => {
      const cardId = el.dataset.cardId;
      const noteId = el.dataset.noteId || el.dataset.arg;
      if (window.facilitator?.deleteShowcaseNote) {
        window.facilitator.deleteShowcaseNote(cardId, noteId);
      }
    },
    "submit-showcase-note": () => {
      if (window.facilitator?.submitShowcaseNote) window.facilitator.submitShowcaseNote();
    },
    "showcase-index": (el) => {
      const idx = Number.parseInt(el.dataset.arg || "0", 10);
      if (window.facilitator?.openShowcase) window.facilitator.openShowcase(idx);
    },
    "showcase-prev": () => {
      if (window.facilitator?.showcasePrev) window.facilitator.showcasePrev();
    },
    "showcase-next": () => {
      if (window.facilitator?.showcaseNext) window.facilitator.showcaseNext();
    },
    "showcase-close": () => {
      if (window.appModals?.closeModal) window.appModals.closeModal("showcase-modal-overlay");
    },
    "showcase-toggle-prompts": () => {
      if (window.facilitator?.toggleShowcasePrompts) window.facilitator.toggleShowcasePrompts();
    },
    "showcase-toggle-fullscreen": () => {
      if (window.app?.toggleShowcaseFullScreen) window.app.toggleShowcaseFullScreen();
      else if (window.facilitator?.toggleShowcaseFullScreen) window.facilitator.toggleShowcaseFullScreen();
    },
    "showcase-filter-unassigned": () => {
      if (window.facilitator?.setShowcaseBucketFilter) window.facilitator.setShowcaseBucketFilter("UNASSIGNED");
    },
    "open-unlock-modal": (el) => {
      const gameId = el.dataset.arg;
      if (window.facilitator?.openUnlockModal) window.facilitator.openUnlockModal(gameId);
    },
    "copy-teams-slack-invite": () => {
      if (window.facilitator?.copyTeamsSlackInvitationFormatted) {
        window.facilitator.copyTeamsSlackInvitationFormatted();
      }
    },
    "copy-facilitator-recovery-link": () => {
      if (window.facilitator?.copyFacilitatorRecoveryLink) {
        window.facilitator.copyFacilitatorRecoveryLink();
      }
    },
    "apply-facilitator-e2ee-key": () => {
      if (window.facilitator?.applyFacilitatorE2eeKey) {
        window.facilitator.applyFacilitatorE2eeKey();
      }
    },
    "copy-player-link": (el) => {
      const idx = el.dataset.playerIndex;
      if (idx !== undefined && window.facilitator?.copyPlayerLink) {
        window.facilitator.copyPlayerLink(Number(idx));
      }
    },
    "open-player-link": (el) => {
      const idx = el.dataset.playerIndex;
      if (idx !== undefined && window.facilitator?.openPlayerLink) {
        window.facilitator.openPlayerLink(Number(idx));
      }
    },
    "apply-workshop-profile": (el) => {
      const profile = el.dataset.profile;
      if (profile && window.wizard?.applyWorkshopProfile) {
        window.wizard.applyWorkshopProfile(profile);
      }
    },
    "copy-game-id": (el) => {
      const gid = el.dataset.arg || (window.facilitator?.getGameId && window.facilitator.getGameId());
      if (gid && window.utils?.copyToClipboard) {
        window.utils.copyToClipboard(gid);
      }
    },
    "lock-facilitator": () => {
      if (window.facilitator?.lockFacilitatorDashboard) window.facilitator.lockFacilitatorDashboard();
    },
    "return-from-merge": () => {
      if (window.app?.returnFromMerge) window.app.returnFromMerge();
    },
    "set-facilitator-host-pref": (el) => {
      const pref = el.dataset.arg;
      if (pref && window.facilitator?.setFacilitatorHostPreference) {
        window.facilitator.setFacilitatorHostPreference(pref);
      }
    },
    "open-custom-threat-modal": (el) => {
      const context = el.dataset.arg || "facilitator";
      if (window.appModals?.openCustomThreatModal) window.appModals.openCustomThreatModal(context);
    },
    "open-enlarged-note-modal": (el) => {
      const cardId = el.dataset.cardId || el.dataset.arg;
      const noteId = el.dataset.noteId || el.dataset.arg2;
      if (window.cardComponent?.openEnlargedNoteModal) window.cardComponent.openEnlargedNoteModal(cardId, noteId);
    },
    "close-enlarged-note-modal": () => {
      if (window.appModals?.closeModal) window.appModals.closeModal("note-detail-modal-overlay");
      else if (window.cardComponent?.closeEnlargedNoteModal) window.cardComponent.closeEnlargedNoteModal();
    },
    "delete-master-note": (el) => {
      const cardId = el.dataset.cardId || el.closest("[data-card-id]")?.dataset.cardId;
      const noteId = el.dataset.noteId || el.dataset.arg;
      if (cardId && noteId && window.facilitator?.deleteMasterNote) {
        window.facilitator.deleteMasterNote(cardId, noteId);
      }
    },
    "delete-note": (el) => {
      const noteId = el.dataset.noteId || el.dataset.arg;
      if (window.cardComponent?.cardModal?.deleteNote) {
        window.cardComponent.cardModal.deleteNote(noteId);
      }
    },
    "submit-new-note": () => {
      if (window.cardComponent?.cardModal?.submitNewNote) {
        window.cardComponent.cardModal.submitNewNote();
      }
    },
    "quick-move-bucket": (el) => {
      const cardId = el.dataset.cardId;
      const bucketId = el.dataset.bucketId;
      if (cardId && bucketId && window.dnd?.handleQuickMove) {
        window.dnd.handleQuickMove(cardId, bucketId);
        if (window.cardComponent?.cardModal?.updateContent) {
          window.cardComponent.cardModal.updateContent();
        }
      }
    },
    "card-toggle-handled": (el) => {
      const cardId = el.dataset.cardId;
      const activeView = (document.body && document.body.getAttribute) ? (document.body.dataset.activeView || "") : "";
      if ((activeView === "facilitator" || activeView === "merge") && window.facilitator?.toggleMasterHandled) {
        window.facilitator.toggleMasterHandled(cardId);
        if (window.cardComponent?.cardModal?.updateContent) {
          window.cardComponent.cardModal.updateContent();
        }
      } else if (cardId && window.dnd?.toggleHandled) {
        window.dnd.toggleHandled(cardId);
        if (window.cardComponent?.cardModal?.updateContent) {
          window.cardComponent.cardModal.updateContent();
        }
      }
    },
    "card-modal-nav": (el) => {
      const dir = el.dataset.arg;
      if (dir === "prev" && window.cardComponent?.cardModal?.prevCard) {
        window.cardComponent.cardModal.prevCard();
      } else if (dir === "next" && window.cardComponent?.cardModal?.nextCard) {
        window.cardComponent.cardModal.nextCard();
      }
    },
    "select-preset-deck": (el) => {
      const presetId = el.dataset.presetId || el.dataset.arg;
      if (presetId && window.wizard?.selectPresetDeck) {
        window.wizard.selectPresetDeck(presetId);
      }
    },
    "remove-category": (el) => {
      const idx = Number.parseInt(el.dataset.idx || el.dataset.arg, 10);
      if (!Number.isNaN(idx) && window.wizard?.removeCategory) window.wizard.removeCategory(idx);
    },
    "add-category": () => {
      if (window.wizard?.addCategory) window.wizard.addCategory();
    },
    "remove-bucket": (el) => {
      const idx = Number.parseInt(el.dataset.idx || el.dataset.arg, 10);
      if (!Number.isNaN(idx) && window.wizard?.removeBucket) window.wizard.removeBucket(idx);
    },
    "add-bucket": () => {
      if (window.wizard?.addBucket) window.wizard.addBucket();
    },
    "remove-player": (el) => {
      const gIdx = Number.parseInt(el.dataset.gidx, 10);
      const pIdx = Number.parseInt(el.dataset.pidx, 10);
      if (!Number.isNaN(gIdx) && !Number.isNaN(pIdx) && window.wizard?.removePlayer) {
        window.wizard.removePlayer(gIdx, pIdx);
      }
    },
    "add-player": (el) => {
      const gIdx = Number.parseInt(el.dataset.gidx || el.dataset.arg, 10);
      if (!Number.isNaN(gIdx) && window.wizard?.addPlayer) window.wizard.addPlayer(gIdx);
    },
    "remove-group": (el) => {
      const gIdx = Number.parseInt(el.dataset.gidx || el.dataset.arg, 10);
      if (!Number.isNaN(gIdx) && window.wizard?.removeGroup) window.wizard.removeGroup(gIdx);
    },
    "add-group": () => {
      if (window.wizard?.addGroup) window.wizard.addGroup();
    },
    "select-all-group-categories": (el) => {
      const gIdx = Number.parseInt(el.dataset.gidx || el.dataset.arg, 10);
      if (!Number.isNaN(gIdx) && window.wizard?.selectAllGroupCategories) {
        window.wizard.selectAllGroupCategories(gIdx);
      }
    },
    "clear-all-group-categories": (el) => {
      const gIdx = Number.parseInt(el.dataset.gidx || el.dataset.arg, 10);
      if (!Number.isNaN(gIdx) && window.wizard?.clearAllGroupCategories) {
        window.wizard.clearAllGroupCategories(gIdx);
      }
    },
    "prompt-reset-triage": (el) => {
      const scope = el.dataset.arg || "player";
      if (window.appModals?.promptResetTriageData) {
        window.appModals.promptResetTriageData(scope);
      }
    },
    "confirm-reset-triage": () => {
      if (window.appModals?.executeResetTriageData) {
        window.appModals.executeResetTriageData();
      }
    },
    "reset-modal-export-first": () => {
      if (window.appModals?.handleExportBeforeReset) window.appModals.handleExportBeforeReset();
    },
    "export-triage-json": () => {
      if (window.dnd?.exportTriageData) {
        window.dnd.exportTriageData("json");
      }
    },
    "export-triage-markdown": () => {
      if (window.dnd?.exportMarkdownReport) {
        window.dnd.exportMarkdownReport();
      }
    },
    "export-facilitator-json": () => {
      if (window.facilitator?.exportFacilitatorJsonReport) window.facilitator.exportFacilitatorJsonReport();
    },
    "export-facilitator-markdown": () => {
      if (window.facilitator?.exportFacilitatorMarkdownReport) window.facilitator.exportFacilitatorMarkdownReport();
    },
    "export-merged-json": () => {
      if (window.merge?.exportMergedMasterJson) window.merge.exportMergedMasterJson();
    },
    "export-merged-markdown": () => {
      if (window.merge?.exportMergedMarkdownReport) window.merge.exportMergedMarkdownReport();
    },
    "print-facilitator-report": () => _printCurrentReport(),
    "print-merged-report": () => _printCurrentReport(),
    "remove-imported-file": (el) => {
      const idx = Number.parseInt(el.dataset.idx || el.dataset.arg, 10);
      if (!Number.isNaN(idx)) {
        if (window.merge?.removeImportedFile) window.merge.removeImportedFile(idx);
        else if (window.mergeEngine?.removeImportedFile) window.mergeEngine.removeImportedFile(idx);
      }
    },
    "submit-merge-quick-note": (el) => {
      const cardId = el.dataset.cardId || el.dataset.arg;
      if (cardId && window.merge?.submitMergeQuickNote) window.merge.submitMergeQuickNote(cardId);
    },
    "submit-facilitator-quick-note": (el) => {
      const cardId = el.dataset.cardId || el.dataset.arg;
      if (cardId && window.facilitator?.submitFacilitatorQuickNote) window.facilitator.submitFacilitatorQuickNote(cardId);
    },
    "dnd-move-order": (el) => {
      const cardId = el.dataset.cardId;
      const delta = Number.parseInt(el.dataset.delta || "0", 10);
      if (cardId && delta && window.dnd?.moveCardOrder) {
        window.dnd.moveCardOrder(cardId, delta);
      }
    },
    "wheel-node-click": (el) => {
      const bucketId = el.dataset.dockBucket || el.dataset.arg;
      if (bucketId && window.dnd?.handleWheelNodeClick) {
        window.dnd.handleWheelNodeClick(bucketId);
      }
    },
    "close-wheel": () => {
      if (window.dnd?.closeTriageWheel) {
        window.dnd.closeTriageWheel();
      }
    },
    "open-global-card-lookup": () => {
      if (window.appModals?.openGlobalCardLookup) window.appModals.openGlobalCardLookup();
    },
    "lookup-view-card": (el) => {
      const cardId = el.dataset.cardId || el.dataset.arg;
      if (cardId && window.appModals?.viewCardFromLookup) {
        window.appModals.viewCardFromLookup(cardId);
      }
    },
    "clear-card-search": () => {
      const inp = document.getElementById("card-search-input");
      if (inp) {
        inp.value = "";
        if (window.dnd?.setSearchQuery) window.dnd.setSearchQuery("");
        const clearBtn = document.getElementById("filter-clear-btn");
        if (clearBtn) clearBtn.style.display = "none";
        inp.focus();
      }
    },
    "clear-threat-search": () => {
      const inp = document.getElementById("fac-threat-search-input");
      if (inp) {
        inp.value = "";
        if (window.facilitatorRegister?.handleFacilitatorThreatSearch) {
          window.facilitatorRegister.handleFacilitatorThreatSearch("");
        } else if (window.facilitator?.handleFacilitatorThreatSearch) {
          window.facilitator.handleFacilitatorThreatSearch("");
        }
        const clearBtn = document.getElementById("fac-threat-search-clear-btn");
        if (clearBtn) {
          clearBtn.classList.add("is-hidden");
          clearBtn.style.display = "none";
        }
        inp.focus();
      }
    },
    "clear-merge-search": () => {
      const inp = document.getElementById("merge-threat-search-input");
      if (inp) {
        inp.value = "";
        if (window.merge?.clearMergeSearch) window.merge.clearMergeSearch();
        const clearBtn = document.getElementById("merge-threat-search-clear-btn");
        if (clearBtn) clearBtn.style.display = "none";
        inp.focus();
      }
    },
    "merge-filter-status": (el) => {
      const status = el.dataset.arg || "ALL";
      if (window.merge?.handleMergeFilterStatus) window.merge.handleMergeFilterStatus(status);
    },
    "facilitator-filter-bucket": (el) => {
      const bId = el.dataset.arg || el.dataset.bucket;
      if (window.facilitator?.setFacilitatorBucketFilter) window.facilitator.setFacilitatorBucketFilter(bId);
    },
    "player-filter-status": (el) => {
      const status = el.dataset.arg || el.dataset.status;
      if (status && window.appPlayer?.setPlayerStatusFilter) window.appPlayer.setPlayerStatusFilter(status, el);
    },
    "player-density": (el) => {
      const density = el.dataset.arg || el.dataset.density;
      if (density && window.dnd?.setViewDensity) {
        window.dnd.setViewDensity(density);
      }
    },
    "avatar-open-modal": () => {
      if (window.appPlayer?.openAvatarModal) window.appPlayer.openAvatarModal();
    },
    "dropdown-toggle": (el, e) => {
      const targetId = el.dataset.dropdownTarget || el.dataset.arg;
      if (!targetId) return;
      const dd = document.getElementById(targetId);
      if (!dd) return;
      const isOpen = _isDropdownOpen(dd);
      if (isOpen) {
        _closeDropdownMenu(dd);
      } else {
        const focusTarget = (e && e.detail === 0) ? "first" : null;
        _openDropdownMenu(el, dd, { focusTarget });
      }
    }
  };

  function _isDropdownOpen(dd) {
    return dd.classList.contains("open") || dd.style.display === "block" || dd.style.display === "flex";
  }

  function _getOpenDropdowns() {
    return document.querySelectorAll(".dropdown-menu.open, .dropdown-menu[style*='display: block'], .dropdown-menu[style*='display: flex']");
  }

  function _getMenuItems(menu) {
    return Array.from(menu.querySelectorAll('[role="menuitem"], button.dropdown-item, a.dropdown-item')).filter(
      item => !item.disabled && item.getAttribute("aria-disabled") !== "true" && !item.classList.contains("dropdown-item-static")
    );
  }

  function _findDropdownTrigger(dd) {
    if (dd.id) {
      const byTarget = document.querySelector(`[data-dropdown-target='${dd.id}']`);
      if (byTarget) return byTarget;
    }
    return dd.parentElement ? dd.parentElement.querySelector("[aria-expanded='true']") : null;
  }

  function _closeDropdownMenu(dd, { restoreFocus = false } = {}) {
    dd.style.display = "none";
    dd.classList.remove("open");
    const trigger = _findDropdownTrigger(dd);
    if (trigger) {
      trigger.setAttribute("aria-expanded", "false");
    }
    const banner = dd.closest(".player-info-banner");
    if (banner) {
      banner.classList.remove("has-dropdown-open");
    }
    if (restoreFocus && trigger && typeof trigger.focus === "function") {
      trigger.focus({ preventScroll: true });
    }
    return trigger;
  }

  function _closeAllDropdownMenus(exceptMenu = null, { restoreFocus = false } = {}) {
    let lastTrigger = null;
    _getOpenDropdowns().forEach(dd => {
      if (dd !== exceptMenu) {
        lastTrigger = _closeDropdownMenu(dd, { restoreFocus }) || lastTrigger;
      }
    });
    if (!exceptMenu) {
      document.querySelectorAll(".player-info-banner.has-dropdown-open").forEach(b => {
        b.classList.remove("has-dropdown-open");
      });
    }
    return lastTrigger;
  }

  function _openDropdownMenu(trigger, dd, { focusTarget = null } = {}) {
    _closeAllDropdownMenus(dd);
    dd.style.display = "flex";
    dd.classList.remove("is-hidden");
    dd.classList.add("open");
    trigger.setAttribute("aria-expanded", "true");
    const banner = trigger.closest(".player-info-banner");
    if (banner) {
      banner.classList.add("has-dropdown-open");
    }
    if (focusTarget === "first" || focusTarget === "last") {
      const items = _getMenuItems(dd);
      const targetItem = focusTarget === "last" ? items[items.length - 1] : items[0];
      targetItem?.focus?.({ preventScroll: true });
    }
  }

  // Submit action registry
  const submitActions = {
    "submitCreateGame": (form, e) => {
      if (window.wizard?.submitCreateGame) window.wizard.submitCreateGame(e);
    },
    "submitUnlockGame": (form, e) => {
      if (window.facilitator?.submitUnlockGame) window.facilitator.submitUnlockGame(e);
    },
    "submitCustomThreat": (form, e) => {
      if (window.appModals?.submitCustomThreat) window.appModals.submitCustomThreat(e);
    }
  };

  function _closeModalOrElement(modalId, el) {
    if (modalId && window.appModals?.closeModal) {
      window.appModals.closeModal(modalId);
    } else {
      el.classList.remove("open");
      el.style.display = "none";
    }
  }

  function _tryCloseBackdropModal(target) {
    const backdropEl = target.closest("[data-backdrop-close]");
    if (backdropEl && target === backdropEl) {
      _closeModalOrElement(backdropEl.dataset.backdropClose, backdropEl);
      return true;
    }
    if (target.classList?.contains("modal-overlay")) {
      _closeModalOrElement(target.id, target);
      return true;
    }
    return false;
  }

  function _dismissOpenDropdownsOnClick(target, detail) {
    const clickedToggle = target.closest("[data-action='dropdown-toggle']");
    const clickedItem = target.closest(".dropdown-item");
    const isKeyboardItemClick = Boolean(clickedItem && detail === 0);
    _getOpenDropdowns().forEach(dd => {
      if ((!dd.contains(target) && !clickedToggle) || clickedItem) {
        _closeDropdownMenu(dd, { restoreFocus: isKeyboardItemClick && dd.contains(clickedItem) });
      }
    });
  }

  // Setup global event listeners
  document.addEventListener("click", function(e) {
    // 1. Check for stopPropagation attribute
    if (e.target.closest("[data-stop-propagation]")) {
      e.stopPropagation();
    }

    // 2. Check for backdrop close on modal overlay clicks
    if (_tryCloseBackdropModal(e.target)) {
      return;
    }

    // 3. Close open dropdowns if clicked outside or on dropdown items
    _dismissOpenDropdownsOnClick(e.target, e.detail);

    // 4. Delegate click actions
    const actionEl = e.target.closest("[data-action]");
    if (actionEl) {
      const stopProp = e.target.closest("[data-stop-propagation]");
      if (stopProp && actionEl.contains(stopProp) && actionEl !== stopProp) {
        return;
      }
      const actionName = actionEl.dataset.action;
      const handler = clickActions[actionName];
      if (handler) {
        handler(actionEl, e);
      }
    }
  });

  document.addEventListener("submit", function(e) {
    const formEl = e.target.closest("[data-submit-action]");
    if (formEl) {
      e.preventDefault();
      const actionName = formEl.dataset.submitAction;
      const handler = submitActions[actionName];
      if (handler) {
        handler(formEl, e);
      }
    }
  });

  const CHANGE_ACTIONS = {
    "update-bucket-color": (el) => {
      const idx = Number.parseInt(el.dataset.idx, 10);
      if (!Number.isNaN(idx)) window.wizard?.updateBucketColor?.(idx, el.value);
    },
    "toggle-group-category": (el) => {
      const gIdx = Number.parseInt(el.dataset.gidx, 10);
      const cIdx = Number.parseInt(el.dataset.cidx, 10);
      if (!Number.isNaN(gIdx) && !Number.isNaN(cIdx)) {
        window.wizard?.toggleGroupCategoryByIdx?.(gIdx, cIdx, el.checked);
      }
    },
    "category-filter-change": (el) => window.appPlayer?.setPlayerCatFilter?.(el.value, el),
    "merge-set-fac-name": (el) => window.merge?.setFacilitatorName?.(el.value),
    "custom-deck-file": (el) => {
      if (el.files?.[0]) window.wizard?.handleCustomDeckFile?.(el.files[0]);
    },
    "facilitator-update-name": (el) => window.facilitator?.updateFacilitatorName?.(el.value),
    "showcase-bucket-filter": (el) => window.facilitator?.setShowcaseBucketFilter?.(el.value),
    "custom-threat-category-select": (el) => window.appModals?.handleCustomThreatCategorySelect?.(el.value),
    "quick-move-select": (el) => {
      if (el.dataset.cardId && el.value) window.dnd?.handleQuickMove?.(el.dataset.cardId, el.value);
    },
    "update-note-priority": (el) => {
      if (el.dataset.noteId) window.cardComponent?.cardModal?.updateNoteMeta?.(el.dataset.noteId, { priority: el.value }, true);
    },
    "commit-note-owner": (el) => {
      if (el.dataset.noteId) window.cardComponent?.cardModal?.updateNoteMeta?.(el.dataset.noteId, { owner: el.value }, true);
    },
    "update-showcase-note-priority": (el) => {
      if (el.dataset.cardId && el.dataset.noteId) window.facilitator?.updateShowcaseNoteMeta?.(el.dataset.cardId, el.dataset.noteId, { priority: el.value }, true);
    },
    "commit-showcase-note-owner": (el) => {
      if (el.dataset.cardId && el.dataset.noteId) window.facilitator?.updateShowcaseNoteMeta?.(el.dataset.cardId, el.dataset.noteId, { owner: el.value }, true);
    },
    "set-lang-select": (el) => window.i18n?.setLang?.(el.value)
  };

  document.addEventListener("change", function(e) {
    const el = e.target.closest("[data-change-action]");
    if (el) CHANGE_ACTIONS[el.dataset.changeAction]?.(el);
  });

  const INPUT_ACTIONS = {
    "card-search-input": (el) => {
      window.dnd?.setSearchQuery?.(el.value);
      const clearBtn = document.getElementById("filter-clear-btn");
      if (clearBtn) clearBtn.style.display = el.value.trim() ? "inline-flex" : "none";
    },
    "fac-threat-search-input": (el) => {
      const handler = window.facilitatorRegister?.handleFacilitatorThreatSearch || window.facilitator?.handleFacilitatorThreatSearch;
      handler?.(el.value);
      const clearBtn = document.getElementById("fac-threat-search-clear-btn");
      if (clearBtn) {
        const hasVal = Boolean(el.value.trim());
        clearBtn.classList.toggle("is-hidden", !hasVal);
        clearBtn.style.display = hasVal ? "inline-flex" : "none";
      }
    },
    "merge-threat-search-input": (el) => {
      window.merge?.handleMergeThreatSearchInput?.(el.value);
      const clearBtn = document.getElementById("merge-threat-search-clear-btn");
      if (clearBtn) clearBtn.style.display = el.value.trim() ? "inline-flex" : "none";
    },
    "global-card-search": (el) => window.appModals?.handleGlobalCardSearch?.(el.value),
    "update-category-name": (el) => {
      const idx = Number.parseInt(el.dataset.idx, 10);
      if (!Number.isNaN(idx)) window.wizard?.updateCategoryName?.(idx, el.value);
    },
    "update-bucket-name": (el) => {
      const idx = Number.parseInt(el.dataset.idx, 10);
      if (!Number.isNaN(idx)) window.wizard?.updateBucketName?.(idx, el.value);
    },
    "update-player-name": (el) => {
      const gIdx = Number.parseInt(el.dataset.gidx, 10);
      const pIdx = Number.parseInt(el.dataset.pidx, 10);
      if (!Number.isNaN(gIdx) && !Number.isNaN(pIdx)) window.wizard?.updatePlayerName?.(gIdx, pIdx, el.value);
    },
    "wizard-name-input": (el) => window.wizard?.validateFieldOnInput?.(el),
    "wizard-password-input": (el) => {
      window.wizard?.updatePasswordStrength?.(el.value);
      window.wizard?.validateFieldOnInput?.(el);
    },
    "update-group-name": (el) => {
      const gIdx = Number.parseInt(el.dataset.gidx, 10);
      if (!Number.isNaN(gIdx)) window.wizard?.updateGroupName?.(gIdx, el.value);
    },
    "update-group-forced-cards": (el) => {
      const gIdx = Number.parseInt(el.dataset.gidx, 10);
      if (!Number.isNaN(gIdx)) window.wizard?.updateGroupForcedCards?.(gIdx, el.value);
    },
    "update-note-text": (el) => {
      if (el.dataset.noteId) window.cardComponent?.cardModal?.updateNoteText?.(el.dataset.noteId, el.value);
    },
    "update-note-owner": (el) => {
      if (el.dataset.noteId) window.cardComponent?.cardModal?.updateNoteMeta?.(el.dataset.noteId, { owner: el.value }, false);
    },
    "update-showcase-note-owner": (el) => {
      if (el.dataset.cardId && el.dataset.noteId) window.facilitator?.updateShowcaseNoteMeta?.(el.dataset.cardId, el.dataset.noteId, { owner: el.value }, false);
    },
    "enlarged-note-input": (el) => window.cardComponent?.handleEnlargedNoteInput?.(el.value)
  };

  document.addEventListener("input", function(e) {
    const el = e.target.closest("[data-input-action]");
    if (el) INPUT_ACTIONS[el.dataset.inputAction]?.(el);
  });

  const BLUR_ACTIONS = {
    "merge-set-fac-name": (el) => window.merge?.setFacilitatorName?.(el.value),
    "facilitator-update-name": (el) => window.facilitator?.updateFacilitatorName?.(el.value),
    "wizard-validate-field": (el) => window.wizard?.validateFieldOnBlur?.(el),
    "wizard-validate-group-name": (el) => window.wizard?.validateGroupNameOnBlur?.(el)
  };

  document.addEventListener("focusout", function(e) {
    const el = e.target.closest("[data-blur-action]");
    if (el) BLUR_ACTIONS[el.dataset.blurAction]?.(el);
  });

  const keydownActions = {
    "merge-quick-note": (el) => {
      const cardId = el.dataset.cardId;
      if (cardId && window.merge?.submitMergeQuickNote) window.merge.submitMergeQuickNote(cardId);
    },
    "facilitator-quick-note": (el) => {
      const cardId = el.dataset.cardId;
      if (cardId && window.facilitator?.submitFacilitatorQuickNote) window.facilitator.submitFacilitatorQuickNote(cardId);
    },
    "submit-unlock-on-enter": () => {
      if (window.facilitator?.submitUnlockGame) window.facilitator.submitUnlockGame();
    },
    "submit-e2ee-key-on-enter": () => {
      if (window.facilitator?.applyFacilitatorE2eeKey) window.facilitator.applyFacilitatorE2eeKey();
    }
  };

  function _handleDropdownTriggerKeydown(trigger, e) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return false;
    const targetId = trigger.dataset.dropdownTarget || trigger.dataset.arg;
    const dd = targetId ? document.getElementById(targetId) : null;
    if (!dd) return false;
    e.preventDefault();
    const focusTarget = e.key === "ArrowUp" ? "last" : "first";
    if (_isDropdownOpen(dd)) {
      const items = _getMenuItems(dd);
      const targetItem = focusTarget === "last" ? items[items.length - 1] : items[0];
      targetItem?.focus?.({ preventScroll: true });
    } else {
      _openDropdownMenu(trigger, dd, { focusTarget });
    }
    return true;
  }

  function _handleDropdownMenuKeydown(menu, e) {
    if (e.key === "Tab") {
      _closeDropdownMenu(menu, { restoreFocus: false });
      return false;
    }
    const arrowKeys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!arrowKeys.includes(e.key)) return false;

    const items = _getMenuItems(menu);
    if (items.length === 0) return false;

    e.preventDefault();
    e.stopPropagation();
    const current = items.indexOf(document.activeElement);
    let nextIdx = 0;
    if (e.key === "End") {
      nextIdx = items.length - 1;
    } else if (e.key === "ArrowDown") {
      nextIdx = current < 0 ? 0 : (current + 1) % items.length;
    } else if (e.key === "ArrowUp") {
      nextIdx = current <= 0 ? items.length - 1 : current - 1;
    }
    items[nextIdx]?.focus?.({ preventScroll: true });
    return true;
  }

  function _handleDropdownKeydown(e) {
    const openMenu = e.target.closest(".dropdown-menu.open");
    if (openMenu) {
      return _handleDropdownMenuKeydown(openMenu, e);
    }
    const trigger = e.target.closest("[data-action='dropdown-toggle']");
    if (trigger) {
      return _handleDropdownTriggerKeydown(trigger, e);
    }
    return false;
  }

  function _printCurrentReport() {
    if (typeof window !== "undefined" && typeof window["print"] === "function") {
      window["print"]();
    }
  }

  function _handleGlobalSearchShortcut(e) {
    if (!(e.metaKey || e.ctrlKey) || e.key?.toLowerCase() !== "k") return false;
    e.preventDefault();
    if (window.appModals?.openGlobalCardLookup) {
      window.appModals.openGlobalCardLookup();
      setTimeout(() => {
        if (typeof document !== "undefined") {
          document.getElementById("global-card-search-input")?.focus();
        }
      }, 30);
    }
    return true;
  }

  function _handleRoleButtonShortcut(e) {
    if (e.key !== "Enter" && e.key !== " ") return false;
    const btnEl = e.target.closest('[role="button"][data-action]');
    const nativeInteractive = e.target.closest("button, a, input, textarea, select");
    if (!btnEl || (nativeInteractive && nativeInteractive !== btnEl)) return false;
    e.preventDefault();
    e.stopPropagation();
    btnEl.click();
    return true;
  }

  function _handleHelpShortcut(e) {
    const activeEl = document.activeElement;
    const activeTag = activeEl?.tagName?.toLowerCase() || "";
    const isEditing = ["input", "textarea", "select"].includes(activeTag) || Boolean(activeEl?.isContentEditable);
    const hasModalOpen = Boolean(document.querySelector(".modal-overlay.open, #showcase-modal-overlay.open, #guide-modal-overlay.open, #custom-threat-modal-overlay.open"));
    if (e.key !== "?" || isEditing || hasModalOpen) return false;
    e.preventDefault();
    if (window.appModals?.openShortcutsModal) {
      window.appModals.openShortcutsModal();
    } else if (window.appModals?.openGuideModal) {
      window.appModals.openGuideModal();
    }
    return true;
  }

  function _handleGlobalShortcutKeydown(e) {
    return (
      _handleGlobalSearchShortcut(e) ||
      _handleRoleButtonShortcut(e) ||
      _handleHelpShortcut(e)
    );
  }

  function _closeOpenNavTimer(e) {
    const openNavTimer = document.querySelector(".nav-timer.is-open");
    if (!openNavTimer) return false;
    if (window.app?.closeTimerControls) {
      window.app.closeTimerControls();
    } else {
      openNavTimer.classList.remove("is-open");
      document.getElementById("timer-display")?.setAttribute("aria-expanded", "false");
    }
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  function _exitFullscreenIfActive() {
    if (!document.fullscreenElement && !document.webkitFullscreenElement) return false;
    if (typeof document.exitFullscreen === "function") {
      document.exitFullscreen().catch(() => {});
    } else if (typeof document.webkitExitFullscreen === "function") {
      document.webkitExitFullscreen();
    }
    return true;
  }

  function _closeTopVisibleModal(e) {
    const visibleModals = [
      "app-dialog-modal",
      "avatar-picker-modal-overlay",
      "note-detail-modal-overlay",
      "timer-custom-modal-overlay",
      "custom-threat-modal-overlay",
      "confirm-reset-modal-overlay",
      "privacy-modal-overlay",
      "unlock-modal-overlay",
      "global-lookup-modal-overlay",
      "guide-modal-overlay",
      "showcase-modal-overlay",
      "card-modal-overlay"
    ];
    for (const mId of visibleModals) {
      const modal = document.getElementById(mId);
      const isVisible = modal && (modal.classList.contains("open") || (modal.style.display && modal.style.display !== "none"));
      if (!isVisible) continue;

      const activeTag = document.activeElement?.tagName?.toLowerCase() || "";
      const isInlineNote = (mId === "card-modal-overlay" || mId === "showcase-modal-overlay") &&
        (activeTag === "input" || activeTag === "textarea") &&
        modal.contains(document.activeElement);
      if (isInlineNote) {
        e.preventDefault();
        e.stopPropagation();
        document.activeElement.blur();
        return;
      }

      if (_exitFullscreenIfActive()) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      if (window.appModals?.closeModal) {
        window.appModals.closeModal(mId);
      } else {
        modal.classList.remove("open");
        modal.style.display = "none";
      }
      return;
    }
  }

  function _handleEscapeKey(e) {
    if (_closeOpenNavTimer(e)) return;

    if (_getOpenDropdowns().length > 0) {
      e.preventDefault();
      e.stopPropagation();
      _closeAllDropdownMenus(null, { restoreFocus: true });
      return;
    }

    if (window.dnd?.isTriageWheelOpen?.()) {
      e.preventDefault();
      e.stopPropagation();
      window.dnd.closeTriageWheel();
      return;
    }

    _closeTopVisibleModal(e);
  }

  document.addEventListener("focusin", function(e) {
    _getOpenDropdowns().forEach(dd => {
      const trigger = _findDropdownTrigger(dd);
      if (!dd.contains(e.target) && e.target !== trigger && !trigger?.contains(e.target)) {
        _closeDropdownMenu(dd, { restoreFocus: false });
      }
    });
  });

  document.addEventListener("keydown", function(e) {
    if (_handleDropdownKeydown(e)) return;

    if (_handleGlobalShortcutKeydown(e)) return;

    const el = e.target.closest("[data-keydown-action]");
    if (el && e.key === "Enter") {
      const handler = keydownActions[el.dataset.keydownAction];
      if (handler) {
        e.preventDefault();
        handler(el);
      }
    }

    if (e.key === "Escape") {
      _handleEscapeKey(e);
    }
  });

  function _syncGlobalLookupKbdHint() {
    const kbdEl = typeof document !== "undefined" ? document.getElementById("global-lookup-kbd-hint") : null;
    if (!kbdEl) return;
    const platform = typeof navigator !== "undefined" ? (navigator.platform || navigator.userAgent || "") : "";
    const isApple = /Mac|iPhone|iPad|iPod/i.test(platform);
    kbdEl.textContent = isApple ? "⌘K" : "Ctrl+K";
  }

  _syncGlobalLookupKbdHint();
})();
