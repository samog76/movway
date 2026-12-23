import { useCallback, useEffect, useRef, useState } from "react";
import { usePartyCall } from "@/hooks/usePartyCall";
import type { CallSignal } from "@/lib/partyCall";
import {
  connectParty,
  forgetHosted,
  isHostOf,
  newMemberId,
  savePartyName,
  type CallPresence,
  type PartyChat,
  type PartyConnection,
  type PartyIdentity,
  type PartyMember,
  type PartyState,
  type PartyStatus,
} from "@/lib/watchParty";

const KEEP_MESSAGES = 100;

interface Options {
  /** From the link; null when this is ordinary viewing. */
  code: string | null;
  /** The host moved, or said where they are. Guests only. */
  onState: (state: PartyState) => void;
  /** The room wants to hear from the host. Host only. */
  onAsked: () => void;
}

export function useWatchParty({ code, onState, onAsked }: Options) {
  /** Set by joining, which takes a click: without one, browsers block sound. */
  const [me, setMe] = useState<(PartyIdentity & { code: string }) | null>(null);
  const [status, setStatus] = useState<PartyStatus>("connecting");
  const [members, setMembers] = useState<PartyMember[]>([]);
  const [messages, setMessages] = useState<PartyChat[]>([]);
  const connection = useRef<PartyConnection | null>(null);

  const joined = !!code && me?.code === code;

  const call = usePartyCall({
    myId: joined ? me.id : null,
    members,
    send: useCallback((signal: CallSignal) => connection.current?.sendSignal(signal), []),
    announce: useCallback((presence: CallPresence) => connection.current?.announce(presence), []),
  });

  const handlers = useRef({ onState, onAsked, onSignal: call.receive });
  handlers.current = { onState, onAsked, onSignal: call.receive };

  const addMessage = useCallback(
    (chat: PartyChat) => setMessages((all) => [...all, chat].slice(-KEEP_MESSAGES)),
    []
  );

  useEffect(() => {
    if (!me || me.code !== code) return;
    let gone = false;
    setStatus("connecting");
    setMembers([]);
    setMessages([]);
    connectParty(me.code, me, {
      onStatus: setStatus,
      onState: (state) => !me.host && handlers.current.onState(state),
      onChat: addMessage,
      onMembers: setMembers,
      onSignal: (signal) => handlers.current.onSignal(signal),
      onHello: () => me.host && handlers.current.onAsked(),
    }).then(
      (c) => {
        if (gone) return c.close();
        connection.current = c;
      },
      () => !gone && setStatus("reconnecting")
    );
    return () => {
      gone = true;
      connection.current?.close();
      connection.current = null;
    };
  }, [me, code, addMessage]);

  const join = useCallback((roomCode: string, name: string) => {
    savePartyName(name);
    setMe({ id: newMemberId(), name, host: isHostOf(roomCode), code: roomCode });
  }, []);

  const leave = useCallback(() => {
    if (code) forgetHosted(code);
    // Otherwise the others wait a while, in case this is only a lost connection.
    connection.current?.announce({ call: false, mic: false, cam: false });
    setMe(null);
  }, [code]);

  const publish = useCallback((state: PartyState) => connection.current?.sendState(state), []);

  const say = useCallback(
    (text: string) => {
      if (!me || !text.trim()) return;
      const chat = { id: newMemberId(), from: me.name, text: text.trim() };
      connection.current?.sendChat(chat);
      addMessage(chat);
    },
    [me, addMessage]
  );

  return {
    joined,
    isHost: joined && me.host,
    myId: me?.id,
    status,
    members,
    messages,
    hostHere: members.some((m) => m.host),
    join,
    leave,
    publish,
    say,
    call,
  };
}

export type WatchParty = ReturnType<typeof useWatchParty>;
