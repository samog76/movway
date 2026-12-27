import { glideTo, type Pace } from "./tvGlide";

/**
 * Where the remote goes next, and where the screen settles around it.
 *
 * The rules are the ones YouTube's TV app and Android's own Leanback lists
 * share, worked out by measuring the first and reading the second:
 *
 *   • A screen is a stack of rows. Up and down move between rows; left and
 *     right move inside one. Nothing is chosen by distance between cards.
 *   • Every row remembers its card. Going down a row and back up returns to
 *     the card you left, never to whichever one happens to sit above.
 *   • The highlight stays still and the row slides under it: once past the
 *     first card, the chosen card holds the second slot, so there is always
 *     one card of context behind it.
 *   • The chosen row comes to the same height on screen every time.
 *   • An edge is a wall while a key is held. Leaving a row for the menu takes
 *     a press of its own, so holding Up can never overshoot into it.
 *
 * Markup says what is what: `data-tv-row="name"` on a horizontal scroller, with
 * a <TvSlide> around its cards if they can run past the edge,
 * `data-tv-grid="name"` on a wall of cards, `data-tv-pin="top" | "section"` on
 * a block that decides where the page rests, `data-focus-zone` with
 * `data-focus-edge="top"` on the menu bar, `data-focus-trap` on a dialog.
 */

export type Direction = "up" | "down" | "left" | "right";

const NOT_SKIPPED = ':not([tabindex="-1"])';
export const FOCUSABLE_SELECTOR = [
  `a[href]${NOT_SKIPPED}`,
  `button:not([disabled])${NOT_SKIPPED}`,
  `input:not([disabled]):not([type='hidden'])${NOT_SKIPPED}`,
  `select:not([disabled])${NOT_SKIPPED}`,
  `textarea:not([disabled])${NOT_SKIPPED}`,
  `summary${NOT_SKIPPED}`,
  `[tabindex]${NOT_SKIPPED}`,
].join(",");

const GROUP_SELECTOR = "[data-tv-row],[data-tv-grid]";
const BAR_SELECTOR = '[data-focus-edge="top"]';

/**
 * Off-screen is fine: a card parked beyond its row's edge is exactly what we
 * want to be able to move to. Only things that cannot be seen at all are out.
 */
export function isReachable(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;
  const style = getComputedStyle(el);
  if (style.visibility === "hidden" || style.display === "none") return false;
  // Taking focus while invisible looks like the remote has died.
  if (style.opacity !== "" && Number(style.opacity) === 0) return false;
  // Folded away inside a closed <details>, a control keeps its size but cannot
  // take focus; only the summary that opens it can.
  const folded = el.closest("details:not([open])");
  if (folded && el.closest("summary")?.parentElement !== folded) return false;
  return el.closest("[hidden],[aria-hidden='true']") === null;
}

const groupOf = (el: Element) => el.closest<HTMLElement>(GROUP_SELECTOR);
const barOf = (el: Element) => el.closest<HTMLElement>(BAR_SELECTOR);
const isGrid = (group: Element) => group.hasAttribute("data-tv-grid");

/** Controls in document order, without ones nested inside another. */
function controlsIn(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (el) => !el.parentElement?.closest(FOCUSABLE_SELECTOR)
  );
}

/** An open dialog owns the remote until it closes. */
const trap = (): HTMLElement | null => {
  const all = document.querySelectorAll<HTMLElement>("[data-focus-trap]");
  return all[all.length - 1] ?? null;
};

const pageRoot = (): ParentNode =>
  trap() ?? document.querySelector('[data-focus-zone="main"]') ?? document.body;

// ── What each screen remembers ───────────────────────────────────────────────

interface Place {
  /** The row or grid it was in, and which card. */
  group: string | null;
  index: number;
  /** For a control on its own: what it says. */
  label: string;
}

interface Screen {
  last: Place | null;
  rows: Map<string, number>;
}

const blank = (): Screen => ({ last: null, rows: new Map() });
const screens = new Map<string, Screen>();
let screen = blank();

const nameOf = (group: Element) =>
  group.getAttribute("data-tv-row") || group.getAttribute("data-tv-grid") || "";

const labelOf = (el: Element) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();

function remember(el: HTMLElement) {
  if (barOf(el) || el.closest("[data-focus-trap]")) return;
  const group = groupOf(el);
  const index = group ? controlsIn(group).indexOf(el) : -1;
  if (group && nameOf(group)) screen.rows.set(nameOf(group), index);
  screen.last = { group: group ? nameOf(group) : null, index, label: labelOf(el) };
}

/**
 * Called on every route change. Arriving somewhere new starts it afresh;
 * coming back brings its memory with it.
 */
