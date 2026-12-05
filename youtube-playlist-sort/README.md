# YouTube Playlist Sort

Force any playlist, including other people's, to play oldest to newest or newest to oldest by
upload date.

## Install

Open [`youtube-playlist-sort.user.js`](youtube-playlist-sort.user.js) and click **Raw**;
Tampermonkey offers an install page. Then reload YouTube.

## Use

Open a video from a playlist. Above the playlist panel, pick **Original**, **Oldest first** or
**Newest first**.

## Behaviour

- The sort is by each video's upload date.
- The whole playlist is sorted. The panel shows up to 100 videos either side of the current one.
- A video listed more than once appears once in a sorted order, so playback cannot loop on it.
- If YouTube refuses the date lookups, the playlist keeps its own order. Choosing the order again
  retries.
- Next, Previous, Shift+N, Shift+P and autoplay follow the sorted order. Keyboard media keys are
  not taken over.
- With shuffle or "loop video" on, YouTube handles playback as usual.
- The choice is remembered per playlist. Changing it does not interrupt the current video.
- Dates are cached, so the first sort of a long playlist is the slow one. A playlist of about
  2,000 videos takes a minute or two the first time.
- Nothing is saved to your account or to the playlist.
- Only the watch page is changed. Mixes and the playlist overview page are left alone.
