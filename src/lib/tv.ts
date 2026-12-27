import {
  FOCUSABLE_SELECTOR,
  intoBar,
  intoPage,
  isReachable,
  landingControl,
  neighbour,
  openScreen,
  readOn,
  rememberedControl,
  renameScreen,
  reveal,
  type Direction,
} from "./tvMove";

/**
 * Google TV / Android TV support: the remote's keys, and keeping something
 * highlighted at all times.
 *
 * A WebView gets D-pad presses as arrow keys and moves focus with Chromium's
 * own navigation, which follows document order and knows nothing about rows.
 * So every arrow is taken here and answered by lib/tvMove.ts, which decides
 * where to go, and lib/tvGlide.ts, which gets the screen there.
 */

/** Appended to the user agent by the native shell (see capacitor.config.ts). */
const TV_UA_MARKER = "MovwayTV";

/** Once a TV, always a TV: `?tv=1` leaves the address on the first navigation. */
let knownTv = false;

export function isTvDevice(): boolean {
  knownTv = knownTv || detectTv();
  return knownTv;
}

function detectTv(): boolean {
  if (typeof navigator === "undefined") return false;

  // ?tv=1 forces TV mode in a desktop browser, which is the only practical way
  // to work on this without a TV in front of you.
  if (typeof location !== "undefined" && /[?&]tv=1\b/.test(location.search)) return true;

  // The packaged app IS the Google TV build, so it does not sniff for a TV —
  // it just is one. Sniffing was a single point of failure: if the user agent
  // came through unmarked for any reason, every TV behaviour silently stayed
  // off and the app was unusable with a remote. Sideloading this build onto a
  // phone gets the 10-foot layout, which is a fair trade for never shipping a
  // dead remote again.
  if (import.meta.env.VITE_NATIVE) return true;

  const ua = navigator.userAgent;
  return (
    ua.includes(TV_UA_MARKER) ||
    /\bGoogle TV\b|\bAndroid TV\b|\bAFT[A-Z]|\bBRAVIA\b|\bSHIELD Android TV\b|\bCrKey\b/i.test(ua)
  );
}

// ── Keys ─────────────────────────────────────────────────────────────────────

const DIRECTIONS: Record<string, Direction> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  // Some WebViews report the pre-standard names.
  Up: "up",
  Down: "down",
  Left: "left",
  Right: "right",
};

/**
 * Android delivers the D-pad as KEYCODE_DPAD_* (19–22), and a good number of
 * TV WebView builds surface those with `key` set to "Unidentified" rather than
 * "ArrowUp". Matching on `key` alone does nothing on exactly the hardware this
 * is written for.
 */
const KEY_CODES: Record<number, Direction> = {
  38: "up",
  40: "down",
  37: "left",
  39: "right",
  19: "up", // KEYCODE_DPAD_UP
  20: "down", // KEYCODE_DPAD_DOWN
  21: "left", // KEYCODE_DPAD_LEFT
  22: "right", // KEYCODE_DPAD_RIGHT
};

/** KEYCODE_DPAD_CENTER / KEYCODE_ENTER / KEYCODE_NUMPAD_ENTER. */
const SELECT_CODES = new Set([23, 66, 160]);

const directionOf = (event: KeyboardEvent): Direction | null =>
  DIRECTIONS[event.key] ?? KEY_CODES[event.keyCode || event.which] ?? null;

const isSelect = (event: KeyboardEvent) =>
  event.key === "Enter" || SELECT_CODES.has(event.keyCode || event.which);

/**
 * The least time between steps while a key is held, in milliseconds. Android
 * repeats a held key about twenty times a second; following every one flings
 * the highlight across a row faster than anyone can read it. This is one card
 * per glide, slightly quicker than YouTube's 216 ms along a row.
 */
export const HELD_STEP: Record<Direction, number> = { left: 150, right: 150, up: 210, down: 210 };

/** Holding OK this long means "options" on a card that offers them. */
const HOLD_MS = 600;

