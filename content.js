// Reels Helper: runs on instagram.com but only acts on /reels/ and /reel/ pages.
// It finds reels by looking for <video> elements on screen rather than by
// Instagram's class names, which change all the time.
(() => {
  "use strict";

  const DEFAULTS = globalThis.RH_DEFAULTS;
  let settings = { ...DEFAULTS };

  const HOLD_MS = 250; // a press longer than this counts as "holding"
  const DRAG_START_PX = 8; // move this far before a press becomes a drag
  const BAR_HIT_PX = 14; // height of the grabbable strip at the bottom of the reel
  const NEAR_END = 0.35; // seconds before the end that count as "watched to the end"
  const COOLDOWN_MS = 1200; // ignore auto-advance triggers right after a scroll
  const PENDING_MS = 700; // quick J/K presses chain from the last target, not the old reel

  const track = new WeakMap(); // <video> -> auto-advance state for the reel it's showing

  // A reel opened on top of the page (from DMs, a profile, a link) sits in one of these.
  const LAYER_SEL = '[role="dialog"], [aria-modal="true"]';
  // /reels/…, /reel/…, and the newer /username/reel/… links
  const REEL_PATH = /^\/(?:[\w.]+\/)?reels?\//;

  // In a DM chat (/direct/…) only act while a reel is open on top of it.
  let dmReelAt = 0;
  let dmReel = false;
  function reelDialogOpen() {
    const now = Date.now();
    if (now - dmReelAt < 200) return dmReel;
    dmReelAt = now;
    dmReel = [...document.querySelectorAll(LAYER_SEL)].some((d) =>
      [...d.querySelectorAll("video")].some((v) => {
        const r = v.getBoundingClientRect();
        return r.width > 200 && r.height > 200;
      })
    );
    return dmReel;
  }

  const onReelsPage = () =>
    REEL_PATH.test(location.pathname) || (location.pathname.startsWith("/direct/") && reelDialogOpen());

  const isTyping = (el) =>
    el instanceof HTMLElement &&
    (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

  const swallow = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  const fmt = (sec) => {
    if (!Number.isFinite(sec)) return "--:--";
    const s = Math.max(0, Math.floor(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };

  const speed = () => Number(settings.holdSpeed) || 2;

  const stepFor = (shift) =>
    Math.max(1, Number(shift ? settings.seekSecondsShift : settings.seekSeconds) || (shift ? 1 : 5));

  const maxTime = (v) => (Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.05) : Infinity);

  function setTime(v, t) {
    v.currentTime = t;
    const s = track.get(v);
    if (s) s.lastTime = t; // so auto-scroll doesn't mistake a jump for a finished loop
  }

  // ---------- finding reels ----------

  function laidOutVideos() {
    return [...document.querySelectorAll("video")].filter((v) => {
      const r = v.getBoundingClientRect();
      return r.width > 80 && r.height > 80;
    });
  }

  function visibleArea(el) {
    const r = el.getBoundingClientRect();
    const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
    return w > 0 && h > 0 ? w * h : 0;
  }

  // Is it actually painted? Instagram keeps pages you left mounted but hidden.
  function shown(el) {
    if (typeof el.checkVisibility === "function") {
      return el.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
        checkOpacity: true, // older name of the same options
        checkVisibilityCSS: true,
      });
    }
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && Number(cs.opacity) > 0;
  }

  const ours = (el) => el instanceof Element && !!el.closest("#reels-helper-bar, #reels-helper-osd, #reels-helper-badge");

  // The reel's own box: the video plus the wrappers around it that are about the same size,
  // which is where Instagram puts the caption, mute button and so on.
  function reelBox(v) {
    const r = v.getBoundingClientRect();
    let box = v;
    for (let p = v.parentElement; p && p !== document.body; p = p.parentElement) {
      const q = p.getBoundingClientRect();
      if (q.width > r.width * 1.25 + 40 || q.height > r.height * 1.25 + 40) break;
      box = p;
    }
    return box;
  }

  // The fixed-position layer an element lives in (a pop-up, the floating DM panel...), if any.
  function fixedLayer(el) {
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
      if (getComputedStyle(p).position === "fixed") return p;
    }
    return null;
  }

  function topAt(x, y) {
    for (const el of document.elementsFromPoint(x, y)) if (!ours(el)) return el;
    return null;
  }

  // Something from another layer is drawn over the video at this point.
  function blockedAt(v, x, y) {
    const hit = topAt(x, y);
    if (!hit || hit === v || v.contains(hit) || reelBox(v).contains(hit)) return false;
    const layer = fixedLayer(hit);
    return !!layer && !layer.contains(v);
  }

  function covered(v) {
    const r = v.getBoundingClientRect();
    const left = Math.max(r.left, 0);
    const right = Math.min(r.right, innerWidth);
    const top = Math.max(r.top, 0);
    const bottom = Math.min(r.bottom, innerHeight);
    if (right <= left || bottom <= top) return true;
    const y = (top + bottom) / 2;
    let n = 0;
    for (const f of [0.25, 0.5, 0.75]) if (blockedAt(v, left + (right - left) * f, y)) n += 1;
    return n >= 2;
  }

  const inLayer = (v) => !!v.closest(LAYER_SEL);

  // Reels you could be watching: painted, inside the top pop-up if one holds a reel, and not
  // hidden behind something else. Without this the old reel under a pop-up kept the controls.
  function candidates() {
    let vids = laidOutVideos().filter(shown);
    const layers = [...document.querySelectorAll(LAYER_SEL)].filter((d) => vids.some((v) => d.contains(v)));
    if (layers.length) {
      const topLayer = layers[layers.length - 1];
      vids = vids.filter((v) => topLayer.contains(v));
    }
    const open = vids.filter((v) => !covered(v));
    return open.length ? open : vids;
  }

  // The reel you're watching is the video with the most area on screen.
  function currentVideo(videos = candidates()) {
    let best = null;
    let bestArea = 0;
    for (const v of videos) {
      const a = visibleArea(v);
      if (a > bestArea) {
        best = v;
        bestArea = a;
      }
    }
    return best;
  }

  function inside(el, x, y) {
    const r = el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  function scrollParent(el) {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 10) return p;
    }
    return document.scrollingElement;
  }

  // ---------- on-screen display (speed / time feedback over the video) ----------
  // Styles live in content.css, an extension stylesheet that Instagram's
  // Content Security Policy can't block.

  let osd = null;
  let osdText = null;
  let osdTrack = null;
  let osdFill = null;
  let osdTimer = null;
  let osdState = null; // { video, label, progress, time }

  function buildOsd() {
    osd = document.createElement("div");
    osd.id = "reels-helper-osd";
    osdText = document.createElement("span");
    osdText.className = "rh-text";
    osdTrack = document.createElement("div");
    osdTrack.className = "rh-track";
    osdFill = document.createElement("div");
    osdFill.className = "rh-fill";
    osdTrack.append(osdFill);
    osd.append(osdText, osdTrack);
  }

  function drawOsd() {
    if (!osdState) return;
    const { video: v, label, progress, time } = osdState;
    const r = v.getBoundingClientRect();
    osd.style.left = `${r.left + r.width / 2}px`;
    osd.style.top = `${Math.max(r.top, 0) + 16}px`;
    const t = time ? time() : v.currentTime;
    const times = `${fmt(t)} / ${fmt(v.duration)}`;
    osdText.textContent = progress ? (label ? `${label}   ${times}` : times) : label;
    // No need for a second progress bar when the bottom bar is showing.
    osdTrack.hidden = !progress || Boolean(bar && !bar.hidden);
    if (progress && Number.isFinite(v.duration) && v.duration > 0) {
      osdFill.style.width = `${clamp(t / v.duration, 0, 1) * 100}%`;
    }
  }

  function showOsd(video, label, { progress = false, sticky = false, time = null } = {}) {
    if (!osd) buildOsd();
    if (!osd.isConnected) document.body.appendChild(osd);
    osdState = { video, label, progress, time };
    drawOsd();
    osd.hidden = false;
    clearTimeout(osdTimer);
    osdTimer = sticky ? null : setTimeout(hideOsd, 900);
  }

  function hideOsd() {
    clearTimeout(osdTimer);
    osdTimer = null;
    osdState = null;
    if (osd) osd.hidden = true;
  }

  // ---------- hold for speed ----------

  let boost = null; // { video, prevRate, wasPaused }

  function startBoost(wasPaused) {
    if (boost) return;
    const v = currentVideo();
    if (!v) return;
    const rate = speed();
    boost = {
      video: v,
      prevRate: v.playbackRate === rate ? 1 : v.playbackRate || 1,
      wasPaused: wasPaused ?? v.paused,
    };
    v.playbackRate = rate;
    if (v.paused) v.play().catch(() => {});
    showOsd(v, `${rate}×  ▶▶`, { progress: true, sticky: true });
  }

  function stopBoost() {
    if (!boost) return;
    const { video, prevRate, wasPaused } = boost;
    boost = null;
    video.playbackRate = prevRate;
    if (wasPaused) video.pause();
    hideOsd();
  }

  // ---------- play / pause / jump ----------

  function togglePlay() {
    const v = currentVideo();
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      showOsd(v, "▶  Play");
    } else {
      v.pause();
      showOsd(v, "❚❚  Pause");
    }
  }

  function jump(delta) {
    const v = currentVideo();
    if (!v) return;
    setTime(v, clamp(v.currentTime + delta, 0, maxTime(v)));
    if (boost) drawOsd();
    else showOsd(v, `${delta > 0 ? "+" : "−"}${Math.abs(delta)}s`, { progress: true });
  }

  // ---------- scrubbing (shared by drag, the progress bar and held arrow keys) ----------
  // The reel is paused while you scrub and picks up again when you let go.

  let scrub = null; // { video, wasPaused, target, waiting }

  function beginScrub(v, wasPaused = v.paused) {
    endScrub();
    stopBoost();
    scrub = { video: v, wasPaused, target: v.currentTime, waiting: false };
    v.pause();
    document.documentElement.classList.add("rh-scrubbing");
    window.getSelection()?.removeAllRanges();
    showOsd(v, "", {
      progress: true,
      sticky: true,
      time: () => (scrub ? scrub.target : v.currentTime),
    });
  }

  function scrubTo(t) {
    if (!scrub) return;
    scrub.target = clamp(t, 0, maxTime(scrub.video));
    drawOsd();
    pushScrubSeek();
  }

  // Keep one seek in flight at a time; when it lands, jump to the newest target.
  // This keeps the picture following your hand instead of queueing up seeks.
  function pushScrubSeek() {
    const v = scrub.video;
    if (v.seeking) {
      scrub.waiting = true;
      return;
    }
    scrub.waiting = false;
    if (Math.abs(v.currentTime - scrub.target) > 0.02) setTime(v, scrub.target);
  }

  function onSeeked(e) {
    if (scrub && e.target === scrub.video && scrub.waiting) pushScrubSeek();
  }

  function endScrub() {
    if (!scrub) return;
    const { video: v, wasPaused, target } = scrub;
    scrub = null;
    document.documentElement.classList.remove("rh-scrubbing");
    if (v.seeking || Math.abs(v.currentTime - target) > 0.02) setTime(v, target);
    if (!wasPaused) v.play().catch(() => {});
    showOsd(v, "", { progress: true });
  }

  // ---------- arrow keys: tap = jump, hold = smooth scrub ----------

  let arrow = null; // { key, dir, shift, video, timer, gliding, startedAt, last, raf }

  function arrowDown(e) {
    swallow(e);
    if (e.repeat || (arrow && arrow.key === e.key)) return;
    stopArrow();
    const v = currentVideo();
    if (!v) return;
    arrow = {
      key: e.key,
      dir: e.key === "ArrowRight" ? 1 : -1,
      shift: e.shiftKey,
      video: v,
      gliding: false,
      raf: 0,
    };
    arrow.timer = setTimeout(startGlide, HOLD_MS);
  }

  function startGlide() {
    if (!arrow) return;
    arrow.gliding = true;
    beginScrub(arrow.video);
    arrow.startedAt = arrow.last = performance.now();
    arrow.raf = requestAnimationFrame(glide);
  }

  // Slides through the reel like dragging, faster the longer you hold.
  // Shift slides slowly for fine positioning.
  function glide(now) {
    if (!arrow || !scrub) return;
    const dt = Math.min(0.1, (now - arrow.last) / 1000);
    arrow.last = now;
    const held = (now - arrow.startedAt) / 1000;
    const rate = arrow.shift ? 1 : Math.min(3 + held * 6, 20); // reel seconds per real second
    scrubTo(scrub.target + arrow.dir * rate * dt);
    arrow.raf = requestAnimationFrame(glide);
  }

  function arrowUp(e) {
    if (!arrow || e.key !== arrow.key) return;
    swallow(e);
    const { gliding, dir, shift } = arrow;
    stopArrow();
    if (!gliding) jump(dir * stepFor(shift));
  }

  function stopArrow() {
    if (!arrow) return;
    clearTimeout(arrow.timer);
    cancelAnimationFrame(arrow.raf);
    const wasGliding = arrow.gliding;
    arrow = null;
    if (wasGliding) endScrub();
  }

  // ---------- reel-to-reel navigation ----------

  let lastScrollAt = 0;
  let pending = null;
  let pendingAt = 0;

  // dir = +1 for the next reel, -1 for the previous one
  function go(dir) {
    const videos = candidates().sort(
      (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top
    );
    const chaining = pending && Date.now() - pendingAt < PENDING_MS && videos.includes(pending);
    const from = chaining ? pending : currentVideo(videos);
    if (!from) return false;

    stopArrow();
    endScrub();
    hideOsd();
    const target = videos[videos.indexOf(from) + dir];
    lastScrollAt = Date.now();
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      pending = target;
      pendingAt = lastScrollAt;
    } else {
      // A single reel opened in a pop-up has no "next" here; don't scroll the page behind it.
      if (inLayer(from)) return false;
      // That reel isn't in the page yet. Scroll one screen so Instagram loads it.
      const sp = scrollParent(from);
      sp.scrollBy({ top: dir * sp.clientHeight, behavior: "smooth" });
      pending = null;
    }
    return true;
  }

  // ---------- auto-advance (off by default) ----------

  let lastCurrent = null;

  function stateFor(v) {
    let s = track.get(v);
    if (!s || s.src !== v.currentSrc) {
      s = { src: v.currentSrc, plays: 0, armed: true, watched: 0, lastTime: v.currentTime };
      track.set(v, s);
    }
    return s;
  }

  function canAutoAdvance(v) {
    return (
      settings.autoAdvance &&
      onReelsPage() &&
      !scrub &&
      !isTyping(document.activeElement) && // don't scroll away while you're writing a comment
      !inLayer(v) && // a reel opened from DMs or a link: there's no feed to move along
      v === currentVideo()
    );
  }

  function advanceFrom(v) {
    if (Date.now() - lastScrollAt < COOLDOWN_MS) return;
    track.delete(v);
    go(+1);
  }

  // Media events don't bubble, but a capture listener on document still sees them.
  function onTimeUpdate(e) {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    if (osdState && osdState.video === v) drawOsd(); // keep the time display moving
    if (v.paused || !canAutoAdvance(v)) return;

    if (v !== lastCurrent) {
      track.delete(v); // start counting fresh each time a reel comes into view
      lastCurrent = v;
    }
    const s = stateFor(v);
    const d = v.duration;
    const t = v.currentTime;
    const dt = t - s.lastTime;
    if (dt > 0 && dt < 1.5) s.watched += dt;

    // Reels loop, so "ended" usually never fires. Count a play when we get
    // close to the end, or when we notice it has just jumped back to the start.
    let finished = false;
    if (Number.isFinite(d) && d > 1) {
      if (s.armed && (t >= d - NEAR_END || (s.lastTime > d - 1 && t < 1))) {
        finished = true;
        s.armed = false;
        s.plays += 1;
      } else if (!s.armed && t < Math.min(1, d / 2)) {
        s.armed = true; // the loop restarted, so get ready to count the next pass
      }
    }
    s.lastTime = t;

    const enoughPlays = finished && s.plays >= Math.max(1, settings.playsBeforeAdvance);
    const capHit = settings.maxSeconds > 0 && s.watched >= settings.maxSeconds;
    if (enoughPlays || capHit) advanceFrom(v);
  }

  // Covers the case where a video doesn't loop.
  function onEnded(e) {
    const v = e.target;
    if (Date.now() - lastScrollAt < COOLDOWN_MS) return;
    if (!(v instanceof HTMLVideoElement) || !canAutoAdvance(v)) return;
    const s = stateFor(v);
    if (s.armed) {
      s.armed = false;
      s.plays += 1;
    }
    if (s.plays >= Math.max(1, settings.playsBeforeAdvance)) advanceFrom(v);
    else v.play().catch(() => {});
  }

  // ---------- keyboard ----------

  let spaceTimer = null;
  let spaceHeld = false;

  function onKeyDown(e) {
    if (!settings.shortcuts || !onReelsPage()) return;
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;

    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      arrowDown(e);
      return;
    }

    // Space: tap = play/pause, hold = fast playback until you let go.
    if (e.code === "Space") {
      swallow(e);
      if (!e.repeat && spaceTimer === null) {
        spaceHeld = false;
        spaceTimer = setTimeout(() => {
          spaceHeld = true;
          startBoost();
        }, HOLD_MS);
      }
      return;
    }

    if (e.repeat) return;
    switch (e.key.toLowerCase()) {
      case "j":
        go(+1);
        break;
      case "k":
        go(-1);
        break;
      case "a": {
        setSetting("autoAdvance", !settings.autoAdvance);
        const v = currentVideo();
        if (v) showOsd(v, `Auto-scroll ${settings.autoAdvance ? "on" : "off"}`);
        break;
      }
      default:
        return;
    }
    swallow(e);
  }

  function onKeyUp(e) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      arrowUp(e);
      return;
    }
    if (e.code !== "Space" || spaceTimer === null) return;
    swallow(e);
    clearTimeout(spaceTimer);
    spaceTimer = null;
    if (spaceHeld) stopBoost();
    else togglePlay();
    spaceHeld = false;
  }

  // ---------- progress bar along the bottom of the reel ----------

  let bar = null;
  let barFill = null;
  let barKnob = null;
  let pickedVideo = null;
  let pickedAt = 0;
  let barLoopOn = false;

  const barWanted = () => settings.showBar && onReelsPage() && !document.hidden;

  function buildBar() {
    bar = document.createElement("div");
    bar.id = "reels-helper-bar";
    const trackEl = document.createElement("div");
    trackEl.className = "rh-bar-track";
    barFill = document.createElement("div");
    barFill.className = "rh-bar-fill";
    barKnob = document.createElement("div");
    barKnob.className = "rh-bar-knob";
    trackEl.append(barFill, barKnob);
    bar.append(trackEl);
  }

  function barVideo() {
    if (scrub) return scrub.video;
    return pickedVideo && pickedVideo.isConnected ? pickedVideo : null;
  }

  function timeAtX(v, x) {
    const r = v.getBoundingClientRect();
    if (!Number.isFinite(v.duration)) return v.currentTime;
    return clamp((x - r.left) / r.width, 0, 1) * v.duration;
  }

  // Something else (a pop-up, the DM panel) covers the bottom edge of the reel. The bar would sit on top
  // of it and catch its clicks, e.g. a reel sent in DMs with a comment that then wouldn't open.
  function barCovered(v) {
    const r = v.getBoundingClientRect();
    const y = Math.min(r.bottom, innerHeight) - BAR_HIT_PX / 2;
    const left = Math.max(r.left, 0);
    const right = Math.min(r.right, innerWidth);
    return [0.1, 0.5, 0.9].some((f) => blockedAt(v, left + (right - left) * f, y));
  }

  let barBlocked = false;

  function drawBar(now) {
    // A press or scrub on a reel that has since gone away (Instagram swapped the page) would
    // otherwise freeze the bar on the old reel.
    if (scrub && !scrub.video.isConnected) {
      scrub = null;
      document.documentElement.classList.remove("rh-scrubbing");
      hideOsd();
    }
    if (press && !press.video.isConnected) {
      clearTimeout(press.timer);
      press = null;
    }
    if (now - pickedAt > 250 && !scrub && !press) {
      pickedVideo = currentVideo();
      pickedAt = now;
      barBlocked = pickedVideo ? barCovered(pickedVideo) : false;
    }
    const v = barVideo();
    const r = v && v.getBoundingClientRect();
    if (!v || r.width < 80 || !Number.isFinite(v.duration) || v.duration <= 0 || (barBlocked && !scrub)) {
      if (bar) bar.hidden = true;
      return;
    }
    if (!bar) buildBar();
    if (!bar.isConnected) document.body.appendChild(bar);
    bar.hidden = false;
    bar.style.left = `${r.left}px`;
    bar.style.width = `${r.width}px`;
    bar.style.top = `${Math.min(r.bottom, innerHeight) - BAR_HIT_PX}px`;
    const t = scrub && scrub.video === v ? scrub.target : v.currentTime;
    const pct = `${clamp(t / v.duration, 0, 1) * 100}%`;
    barFill.style.width = pct;
    barKnob.style.left = pct;
  }

  function barLoop(now) {
    if (!barWanted()) {
      barLoopOn = false;
      if (bar) bar.hidden = true;
      return;
    }
    drawBar(now);
    requestAnimationFrame(barLoop);
  }

  function ensureBarLoop() {
    if (barWanted()) {
      if (!barLoopOn) {
        barLoopOn = true;
        requestAnimationFrame(barLoop);
      }
    } else if (bar) {
      bar.hidden = true;
    }
  }

  // ---------- mouse: hold for speed, drag to scrub ----------

  let press = null; // { video, onBar, x, y, width, wasPaused, timer, boosted, dragging, startTime }
  let suppressUntil = 0;

  function onPointerDown(e) {
    if (e.button !== 0 || !e.isPrimary || !onReelsPage()) return;

    // Grabbing the progress bar: the bar position under the mouse = time in the reel.
    if (bar && !bar.hidden && bar.contains(e.target)) {
      const v = barVideo();
      if (!v) return;
      swallow(e);
      bar.setPointerCapture?.(e.pointerId);
      press = { video: v, onBar: true };
      beginScrub(v);
      scrubTo(timeAtX(v, e.clientX));
      return;
    }

    if (!settings.shortcuts) return;
    // Leave links and buttons on top of the video alone (username, audio, mute...).
    if (e.target instanceof Element && e.target.closest("a, button, input, textarea, [contenteditable]")) return;
    const v = currentVideo();
    if (!v || !inside(v, e.clientX, e.clientY)) return;
    // Only presses on the reel itself. Something drawn over it (the DM panel, a pop-up) keeps its clicks.
    if (!(e.target instanceof Node) || !reelBox(v).contains(e.target)) return;

    press = {
      video: v,
      onBar: false,
      x: e.clientX,
      y: e.clientY,
      width: v.getBoundingClientRect().width,
      wasPaused: v.paused, // Instagram may pause on press, so note the state before it can
      boosted: false,
      dragging: false,
      startTime: 0,
    };
    press.timer = setTimeout(() => {
      if (!press || press.dragging) return;
      press.boosted = true;
      startBoost(press.wasPaused);
    }, HOLD_MS);
  }

  function onPointerMove(e) {
    if (!press) return;
    if (press.onBar) {
      scrubTo(timeAtX(press.video, e.clientX));
      return;
    }
    if (press.dragging) {
      // Dragging across the full width of the video = the whole length of the reel.
      const d = press.video.duration;
      if (Number.isFinite(d)) scrubTo(press.startTime + ((e.clientX - press.x) / press.width) * d);
      return;
    }
    if (press.boosted) return;

    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    if (Math.hypot(dx, dy) < DRAG_START_PX) return;
    clearTimeout(press.timer);
    if (Math.abs(dx) > Math.abs(dy)) {
      press.dragging = true;
      press.x = e.clientX;
      press.startTime = press.video.currentTime;
      beginScrub(press.video, press.wasPaused);
    } else {
      press = null; // vertical movement: leave it to Instagram
    }
  }

  function onPointerUp(e) {
    if (!press) return;
    const p = press;
    press = null;
    clearTimeout(p.timer);
    if (p.onBar || p.dragging) endScrub();
    else if (p.boosted) stopBoost();
    else return; // an ordinary click: let Instagram handle it
    // Letting go after a hold or drag shouldn't also count as a click that pauses the reel.
    suppressUntil = Date.now() + 400;
    swallow(e);
  }

  function swallowAfterHold(e) {
    if (Date.now() < suppressUntil) swallow(e);
  }

  // If focus leaves the page mid-hold we'd never see the key or mouse release.
  function cancelHolds() {
    clearTimeout(spaceTimer);
    spaceTimer = null;
    spaceHeld = false;
    if (press) {
      clearTimeout(press.timer);
      press = null;
    }
    stopArrow();
    endScrub();
    stopBoost();
  }

  // ---------- auto-scroll badge (off by default) ----------

  let badge = null;

  function renderBadge() {
    const show = settings.showBadge && onReelsPage();
    if (!show) {
      if (badge) badge.hidden = true;
      return;
    }
    if (!badge) {
      badge = document.createElement("div");
      badge.id = "reels-helper-badge";
      badge.setAttribute("role", "button");
      badge.title = "Click or press A to turn auto-scroll on or off";
      badge.addEventListener("click", () => setSetting("autoAdvance", !settings.autoAdvance));
    }
    if (!badge.isConnected) document.body.appendChild(badge);
    badge.hidden = false;
    badge.classList.toggle("rh-off", !settings.autoAdvance);
    badge.textContent = `Auto-scroll ${settings.autoAdvance ? "on" : "off"}`;
  }

  // ---------- settings & wiring ----------

  function setSetting(key, value) {
    settings[key] = value;
    renderBadge();
    browser.storage.local.set({ [key]: value });
  }

  function refresh() {
    renderBadge();
    ensureBarLoop();
  }

  browser.storage.local.get(DEFAULTS).then((stored) => {
    settings = { ...DEFAULTS, ...stored };
    refresh();
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key in DEFAULTS) settings[key] = newValue ?? DEFAULTS[key];
    }
    refresh();
  });

  // A reel starting (or a new one loading into the same player) means "look again" right away,
  // instead of up to a quarter of a second later.
  const repick = () => {
    pickedAt = 0;
  };
  document.addEventListener("play", repick, true);
  document.addEventListener("loadeddata", repick, true);
  document.addEventListener("timeupdate", onTimeUpdate, true);
  document.addEventListener("ended", onEnded, true);
  document.addEventListener("seeked", onSeeked, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointermove", onPointerMove, true);
  window.addEventListener("pointerup", onPointerUp, true);
  window.addEventListener("pointercancel", onPointerUp, true);
  window.addEventListener("mouseup", swallowAfterHold, true);
  window.addEventListener("click", swallowAfterHold, true);
  window.addEventListener("dragstart", (e) => press && e.preventDefault(), true);
  window.addEventListener("blur", cancelHolds);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelHolds();
    else ensureBarLoop();
  });

  // Instagram is a single-page app, so re-check the URL now and then.
  // A new page means nothing from the old reel should carry over.
  let lastPath = location.pathname;
  setInterval(() => {
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      cancelHolds();
      hideOsd();
      pending = null;
      pickedVideo = null;
      pickedAt = 0;
      lastCurrent = null;
    }
    refresh();
    if (!onReelsPage()) {
      cancelHolds();
      hideOsd();
    }
  }, 1000);
})();
