import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownToLine, CheckCircle2, Loader2, RefreshCw, ShieldAlert, XCircle } from "lucide-react";
import {
  DEFAULT_MANIFEST_URL,
  Updater,
  bundledVersion,
  describeUpdateFault,
  fetchManifest,
  isNative,
  isNewer,
  loadManifestUrl,
  saveManifestUrl,
  type InstalledVersion,
  type PermissionScreen,
  type UpdateManifest,
} from "@/lib/updater";

type State =
  | { at: "checking" }
  | { at: "current" }
  | { at: "unreachable"; reason: string }
  | { at: "available"; manifest: UpdateManifest }
  | { at: "blocked"; manifest: UpdateManifest; asked?: PermissionScreen }
  | { at: "downloading"; manifest: UpdateManifest; percent: number }
  | { at: "installing"; manifest: UpdateManifest }
  | { at: "failed"; manifest: UpdateManifest; reason: string; retry: boolean };

const megabytes = (bytes?: number) => (bytes ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : null);

/** Said early: the app going away without a word looks like a crash. */
const WHAT_HAPPENS = "Movway closes when the update goes in. Open it again from your TV's home screen.";

/** How to find the switch, by which screen this TV opened. */
const DIRECTIONS: Record<PermissionScreen, string> = {
  none: "",
  switch: "Turn on the switch beside Movway, then press Back.",
  app: "On the app's screen, open “Install unknown apps”, turn it on, then press Back.",
  settings:
    "In Settings, open Apps, then Security & restrictions, then Unknown sources. Turn on Movway and press Back.",
};

/** The TV's own browser engine. How the player reaches a source's video depends on its age. */
const webView = isNative() ? navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] : undefined;

/**
 * Updating from inside the app.
 *
 * There is one main button, always in the same place, and it always says what
 * pressing it will do. The steps behind it change (check, allow, download,
 * install) but the button is never taken away: on a TV, removing the control
 * the remote is resting on makes the next press do nothing, or land elsewhere.
 */
