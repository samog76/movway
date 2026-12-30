import { buildMovieEmbedUrl, buildTVEpisodeEmbedUrl } from "@/lib/tmdb";

/**
 * Playback sources.
 *
 * VixSrc is the only one for now. What it supports was measured against the
 * live player rather than taken from the docs, and those measurements are what
 * the on-screen controls are built on:
 *
 *   • `startAt` genuinely seeks — a load with `startAt=120` landed at 125.9s.
 *     That is what makes Movway's seek controls real rather than decorative.
 *   • It posts `PLAYER_EVENT` telemetry outward (play / pause / seeked / ended /
 *     timeupdate, with currentTime and duration), so the position and duration
 *     shown are the player's own numbers, not an estimate.
 *   • Its player answers the space bar, but arrow keys do nothing: two presses
 *     while paused moved the position 0 seconds. And the handler lives in a
 *     frame nested inside the page Movway embeds, so keys delivered to the
 *     frame Movway owns do not reach it.
 *
 * That last point is why Movway draws its own controls instead of handing the
 * remote over: the embed cannot be driven from outside, but it can be *told
 * where to start*, and it reports where it is. Between those two facts a D-pad
 * gets working play, pause and seek.
 */

export interface ProviderBuildOptions {
  /** Preferred audio language (e.g. "en", "it"). */
  sub?: string;
  /** Start position in seconds — how seeking is performed. */
  startAt?: number;
}

export interface VideoProvider {
  id: string;
  name: string;
  /** Whether a language can be requested through the URL. */
  supportsSubtitles: boolean;
  /** Whether the embed URL takes a start offset, which is how seeking works. */
  supportsStartAt: boolean;
  /** What that offset is called in the URL, when it is not `startAt`. */
  startParam?: string;
  /**
   * Whether the source can be asked to draw no chrome of its own, leaving
   * Movway's controls the only ones on screen. Everywhere else we dim our
   * controls over theirs and live with two sets.
   */
  hidesOwnControls?: boolean;
  /**
   * Whether the player posts playback telemetry to Movway. Only a source that
   * reports can be judged "silent", so the stall watchdog — which moves to the
   * next source after twenty seconds without a word — skips one that never
   * reports; otherwise it would abandon that source every time, mid-film.
   * Defaults to true.
   */
  reportsPlayback?: boolean;
  /**
   * Whether Movway may switch to this source on its own when another refuses to
   * play. A source the app has never seen play is fine to *offer* — the viewer
   * may be on a network where it works — but falling back to it automatically
   * would spend the viewer's next twenty seconds on a frame that stays black.
   */
  autoFallback: boolean;
  /**
   * `sandbox` tokens for the frame. Set only on a source seen to keep playing
   * with them: most refuse a sandboxed frame outright. Without `allow-popups`
   * or `allow-top-navigation` the browser itself refuses every pop-up and every
   * attempt to take over the tab, whatever the player's ad scripts try.
   */
  sandbox?: string;
  /** Origin its telemetry arrives from, for filtering `message` events. */
  origin: string;
  buildMovieUrl: (tmdbId: number, opts?: ProviderBuildOptions) => string;
  buildTVUrl: (
    tmdbId: number,
    season: number,
    episode: number,
    opts?: ProviderBuildOptions
  ) => string;
}

/** Movway's marquee lime, so the embed's own chrome matches the app. */
const ACCENT = "CCFF00";
const ACCENT_SECONDARY = "1B1B20";

/**
 * What a sandboxed source may do: run, keep its own storage, submit forms and
 * cast. Pop-ups and leaving the page are missing on purpose. Fullscreen comes
 * from the frame's `allowfullscreen`, and was seen to work under these.
 */
export const NO_POPUPS_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-presentation";

