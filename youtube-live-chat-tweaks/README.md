# YouTube Live Chat Tweaks

Shows a timestamp on every YouTube live chat message, opens chat on "Live chat" instead of
"Top chat", and lightens busy chats.

## Install

Open [`youtube-live-chat-tweaks.user.js`](youtube-live-chat-tweaks.user.js) and click **Raw**;
Tampermonkey offers an install page. Then reload YouTube.

## Settings

Click the Tampermonkey icon on any YouTube page:

- **Timestamps**: show the time each message was sent. On a chat replay, YouTube shows the
  position in the video instead.
- **Open on Live chat** (default on): switch chat from YouTube's "Top chat" to "Live chat", which
  shows every message, once each time a chat opens. Picking Top chat afterwards sticks for that chat.
- **Messages kept** (default 100): how many messages the chat list holds. YouTube keeps 250;
  fewer means less for the browser to manage. Older messages drop off the top sooner.

Changes apply to open chats straight away, without a reload.

## Behaviour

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
