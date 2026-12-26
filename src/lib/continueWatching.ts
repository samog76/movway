import { Movie } from "./tmdb";

export interface WatchEntry extends Movie {
  media_type: "tv" | "movie";
  season?: number;
  episode?: number;
  /** Where it was left and how long it is, in seconds, once a player has said. */
  position?: number;
  duration?: number;
  updatedAt: number;
}

/** A title without its place in time, which is what most callers have. */
export type WatchTitle = Omit<WatchEntry, "updatedAt" | "position" | "duration">;

const STORAGE_KEY = "movway_continue_watching";

export function getContinueWatching(): WatchEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as WatchEntry[];
  } catch {
    return [];
  }
}

export function upsertWatchEntry(entry: Omit<WatchEntry, "updatedAt">): void {
  const entries = getContinueWatching();
  const idx = entries.findIndex(
    (e) => e.id === entry.id && e.media_type === entry.media_type
  );
  // Opening the same episode again must not forget how far it had got.
  const known = entries[idx];
  const same = known && known.season === entry.season && known.episode === entry.episode;
  const newEntry: WatchEntry = {
    ...(same ? { position: known.position, duration: known.duration } : {}),
    ...entry,
    updatedAt: Date.now(),
  };
  if (idx !== -1) {
    entries[idx] = newEntry;
  } else {
    entries.unshift(newEntry);
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Storage unavailable or quota exceeded — silently ignore
  }
}

export const findWatchEntry = (id: number, mediaType: "tv" | "movie"): WatchEntry | undefined =>
  getContinueWatching().find((e) => e.id === id && e.media_type === mediaType);

/** The credits, near enough: nobody comes back to watch the last few minutes. */
const FINISHED_AT = 0.94;

/**
 * Note how far the viewer has got. Finishing a film takes it off the list;
 * finishing an episode moves the series on to the next one.
 */
export function recordProgress(
  title: WatchTitle,
  progress: { position: number; duration: number; finished: boolean },
  next?: { season: number; episode: number }
): void {
  const { position, duration, finished } = progress;
  if (finished || (duration > 0 && position / duration >= FINISHED_AT)) {
    if (next) upsertWatchEntry({ ...title, ...next, position: 0, duration: 0 });
    else removeWatchEntry(title.id, title.media_type);
    return;
  }
  upsertWatchEntry({ ...title, position: Math.max(0, Math.round(position)), duration: Math.max(0, Math.round(duration)) });
}

/** How much has been watched, 0 to 1, when that is known and worth showing. */
export const watchedShare = (e: Pick<WatchEntry, "position" | "duration"> | undefined): number | undefined =>
  e?.position && e.duration ? Math.min(e.position / e.duration, 1) : undefined;

export function removeWatchEntry(id: number, mediaType: "tv" | "movie"): void {
  const entries = getContinueWatching().filter(
    (e) => !(e.id === id && e.media_type === mediaType)
  );
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Storage unavailable — silently ignore
  }
}
