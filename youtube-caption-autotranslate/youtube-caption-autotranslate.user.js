// ==UserScript==
// @name         YouTube Caption Auto-Translate
// @namespace    https://github.com/steve1316/youtube-caption-autotranslate
// @version      0.2.0
// @description  When you turn captions on, automatically translate them to your target language (default English).
// @author       steve1316
// @match        *://*.youtube.com/*
// @run-at       document-start
// @noframes
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// ==/UserScript==

/*
 * When captions turn on (or a video loads with them already on), this translates the active track to your
 * target language via the player API - the same call YouTube's own "Auto-translate" menu makes:
 *   movie_player.setOption("captions","track", { ...currentTrack, translationLanguage: { languageCode, languageName } })
 * If the video has its own subtitles in the target language (creator-made first, then auto-generated), it switches
 * to those instead of translating; a track counts if its code is the target or a regional form of it (`en-US` for
 * `en`). It fires once per enable, so a manual track change afterward is respected. The player object lives in
 * the page world, so it is reached via `unsafeWindow`.
 *
 * Settings live in the Tampermonkey menu (click the Tampermonkey icon on a YouTube page): toggle on/off and
 * set the target language.
 */

(function () {
  "use strict";

  const STORAGE_KEY = "ycatSettings";
  const DEFAULTS = { enabled: true, targetCode: "en", targetName: "English" };
  const LANGUAGES = [
    { code: "en", name: "English" },
    { code: "es", name: "Spanish" },
    { code: "pt-BR", name: "Portuguese (Brazil)" },
    { code: "fr", name: "French" },
    { code: "de", name: "German" },
    { code: "it", name: "Italian" },
    { code: "ru", name: "Russian" },
    { code: "ja", name: "Japanese" },
    { code: "ko", name: "Korean" },
    { code: "zh-CN", name: "Chinese (Simplified)" },
    { code: "zh-TW", name: "Chinese (Traditional)" },
    { code: "hi", name: "Hindi" },
    { code: "ar", name: "Arabic" },
    { code: "id", name: "Indonesian" },
    { code: "vi", name: "Vietnamese" },
    { code: "tr", name: "Turkish" },
    { code: "th", name: "Thai" },
  ];

  const CC_BUTTON_SELECTOR = ".ytp-subtitles-button";
  const TRACK_RETRY_INTERVAL_MS = 500;
  const TRACK_MAX_RETRIES = 12;
  const BOOT_RETRY_DELAYS_MS = [0, 500, 1500, 3000, 5000];

  let settings = loadSettings();
  let captionsWereOn = false;
  let buttonObserver = null;
  let observedButton = null;
  let retryTimer = null;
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

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Translation

  /** The page-world YouTube player, reached through unsafeWindow. */
  function getPlayer() {
    try {
      return unsafeWindow.document.getElementById("movie_player");
    } catch (e) {
      return null;
    }
  }

  /** Whether a language code is the target language or a regional form of it (`en-US` for `en`). */
  function isTargetLanguage(code, targetCode) {
    if (!code || !targetCode) return false;
    const c = code.toLowerCase();
    const t = targetCode.toLowerCase();
    return c === t || c.startsWith(t + "-");
  }

  /**
   * Decides what to do with the active track: `null` to leave it, `{ track, translate: false }` to switch to the
   * video's own track in the target language, or `{ track, translate: true }` to auto-translate the active track.
   */
  function chooseTrack(current, tracks, targetCode) {
    if (isTargetLanguage(current.languageCode, targetCode) && !current.translationLanguage) return null;
    const own = tracks.filter((t) => t && isTargetLanguage(t.languageCode, targetCode));
    const pick = own.find((t) => t.kind !== "asr") || own[0];
    if (pick) return { track: pick, translate: false };
    if (current.translationLanguage && current.translationLanguage.languageCode === targetCode) return null;
    if (current.is_translateable === false) return null;
    return { track: current, translate: true };
  }

  /** The video's caption tracks, auto-generated ones included; empty if the player cannot list them. */
  function trackList(player) {
    try {
      const list = player.getOption("captions", "tracklist", { includeAsr: true });
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  /** Switches to one of the video's own tracks, with no translation. */
  function switchTo(player, track) {
    try {
      player.setOption("captions", "track", track);
    } catch (e) {}
  }

  /** Resolves the target language's display name from the player, falling back to the stored name. */
  function resolveTargetName(player) {
    try {
      const languages = player.getOption("captions", "translationLanguages");
      const found = Array.isArray(languages) ? languages.find((l) => l.languageCode === settings.targetCode) : null;
      if (found) return found.languageName;
    } catch (e) {}
    return settings.targetName;
  }

  /** Applies the auto-translation to the given track. */
  function translate(player, track) {
    const languageName = resolveTargetName(player);
    try {
      player.loadModule("captions");
    } catch (e) {}
    try {
      player.setOption("captions", "track", { ...track, translationLanguage: { languageCode: settings.targetCode, languageName } });
    } catch (e) {}
  }

  /** Stops any in-flight track-readiness polling. */
  function stopRetry() {
    if (retryTimer !== null) {
      clearInterval(retryTimer);
      retryTimer = null;
    }
  }

  /** Picks or translates the track once captions are on and a track is readable, retrying until it is. */
  function applyOnce() {
    stopRetry();
    if (!settings.enabled) return;
    let tries = 0;
    const attempt = () => {
      const player = getPlayer();
      if (!player || typeof player.getOption !== "function") return false;
      let track = null;
      try {
        track = player.getOption("captions", "track") || null;
      } catch (e) {
        return false;
      }
      if (!track || !track.languageCode) return false;
      const choice = chooseTrack(track, trackList(player), settings.targetCode);
      if (choice && choice.translate) translate(player, choice.track);
      else if (choice) switchTo(player, choice.track);
      return true;
    };
    if (attempt()) return;
    retryTimer = setInterval(() => {
      if (attempt() || ++tries >= TRACK_MAX_RETRIES) stopRetry();
    }, TRACK_RETRY_INTERVAL_MS);
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // CC button watching

  /** Fires applyOnce only on an off->on transition of the CC button. */
  function onButtonState() {
    const on = observedButton && observedButton.getAttribute("aria-pressed") === "true";
    if (on && !captionsWereOn) {
      captionsWereOn = true;
      applyOnce();
    } else if (!on && captionsWereOn) {
      captionsWereOn = false;
      stopRetry();
    }
  }

  /** Finds and observes the CC button, re-attaching if the player replaced it. */
  function ensureButtonObserver() {
    const button = document.querySelector(CC_BUTTON_SELECTOR);
    if (!button) return;
    if (button !== observedButton) {
      if (buttonObserver) buttonObserver.disconnect();
      observedButton = button;
      buttonObserver = new MutationObserver(onButtonState);
      buttonObserver.observe(button, { attributes: true, attributeFilter: ["aria-pressed"] });
    }
    onButtonState();
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Tampermonkey menu

  /** Persists a settings change, refreshes the menu labels, and re-applies if captions are on. */
  function commit() {
    saveSettings();
    registerMenu();
    if (captionsWereOn) applyOnce(); // applyOnce itself no-ops when disabled
  }

  /** Prompts for a target language code and applies it. */
  function promptTargetLanguage() {
    const hint = LANGUAGES.map((l) => `${l.code} = ${l.name}`).join("\n");
    const input = window.prompt(`Enter a target language code (translate captions into this language):\n\n${hint}`, settings.targetCode);
    if (input === null) return;
    const code = input.trim();
    if (!code) return;
    const known = LANGUAGES.find((l) => l.code === code);
    settings = { ...settings, targetCode: code, targetName: known ? known.name : code };
    commit();
  }

  /** Toggles the feature on/off. */
  function toggleEnabled() {
    settings = { ...settings, enabled: !settings.enabled };
    commit();
  }

  /** (Re)registers the menu commands so labels reflect the current settings. */
  function registerMenu() {
    if (typeof GM_unregisterMenuCommand === "function") menuIds.forEach((id) => GM_unregisterMenuCommand(id));
    menuIds = [];
    menuIds.push(GM_registerMenuCommand(`${settings.enabled ? "● " : "○ "}Auto-translate: ${settings.enabled ? "on" : "off"}`, toggleEnabled));
    menuIds.push(GM_registerMenuCommand(`Target language: ${settings.targetName} (${settings.targetCode})`, promptTargetLanguage));
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Start

  document.addEventListener("yt-navigate-finish", () => {
    stopRetry();
    captionsWereOn = false;
    ensureButtonObserver();
  });

  registerMenu();
  BOOT_RETRY_DELAYS_MS.forEach((delay) => setTimeout(ensureButtonObserver, delay));
})();
