import { beforeEach, describe, expect, it } from "vitest";
import {
  findWatchEntry,
  getContinueWatching,
  recordProgress,
  upsertWatchEntry,
  watchedShare,
  type WatchTitle,
} from "@/lib/continueWatching";

const film = { id: 1, title: "Film", media_type: "movie" } as WatchTitle;
const show = { id: 2, name: "Show", media_type: "tv", season: 1, episode: 3 } as WatchTitle;

beforeEach(() => window.localStorage.clear());

describe("how far a title got", () => {
  it("is kept in whole seconds", () => {
    recordProgress(film, { position: 600.7, duration: 7200.2, finished: false });
    expect(findWatchEntry(1, "movie")).toMatchObject({ position: 601, duration: 7200 });
  });

  it("survives opening the same episode again", () => {
    recordProgress(show, { position: 900, duration: 3000, finished: false });
    upsertWatchEntry(show);
    expect(findWatchEntry(2, "tv")?.position).toBe(900);
  });

  it("does not carry over to a different episode", () => {
    recordProgress(show, { position: 900, duration: 3000, finished: false });
    upsertWatchEntry({ ...show, episode: 4 });
    expect(findWatchEntry(2, "tv")?.position).toBeUndefined();
  });

  it("takes a finished film off the list, credits or not", () => {
    recordProgress(film, { position: 600, duration: 7200, finished: false });
    recordProgress(film, { position: 6900, duration: 7200, finished: false });
    expect(getContinueWatching()).toEqual([]);
  });

  it("moves a series on when an episode ends", () => {
    recordProgress(show, { position: 3000, duration: 3000, finished: true }, { season: 1, episode: 4 });
    expect(findWatchEntry(2, "tv")).toMatchObject({ season: 1, episode: 4, position: 0 });
  });

  it("takes a series off the list after its last episode", () => {
    recordProgress(show, { position: 3000, duration: 3000, finished: true });
    expect(getContinueWatching()).toEqual([]);
  });

  it("does not call a film finished while its length is unknown", () => {
    recordProgress(film, { position: 50, duration: 0, finished: false });
    expect(findWatchEntry(1, "movie")?.position).toBe(50);
    expect(watchedShare(findWatchEntry(1, "movie"))).toBeUndefined();
  });

  it("is a share of the whole", () => {
    expect(watchedShare({ position: 30, duration: 120 })).toBe(0.25);
    expect(watchedShare(undefined)).toBeUndefined();
  });
});