const vixsrcUrl = (base: string, opts: ProviderBuildOptions): string => {
  const url = new URL(base);
  url.searchParams.set("autoplay", "true");
  url.searchParams.set("primaryColor", ACCENT);
  url.searchParams.set("secondaryColor", ACCENT_SECONDARY);
  if (opts.sub) url.searchParams.set("lang", opts.sub);
  if (opts.startAt && opts.startAt > 0) {
    url.searchParams.set("startAt", String(Math.round(opts.startAt)));
  }
  return url.toString();
};

const vidlinkUrl = (base: string, opts: ProviderBuildOptions): string => {
  const url = new URL(base);
  url.searchParams.set("autoplay", "true");
  url.searchParams.set("primaryColor", ACCENT);
  url.searchParams.set("iconColor", ACCENT);
  if (opts.startAt && opts.startAt > 0) {
    // VidLink documents `startAt`; `startTime` was silently ignored.
    url.searchParams.set("startAt", String(Math.round(opts.startAt)));
  }
  return url.toString();
};

/**
 * VidAPI takes `controls=false`, which no other source here offers: it draws no
 * chrome at all, so Movway's controls are the only ones on screen instead of
 * floating over a second set. `overlay=false` removes the hover darkening that
 * would otherwise sit under them.
 *
 * Its telemetry is also the richest of the four — it reports `player_status`
 * outright, so paused is a fact rather than something inferred from whether the
 * position stopped moving.
 *
 * Note it takes TMDB ids bare (`/embed/movie/1147301`), which is what Movway
 * already carries, so no id translation is needed.
 */
const vidapiUrl = (base: string, opts: ProviderBuildOptions): string => {
  const url = new URL(base);
  url.searchParams.set("autoplay", "1");
  // The whole point of this source: its own controls off, ours alone on top.
  url.searchParams.set("controls", "false");
  url.searchParams.set("overlay", "false");
  url.searchParams.set("primaryColor", `#${ACCENT}`);
  if (opts.sub) url.searchParams.set("lang", opts.sub);
  if (opts.startAt && opts.startAt > 0) {
    url.searchParams.set("resumeAt", String(Math.round(opts.startAt)));
  }
  return url.toString();
};

/**
 * vidsrc.mov, from its published API (https://vidsrc.mov, read 2026-10-27):
 *
 *   • `/embed/movie/{id}` and `/embed/tv/{id}/{season}/{episode}`, taking a
 *     TMDB id bare or an IMDb `tt` id. Movway carries TMDB ids, so no
 *     translation. No key.
 *   • `?sub.info=` takes the URL of a JSON subtitle list. There is no language
 *     parameter, and Movway has no subtitle files to point it at, so the
 *     subtitle picker stays off for this source; its own player has a menu.
 *   • No start offset, autoplay or telemetry is documented. Anime is listed
 *     as unsupported.
 *
 * Measured from the development sandbox the same day — two films and an
 * episode, framed as Movway frames it and top-level:
 *
 *   • It is a wrapper. The page loads two ad-network scripts and a tracker,
 *     then frames vsembed.ru, which frames the real player on another domain.
 *     The title resolves (poster and name appear) behind a play button.
 *   • Clicks open pop-up windows (a YouTube video, shopping sites) before the
 *     player responds. Not once in nine clicks did a stream request go out or
 *     a <video> get a source, so it was never seen to play from that network.
 *   • It relays no messages outward, so Movway hears nothing. Hence
 *     `reportsPlayback: false`.
 *   • In a sandboxed frame — the one way to forbid its pop-ups — it refuses to
 *     load and says so.
 */
const vidsrcMovUrl = (path: string): string => `https://vidsrc.mov/embed/${path}`;

/**
 * VidZee (documented at https://vidzee.wtf) and AnyEmbed, measured 2026-12-22 in
 * a sandboxed frame: both played three films and an episode, both took repeated
 * clicks without a pop-up, both went fullscreen, and both post `PLAYER_EVENT`
 * telemetry under `data`. Neither honoured `startAt`.
 *
 * VidZee has no sandbox check in its code. AnyEmbed does object to sandboxing
 * in its own messages (it offers to whitelist a domain) and could start
 * enforcing that; it played throughout when tested.
 *
 * NHD (nhdapi.com) was tried alongside them and left out: after a few clicks in
 * a sandboxed frame it replaced the film with its own homepage, every time.
 */
