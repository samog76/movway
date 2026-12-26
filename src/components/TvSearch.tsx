import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Delete, Keyboard, Search, Space, X } from "lucide-react";
import { getTrending, type Movie } from "@/lib/tmdb";
import { PosterCard } from "@/components/ContentRow";

const LETTERS = [..."abcdefghijklmnopqrstuvwxyz1234567890"];

const KEY =
  "flex h-10 items-center justify-center rounded-lg text-[17px] font-medium uppercase text-white/85 focus-visible:bg-white focus-visible:text-black focus-visible:outline-none";

/**
 * Searching with a remote: letters on the left, results beside them that fill
 * in with every press. The system keyboard covers half the screen and hides
 * what it is finding, so it is one key here rather than the way in.
 */
export default function TvSearch({
  query,
  onChange,
  active,
  loading,
  results,
}: {
  query: string;
  onChange: (value: string) => void;
  /** Whether there is enough typed to look for. */
  active: boolean;
  loading: boolean;
  results: Movie[];
}) {
  const field = useRef<HTMLInputElement>(null);
  const { data: trending } = useQuery({ queryKey: ["trending"], queryFn: getTrending });
  const popular = (trending?.results ?? []).filter(
    (m) => m.poster_path && (m.media_type === "movie" || m.media_type === "tv")
  );
  const shown = active ? results : popular;
  const heading = !active ? "Popular now" : loading ? "Searching…" : results.length ? "Results" : `Nothing matches “${query}”`;

  return (
    <div className="flex items-start gap-10">
      <div data-tv-pin="top" className="sticky top-8 w-[17.5rem] shrink-0">
        <h1 className="sr-only">Search</h1>
        <label className="flex h-12 items-center gap-3 rounded-full bg-white/10 px-5 focus-within:ring-2 focus-within:ring-white">
          <Search size={18} className="shrink-0 text-white/60" />
          <input
            ref={field}
            type="text"
            value={query}
            tabIndex={-1}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Search"
            aria-label="Search"
            className="min-w-0 flex-1 bg-transparent text-[17px] text-white placeholder:text-white/40 focus:outline-none"
          />
        </label>

        <div data-tv-grid="keys" className="mt-4 grid grid-cols-6 gap-1">
          {LETTERS.map((letter) => (
            <button
              key={letter}
              type="button"
              data-tv-autofocus={letter === "a" ? "" : undefined}
              onClick={() => onChange(query + letter)}
              className={KEY}
            >
              {letter}
            </button>
          ))}
          <button type="button" aria-label="Space" onClick={() => onChange(`${query} `)} className={`${KEY} col-span-2`}>
            <Space size={20} />
          </button>
          <button type="button" aria-label="Delete" onClick={() => onChange(query.slice(0, -1))} className={`${KEY} col-span-2`}>
            <Delete size={20} />
          </button>
          <button type="button" aria-label="Clear" onClick={() => onChange("")} className={KEY}>
            <X size={20} />
          </button>
          <button type="button" aria-label="Keyboard" onClick={() => field.current?.focus()} className={KEY}>
            <Keyboard size={20} />
          </button>
        </div>
      </div>

      <div className="min-w-0 flex-1">
        <h2 className="flex h-12 items-center truncate text-xl font-semibold text-white">{heading}</h2>
        <div data-tv-grid={active ? `results-${query}` : "popular"} className="mt-3 grid grid-cols-4 gap-x-4 gap-y-5">
          {shown.map((item) => (
            <PosterCard key={`${item.media_type}-${item.id}`} item={item} />
          ))}
        </div>
      </div>
    </div>
  );
}
