import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Captions, Loader2, Play, Plus, RotateCcw, Server, Star } from "lucide-react";
import {
  backdrop,
  getMovieCredits,
  getMovieDetails,
  getTVCredits,
  getTVDetails,
  getTVSeason,
  img,
  pickLogo,
  type Episode,
  type MovieDetails,
  type SeasonDetails,
  type SeasonSummary,
  type TVDetails,
} from "@/lib/tmdb";
import {
  SUBTITLE_LANGUAGES,
  VIDEO_PROVIDERS,
  getProvider,
  loadProviderId,
  loadSubtitle,
  saveProviderId,
  saveSubtitle,
} from "@/lib/providers";
import {
  findWatchEntry,
  upsertWatchEntry,
  watchedShare,
  type WatchEntry,
  type WatchTitle,
} from "@/lib/continueWatching";
import { fetchEpisodeSources, fetchMovieSources, loadBackendUrl, type OmssSources } from "@/lib/omss";
import { isNativePlayer, partAfter, playOnTv, sourceUrl, type TvPart } from "@/lib/tvPlayer";
import { isInMyList, toggleMyList } from "@/lib/myList";
import { useMyList } from "@/hooks/useMyList";
import { registerBackInterceptor } from "@/lib/backHandler";
import { TitleArt } from "@/components/HeroSection";
import FaultReport from "@/components/FaultReport";
import TvPicker from "@/components/TvPicker";
import TvSlide from "@/components/TvSlide";

const duration = (minutes: number) =>
  minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;

const hasAired = (ep: Episode) => !ep.air_date || new Date(ep.air_date) <= new Date();

const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Anything less is an accidental press, not a place to come back to. */
const WORTH_RESUMING = 30;

const partOf = (ep: Episode): TvPart => ({
  season: ep.season_number,
  episode: ep.episode_number,
  label: `S${ep.season_number} E${ep.episode_number} · ${ep.name || `Episode ${ep.episode_number}`}`,
  note: ep.runtime ? `${ep.runtime} min` : undefined,
});

/** Specials come after the numbered seasons; empty ones TMDB lists are left out. */
function seasonsOf(show: TVDetails): SeasonSummary[] {
  const listed = (show.seasons ?? []).filter((s) => s.episode_count > 0);
  if (listed.length) {
    return [...listed].sort((a, b) => (a.season_number || Infinity) - (b.season_number || Infinity));
  }
  return Array.from({ length: show.number_of_seasons || 1 }, (_, i) => ({
    id: i + 1,
    season_number: i + 1,
    name: `Season ${i + 1}`,
    episode_count: 0,
    poster_path: null,
  }));
}

/** A label with a value, as one pill that opens a list. */
const pill = "btn-glass h-11 px-5 text-[15px] font-medium";