export function openScreen(key: string, returning: boolean): void {
  const known = returning ? screens.get(key) : undefined;
  screen = known ?? blank();
  screens.set(key, screen);
}

/** The same screen under a new address, such as a search box updating its query. */
export function renameScreen(key: string): void {
  screens.set(key, screen);
}

/** The control this screen was left on, if it is there to go back to. */
export function rememberedControl(): HTMLElement | null {
  const last = screen.last;
  if (!last) return null;
  const root = pageRoot();
  if (last.group) {
    const group = [...root.querySelectorAll<HTMLElement>(GROUP_SELECTOR)].find((g) => nameOf(g) === last.group);
    if (!group) return null;
    // The card may have gone, as when one is removed from a list: take the next.
    const items = controlsIn(group);
    const at = items[Math.min(last.index, items.length - 1)];
    return at && isReachable(at) ? at : null;
  }
  return controlsIn(root).find((el) => !groupOf(el) && labelOf(el) === last.label && isReachable(el)) ?? null;
}

/** Test seam. */
export function forgetScreens(): void {
  screens.clear();
  screen = blank();
}

// ── Choosing the next control ────────────────────────────────────────────────

/** The card a row or grid is entered on. */
function entryOf(group: HTMLElement): HTMLElement | null {
  const items = controlsIn(group).filter(isReachable);
  if (items.length === 0) return null;
  const seen = screen.rows.get(nameOf(group));
  if (seen !== undefined && seen >= 0) {
    const all = controlsIn(group);
    const at = all[Math.min(seen, all.length - 1)];
    if (at && isReachable(at)) return at;
  }
  return (
    items.find((el) => el.hasAttribute("data-tv-autofocus")) ??
    items.find((el) => el.getAttribute("aria-current") && el.getAttribute("aria-current") !== "false") ??
    items.find((el) => el.getAttribute("aria-selected") === "true") ??
    items[0]
  );
}

/**
 * How far `to` is from `from` going up or down, or null when it is not that
 * way. Sideways distance counts only as the gap between the two boxes, so a
 * control is not punished for being wide.
 */
function distance(from: DOMRect, to: DOMRect, dir: "up" | "down"): number | null {
  const ahead = dir === "down" ? to.top - from.bottom : from.top - to.bottom;
  if (ahead < -8) return null; // a little slack for boxes that touch
  const sideways = Math.max(0, Math.max(from.left, to.left) - Math.min(from.right, to.right));
  return Math.max(ahead, 0) + sideways * 3;
}

const centreX = (r: DOMRect) => (r.left + r.right) / 2;

/** Rows count as one thing here, so a screen of 300 cards is about 20 measurements. */
function nearestVertically(active: HTMLElement, dir: "up" | "down", root: ParentNode): HTMLElement | null {
  const own = groupOf(active);
  const from = (own ?? active).getBoundingClientRect();
  const x = centreX(active.getBoundingClientRect());

  const groups = [...root.querySelectorAll<HTMLElement>(GROUP_SELECTOR)].filter((g) => g !== own);
  const loose = controlsIn(root).filter((el) => el !== active && !groupOf(el) && !barOf(el));

  let best: HTMLElement | null = null;
  let bestCost = Infinity;
  const consider = (el: HTMLElement, isGroup: boolean) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const far = distance(from, rect, dir);
    if (far === null) return;
    // Two controls on one line are equally far down; take the one underneath.
    const cost = far + (isGroup ? 0 : Math.abs(centreX(rect) - x) * 0.01);
    if (cost >= bestCost) return;
    const target = isGroup ? entryOf(el) : isReachable(el) ? el : null;
    if (!target) return;
    best = target;
    bestCost = cost;
  };
  for (const g of groups) consider(g, true);
  for (const el of loose) consider(el, false);
  return best;
}

const sameLine = (a: DOMRect, b: DOMRect) =>
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >= Math.min(a.height, b.height) * 0.5;

/** One line up or down a wall of cards, keeping the column. */
function gridStep(grid: HTMLElement, active: HTMLElement, dir: "up" | "down"): HTMLElement | null {
  const items = controlsIn(grid);
  const at = items.indexOf(active);
  if (at < 0) return null;
  const from = active.getBoundingClientRect();
  const x = centreX(from);
  const by = dir === "down" ? 1 : -1;

  let line: DOMRect | null = null;
  let best: HTMLElement | null = null;
  let bestGap = Infinity;
  for (let i = at + by; i >= 0 && i < items.length; i += by) {
    const rect = items[i].getBoundingClientRect();
    if (rect.width < 2 || sameLine(from, rect)) continue;
    if (line && !sameLine(line, rect)) break; // past the next line
    line ??= rect;
    const gap = Math.abs(centreX(rect) - x);
    if (gap < bestGap) {
      bestGap = gap;
      best = items[i];
    }
  }
  return best;
}

