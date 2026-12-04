# YouTube Live Chat Tweaks

Shows a timestamp on every YouTube live chat message, and lightens busy chats.

## Install

Open [`youtube-live-chat-tweaks.user.js`](youtube-live-chat-tweaks.user.js) and click **Raw**;
Tampermonkey offers an install page. Then reload YouTube.

## Settings

Click the Tampermonkey icon on any YouTube page:

- **Timestamps**: show the time each message was sent. On a chat replay, YouTube shows the
  position in the video instead.
- **Skip drawing off-screen messages**: the browser skips layout and painting for messages
  scrolled out of view, which is most of the list.

Changes apply to open chats straight away, without a reload.

## Behaviour

Live chat is its own page (`/live_chat`, or `/live_chat_replay` for replays), shown in a frame on
the watch page or as the whole tab when popped out. Every message already carries a hidden
`#timestamp`; the script shows it with one injected stylesheet. The menu is registered by the
top-level page, and the chat frame follows the stored settings.
