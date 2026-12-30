/*
 * Lets Android's player controls work a source's own <video>.
 *
 * FrameLink sees to it that this works every frame of the page being shown. In
 * whichever frame turns out to hold the film, it reports where playback has got
 * to and does what the remote asks: play, pause, seek, subtitles. In all the
 * others it finds nothing and stays quiet. It changes no address, reads no
 * stream and touches no request.
 *
 * Written in ES5 and plain ASCII, because a TV's WebView can be years behind.
 */

/** `window` is the frame to work, not always the one this runs in; `port` leads to the app. */
function movwayBridge(window, port) {
  "use strict";
  var document = window.document;

  var video = null;
  /** Fill the screen with the picture alone, as Android's own player would. */
  var wantCover = true;
  /** Set by the viewer. Until then a video that sits waiting is started. */
  var wantPlaying = true;
  var started = false;
  /** Seconds to resume from, held until the film is seen to be there. */
  var startAt = 0;
  /** Names the viewer's subtitle language may go by: "en", "eng", "english". */
  var languages = [];
  /** The track to keep showing: its index, -1 for none, null to leave the source's own choice. */
  var wantTrack = null;
  var lastSent = "";
  var ticks = 0;

  function sendText(text) {
    try {
      port.postMessage(text);
    } catch (e) {
      /* The activity has gone. */
    }
  }

  function send(message) {
    sendText(JSON.stringify(message));
  }

  // -- Finding the film --------------------------------------------------------

  function deepVideos(root, found) {
    var all = root.querySelectorAll("*");
    for (var i = 0; i < all.length; i++) {
      if (all[i].nodeName === "VIDEO") found.push(all[i]);
      if (all[i].shadowRoot) deepVideos(all[i].shadowRoot, found);
    }
    return found;
  }

  function area(v) {
    var r = v.getBoundingClientRect();
    return r.width * r.height;
  }

  function hasMedia(v) {
    return !!(v.currentSrc || v.src || v.srcObject) || v.readyState > 0;
  }

  /** The largest, longest video that has something in it; one playing beats one that is not. */
  function choose() {
    var list = document.querySelectorAll("video");
    // Some players keep theirs inside a component. That search is slow, so it
    // is made now and then, and only when there is nothing in plain sight.
    if (!list.length && ticks % 4 === 0 && document.documentElement) list = deepVideos(document, []);
    var best = null;
    var bestScore = -1;
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (!hasMedia(v)) continue;
      if (v !== video && area(v) < 10000) continue; // previews and trackers
      var length = isFinite(v.duration) && v.duration > 0 ? Math.min(v.duration, 86400) : 0;
      var score = length + (v.paused ? 0 : 100000);
      if (score > bestScore) {
        best = v;
        bestScore = score;
      }
    }
    return best;
  }

  // -- The picture, and nothing else -------------------------------------------

  var COVER = {
    position: "fixed", left: "0", top: "0", right: "auto", bottom: "auto",
    width: "100vw", height: "100vh", "max-width": "none", "max-height": "none",
    "min-width": "0", "min-height": "0", margin: "0", padding: "0", border: "0",
    transform: "none", "object-fit": "contain", background: "#000",
    "z-index": "2147483647", opacity: "1", visibility: "visible",
  };
  var sheet = null;
  var coveredStyle = null;

  function cover() {
    if (!video || !document.head) return;
    if (coveredStyle === null) coveredStyle = video.getAttribute("style") || "";
    // Checked every time: players rewrite their video's style as they go.
    if (video.style.getPropertyValue("z-index") !== COVER["z-index"] || video.style.getPropertyPriority("width") !== "important") {
      for (var name in COVER) video.style.setProperty(name, COVER[name], "important");
    }
    if (!sheet) {
      // An invisible parent may have a visible child, so this hides the page's
      // own buttons without disturbing the element the film is playing in.
      sheet = document.createElement("style");
      sheet.textContent = "html,body{background:#000!important}body *{visibility:hidden!important}";
      document.head.appendChild(sheet);
    }
  }

  function uncover() {
    if (sheet) sheet.remove();
    sheet = null;
    if (video && coveredStyle !== null) video.setAttribute("style", coveredStyle);
    coveredStyle = null;
  }

  // -- Subtitles the video itself carries --------------------------------------

  function tracks() {
    var out = [];
    var list = video ? video.textTracks : null;
    for (var i = 0; list && i < list.length; i++) {
      var t = list[i];
      if (t.kind !== "subtitles" && t.kind !== "captions") continue;
      out.push({ i: i, label: t.label || t.language || "Subtitles " + (out.length + 1), lang: t.language || "", on: t.mode === "showing" });
    }
    return out;
  }

  /**
   * Players that draw their own subtitles switch these off as they load, so
   * the viewer's choice is checked as the film goes on rather than made once.
   */
  function holdTrack() {
    var list = video ? video.textTracks : null;
    if (wantTrack === null || !list) return;
    for (var i = 0; i < list.length; i++) {
      if (list[i].kind !== "subtitles" && list[i].kind !== "captions") continue;
      var mode = i === wantTrack ? "showing" : "disabled";
      if (list[i].mode !== mode) list[i].mode = mode;
    }
  }

  function preferLanguage() {
    var list = languages.length ? tracks() : [];
    for (var i = 0; i < list.length; i++) {
      var lang = list[i].lang.toLowerCase().split("-")[0];
      if (languages.indexOf(lang) >= 0 || languages.indexOf(list[i].label.toLowerCase()) >= 0) {
        wantTrack = list[i].i;
        languages = []; // once; after that the choice is the viewer's
        return;
      }
    }
  }

  // -- Reporting ---------------------------------------------------------------

  function buffered(v) {
    for (var i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= v.currentTime + 1 && v.buffered.end(i) >= v.currentTime) return v.buffered.end(i);
    }
    return v.currentTime;
  }

  function report() {
    if (!video) return;
    var v = video;
    var message = JSON.stringify({
      t: "state",
      playing: !v.paused && !v.ended,
      waiting: v.seeking || (v.readyState < 3 && !v.ended),
      ended: v.ended,
      position: Math.round(v.currentTime * 1000),
      duration: isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 1000) : -1,
      buffered: Math.round(buffered(v) * 1000),
      started: started,
      failed: v.error ? v.error.code : 0,
      tracks: tracks(),
    });
    // Repeated every couple of seconds even when nothing has changed, so that a
    // paused film can be told from a frame that has gone.
    if (message === lastSent && ticks % 4) return;
    lastSent = message;
    sendText(message);
  }

  var EVENTS = ["play", "playing", "pause", "seeking", "seeked", "waiting", "ended", "durationchange", "canplay", "error"];

  function adopt(next) {
    if (next === video) return;
    if (video) {
      for (var i = 0; i < EVENTS.length; i++) video.removeEventListener(EVENTS[i], onEvent);
      uncover();
    }
    video = next;
    started = false;
    if (wantTrack !== -1) wantTrack = null;
    lastSent = "";
    if (!video) {
      send({ t: "gone" });
      return;
    }
    for (var j = 0; j < EVENTS.length; j++) video.addEventListener(EVENTS[j], onEvent);
  }

  function onEvent() {
    begin();
    // Before saying the film has begun: that lifts the curtain, and the
    // source's own page should not be what is behind it.
    if (wantCover && started) cover();
    report();
  }

  /**
   * Resume where the viewer left off. A player may set its own position while
   * it loads, after the film first answers to a seek, so this is asked again
   * until the film is really there.
   */
  function resume() {
    var length = video.duration;
    if (!startAt || !isFinite(length) || length <= 0) return;
    // Resuming a moment from the end would only show the credits.
    if (startAt > length - 30 || (started && !video.seeking && video.currentTime >= startAt - 2)) startAt = 0;
    else if (Math.abs(video.currentTime - startAt) > 2 && !video.seeking) video.currentTime = startAt;
  }

  /** The first moments of a film: in the right place, with sound, playing. */
  function begin() {
    if (!video || video.readyState < 1) return;
    resume();
    preferLanguage();
    if (started) return;
    if (!video.paused && video.readyState >= 3) {
      started = true;
      // Sources that expect a browser to refuse sound start themselves muted.
      video.muted = false;
      if (video.volume === 0) video.volume = 1;
    } else if (video.paused && wantPlaying && video.readyState >= 2) {
      play();
    }
  }

  function play() {
    wantPlaying = true;
    if (!video) return;
    var asked = video.play();
    if (asked && asked.catch) asked.catch(function () {});
  }

  // -- What the remote asks for ------------------------------------------------

  function obey(text) {
    var m;
    try {
      m = JSON.parse(text);
    } catch (e) {
      return;
    }
    if (m.c === "setup") {
      startAt = m.startAt || 0;
      languages = m.languages || [];
      wantCover = m.cover !== false;
    } else if (m.c === "cover") {
      wantCover = !!m.on;
      if (!wantCover) {
        uncover();
        wantTrack = null; // the source's own menu is in charge from here
      }
    }
    if (video) {
      if (m.c === "play") play();
      else if (m.c === "pause") {
        wantPlaying = false;
        video.pause();
      } else if (m.c === "seek") {
        startAt = 0;
        video.currentTime = m.ms / 1000;
      } else if (m.c === "track") {
        wantTrack = m.i;
        languages = [];
      }
    }
    tick();
  }

  function tick() {
    ticks++;
    adopt(choose());
    if (!video) return;
    begin();
    holdTrack();
    if (wantCover && started) cover();
    report();
  }

  port.onmessage = function (event) {
    obey(event.data);
  };
  send({ t: "hello", outer: window === window.top || !/^http/.test(document.URL) });
  window.setInterval(tick, 500);
}

