import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import {
  normaliseBackendUrl,
  backendOnly,
  describeBackendError,
  OmssError,
  loadBackendUrl,
  saveBackendUrl,
  resolveUrl,
  rankSources,
  isReachableFromPackagedApp,
  movieSourcesUrl,
  episodeSourcesUrl,
  fetchMovieSources,
  type OmssSource,
} from "@/lib/omss";

const src = (o: Partial<OmssSource>): OmssSource => ({
  url: "/v1/proxy?data=x",
  type: "hls",
  quality: "1080p",
  ...o,
});

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("backend address", () => {
  it("tidies what the viewer types", () => {
    expect(normaliseBackendUrl("  http://nas.local:3000/  ")).toBe("http://nas.local:3000");
    expect(normaliseBackendUrl("https://cine.example.com///")).toBe("https://cine.example.com");
  });

  it("assumes http for a bare host, since these run on a home network", () => {
    expect(normaliseBackendUrl("192.168.1.10:3000")).toBe("http://192.168.1.10:3000");
  });

  it("treats an empty setting as no backend at all", () => {
    expect(normaliseBackendUrl("   ")).toBe("");
    expect(loadBackendUrl()).toBe("");
  });

  it("round-trips through storage, and clearing removes it", () => {
    saveBackendUrl("nas.local:3000/");
    expect(loadBackendUrl()).toBe("http://nas.local:3000");
    saveBackendUrl("");
    expect(loadBackendUrl()).toBe("");
  });
  it("falls back to the address the build ships with", () => {
    vi.stubEnv("VITE_STREAMING_BACKEND_URL", "https://cine.example.com/");
    try {
      expect(loadBackendUrl()).toBe("https://cine.example.com");
      // A device's own setting still wins over the build's default.
      saveBackendUrl("https://home.example.net");
      expect(loadBackendUrl()).toBe("https://home.example.net");
      // Clearing it returns to the default rather than to no backend.
      saveBackendUrl("");
      expect(loadBackendUrl()).toBe("https://cine.example.com");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("resolving proxy paths", () => {
  it("puts the backend back in front of a relative path", () => {
    expect(resolveUrl("http://nas.local:3000", "/v1/proxy?data=abc")).toBe(
      "http://nas.local:3000/v1/proxy?data=abc"
    );
  });

  it("leaves an absolute url alone", () => {
    const abs = "https://cdn.example.com/stream.m3u8";
    expect(resolveUrl("http://nas.local:3000", abs)).toBe(abs);
  });
});

describe("choosing a source", () => {
  it("prefers hls, which is what hls.js can actually play", () => {
    const ranked = rankSources([src({ type: "mkv" }), src({ type: "hls" })]);
    expect(ranked[0].type).toBe("hls");
  });

  it("prefers the highest resolution within a type", () => {
    const ranked = rankSources([
      src({ quality: "480p" }),
      src({ quality: "1080p" }),
      src({ quality: "720p" }),
    ]);
    expect(ranked.map((s) => s.quality)).toEqual(["1080p", "720p", "480p"]);
  });

  it("does not choke on a quality it cannot read", () => {
    const ranked = rankSources([src({ quality: "unknown" }), src({ quality: "720p" })]);
    expect(ranked[0].quality).toBe("720p");
  });
});

describe("endpoints", () => {
  it("builds the documented paths", () => {
    expect(movieSourcesUrl("http://nas.local:3000", 603)).toBe(
      "http://nas.local:3000/v1/movies/603"
    );
    expect(episodeSourcesUrl("http://nas.local:3000", 1399, 2, 5)).toBe(
      "http://nas.local:3000/v1/tv/1399/seasons/2/episodes/5"
    );
  });
});

describe("fetching sources", () => {
  it("returns absolute urls ready to hand to the player", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          responseId: "abc",
          sources: [{ url: "/v1/proxy?data=one", type: "hls", quality: "1080p" }],
          subtitles: [{ url: "/v1/proxy?data=sub", label: "English", format: "vtt" }],
        }),
      })
    );

    const out = await fetchMovieSources("http://nas.local:3000", 603);

    expect(out.sources[0].url).toBe("http://nas.local:3000/v1/proxy?data=one");
    expect(out.subtitles[0].url).toBe("http://nas.local:3000/v1/proxy?data=sub");
  });

  it("surfaces a backend error rather than pretending there are no sources", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 502 }));
    await expect(fetchMovieSources("http://nas.local:3000", 603)).rejects.toThrow("OMSS 502");
  });

  it("tolerates a response with nothing in it", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
    const out = await fetchMovieSources("http://nas.local:3000", 603);
    expect(out.sources).toEqual([]);
    expect(out.subtitles).toEqual([]);
  });
});

describe("addresses the packaged app can actually reach", () => {
  it("accepts https", () => {
    expect(isReachableFromPackagedApp("https://cinepro-core.onrender.com")).toBe(true);
  });

  it("rejects a plain http host, which the TV build blocks as mixed content", () => {
    // The app serves itself from https://localhost with mixed content off, so
    // this fails before a request is made — and works fine in a desktop
    // browser, which is how it stays hidden during development.
    expect(isReachableFromPackagedApp("http://192.168.1.10:3000")).toBe(false);
    expect(isReachableFromPackagedApp("192.168.1.10:3000")).toBe(false);
  });

  it("allows http on localhost, where the platform makes an exception", () => {
    expect(isReachableFromPackagedApp("http://localhost:3000")).toBe(true);
    expect(isReachableFromPackagedApp("http://127.0.0.1:3000")).toBe(true);
  });

  it("treats no address as nothing to reach", () => {
    expect(isReachableFromPackagedApp("")).toBe(false);
  });
});

describe("backend-only builds", () => {
  it("keep the embed fallback unless the flag is exactly true", () => {
    expect(backendOnly()).toBe(false);
    vi.stubEnv("VITE_STREAMING_BACKEND_ONLY", "yes");
    expect(backendOnly()).toBe(false);
    vi.stubEnv("VITE_STREAMING_BACKEND_ONLY", "TRUE");
    expect(backendOnly()).toBe(true);
    vi.unstubAllEnvs();
  });
});

describe("describing a backend's refusal", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads CinePro's no-sources reply instead of blaming TMDB", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "NO_SOURCES_AVAILABLE",
              message: "No streaming sources found for TMDB ID: 27205",
              details: { providersChecked: 14, allProvidersFailed: true },
            },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } }
        )
      )
    );
    const error = await fetchMovieSources("https://cine.example.com", 27205).catch((e) => e);
    expect(error).toBeInstanceOf(OmssError);
    expect(describeBackendError(error)).toBe(
      "The streaming backend found no sources for this title after checking 14 providers."
    );
    expect(describeBackendError(error)).not.toMatch(/TMDB/);
  });

  it("names other refusals by their code, or by status when the body is not JSON", () => {
    expect(describeBackendError(new OmssError(500, "INTERNAL", null, "boom"))).toBe(
      "The streaming backend refused the request (INTERNAL): boom"
    );
    expect(describeBackendError(new OmssError(502, null, null, "OMSS 502"))).toBe(
      "The streaming backend refused the request (HTTP 502): OMSS 502"
    );
  });

  it("calls an unreachable backend unreachable", () => {
    expect(describeBackendError(new TypeError("Failed to fetch"))).toMatch(/could not be reached/);
  });
});
