import { parseSignal, type CallSignal } from "@/lib/partyCall";
import { isScreenGuarded } from "@/lib/providers";

/**
 * Watch party: a room, reached by link, where everyone follows the host.
 *
 * Rooms live on a Supabase Realtime channel and nowhere else: no tables, no
 * accounts, nothing stored. The room code is the only key, so it is random and
 * long enough not to be guessed; anyone holding the link is in.
 *
 * Only a source behind the screen guard can take part, because only there does
 * Movway own play, pause and seek (see GuardedEmbedPlayer). VidCore is the one
 * that starts again by itself after the reload each of those costs.
 */
export const PARTY_PROVIDER_ID = "vidcore";

/** The room's address and public key. Both are safe to ship in the bundle. */
const partyConfig = () => ({
  url: String(import.meta.env.VITE_PARTY_URL ?? "").trim(),
  key: String(import.meta.env.VITE_PARTY_KEY ?? "").trim(),
});

/** Off unless the build names a server and guards the source parties play on. */
export function partyAvailable(): boolean {
  const { url, key } = partyConfig();
  return url.startsWith("https://") && key.length > 0 && isScreenGuarded(PARTY_PROVIDER_ID);
}

const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const CODE_LENGTH = 12;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

const randomString = (length: number): string =>
  Array.from(crypto.getRandomValues(new Uint32Array(length)), (n) => CODE_ALPHABET[n % CODE_ALPHABET.length]).join("");

export const newPartyCode = (): string => randomString(CODE_LENGTH);
export const newMemberId = (): string => randomString(10);
export const isPartyCode = (code: string | null | undefined): code is string => !!code && CODE_PATTERN.test(code);

export const MAX_NAME = 24;
export const MAX_CHAT = 300;

export const cleanName = (name: string): string => name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);

/** What the host is playing. */
export interface PartyState {
  /**
   * Changes with every play, pause, seek or episode change and not otherwise,
   * so a guest reloads its player once per action and never for a routine
   * position update.
   */
  action: string;
  season: number;
  episode: number;
  position: number;
  paused: boolean;
}

export interface PartyChat {
  id: string;
  from: string;
  text: string;
}

/** Whether someone is in the call, and what they have switched on. */
export interface CallPresence {
  call: boolean;
  mic: boolean;
  cam: boolean;
}

export interface PartyIdentity {
  id: string;
  name: string;
  host: boolean;
}

export type PartyMember = PartyIdentity & CallPresence;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < 10000;

/** Anyone with the link can send, so nothing is taken on trust. */
export function parseState(data: unknown): PartyState | null {
  if (!isObject(data)) return null;
  const { action, season, episode, position, paused } = data;
  if (typeof action !== "string" || action.length > 100) return null;
  if (!isCount(season) || !isCount(episode) || typeof paused !== "boolean") return null;
  if (typeof position !== "number" || !Number.isFinite(position) || position < 0 || position > 86400) return null;
  return { action, season, episode, position, paused };
}

export function parseChat(data: unknown): PartyChat | null {
  if (!isObject(data)) return null;
  const { id, from, text } = data;
  if (typeof id !== "string" || typeof from !== "string" || typeof text !== "string") return null;
  const name = cleanName(from);
  const body = text.trim().slice(0, MAX_CHAT);
  return name && body ? { id: id.slice(0, 40), from: name, text: body } : null;
}

const NOT_IN_CALL: CallPresence = { call: false, mic: false, cam: false };

export function parseCallPresence(data: unknown): (CallPresence & { id: string }) | null {
  if (!isObject(data) || typeof data.id !== "string") return null;
  return { id: data.id, call: data.call === true, mic: data.mic === true, cam: data.cam === true };
}

export function parseMembers(
  presence: Record<string, unknown[]>,
  calls: ReadonlyMap<string, CallPresence> = new Map()
): PartyMember[] {
  return Object.entries(presence)
    .flatMap(([id, entries]) => {
      const latest = entries[entries.length - 1];
      if (!isObject(latest) || typeof latest.name !== "string") return [];
      return [
        {
          id,
          name: cleanName(latest.name) || "Guest",
          host: latest.host === true,
          ...(calls.get(id) ?? NOT_IN_CALL),
        },
      ];
    })
    .sort((a, b) => Number(b.host) - Number(a.host) || a.name.localeCompare(b.name));
}

/** Where the host is now, given when we last heard from them. */
export const hostPositionNow = (state: PartyState, heardAt: number, now = Date.now()): number =>
  state.paused ? state.position : state.position + (now - heardAt) / 1000;

export type PartyStatus = "connecting" | "connected" | "reconnecting";

