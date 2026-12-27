import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetScreens, landingControl, neighbour, openScreen, reveal, rowOffset } from "@/lib/tvMove";

/** jsdom lays nothing out, so every box here is placed by hand. */
function place<T extends HTMLElement>(el: T, x: number, y: number, w: number, h: number): T {
  el.style.opacity = "1"; // jsdom computes "" otherwise, which reads as hidden
  el.getBoundingClientRect = () =>
    ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y, toJSON: () => ({}) }) as DOMRect;
  return el;
}

function add(parent: HTMLElement, name: string, x: number, y: number, w = 130, h = 200) {
  const b = document.createElement("button");
  b.setAttribute("aria-label", name);
  parent.appendChild(b);
  return place(b, x, y, w, h);
}

/** The menu bar, then two rows of five cards; the second has been slid along. */
function buildHome() {
  document.body.innerHTML = "";
  const nav = document.createElement("nav");
  nav.setAttribute("data-focus-zone", "nav");
  nav.setAttribute("data-focus-edge", "top");
  document.body.appendChild(place(nav, 312, 22, 600, 56));
  ["Home", "Movies", "Series"].forEach((n, i) => add(nav, n, 320 + i * 110, 29, 100, 43));
  nav.children[1].setAttribute("aria-current", "page");

  const main = document.createElement("main");
  main.setAttribute("data-focus-zone", "main");
  document.body.appendChild(place(main, 0, 0, 960, 1200));

  const row = (name: string, y: number, shift = 0) => {
    const r = document.createElement("div");
    r.setAttribute("data-tv-row", name);
    main.appendChild(place(r, 0, y, 960, 200));
    for (let i = 0; i < 5; i++) add(r, `${name}${i}`, 48 + i * 146 - shift, y);
    return r;
  };
  return { nav, main, a: row("a", 120), b: row("b", 380, 292) };
}

const at = (name: string) => document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
const here = () => document.activeElement?.getAttribute("aria-label") ?? "none";

function press(key: string, init: KeyboardEventInit & { keyCode?: number } = {}) {
  const { keyCode, ...rest } = init;
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, ...rest });
  if (keyCode) Object.defineProperty(event, "keyCode", { get: () => keyCode });
  document.dispatchEvent(event);
  return event;
}

beforeAll(async () => {
  Object.defineProperty(navigator, "userAgent", { value: "MovwayTV", configurable: true });
  window.scrollTo = vi.fn() as never;
  // Once for the file: every start would add another listener.
  (await import("@/lib/tv")).initTvSupport();
});

beforeEach(() => {
  forgetScreens();
  buildHome();
});

describe("rows", () => {
  it("left and right walk one card at a time and stop at the ends", () => {
    expect(neighbour(at("a0"), "right")).toBe(at("a1"));
    expect(neighbour(at("a4"), "right")).toBeNull();
    expect(neighbour(at("a0"), "left")).toBeNull();
  });

  it("a new row opens on its first card, not on whichever sits underneath", () => {
    reveal(at("a3"));
    expect(neighbour(at("a3"), "down")).toBe(at("b0"));
  });

  it("each row remembers its card", () => {
    reveal(at("a3"));
    reveal(at("b0"));
    reveal(at("b1"));
    expect(neighbour(at("b1"), "up")).toBe(at("a3"));
    reveal(at("a3"));
    expect(neighbour(at("a3"), "down")).toBe(at("b1"));
  });

  it("does not run off the end of the page", () => {
    expect(neighbour(at("b2"), "down")).toBeNull();
  });

  it("parks the chosen card in the second slot, and the first at the start", () => {
    expect(rowOffset(48, null)).toBe(0);
    expect(rowOffset(48, 48)).toBe(0); // the second card already is in the second slot
    expect(rowOffset(48, 194)).toBe(146);
  });
});

describe("the menu bar", () => {
  it("opens from the first row, on the section you are in", () => {
    expect(neighbour(at("a2"), "up")).toBe(at("Movies"));
  });

  it("is not reached from further down, however close it is on screen", () => {
    expect(neighbour(at("b0"), "up")).toBe(at("a0"));
  });

  it("needs a press of its own: a held key stops at the top", () => {
    expect(neighbour(at("a2"), "up", true)).toBeNull();
    expect(neighbour(at("Movies"), "down", true)).toBeNull();
  });

  it("goes back down to the card that was left", () => {
    reveal(at("a2"));
    reveal(at("Movies"));
    expect(neighbour(at("Movies"), "down")).toBe(at("a2"));
  });

  it("keeps left and right to itself", () => {
    expect(neighbour(at("Movies"), "right")).toBe(at("Series"));
    expect(neighbour(at("Home"), "left")).toBeNull();
  });
});

