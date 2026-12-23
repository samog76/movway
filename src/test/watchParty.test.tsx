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
      { id: "a", name: "Zed", host: true },
      { id: "b", name: "Bo", host: false },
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
      { id: "h", name: "Ada", host: true },
      { id: "g", name: "Bo", host: false },
    ],
    messages: [],
    hostHere: true,
    join: vi.fn(),
    leave: vi.fn(),
    publish: vi.fn(),
    say: vi.fn(),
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

  it("will not join without a name", () => {
    const onSubmit = vi.fn();
    render(<PartyNameForm action="Join party" onSubmit={onSubmit} />);
    expect(screen.getByRole("button")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "  Bo  " } });
    fireEvent.click(screen.getByRole("button"));
    expect(onSubmit).toHaveBeenCalledWith("Bo");
  });
});
