// ==UserScript==
// @name         YouTube Live Chat Tweaks
// @namespace    https://github.com/steve1316/youtube-live-chat-tweaks
// @version      0.1.0
// @description  Place YouTube live chat beside or below the video, show message timestamps, open chat on Live chat, and lighten busy chats.
// @author       steve1316
// @match        *://*.youtube.com/*
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// ==/UserScript==

/*
 * Layout (watch page): chooses the window width at which live chat sits beside the video or below it, instead of
 * YouTube's own breakpoint. YouTube toggles the `is-two-columns_` attribute on `ytd-watch-flexy` and moves
 * `#chat-container` between `#secondary-inner` (beside) and the primary column's `#below` (stacked). The script does
 * the same at your breakpoint and re-applies when YouTube re-asserts its layout. "Always beside" and "Always below"
 * ignore the width. The default breakpoint is display-aware: 1500px on a 1440p/2K+ monitor, 850px on 1080p.
 * Theater and fullscreen are left to YouTube.
 *
 * Live chat is its own document (`/live_chat`, or `/live_chat_replay` for replays): an iframe on the watch page,
 * or the whole tab when popped out. Every message already carries a hidden `#timestamp` span; this script shows
 * it with one injected stylesheet. On a replay YouTube's text is the position in the video, not the clock time.
 *
 * Chat opens on "Live chat" (every message) instead of YouTube's "Top chat", once per chat load: the script clicks
 * the second entry of YouTube's own Top chat / Live chat menu, by position because the titles are translated.
 * Picking Top chat afterwards sticks for that chat.
 *
 * For busy chats it lowers how many messages YouTube keeps in the list (`data.maxItemsToDisplay` on the chat
 * list, 250 by default). The value is re-applied every second because YouTube can reset it; if YouTube renames
 * it, that tweak just stops working.
 *
 * Settings live in the Tampermonkey menu (click the Tampermonkey icon on a YouTube page). The menu is registered
 * by the top-level page; the chat frame reads the same stored settings and follows changes live, no reload.
 */