export default function TvTitlePage() {
  const { type, id } = useParams<{ type: string; id: string }>();
  const tmdbId = Number(id);
  const isSeries = type !== "movie";
  const mediaType = isSeries ? "tv" : "movie";
  const client = useQueryClient();

  const { data: details, error: fault } = useQuery<MovieDetails | TVDetails>({
    queryKey: ["details", type, tmdbId],
    queryFn: () => (isSeries ? getTVDetails(tmdbId) : getMovieDetails(tmdbId)),
  });
  const { data: credits } = useQuery({
    queryKey: ["credits", type, tmdbId],
    queryFn: () => (isSeries ? getTVCredits(tmdbId) : getMovieCredits(tmdbId)),
  });

  const [saved, setSaved] = useState<WatchEntry | undefined>(() => findWatchEntry(tmdbId, mediaType));
  const [season, setSeason] = useState(saved?.season ?? 1);
  const [providerId, setProviderId] = useState(() => loadProviderId());
  const [providerChosen, setProviderChosen] = useState(false);
  const [subtitle, setSubtitle] = useState(() => loadSubtitle());
  const [picking, setPicking] = useState<"source" | "subtitles" | null>(null);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [frame, setFrame] = useState<{ url: string; sandbox?: string } | null>(null);
  const [backend] = useState(() => loadBackendUrl());
  useMyList(); // re-render when the list changes

  const seasons = useMemo(
    () => (details && isSeries ? seasonsOf(details as TVDetails) : []),
    [details, isSeries]
  );
  const seasonQuery = (n: number) => ({
    queryKey: ["season", tmdbId, n],
    queryFn: () => getTVSeason(tmdbId, n),
    staleTime: 60 * 60 * 1000,
  });
  const { data: shown, isLoading: loadingSeason } = useQuery<SeasonDetails>({
    ...seasonQuery(season),
    enabled: isSeries && Number.isFinite(tmdbId),
  });

  /** Passing over a season shows it, once the remote has rested there a moment. */
  const resting = useRef(0);
  useEffect(() => () => window.clearTimeout(resting.current), []);
  const restOnSeason = (n: number) => {
    window.clearTimeout(resting.current);
    resting.current = window.setTimeout(() => setSeason(n), 220);
  };

  const title = details?.title || details?.name || "";

  // ── Playing ─────────────────────────────────────────────────────────────

  /** Where this goes when Play is pressed: where it was left, or the beginning. */
  const start = isSeries ? { season: saved?.season ?? seasons[0]?.season_number ?? 1, episode: saved?.episode ?? 1 } : undefined;
  const position = saved?.position ?? 0;
  const resuming = position > WORTH_RESUMING;

  const entryFor = (part: TvPart): WatchTitle => ({
    id: tmdbId,
    title: details?.title,
    name: details?.name,
    overview: details?.overview ?? "",
    poster_path: details?.poster_path ?? null,
    backdrop_path: details?.backdrop_path ?? null,
    vote_average: details?.vote_average ?? 0,
    media_type: mediaType,
    release_date: details?.release_date,
    first_air_date: details?.first_air_date,
    ...(part.season !== undefined ? { season: part.season, episode: part.episode } : {}),
  });

  /** The season being played and the one after it, so one leads into the other. */
  const queueFrom = async (from: { season: number; episode: number }): Promise<TvPart[]> => {
    const at = seasons.findIndex((s) => s.season_number === from.season);
    const following = at >= 0 && from.season !== 0 ? seasons[at + 1] : undefined;
    const [current, after] = await Promise.all([
      client.fetchQuery(seasonQuery(from.season)).catch(() => null),
      following && following.season_number !== 0
        ? client.fetchQuery(seasonQuery(following.season_number)).catch(() => null)
        : null,
    ]);
    const parts = [...(current?.episodes ?? []), ...(after?.episodes ?? [])].filter(hasAired).map(partOf);
    // TMDB may not have answered, or not list what was asked for. Play it anyway.
    return parts.some((p) => p.season === from.season && p.episode === from.episode)
      ? parts
      : [{ ...from, label: `S${from.season} E${from.episode}` }];
  };

  const play = async (from: { season: number; episode: number } | undefined, at: number) => {
    if (!details || opening) return;
    setOpening(true);
    setProblem(null);
    try {
      const parts: TvPart[] = from ? await queueFrom(from) : [{ label: "" }];
      const index = from ? parts.findIndex((p) => p.season === from.season && p.episode === from.episode) : 0;

      if (!isNativePlayer()) {
        upsertWatchEntry(entryFor(parts[index]));
        const provider = getProvider(providerId);
        setFrame({ url: sourceUrl(provider, tmdbId, parts[index], subtitle), sandbox: provider.sandbox });
        return;
      }

      const streams: OmssSources | undefined = backend
        ? await (from
            ? fetchEpisodeSources(backend, tmdbId, from.season, from.episode)
            : fetchMovieSources(backend, tmdbId)
          ).catch(() => undefined)
        : undefined;

      const result = await playOnTv({
        entry: entryFor(parts[index]),
        title,
        art: backdrop(details.backdrop_path, true),
        parts,
        index,
        position: at,
        providerId,
        providerChosen,
        subtitle,
        streams,
      });

      // A source picked in the player is the one they want from now on.
      if (result.sourceChosen && result.source) {
        saveProviderId(result.source);
        setProviderId(result.source);
      }
      const left = findWatchEntry(tmdbId, mediaType);
      setSaved(left);
      if (left?.season !== undefined) setSeason(left.season);

      const next = result.finished && streams?.sources.length ? partAfter(parts, result.index ?? index) : undefined;
      if (next) {
        setOpening(false);
        window.setTimeout(() => void playRef.current(next, 0), 0);
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setOpening(false);
    }
  };
  const playRef = useRef(play);
  playRef.current = play;

  /** Pressed before the title had loaded; it starts as soon as it has. */
  const [eager, setEager] = useState(false);
  useEffect(() => {
    if (!eager || !details) return;
    setEager(false);
    void playRef.current(start, resuming ? position : 0);
    // Only the title arriving starts it, never a change of place afterwards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eager, details]);

  // ── What it says ────────────────────────────────────────────────────────

  const runtime =
    details && "runtime" in details && details.runtime
      ? details.runtime
      : details && "episode_run_time" in details
        ? details.episode_run_time?.[0]
        : undefined;
  const year = (details?.release_date || details?.first_air_date || "").slice(0, 4);
  const seasonCount = isSeries && details ? (details as TVDetails).number_of_seasons : 0;
  const facts = [
    year,
    runtime ? duration(runtime) : "",
    seasonCount ? `${seasonCount} ${seasonCount === 1 ? "season" : "seasons"}` : "",
    details?.genres?.slice(0, 2).map((g) => g.name).join(", ") ?? "",
  ].filter(Boolean);
  const left = saved?.duration ? Math.max(1, Math.round((saved.duration - position) / 60)) : 0;
  const listed = isInMyList(tmdbId, mediaType);
  const where = start ? ` S${start.season} E${start.episode}` : "";
  const provider = getProvider(providerId);
  const cast = credits?.cast?.slice(0, 12) ?? [];

  return (
    <div className="relative">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-screen overflow-hidden">
        {details?.backdrop_path && (
          <img
            src={backdrop(details.backdrop_path, true)}
            alt=""
            className="absolute right-0 top-0 h-full w-[84%] animate-hero-fade object-cover object-top"
          />
        )}
        <div className="absolute inset-y-0 left-0 w-[78%] bg-gradient-to-r from-background from-25% via-background/70 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-[70%] bg-gradient-to-t from-background via-background/60 to-transparent" />
        <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/50 to-transparent" />
      </div>

      {/* ── The title ── */}
      <section
        data-tv-pin="top"
        className={`tv-safe relative flex flex-col justify-end ${isSeries ? "h-[74vh]" : "h-[84vh]"}`}
      >
        {fault ? (
          <FaultReport title="This title couldn't be loaded" error={fault} />
        ) : !details ? (
          <div className="mb-24 h-16 w-72 animate-pulse rounded-lg bg-white/10" />
        ) : (
          <>
            <TitleArt logoPath={pickLogo(details.images?.logos)} title={title} className="tv-title self-start object-left" />
            <div className="mt-4 flex items-center gap-3 text-[15px] font-medium text-white/85">
              {details.vote_average ? (
                <span className="flex items-center gap-1.5">
                  <Star size={16} className="fill-acid text-acid" />
                  {details.vote_average.toFixed(1)}
                </span>
              ) : null}
              {facts.map((fact) => (
                <span key={fact} className="flex items-center gap-3">
                  <span aria-hidden className="h-1 w-1 rounded-full bg-white/40" />
                  {fact}
                </span>
              ))}
            </div>
            <p className="mt-3 line-clamp-3 max-w-[34rem] text-[15px] leading-6 text-white/80">{details.overview}</p>
          </>
        )}

        <div data-tv-row="actions" className="mt-5 flex items-center gap-3">
          <button
            type="button"
            data-tv-autofocus
            onClick={() => (details ? void play(start, resuming ? position : 0) : setEager(true))}
            className="btn-play h-11 shrink-0 px-6 text-[15px]"
          >
            {eager || opening ? <Loader2 size={18} className="animate-spin" /> : <Play size={18} fill="currentColor" />}
            {resuming ? "Resume" : "Play"}
            {where}
          </button>
          {resuming && (
            <button type="button" onClick={() => void play(start, 0)} className={`${pill} shrink-0`}>
              <RotateCcw size={17} /> Start over
            </button>
          )}
          <button type="button" onClick={() => setPicking("source")} className={`${pill} shrink-0`}>
            <Server size={17} /> {provider.name}
          </button>
          <button type="button" onClick={() => setPicking("subtitles")} className={`${pill} shrink-0`}>
            <Captions size={18} />
            {SUBTITLE_LANGUAGES.find((l) => l.code === subtitle && l.code)?.label ?? "Subtitles"}
          </button>
          <button
            type="button"
            disabled={!details}
            aria-label={listed ? "Remove from My List" : "Add to My List"}
            aria-pressed={listed}
            onClick={() => details && toggleMyList({ ...details, media_type: mediaType })}
            className={`${pill} shrink-0`}
          >
            {listed ? <Check size={18} /> : <Plus size={18} />} My List
          </button>
        </div>

        {/* Always there, so nothing shifts when it has something to say. */}
        <div className="flex h-9 items-center gap-3 text-[13px] text-white/60">
          {problem ? (
            <span className="text-red-300">{problem}</span>
          ) : resuming ? (
            <>
              <span className="h-1 w-40 overflow-hidden rounded-full bg-white/20">
                <span className="block h-full bg-white" style={{ width: `${(watchedShare(saved) ?? 0) * 100}%` }} />
              </span>
              {left ? `${duration(left)} left` : ""}
            </>
          ) : null}
        </div>
      </section>

      {/* ── Episodes ── */}
      {isSeries && details && (
        <section data-tv-pin="section" className="relative">
          {seasons.length > 1 ? (
            <div data-tv-row="seasons" role="tablist" className="tv-safe scrollbar-hide flex gap-2 overflow-x-auto py-2">
              <TvSlide>
                {seasons.map((s) => (
                  <button
                    key={s.season_number}
                    type="button"
                    role="tab"
                    aria-selected={s.season_number === season}
                    onFocus={() => restOnSeason(s.season_number)}
                    onClick={() => setSeason(s.season_number)}
                    className={`h-9 shrink-0 rounded-full px-4 text-sm font-medium focus-visible:bg-white focus-visible:text-black ${
                      s.season_number === season ? "bg-white/20 text-white" : "text-white/60"
                    }`}
                  >
                    {s.season_number === 0 ? "Specials" : `Season ${s.season_number}`}
                  </button>
                ))}
              </TvSlide>
            </div>
          ) : (
            <h2 className="tv-safe pb-1 text-xl font-semibold text-white">Episodes</h2>
          )}

          <div key={season} data-tv-row={`episodes-${season}`} className="tv-safe tv-rail scrollbar-hide flex overflow-x-auto">
            <TvSlide>
              {loadingSeason
                ? Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="aspect-video w-[13.5rem] shrink-0 animate-pulse rounded-lg bg-card" />
                  ))
                : shown?.episodes.map((ep) => {
                    const here = saved?.season === ep.season_number && saved.episode === ep.episode_number;
                    const aired = hasAired(ep);
                    return (
                      <div key={ep.id} className="w-[13.5rem] shrink-0">
                        <button
                          type="button"
                          disabled={!aired}
                          aria-current={here}
                          aria-label={`Episode ${ep.episode_number}, ${ep.name}`}
                          onClick={() =>
                            void play(
                              { season: ep.season_number, episode: ep.episode_number },
                              here && resuming ? position : 0
                            )
                          }
                          className="relative block aspect-video w-full overflow-hidden rounded-lg bg-card transition-transform focus-visible:scale-[1.04] disabled:opacity-45"
                        >
                          {ep.still_path && (
                            <img src={img(ep.still_path, "w300")} alt="" decoding="async" className="h-full w-full object-cover" />
                          )}
                          {here && watchedShare(saved) ? (
                            <span className="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-white/30">
                              <span className="block h-full bg-white" style={{ width: `${(watchedShare(saved) ?? 0) * 100}%` }} />
                            </span>
                          ) : null}
                        </button>
                        <p className="mt-2.5 truncate text-[14px] font-semibold text-white">
                          {ep.episode_number}. {ep.name || `Episode ${ep.episode_number}`}
                        </p>
                        <p className="mt-0.5 text-[12px] text-white/50">
                          {!aired && ep.air_date ? `Airs ${shortDate(ep.air_date)}` : ep.runtime ? `${ep.runtime} min` : "\u00a0"}
                        </p>
                      </div>
                    );
                  })}
            </TvSlide>
          </div>
        </section>
      )}

      {/* ── Cast ── */}
      {cast.length > 0 && (
        <section data-tv-pin="section" className={`relative ${isSeries ? "mt-9" : ""}`}>
          <h2 className="tv-safe pb-1 text-xl font-semibold text-white">Cast</h2>
          <div data-tv-row="cast" className="tv-safe tv-rail scrollbar-hide flex overflow-x-auto">
            <TvSlide>
              {cast.map((member) => (
                <div key={member.id} className="w-[6.6rem] shrink-0 text-center">
                  <div
                    tabIndex={0}
                    role="img"
                    aria-label={`${member.name}, ${member.character}`}
                    className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-full bg-card text-2xl font-semibold text-white/50"
                  >
                    {member.profile_path ? (
                      <img src={img(member.profile_path, "w185")} alt="" decoding="async" className="h-full w-full object-cover" />
                    ) : (
                      member.name.charAt(0)
                    )}
                  </div>
                  <p className="mt-2.5 truncate text-[13px] font-semibold text-white">{member.name}</p>
                  <p className="mt-0.5 truncate text-[12px] text-white/50">{member.character || "\u00a0"}</p>
                </div>
              ))}
            </TvSlide>
          </div>
        </section>
      )}

      {picking === "source" && (
        <TvPicker
          title="Source"
          value={provider.id}
          options={VIDEO_PROVIDERS.map((p) => ({ value: p.id, label: p.name }))}
          onPick={(value) => {
            setProviderId(value);
            saveProviderId(value);
            setProviderChosen(true);
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
      {picking === "subtitles" && (
        <TvPicker
          title="Subtitles"
          value={subtitle}
          options={SUBTITLE_LANGUAGES.map((l) => ({
            value: l.code,
            label: l.code ? l.label : "Leave to the source",
          }))}
          onPick={(value) => {
            setSubtitle(value);
            saveSubtitle(value);
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
      {frame && <FrameStandIn {...frame} title={title} onClose={() => setFrame(null)} />}
    </div>
  );
}

/** Where there is no Android player to open: the source's page, filling the screen. */
function FrameStandIn({
  url,
  sandbox,
  title,
  onClose,
}: {
  url: string;
  sandbox?: string;
  title: string;
  onClose: () => void;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const leave = () => {
      close.current();
      return true;
    };
    const release = registerBackInterceptor(leave);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && leave();
    window.addEventListener("keydown", onKey);
    return () => {
      release();
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-[70] bg-black">
      <iframe
        src={url}
        title={title}
        sandbox={sandbox}
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
        referrerPolicy="origin"
        className="h-full w-full border-0"
      />
    </div>,
    document.body
  );
}