export interface PartyHandlers {
  onStatus: (status: PartyStatus) => void;
  onState: (state: PartyState) => void;
  onChat: (chat: PartyChat) => void;
  onMembers: (members: PartyMember[]) => void;
  onSignal: (signal: CallSignal) => void;
  /** Someone arrived and wants to know where the host is. */
  onHello: () => void;
}

export interface PartyConnection {
  sendState: (state: PartyState) => void;
  sendChat: (chat: PartyChat) => void;
  sendSignal: (signal: CallSignal) => void;
  announce: (presence: CallPresence) => void;
  close: () => void;
}

export async function connectParty(
  code: string,
  me: PartyIdentity,
  handlers: PartyHandlers
): Promise<PartyConnection> {
  // Loaded only when a party is joined; nobody else pays for it.
  const { RealtimeClient } = await import("@supabase/realtime-js");
  const { url, key } = partyConfig();
  const client = new RealtimeClient(`${url.replace(/^http/, "ws")}/realtime/v1`, { params: { apikey: key } });
  const channel = client.channel(`movway:${code}`, {
    config: { broadcast: { self: false }, presence: { key: me.id, enabled: true } },
  });
  let closed = false;
  // Sending outside a joined channel falls back to an HTTP request per message.
  let live = false;
  const send = (event: string, payload: object) => {
    if (live) void channel.send({ type: "broadcast", event, payload });
  };
  // Who is in the call, and with what on. Not part of presence, because the
  // room closes on anyone who updates theirs more than 5 times in 30 seconds,
  // and people tap mute more than that.
  const calls = new Map<string, CallPresence>([[me.id, NOT_IN_CALL]]);
  const sendMine = () => send("devices", { id: me.id, ...calls.get(me.id) });
  const refresh = () => handlers.onMembers(parseMembers(channel.presenceState(), calls));

  channel
    .on("broadcast", { event: "state" }, ({ payload }) => {
      const state = parseState(payload);
      if (state) handlers.onState(state);
    })
    .on("broadcast", { event: "chat" }, ({ payload }) => {
      const chat = parseChat(payload);
      if (chat) handlers.onChat(chat);
    })
    .on("broadcast", { event: "call" }, ({ payload }) => {
      const signal = parseSignal(payload);
      if (signal?.to === me.id) handlers.onSignal(signal);
    })
    .on("broadcast", { event: "devices" }, ({ payload }) => {
      const parsed = parseCallPresence(payload);
      if (!parsed || parsed.id === me.id) return;
      const { id, ...theirs } = parsed;
      calls.set(id, theirs);
      refresh();
    })
    .on("broadcast", { event: "hello" }, () => {
      if (calls.get(me.id)?.call) sendMine();
      handlers.onHello();
    })
    .on("presence", { event: "sync" }, refresh)
    // Runs again after every reconnect, which is when a missed action is caught up.
    .subscribe((status) => {
      if (closed) return;
      live = status === "SUBSCRIBED";
      if (live) {
        handlers.onStatus("connected");
        void channel.track({ name: me.name, host: me.host });
        sendMine();
        send("hello", {});
        if (me.host) handlers.onHello();
      } else {
        handlers.onStatus("reconnecting");
      }
    });

  return {
    sendState: (state) => send("state", state),
    sendChat: (chat) => send("chat", chat),
    sendSignal: (signal) => send("call", signal),
    announce: (next) => {
      const now = calls.get(me.id);
      if (now?.call === next.call && now.mic === next.mic && now.cam === next.cam) return;
      calls.set(me.id, next);
      sendMine();
      refresh();
    },
    close: () => {
      closed = true;
      live = false;
      void channel.unsubscribe();
      void client.disconnect();
    },
  };
}

// ── What this browser remembers ───────────────────────────────────────────

const NAME_KEY = "movway:party-name";
const hostKey = (code: string) => `movway:party-host:${code}`;

export const loadPartyName = (): string => cleanName(localStorage.getItem(NAME_KEY) ?? "");
export const savePartyName = (name: string) => localStorage.setItem(NAME_KEY, cleanName(name));

/**
 * Held per tab: a host who reloads is still the host and picks the film up
 * where it was, instead of sending everyone back to the start.
 */
export const saveHosted = (code: string, state: PartyState | null) =>
  sessionStorage.setItem(hostKey(code), JSON.stringify(state));
export const isHostOf = (code: string): boolean => sessionStorage.getItem(hostKey(code)) !== null;
export function loadHosted(code: string): PartyState | null {
  try {
    return parseState(JSON.parse(sessionStorage.getItem(hostKey(code)) ?? "null"));
  } catch {
    return null;
  }
}
export const forgetHosted = (code: string) => sessionStorage.removeItem(hostKey(code));