const vidzeeUrl = (path: string): string => `https://player.vidzee.wtf/embed/${path}`;
const anyembedUrl = (path: string): string => `https://anyembed.xyz/embed/${path}`;

/**
 * VidMario, from its page (https://vidmario.net, read 2026-12-19): TMDB ids
 * bare; `autoplay`, `primarycolor`, `autonext` and others as query options;
 * `PLAYER_EVENT` telemetry under `data` (play, pause, seeked, timeupdate,
 * ended), which parseTelemetry already reads; and it documents accepting
 * `{ type: "SET_TIME", time }` commands, which no other source does.
 *
 * Measured the same day from the development sandbox: the player loaded the
 * title, then stayed on "Fetching media" for a minute without requesting a
 * stream, beside a Cloudflare check, so this network may be refused. It loads
 * scripts from throwaway `.cfd` and `.rest` domains, the ad pattern seen on
 * vidsrc.mov and VidAPI, and refuses a sandboxed frame ("This site broke the
 * player"). No telemetry arrived, since nothing played. Offered by hand only
 * until it is seen playing.
 */
const vidmarioUrl = (path: string, opts: { autonext?: boolean } = {}): string => {
  const url = new URL(`https://player.vidmario.net/embed/${path}`);
  url.searchParams.set("autoplay", "true");
  url.searchParams.set("primarycolor", ACCENT);
  if (opts.autonext) url.searchParams.set("autonext", "true");
  return url.toString();
};

/**
 * Videasy (https://videasy.org/docs, read 2026-12-30), which calls itself an
 * independent revival of the older player of that name: TMDB ids bare;
 * `progress` is the start in seconds, `color` the accent, and `autoplay` is on
 * unless refused. It posts its position as JSON text rather than an object
 * (see parseTelemetry).
 *
 * Measured the same day from the development network: "No playable source" for
 * every title tried, its own example included, because the server it asks for
 * streams answered 500. Its built-in demo film plays. It has no ad scripts in
 * its code and loads in a sandboxed frame. Offered by hand only until it is
 * seen playing a title.
 */
const videasyUrl = (path: string, opts: ProviderBuildOptions): string => {
  const url = new URL(`https://player.videasy.org/${path}`);
  url.searchParams.set("autoplay", "true");
  url.searchParams.set("color", ACCENT);
  if (opts.startAt && opts.startAt > 0) {
    url.searchParams.set("progress", String(Math.round(opts.startAt)));
  }
  return url.toString();
};

/**
 * vidsrc.mov first, by the owner's choice, then VixSrc and the others behind
 * it.
 *
 * A source can simply refuse a viewer — a rate limit, a bot check, an outage —
 * and it says so by rendering its own page inside the frame, which cannot be
 * read from here and cannot be argued with from inside a frame either. With one
 * source that is the end of the evening. So the alternates are back: not
 * because VixSrc is second choice, but because "the source said no" should cost
 * a few seconds rather than the whole app.
 */