(function () {
  "use strict";

  const STORAGE_KEY = "ytLiveChatTweaksSettings";
  const DEFAULTS = { layoutMode: "breakpoint", breakpointPx: null, timestamps: true, liveChat: true, maxMessages: 100 };
  const YOUTUBE_MAX_MESSAGES = 250; // YouTube's own `maxItemsToDisplay` for the chat list
  const STYLE_ID = "yt-live-chat-tweaks-style";
  const LIST_SELECTOR = "yt-live-chat-item-list-renderer";
  const CHAT_MODE_ENTRIES = "yt-sort-filter-sub-menu-renderer tp-yt-paper-listbox > a"; // Top chat, then Live chat
  const APPLY_INTERVAL_MS = 1000;
  const MIN_MESSAGES = 20;
  const MAX_MESSAGES = 1000;

  const LAYOUT = {
    flexy: "ytd-watch-flexy",
    liveChatFrame: "ytd-live-chat-frame#chat",
    chatContainer: "#chat-container",
    secondaryInner: "#secondary-inner",
    belowPrimary: "#primary #below",
    secondary: "#secondary",
  };
  const TWO_COLUMN_ATTRS = ["is-two-columns_", "default-two-column-layout"];
  const HANDS_OFF_ATTRS = ["theater", "fullscreen"];
  const LAYOUT_RETRY_DELAYS_MS = [500, 1500, 3000];
  const LARGE_WIDTH_THRESHOLD = 2400; // physical pixels; at or above this the display counts as 1440p/2K+
  const LARGE_HEIGHT_THRESHOLD = 1350;

  const IS_CHAT = /^\/live_chat(_replay)?\/?$/.test(location.pathname);
  const IS_TOP = window.top === window;
  if (!IS_CHAT && !IS_TOP) return; // some other iframe (embed, ad) - nothing to do
  const IS_LAYOUT = IS_TOP && !IS_CHAT; // the watch page (or any top-level YouTube page) that hosts the chat frame

  let settings = loadSettings();
  let menuIds = [];
  let chatModeDone = false; // the Live chat switch happens once per chat load
  let attributeObserver = null;
  let observedFlexy = null;
  let reconcileScheduled = false;
  let youtubeTwoColumns = null; // YouTube's own two-column choice while the layout overrides it, null when not overriding
  let wroteTwoColumns = null; // the two-column state the layout last wrote, so a different value on the page means YouTube changed it

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Settings

  /** Merges a stored value over the defaults. */
  function merged(raw) {
    return { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
  }

  /** Loads settings, merged over the defaults. */
  function loadSettings() {
    return merged(GM_getValue(STORAGE_KEY, null));
  }

  /** Persists the current settings. */
  function saveSettings() {
    GM_setValue(STORAGE_KEY, settings);
  }

  /** Applies a settings change: persists, refreshes the menu labels, and re-applies here. */
  function update(patch) {
    settings = { ...settings, ...patch };
    saveSettings();
    registerMenu();
    if (IS_CHAT) applyAll();
    if (IS_LAYOUT) scheduleReconcile();
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Apply

  /** Builds the stylesheet for the given settings. */
  function buildCss(s) {
    const rules = [];
    if (s.timestamps) rules.push(`${LIST_SELECTOR} #timestamp { display: inline !important; margin-right: 8px; }`);
    return rules.join("\n");
  }

  /** Creates or reuses the script's `<style>` and fills it from the current settings. */
  function applyStyle() {
    if (!document.documentElement) {
      // At document-start the root element may not exist yet; retry once it does.
      const rootObserver = new MutationObserver(function () {
        if (!document.documentElement) return;
        rootObserver.disconnect();
        applyStyle();
      });
      rootObserver.observe(document, { childList: true });
      return;
    }
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.documentElement.appendChild(style);
    }
    style.textContent = buildCss(settings);
  }

  /** Sets how many messages YouTube keeps in the chat list; skips silently if YouTube's internals changed. */
  function applyListTuning() {
    try {
      const list = unsafeWindow.document.querySelector(LIST_SELECTOR);
      const data = list && list.data;
      if (!data || !("maxItemsToDisplay" in data)) return;
      if (data.maxItemsToDisplay !== settings.maxMessages) data.maxItemsToDisplay = settings.maxMessages;
    } catch (e) {
      // YouTube changed something; leave its chat alone.
    }
  }

  /** Switches a chat that opened on Top chat to Live chat, once; skips silently if YouTube's menu changed. */
  function applyChatMode() {
    if (!settings.liveChat || chatModeDone) return;
    try {
      const entries = document.querySelectorAll(CHAT_MODE_ENTRIES);
      if (entries.length < 2) return; // menu not built yet (or YouTube changed it)
      chatModeDone = true;
      if (entries[0].classList.contains("iron-selected")) entries[1].click();
    } catch (e) {
      // YouTube changed something; leave its chat alone.
    }
  }

  /** Re-applies the parts that depend on YouTube's chat list, which appears late and can be reset. */
  function tick() {
    applyListTuning();
    applyChatMode();
  }

  /** Brings the chat document in line with the current settings. */
  function applyAll() {
    applyStyle();
    tick();
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Layout (watch page)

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

  /** Decides where chat should sit for the current layout mode and window width. */
  function desiredLayout(width) {
    if (settings.layoutMode !== "breakpoint") return settings.layoutMode;
    return width >= effectiveBreakpointPx() ? "side" : "below";
  }

  /** Coalesces bursts of triggers into one reconcile per frame. */
  function scheduleReconcile() {
    if (reconcileScheduled) return;
    reconcileScheduled = true;
    requestAnimationFrame(function () {
      reconcileScheduled = false;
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

  /**
   * Sets or clears YouTube's two-column flags on the watch page.
   * @param {Element} flexy - The watch page's `ytd-watch-flexy`.
   * @param {boolean} on - Whether the page should show two columns.
   */
  function setTwoColumns(flexy, on) {
    TWO_COLUMN_ATTRS.forEach((attr) => (on ? flexy.setAttribute(attr, "") : flexy.removeAttribute(attr)));
  }

  /**
   * Puts back YouTube's own two-column choice once the page has no live chat, so a normal video opened from a stream is not left stacked.
   * @param {Element} flexy - The watch page's `ytd-watch-flexy`.
   */
  function restoreYouTubeLayout(flexy) {
    if (youtubeTwoColumns === null) return;
    setTwoColumns(flexy, youtubeTwoColumns);
    youtubeTwoColumns = wroteTwoColumns = null;
  }

  /** Brings the chat position in line with the desired layout, doing nothing when it already matches. */
  function reconcile() {
    const flexy = document.querySelector(LAYOUT.flexy);
    const chatFrame = document.querySelector(LAYOUT.liveChatFrame);
    if (!flexy) return;
    if (!chatFrame) {
      restoreYouTubeLayout(flexy); // not a live chat page (any more)
      return;
    }
    ensureAttributeObserver(flexy);
    if (HANDS_OFF_ATTRS.some((attr) => flexy.hasAttribute(attr))) return; // theater/fullscreen - hands off

    const chatContainer = chatFrame.closest(LAYOUT.chatContainer);
    if (!chatContainer) return;

    const want = desiredLayout(window.innerWidth);
    const chatOnSide = !!chatContainer.closest(LAYOUT.secondary);
    const hasTwoColumns = flexy.hasAttribute("is-two-columns_");
    const matches = want === "side" ? chatOnSide && hasTwoColumns : !chatOnSide && !hasTwoColumns;
    if (matches) return;

    if (hasTwoColumns !== wroteTwoColumns) youtubeTwoColumns = hasTwoColumns; // YouTube changed it since our last write
    wroteTwoColumns = want === "side";
    if (want === "side") {
      const secondaryInner = document.querySelector(LAYOUT.secondaryInner);
      if (!secondaryInner) return;
      setTwoColumns(flexy, true);
      if (!chatOnSide) secondaryInner.insertBefore(chatContainer, secondaryInner.firstChild);
    } else {
      const below = document.querySelector(LAYOUT.belowPrimary);
      if (!below) return;
      setTwoColumns(flexy, false);
      if (chatOnSide) below.insertBefore(chatContainer, below.firstChild);
    }
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Tampermonkey menu

  /** Prompts for a breakpoint width and switches to breakpoint mode. */
  function promptBreakpoint() {
    const current = effectiveBreakpointPx();
    const input = window.prompt("Chat sits BESIDE the video when the window is at least this many pixels wide (narrower than this, chat stacks BELOW):", String(current));
    if (input === null) return;
    const value = parseInt(input, 10);
    if (Number.isFinite(value) && value >= 0) update({ layoutMode: "breakpoint", breakpointPx: value });
  }

  /** Prompts for how many messages to keep in the chat list. */
  function promptMaxMessages() {
    const input = window.prompt(`How many chat messages to keep (${MIN_MESSAGES}-${MAX_MESSAGES}; YouTube keeps ${YOUTUBE_MAX_MESSAGES}). Fewer is lighter:`, String(settings.maxMessages));
    if (input === null) return;
    const value = parseInt(input, 10);
    if (Number.isFinite(value) && value >= MIN_MESSAGES && value <= MAX_MESSAGES) update({ maxMessages: value });
  }

  /** (Re)registers the menu commands so their labels reflect the current settings. */
  function registerMenu() {
    if (!IS_TOP) return;
    if (typeof GM_unregisterMenuCommand === "function") menuIds.forEach((id) => GM_unregisterMenuCommand(id));
    menuIds = [];
    const onOff = (value) => (value ? "on" : "off");
    const mark = (mode) => (settings.layoutMode === mode ? "● " : "○ ");
    const custom = settings.breakpointPx === null ? `auto ${defaultBreakpointPx()}` : String(settings.breakpointPx);
    menuIds.push(GM_registerMenuCommand(`${mark("breakpoint")}Breakpoint: beside when window >= ${effectiveBreakpointPx()}px`, () => update({ layoutMode: "breakpoint" })));
    menuIds.push(GM_registerMenuCommand(`${mark("side")}Always beside the video`, () => update({ layoutMode: "side" })));
    menuIds.push(GM_registerMenuCommand(`${mark("below")}Always below the video`, () => update({ layoutMode: "below" })));
    menuIds.push(GM_registerMenuCommand(`Set breakpoint width... (now ${custom}px)`, promptBreakpoint));
    menuIds.push(GM_registerMenuCommand(`Timestamps: ${onOff(settings.timestamps)}`, () => update({ timestamps: !settings.timestamps })));
    menuIds.push(GM_registerMenuCommand(`Open on Live chat: ${onOff(settings.liveChat)}`, () => update({ liveChat: !settings.liveChat })));
    menuIds.push(GM_registerMenuCommand(`Messages kept: ${settings.maxMessages} (YouTube default ${YOUTUBE_MAX_MESSAGES})...`, promptMaxMessages));
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Start

  registerMenu();
  if (IS_CHAT) {
    applyAll();
    setInterval(tick, APPLY_INTERVAL_MS); // the list and menu appear later, and YouTube may reset the value
  }
  if (IS_LAYOUT) {
    window.addEventListener("resize", scheduleReconcile, { passive: true });
    document.addEventListener("yt-navigate-finish", scheduleReconcile);
    document.addEventListener("yt-page-data-updated", scheduleReconcile);
    scheduleReconcile();
    LAYOUT_RETRY_DELAYS_MS.forEach((delay) => setTimeout(scheduleReconcile, delay));
  }
  GM_addValueChangeListener(STORAGE_KEY, function (_key, _old, value) {
    settings = merged(value);
    registerMenu();
    if (IS_CHAT) applyAll();
    if (IS_LAYOUT) scheduleReconcile();
  });
})();
