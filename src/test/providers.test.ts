import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import {
  VIDEO_PROVIDERS,
  pickSources,
  nextProviderId,
  DEFAULT_PROVIDER_ID,
  getProvider,
  loadProviderId,
  saveProviderId,
} from "@/lib/providers";

beforeEach(() => window.localStorage.clear());

describe("providers registry", () => {
  it("leads with vidsrc.mov and keeps somewhere to fall back to", () => {
    expect(VIDEO_PROVIDERS.map((p) => p.id)).toEqual(["vidsrc", "vidzee", "anyembed", "vixsrc", "vidlink", "vidcore", "vidapi", "vidmario", "videasy"]);
    expect(DEFAULT_PROVIDER_ID).toBe("vidsrc");
  });

  it("every source is served over https", () => {
    for (const p of VIDEO_PROVIDERS) expect(p.origin).toMatch(/^https:\/\//);
  });

  it("declares the capabilities the controls are built on", () => {
    const vixsrc = getProvider("vixsrc");
    // Seeking is performed by reloading at an offset, so this flag is what
    // makes the seek controls real rather than decorative.
    expect(vixsrc.supportsStartAt).toBe(true);
    expect(vixsrc.origin).toBe("https://vixsrc.to");
  });

  it("falls back to the default for an unknown id", () => {
    expect(getProvider("does-not-exist").id).toBe(DEFAULT_PROVIDER_ID);
  });

  it("ignores a stored source that has since been removed", () => {
    window.localStorage.setItem("movway:provider", "vsembed");
    expect(loadProviderId()).toBe(DEFAULT_PROVIDER_ID);
  });

  it("remembers a source that still exists", () => {
    saveProviderId("vixsrc");
    expect(loadProviderId()).toBe("vixsrc");
  });
});

describe("choosing which sources a build offers", () => {
  const ids = (list: string) => pickSources(list).map((p) => p.id);
  it("offers only the listed ones, in that order", () => {
    expect(ids("vidcore, VidZee,vidsrc,nope,vidcore")).toEqual(["vidcore", "vidzee", "vidsrc"]);
  });
  it("offers everything when the list is empty or names nothing real", () => {
    expect(ids("")).toHaveLength(VIDEO_PROVIDERS.length);
    expect(ids("nope")).toHaveLength(VIDEO_PROVIDERS.length);
  });
});

describe("vixsrc urls", () => {
  const vixsrc = getProvider("vixsrc");

  it("builds a movie url themed to the app accent", () => {
    const url = new URL(vixsrc.buildMovieUrl(603));
    expect(url.origin + url.pathname).toBe("https://vixsrc.to/movie/603");
    expect(url.searchParams.get("autoplay")).toBe("true");
    expect(url.searchParams.get("primaryColor")).toBe("CCFF00");
    expect(url.searchParams.get("startAt")).toBeNull();
  });

  it("seeks by start offset, rounded to whole seconds", () => {
    const url = new URL(vixsrc.buildMovieUrl(603, { startAt: 125.6 }));
    expect(url.searchParams.get("startAt")).toBe("126");
  });

  it("omits the offset at the start of a title", () => {
    const url = new URL(vixsrc.buildMovieUrl(603, { startAt: 0 }));
    expect(url.searchParams.get("startAt")).toBeNull();
  });

  it("builds a tv episode url and carries the language", () => {
    const url = new URL(vixsrc.buildTVUrl(1399, 2, 5, { sub: "en" }));
    expect(url.origin + url.pathname).toBe("https://vixsrc.to/tv/1399/2/5");
    expect(url.searchParams.get("lang")).toBe("en");
  });
});

describe("moving on from a source that will not play", () => {
  it("walks the list in order", () => {
    expect(nextProviderId("vidsrc")).toBe("vidzee");
    expect(nextProviderId("anyembed")).toBe("vixsrc");
    expect(nextProviderId("vixsrc")).toBe("vidlink");
    expect(nextProviderId("vidlink")).toBe("vidcore");
  });

  it("reports when there is nowhere left to go", () => {
    // The UI shows its own explanation only at this point, rather than
    // switching silently forever.
    expect(nextProviderId("vidcore")).toBeNull();
  });

  it("does not loop back round", () => {
    const seen = new Set<string>();
    let id: string | null = DEFAULT_PROVIDER_ID;
    while (id) {
      expect(seen.has(id), `revisited ${id}`).toBe(false);
      seen.add(id);
      id = nextProviderId(id);
    }
    // Every source the app is willing to choose for itself, and only those.
    expect([...seen]).toEqual(VIDEO_PROVIDERS.filter((p) => p.autoFallback).map((p) => p.id));
  });
});

describe("vidcore urls", () => {
  const vidcore = getProvider("vidcore");

  it("explicitly enables the embed fullscreen button for movie and TV urls", () => {
    const movieUrl = new URL(vidcore.buildMovieUrl(603));
    expect(movieUrl.searchParams.get("fullscreenButton")).toBe("true");

    const tvUrl = new URL(vidcore.buildTVUrl(1399, 2, 5));
    expect(tvUrl.searchParams.get("fullscreenButton")).toBe("true");
  });
});

describe("vidapi urls", () => {
  const vidapi = getProvider("vidapi");

  /**
   * The reason this source is here at all: it is the only one that can be told
   * to draw no controls, leaving Movway's as the only ones on screen. If these
   * two parameters ever stop being sent, the viewer gets two sets of controls
   * again and the remote starts fighting the player's own chrome.
   */
  it("asks the player to draw none of its own chrome", () => {
    const url = new URL(vidapi.buildMovieUrl(603));
    expect(url.searchParams.get("controls")).toBe("false");
    expect(url.searchParams.get("overlay")).toBe("false");
    expect(vidapi.hidesOwnControls).toBe(true);
  });

  it("takes a bare TMDB id, which is what Movway already carries", () => {
    const url = new URL(vidapi.buildMovieUrl(1147301));
    expect(url.origin + url.pathname).toBe("https://vaplayer.ru/embed/movie/1147301");
    expect(url.searchParams.get("autoplay")).toBe("1");
  });

  it("builds an episode url from season and episode", () => {
    const url = new URL(vidapi.buildTVUrl(205715, 1, 3));
    expect(url.origin + url.pathname).toBe("https://vaplayer.ru/embed/tv/205715/1/3");
  });

  // VidAPI spells the start offset `resumeAt`; sending `startAt` would be
  // accepted as an alias, but seeking is the one thing that must not go quiet.
  it("seeks with resumeAt, rounded to whole seconds", () => {
    const url = new URL(vidapi.buildMovieUrl(603, { startAt: 300.6 }));
    expect(url.searchParams.get("resumeAt")).toBe("301");
  });

  it("omits the offset at the start of a title", () => {
    expect(new URL(vidapi.buildMovieUrl(603)).searchParams.get("resumeAt")).toBeNull();
    expect(new URL(vidapi.buildMovieUrl(603, { startAt: 0 })).searchParams.get("resumeAt")).toBeNull();
  });

  it("passes a language through and themes the player", () => {
    const url = new URL(vidapi.buildMovieUrl(603, { sub: "fr" }));
    expect(url.searchParams.get("lang")).toBe("fr");
    expect(url.searchParams.get("primaryColor")).toBe("#CCFF00");
  });
});

describe("only one source hides its own controls", () => {
  it("keeps the others honest about drawing their own chrome", () => {
    const hiding = VIDEO_PROVIDERS.filter((p) => p.hidesOwnControls).map((p) => p.id);
    expect(hiding).toEqual(["vidapi"]);
  });
});

describe("a source the app will offer but not choose", () => {
  /**
   * VidAPI was never seen to play from the network it was tested on: its shell
   * loads and no video ever appears. Automatic failover therefore skips it —
   * being handed a source that stays black is worse than being told there is
   * nowhere left to go.
   */
  it("is left out of the automatic chain", () => {
    expect(getProvider("vidapi").autoFallback).toBe(false);
    expect(nextProviderId("vidcore")).toBeNull();
    expect(nextProviderId("vixsrc")).toBe("vidlink");
    expect(nextProviderId("vidlink")).toBe("vidcore");
  });

  it("can still be chosen by hand and remembered", () => {
    saveProviderId("vidapi");
    expect(loadProviderId()).toBe("vidapi");
    expect(getProvider("vidapi").name).toBe("VidAPI");
  });
});

describe("vidsrc.mov", () => {
  const vidsrc = getProvider("vidsrc");

  it("uses the documented embed paths with a bare TMDB id", () => {
    expect(vidsrc.buildMovieUrl(27205)).toBe("https://vidsrc.mov/embed/movie/27205");
    expect(vidsrc.buildTVUrl(1396, 2, 5)).toBe("https://vidsrc.mov/embed/tv/1396/2/5");
  });

  it("adds no undocumented parameters, even when asked for a language or offset", () => {
    expect(vidsrc.buildMovieUrl(27205, { sub: "fr", startAt: 300 })).toBe("https://vidsrc.mov/embed/movie/27205");
  });

  it("declares what it cannot do, so the page does not offer it", () => {
    expect(vidsrc.supportsSubtitles).toBe(false);
    expect(vidsrc.supportsStartAt).toBe(false);
    // It relays no telemetry; silence from it means nothing.
    expect(vidsrc.reportsPlayback).toBe(false);
    expect(vidsrc.origin).toBe("https://vidsrc.mov");
  });

  it("leaves the others watched by the stall watchdog", () => {
    for (const p of VIDEO_PROVIDERS.filter((p) => p.id !== "vidsrc")) {
      expect(p.reportsPlayback, p.id).not.toBe(false);
    }
  });
});

describe("sandboxed sources", () => {
  it("builds VidZee and AnyEmbed player urls", () => {
    expect(getProvider("vidzee").buildMovieUrl(27205)).toBe("https://player.vidzee.wtf/embed/movie/27205");
    expect(getProvider("vidzee").buildTVUrl(1396, 2, 5)).toBe("https://player.vidzee.wtf/embed/tv/1396/2/5");
    expect(getProvider("anyembed").buildMovieUrl(27205)).toBe("https://anyembed.xyz/embed/movie/27205");
    expect(getProvider("anyembed").buildTVUrl(1396, 2, 5)).toBe("https://anyembed.xyz/embed/tv/1396/2/5");
  });

  it("never lets a sandboxed frame open windows or leave the page", () => {
    const boxed = VIDEO_PROVIDERS.filter((p) => p.sandbox !== undefined);
    expect(boxed.map((p) => p.id)).toEqual(["vidzee", "anyembed", "videasy"]);
    for (const p of boxed) expect(p.sandbox).not.toMatch(/allow-popups|allow-top-navigation/);
  });

  it("moves from one to the other when a source stays silent", () => {
    expect(nextProviderId("vidzee")).toBe("anyembed");
  });
});

describe("VidMario", () => {
  const vidmario = getProvider("vidmario");

  it("builds the documented player urls with autoplay and the app accent", () => {
    const movie = new URL(vidmario.buildMovieUrl(27205));
    expect(movie.origin + movie.pathname).toBe("https://player.vidmario.net/embed/movie/27205");
    expect(movie.searchParams.get("autoplay")).toBe("true");
    expect(movie.searchParams.get("primarycolor")).toMatch(/^[0-9A-Fa-f]{6}$/);
    expect(movie.searchParams.has("autonext")).toBe(false);
  });

  it("goes on to the next episode by itself for series", () => {
    const tv = new URL(vidmario.buildTVUrl(1396, 2, 5));
    expect(tv.pathname).toBe("/embed/tv/1396/2/5");
    expect(tv.searchParams.get("autonext")).toBe("true");
  });

  it("is offered by hand only, and never reached by automatic switching", () => {
    expect(vidmario.autoFallback).toBe(false);
    expect(vidmario.origin).toBe("https://player.vidmario.net");
    for (const p of VIDEO_PROVIDERS) expect(nextProviderId(p.id)).not.toBe("vidmario");
  });
});

describe("Videasy", () => {
  const videasy = getProvider("videasy");

  it("builds the documented player urls, with the start as `progress`", () => {
    const movie = new URL(videasy.buildMovieUrl(27205, { startAt: 90.6 }));
    expect(movie.origin + movie.pathname).toBe("https://player.videasy.org/movie/27205");
    expect(movie.searchParams.get("progress")).toBe("91");
    expect(movie.searchParams.get("color")).toMatch(/^[0-9A-Fa-f]{6}$/);
    const tv = new URL(videasy.buildTVUrl(1396, 2, 5));
    expect(tv.pathname).toBe("/tv/1396/2/5");
    expect(tv.searchParams.has("progress")).toBe(false);
    expect(videasy.startParam).toBe("progress");
  });

  it("cannot open pop-ups, and is offered by hand only", () => {
    expect(videasy.sandbox).toBeTruthy();
    expect(videasy.sandbox).not.toMatch(/popups|top-navigation/);
    for (const p of VIDEO_PROVIDERS) expect(nextProviderId(p.id)).not.toBe("videasy");
  });
});

describe("the sources each build offers", () => {
  const listed = (text: string) => /VITE_SOURCES *= *"?([a-z,]+)/.exec(text)?.[1].split(",");

  it("adds VidMario and Videasy to the TV app only", () => {
    const tv = listed(JSON.parse(readFileSync("package.json", "utf8")).scripts["build:tv"]);
    expect(tv).toEqual(["vidcore", "vidzee", "vidsrc", "vidmario", "videasy"]);
    expect(pickSources(tv!.join(",")).map((p) => p.id)).toEqual(tv);
    expect(listed(readFileSync("netlify.toml", "utf8"))).toEqual(["vidcore", "vidzee", "vidsrc"]);
  });
});

describe("VidLink urls", () => {
  const vidlink = getProvider("vidlink");

  it("starts at an offset with the documented startAt parameter", () => {
    const url = new URL(vidlink.buildMovieUrl(27205, { startAt: 90.6 }));
    expect(url.searchParams.get("startAt")).toBe("91");
    expect(url.searchParams.has("startTime")).toBe(false);
  });

  it("omits the offset at the start of a title", () => {
    expect(new URL(vidlink.buildTVUrl(1396, 1, 1, { startAt: 0 })).searchParams.has("startAt")).toBe(false);
  });
});
