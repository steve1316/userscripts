# YouTube Live Chat Tweaks

Everything for YouTube live chat in one script: choose when chat sits beside the video or below
it, show a timestamp on every message, open chat on "Live chat" instead of "Top chat", and lighten
busy chats.

## Install

Open [`youtube-live-chat-tweaks.user.js`](youtube-live-chat-tweaks.user.js) and click **Raw**;
Tampermonkey offers an install page. Then reload YouTube.

This replaces the old **YouTube Live Chat Layout** script. Its last update does nothing, so it stops
moving the chat once Tampermonkey updates it. Uninstall it from the dashboard to tidy up. Tampermonkey
keeps settings per script, so set your
breakpoint again if you had changed it.

## Settings

Click the Tampermonkey icon on any YouTube page.

Layout, on the watch page:

- **Breakpoint** (default): chat sits beside the video when the window is at least *N* px wide,
  below it otherwise. *N* defaults to 1500 on a 1440p/2K or larger display and 850 on 1080p.
- **Always beside** / **Always below**: ignore the window width.
- **Set breakpoint width...**: prompts for *N*.

Chat:

- **Timestamps**: show the time each message was sent. On a chat replay, YouTube shows the
  position in the video instead.
- **Open on Live chat** (default on): switch chat from YouTube's "Top chat" to "Live chat", which
  shows every message, once each time a chat opens. Picking Top chat afterwards sticks for that chat.
- **Messages kept** (default 100): how many messages the chat list holds. YouTube keeps 250;
  fewer means less for the browser to manage. Older messages drop off the top sooner.

Changes apply to open chats straight away, without a reload.

## Behaviour

YouTube decides chat placement by toggling the `is-two-columns_` attribute on `ytd-watch-flexy` and
moving `#chat-container` between `#secondary-inner` (beside the player) and the primary column's
`#below` (stacked). The script makes the same move at your breakpoint and re-applies it whenever
YouTube re-asserts its own layout after a resize or navigation. Theater and fullscreen are left to
YouTube.

Live chat is its own page (`/live_chat`, or `/live_chat_replay` for replays), shown in a frame on
the watch page or as the whole tab when popped out. Every message already carries a hidden
`#timestamp`; the script shows it with one injected stylesheet. The menu is registered by the
top-level page, and the chat frame follows the stored settings.

The message count is YouTube's own `maxItemsToDisplay` on the chat list, re-applied every second
because YouTube can reset it. If YouTube renames it, that setting stops working but chat is
unaffected. There is no smooth-scrolling switch: YouTube manages its smooth scrolling itself, and
it costs little next to drawing messages.

## Performance

Measured in a headless Chromium with generated chat, as main-thread time per second, two runs of
each setting in one session. Keeping 100 messages instead of 250 cut it from 174-181 to 130-137 ms
at 20 messages a second (about 25%), and from 190-198 to 158-160 ms at 50 a second (about 18%). The
chat page held about 7,600 elements instead of 12,200. Neither setting had long tasks (over 50 ms).
A "skip drawing off-screen messages" option (`content-visibility`) was tried and removed: it added
about 15-20 ms a second instead of saving any.
