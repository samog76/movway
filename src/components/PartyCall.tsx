import { useEffect, useRef } from "react";
import { Loader2, Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from "lucide-react";
import type { WatchParty } from "@/hooks/useWatchParty";
import type { PeerStatus } from "@/lib/partyCall";

function Tile({
  name,
  stream,
  cam,
  mic,
  mirrored = false,
  status = "connected",
}: {
  name: string;
  stream: MediaStream | null;
  cam: boolean;
  mic: boolean;
  mirrored?: boolean;
  status?: PeerStatus;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream;
  }, [stream]);

  return (
    <li className="relative aspect-video overflow-hidden rounded-lg bg-black/60 ring-1 ring-white/10">
      <video
        ref={ref}
        autoPlay
        playsInline
        muted
        className={`h-full w-full object-cover ${mirrored ? "-scale-x-100" : ""} ${cam && status === "connected" ? "" : "invisible"}`}
      />
      {status !== "connected" ? (
        <span className="absolute inset-0 flex items-center justify-center px-2 pb-4 text-center text-[11px] text-white/70">
          {status === "connecting" ? <Loader2 size={18} className="animate-spin" aria-label="Connecting" /> : "Can't connect"}
        </span>
      ) : (
        !cam && (
          <span aria-hidden className="absolute inset-0 flex items-center justify-center pb-3 text-xl font-semibold text-white/60">
            {name.charAt(0).toUpperCase()}
          </span>
        )
      )}
      <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-3 text-[11px] font-medium text-white">
        {!mic && <MicOff size={11} aria-label="Muted" className="shrink-0" />}
        <span className="truncate">{name}</span>
      </span>
    </li>
  );
}

function Voice({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream;
  }, [stream]);
  return <audio ref={ref} autoPlay />;
}

const roundClass = "btn-glass h-10 w-10 min-w-0 px-0";

function CallToggles({ party: { call } }: { party: WatchParty }) {
  return (
    <>
      <button
        type="button"
        onClick={() => void call.setMic(!call.mic)}
        aria-label={call.mic ? "Mute microphone" : "Unmute microphone"}
        className={roundClass}
      >
        {call.mic ? <Mic size={17} /> : <MicOff size={17} className="text-flare" />}
      </button>
      <button
        type="button"
        onClick={() => void call.setCam(call.camera === null)}
        aria-label={call.camera ? "Turn camera off" : "Turn camera on"}
        className={roundClass}
      >
        {call.camera ? <Video size={17} /> : <VideoOff size={17} className="text-flare" />}
      </button>
    </>
  );
}

/**
 * Everyone in the call. `overlay` is the copy drawn over a fullscreen film.
 * Neither makes a sound; the voices play from PartyCallBar, once each.
 */
export function CallTiles({ party, overlay = false }: { party: WatchParty; overlay?: boolean }) {
  const { call, members } = party;
  if (!call.inCall) return null;
  const count = call.peers.length + 1;
  const myName = members.find((m) => m.id === party.myId)?.name;
  const tiles = (
    <ul
      aria-label="In the call"
      className={overlay ? "grid w-36 gap-2" : `grid gap-2 ${count > 4 ? "grid-cols-3" : "grid-cols-2"}`}
    >
      <Tile name={myName ? `${myName} (you)` : "You"} stream={call.camera} cam={call.camera !== null} mic={call.mic} mirrored />
      {call.peers.map((peer) => {
        const member = members.find((m) => m.id === peer.id);
        return (
          <Tile
            key={peer.id}
            name={member?.name ?? "Guest"}
            stream={peer.picture}
            cam={member?.cam ?? false}
            mic={member?.mic ?? false}
            status={peer.status}
          />
        );
      })}
    </ul>
  );
  if (!overlay) return tiles;
  return (
    <div className="space-y-2">
      {tiles}
      {/* Keys stay here: the player takes the space bar as play and pause. */}
      <div className="pointer-events-auto flex justify-end gap-2" onKeyDown={(e) => e.stopPropagation()}>
        <CallToggles party={party} />
      </div>
    </div>
  );
}

export default function PartyCallBar({ party }: { party: WatchParty }) {
  const { call, members } = party;
  if (!call.supported) return null;

  if (!call.inCall) {
    const there = members.filter((m) => m.call && m.id !== party.myId).map((m) => m.name);
    return (
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void call.join()}
          disabled={call.full || party.status !== "connected"}
          className="btn-glass h-10 shrink-0 px-4 text-sm font-medium disabled:opacity-40"
        >
          <Phone size={16} /> Join call
        </button>
        <p className="min-w-0 text-xs leading-snug text-white/60">
          {call.full
            ? "The call is full."
            : there.length
              ? `${there.join(", ")} ${there.length === 1 ? "is" : "are"} in the call.`
              : "Talk while you watch. Headphones keep the film out of your mic."}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <CallTiles party={party} />
      {call.peers.map((peer) => (
        <Voice key={peer.id} stream={peer.voice} />
      ))}
      <div className="flex items-center gap-2">
        <CallToggles party={party} />
        <button type="button" onClick={call.leave} className="btn-glass ml-auto h-10 px-4 text-sm font-medium">
          <PhoneOff size={16} /> Leave call
        </button>
      </div>
      {call.error && (
        <p role="alert" className="text-xs text-white/75">
          {call.error}
        </p>
      )}
    </div>
  );
}
