import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { VIDEO_PROVIDERS, type VideoProvider } from "./providers";
import type { OmssSources } from "./omss";
import { recordProgress, type WatchTitle } from "./continueWatching";

/**
 * Playing in Android TV's own player.
 *
 * The app's side of PlayerActivity: it says what to play and where that can be
 * found, and hears how far the viewer got. Everything on screen in between,
 * the controls, the remote, full screen and the "now playing" card, is
 * Android's.
 */

interface NativeSource {
  id: string;
  name: string;
  url: string;
  startParam: string;
  sandbox: string;
  auto: boolean;
  needsClick: boolean;
  nested: boolean;
}

/** A film, or one episode of a series. */
export interface TvPart {
  season?: number;
  episode?: number;
  /** "S1 E3 · Past and Present"; empty for a film. */
  label: string;
  /** A second line in the episode list. */
  note?: string;
}

export interface TvProgress {
  index: number;
  positionMs: number;
  durationMs: number;
  /** It played to the end. */
  finished: boolean;
  /** A picture was seen. Without it the position means nothing. */
  started: boolean;
  source: string;
  sourceChosen: boolean;
  /** The player has closed; nothing more is coming. */
  closed: boolean;
}

interface TvPlayerPlugin {
  play(request: object): Promise<Partial<TvProgress>>;
  addListener(event: "progress", handler: (p: TvProgress) => void): Promise<PluginListenerHandle>;
}

const TvPlayer = registerPlugin<TvPlayerPlugin>("TvPlayer");

const isNativePlayer = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("TvPlayer");

/** Whether a title can open in the TV player. True in development, where a plain frame stands in. */
export const hasTvPlayer = (): boolean => isNativePlayer() || import.meta.env.DEV;

/**
 * The names a subtitle track in this language might carry. Sources use "en",
 * "eng" or "English" with no agreement between them.
 */
export function languageNames(code: string): string[] {
  if (!code) return [];
  const three: Record<string, string[]> = {
    en: ["eng"], it: ["ita"], es: ["spa"], fr: ["fre", "fra"], de: ["ger", "deu"], pt: ["por"], ja: ["jpn", "jap"],
  };
  let name = "";
  try {
    name = new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? "";
  } catch {
    /* An old WebView without the names: the codes will do. */
  }
  return [code, ...(three[code] ?? []), name.toLowerCase()].filter(Boolean);
}

/** A source's address for one part, with the things only a website needs left out. */
export function sourceUrl(provider: VideoProvider, tmdbId: number, part: TvPart, subtitle: string): string {
  const options = { sub: subtitle || undefined };
  if (part.season === undefined || part.episode === undefined) return provider.buildMovieUrl(tmdbId, options);
  const url = new URL(provider.buildTVUrl(tmdbId, part.season, part.episode, options));
  // The next episode is the player's business here. A source moving on by
  // itself would leave the title on screen naming the wrong one.
  for (const name of ["autoNext", "autonext", "nextButton"]) {
    if (url.searchParams.has(name)) url.searchParams.set(name, "false");
  }
  return url.toString();
}

const nativeSources = (tmdbId: number, part: TvPart, subtitle: string): NativeSource[] =>
  VIDEO_PROVIDERS.map((p) => ({
    id: p.id,
    name: p.name,
    url: sourceUrl(p, tmdbId, part, subtitle),
    startParam: p.supportsStartAt ? p.startParam ?? "startAt" : "",
    sandbox: p.sandbox ?? "",
    auto: p.autoFallback,
    // A source that never reports is a page with its own play button in front.
    needsClick: p.reportsPlayback === false,
    nested: !!p.nestsPlayer,
  }));

export interface TvPlayOptions {
  /** What goes on the "continue watching" list; the season and episode come from the part. */
  entry: WatchTitle;
  title: string;
  /** Shown behind the title while a film loads, and on the "now playing" card. */
  art: string;
  parts: TvPart[];
  index: number;
  /** Seconds. */
  position: number;
  providerId: string;
  /** Whether the viewer chose that source, which then is not left for another. */
  providerChosen: boolean;
  subtitle: string;
  /** From the viewer's own backend: the stream itself, for the current part only. */
  streams?: OmssSources;
}

