/**
 * Scrolling that follows the remote.
 *
 * Measured frame by frame on YouTube's own TV interface: a card moves to its
 * place by covering about a third of the remaining distance every frame, so it
 * leaves at once and settles softly. That is an exponential approach, with a
 * time constant near 40 ms along a row and 65 ms down the page.
 *
 * Browser smooth scrolling cannot do this: it eases in as well as out, so every
 * press starts with a pause. Writing the scroll position frame by frame can,
 * but each of those frames is then drawn by the page's own thread, and a TV's
 * processor does not manage sixty of them a second.
 *
 * So the scroller goes to its destination at once, and what it holds is kept
 * back by the same distance with a transform that runs out along that curve.
 * The whole movement is handed to the browser's compositor in one go, which
 * slides what is already drawn. Everything that asks for a scroll position gets
 * the one the screen is heading for.
 *
 * A press that lands mid-movement must not touch the movement under way: by the
 * time the compositor hears of it, that has gone on for as long as the page's
 * thread took, and taking over from where it was at the press would jerk the
 * screen back. Each press brings a movement of its own instead, on the next of
 * a few boxes nested around the content (components/TvSlide.tsx), and nested
 * transforms add up. Two exponential approaches added together are exactly the
 * one approach that bends towards the newer target.
 */

type Axis = "x" | "y";

/** `settle` answers one press; `steady` is for a held key; `instant` is just there. */
export type Pace = "settle" | "steady" | "instant";

/** Time constants in milliseconds. */
const TAU: Record<Axis, number> = { x: 42, y: 65 };

/** How many of them make a full settle: less than 1% is left after five. */
const SETTLE = 5;

/** The curve above as an easing every WebView knows; never 1% away from it. */
const EASING = "cubic-bezier(0.16, 0.75, 0.3, 1)";

/**
 * A held key takes a step every so often, and settling after each one makes the
 * row lurch. Moving evenly for two steps' time, every step overlaps the next by
 * half and the sum is one constant speed, with half of it to start and stop on.
 */
const STEADY_MS = 300;

/** The share of a movement still to go after `elapsed` ms. Pure, for the tests. */
export function remaining(elapsed: number, axis: Axis, pace: Pace = "settle"): number {
  if (elapsed <= 0) return 1;
  if (pace === "steady") return Math.max(0, 1 - elapsed / STEADY_MS);
  return elapsed >= SETTLE * TAU[axis] ? 0 : Math.exp(-elapsed / TAU[axis]);
}

interface Glide {
  run: Animation;
  /** How far this one holds its content back at the start. */
  from: number;
  axis: Axis;
  pace: Pace;
}

const glides = new WeakMap<Element, Glide>();

/** How far a box still holds its content back. */
function heldBack(box: Element): number {
  const glide = glides.get(box);
  if (!glide || glide.run.playState !== "running") return 0;
  return glide.from * remaining(Number(glide.run.currentTime ?? 0), glide.axis, glide.pace);
}

function stop(box: Element) {
  glides.get(box)?.run.cancel();
  glides.delete(box);
}

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Bring `scroller` to `target`, sliding all it holds on one of `boxes`. With no
 * boxes it is simply there. `target` has to be somewhere the scroller can go.
 */
export function glideTo(
  scroller: Element,
  boxes: HTMLElement[],
  axis: Axis,
  target: number,
  pace: Pace = "settle"
): void {
  const side = axis === "x" ? "scrollLeft" : "scrollTop";
  if (pace === "instant" || !boxes[0]?.animate || reducedMotion()) {
    boxes.forEach(stop);
    scroller[side] = target;
    return;
  }

  const start = scroller[side];
  scroller[side] = target;
  const step = scroller[side] - start; // read back: it rounds what it is given
  if (Math.abs(step) < 1) return;

  // A box at rest, or failing that the one nearest to it, whose little rest of
  // a movement then goes into the new one.
  let box = boxes[0];
  for (const other of boxes) if (Math.abs(heldBack(other)) < Math.abs(heldBack(box))) box = other;
  const from = step + heldBack(box);
  stop(box);

  const back = axis === "x" ? `translate3d(${from}px,0,0)` : `translate3d(0,${from}px,0)`;
  const run = box.animate(
    [{ transform: back }, { transform: "translate3d(0,0,0)" }],
    pace === "steady" ? { duration: STEADY_MS, easing: "linear" } : { duration: SETTLE * TAU[axis], easing: EASING }
  );
  glides.set(box, { run, from, axis, pace });
}
