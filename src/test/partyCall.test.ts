import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MAX_IN_CALL, PartyCall, parseSignal, type CallPeer, type CallSignal } from "@/lib/partyCall";

/** Just enough of a peer connection to see who calls whom, and what is cleaned up. */
class FakePC {
  static all: FakePC[] = [];
  iceGatheringState = "complete";
  signalingState = "stable";
  connectionState = "new";
  localDescription: { sdp: string } | null = null;
  ontrack: unknown = null;
  onconnectionstatechange: (() => void) | null = null;
  closed = false;
  senders: { kind: string; replaceTrack: ReturnType<typeof vi.fn> }[] = [];
  constructor() {
    FakePC.all.push(this);
  }
  addTransceiver(kind: string) {
    const sender = { kind, replaceTrack: vi.fn(async () => {}) };
    this.senders.push(sender);
    return { sender };
  }
  getTransceivers() {
    return this.senders.map((s) => ({
      sender: { ...s, getParameters: () => ({}) },
      receiver: { track: { kind: s.kind } },
    }));
  }
  async setLocalDescription() {
    this.localDescription = { sdp: "local" };
    this.signalingState = "have-local-offer";
  }
  async setRemoteDescription(d: { type: string }) {
    this.signalingState = d.type === "answer" ? "stable" : "have-remote-offer";
  }
  close() {
    this.closed = true;
  }
  become(state: string) {
    this.connectionState = state;
    this.onconnectionstatechange?.();
  }
}

let sent: CallSignal[];
let peers: CallPeer[];
const make = (myId: string) => new PartyCall({ myId, send: (s) => sent.push(s), onPeers: (p) => (peers = p) });
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  sent = [];
  peers = [];
  FakePC.all = [];
  vi.useFakeTimers();
  vi.stubGlobal("RTCPeerConnection", FakePC);
  vi.stubGlobal("MediaStream", class { addTrack() {} });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("PartyCall", () => {
  it("has exactly one of any two people make the call", async () => {
    const room = [
      { id: "a", call: true },
      { id: "b", call: true },
    ];
    make("a").setRoom(room);
    make("b").setRoom(room);
    await settle();
    expect(sent.map((s) => [s.kind, s.from, s.to])).toEqual([["offer", "a", "b"]]);
  });

  it("answers an offer with the same session, and ignores one meant for someone else", async () => {
    const b = make("b");
    await b.receive({ to: "c", from: "a", session: "1", kind: "offer", sdp: "x" });
    expect(FakePC.all).toHaveLength(0);
    await b.receive({ to: "b", from: "a", session: "1", kind: "offer", sdp: "x" });
    expect(sent).toMatchObject([{ kind: "answer", to: "a", session: "1" }]);
  });

  it("starts over when a connection fails, and gives up in the end", async () => {
    make("a").setRoom([{ id: "b", call: true }]);
    await vi.advanceTimersByTimeAsync(13_000);
    expect(sent).toHaveLength(2);
    expect(sent[0].session).not.toBe(sent[1].session);
    expect(FakePC.all[0].closed).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(sent).toHaveLength(5);
    expect(peers[0].status).toBe("failed");
  });

  it("hangs up at once on someone who left the call, but waits for a dropped connection", async () => {
    const a = make("a");
    const both = [{ id: "b", call: true }];
    a.setRoom(both);
    await settle();
    FakePC.all[0].become("connected");
    a.setRoom([]);
    await vi.advanceTimersByTimeAsync(3000);
    a.setRoom(both);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(peers).toHaveLength(1);
    a.setRoom([{ id: "b", call: false }]);
    expect(peers).toHaveLength(0);
    expect(FakePC.all[0].closed).toBe(true);
  });

  it("never connects to more people than the limit", async () => {
    make("a").setRoom("bcdefghij".split("").map((id) => ({ id, call: true })));
    await settle();
    expect(FakePC.all).toHaveLength(MAX_IN_CALL - 1);
  });

  it("swaps a camera in without another round of messages", async () => {
    const a = make("a");
    a.setRoom([{ id: "b", call: true }]);
    await settle();
    const camera = { kind: "video" } as MediaStreamTrack;
    a.setTrack("video", camera);
    expect(FakePC.all[0].senders[1].replaceTrack).toHaveBeenLastCalledWith(camera);
    expect(sent).toHaveLength(1);
  });
});

describe("signals", () => {
  it("refuses anything malformed or oversized", () => {
    const good = { to: "a", from: "b", session: "1", kind: "offer", sdp: "x" };
    expect(parseSignal(good)).toEqual(good);
    for (const bad of [null, {}, { ...good, kind: "bye" }, { ...good, sdp: 1 }, { ...good, sdp: "x".repeat(70_000) }])
      expect(parseSignal(bad)).toBeNull();
  });
});
