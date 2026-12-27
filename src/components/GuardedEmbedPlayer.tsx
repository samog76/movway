import { useCallback, useEffect, useRef, useState } from "react";
import {
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  ShieldOff,
  SkipForward,
} from "lucide-react";
import { formatTime, type Playback } from "@/lib/embedBridge";
import {
  exitDocumentFullscreen,
  getFullscreenElement,
  requestElementFullscreen,
} from "@/lib/fullscreen";
import type { VideoProvider } from "@/lib/providers";

interface Props {
  /** Empty while paused: unloading the frame is what stops playback. */
  embedUrl: string;
  frameKey: string;
  /**
   * The title and source. Lifting the guard lasts until this changes, not just
   * for one load: Movway's pause and seek reload the frame, and a source that
   * needs a tap inside it to start would otherwise be guarded again after every
   * seek, sitting paused at the right time with no way to tap it.
   */
  liftKey: string;
  title: string;
  iframeRef: React.RefObject<HTMLIFrameElement | null>;
  provider: VideoProvider;
  playback: Playback;
  paused: boolean;
  /** Seconds, from TMDB, for the scrub bar until the player reports a duration. */
  fallbackDuration?: number;
  onTogglePlay: () => void;
  onSeekTo: (seconds: number) => void;
  onSeekBy: (delta: number) => void;
  onNextEpisode?: () => void;
  /** Someone else is driving (a watch party's host): keep fullscreen, drop the rest. */
  locked?: boolean;
  /** Drawn over the video while it fills the screen, where the page can't be seen. */
  overlay?: React.ReactNode;
}

/** How long the scrub bar must sit still before a drag becomes a seek. */
const SEEK_SETTLE_MS = 600;
const HIDE_CONTROLS_MS = 3000;

/**
 * The embed behind a guard, with Movway's controls on top.
 *
 * The source's page fills the frame, but a transparent layer covers it and
 * takes every click, so nothing reaches the source's own page — which is where
 * its click-ads listen. The frame answers no commands, so the controls work
 * through its URL: pause unloads it, play loads it again at the position it
 * stopped on (`startAt`), and a seek reloads it at the new time. Position comes
 * from the player's telemetry when it sends any, and from a local clock when
 * it does not.
 *
 * Some sources will not start until someone clicks inside them, on every load.
 * For those the guard can be lifted for the title, which hands clicks — and the
 * ad they may open — back to the source; after each reload a hint asks for the
 * tap that starts it again at the new position.
 */
