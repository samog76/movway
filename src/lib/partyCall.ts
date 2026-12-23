/**
 * The call inside a watch party: voice and camera sent straight between the
 * people in it, each connected to every other. The party's room is used only
 * to introduce them.
 *
 * Two things here are shaped by the room's free plan, which closes a channel
 * that passes 100 messages a second, counting every recipient:
 *
 *   • Each side sends one message, once its network candidates are gathered,
 *     rather than a dozen as they trickle in.
 *   • Turning a camera or microphone on or off swaps the track in place, which
 *     needs no message at all.
 *
 * There is no relay (TURN) server, so two people whose networks both refuse
 * direct connections will not reach each other.
 */

/** Everyone uploads to everyone, so this is about a home connection's limit. */
export const MAX_IN_CALL = 6;

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] },
];
const GATHER_MS = 2000;
/** How long one attempt gets before the offering side starts over. */
const CONNECT_MS = 12_000;
const MAX_ATTEMPTS = 5;
/** Someone missing from the room may only be reconnecting to it. */
const ABSENT_MS = 6000;
const MAX_VIDEO_BITRATE = 350_000;

export interface CallSignal {
  to: string;
  from: string;
  /** One attempt at connecting two people. A new one replaces the last. */
  session: string;
  kind: "offer" | "answer";
  sdp: string;
}

export function parseSignal(data: unknown): CallSignal | null {
  if (!data || typeof data !== "object") return null;
  const { to, from, session, kind, sdp } = data as Record<string, unknown>;
  if (typeof to !== "string" || typeof from !== "string" || typeof session !== "string") return null;
  if ((kind !== "offer" && kind !== "answer") || typeof sdp !== "string" || sdp.length > 60_000) return null;
  return { to, from, session, kind, sdp };
}

export type PeerStatus = "connecting" | "connected" | "failed";
export interface CallPeer {
  id: string;
  /** Apart, so a voice never waits on a camera that is off. */
  voice: MediaStream;
  picture: MediaStream;
  status: PeerStatus;
}

interface Peer extends CallPeer {
  pc: RTCPeerConnection;
  session: string;
  attempts: number;
  retry?: number;
  absent?: number;
}

type Kind = "audio" | "video";

interface Options {
  myId: string;
  send: (signal: CallSignal) => void;
  onPeers: (peers: CallPeer[]) => void;
}

export class PartyCall {
  private peers = new Map<string, Peer>();
  private tracks: Record<Kind, MediaStreamTrack | null> = { audio: null, video: null };
  private closed = false;

  constructor(private readonly options: Options) {}

  /** Of any two people, the one with the lower id calls; the other answers. */
  private offersTo = (id: string) => this.options.myId < id;

  /** Everyone in the room, and whether they are in the call. */
  setRoom(room: { id: string; call: boolean }[]) {
    if (this.closed) return;
    for (const { id, call } of room) {
      if (id === this.options.myId) continue;
      const peer = this.peers.get(id);
      if (peer) {
        window.clearTimeout(peer.absent);
        peer.absent = undefined;
      }
      if (!call && peer) this.drop(id);
      else if (call && !peer && this.offersTo(id) && this.peers.size < MAX_IN_CALL - 1) void this.offer(id, 1);
    }
    for (const [id, peer] of this.peers) {
      if (peer.absent === undefined && !room.some((m) => m.id === id))
        peer.absent = window.setTimeout(() => this.drop(id), ABSENT_MS);
    }
  }

  setTrack(kind: Kind, track: MediaStreamTrack | null) {
    this.tracks[kind] = track;
    for (const { pc } of this.peers.values())
      for (const t of pc.getTransceivers())
        if (t.receiver.track.kind === kind) void t.sender.replaceTrack(track).catch(() => {});
  }

