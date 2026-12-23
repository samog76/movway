import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAX_IN_CALL, PartyCall, type CallPeer, type CallSignal } from "@/lib/partyCall";
import type { CallPresence, PartyMember } from "@/lib/watchParty";

interface Options {
  /** Null outside a party. */
  myId: string | null;
  members: PartyMember[];
  send: (signal: CallSignal) => void;
  /** Tell the room whether we are in the call, and with what switched on. */
  announce: (presence: CallPresence) => void;
}

const AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
/** Tiles are small and everyone uploads one copy per person. */
const VIDEO: MediaTrackConstraints = {
  width: { ideal: 480 },
  height: { ideal: 270 },
  frameRate: { ideal: 20, max: 24 },
  facingMode: "user",
};

function describeDeviceError(err: unknown, device: "microphone" | "camera"): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError") return `Your browser is blocking the ${device}. Allow it for this site, then try again.`;
  if (name === "NotFoundError") return `No ${device} found on this device.`;
  if (name === "NotReadableError") return `Another app is using your ${device}.`;
  return `Couldn't turn on your ${device}.`;
}

export function usePartyCall({ myId, members, send, announce }: Options) {
  const [inCall, setInCall] = useState(false);
  const [mic, setMicOn] = useState(false);
  const [camera, setCamera] = useState<MediaStream | null>(null);
  const [peers, setPeers] = useState<CallPeer[]>([]);
  const [error, setError] = useState<string | null>(null);

  const call = useRef<PartyCall | null>(null);
  const audio = useRef<MediaStreamTrack | null>(null);
  const video = useRef<MediaStreamTrack | null>(null);

  const leave = useCallback(() => {
    call.current?.close();
    call.current = null;
    // Stopping the tracks is what turns the camera light off.
    audio.current?.stop();
    video.current?.stop();
    audio.current = video.current = null;
    setInCall(false);
    setMicOn(false);
    setCamera(null);
    setPeers([]);
    setError(null);
  }, []);

  // Leaving the party, or the page, ends the call.
  useEffect(() => leave, [myId, leave]);

  /** Asks for a device. Null when it was refused, or the call ended meanwhile. */
  const acquire = async (kind: "audio" | "video"): Promise<MediaStreamTrack | null> => {
    const current = call.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia(kind === "audio" ? { audio: AUDIO } : { video: VIDEO });
      const [track] = stream.getTracks();
      if (call.current === current && current) {
        setError(null);
        return track;
      }
      track.stop();
    } catch (err) {
      if (call.current === current) setError(describeDeviceError(err, kind === "audio" ? "microphone" : "camera"));
    }
    return null;
  };

  const setMic = async (on: boolean) => {
    if (on && audio.current?.readyState !== "live") {
      const track = await acquire("audio");
      if (!track) return;
      audio.current?.stop();
      audio.current = track;
      call.current?.setTrack("audio", track);
    }
    if (audio.current) audio.current.enabled = on;
    setMicOn(on);
  };

  const setCam = async (on: boolean) => {
    const track = on ? await acquire("video") : null;
    // After the wait, so two quick taps can't leave a first camera running.
    video.current?.stop();
    video.current = track;
    call.current?.setTrack("video", track);
    setCamera(track ? new MediaStream([track]) : null);
    // Unplugged, or taken away by the system.
    track?.addEventListener("ended", () => {
      if (video.current !== track) return;
      video.current = null;
      call.current?.setTrack("video", null);
      setCamera(null);
    });
  };

  const full = members.filter((m) => m.call && m.id !== myId).length >= MAX_IN_CALL;

  const join = async () => {
    if (!myId || inCall || full) return;
    call.current = new PartyCall({ myId, send, onPeers: setPeers });
    setInCall(true);
    // Without a microphone you are still in, listening.
    await setMic(true);
  };

  const cam = camera !== null;
  useEffect(() => {
    if (myId) announce({ call: inCall, mic, cam });
  }, [myId, inCall, mic, cam, announce]);

  useEffect(() => {
    if (inCall) call.current?.setRoom(members);
  }, [inCall, members]);

  const receive = useCallback((signal: CallSignal) => void call.current?.receive(signal), []);

  const supported = useMemo(
    () => typeof RTCPeerConnection !== "undefined" && !!navigator.mediaDevices?.getUserMedia,
    []
  );

  return { supported, inCall, full, mic, camera, peers, error, join, leave, setMic, setCam, receive };
}

export type PartyCallControls = ReturnType<typeof usePartyCall>;
