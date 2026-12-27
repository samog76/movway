import { beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  play: vi.fn(),
  remove: vi.fn(),
  heard: null as null | ((p: Record<string, unknown>) => void),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => true },
  registerPlugin: () => ({
    play: native.play,
    addListener: async (_: string, handler: (p: Record<string, unknown>) => void) => {
      native.heard = handler;
      return { remove: native.remove };
    },
  }),
}));

import { VIDEO_PROVIDERS } from "@/lib/providers";
import { findWatchEntry } from "@/lib/continueWatching";
import { languageNames, playOnTv, resumeRecording, sourceUrl, type TvPlayOptions } from "@/lib/tvPlayer";

const options = (over: Partial<TvPlayOptions> = {}): TvPlayOptions => ({
  entry: { id: 70523, name: "Dark", media_type: "tv", season: 1, episode: 2 } as TvPlayOptions["entry"],
  title: "Dark",
  art: "https://image.tmdb.org/a.jpg",
  parts: [
    { season: 1, episode: 1, label: "S1 E1" },
    { season: 1, episode: 2, label: "S1 E2" },
    { season: 1, episode: 3, label: "S1 E3" },
  ],
  index: 1,
  position: 61.4,
  providerId: VIDEO_PROVIDERS[0].id,
  providerChosen: false,
  subtitle: "en",
  ...over,
});

beforeEach(() => {
  window.localStorage.clear();
  native.heard = null;
  native.play.mockReset().mockResolvedValue({});
  native.remove.mockReset();
});

describe("asking for a subtitle language", () => {
  it("covers the names sources give it", () => {
    expect(languageNames("en")).toEqual(expect.arrayContaining(["en", "eng", "english"]));
    expect(languageNames("fr")).toEqual(expect.arrayContaining(["fre", "fra"]));
  });

  it("asks for nothing when subtitles are off", () => {
    expect(languageNames("")).toEqual([]);
  });
});

describe("the address given to the TV player", () => {
  it("says which source keeps its film in another site's page", async () => {
    await playOnTv(options());
    const { sources } = native.play.mock.calls[0][0].items[0];
    expect(sources.filter((s: { nested: boolean }) => s.nested).map((s: { id: string }) => s.id)).toEqual(["vidsrc"]);
  });

  it("never lets a source move on to the next episode by itself", () => {
    for (const p of VIDEO_PROVIDERS) {
      const url = new URL(sourceUrl(p, 70523, { season: 1, episode: 2, label: "" }, ""));
      for (const name of ["autoNext", "autonext", "nextButton"]) {
        expect(url.searchParams.get(name) ?? "false", `${p.id} ${name}`).toBe("false");
      }
    }
  });
});

describe("opening the TV player", () => {
  it("sends every part, with every source for each", async () => {
    await playOnTv(options());
    const sent = native.play.mock.calls[0][0];
    expect(sent.items).toHaveLength(3);
    expect(sent.index).toBe(1);
    expect(sent.positionMs).toBe(61400);
    expect(sent.items[2].sources.map((s: { id: string }) => s.id)).toEqual(VIDEO_PROVIDERS.map((p) => p.id));
  });

  it("queues only the part a backend was asked about, and still knows what follows it", async () => {
    native.play.mockImplementation(async () => {
      native.heard?.({ index: 0, positionMs: 3e6, durationMs: 3e6, finished: true, started: true });
      return { index: 0 };
    });
    const streams = { sources: [{ url: "https://x/a.m3u8", type: "hls" }], subtitles: [] } as never;
    const result = await playOnTv(options({ streams }));
    const sent = native.play.mock.calls[0][0];
    expect(sent.items).toHaveLength(1);
    expect(sent.index).toBe(0);
    expect(result.index).toBe(1);
    expect(findWatchEntry(70523, "tv")).toMatchObject({ season: 1, episode: 3, position: 0 });
  });

  it("notes how far the viewer got, on the episode that was playing", async () => {
    native.play.mockImplementation(async () => {
      native.heard?.({ index: 2, positionMs: 600_000, durationMs: 3e6, finished: false, started: true });
      return {};
    });
    await playOnTv(options());
    expect(findWatchEntry(70523, "tv")).toMatchObject({ season: 1, episode: 3, position: 600 });
  });

  it("notes nothing for a film that never showed a picture", async () => {
    native.play.mockImplementation(async () => {
      native.heard?.({ index: 1, positionMs: 0, durationMs: -1, finished: false, started: false });
      return {};
    });
    await playOnTv(options());
    expect(findWatchEntry(70523, "tv")).toBeUndefined();
  });

  it("stops listening even when the player could not open", async () => {
    native.play.mockRejectedValue(new Error("no"));
    await expect(playOnTv(options())).rejects.toThrow("no");
    expect(native.remove).toHaveBeenCalled();
  });
});

describe("a page made again while the player is over it", () => {
  it("goes on noting how far the film got, then stops", async () => {
    // The first page is lost: its call never answers.
    native.play.mockReturnValue(new Promise(() => {}));
    void playOnTv(options());
    await vi.waitFor(() => expect(native.play).toHaveBeenCalled());
    native.heard = null;

    await resumeRecording();
    native.heard?.({ index: 1, positionMs: 900_000, durationMs: 3e6, finished: false, started: true, closed: true });
    expect(findWatchEntry(70523, "tv")).toMatchObject({ episode: 2, position: 900 });
    expect(native.remove).toHaveBeenCalled();

    native.heard = null;
    await resumeRecording();
    expect(native.heard).toBeNull();
  });
});
