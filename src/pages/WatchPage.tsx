import { useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  getMovieDetails,
  getTVDetails,
  getMovieCredits,
  getTVCredits,
  img,
  backdrop,
  mediaTypeOf,
  pickLogo,
  type MovieDetails,
  type TVDetails,
} from "@/lib/tmdb";
import {
  VIDEO_PROVIDERS,
  SUBTITLE_LANGUAGES,
  getProvider,
  isScreenGuarded,
  nextProviderId,
  loadProviderId,
  saveProviderId,
  loadSubtitle,
  saveSubtitle,
} from "@/lib/providers";
import { upsertWatchEntry } from "@/lib/continueWatching";
import NativePlayer from "@/components/NativePlayer";
import { backendOnly, describeBackendError, fetchEpisodeSources, fetchMovieSources, loadBackendUrl } from "@/lib/omss";
import EpisodePicker from "@/components/EpisodePicker";
import EmbedPlayer from "@/components/EmbedPlayer";
import GuardedEmbedPlayer from "@/components/GuardedEmbedPlayer";
import { CallTiles } from "@/components/PartyCall";
import WatchPartyPanel, { PartyNameForm } from "@/components/WatchParty";
import { useEmbedPlayback } from "@/hooks/useEmbedPlayback";
import { useWatchParty } from "@/hooks/useWatchParty";
import {
  PARTY_PROVIDER_ID,
  hostPositionNow,
  isHostOf,
  isPartyCode,
  loadHosted,
  newPartyCode,
  partyAvailable,
  saveHosted,
  type PartyState,
} from "@/lib/watchParty";
import { Loader2, Star, Users } from "lucide-react";
import { TitleArt } from "@/components/HeroSection";
import MyListButton from "@/components/MyListButton";
import { useState, useEffect, useMemo, useRef, useCallback, ReactNode } from "react";

/** A labelled glass pill around a native select. */
function Control({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label
      className="glass flex items-center gap-2 rounded-full pl-4 pr-2 transition-shadow focus-within:ring-2 focus-within:ring-white/70"
      title={hint}
    >
      <span className="text-sm font-medium text-white/50">{label}</span>
      {children}
    </label>
  );
}

const selectClass =
  "cursor-pointer rounded-full bg-transparent py-2.5 pr-2 text-sm font-medium text-white focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 [&>option]:bg-[hsl(var(--popover))]";