/** The part after this one, when it is an episode. */
export function partAfter(parts: TvPart[], index: number): { season: number; episode: number } | undefined {
  const next = parts[index + 1];
  return next?.season !== undefined && next.episode !== undefined
    ? { season: next.season, episode: next.episode }
    : undefined;
}

// ── Remembering how far they got ─────────────────────────────────────────────

const PLAYING_KEY = "movway_tv_playing";

interface Playing {
  entry: WatchTitle;
  parts: Pick<TvPart, "season" | "episode">[];
}

function record({ entry, parts }: Playing, p: Pick<TvProgress, "index" | "positionMs" | "durationMs" | "finished" | "started">) {
  const part = parts[p.index];
  if (!part || !p.started) return;
  recordProgress(
    part.season === undefined ? entry : { ...entry, season: part.season, episode: part.episode },
    { position: p.positionMs / 1000, duration: Math.max(0, p.durationMs / 1000), finished: p.finished },
    partAfter(parts as TvPart[], p.index)
  );
}

function notePlaying(playing: Playing | null) {
  try {
    if (playing) localStorage.setItem(PLAYING_KEY, JSON.stringify(playing));
    else localStorage.removeItem(PLAYING_KEY);
  } catch {
    /* Without storage there is no list to keep up to date either. */
  }
}

/**
 * Android may take away the process drawing this page while the player is over
 * it, when a TV runs short of memory. The page is made again underneath, and
 * from here it goes on noting how far the film got, as the lost one would have.
 */
export async function resumeRecording(): Promise<void> {
  if (!isNativePlayer()) return;
  let playing: Playing | null = null;
  try {
    playing = JSON.parse(localStorage.getItem(PLAYING_KEY) ?? "null") as Playing | null;
  } catch {
    /* Unreadable: nothing to go on with. */
  }
  if (!playing?.entry || !Array.isArray(playing.parts)) return;
  const going = playing;
  const listener = await TvPlayer.addListener("progress", (p) => {
    record(going, p);
    if (!p.closed) return;
    notePlaying(null);
    void listener.remove();
  });
}

/** Opens the player. Resolves when the viewer comes back from it. */
export async function playOnTv(o: TvPlayOptions): Promise<Partial<TvProgress>> {
  const direct = o.streams?.sources.length ? o.streams : undefined;
  // A backend is asked about one part at a time, so that is all there is to queue.
  const parts = direct ? [o.parts[o.index]] : o.parts;
  const shift = direct ? o.index : 0;
  const playing: Playing = {
    entry: o.entry,
    parts: parts.map(({ season, episode }) => ({ season, episode })),
  };
  // The part after a lone one is still worth knowing: it is where a series goes next.
  const after = direct ? o.parts[o.index + 1] : undefined;
  if (after) playing.parts.push({ season: after.season, episode: after.episode });
  notePlaying(playing);
  const listener = await TvPlayer.addListener("progress", (p) => record(playing, p));
  try {
    const result = await TvPlayer.play({
      title: o.title,
      art: o.art,
      items: parts.map((part) => ({
        label: part.label,
        note: part.note ?? "",
        sources: direct ? [] : nativeSources(o.entry.id, part, o.subtitle),
      })),
      index: o.index - shift,
      positionMs: Math.round(o.position * 1000),
      source: o.providerId,
      sourceChosen: o.providerChosen,
      languages: languageNames(o.subtitle),
      streams: direct?.sources.map((s) => ({ url: s.url, type: s.type })) ?? [],
      subtitles: direct?.subtitles ?? [],
    });
    return result.index === undefined ? result : { ...result, index: result.index + shift };
  } finally {
    notePlaying(null);
    void listener.remove();
  }
}

export { isNativePlayer };