  async receive(signal: CallSignal) {
    if (this.closed || signal.to !== this.options.myId) return;
    const peer = this.peers.get(signal.from);
    try {
      if (signal.kind === "answer") {
        if (peer?.session === signal.session && peer.pc.signalingState === "have-local-offer")
          await peer.pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
      } else if (!this.offersTo(signal.from) && (peer || this.peers.size < MAX_IN_CALL - 1)) {
        await this.answer(signal);
      }
    } catch {
      // A garbled or late description: the offering side tries again.
    }
  }

  close() {
    this.closed = true;
    for (const id of [...this.peers.keys()]) this.drop(id);
  }

  private open(id: string, session: string, attempts: number): Peer {
    const old = this.peers.get(id);
    if (old) this.discard(old);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const peer: Peer = { id, pc, session, attempts, voice: new MediaStream(), picture: new MediaStream(), status: "connecting" };
    pc.ontrack = (e) => {
      (e.track.kind === "audio" ? peer.voice : peer.picture).addTrack(e.track);
      this.changed();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        window.clearTimeout(peer.retry);
        peer.attempts = 0;
        peer.status = "connected";
        void this.limitVideo(pc);
      } else if (pc.connectionState === "failed") {
        this.failed(peer);
      } else return;
      this.changed();
    };
    peer.retry = window.setTimeout(() => this.failed(peer), CONNECT_MS);
    this.peers.set(id, peer);
    this.changed();
    return peer;
  }

  private async offer(id: string, attempt: number) {
    const peer = this.open(id, Math.random().toString(36).slice(2), attempt);
    for (const kind of ["audio", "video"] as const) {
      const { sender } = peer.pc.addTransceiver(kind, { direction: "sendrecv" });
      void sender.replaceTrack(this.tracks[kind]).catch(() => {});
    }
    await this.describe(peer, "offer").catch(() => {});
  }

  private async answer(signal: CallSignal) {
    const peer = this.open(signal.from, signal.session, 1);
    await peer.pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
    for (const t of peer.pc.getTransceivers()) {
      t.direction = "sendrecv";
      await t.sender.replaceTrack(this.tracks[t.receiver.track.kind as Kind]);
    }
    await this.describe(peer, "answer");
  }

  private async describe(peer: Peer, kind: CallSignal["kind"]) {
    const { pc } = peer;
    await pc.setLocalDescription();
    if (pc.iceGatheringState !== "complete")
      await new Promise<void>((done) => {
        const t = window.setTimeout(done, GATHER_MS);
        pc.addEventListener("icegatheringstatechange", () => {
          if (pc.iceGatheringState !== "complete") return;
          window.clearTimeout(t);
          done();
        });
      });
    if (this.peers.get(peer.id) !== peer || !pc.localDescription) return;
    this.options.send({
      to: peer.id,
      from: this.options.myId,
      session: peer.session,
      kind,
      sdp: pc.localDescription.sdp,
    });
  }

  private failed(peer: Peer) {
    if (this.peers.get(peer.id) !== peer) return;
    window.clearTimeout(peer.retry);
    peer.status = "failed";
    this.changed();
    if (this.offersTo(peer.id) && peer.attempts < MAX_ATTEMPTS) void this.offer(peer.id, peer.attempts + 1);
  }

  private async limitVideo(pc: RTCPeerConnection) {
    for (const { sender, receiver } of pc.getTransceivers()) {
      if (receiver.track.kind !== "video") continue;
      const params = sender.getParameters();
      if (!params.encodings?.length) continue;
      params.encodings[0].maxBitrate = MAX_VIDEO_BITRATE;
      await sender.setParameters(params).catch(() => {});
    }
  }

  private discard(peer: Peer) {
    window.clearTimeout(peer.retry);
    window.clearTimeout(peer.absent);
    peer.pc.ontrack = peer.pc.onconnectionstatechange = null;
    peer.pc.close();
  }

  private drop(id: string) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.discard(peer);
    this.peers.delete(id);
    this.changed();
  }

  private changed() {
    if (this.closed) return;
    this.options.onPeers([...this.peers.values()].map(({ id, voice, picture, status }) => ({ id, voice, picture, status })));
  }
}