export default function GuardedEmbedPlayer({
  embedUrl,
  frameKey,
  liftKey,
  title,
  iframeRef,
  provider,
  playback,
  paused,
  fallbackDuration,
  onTogglePlay,
  onSeekTo,
  onSeekBy,
  onNextEpisode,
  locked = false,
  overlay,
}: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [lifted, setLifted] = useState(false);
  const [tapHint, setTapHint] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [scrub, setScrub] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  /**
   * Fills the window when the browser refuses real fullscreen. iPhone Safari,
   * and some phone browsers and TV WebViews, only let a bare <video> go
   * fullscreen, and the video here belongs to the source's page; without this
   * the button did nothing there.
   */
  const [expanded, setExpanded] = useState(false);
  const hideTimer = useRef<number>();
  const seekTimer = useRef<number>();

  // A new title or source starts guarded again.
  useEffect(() => setLifted(false), [liftKey]);

  // With the guard lifted, a reload of a tap-to-start source waits for a tap.
  useEffect(() => {
    if (!lifted || !embedUrl) return;
    setTapHint(true);
    const t = window.setTimeout(() => setTapHint(false), 8000);
    return () => window.clearTimeout(t);
    // Only a new load raises the hint, not lifting itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameKey]);

  const duration = playback.duration ?? fallbackDuration ?? 0;
  const position = scrub ?? playback.position;

  const showControls = useCallback(() => {
    setControlsVisible(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setControlsVisible(false), HIDE_CONTROLS_MS);
  }, []);

  useEffect(() => {
    showControls();
    return () => window.clearTimeout(hideTimer.current);
  }, [showControls, paused]);

  useEffect(() => {
    const sync = () => setIsFullscreen(getFullscreenElement(document) === boxRef.current);
    const events = ["fullscreenchange", "webkitfullscreenchange", "mozfullscreenchange", "MSFullscreenChange"];
    events.forEach((e) => document.addEventListener(e, sync));
    return () => events.forEach((e) => document.removeEventListener(e, sync));
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (expanded) return setExpanded(false);
    if (getFullscreenElement(document)) {
      await exitDocumentFullscreen(document);
      return;
    }
    if (!(await requestElementFullscreen(boxRef.current))) setExpanded(true);
  }, [expanded]);

  // An expanded player leaves with Escape, like real fullscreen, and holds the
  // page still behind it.
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.toggleAttribute("data-filled", true); // see index.css
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.documentElement.toggleAttribute("data-filled", false);
      window.removeEventListener("keydown", onKey);
    };
  }, [expanded]);

  /**
   * A range input fires on every step of a drag and every key press. Each seek
   * reloads the source's page, so only the value the handle settles on is used;
   * wiring each step straight to a seek once got a viewer's IP blocked.
   */
  const onScrub = (value: number) => {
    setScrub(value);
    showControls();
    window.clearTimeout(seekTimer.current);
    seekTimer.current = window.setTimeout(() => {
      onSeekTo(value);
      setScrub(null);
    }, SEEK_SETTLE_MS);
  };
  useEffect(() => () => window.clearTimeout(seekTimer.current), []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (locked) {
      if (e.key === "f") void toggleFullscreen();
    } else if (e.key === " " || e.key === "k") {
      e.preventDefault();
      onTogglePlay();
    } else if (e.key === "ArrowRight" && e.target === boxRef.current) {
      e.preventDefault();
      onSeekBy(10);
    } else if (e.key === "ArrowLeft" && e.target === boxRef.current) {
      e.preventDefault();
      onSeekBy(-10);
    } else if (e.key === "f") {
      void toggleFullscreen();
    }
    showControls();
  };

  const waiting = !paused && !playback.reported;

  return (
    <div
      ref={boxRef}
      data-player-box
      tabIndex={-1}
      onMouseMove={showControls}
      onKeyDown={onKeyDown}
      data-expanded={expanded || undefined}
      className={`group/player overflow-hidden bg-black focus:outline-none ${
        expanded ? "fixed inset-0 z-[100] h-[100dvh] w-screen" : "relative aspect-video w-full"
      }`}
    >
      {embedUrl ? (
        <iframe
          key={frameKey}
          ref={iframeRef}
          // Before src: a sandbox only binds pages loaded after it is set.
          sandbox={provider.sandbox}
          src={embedUrl}
          title={title}
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
          referrerPolicy="origin"
          // Guarded: the frame takes no clicks and no keyboard focus.
          tabIndex={lifted ? 0 : -1}
          className={`absolute inset-0 h-full w-full border-0 ${lifted ? "" : "pointer-events-none"}`}
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-black/80">
          <span className="text-sm font-medium text-white/60">Paused at {formatTime(playback.position)}</span>
        </div>
      )}

      {/* ── The guard: every click lands here, never on the source's page ── */}
      {!lifted && (
        <div
          aria-hidden
          data-screen-guard
          onClick={locked ? showControls : onTogglePlay}
          onDoubleClick={() => void toggleFullscreen()}
          className="absolute inset-0 z-10 cursor-pointer"
        />
      )}

      {waiting && embedUrl && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <Loader2 className="h-9 w-9 animate-spin text-white/80" />
        </div>
      )}

      {/* ── Movway's controls ── */}
      <div
        className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pb-3 pt-12 transition-opacity duration-300 ${
          controlsVisible || paused ? "opacity-100" : "opacity-0 focus-within:opacity-100"
        }`}
      >
        <input
          type="range"
          min={0}
          max={Math.max(duration, position, 1)}
          step={1}
          value={Math.min(position, Math.max(duration, position, 1))}
          onChange={(e) => onScrub(Number(e.target.value))}
          disabled={locked}
          aria-label="Seek"
          className="h-1.5 w-full cursor-pointer accent-white disabled:cursor-default"
        />
        <div className="mt-2 flex items-center gap-1.5">
          {!locked && (
            <>
              <button type="button" onClick={onTogglePlay} aria-label={paused ? "Play" : "Pause"} data-tv-autofocus className="btn-glass h-11 w-11 min-w-0 px-0">
                {paused ? <Play size={20} fill="currentColor" /> : <Pause size={20} fill="currentColor" />}
              </button>
              <button type="button" onClick={() => onSeekBy(-10)} aria-label="Back 10 seconds" className="btn-glass h-11 w-11 min-w-0 px-0">
                <RotateCcw size={18} />
              </button>
              <button type="button" onClick={() => onSeekBy(10)} aria-label="Forward 10 seconds" className="btn-glass h-11 w-11 min-w-0 px-0">
                <RotateCw size={18} />
              </button>
            </>
          )}
          {onNextEpisode && (
            <button type="button" onClick={onNextEpisode} aria-label="Next episode" className="btn-glass h-11 w-11 min-w-0 px-0">
              <SkipForward size={18} />
            </button>
          )}
          <span className="ml-2 text-sm tabular-nums text-white/85">
            {playback.reported ? "" : "~"}
            {formatTime(position)}
            {duration > 0 && <span className="text-white/45"> / {formatTime(duration)}</span>}
          </span>
          {locked && <span className="ml-3 text-xs text-white/60">The host controls playback</span>}
          <span className="ml-auto text-xs text-white/40">
            {provider.name} · {lifted ? "guard off" : "guarded"}
          </span>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen || expanded ? "Exit fullscreen" : "Fullscreen"}
            className="btn-glass h-11 w-11 min-w-0 px-0"
          >
            {isFullscreen || expanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
        </div>
      </div>

      {(isFullscreen || expanded) && overlay}

      {lifted && tapHint && embedUrl && (
        <div className="glass pointer-events-none absolute left-1/2 top-4 z-20 -translate-x-1/2 rounded-full px-4 py-2 text-sm font-medium text-white">
          Tap the video to continue
        </div>
      )}

      {lifted && (
        <button
          type="button"
          onClick={() => setLifted(false)}
          className="glass absolute left-3 top-3 z-20 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-white/80 opacity-0 transition-opacity hover:text-white focus-visible:opacity-100 group-hover/player:opacity-100"
        >
          <ShieldCheck size={13} /> Turn the guard back on
        </button>
      )}

      {/* ── Escape hatch for sources that only start after a click inside them ── */}
      {!lifted && embedUrl && (
        <button
          type="button"
          onClick={() => setLifted(true)}
          className="glass absolute left-3 top-3 z-20 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-white/80 opacity-0 transition-opacity hover:text-white focus-visible:opacity-100 group-hover/player:opacity-100"
        >
          <ShieldOff size={13} /> Player not starting? Let me tap it
        </button>
      )}
    </div>
  );
}
