import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import { describeFault } from "@/lib/faults";

/**
 * Prints the cause of a failed request on screen. There is no console on a
 * television, so this is the only place a sideloaded build can explain itself.
 *
 * The full report also offers another try. A TV often starts before its Wi-Fi
 * does, and with nothing on the page to press the remote would seem dead.
 */
export default function FaultReport({
  title,
  error,
  compact,
}: {
  title: string;
  error: unknown;
  compact?: boolean;
}) {
  const fault = describeFault(error);
  const client = useQueryClient();
  const busy = useIsFetching() > 0;

  return (
    <div className="rounded-2xl border border-flare/40 bg-flare/10 px-5 py-4">
      <span className="text-sm font-semibold text-red-300">{title}</span>
      <p className="mt-1.5 text-sm text-white">{fault.cause}</p>
      {!compact && (
        <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-white/60">
          {fault.hint}
        </p>
      )}
      <p className="mt-1.5 text-xs text-white/40">{fault.detail}</p>
      {!compact && (
        <button
          type="button"
          data-tv-autofocus
          aria-disabled={busy}
          onClick={() =>
            busy || void client.refetchQueries({ predicate: (query) => query.state.status === "error" })
          }
          className={`btn-play mt-4 h-11 px-6 text-[15px] ${busy ? "opacity-60" : ""}`}
        >
          {busy ? <Loader2 size={17} className="animate-spin" /> : <RefreshCw size={17} />}
          {busy ? "Trying…" : "Try again"}
        </button>
      )}
    </div>
  );
}
