# YouTube Live Chat Layout

Choose the window width at which YouTube live chat switches between sitting **beside** the video and
**below** it, instead of accepting YouTube's own breakpoint.

## Install

Open [`youtube-chat-layout.user.js`](youtube-chat-layout.user.js) and click **Raw**; Tampermonkey
offers an install page. Then reload YouTube.

## Settings

Click the Tampermonkey icon on any YouTube page:

- **Breakpoint mode** — chat sits beside the video when the window is at least *N* px wide, stacked
  below it otherwise.
- **Always beside** / **Always below** — overrides that ignore the window width.
- **Set breakpoint width…** — prompts for *N*.

Useful defaults: **1500px** suits a 2K/1440p display, **850px** suits 1080p.

## Behaviour

YouTube decides chat placement by toggling the `is-two-columns_` attribute on `ytd-watch-flexy` and
moving `#chat-container` between `#secondary-inner` (beside the player) and the primary column's
`#below` (stacked). This script performs the same move at your breakpoint and re-applies it whenever
YouTube re-asserts its own layout after a resize or navigation.
