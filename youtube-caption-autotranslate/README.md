# YouTube Caption Auto-Translate

Auto-translates YouTube captions into your target language (default **English**) the moment you turn
captions on — no more diving into Settings → Subtitles → Auto-translate → scrolling to find your
language.

## Install

Open [`youtube-caption-autotranslate.user.js`](youtube-caption-autotranslate.user.js) and click
**Raw**; Tampermonkey offers an install page. Then reload YouTube.

## Settings

Click the Tampermonkey icon on any YouTube page:

- **Auto-translate: on / off** — toggles the script.
- **Target language** — prompts for a language code (`en`, `ja`, `pt-BR`, …). The prompt lists the
  common codes; any code YouTube accepts works.

## Behaviour

It fires **once per enable**, so if you pick a different track by hand afterwards, that choice
sticks. Captions already in your target language are left alone, as are tracks YouTube marks as not
translatable.

Turning captions on is detected from the CC button's `aria-pressed` state. Because the track list is
not always ready the instant captions come on, it retries for ~6s before giving up on that enable.
Navigating to another video re-arms it.

## Notes

The player API is only reachable from the page's own world, so the script reaches `movie_player`
through `unsafeWindow` and drives it with the same call YouTube's own Auto-translate menu makes:

```js
movie_player.setOption("captions", "track", { ...track, translationLanguage: { languageCode, languageName } })
```

A cross-browser MV3 browser extension version of this exists as a separate project. This userscript
is a complete, self-contained implementation and is the source of truth for the userscript.
