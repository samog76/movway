import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import WatchPartyPanel, { PartyNameForm } from "@/components/WatchParty";
import type { WatchParty } from "@/hooks/useWatchParty";
import {
  forgetHosted,
  hostPositionNow,
  isHostOf,
  isPartyCode,
  loadHosted,
  newPartyCode,
  parseChat,
  parseCallPresence,
  parseMembers,
  parseState,
  partyAvailable,
  saveHosted,
  type PartyState,
} from "@/lib/watchParty";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllEnvs());

const quiet = { call: false, mic: false, cam: false };
const idle = (over: Partial<WatchParty["call"]> = {}): WatchParty["call"] => ({
  supported: true,
  inCall: false,
  full: false,
  mic: false,
  camera: null,
  peers: [],
  error: null,
  join: vi.fn(),
  leave: vi.fn(),
  setMic: vi.fn(),
  setCam: vi.fn(),
  receive: vi.fn(),
  ...over,
});

const state: PartyState = { action: "a", season: 1, episode: 2, position: 600, paused: false };

describe("availability", () => {
  it("needs a server, a key, and the party source behind the guard", () => {
    expect(partyAvailable()).toBe(false);
    vi.stubEnv("VITE_PARTY_URL", "https://x.supabase.co");
    vi.stubEnv("VITE_PARTY_KEY", "k");
    expect(partyAvailable()).toBe(false);
    vi.stubEnv("VITE_SCREEN_GUARD_SOURCES", "vidcore");
    expect(partyAvailable()).toBe(true);
  });
});

describe("codes", () => {
  it("makes codes the link check accepts, and refuses anything else", () => {
    expect(isPartyCode(newPartyCode())).toBe(true);
    expect(newPartyCode()).not.toBe(newPartyCode());
    for (const bad of [null, "", "short", "abcdefghjkm!", "../../etc/pw"]) expect(isPartyCode(bad)).toBe(false);
  });
});

describe("what arrives from the room", () => {
  it("accepts a well-formed host state and drops the extras", () => {
    expect(parseState({ ...state, evil: 1 })).toEqual(state);
  });

  it("refuses positions, episodes and shapes that make no sense", () => {
    for (const bad of [
      null,
      "x",
      { ...state, position: -1 },
      { ...state, position: Infinity },
      { ...state, position: "600" },
      { ...state, episode: 1.5 },
      { ...state, paused: "no" },
      { ...state, action: undefined },
    ])
      expect(parseState(bad)).toBeNull();
  });

  it("trims chat and refuses empty messages", () => {
    expect(parseChat({ id: "1", from: "  Ada ", text: " hi " })).toEqual({ id: "1", from: "Ada", text: "hi" });
    expect(parseChat({ id: "1", from: "Ada", text: "x".repeat(999) })!.text).toHaveLength(300);
    expect(parseChat({ id: "1", from: "Ada", text: "   " })).toBeNull();
  });

  it("lists the host first, using each person's latest details", () => {
    const members = parseMembers({ b: [{ name: "Bo" }], a: [{ name: "Old" }, { name: "Zed", host: true }], c: [7] });
    expect(members).toEqual([
      { id: "a", name: "Zed", host: true, ...quiet },
      { id: "b", name: "Bo", host: false, ...quiet },
    ]);
  });
});

describe("host position", () => {
  it("moves on while playing and holds while paused", () => {
    expect(hostPositionNow(state, 1000, 6000)).toBe(605);
    expect(hostPositionNow({ ...state, paused: true }, 1000, 6000)).toBe(600);
  });

  it("is remembered for a host who reloads, until the party ends", () => {
    expect(isHostOf("room")).toBe(false);
    saveHosted("room", null);
    expect(isHostOf("room")).toBe(true);
    expect(loadHosted("room")).toBeNull();
    saveHosted("room", state);
    expect(loadHosted("room")).toEqual(state);
    forgetHosted("room");
    expect(isHostOf("room")).toBe(false);
  });
});

describe("panel", () => {
  const party = (over: Partial<WatchParty> = {}): WatchParty => ({
    joined: true,
    isHost: false,
    myId: "g",
    status: "connected",
    members: [
      { id: "h", name: "Ada", host: true, ...quiet },
      { id: "g", name: "Bo", host: false, ...quiet },
    ],
    messages: [],
    hostHere: true,
    join: vi.fn(),
    leave: vi.fn(),
    publish: vi.fn(),
    say: vi.fn(),
    call: idle(),
    ...over,
  });

  it("shows who is here and sends what is typed", () => {
    const p = party();
    render(<WatchPartyPanel party={p} inviteUrl="https://m/x?party=1" onLeave={vi.fn()} />);
    expect(screen.getByText("Ada")).toBeInTheDocument();
    expect(screen.getByText("Bo (you)")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hello" } });
    fireEvent.click(screen.getByLabelText("Send"));
    expect(p.say).toHaveBeenCalledWith("hello");
  });

  it("says when the host is missing or the connection drops", () => {
    const { rerender } = render(<WatchPartyPanel party={party({ hostHere: false })} inviteUrl="" onLeave={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("host isn't here");
    rerender(<WatchPartyPanel party={party({ status: "reconnecting" })} inviteUrl="" onLeave={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Lost the connection");
    expect(screen.getByLabelText("Message")).toBeDisabled();
  });

  it("takes who is in the call from their messages, not from presence", () => {
    const calls = new Map([["a", { call: true, mic: false, cam: true }]]);
    const [zed, bo] = parseMembers({ a: [{ name: "Zed", host: true }], b: [{ name: "Bo", call: true }] }, calls);
    expect(zed).toMatchObject({ call: true, mic: false, cam: true });
    expect(bo).toMatchObject({ call: false });
    expect(parseCallPresence({ id: "a", call: 1, mic: true })).toEqual({ id: "a", call: false, mic: true, cam: false });
    expect(parseCallPresence({ call: true })).toBeNull();
  });

  it("offers the call, says who is in it, and closes the door when full", () => {
    const members = [{ id: "h", name: "Ada", host: true, call: true, mic: true, cam: false }];
    const call = idle();
    const { rerender } = render(<WatchPartyPanel party={party({ members, call })} inviteUrl="" onLeave={vi.fn()} />);
    expect(screen.getByText("Ada is in the call.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Join call" }));
    expect(call.join).toHaveBeenCalledTimes(1);
    rerender(<WatchPartyPanel party={party({ members, call: idle({ full: true }) })} inviteUrl="" onLeave={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Join call" })).toBeDisabled();
  });

  it("gives someone in the call their mic, camera and way out", () => {
    const call = idle({ inCall: true, mic: true, error: "Your browser is blocking the camera." });
    render(<WatchPartyPanel party={party({ call })} inviteUrl="" onLeave={vi.fn()} />);
    fireEvent.click(screen.getByLabelText("Mute microphone"));
    fireEvent.click(screen.getByLabelText("Turn camera on"));
    fireEvent.click(screen.getByRole("button", { name: "Leave call" }));
    expect(call.setMic).toHaveBeenCalledWith(false);
    expect(call.setCam).toHaveBeenCalledWith(true);
    expect(call.leave).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("alert")).toHaveTextContent("blocking the camera");
  });

  it("will not join without a name", () => {
    const onSubmit = vi.fn();
    render(<PartyNameForm action="Join party" onSubmit={onSubmit} />);
    expect(screen.getByRole("button")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "  Bo  " } });
    fireEvent.click(screen.getByRole("button"));
    expect(onSubmit).toHaveBeenCalledWith("Bo");
  });
});