let lastMoveAt = 0;

/** Last key seen, shown in Settings so a dead remote can be diagnosed. */
function recordKey(event: KeyboardEvent, handled: boolean) {
  const readout = document.getElementById("tv-key-readout");
  if (!readout) return;
  const name = event.key && event.key !== "Unidentified" ? event.key : `#${event.keyCode}`;
  readout.textContent = `${name}${handled ? "" : " (ignored)"}`;
}

function move(dir: Direction, held: boolean): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (!active || active === document.body || !isReachable(active)) {
    // A page still loading has nothing to press yet, only the menu above it.
    // Any other key waits: the page takes the highlight when it arrives.
    const start = rememberedControl() ?? landingControl() ?? (dir === "up" ? intoBar() : null);
    if (start) reveal(start);
    return !!start;
  }
  const target = neighbour(active, dir, held);
  if (!target) return readOn(active, dir);
  reveal(target, held ? "steady" : "settle");
  return true;
}

/** A caret keeps the arrows until it reaches the end of the text. */
function caretWants(input: HTMLInputElement, dir: Direction): boolean {
  if (dir === "up" || dir === "down") return false;
  if (["checkbox", "radio", "button", "submit"].includes(input.type)) return false;
  if (input.type === "range") return true;
  try {
    return dir === "left"
      ? (input.selectionStart ?? 0) > 0
      : (input.selectionEnd ?? 0) < input.value.length;
  } catch {
    return false; // number and email inputs have no caret position to read
  }
}

// ── OK, and holding OK ───────────────────────────────────────────────────────

let pressing: { el: HTMLElement; timer: number; held: boolean } | null = null;

/**
 * A card marked `data-tv-hold` answers a long press as well as a short one, so
 * its click has to wait for the key to come back up.
 */
function onSelect(event: KeyboardEvent, active: HTMLElement): boolean {
  if (active.hasAttribute("data-tv-hold")) {
    event.preventDefault();
    if (!pressing) {
      const press = {
        el: active,
        held: false,
        timer: window.setTimeout(() => {
          press.held = true;
          active.dispatchEvent(new CustomEvent("tvhold", { bubbles: true }));
        }, HOLD_MS),
      };
      pressing = press;
    }
    return true;
  }
  // One press, one click: a held OK must not open a title twenty times.
  if (event.repeat) {
    event.preventDefault();
    return true;
  }
  // D-pad centre does not always arrive as Enter, which leaves the remote able
  // to move but not to choose anything. A select opens its own picker.
  if (event.key !== "Enter" && active.tagName !== "SELECT") {
    event.preventDefault();
    active.click();
    return true;
  }
  return false;
}

function onKeyUp(event: KeyboardEvent) {
  if (!pressing || !isSelect(event)) return;
  const { el, timer, held } = pressing;
  pressing = null;
  window.clearTimeout(timer);
  event.preventDefault();
  if (!held && document.contains(el)) el.click();
}

/** The same event reaches both listeners below; act on it once. */
const seen = new WeakSet<KeyboardEvent>();

function onKeyDown(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (seen.has(event)) return;
  seen.add(event);
  settling = 0; // the viewer is driving now

  const active = document.activeElement as HTMLElement | null;

  if (isSelect(event)) {
    if (active && active !== document.body && active.matches(FOCUSABLE_SELECTOR)) {
      recordKey(event, true);
      onSelect(event, active);
    }
    return;
  }

  const dir = directionOf(event);
  if (!dir) {
    recordKey(event, false);
    return;
  }
  if (active?.tagName === "TEXTAREA") return;
  if (active?.tagName === "INPUT" && caretWants(active as HTMLInputElement, dir)) return;

  // The key is always consumed, even when nothing moves: letting a refused
  // press through hands it to Chromium's own focus navigation, which would
  // fling the highlight somewhere else at every edge.
  event.preventDefault();

  const now = performance.now();
  // Repeats come 50 ms apart, give or take. One a hair early still counts, or
  // the step it belongs to would come a whole repeat late, and the next on time.
  if (event.repeat && now - lastMoveAt < HELD_STEP[dir] - 20) return;
  const moved = move(dir, event.repeat);
  if (moved) lastMoveAt = now;
  recordKey(event, moved);
}