const formatRuntime = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`);

const formatMoney = (n?: number) =>
  n ? n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }) : undefined;

const formatDate = (iso?: string) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : undefined;

function languageName(code?: string): string | undefined {
  if (!code) return undefined;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

/** "Ends 9:42 PM": when it would finish if started now. */
const endsAt = (min: number) =>
  new Date(Date.now() + min * 60_000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** Roughly how long a source takes to start, so someone joining mid-film lands near the host. */
const LOAD_SECONDS = 4;
/** How often the host says where they are. */
const HOST_BEAT_MS = 10_000;
/** Behind or ahead by more than this is worth offering to fix. */
const DRIFT_SECONDS = 6;

export default function WatchPage() {
  const { type, id } = useParams<{ type: string; id: string }>();
  const tmdbId = Number(id);
  const isAnime = type === "anime";
  const isTV = type === "tv" || isAnime;

  const { data: movie } = useQuery<MovieDetails | TVDetails>({
    queryKey: ["details", type, tmdbId],
    queryFn: async () => {
      if (isTV) return getTVDetails(tmdbId);
      return getMovieDetails(tmdbId);
    },
  });

  const { data: credits } = useQuery({
    queryKey: ["credits", type, tmdbId],
    queryFn: () => (isTV ? getTVCredits(tmdbId) : getMovieCredits(tmdbId)),
  });

  const cast = credits?.cast?.slice(0, 12) ?? [];

  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);
  const [providerId, setProviderId] = useState(() => loadProviderId());
  const [subtitle, setSubtitle] = useState(() => loadSubtitle());

  const [searchParams, setSearchParams] = useSearchParams();
  const partyParam = searchParams.get("party");
  const partyCode = partyAvailable() && isPartyCode(partyParam) ? partyParam : null;
  /** The name form, before a party exists. */
  const [startingParty, setStartingParty] = useState(false);

  // A party plays on one source, whatever this device normally uses.
  const provider = getProvider(partyCode ? PARTY_PROVIDER_ID : providerId);

  const iframeRef = useRef<HTMLIFrameElement>(null);

  /** Set once the viewer chooses a source themselves, which ends switching. */
  const [sourcePickedByHand, setSourcePickedByHand] = useState(false);

  /**
   * A configured OMSS backend replaces the embed with a stream Movway plays
   * itself, which is the only arrangement where its own controls actually do
   * anything. With none set, or if nothing it returns will play, the embed
   * stays exactly as it was.
   */
  const [backendUrl] = useState(() => loadBackendUrl());
  const [nativeUnplayable, setNativeUnplayable] = useState<string | null>(null);

  const { data: streams, isError: streamsError, error: streamsErr, isLoading: streamsLoading } = useQuery({
    queryKey: ["omss", backendUrl, type, tmdbId, season, episode],
    queryFn: ({ signal }) =>
      isTV
        ? fetchEpisodeSources(backendUrl, tmdbId, season, episode, signal)
        : fetchMovieSources(backendUrl, tmdbId, signal),
    enabled: backendUrl.length > 0,
    retry: 1,
    staleTime: 60 * 1000,
  });

  useEffect(() => {
    if (!movie) return;
    upsertWatchEntry({
      id: tmdbId,
      title: movie.title,
      name: movie.name,
      overview: movie.overview,
      poster_path: movie.poster_path,
      backdrop_path: movie.backdrop_path,
      vote_average: movie.vote_average,
      media_type: isTV ? "tv" : "movie",
      release_date: movie.release_date,
      first_air_date: movie.first_air_date,
      ...(isTV ? { season, episode } : {}),
    });
  }, [movie, season, episode, tmdbId, isTV]);

  const title = movie?.title || movie?.name || "Loading…";
  /**
   * Behind the screen guard Movway's controls drive the embed through its URL,
   * the only channel it answers to: pausing unloads the frame, resuming loads
   * it again at the offset it stopped on, and seeking reloads it at the target.
   */
  const guarded = isScreenGuarded(provider.id);
  const [paused, setPaused] = useState(false);
  const [startAt, setStartAt] = useState(0);
  const [reloadNonce, setReloadNonce] = useState(0);
  const embedOptions = {
    sub: subtitle || undefined,
    startAt: guarded && startAt > 0 ? startAt : undefined,
  };
  const embedUrl =
    guarded && paused
      ? ""
      : isTV
        ? provider.buildTVUrl(tmdbId, season, episode, embedOptions)
        : provider.buildMovieUrl(tmdbId, embedOptions);

  const handleProviderChange = (value: string) => {
    setProviderId(value);
    saveProviderId(value);
    // An explicit choice ends automatic switching; being moved off a source you
    // just picked would be baffling.
    setSourcePickedByHand(true);
  };

  /**
   * The current source never started. Move to the next one, keeping the
   * position, so a source that refuses this network costs a few seconds rather
   * than the evening. Not saved — the preferred source is tried again next time
   * rather than written off over one bad night.
   */
  const onNotResponding = useCallback(() => {
    if (sourcePickedByHand) return;
    const next = nextProviderId(provider.id);
    if (next) setProviderId(next);
  }, [provider.id, sourcePickedByHand]);

  const handleSubtitleChange = (code: string) => {
    setSubtitle(code);
    saveSubtitle(code);
  };

  const year = (movie?.release_date || movie?.first_air_date || "").slice(0, 4);

  const playableStreams = streams?.sources ?? [];
  const useNativePlayer =
    backendUrl.length > 0 && !nativeUnplayable && !streamsError && playableStreams.length > 0;
  /**
   * With a backend configured, wait for its answer before mounting an embed.
   * Mounting one meanwhile loads the third party's page and its ad scripts,
   * and a click in that window can open an ad even though the native player
   * is about to take over.
   */
  const awaitingBackend = backendUrl.length > 0 && streamsLoading;
  /** A backend-only build shows why nothing plays rather than falling back to an embed. */
  const noBackendStream = backendUrl.length > 0 && backendOnly() && !awaitingBackend && !useNativePlayer;

  /**
   * Season summaries for the picker. TMDB lists empty and placeholder seasons,
   * which would render as dead tabs, so keep only ones with episodes. Falls
   * back to synthesising from number_of_seasons when the field is absent.
   */
  const seasons = useMemo(() => {
    if (!movie || !isTV) return [];
    const listed = "seasons" in movie ? movie.seasons : undefined;
    if (listed?.length) {
      return listed
        .filter((s) => s.episode_count > 0)
        .sort((a, b) => {
          // Season 0 is Specials; it belongs after the numbered run, not before it.
          if (a.season_number === 0) return 1;
          if (b.season_number === 0) return -1;
          return a.season_number - b.season_number;
        });
    }
    const total = ("number_of_seasons" in movie ? movie.number_of_seasons : 1) || 1;
    return Array.from({ length: total }, (_, i) => ({
      id: i + 1,
      season_number: i + 1,
      name: `Season ${i + 1}`,
      episode_count: 0,
      poster_path: null,
    }));
  }, [movie, isTV]);

  const selectEpisode = useCallback((nextSeason: number, nextEpisode: number) => {
    setSeason(nextSeason);
    setEpisode(nextEpisode);
  }, []);

  // ── Playback control ────────────────────────────────────────────────────

  /** Anything here changes the loaded stream, so the position tracker resets. */
  const resetKey = guarded
    ? `${provider.id}|${subtitle}|${season}|${episode}|${startAt}|${reloadNonce}`
    : `${provider.id}|${subtitle}|${season}|${episode}`;

  const playback = useEmbedPlayback({
    iframeRef,
    origin: provider.origin,
    resetKey,
    titleKey: `${type}|${tmdbId}|${season}|${episode}`,
    baseline: guarded ? startAt : 0,
    paused: guarded && paused,
  });

  const togglePlay = useCallback(() => {
    setPaused((wasPaused) => {
      if (wasPaused) {
        setReloadNonce((n) => n + 1);
        return false;
      }
      setStartAt(Math.max(0, Math.round(playback.position)));
      return true;
    });
  }, [playback.position]);

  const seekTo = useCallback((seconds: number) => {
    setStartAt(Math.max(0, Math.round(seconds)));
    setPaused(false);
    setReloadNonce((n) => n + 1);
  }, []);

  const seekBy = useCallback((delta: number) => seekTo(playback.position + delta), [seekTo, playback.position]);

  /** Where the next title or source should pick up, when that isn't the beginning. */
  const pickUp = useRef<{ position: number; paused: boolean } | null>(null);

  // A different title, or a different source, starts from the beginning, playing.
  useEffect(() => {
    setStartAt(Math.round(pickUp.current?.position ?? 0));
    setPaused(pickUp.current?.paused ?? false);
    pickUp.current = null;
  }, [tmdbId, season, episode, provider.id]);

  // ── Watch party ─────────────────────────────────────────────────────────

  /** Put this player exactly where a party's host is. */
  const follow = (to: Pick<PartyState, "season" | "episode" | "position" | "paused">) => {
    if (to.season !== season || to.episode !== episode) {
      pickUp.current = { position: to.position, paused: to.paused };
      setSeason(to.season);
      setEpisode(to.episode);
    } else {
      setStartAt(Math.round(to.position));
      setPaused(to.paused);
    }
    setReloadNonce((n) => n + 1);
  };

  const [host, setHost] = useState<{ state: PartyState; heardAt: number } | null>(null);
  const caughtUp = (state: PartyState, heardAt: number) => ({
    ...state,
    position: hostPositionNow(state, heardAt) + (state.paused ? 0 : LOAD_SECONDS),
  });

  /** One value per play, pause, seek or episode change made here. */
  const action = `${season}|${episode}|${startAt}|${paused}|${reloadNonce}`;
  const lastPublished = useRef<string | null>(null);
  const publishNow = () => {
    // Right after an action every player reloads at `startAt`; the rest of the
    // time the player's own position is the truth.
    const acted = lastPublished.current !== null && lastPublished.current !== action;
    lastPublished.current = action;
    const state = { action, season, episode, paused, position: Math.max(0, acted || paused ? startAt : playback.position) };
    party.publish(state);
    if (partyCode) saveHosted(partyCode, state);
  };

  const party = useWatchParty({
    code: partyCode,
    onState: (state) => {
      const heardAt = Date.now();
      setHost({ state, heardAt });
      if (host?.state.action === state.action) return;
      // The first word from the host is joining mid-film; after that both
      // players reload together, so the same start position lines them up.
      follow(host ? state : caughtUp(state, heardAt));
    },
    onAsked: () => publishNow(),
  });
  const hosting = party.isHost;
  const following = !!partyCode && !hosting;

  const latestPublish = useRef(publishNow);
  latestPublish.current = publishNow;
  // An episode change settles over two renders; wait for it, then say it once.
  useEffect(() => {
    if (!hosting) return;
    const t = window.setTimeout(() => latestPublish.current(), 200);
    return () => window.clearTimeout(t);
  }, [hosting, action]);
  useEffect(() => {
    if (!hosting) return;
    const t = window.setInterval(() => latestPublish.current(), HOST_BEAT_MS);
    return () => window.clearInterval(t);
  }, [hosting]);

  const startParty = (name: string) => {
    const code = newPartyCode();
    // Changing source reloads the player; keep the viewer's place through it.
    if (provider.id !== PARTY_PROVIDER_ID) pickUp.current = { position: playback.position, paused: false };
    saveHosted(code, null);
    lastPublished.current = null;
    setStartingParty(false);
    setSearchParams({ party: code }, { replace: true });
    party.join(code, name);
  };

  const joinParty = (name: string) => {
    if (!partyCode) return;
    setHost(null);
    lastPublished.current = null;
    // A host coming back after a reload resumes the film where they left it.
    const left = isHostOf(partyCode) ? loadHosted(partyCode) : null;
    if (left) follow(left);
    party.join(partyCode, name);
  };

  const leaveParty = () => {
    if (provider.id !== providerId) pickUp.current = { position: playback.position, paused };
    party.leave();
    setHost(null);
    setSearchParams({}, { replace: true });
  };

  const drift = following && host && !host.state.paused && !paused
    ? Math.round(hostPositionNow(host.state, host.heardAt) - playback.position)
    : 0;
  /** Fullscreen hides the panel, so new messages show over the video. */
  const lastMessage = party.messages[party.messages.length - 1];
  const [toast, setToast] = useState(false);
  useEffect(() => {
    if (!lastMessage) return;
    setToast(true);
    const t = window.setTimeout(() => setToast(false), 6000);
    return () => window.clearTimeout(t);
  }, [lastMessage]);

  // A new title deserves a fresh attempt at the good path.
  useEffect(() => {
    setNativeUnplayable(null);
  }, [tmdbId, season, episode]);



  const runtime =
    movie && "runtime" in movie && movie.runtime
      ? movie.runtime
      : movie && "episode_run_time" in movie
        ? movie.episode_run_time?.[0]
        : undefined;
  const logoPath = pickLogo(movie?.images?.logos);
  const credit = isTV
    ? (movie && "created_by" in movie ? movie.created_by : undefined)?.map((c) => c.name).slice(0, 2).join(", ")
    : credits?.crew?.filter((c) => c.job === "Director").map((c) => c.name).slice(0, 2).join(", ");

  const facts: [string, ReactNode][] = [];
  if (movie) {
    if (runtime)
      facts.push([
        isTV ? "Episode length" : "Runtime",
        <>
          {formatRuntime(runtime)}
          {!isTV && <span className="text-white/40"> · Ends {endsAt(runtime)}</span>}
        </>,
      ]);
    const lang = languageName(movie.original_language);
    if (lang) facts.push(["Language", lang]);
    if (isTV) {
      if ("number_of_seasons" in movie && movie.number_of_seasons) facts.push(["Seasons", movie.number_of_seasons]);
      if ("number_of_episodes" in movie && movie.number_of_episodes) facts.push(["Episodes", movie.number_of_episodes]);
      const first = formatDate(movie.first_air_date);
      if (first) facts.push(["First aired", first]);
      if (movie.status) facts.push(["Status", movie.status]);
    } else {
      const released = formatDate(movie.release_date);
      if (released) facts.push(["Release date", released]);
      const budget = formatMoney("budget" in movie ? movie.budget : undefined);
      if (budget) facts.push(["Budget", budget]);
      const revenue = formatMoney("revenue" in movie ? movie.revenue : undefined);
      if (revenue) facts.push(["Revenue", revenue]);
    }
  }
  const studios = (movie?.production_companies ?? []).filter((c) => c.logo_path).slice(0, 3);

  return (
    <div className="relative">
      {/* ── Backdrop: the title's art behind everything, fading into the ground ── */}
      {movie?.backdrop_path && (
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[90vh] overflow-hidden">
          <img src={backdrop(movie.backdrop_path)} alt="" className="h-full w-full animate-hero-fade object-cover object-top opacity-60" />
          <div className="absolute inset-0 bg-gradient-to-t from-background via-background/70 to-background/20" />
          <div className="absolute inset-0 bg-gradient-to-r from-background/80 via-transparent to-transparent" />
        </div>
      )}

      <div className="tv-safe relative space-y-10 px-4 pb-6 pt-[var(--nav-h)] md:px-12 lg:px-16">
        {/* ── Player ── */}
        <div className={`mx-auto space-y-3 ${party.joined ? "max-w-[1700px]" : "max-w-[1400px]"}`}>
          <div className={party.joined ? "grid gap-3 lg:grid-cols-[minmax(0,1fr)_21rem]" : undefined}>
            <div className="self-start overflow-hidden rounded-2xl bg-black shadow-2xl shadow-black/60 ring-1 ring-white/10">
              {partyCode && !party.joined ? (
                <div className="flex aspect-video min-h-[15rem] w-full flex-col items-center justify-center gap-4 px-6 text-center">
                  <div className="space-y-1">
                    <p className="text-xl font-semibold text-white">
                      {isHostOf(partyCode) ? "Back to your watch party" : `You're invited to watch ${movie ? title : "together"}`}
                    </p>
                    <p className="text-sm text-white/60">
                      {isHostOf(partyCode) ? "Everyone picks up where you left off." : "The host plays, pauses and skips for everyone."}
                    </p>
                  </div>
                  <PartyNameForm action={isHostOf(partyCode) ? "Rejoin" : "Join party"} onSubmit={joinParty} />
                </div>
              ) : following && !host ? (
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-3">
                  <Loader2 className="h-9 w-9 animate-spin text-white" />
                  <span className="text-sm font-medium text-white/70">Waiting for the host</span>
                </div>
              ) : awaitingBackend ? (
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-3">
                  <Loader2 className="h-9 w-9 animate-spin text-white" />
                  <span className="text-sm font-medium text-white/70">Finding a stream</span>
                </div>
              ) : noBackendStream ? (
                <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 px-6 text-center">
                  <span className="text-lg font-semibold text-white">No stream found</span>
                  <span className="max-w-md text-sm text-white/60">
                    {nativeUnplayable
                      ? `The streaming backend offered sources, but none would play: ${nativeUnplayable}`
                      : streamsError
                        ? describeBackendError(streamsErr)
                        : "The streaming backend returned no sources for this title."}
                  </span>
                </div>
              ) : useNativePlayer && !partyCode ? (
                <NativePlayer
                  sources={playableStreams}
                  subtitles={streams?.subtitles ?? []}
                  title={title}
                  onPrevEpisode={isTV && episode > 1 ? () => selectEpisode(season, episode - 1) : undefined}
                  onNextEpisode={isTV ? () => selectEpisode(season, episode + 1) : undefined}
                  onUnplayable={setNativeUnplayable}
                />
              ) : guarded ? (
                <GuardedEmbedPlayer
                  embedUrl={embedUrl}
                  frameKey={resetKey}
                  liftKey={`${provider.id}|${type}|${tmdbId}|${season}|${episode}`}
                  title={title}
                  iframeRef={iframeRef}
                  provider={provider}
                  playback={playback}
                  paused={paused}
                  fallbackDuration={runtime ? runtime * 60 : undefined}
                  onTogglePlay={togglePlay}
                  onSeekTo={seekTo}
                  onSeekBy={seekBy}
                  onNextEpisode={isTV && !following ? () => selectEpisode(season, episode + 1) : undefined}
                  locked={following}
                  overlay={
                    <div className="pointer-events-none absolute right-4 top-4 z-20 flex flex-col items-end gap-3">
                      <CallTiles party={party} overlay />
                      {toast && lastMessage && (
                        <p className="glass max-w-xs break-words rounded-xl px-4 py-2.5 text-sm text-white">
                          <span className="font-semibold">{lastMessage.from}</span> {lastMessage.text}
                        </p>
                      )}
                    </div>
                  }
                />
              ) : (
                <EmbedPlayer
                  embedUrl={embedUrl}
                  frameKey={resetKey}
                  title={title}
                  iframeRef={iframeRef}
                  provider={provider}
                  playback={playback}
                  onNotResponding={onNotResponding}
                  lastResort={sourcePickedByHand || nextProviderId(provider.id) === null}
                />
              )}
            </div>
            {party.joined && <WatchPartyPanel party={party} inviteUrl={window.location.href} onLeave={leaveParty} />}
          </div>

          {/* ── Watch party: catching up, and starting one ── */}
          {following && host && party.joined && (
            <div className="flex flex-wrap items-center gap-3 text-sm text-white/60">
              <button type="button" onClick={() => follow(caughtUp(host.state, host.heardAt))} className="btn-glass h-10 px-4 text-sm font-medium">
                Sync with host
              </button>
              {Math.abs(drift) > DRIFT_SECONDS && (
                <span>You're about {Math.abs(drift)} seconds {drift > 0 ? "behind" : "ahead"}.</span>
              )}
            </div>
          )}
          {startingParty && !partyCode && (
            <div className="glass flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl p-4">
              <div className="min-w-[14rem] flex-1">
                <p className="font-semibold text-white">Start a watch party</p>
                <p className="text-sm text-white/60">
                  You'll get a link to share. It plays on {getProvider(PARTY_PROVIDER_ID).name}, and you control it for everyone.
                </p>
              </div>
              <PartyNameForm action="Start party" onSubmit={startParty} />
            </div>
          )}

          {/* ── Source and subtitles ── */}
          {/* Embed controls mean nothing in a backend-only build: no embed is ever shown. */}
          {!(backendUrl.length > 0 && backendOnly()) && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Control label="Source">
                <select
                  value={provider.id}
                  onChange={(e) => handleProviderChange(e.target.value)}
                  disabled={!!partyCode}
                  className={selectClass}
                >
                  {VIDEO_PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Control>

              <Control
                label="Subtitles"
                hint={provider.supportsSubtitles ? undefined : "This source doesn't support default subtitles"}
              >
                <select
                  value={subtitle}
                  onChange={(e) => handleSubtitleChange(e.target.value)}
                  disabled={!provider.supportsSubtitles}
                  className={selectClass}
                >
                  {SUBTITLE_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}
                    </option>
                  ))}
                </select>
              </Control>

              {partyAvailable() && !partyCode && (
                <button
                  type="button"
                  aria-expanded={startingParty}
                  onClick={() => setStartingParty((open) => !open)}
                  className="btn-glass h-[42px] px-4 text-sm font-medium"
                >
                  <Users size={16} /> Watch party
                </button>
              )}

              <span className="ml-auto text-sm text-white/45">
                {useNativePlayer ? streams?.sources[0]?.provider?.name ?? "Direct" : provider.name}
                {isTV && ` · S${season} · E${episode}`}
              </span>

              {!provider.supportsSubtitles && (
                <span className="w-full text-xs text-white/45">
                  Use the player's own subtitle menu for this source.
                </span>
              )}
              {!useNativePlayer && provider.reportsPlayback === false && (
                <span className="w-full text-xs text-white/45">
                  {provider.name} doesn't report whether it is playing, so Movway won't switch away from it
                  on its own. If it doesn't start, pick another source above.
                </span>
              )}
            </div>
          )}
        </div>

        {/* ── Title ── */}
        {movie && (
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_21rem]">
            <div className="space-y-5">
              <TitleArt logoPath={logoPath} title={title} className="object-left" />

              {movie.genres?.length ? (
                <p className="flex flex-wrap items-center gap-x-3 text-lg font-medium text-white/90">
                  {movie.genres.map((g, i) => (
                    <span key={g.id} className="flex items-center gap-3">
                      {i > 0 && <span aria-hidden className="h-1 w-1 rounded-full bg-white/40" />}
                      {g.name}
                    </span>
                  ))}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-lg font-medium text-white/90">
                {year && <span>{year}</span>}
                {runtime ? <span>{formatRuntime(runtime)}</span> : null}
                {isTV && "number_of_seasons" in movie && movie.number_of_seasons ? (
                  <span className="tag">{movie.number_of_seasons} {movie.number_of_seasons === 1 ? "season" : "seasons"}</span>
                ) : null}
                {movie.vote_average ? (
                  <span className="flex items-center gap-1.5">
                    <Star size={18} className="fill-acid text-acid" />
                    {movie.vote_average.toFixed(1)}
                  </span>
                ) : null}
                <MyListButton item={{ ...movie, media_type: mediaTypeOf(movie) }} className="h-10 w-10 min-w-0" />
              </div>

              {credit && (
                <p className="text-[17px] text-white/90">
                  <span className="text-white/45">{isTV ? "Created by" : "Director"}:</span> {credit}
                </p>
              )}

              <Overview text={movie.overview} />
            </div>

            {facts.length > 0 && (
              <aside className="space-y-6 self-start">
                <dl className="glass overflow-hidden rounded-xl text-sm">
                  {facts.map(([label, value], i) => (
                    <div key={label} className={`flex items-center justify-between gap-4 px-4 py-3 ${i ? "border-t border-white/[0.06]" : ""}`}>
                      <dt className="text-white/50">{label}</dt>
                      <dd className="text-right font-medium text-white">{value}</dd>
                    </div>
                  ))}
                </dl>
                {/* Studio marks, white on the ground. Some logos ship with an
                    opaque white background; inverted and screened, that
                    background turns black and drops out instead of leaving a
                    grey slab. */}
                {studios.length > 0 && (
                  <div className="flex items-center justify-around gap-6 px-2">
                    {studios.map((c) => (
                      <img
                        key={c.id}
                        src={img(c.logo_path, "w185")}
                        alt={c.name}
                        title={c.name}
                        className="max-h-9 max-w-[7rem] object-contain opacity-80 mix-blend-screen contrast-125 grayscale invert"
                        loading="lazy"
                      />
                    ))}
                  </div>
                )}
              </aside>
            )}
          </div>
        )}

        {/* ── Episodes ── */}
        {isTV && !following && seasons.length > 0 && (
          <EpisodePicker
            tmdbId={tmdbId}
            seasons={seasons}
            season={season}
            episode={episode}
            showSeasons={!isAnime}
            onSelect={selectEpisode}
          />
        )}

        {/* ── Cast ── */}
        {cast.length > 0 && (
          <section className="space-y-5">
            <h2 className="text-2xl font-bold text-white">Cast</h2>
            <div className="scrollbar-hide -mx-4 flex gap-5 overflow-x-auto px-4 pb-2 md:-mx-0 md:px-0">
              {cast.map((member) => (
                <div key={member.id} className="w-[7.5rem] shrink-0 text-center">
                  {member.profile_path ? (
                    <img
                      src={img(member.profile_path, "w185")}
                      alt=""
                      className="mx-auto aspect-square w-full rounded-full object-cover shadow-lg shadow-black/40 ring-1 ring-white/10"
                      loading="lazy"
                    />
                  ) : (
                    <div className="mx-auto flex aspect-square w-full items-center justify-center rounded-full bg-card text-2xl font-semibold text-white/50">
                      {member.name.charAt(0)}
                    </div>
                  )}
                  <p className="mt-3 line-clamp-2 text-sm font-semibold text-white">{member.name}</p>
                  {member.character && (
                    <p className="mt-0.5 line-clamp-2 text-xs text-white/50">{member.character}</p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

/** Overview clamped to three lines, with "Read more" when it runs longer. */
function Overview({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const long = text.length > 240;
  return (
    <div className="max-w-[44rem]">
      <p className={`text-[17px] leading-7 text-white/80 ${open || !long ? "" : "line-clamp-3"}`}>{text}</p>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="mt-1.5 rounded text-sm font-semibold text-white/60 hover:text-white focus-visible:text-white"
        >
          {open ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}
