# YouTube Live Chat Tweaks

Shows a timestamp on every YouTube live chat message, and lightens busy chats.

## Install

Open [`youtube-live-chat-tweaks.user.js`](youtube-live-chat-tweaks.user.js) and click **Raw**;
Tampermonkey offers an install page. Then reload YouTube.

## Settings

Click the Tampermonkey icon on any YouTube page:

- **Timestamps**: show the time each message was sent. On a chat replay, YouTube shows the
  position in the video instead.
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

Measured in a headless Chromium with generated chat at 20 and 50 messages a second, main-thread
time per second of chat. Keeping 100 messages instead of 250 cut it by about 10-30% (for example
170 to 120 ms at 20 msg/s) and roughly halved what the chat holds in the page. Neither setup had
long tasks (over 50 ms). A "skip drawing off-screen messages" option (`content-visibility`) was
tried and removed: it added about 15-20 ms a second instead of saving any.