const ALL_PROVIDERS: VideoProvider[] = [
  {
    id: "vidsrc",
    autoFallback: true,
    name: "VidSrc",
    supportsSubtitles: false,
    supportsStartAt: false,
    reportsPlayback: false,
    origin: "https://vidsrc.mov",
    buildMovieUrl: (id) => vidsrcMovUrl(`movie/${id}`),
    buildTVUrl: (id, season, episode) => vidsrcMovUrl(`tv/${id}/${season}/${episode}`),
  },
  {
    id: "vidzee",
    autoFallback: true,
    name: "VidZee",
    supportsSubtitles: false,
    supportsStartAt: false,
    sandbox: NO_POPUPS_SANDBOX,
    origin: "https://player.vidzee.wtf",
    buildMovieUrl: (id) => vidzeeUrl(`movie/${id}`),
    buildTVUrl: (id, season, episode) => vidzeeUrl(`tv/${id}/${season}/${episode}`),
  },
  {
    id: "anyembed",
    autoFallback: true,
    name: "AnyEmbed",
    supportsSubtitles: false,
    supportsStartAt: false,
    sandbox: NO_POPUPS_SANDBOX,
    origin: "https://anyembed.xyz",
    buildMovieUrl: (id) => anyembedUrl(`movie/${id}`),
    buildTVUrl: (id, season, episode) => anyembedUrl(`tv/${id}/${season}/${episode}`),
  },
  {
    id: "vixsrc",
    autoFallback: true,
    name: "VixSrc",
    supportsSubtitles: true,
    supportsStartAt: true,
    origin: "https://vixsrc.to",
    buildMovieUrl: (id, opts = {}) => vixsrcUrl(`https://vixsrc.to/movie/${id}`, opts),
    buildTVUrl: (id, season, episode, opts = {}) =>
      vixsrcUrl(`https://vixsrc.to/tv/${id}/${season}/${episode}`, opts),
  },
  {
    id: "vidlink",
    autoFallback: true,
    name: "VidLink",
    supportsSubtitles: false,
    supportsStartAt: true,
    origin: "https://vidlink.pro",
    buildMovieUrl: (id, opts = {}) => vidlinkUrl(`https://vidlink.pro/movie/${id}`, opts),
    buildTVUrl: (id, season, episode, opts = {}) =>
      vidlinkUrl(`https://vidlink.pro/tv/${id}/${season}/${episode}`, opts),
  },
  {
    id: "vidcore",
    autoFallback: true,
    name: "VidCore",
    supportsSubtitles: true,
    supportsStartAt: true,
    origin: "https://vidcore.to",
    buildMovieUrl: (id, opts = {}) =>
      buildMovieEmbedUrl(id, {
        autoPlay: true,
        fullscreenButton: true,
        sub: opts.sub,
        startAt: opts.startAt,
      }),
    buildTVUrl: (id, season, episode, opts = {}) =>
      buildTVEpisodeEmbedUrl(id, season, episode, {
        autoPlay: true,
        fullscreenButton: true,
        nextButton: true,
        autoNext: true,
        sub: opts.sub,
        startAt: opts.startAt,
      }),
  },
  {
    id: "vidapi",
    // Offered, not auto-selected. Measured on 2026-08-27: vaplayer.ru serves its
    // player shell (HTTP 200) but never resolves a stream — five loads, three
    // titles, two of them listed in VidAPI's own published catalogue, framed and
    // top-level, controls on and off, and not once did a <video> element appear.
    // It is here because it is the only source that can be told to hide its own
    // controls, and it may well work from a network other than the one it was
    // tested from.
    autoFallback: false,
    name: "VidAPI",
    supportsSubtitles: true,
    supportsStartAt: true,
    startParam: "resumeAt",
    hidesOwnControls: true,
    origin: "https://vaplayer.ru",
    buildMovieUrl: (id, opts = {}) => vidapiUrl(`https://vaplayer.ru/embed/movie/${id}`, opts),
    buildTVUrl: (id, season, episode, opts = {}) =>
      vidapiUrl(`https://vaplayer.ru/embed/tv/${id}/${season}/${episode}`, opts),
  },
  {
    id: "vidmario",
    // Offered, not auto-selected: never seen playing yet (see vidmarioUrl).
    autoFallback: false,
    name: "VidMario",
    supportsSubtitles: false,
    supportsStartAt: false,
    origin: "https://player.vidmario.net",
    buildMovieUrl: (id) => vidmarioUrl(`movie/${id}`),
    buildTVUrl: (id, season, episode) => vidmarioUrl(`tv/${id}/${season}/${episode}`, { autonext: true }),
  },
  {
    id: "videasy",
    // Offered, not auto-selected: never seen playing a title yet (see videasyUrl).
    autoFallback: false,
    name: "Videasy",
    supportsSubtitles: false,
    supportsStartAt: true,
    startParam: "progress",
    sandbox: NO_POPUPS_SANDBOX,
    origin: "https://player.videasy.org",
    buildMovieUrl: (id, opts = {}) => videasyUrl(`movie/${id}`, opts),
    buildTVUrl: (id, season, episode, opts = {}) => videasyUrl(`tv/${id}/${season}/${episode}`, opts),
  },
];