/** From one wall into another standing next to it, like a keypad and its results. */
function beside(group: HTMLElement, dir: "left" | "right"): HTMLElement | null {
  if (!isGrid(group)) return null;
  const from = group.getBoundingClientRect();
  let best: HTMLElement | null = null;
  let bestGap = Infinity;
  for (const other of pageRoot().querySelectorAll<HTMLElement>("[data-tv-grid]")) {
    if (other === group) continue;
    const to = other.getBoundingClientRect();
    if (Math.min(from.bottom, to.bottom) <= Math.max(from.top, to.top)) continue;
    const gap = dir === "right" ? to.left - from.right : from.left - to.right;
    if (gap < -8 || gap >= bestGap) continue;
    const target = entryOf(other);
    if (!target) continue;
    best = target;
    bestGap = gap;
  }
  return best;
}

function sideways(active: HTMLElement, dir: "left" | "right", held: boolean): HTMLElement | null {
  const by = dir === "right" ? 1 : -1;
  const group = groupOf(active);
  const from = active.getBoundingClientRect();

  if (group) {
    const items = controlsIn(group);
    for (let i = items.indexOf(active) + by; i >= 0 && i < items.length; i += by) {
      if (!isReachable(items[i])) continue;
      // The end of a line in a wall is an edge, not a way onto the next line.
      if (isGrid(group) && !sameLine(from, items[i].getBoundingClientRect())) break;
      return items[i];
    }
    return held ? null : beside(group, dir);
  }

  // Controls that are not in a row move along their own line only.
  const root = trap() ?? active.closest("[data-focus-zone]") ?? document.body;
  let best: HTMLElement | null = null;
  let bestGap = Infinity;
  for (const el of controlsIn(root)) {
    if (el === active || groupOf(el)) continue;
    const rect = el.getBoundingClientRect();
    if (!sameLine(from, rect)) continue;
    const gap = dir === "right" ? rect.left - from.right : from.left - rect.right;
    if (gap < -8 || gap >= bestGap || !isReachable(el)) continue;
    best = el;
    bestGap = gap;
  }
  return best;
}

/** Into the menu bar, on the section you are in. */
export function intoBar(): HTMLElement | null {
  if (trap()) return null;
  const bar = document.querySelector<HTMLElement>(BAR_SELECTOR);
  if (!bar) return null;
  const items = controlsIn(bar).filter(isReachable);
  return items.find((el) => el.getAttribute("aria-current") === "page") ?? items[0] ?? null;
}

/** Out of the bar, to where the remote was, or to where the page starts. */
export const intoPage = (): HTMLElement | null => rememberedControl() ?? landingControl();

/** Where a page wants the remote to start; never the menu bar. */
export function landingControl(): HTMLElement | null {
  const root = pageRoot();
  const controls = controlsIn(root).filter((el) => !barOf(el));
  const chosen = controls.find((el) => el.hasAttribute("data-tv-autofocus") && isReachable(el));
  if (chosen) return chosen;
  const first = controls.find(isReachable);
  if (!first) return null;
  const group = groupOf(first);
  return group ? entryOf(group) : first;
}

/**
 * The control one press away, or null at an edge. `held` is true while a key
 * repeats; a held key may run down a whole page but not into the menu.
 */
export function neighbour(active: HTMLElement, dir: Direction, held = false): HTMLElement | null {
  if (dir === "left" || dir === "right") return sideways(active, dir, held);

  if (barOf(active)) return dir === "down" && !held ? intoPage() : null;

  const group = groupOf(active);
  if (group && isGrid(group)) {
    const next = gridStep(group, active, dir);
    if (next) return next;
  }
  const next = nearestVertically(active, dir, pageRoot());
  if (next) return next;
  return dir === "up" && !held ? intoBar() : null;
}

// ── Settling the screen around it ────────────────────────────────────────────

/** Clear space above a row's title, as a share of the screen's height. */
const ROW_TOP = 0.06;
/** A wall's chosen line rests here, leaving the line above it half in view. */
const GRID_TOP = 0.16;

const SLIDE_SELECTOR = "[data-tv-slide]";

/** The boxes to slide around `el`, from the inside out. */
function boxesAround(el: Element | null | undefined): HTMLElement[] {
  const boxes: HTMLElement[] = [];
  for (let at = el?.closest<HTMLElement>(SLIDE_SELECTOR); at?.matches(SLIDE_SELECTOR); at = at.parentElement) boxes.push(at);
  return boxes;
}

