// Shared by the content script and the popup.
globalThis.RH_DEFAULTS = Object.freeze({
  shortcuts: true, // keyboard keys + press-and-hold / drag on the video
  holdSpeed: 2, // playback speed while Space / the mouse is held down
  seekSeconds: 1, // tap ← / → (primary jump)
  seekSecondsShift: 5, // tap Shift + ← / → (secondary jump)
  showBar: true, // draggable progress bar along the bottom of the reel
  autoAdvance: false, // scroll to the next reel when the current one finishes
  playsBeforeAdvance: 1, // how many times to watch each reel before moving on
  maxSeconds: 0, // skip a reel after this many seconds watched (0 = never)
  showBadge: false, // small auto-scroll on/off pill in the corner of the page
});
