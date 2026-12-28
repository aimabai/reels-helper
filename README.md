# Reels Helper (Firefox)

Adds video-player controls to Instagram Reels on desktop.

| Control | What it does |
|---|---|
| Hold **Space** | Plays at 2× while held, then back to normal (tap Space to pause/play) |
| Press & hold on the video (mouse) | Same: 2× while held |
| Drag sideways on the video | Scrub, like on a phone. The full width of the video = the whole reel |
| Progress bar at the bottom of the reel | Click to jump, or drag to scrub. It gets thicker when you hover over it |
| **←** / **→** | Tap: jump 1s. Hold: scrub smoothly, faster the longer you hold |
| **Shift + ← / →** | Tap: jump 5s. Hold: scrub slowly, for fine positioning |
| **J** / **K** | Next / previous reel |
| **A** | Turn auto-scroll on or off |

The reel pauses while you scrub and carries on when you let go. A small box over the video shows the time (`0:12 / 0:31`).

You can change these in the toolbar popup:
- Hold speed: 1.5×, 2×, 2.5×, 3× or 4×.
- How far a tap on ← / → jumps (main) and on Shift + ← / → (second).
- Whether the progress bar is shown.
- **Auto-scroll** (off by default): go to the next reel when one ends, optionally after watching it N times or after X seconds.

It only does anything on `instagram.com/reels/…`, `/reel/…` and `/username/reel/…` pages, and on a reel you open from a DM chat. It ignores keys while you're typing a comment or a message. It doesn't use the network, collect data or need an API key.

## Install (temporary, for testing)

1. Download this repo (**Code → Download ZIP**, then unzip) or `git clone` it.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on…** and choose `manifest.json` from the folder.
4. Open https://www.instagram.com/reels/.

Firefox removes temporary add-ons when it restarts. To keep it installed, either:
- get it signed for free as an *unlisted* add-on at https://addons.mozilla.org/developers/ (zip this folder's contents and upload), or
- use Firefox Developer Edition or Nightly and set `xpinstall.signatures.required` to `false` in `about:config`.

After changing a file, click **Reload** on the add-on in `about:debugging`.

## How it works

It doesn't rely on Instagram's class names. It picks the `<video>` with the most area on screen and controls that one directly. Videos that are hidden or covered don't count, and when a reel is open in a pop-up (say, from your DMs) only that one does, so the controls never stay on the reel behind it. It also leaves anything drawn over the reel, like the DM panel, to Instagram (`playbackRate`, `currentTime`, `play()` and `pause()`). Its key and mouse listeners run before Instagram's, so Space doesn't also scroll the page. A release after a long press is swallowed so it doesn't count as a click that pauses the reel.

## License

[MIT](LICENSE). Not affiliated with or endorsed by Instagram or Meta.
