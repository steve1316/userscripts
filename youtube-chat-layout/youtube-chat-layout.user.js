// ==UserScript==
// @name         YouTube Live Chat Layout
// @namespace    https://github.com/steve1316/youtube-chat-layout
// @version      0.1.0
// @description  Customize the window width at which YouTube live chat switches between beside the video and below it.
// @author       steve1316
// @match        *://*.youtube.com/*
// @run-at       document-start
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// ==/UserScript==

/*
 * Mirrors YouTube's own layout switch at a breakpoint you choose. YouTube decides the live-chat position by
 * toggling the `is-two-columns_` attribute on `ytd-watch-flexy` and moving `#chat-container` between
 * `#secondary-inner` (beside the player) and the primary column's `#below` (stacked). This script does the
 * same at your breakpoint and re-applies when YouTube re-asserts its own layout (resize / navigation).
 *
 * Settings live in the Tampermonkey menu (click the Tampermonkey icon on a YouTube page):
 *   - Breakpoint mode: chat beside when the window is at least N px wide, else stacked.
 *   - Always beside / Always below overrides.
 *   - "Set breakpoint width..." prompts for N.
 * Default N is display-aware: 1500px on a 1440p/2K+ monitor, 850px on 1080p. Only livestream/premiere pages
 * with live chat are affected; theater and fullscreen are left to YouTube.
 */

