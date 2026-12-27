import { beforeEach, describe, expect, it } from "vitest";
import { glideTo, remaining } from "@/lib/tvGlide";

interface Run {
  box: number;
  from: number;
  duration: number;
  easing: string;
  currentTime: number;
  playState: string;
}

/** jsdom neither lays out nor animates, so the scroller and its movements are stood in for. */
function buildRow(limit = 1000) {
  const row = document.createElement("div");
  let at = 0;
  Object.defineProperty(row, "scrollLeft", {
    get: () => at,
    set: (v: number) => (at = Math.min(Math.max(0, v), limit)),
  });
  const runs: Run[] = [];
  const boxes = [0, 1, 2].map((n) => {
    const box = document.createElement("div");
    box.animate = ((frames: Keyframe[], options: KeyframeAnimationOptions) => {
      const run = {
        box: n,
        from: Number(/translate3d\((-?[\d.]+)px/.exec(String(frames[0].transform))![1]),
        duration: Number(options.duration),
        easing: String(options.easing),
        currentTime: 0,
        playState: "running",
        cancel: () => void (run.playState = "idle"),
      };
      runs.push(run);
      return run;
    }) as never;
    return box;
  });
  /** Time goes by for everything that is moving. */
  const pass = (ms: number) => {
    for (const run of runs) {
      if (run.playState !== "running") continue;
      run.currentTime += ms;
      if (run.currentTime >= run.duration) run.playState = "finished";
    }
  };
  return { row, boxes, runs, pass };
}

describe("glideTo", () => {
  let set: ReturnType<typeof buildRow>;
  const go = (target: number, pace?: "settle" | "steady" | "instant") => glideTo(set.row, set.boxes, "x", target, pace);
  beforeEach(() => (set = buildRow()));

  it("is at its destination at once, with the content held back where it was", () => {
    go(146);
    expect(set.row.scrollLeft).toBe(146);
    expect(set.runs).toHaveLength(1);
    expect(set.runs[0].from).toBe(146);
  });

  it("goes back the other way", () => {
    set.row.scrollLeft = 292;
    go(146);
    expect(set.runs[0].from).toBe(-146);
  });

  it("leaves a movement under way alone and adds the next one to it", () => {
    go(146);
    set.pass(60);
    go(292);
    expect(set.runs[0].playState).toBe("running");
    expect(set.runs[1].from).toBe(146);
    expect(set.runs[1].box).not.toBe(set.runs[0].box);
  });

  it("takes over the movement nearest its end when every box is busy", () => {
    for (let i = 1; i <= 4; i++) {
      go(i * 100);
      set.pass(40);
    }
    expect(set.runs[3].box).toBe(set.runs[0].box);
    expect(set.runs[0].playState).toBe("idle");
    // Its last bit is not lost: the picture would jump by it otherwise.
    expect(set.runs[3].from).toBeCloseTo(100 + 100 * remaining(120, "x"), 5);
  });

  it("moves evenly while a key is held", () => {
    go(146, "steady");
    expect(set.runs[0].easing).toBe("linear");
    set.pass(150);
    go(292, "steady");
    // Halfway through one step as the next begins, so there are always two.
    expect(remaining(set.runs[0].currentTime, "x", "steady")).toBeCloseTo(0.5, 5);
  });

  it("does nothing when already there", () => {
    go(0);
    expect(set.runs).toHaveLength(0);
  });

  it("simply arrives when asked to, stopping what was moving", () => {
    go(146);
    go(0, "instant");
    expect(set.row.scrollLeft).toBe(0);
    expect(set.runs).toHaveLength(1);
    expect(set.runs[0].playState).toBe("idle");
  });

  it("simply arrives when there is nothing to slide", () => {
    glideTo(set.row, [], "x", 292);
    expect(set.row.scrollLeft).toBe(292);
  });
});

describe("remaining", () => {
  it("covers about a third of the distance each frame along a row, and ends", () => {
    expect(remaining(0, "x")).toBe(1);
    expect(remaining(16.7, "x")).toBeCloseTo(0.67, 2);
    expect(remaining(210, "x")).toBe(0);
  });

  it("is slower down the page", () => {
    expect(remaining(100, "y")).toBeGreaterThan(remaining(100, "x"));
  });
});
