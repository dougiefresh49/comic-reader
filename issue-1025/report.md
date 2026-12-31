# Reader checks, 30 December 2026

Branch issue-1025-reader-fixes, 7e2ed5e. Passed in muted Chrome at 1200 × 800, editor at 1050 × 700.

## Method

I ran the production build against a read-only fixture with six pages and 17 audio clips. I used mouse, keyboard and touch input through Playwright and recorded media events. I never pressed Save. No design frames applied.

## Behavior

| Check | Result | Evidence |
|---|---|---|
| Scene and panel reads | Pass | A failed read no longer shows [Save](app-scenes-before.png). The [retry screen](app-scenes-after.png) appears instead. A successful empty read still opens. |
| Panel playback | Pass | A silent tap on panel 1 reached panel 3. A manual turn to an empty panel stopped the old clip. Double tapping into and out of panel view kept one clip playing and the highlight moved. |
| Auto-turn | Pass | With [Auto-turn off](app-auto-turn-off.png) both voiced and silent final panels stopped. A manual turn still worked. |
| Navigation | Pass | Right drag on page 3 landed on 2, left on 4. Two panel swipes reached panel 3. Pinching, panning and cancelling a touch left the page alone. |
| Existing download | Pass after fix | The [first attempt](app-upgrade-before.png) used the old worker. Waiting for the new one let the [retry](app-upgrade-after.png) store navigation, open 3 offline, turn to 4 and reload online. |
| Partial download | Pass | [Missing audio](app-download-partial.png), a failed page and a navigation error with HTTP 200 all prevented a green check. Restoring the clip and retrying worked. |
| Cold start | Pass | I cleared the HTTP cache, closed Chrome and stopped both servers. From the library I opened the book, visited all six pages, played a clip, crossed a page during narration and reloaded. |

## Fixes and limits

Download waits for the new worker. If the browser denies cache access, the online reader still loads. Older downloads need refreshing. Phone and TV hardware were outside this check.

## Review retest at 5c6362c

I reproduced all three review findings on the test comic and repeated the same inputs after the fixes.

- Double tap out of panel view and back, then swipe left twice. Before, the reader stayed on [panel 1](app-touch-before.png). After, the live region announced panel 2 and then panel 3.
- Press Right during a line. Before, the media element sought from 0.66 seconds to zero. After, it paused without seeking and the next clip started. Chrome was muted, so this cannot confirm how a TV decoder sounds.
- Force reload a book page with the current worker installed. The tab lost its controller and the [download button](app-reload-before.png) stayed disabled. After the fix, the button enabled against the active worker.
