# userscripts

My Tampermonkey userscripts, collected in one place. Each script is standalone — one folder, one
`.user.js`, no build step and no shared dependencies.

| Script | Site | What it does |
| --- | --- | --- |
| [YouTube Caption Auto-Translate](youtube-caption-autotranslate/) | youtube.com | Auto-translates captions to your target language the moment you turn captions on. |
| [YouTube Live Chat Tweaks](youtube-live-chat-tweaks/) | youtube.com | Places live chat beside or below the video at your breakpoint, shows message timestamps, opens chat on "Live chat", and lightens busy chats. |
| [YouTube Playlist Sort](youtube-playlist-sort/) | youtube.com | Plays any playlist oldest to newest or newest to oldest by upload date. |

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) (Chrome or Firefox). [Violentmonkey](https://violentmonkey.github.io/) works too.
2. Open a script's `.user.js` on GitHub and click **Raw** — Tampermonkey intercepts it and offers an install page.

Alternatively, paste the file's contents into a new script in the Tampermonkey dashboard.

## Settings

All scripts are configured from the **Tampermonkey menu** — click the Tampermonkey icon while on
a YouTube page and the script's options appear there, labelled with their current values.

Settings persist via `GM_setValue`, so they survive reinstalling a script as long as its `@name` and
`@namespace` are unchanged.
