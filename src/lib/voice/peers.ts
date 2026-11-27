import type { VoiceSignal, VoiceTransport } from "@/lib/data/types";
import { unwatchLevel, watchLevel } from "./levels";

/**
 * The voice lines themselves: one direct connection per person in earshot.
 *
 * The sound travels straight between the two browsers. The only thing that
 * goes through Pookies is the handshake, over each person's private inbox.
 *
 * Who should be connected is decided in `rules.ts`; this module only opens and
 * closes the lines it is told to, and plays what comes back.
 */

/** Public relays that help two browsers find each other. No audio passes through them. */
const ICE_SERVERS: RTCIceServer[] = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];

interface Line {
  peer: RTCPeerConnection;
  audio: HTMLAudioElement;
  /** We made the offer, so we answer their questions rather than asking our own. */
  caller: boolean;
  /** Candidates that turned up before the other side's description did. */
  waiting: RTCIceCandidateInit[];
}

const lines = new Map<string, Line>();
let transport: VoiceTransport | null = null;
let mine: MediaStream | null = null;
let me = "";
const listeners = new Set<() => void>();

function publish(): void {
  for (const listener of listeners) listener();
}

/** Who we currently have a voice line to. */
export function subscribeLines(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let snapshot: readonly string[] = [];

export function connectedPeers(): readonly string[] {
  return snapshot;
}

export function noPeers(): readonly string[] {
  return EMPTY;
}

const EMPTY: readonly string[] = [];

function refreshSnapshot(): void {
  snapshot = [...lines.keys()];
  publish();
}

/**
 * Starts voice for this browser. Called when the microphone goes on, and again
 * if the stream is replaced.
 */
export function startVoice(userId: string, stream: MediaStream, carrier: VoiceTransport): void {
  me = userId;
  mine = stream;
  transport = carrier;
  // Put the new microphone on any line already open.
  for (const line of lines.values()) replaceTrack(line, stream);
}

/** Closes every line and forgets the microphone. */
export function stopVoice(): void {
  for (const [id] of lines) hangUp(id, true);
  mine = null;
  transport = null;
  refreshSnapshot();
}

function replaceTrack(line: Line, stream: MediaStream): void {
  const [track] = stream.getAudioTracks();
  if (!track) return;
  const sender = line.peer.getSenders().find((candidate) => candidate.track?.kind === "audio");
  if (sender) void sender.replaceTrack(track);
  else line.peer.addTrack(track, stream);
}

/**
 * Opens lines to everyone in `group` and closes the rest. Safe to call often:
 * it only acts on the difference.
 */
export function syncPeers(group: readonly string[]): void {
  if (!mine || !transport) {
    if (lines.size > 0) stopVoice();
    return;
  }
  const wanted = new Set(group);
  for (const id of [...lines.keys()]) {
    if (!wanted.has(id)) hangUp(id, true);
  }
  for (const id of wanted) {
    if (!lines.has(id)) void call(id);
  }
  refreshSnapshot();
}

/**
 * Only one of the two makes the offer, or both would talk over each other.
 * Comparing the two ids is arbitrary but something both sides agree on.
 */
function iAmCaller(other: string): boolean {
  return me < other;
}

function open(other: string, caller: boolean): Line | null {
  if (!mine || !transport) return null;
  const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  const audio = new Audio();
  audio.autoplay = true;
  // The person's own voice is never played back to them.
  const line: Line = { peer, audio, caller, waiting: [] };

  for (const track of mine.getAudioTracks()) peer.addTrack(track, mine);

  peer.onicecandidate = (event) => {
    if (event.candidate) {
      transport?.send(other, { kind: "ice", candidate: event.candidate.toJSON() });
    }
  };
  peer.ontrack = (event) => {
    const [remote] = event.streams;
    if (remote) {
      audio.srcObject = remote;
      // Listen to what's arriving, so their name tag can ring while they talk.
      watchLevel(other, remote);
      // Autoplay is allowed here because switching voice on was a tap.
      void audio.play().catch(() => {
        // Blocked anyway: the next tap anywhere will let it through.
      });
    }
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === "failed" || peer.connectionState === "closed") {
      hangUp(other, false);
      refreshSnapshot();
    }
  };

  lines.set(other, line);
  return line;
}

async function call(other: string): Promise<void> {
  const caller = iAmCaller(other);
  const line = open(other, caller);
  if (!line || !transport) return;
  // The one who doesn't call just waits: their side opens on the offer.
  if (!caller) return;
  try {
    const offer = await line.peer.createOffer();
    await line.peer.setLocalDescription(offer);
    transport.send(other, { kind: "offer", sdp: offer.sdp });
  } catch {
    hangUp(other, false);
  }
}

/** Handles one handshake message from the other side. */
export async function onVoiceSignal(signal: VoiceSignal): Promise<void> {
  const other = signal.from;
  if (signal.kind === "hangup") {
    hangUp(other, false);
    refreshSnapshot();
    return;
  }
  if (!mine || !transport) return;

  let line = lines.get(other);
  if (!line) {
    // They called us before our own rules caught up; answer anyway.
    if (signal.kind !== "offer") return;
    line = open(other, false) ?? undefined;
    if (!line) return;
    refreshSnapshot();
  }

  try {
    if (signal.kind === "offer" && signal.sdp) {
      await line.peer.setRemoteDescription({ type: "offer", sdp: signal.sdp });
      await drainCandidates(line);
      const answer = await line.peer.createAnswer();
      await line.peer.setLocalDescription(answer);
      transport.send(other, { kind: "answer", sdp: answer.sdp });
      return;
    }
    if (signal.kind === "answer" && signal.sdp) {
      await line.peer.setRemoteDescription({ type: "answer", sdp: signal.sdp });
      await drainCandidates(line);
      return;
    }
    if (signal.kind === "ice" && signal.candidate) {
      const candidate = signal.candidate as RTCIceCandidateInit;
      // Candidates can arrive before the description they belong to.
      if (line.peer.remoteDescription) await line.peer.addIceCandidate(candidate);
      else line.waiting.push(candidate);
    }
  } catch {
    // A failed handshake just means no line; the rules will try again.
    hangUp(other, false);
    refreshSnapshot();
  }
}

async function drainCandidates(line: Line): Promise<void> {
  const held = line.waiting.splice(0);
  for (const candidate of held) {
    try {
      await line.peer.addIceCandidate(candidate);
    } catch {
      // One bad candidate doesn't sink the call.
    }
  }
}

function hangUp(other: string, tell: boolean): void {
  const line = lines.get(other);
  if (!line) return;
  if (tell) transport?.send(other, { kind: "hangup" });
  unwatchLevel(other);
  line.peer.onicecandidate = null;
  line.peer.ontrack = null;
  line.peer.onconnectionstatechange = null;
  line.peer.close();
  line.audio.srcObject = null;
  lines.delete(other);
}

/** The live audio coming from one person, for the speaking ring. */
export function remoteStream(other: string): MediaStream | null {
  const source = lines.get(other)?.audio.srcObject;
  return source instanceof MediaStream ? source : null;
}