describe("walls of cards", () => {
  /** A keypad three wide beside results four wide, as in search. */
  beforeEach(() => {
    document.body.innerHTML = "";
    const main = document.createElement("main");
    main.setAttribute("data-focus-zone", "main");
    document.body.appendChild(place(main, 0, 0, 960, 900));
    const grid = (name: string, x: number, cols: number, count: number, w: number, h: number) => {
      const g = document.createElement("div");
      g.setAttribute("data-tv-grid", name);
      const lines = Math.ceil(count / cols);
      main.appendChild(place(g, x, 100, cols * w, lines * h));
      for (let i = 0; i < count; i++) add(g, `${name}${i}`, x + (i % cols) * w, 100 + Math.floor(i / cols) * h, w - 8, h - 8);
    };
    grid("k", 48, 3, 9, 48, 44);
    grid("r", 368, 4, 6, 140, 206);
  });

  it("keeps the column going down", () => {
    expect(neighbour(at("r1"), "down")).toBe(at("r5"));
  });

  it("takes the nearest card when the last line is short", () => {
    expect(neighbour(at("r3"), "down")).toBe(at("r5"));
  });

  it("does not wrap onto the next line", () => {
    expect(neighbour(at("r3"), "right")).toBeNull();
  });

  it("crosses to the wall beside it, and back to the key it left", () => {
    reveal(at("k5"));
    expect(neighbour(at("k5"), "right")).toBe(at("r0"));
    reveal(at("r0"));
    expect(neighbour(at("r0"), "left")).toBe(at("k5"));
  });

  it("does not cross while the key is held", () => {
    expect(neighbour(at("k5"), "right", true)).toBeNull();
  });
});

describe("dialogs", () => {
  it("keep the remote until they close", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("data-focus-trap", "");
    document.body.appendChild(place(dialog, 600, 0, 360, 540));
    add(dialog, "one", 620, 100, 300, 48);
    add(dialog, "two", 620, 160, 300, 48);
    expect(neighbour(at("two"), "up")).toBe(at("one"));
    expect(neighbour(at("one"), "up")).toBeNull();
    expect(neighbour(at("one"), "left")).toBeNull();
  });
});

describe("where a screen starts", () => {
  it("is the control it names", () => {
    at("b1").setAttribute("data-tv-autofocus", "");
    expect(landingControl()).toBe(at("b1"));
  });

  it("is never the menu bar", () => {
    document.querySelector("main")!.innerHTML = "";
    expect(landingControl()).toBeNull();
  });

  it("skips what cannot be seen", () => {
    at("a0").style.display = "none";
    expect(landingControl()).toBe(at("a1"));
  });

  it("is where it was left when coming back, and fresh when new", () => {
    openScreen("/home", false);
    reveal(at("a3"));
    openScreen("/watch", false);
    openScreen("/home", true);
    expect(neighbour(at("Movies"), "down")).toBe(at("a3"));
    openScreen("/home", false);
    expect(neighbour(at("Movies"), "down")).toBe(at("a0"));
  });
});

describe("folded sections", () => {
  it("are passed over until they are opened", () => {
    const main = document.querySelector("main")!;
    main.innerHTML = "";
    const fold = document.createElement("details");
    main.appendChild(place(fold, 48, 200, 400, 40));
    const summary = document.createElement("summary");
    summary.setAttribute("aria-label", "more");
    fold.appendChild(place(summary, 48, 200, 100, 20));
    add(fold, "inside", 48, 230, 200, 40);
    add(main, "after", 48, 400, 200, 40);
    expect(neighbour(at("more"), "down")).toBe(at("after"));
    fold.open = true;
    expect(neighbour(at("more"), "down")).toBe(at("inside"));
  });
});

describe("keys", () => {
  it("moves on Android's own key codes when the name is missing", () => {
    at("a0").focus();
    press("Unidentified", { keyCode: 22 });
    expect(here()).toBe("a1");
  });

  it("waits on a page still loading, where only Up leads anywhere", () => {
    document.querySelector("main")!.innerHTML = "";
    (document.activeElement as HTMLElement | null)?.blur();
    press("ArrowDown");
    expect(here()).toBe("none");
    press("ArrowUp");
    expect(here()).toBe("Movies");
  });

  it("consumes a press at an edge, or the WebView would move focus itself", () => {
    at("a0").focus();
    expect(press("ArrowLeft").defaultPrevented).toBe(true);
    expect(here()).toBe("a0");
  });

  it("paces a held key", () => {
    at("a0").focus();
    press("ArrowRight");
    press("ArrowRight", { repeat: true });
    press("ArrowRight", { repeat: true });
    expect(here()).toBe("a1");
  });

  it("does not slow separate presses", () => {
    at("a0").focus();
    press("ArrowRight");
    press("ArrowRight");
    press("ArrowRight");
    expect(here()).toBe("a3");
  });

  it("chooses on D-pad centre, once however long it is held", () => {
    const click = vi.fn();
    at("a0").addEventListener("click", click);
    at("a0").focus();
    press("Unidentified", { keyCode: 23 });
    press("Unidentified", { keyCode: 23, repeat: true });
    expect(click).toHaveBeenCalledTimes(1);
  });
});