(function () {
  "use strict";

  const STORAGE_KEY = "ytChatLayoutSettings";
  const DEFAULTS = { mode: "breakpoint", breakpointPx: null };

  const SELECTORS = {
    flexy: "ytd-watch-flexy",
    liveChatFrame: "ytd-live-chat-frame#chat",
    chatContainer: "#chat-container",
    secondaryInner: "#secondary-inner",
    belowPrimary: "#primary #below",
    secondary: "#secondary",
  };
  const TWO_COLUMN_ATTRS = ["is-two-columns_", "default-two-column-layout"];
  const HANDS_OFF_ATTRS = ["theater", "fullscreen"];
  const INITIAL_RETRY_DELAYS_MS = [500, 1500, 3000];
  const LARGE_WIDTH_THRESHOLD = 2400;
  const LARGE_HEIGHT_THRESHOLD = 1350;

  let settings = loadSettings();
  let attributeObserver = null;
  let observedFlexy = null;
  let scheduled = false;
  let menuIds = [];

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Settings

  /** Loads settings, merged over the defaults. */
  function loadSettings() {
    const raw = GM_getValue(STORAGE_KEY, null);
    return { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
  }

  /** Persists the current settings. */
  function saveSettings() {
    GM_setValue(STORAGE_KEY, settings);
  }

  /** Default breakpoint (px) from the display's physical resolution: 1500 on 1440p/2K+, else 850. */
  function defaultBreakpointPx() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(window.screen.width * ratio);
    const height = Math.round(window.screen.height * ratio);
    return width >= LARGE_WIDTH_THRESHOLD || height >= LARGE_HEIGHT_THRESHOLD ? 1500 : 850;
  }

  /** The breakpoint in effect: the user's value if set, otherwise the display default. */
  function effectiveBreakpointPx() {
    return settings.breakpointPx ?? defaultBreakpointPx();
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Layout reconcile

  /** Decides where chat should sit for the current mode and window width. */
  function desiredLayout(width) {
    if (settings.mode !== "breakpoint") return settings.mode;
    return width >= effectiveBreakpointPx() ? "side" : "below";
  }

  /** Coalesces bursts of triggers into one reconcile per frame. */
  function scheduleReconcile() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      reconcile();
    });
  }

  /** Attaches (once per flexy element) an observer for YouTube's own layout-attribute changes. */
  function ensureAttributeObserver(flexy) {
    if (observedFlexy === flexy) return;
    if (attributeObserver) attributeObserver.disconnect();
    attributeObserver = new MutationObserver(scheduleReconcile);
    attributeObserver.observe(flexy, { attributes: true, attributeFilter: TWO_COLUMN_ATTRS.concat(HANDS_OFF_ATTRS) });
    observedFlexy = flexy;
  }

  /** Brings the chat position in line with the desired layout, doing nothing when it already matches. */
  function reconcile() {
    const flexy = document.querySelector(SELECTORS.flexy);
    const chatFrame = document.querySelector(SELECTORS.liveChatFrame);
    if (!flexy || !chatFrame) return; // not a watch page with live chat
    ensureAttributeObserver(flexy);
    if (HANDS_OFF_ATTRS.some((attr) => flexy.hasAttribute(attr))) return; // theater/fullscreen - hands off

    const chatContainer = chatFrame.closest(SELECTORS.chatContainer);
    if (!chatContainer) return;

    const want = desiredLayout(window.innerWidth);
    const chatOnSide = !!chatContainer.closest(SELECTORS.secondary);
    const hasTwoColumns = flexy.hasAttribute("is-two-columns_");
    const matches = want === "side" ? chatOnSide && hasTwoColumns : !chatOnSide && !hasTwoColumns;
    if (matches) return;

    if (want === "side") {
      const secondaryInner = document.querySelector(SELECTORS.secondaryInner);
      if (!secondaryInner) return;
      TWO_COLUMN_ATTRS.forEach((attr) => flexy.setAttribute(attr, ""));
      if (!chatOnSide) secondaryInner.insertBefore(chatContainer, secondaryInner.firstChild);
    } else {
      const below = document.querySelector(SELECTORS.belowPrimary);
      if (!below) return;
      TWO_COLUMN_ATTRS.forEach((attr) => flexy.removeAttribute(attr));
      if (chatOnSide) below.insertBefore(chatContainer, below.firstChild);
    }
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Tampermonkey menu

  /** Applies a settings change: persists, refreshes the menu labels, and reconciles. */
  function update(patch) {
    settings = { ...settings, ...patch };
    saveSettings();
    registerMenu();
    scheduleReconcile();
  }

  /** Prompts for a breakpoint width and switches to breakpoint mode. */
  function promptBreakpoint() {
    const current = effectiveBreakpointPx();
    const input = window.prompt("Chat sits BESIDE the video when the window is at least this many pixels wide (narrower than this, chat stacks BELOW):", String(current));
    if (input === null) return;
    const value = parseInt(input, 10);
    if (Number.isFinite(value) && value >= 0) update({ mode: "breakpoint", breakpointPx: value });
  }

  /** (Re)registers the menu commands so their labels reflect the current settings. */
  function registerMenu() {
    if (typeof GM_unregisterMenuCommand === "function") menuIds.forEach((id) => GM_unregisterMenuCommand(id));
    menuIds = [];
    const mark = (mode) => (settings.mode === mode ? "● " : "○ ");
    const custom = settings.breakpointPx === null ? `auto ${defaultBreakpointPx()}` : String(settings.breakpointPx);
    menuIds.push(GM_registerMenuCommand(`${mark("breakpoint")}Breakpoint: beside when window >= ${effectiveBreakpointPx()}px`, () => update({ mode: "breakpoint" })));
    menuIds.push(GM_registerMenuCommand(`${mark("side")}Always beside the video`, () => update({ mode: "side" })));
    menuIds.push(GM_registerMenuCommand(`${mark("below")}Always below the video`, () => update({ mode: "below" })));
    menuIds.push(GM_registerMenuCommand(`Set breakpoint width... (now ${custom}px)`, promptBreakpoint));
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Start

  window.addEventListener("resize", scheduleReconcile, { passive: true });
  document.addEventListener("yt-navigate-finish", scheduleReconcile);
  document.addEventListener("yt-page-data-updated", scheduleReconcile);

  registerMenu();
  scheduleReconcile();
  INITIAL_RETRY_DELAYS_MS.forEach((delay) => setTimeout(scheduleReconcile, delay));
})();