export default function UpdatePanel() {
  const [installed, setInstalled] = useState<InstalledVersion>(() => bundledVersion());
  const [state, setState] = useState<State>({ at: "checking" });
  const [source, setSource] = useState(() => loadManifestUrl());
  const [sourceSaved, setSourceSaved] = useState(false);

  const check = useCallback(async (): Promise<void> => {
    setState({ at: "checking" });
    try {
      const [manifest, current] = await Promise.all([
        fetchManifest(),
        // The package is the authority on what is installed; the bundle guesses.
        isNative() ? Updater.currentVersion().catch(() => bundledVersion()) : bundledVersion(),
      ]);
      setInstalled(current);
      setState(isNewer(manifest, current) ? { at: "available", manifest } : { at: "current" });
    } catch (error) {
      setState({ at: "unreachable", reason: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  // Opening this screen is as clear a request to look as pressing the button.
  useEffect(() => {
    void check();
  }, [check]);

  /** Everything from here to the installer, in one press. */
  const update = useCallback(async (manifest: UpdateManifest) => {
    try {
      if (!(await Updater.canInstall()).granted) {
        const answer = await Updater.requestInstallPermission();
        if (!answer.granted) {
          setState({ at: "blocked", manifest, asked: answer.where });
          return;
        }
      }
      setState({ at: "downloading", manifest, percent: -1 });
      const listener = await Updater.addListener("progress", (p) =>
        setState((prev) => (prev.at === "downloading" ? { ...prev, percent: p.percent } : prev))
      );
      try {
        await Updater.download({ url: manifest.apk, sha256: manifest.sha256 });
      } finally {
        void listener.remove();
      }
      setState({ at: "installing", manifest });
      await Updater.install();
    } catch (error) {
      setState({ at: "failed", manifest, ...describeUpdateFault(error) });
    }
  }, []);

  const saveSource = () => {
    saveManifestUrl(source);
    setSource(loadManifestUrl());
    setSourceSaved(true);
    window.setTimeout(() => setSourceSaved(false), 2500);
    void check();
  };

  const busy = state.at === "checking" || state.at === "downloading" || state.at === "installing";
  const size = "manifest" in state ? megabytes(state.manifest.size) : null;

  const label = {
    checking: "Checking…",
    current: "Check again",
    unreachable: "Check again",
    available: "manifest" in state ? `Update to ${state.manifest.version}` : "",
    blocked: "Allow and update",
    downloading: "percent" in state && state.percent >= 0 ? `Downloading ${state.percent}%` : "Downloading…",
    installing: "Installing…",
    failed: "retry" in state && state.retry ? "Try again" : "Check again",
  }[state.at];

  const press = () => {
    if (busy) return;
    if (state.at === "available" || state.at === "blocked" || (state.at === "failed" && state.retry)) {
      void update(state.manifest);
    } else {
      void check();
    }
  };

  return (
    <section className="glass max-w-3xl space-y-4 rounded-2xl p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-xl font-semibold text-white">Updates</h2>
        <p className="text-sm tabular-nums text-white/60">
          Version {installed.version}
          {installed.versionCode > 0 && ` (${installed.versionCode})`}
          {webView && ` · WebView ${webView}`}
        </p>
      </div>

      <div aria-live="polite" className="min-h-[3rem] text-[15px] leading-relaxed">
        {state.at === "checking" && (
          <p className="flex items-center gap-2.5 text-white/60">
            <Loader2 size={18} className="animate-spin" /> Looking for a newer version…
          </p>
        )}
        {state.at === "current" && (
          <p className="flex items-center gap-2.5 text-emerald-400">
            <CheckCircle2 size={18} /> You have the newest version.
          </p>
        )}
        {state.at === "unreachable" && (
          <p className="flex items-start gap-2.5 text-red-300">
            <XCircle size={18} className="mt-1 shrink-0" />
            Movway couldn't look for updates. Check the TV's connection. ({state.reason})
          </p>
        )}
        {state.at === "available" && (
          <p className="text-white">
            Version {state.manifest.version} is ready{size && `, ${size}`}.
          </p>
        )}
        {state.at === "blocked" && (
          <p className="flex items-start gap-2.5 text-white">
            <ShieldAlert size={18} className="mt-1 shrink-0 text-acid" />
            <span>
              Android needs your permission before Movway can install its own updates.{" "}
              {DIRECTIONS[state.asked ?? "switch"]}
            </span>
          </p>
        )}
        {state.at === "downloading" && (
          <>
            <span className="mb-3 mt-1.5 block h-1.5 w-full max-w-md overflow-hidden rounded-full bg-white/15">
              <span
                className="block h-full rounded-full bg-white transition-[width]"
                style={{ width: `${state.percent >= 0 ? state.percent : 4}%` }}
              />
            </span>
            <p className="text-white/70">{WHAT_HAPPENS}</p>
          </>
        )}
        {state.at === "installing" && (
          <p className="text-white">
            Android is installing it. If it asks, choose Update or Install. {WHAT_HAPPENS}
          </p>
        )}
        {state.at === "failed" && (
          <p className="flex items-start gap-2.5 text-red-300">
            <XCircle size={18} className="mt-1 shrink-0" /> <span>{state.reason}</span>
          </p>
        )}
      </div>

      {/* In a browser there is nothing to install into, so point at the file. */}
      {state.at === "available" && !isNative() ? (
        <a href={state.manifest.apk} className="btn-play h-11 px-6 text-[15px]">
          <ArrowDownToLine size={18} /> Download {state.manifest.version}
        </a>
      ) : (
        <button
          type="button"
          onClick={press}
          aria-disabled={busy}
          data-tv-autofocus
          className={`btn-play h-11 px-6 text-[15px] tabular-nums ${busy ? "opacity-60" : ""}`}
        >
          {busy ? (
            <Loader2 size={18} className="animate-spin" />
          ) : state.at === "available" || state.at === "blocked" ? (
            <ArrowDownToLine size={18} />
          ) : (
            <RefreshCw size={17} />
          )}
          {label}
        </button>
      )}

      {/* ── Where it looks ── */}
      <details className="border-t border-white/10 pt-4">
        <summary className="w-fit cursor-pointer rounded-lg px-2 py-1.5 text-sm text-muted-foreground">Update source</summary>
        <div className="mt-3 space-y-2">
          <label className="flex max-w-xl items-center gap-3 rounded-full border border-white/10 bg-black/30 px-5 transition-shadow focus-within:ring-2 focus-within:ring-white/70">
            <span className="text-sm font-medium text-white/50">Manifest</span>
            <input
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder={DEFAULT_MANIFEST_URL}
              spellCheck={false}
              autoCapitalize="none"
              className="min-w-0 flex-1 bg-transparent py-3 text-sm text-white placeholder:text-white/35 focus:outline-none"
            />
          </label>
          <div className="flex items-center gap-2">
            <button type="button" onClick={saveSource} className="btn-glass h-10 px-4 text-sm font-medium">
              Save source
            </button>
            {sourceSaved && <span className="text-xs font-semibold text-acid">Saved</span>}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground/70">
            Empty means the published build. Point this somewhere else to take updates from your own deploy instead.
          </p>
        </div>
      </details>
    </section>
  );
}
