// ==UserScript==
// @name         YouTube Live Chat Tweaks
// @namespace    https://github.com/steve1316/youtube-live-chat-tweaks
// @version      0.1.0
// @description  Show timestamps on YouTube live chat messages, open chat on Live chat, and lighten busy chats.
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
  const DEFAULTS = { timestamps: true, liveChat: true, maxMessages: 100 };
  const YOUTUBE_MAX_MESSAGES = 250; // YouTube's own `maxItemsToDisplay` for the chat list
  const STYLE_ID = "yt-live-chat-tweaks-style";
  const LIST_SELECTOR = "yt-live-chat-item-list-renderer";
  const CHAT_MODE_ENTRIES = "yt-sort-filter-sub-menu-renderer tp-yt-paper-listbox > a"; // Top chat, then Live chat
  const APPLY_INTERVAL_MS = 1000;
  const MIN_MESSAGES = 20;
  const MAX_MESSAGES = 1000;

  const IS_CHAT = /^\/live_chat(_replay)?\/?$/.test(location.pathname);
  const IS_TOP = window.top === window;
  if (!IS_CHAT && !IS_TOP) return; // some other iframe (embed, ad) - nothing to do

  let settings = loadSettings();
  let menuIds = [];
  let chatModeDone = false; // the Live chat switch happens once per chat load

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
  // Tampermonkey menu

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
  GM_addValueChangeListener(STORAGE_KEY, function (_key, _old, value) {
    settings = merged(value);
    registerMenu();
    if (IS_CHAT) applyAll();
  });
})();