/**
 * Videasy's page calls four of the browser's own functions that a TV's WebView
 * may be too old to have: the newest came with version 116. Without them it
 * stays blank or never finds a film. Each is supplied only where it is missing.
 */
function fillGaps() {
  "use strict";
  if (!Object.hasOwn) {
    Object.hasOwn = function (object, key) {
      return Object.prototype.hasOwnProperty.call(object, key);
    };
  }
  if (!window.structuredClone) {
    window.structuredClone = function (value) {
      return value instanceof Date ? new Date(value.getTime()) : JSON.parse(JSON.stringify(value));
    };
  }
  if (!AbortSignal.timeout) {
    AbortSignal.timeout = function (ms) {
      var control = new AbortController();
      window.setTimeout(function () {
        control.abort(new DOMException("The operation timed out.", "TimeoutError"));
      }, ms);
      return control.signal;
    };
  }
  if (!AbortSignal.any) {
    AbortSignal.any = function (signals) {
      var control = new AbortController();
      Array.prototype.forEach.call(signals, function (signal) {
        function stop() {
          control.abort(signal.reason);
        }
        if (signal.aborted) stop();
        else signal.addEventListener("abort", stop, { once: true });
      });
      return control.signal;
    };
  }
}

// WebView 85 and later run this in every frame, with the channel beside it.
if (window.MovwayTv && window.MovwayTv.postMessage && !window.__movwayPlayer) {
  Object.defineProperty(window, "__movwayPlayer", { value: true });
  if (window.location.hostname === "player.videasy.org") fillGaps();
  movwayBridge(window, window.MovwayTv);
}
