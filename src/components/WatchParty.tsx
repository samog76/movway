import { useEffect, useRef, useState } from "react";
import { Check, Copy, Crown, Send, X } from "lucide-react";
import PartyCallBar from "@/components/PartyCall";
import { MAX_CHAT, MAX_NAME, cleanName, loadPartyName } from "@/lib/watchParty";
import type { WatchParty as Party } from "@/hooks/useWatchParty";

const fieldClass =
  "min-w-0 flex-1 rounded-full bg-white/10 px-4 text-base text-white md:text-sm placeholder:text-white/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70";

/** Asks for a name. Joining takes a click on purpose: browsers block sound without one. */
export function PartyNameForm({ action, onSubmit }: { action: string; onSubmit: (name: string) => void }) {
  const [name, setName] = useState(loadPartyName);
  return (
    <form
      className="flex w-full max-w-sm gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (cleanName(name)) onSubmit(cleanName(name));
      }}
    >
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={MAX_NAME}
        placeholder="Your name"
        aria-label="Your name"
        autoComplete="nickname"
        className={`${fieldClass} h-11`}
      />
      <button type="submit" disabled={!cleanName(name)} className="btn-play h-11 shrink-0 px-5 text-sm disabled:opacity-40">
        {action}
      </button>
    </form>
  );
}

function InviteLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard permission: leave the link selected, ready to copy by hand.
      field.current?.select();
    }
  };
  return (
    <div className="flex gap-2">
      <input ref={field} readOnly value={url} aria-label="Invite link" onFocus={(e) => e.target.select()} className={`${fieldClass} h-10`} />
      <button type="button" onClick={() => void copy()} className="btn-glass h-10 shrink-0 px-4 text-sm font-medium">
        {copied ? <Check size={16} /> : <Copy size={16} />}
        {copied ? "Copied" : "Copy link"}
      </button>
    </div>
  );
}

/** The room beside the video: who is here, the link, and the chat. */
export default function WatchPartyPanel({ party, inviteUrl, onLeave }: { party: Party; inviteUrl: string; onLeave: () => void }) {
  const [draft, setDraft] = useState("");
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [party.messages]);

  return (
    <section aria-label="Watch party" className={`glass flex min-w-0 flex-col rounded-2xl lg:h-0 lg:min-h-[max(100%,30rem)] ${party.call.inCall ? "h-[36rem]" : "h-[28rem]"}`}>
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-white">Watch party</h2>
          <button
            type="button"
            onClick={onLeave}
            className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-white/70 hover:bg-white/10 hover:text-white focus-visible:bg-white/10"
          >
            <X size={15} /> {party.isHost ? "End party" : "Leave"}
          </button>
        </div>
        <InviteLink url={inviteUrl} />
        <ul aria-label="People here" className="flex max-h-16 flex-wrap gap-1.5 overflow-y-auto">
          {party.members.map((m) => (
            <li key={m.id} className="flex max-w-full items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white/85">
              {m.host && <Crown size={12} aria-label="Host" className="shrink-0 text-acid" />}
              <span className="truncate">{m.id === party.myId ? `${m.name} (you)` : m.name}</span>
            </li>
          ))}
        </ul>
        <PartyCallBar party={party} />
        {party.status !== "connected" ? (
          <p role="status" className="text-xs text-white/60">
            {party.status === "connecting" ? "Connecting to the room…" : "Lost the connection. Trying again…"}
          </p>
        ) : (
          !party.isHost && !party.hostHere && (
            <p role="status" className="text-xs text-white/60">The host isn't here right now.</p>
          )
        )}
      </div>

      <div ref={log} role="log" aria-label="Chat" className="min-h-0 flex-1 space-y-2 overflow-y-auto border-t border-white/[0.07] px-4 py-3">
        {party.messages.length === 0 ? (
          <p className="text-sm text-white/50">No messages yet. Chat disappears when the party ends.</p>
        ) : (
          party.messages.map((m) => (
            <p key={m.id} className="break-words text-sm leading-snug text-white/90">
              <span className="font-semibold text-white">{m.from}</span> {m.text}
            </p>
          ))
        )}
      </div>

      <form
        className="flex gap-2 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          party.say(draft);
          setDraft("");
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={MAX_CHAT}
          disabled={party.status !== "connected"}
          placeholder="Message"
          aria-label="Message"
          autoComplete="off"
          className={`${fieldClass} h-11 disabled:opacity-50`}
        />
        <button
          type="submit"
          aria-label="Send"
          disabled={!draft.trim() || party.status !== "connected"}
          className="btn-glass h-11 w-11 min-w-0 shrink-0 px-0 disabled:opacity-40"
        >
          <Send size={17} />
        </button>
      </form>
    </section>
  );
}