/** The direct child of `group` holding `el`: a card's slot, untouched by the card's own zoom. */
function slotOf(group: Element, el: HTMLElement): HTMLElement {
  let slot = el;
  while (slot.parentElement && slot.parentElement !== group) slot = slot.parentElement;
  return slot;
}

/**
 * Scroll offset that puts a card in the second slot, by bringing the one ahead
 * of it to where the row's first card starts out. The first has none ahead.
 */
export function rowOffset(firstLeft: number, beforeLeft: number | null): number {
  return beforeLeft === null ? 0 : beforeLeft - firstLeft;
}

function settleRow(el: HTMLElement, pace: Pace) {
  const row = el.closest<HTMLElement>("[data-tv-row]");
  const boxes = row ? boxesAround(el) : [];
  if (!row || !boxes[0] || !row.contains(boxes[0])) return;
  const [cards] = boxes;
  const before = slotOf(cards, el).previousElementSibling as HTMLElement | null;
  const first = cards.firstElementChild as HTMLElement;
  const last = cards.lastElementChild as HTMLElement;
  // The row's own idea of its width takes in cards still on their way.
  const inset = boxes[boxes.length - 1].offsetLeft;
  const end = last.offsetLeft + last.offsetWidth - first.offsetLeft + 2 * inset - row.clientWidth;
  const goal = rowOffset(first.offsetLeft, before && before.offsetLeft);
  glideTo(row, boxes, "x", Math.max(0, Math.min(goal, end)), pace);
}

/**
 * How far down the page an element belongs. Added up from the layout, because
 * where it is on screen includes a movement the page has yet to finish.
 */
function topOf(el: HTMLElement): number {
  let top = 0;
  for (let at: HTMLElement | null = el; at; at = at.offsetParent as HTMLElement | null) top += at.offsetTop;
  return top;
}

/** Where the page should rest for this control, or null to leave it alone. */
function pageOffset(el: HTMLElement, page: Element): number | null {
  const height = window.innerHeight;
  if (barOf(el)) return 0;

  const pin = el.closest<HTMLElement>("[data-tv-pin]");
  if (pin?.dataset.tvPin === "top") return 0;
  if (pin?.dataset.tvPin === "section") {
    return topOf(pin) - height * ROW_TOP;
  }

  const grid = el.closest<HTMLElement>("[data-tv-grid]");
  if (grid) {
    const slot = slotOf(grid, el);
    const first = grid.firstElementChild as HTMLElement | null;
    // The first line shows the page's heading with it.
    if (first && slot.offsetTop <= first.offsetTop) return 0;
    return topOf(slot) - height * GRID_TOP;
  }

  // Anything else moves the page only when it is near an edge.
  const top = topOf(el);
  const onScreen = top - page.scrollTop;
  if (onScreen < height * 0.18 || el.offsetHeight > height * 0.6) {
    const goal = top - height * 0.25;
    return goal < height * 0.25 ? 0 : goal;
  }
  if (onScreen + el.offsetHeight > height * 0.85) return top + el.offsetHeight - height * 0.75;
  return null;
}

/** Scroll the page, all but the menu bar, as far as it goes. */
function movePage(page: Element, goal: number, pace: Pace) {
  const content = document.querySelector<HTMLElement>('[data-focus-zone="main"]');
  const end = (content?.offsetHeight ?? page.scrollHeight) - window.innerHeight;
  glideTo(page, boxesAround(content), "y", Math.max(0, Math.min(goal, end)), pace);
}

/**
 * With no control left that way, bring up whatever text the page still has
 * there. Rows and walls stay put: theirs is a height the eye relies on.
 */
export function readOn(active: HTMLElement, dir: Direction): boolean {
  if (dir !== "down" || trap() || groupOf(active) || barOf(active) || active.closest("[data-tv-pin]")) return false;
  const page = document.scrollingElement ?? document.documentElement;
  const start = page.scrollTop;
  movePage(page, start + window.innerHeight * 0.4, "settle");
  return page.scrollTop - start >= 4;
}

/** Highlight a control and bring the screen to it. */
export function reveal(el: HTMLElement, pace: Pace = "settle"): void {
  el.focus({ preventScroll: true });
  remember(el);
  settleRow(el, pace);

  if (el.closest("[data-focus-trap]")) {
    el.scrollIntoView?.({ block: "nearest" });
    return;
  }
  const page = document.scrollingElement ?? document.documentElement;
  const offset = pageOffset(el, page);
  // Down the page every row is a place to look at, so even a held key settles on each.
  if (offset !== null) movePage(page, offset, pace === "instant" ? pace : "settle");
}