// ── Always something highlighted ─────────────────────────────────────────────

/** From the menu bar back to where the remote was on the page. */
export function focusPage(): boolean {
  const target = intoPage();
  if (target) reveal(target);
  return !!target;
}

/** Back to the top of a page scrolled some way down. False when already there. */
export function returnToTop(): boolean {
  if (!isTvDevice() || (document.scrollingElement?.scrollTop ?? 0) < 40) return false;
  const target = landingControl();
  if (!target || target === document.activeElement) return false;
  reveal(target);
  return true;
}

const nothingFocused = () => {
  const active = document.activeElement as HTMLElement | null;
  return !active || active === document.body || !document.contains(active);
};

/** Put the remote on the page's own starting control. */
export function focusFirstInMain(): boolean {
  const target = landingControl();
  if (!target) return false;
  reveal(target, "instant");
  return document.activeElement === target;
}

/** Identifies the latest arrival, so an older one stops looking. */
let settling = 0;
let arrivals = 0;

/**
 * Give a freshly opened screen its highlight. Returning goes back to the card
 * that was left, once the page has drawn it again; anywhere else starts on the
 * control the page nominates. Neither may be there yet, so whatever is first
 * stands in for it, and the highlight moves on when it comes, unless the
 * viewer has pressed something by then.
 */
function settle(returning: boolean) {
  const mine = ++arrivals;
  settling = mine;
  const startedAt = performance.now();
  let standingIn = false;

  const attempt = () => {
    if (settling !== mine) return;
    const waited = performance.now() - startedAt;

    const back = returning ? rememberedControl() : null;
    if (back) {
      reveal(back, "instant");
      settling = 0;
      return;
    }
    if (nothingFocused()) standingIn = false;
    const patience = returning ? 1500 : 500;
    const target = landingControl();
    const named = target?.hasAttribute("data-tv-autofocus");
    if (target && named && (!returning || waited > patience)) {
      reveal(target, "instant");
      settling = 0;
      return;
    }
    if (target && !standingIn && waited > patience) {
      reveal(target, "instant");
      standingIn = true;
    }
    if (waited < 15000) window.setTimeout(attempt, standingIn ? 200 : 60);
    else settling = 0;
  };
  window.setTimeout(attempt, 0);
}

/** Tell the remote which screen is showing. Called on every route change. */
export function enterScreen(key: string, how: "new" | "back" | "same"): void {
  if (!started || !isTvDevice()) return;
  if (how === "same") {
    renameScreen(key);
    return;
  }
  openScreen(key, how === "back");
  settle(how === "back");
}

/**
 * A control that is removed while highlighted takes the highlight with it, and
 * no event says so. Put it back where it was, on whatever took its place.
 */
function keepHighlight() {
  if (document.hidden || settling || !nothingFocused()) return;
  const target = rememberedControl() ?? landingControl();
  if (target) reveal(target);
}

/** Keeps focus visible for people using a keyboard on the web. */
function onFocusIn(event: FocusEvent) {
  const el = event.target as HTMLElement | null;
  if (!el?.matches?.(FOCUSABLE_SELECTOR)) return;
  el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
}

let started = false;

/** Idempotent: safe to call more than once. */
export function initTvSupport(): void {
  if (started || typeof document === "undefined") return;
  started = true;

  if (!isTvDevice()) {
    document.addEventListener("focusin", onFocusIn);
    return;
  }

  document.documentElement.classList.add("tv");

  // Capture phase on both targets: some WebView builds deliver key events to
  // the window rather than the document, and a missed listener here is the
  // difference between a working remote and a dead one.
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);

  window.setInterval(keepHighlight, 400);
}
