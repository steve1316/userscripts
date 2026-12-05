// ==UserScript==
// @name         YouTube Playlist Sort
// @namespace    https://github.com/steve1316/youtube-playlist-sort
// @version      0.1.0
// @description  Force any YouTube playlist to play oldest to newest or newest to oldest by upload date.
// @author       steve1316
// @match        *://www.youtube.com/*
// @noframes
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// ==/UserScript==

/*
 * On a watch page with a playlist, adds "Original | Oldest first | Newest first" above the playlist panel. Choosing a
 * sorted order reads every video in the playlist, looks up each exact upload date, and reorders the panel. Nothing is
 * written to your account or to the playlist. The choice is remembered per playlist and dates are cached.
 *
 * The player keeps its own copy of the original order, so while a sorted order is on, the script also takes over Next,
 * Previous, Shift+N, Shift+P and the end of each video. With shuffle or "loop video" on it leaves those to YouTube.
 */
(function () {
  "use strict";

  const ORDERS_KEY = "ytPlaylistSortOrders"; // GM storage: the chosen order of each playlist
  const DATES_KEY = "ytPlaylistSortDates"; // GM storage: upload time of each video id
  const ORDERS = [ // saved value and button label
    ["original", "Original"],
    ["oldest", "Oldest first"],
    ["newest", "Newest first"],
  ];
  const PANEL_SELECTOR = "ytd-watch-flexy ytd-playlist-panel-renderer#playlist";
  const BAR_ID = "ytps-bar"; // element id of the order buttons
  const WINDOW_SIDE = 100; // rows kept on each side of the current video, so very long playlists stay light
  const DATE_WORKERS = 8; // date lookups in flight at once
  const MAX_PAGES = 500; // most windows read from one playlist, as a runaway guard
  const READ_ATTEMPTS = 3; // tries per window before giving up
  const GAP_STEP = 20; // how far to jump when a window has nothing new (a run of hidden videos)
  const MAX_CACHED_DATES = 20000; // oldest entries beyond this are dropped
  const SAVE_EVERY = 500; // dates are saved this often, so leaving the page loses little
  const REFUSAL_LIMIT = 8; // this many failed lookups in a row means YouTube is turning us away
  const TICK_MS = 1000; // how often the panel is checked

  const page = unsafeWindow;

  const playlists = new Map(); // listId -> { videos, dates, status, loading, ready, sorted }
  let nativeData = null; // YouTube's own data for the current video, restored by "Original"

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // YouTube access

  /**
   * The playlist id of this watch page. Mixes are endless, so they do not count.
   *
   * @returns The id, or null.
   */
  function currentListId() {
    if (location.pathname !== "/watch") return null;
    const id = new URLSearchParams(location.search).get("list");
    return id && !id.startsWith("RD") ? id : null;
  }

  /**
   * The id of the video being watched.
   *
   * @returns The id, or null.
   */
  function currentVideoId() {
    return new URLSearchParams(location.search).get("v");
  }

  /**
   * YouTube's playlist manager element.
   *
   * @returns The element, or null.
   */
  function manager() {
    const el = page.document.querySelector("yt-playlist-manager");
    return el && typeof el.getPlaylistData === "function" ? el : null;
  }

  /**
   * Makes an object readable by the page. Firefox keeps userscript objects in a separate world.
   *
   * @param value Plain data about to be handed to YouTube.
   * @returns The object to hand over.
   */
  function forPage(value) {
    return typeof cloneInto === "function" ? cloneInto(value, page) : value;
  }

  /**
   * Calls one of YouTube's own page APIs.
   *
   * @param endpoint Name after `/youtubei/v1/`.
   * @param body Request fields besides the context.
   * @returns The parsed reply. Throws when YouTube refuses.
   */
  async function api(endpoint, body) {
    const response = await page.fetch(`/youtubei/v1/${endpoint}?prettyPrint=false`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ context: page.ytcfg.get("INNERTUBE_CONTEXT"), ...body }),
    });
    if (!response.ok) throw new Error(`${endpoint} replied ${response.status}`);
    return response.json();
  }

  /**
   * Reads one window of a playlist. An empty reply is retried, so a hiccup cannot silently cut the list short.
   *
   * @param listId Playlist id.
   * @param index Position the window is centred on.
   * @returns YouTube's playlist object for that window.
   */
  async function readWindow(listId, index) {
    for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
      const reply = await api("next", { playlistId: listId, playlistIndex: index });
      const playlist = reply.contents?.twoColumnWatchNextResults?.playlist?.playlist;
      if (playlist?.contents) return playlist;
    }
    throw new Error("empty playlist reply");
  }

  /**
   * Reads every video of a playlist, in its own order, by stepping the watch page's playlist window along it.
   *
   * @param listId Playlist id.
   * @returns The panel renderers, each video once.
   */
  async function collectPlaylist(listId) {
    const byIndex = new Map();
    let cursor = 0;
    for (let i = 0; i < MAX_PAGES; i++) {
      const playlist = await readWindow(listId, cursor);
      let highest = -1;
      for (const item of playlist.contents) {
        const video = item.playlistPanelVideoRenderer;
        if (!video?.videoId) continue;
        const index = video.navigationEndpoint?.watchEndpoint?.index ?? 0;
        highest = Math.max(highest, index);
        byIndex.set(index, video);
      }
      cursor = highest >= cursor ? highest + 1 : cursor + GAP_STEP;
      if (cursor >= (playlist.totalVideos || 0)) break;
    }
    if (!byIndex.size) throw new Error("no videos");
    const seen = new Set(); // a video listed twice would send playback round in circles
    const videos = [...byIndex.keys()].sort((a, b) => a - b).map((index) => byIndex.get(index));
    return videos.filter((video) => !seen.has(video.videoId) && seen.add(video.videoId));
  }

  /**
   * Upload timestamps from the cache or from YouTube. Videos without a date are left out.
   *
   * @param ids Video ids of the playlist.
   * @param onProgress Called with the number done and the total.
   * @returns Map of id to timestamp. Throws when YouTube keeps refusing.
   */
  async function fetchDates(ids, onProgress) {
    const cache = GM_getValue(DATES_KEY, {});
    const queue = ids.filter((id) => !cache[id]);
    let done = ids.length - queue.length;
    let failures = 0;
    let refused = false;
    const worker = async () => {
      for (let id = queue.shift(); id && !refused; id = queue.shift()) {
        try {
          const reply = await api("player", { videoId: id });
          failures = 0;
          const time = Date.parse(reply.microformat?.playerMicroformatRenderer?.publishDate);
          if (time) cache[id] = time;
        } catch {
          if (++failures >= REFUSAL_LIMIT) refused = true;
        }
        onProgress(++done, ids.length);
        if (done % SAVE_EVERY === 0) GM_setValue(DATES_KEY, cache);
      }
    };
    await Promise.all(Array.from({ length: DATE_WORKERS }, worker));
    const keys = Object.keys(cache);
    if (keys.length > MAX_CACHED_DATES) {
      const wanted = new Set(ids);
      keys.filter((key) => !wanted.has(key)).slice(0, keys.length - MAX_CACHED_DATES).forEach((key) => delete cache[key]);
    }
    GM_setValue(DATES_KEY, cache);
    if (refused) throw new Error("refused");
    return new Map(ids.filter((id) => cache[id]).map((id) => [id, cache[id]]));
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Ordering

  /**
   * The saved order for a playlist.
   *
   * @param listId Playlist id.
   * @returns `original`, `oldest` or `newest`.
   */
  function orderFor(listId) {
    return GM_getValue(ORDERS_KEY, {})[listId] || "original";
  }

  /**
   * Remembers a playlist's order and applies it.
   *
   * @param listId Playlist id.
   * @param order `original`, `oldest` or `newest`.
   */
  function setOrder(listId, order) {
    const orders = GM_getValue(ORDERS_KEY, {});
    if (order === "original") delete orders[listId];
    else orders[listId] = order;
    GM_setValue(ORDERS_KEY, orders);
    const list = playlists.get(listId);
    if (list && !list.ready && !list.loading) playlists.delete(listId); // a failed read is retried on a new choice
    tick();
  }

  /**
   * Puts a ready playlist's videos in the chosen order. Videos without a date keep their relative order at the end.
   * The result is kept on the entry, because a ready playlist's dates no longer change.
   *
   * @param list The playlist's loaded entry.
   * @param order `original`, `oldest` or `newest`.
   * @returns The ordered renderers.
   */
  function sortVideos(list, order) {
    const { videos, dates } = list;
    if (order === "original") return videos;
    if (list.sorted?.order === order) return list.sorted.videos;
    const sign = order === "oldest" ? 1 : -1;
    const dated = videos.filter((v) => dates.has(v.videoId)).sort((a, b) => sign * (dates.get(a.videoId) - dates.get(b.videoId)));
    list.sorted = { order, videos: dated.concat(videos.filter((v) => !dates.has(v.videoId))) };
    return list.sorted.videos;
  }

  /**
   * Starts reading a playlist and its dates, once.
   *
   * @param listId Playlist id.
   * @returns The playlist's entry, which fills in as the read goes.
   */
  function load(listId) {
    if (playlists.has(listId)) return playlists.get(listId);
    const list = { videos: [], dates: new Map(), status: "Reading playlist...", loading: true, ready: false };
    playlists.set(listId, list);
    (async () => {
      try {
        list.videos = await collectPlaylist(listId);
        list.dates = await fetchDates(
          list.videos.map((v) => v.videoId),
          (done, count) => {
            list.status = `Dates ${done}/${count}`;
            showBar(listId);
          }
        );
        if (!list.dates.size) throw new Error("no dates");
        list.ready = true;
        const undated = list.videos.length - list.dates.size;
        list.status = `${list.videos.length} videos${undated ? `, ${undated} without a date at the end` : ""}`;
      } catch (e) {
        list.status = e.message === "refused" ? "YouTube refused the date lookups. Choose again to retry." : "Could not sort this playlist";
      }
      list.loading = false;
      tick();
    })();
    return list;
  }

  /**
   * A fingerprint of what the panel shows, to skip re-applying the same thing.
   *
   * @param data Playlist data of the panel.
   * @returns The fingerprint.
   */
  function signature(data) {
    return `${data.currentIndex}:${(data.contents || []).map((c) => c.playlistPanelVideoRenderer?.videoId).join()}`;
  }

  /**
   * Puts the sorted list, windowed around the current video, into YouTube's panel.
   *
   * @param mgr Playlist manager element.
   * @param data What the panel shows now.
   * @param list The playlist's loaded entry.
   * @param order `oldest` or `newest`.
   */
  function applyOrder(mgr, data, list, order) {
    const videos = sortVideos(list, order);
    const watching = currentVideoId();
    const position = Math.max(0, videos.findIndex((v) => v.videoId === watching));
    const start = Math.max(0, position - WINDOW_SIDE);
    const contents = videos.slice(start, position + WINDOW_SIDE).map((video, i) => {
      const selected = video.videoId === watching;
      return { playlistPanelVideoRenderer: { ...video, selected, indexText: { simpleText: selected ? "▶" : String(start + i + 1) } } };
    });
    const next = { ...nativeData, contents, currentIndex: position, localCurrentIndex: position - start, ytpsSorted: true };
    if (data.ytpsSorted && signature(data) === signature(next)) return;
    mgr.setPlaylistData(forPage(next));
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Control

  /**
   * Adds the order buttons above the panel's list when missing.
   *
   * @returns The button row, or null before the panel exists.
   */
  function ensureBar() {
    const panel = document.querySelector(PANEL_SELECTOR);
    const items = panel?.querySelector("#items");
    if (!items) return null;
    let bar = panel.querySelector(`#${BAR_ID}`);
    if (bar) return bar;
    bar = document.createElement("div");
    bar.id = BAR_ID;
    bar.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 12px;font:12px Roboto,Arial,sans-serif;color:var(--yt-spec-text-secondary,#aaa)";
    for (const [order, label] of ORDERS) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.order = order;
      button.textContent = label;
      button.addEventListener("click", () => setOrder(currentListId(), order));
      bar.appendChild(button);
    }
    bar.appendChild(document.createElement("span"));
    items.parentElement.insertBefore(bar, items);
    return bar;
  }

  /**
   * Brings the buttons' highlight and status text up to date.
   *
   * @param listId Playlist id. Ignored unless it is the one on screen.
   */
  function showBar(listId) {
    if (listId !== currentListId()) return;
    const bar = ensureBar();
    if (!bar) return;
    const order = orderFor(listId);
    bar.querySelectorAll("button").forEach((button) => {
      const on = button.dataset.order === order;
      if (button.dataset.on === String(on)) return;
      button.dataset.on = String(on);
      const background = on ? "var(--yt-spec-text-primary,#f1f1f1)" : "var(--yt-spec-badge-chip-background,#272727)";
      const colour = on ? "var(--yt-spec-text-primary-inverse,#0f0f0f)" : "var(--yt-spec-text-primary,#f1f1f1)";
      button.style.cssText = `border:0;border-radius:8px;padding:5px 10px;cursor:pointer;font:inherit;font-weight:500;background:${background};color:${colour}`;
    });
    const status = order === "original" ? "" : playlists.get(listId)?.status || "";
    const label = bar.querySelector("span");
    if (label.textContent !== status) label.textContent = status;
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Playback

  /**
   * Reads the panel's shuffle toggle.
   *
   * @returns True when shuffle is on.
   */
  function shuffling() {
    const toggles = [...(page.document.querySelector(PANEL_SELECTOR)?.querySelectorAll("ytd-toggle-button-renderer") || [])];
    return toggles.some((toggle) => toggle.data?.defaultIcon?.iconType === "SHUFFLE" && toggle.data.isToggled);
  }

  /**
   * Finds the video some places from the current one in the sorted order.
   *
   * @param step 1 for next, -1 for previous.
   * @returns The renderer, or null when playback should stop there. Undefined when YouTube should handle it (original order, not ready,
   * shuffle, or looping one video).
   */
  function neighbour(step) {
    const listId = currentListId();
    const order = listId && orderFor(listId);
    const list = playlists.get(listId);
    if (!order || order === "original" || !list?.ready || shuffling()) return undefined;
    const loop = manager()?.playlistLoopStateEntity_?.state;
    if (loop === "PLAYLIST_LOOP_STATE_ONE") return undefined;
    const videos = sortVideos(list, order);
    const position = videos.findIndex((v) => v.videoId === currentVideoId());
    if (position < 0) return undefined;
    const target = position + step;
    if (loop === "PLAYLIST_LOOP_STATE_ALL") return videos[(target + videos.length) % videos.length];
    return videos[target] || null;
  }

  /**
   * Opens a playlist entry the way clicking its row would.
   *
   * @param video Panel renderer to open.
   */
  function goTo(video) {
    const event = new page.CustomEvent("yt-navigate", forPage({ detail: { endpoint: video.navigationEndpoint }, bubbles: true, composed: true }));
    page.document.querySelector("ytd-app").dispatchEvent(event);
  }

  /**
   * Replaces YouTube's handling of an event with a step in the sorted order, when the sorted order is in charge.
   *
   * @param event Event to take over.
   * @param step 1 for next, -1 for previous.
   */
  function takeOver(event, step) {
    const video = neighbour(step);
    if (video === undefined) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (video) goTo(video);
  }

  /**
   * Handles the player's Next and Previous buttons.
   *
   * @param event Click event.
   */
  function onClick(event) {
    const button = event.target.closest?.("#movie_player .ytp-next-button, #movie_player .ytp-prev-button");
    if (button) takeOver(event, button.classList.contains("ytp-next-button") ? 1 : -1);
  }

  /**
   * Handles Shift+N and Shift+P, except while typing.
   *
   * @param event Keydown event.
   */
  function onKey(event) {
    const key = event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && event.key.toUpperCase();
    if (key !== "N" && key !== "P") return;
    const target = event.composedPath()[0];
    if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    takeOver(event, key === "N" ? 1 : -1);
  }

  /**
   * Handles the end of the video itself. Ads share the same video element and are left alone.
   *
   * @param event Ended event.
   */
  function onEnded(event) {
    const player = event.target.closest?.("#movie_player");
    if (player && !player.classList.contains("ad-showing")) takeOver(event, 1);
  }

  // //////////////////////////////////////////////////////////////////////////////////////////////////
  // Main loop

  /**
   * Keeps the buttons present and the panel in the chosen order. YouTube re-sends its own data on every video.
   */
  function tick() {
    try {
      const listId = currentListId();
      if (!listId) {
        document.getElementById(BAR_ID)?.remove();
        return;
      }
      const mgr = manager();
      const data = mgr?.getPlaylistData();
      if (!data || data.playlistId !== listId) return;
      if (!data.ytpsSorted) nativeData = data;
      const order = orderFor(listId);
      if (order === "original") {
        if (data.ytpsSorted && nativeData?.playlistId === listId) mgr.setPlaylistData(nativeData);
      } else {
        const list = load(listId);
        if (list.ready && nativeData?.playlistId === listId) applyOrder(mgr, data, list, order);
      }
      showBar(listId);
    } catch {}
  }

  window.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("ended", onEnded, true);
  window.addEventListener("yt-navigate-finish", tick);
  window.addEventListener("yt-page-data-updated", tick);
  setInterval(tick, TICK_MS);
  tick();
})();
