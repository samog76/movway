/**
 * Scrolling that follows the remote.
 *
 * Measured frame by frame on YouTube's own TV interface: a card moves to its
 * place by covering about a third of the remaining distance every frame, so it
 * leaves at once and settles softly. That is an exponential approach, with a
 * time constant near 40 ms along a row and 65 ms down the page.
 *
 * Browser smooth scrolling cannot do this. It eases in as well as out, so
 * every press starts with a pause, and a second press mid-scroll throws away
 * the speed and starts the pause again. Chasing a target has no such seam:
 * moving the target while it is in motion just bends the curve.
 */

type Axis = "x" | "y";

/** Time constants in milliseconds; about five of them is a full settle. */
const TAU: Record<Axis, number> = { x: 42, y: 65 };

/** Close enough to stop, in CSS pixels. */
const REST = 0.5;

interface Glide {
  axis: Axis;
  target: number;
  /** Kept here because an element rounds what it is given. */
  position: number;
}

const gliding = new Map<Element, Glide>();
let frame = 0;
let lastFrameAt = 0;

const read = (el: Element, axis: Axis) => (axis === "x" ? el.scrollLeft : el.scrollTop);

function write(el: Element, axis: Axis, value: number) {
  if (axis === "x") el.scrollLeft = value;
  else el.scrollTop = value;
}

/** Where the chase stands `elapsed` ms later. Pure, for the tests. */
export function approach(position: number, target: number, elapsed: number, axis: Axis): number {
  return target + (position - target) * Math.exp(-elapsed / TAU[axis]);
}

function step(now: number) {
  // The first frame counts as one frame's worth: its timestamp can be earlier
  // than the press that asked for it, and a negative step would run backwards.
  // A frame that took far too long should not finish the whole move at once.
  const elapsed = lastFrameAt ? Math.min(Math.max(now - lastFrameAt, 0), 64) : 16;
  lastFrameAt = now;

  for (const [el, glide] of gliding) {
    // Something else took over the scroller, a finger or a mouse wheel.
    if (Math.abs(read(el, glide.axis) - glide.position) > 3) {
      gliding.delete(el);
      continue;
    }
    glide.position = approach(glide.position, glide.target, elapsed, glide.axis);
    if (Math.abs(glide.position - glide.target) <= REST) {
      glide.position = glide.target;
      gliding.delete(el);
    }
    write(el, glide.axis, glide.position);
  }

  frame = gliding.size > 0 ? requestAnimationFrame(step) : 0;
}

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Slide `el` to `target`, or place it there at once. Out-of-range targets stop at the end. */
export function glideTo(el: Element, axis: Axis, target: number, instant = false): void {
  const limit = axis === "x" ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
  const goal = Math.min(Math.max(0, target), Math.max(0, limit));

  if (instant || reducedMotion()) {
    gliding.delete(el);
    write(el, axis, goal);
    return;
  }

  const moving = gliding.get(el);
  if (moving) {
    moving.target = goal;
    return;
  }

  const position = read(el, axis);
  if (Math.abs(position - goal) <= REST) return;
  gliding.set(el, { axis, target: goal, position });
  if (!frame) {
    lastFrameAt = 0;
    frame = requestAnimationFrame(step);
  }
}

/** Where `el` is heading, or where it is when at rest. */
export function glideTarget(el: Element, axis: Axis): number {
  return gliding.get(el)?.target ?? read(el, axis);
}