/**
 * VITE_SOURCES: comma-separated source ids, the only ones a build offers, in the
 * order it tries them. Unknown ids are ignored; with none left, all are offered.
 */
export function pickSources(list: string): VideoProvider[] {
  const picked = [...new Set(list.split(",").map((s) => s.trim().toLowerCase()))].flatMap(
    (id) => ALL_PROVIDERS.find((p) => p.id === id) ?? []
  );
  return picked.length ? picked : ALL_PROVIDERS;
}

export const VIDEO_PROVIDERS = pickSources(String(import.meta.env.VITE_SOURCES ?? ""));

/**
 * Next source to try when the current one will not play.
 *
 * Only sources the app is willing to choose by itself are candidates, so a
 * viewer whose source just failed is never handed one that is not known to
 * play. Picking such a source by hand stays possible.
 */
export function nextProviderId(currentId: string): string | null {
  const at = VIDEO_PROVIDERS.findIndex((p) => p.id === currentId);
  const next = VIDEO_PROVIDERS.slice(at + 1).find((p) => p.autoFallback);
  return next ? next.id : null;
}

/**
 * VITE_DEFAULT_PROVIDER picks the source a device with no saved choice starts
 * on, so a build (staging) can lead with a different one. Unknown ids are
 * ignored. A source picked by hand is still remembered and still wins.
 */
const envDefault = String(import.meta.env.VITE_DEFAULT_PROVIDER ?? "").trim();
export const DEFAULT_PROVIDER_ID = VIDEO_PROVIDERS.some((p) => p.id === envDefault)
  ? envDefault
  : VIDEO_PROVIDERS[0].id;

/**
 * VITE_SCREEN_GUARD_SOURCES: comma-separated source ids to play behind the
 * screen guard with Movway's own controls (see GuardedEmbedPlayer). Empty by
 * default, so builds without it are unchanged. Read at call time for tests.
 */
export function isScreenGuarded(providerId: string): boolean {
  const list = String(import.meta.env.VITE_SCREEN_GUARD_SOURCES ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(providerId.toLowerCase());
}

export const getProvider = (id: string | null | undefined): VideoProvider =>
  VIDEO_PROVIDERS.find((p) => p.id === id) ?? VIDEO_PROVIDERS[0];

export interface SubtitleLanguage {
  code: string;
  label: string;
}

/** "" = the player's own default. VixSrc calls this the audio `lang`. */
export const SUBTITLE_LANGUAGES: SubtitleLanguage[] = [
  { code: "", label: "Default" },
  { code: "en", label: "English" },
  { code: "it", label: "Italian" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "pt", label: "Portuguese" },
  { code: "ja", label: "Japanese" },
];

const PROVIDER_STORAGE_KEY = "movway:provider";
const SUBTITLE_STORAGE_KEY = "movway:subtitle";

export const loadProviderId = (): string => {
  if (typeof localStorage === "undefined") return DEFAULT_PROVIDER_ID;
  const stored = localStorage.getItem(PROVIDER_STORAGE_KEY);
  // A saved id can name a source that no longer exists.
  return VIDEO_PROVIDERS.some((p) => p.id === stored) ? (stored as string) : DEFAULT_PROVIDER_ID;
};

export const saveProviderId = (id: string) => {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(PROVIDER_STORAGE_KEY, id);
};

export const loadSubtitle = (): string => {
  if (typeof localStorage === "undefined") return "";
  return localStorage.getItem(SUBTITLE_STORAGE_KEY) ?? "";
};

export const saveSubtitle = (code: string) => {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(SUBTITLE_STORAGE_KEY, code);
};
