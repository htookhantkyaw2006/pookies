/**
 * Who is speaking right now.
 *
 * Each browser listens to the sound it already has — its own microphone and
 * whatever is arriving from the people in earshot — and works out who is
 * talking. Nothing extra travels over the network for this.
 */

/** Loud enough to count as talking rather than room noise. */
export const SPEAKING_RMS = 0.022;
/** Keep showing someone as speaking this long after they go quiet, so the ring doesn't flicker between words. */
export const HANG_MS = 320;

/** How loud a slice of sound is, from a time-domain reading (0 is silence). */
export function loudnessOf(samples: Uint8Array): number {
  if (samples.length === 0) return 0;
  let total = 0;
  for (const sample of samples) {
    // 128 is the middle; anything either side of it is sound.
    const away = (sample - 128) / 128;
    total += away * away;
  }
  return Math.sqrt(total / samples.length);
}

/**
 * Whether to show someone as speaking. Pauses between words are bridged by
 * `HANG_MS`, so the ring holds steady through a sentence.
 */
export function stillSpeaking(loudness: number, lastLoudAt: number, now: number): boolean {
  if (loudness >= SPEAKING_RMS) return true;
  return lastLoudAt > 0 && now - lastLoudAt < HANG_MS;
}

interface Watched {
  analyser: AnalyserNode;
  samples: Uint8Array<ArrayBuffer>;
  source: MediaStreamAudioSourceNode;
  lastLoudAt: number;
}

const watched = new Map<string, Watched>();
let context: AudioContext | null = null;
let speaking: ReadonlySet<string> = new Set();

function audioContext(): AudioContext | null {
  if (context) return context;
  if (typeof window === "undefined") return null;
  try {
    context = new AudioContext();
    return context;
  } catch {
    return null;
  }
}

/** Starts watching one person's sound. Safe to call again for the same person. */
export function watchLevel(id: string, stream: MediaStream): void {
  const ctx = audioContext();
  if (!ctx || watched.has(id)) return;
  try {
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.4;
    // Deliberately not connected onward: the <audio> element does the playing,
    // and connecting here as well would double it up.
    source.connect(analyser);
    watched.set(id, {
      analyser,
      samples: new Uint8Array(analyser.fftSize),
      source,
      lastLoudAt: 0,
    });
  } catch {
    // No analyser for this one: they simply never show a speaking ring.
  }
}

export function unwatchLevel(id: string): void {
  const entry = watched.get(id);
  if (!entry) return;
  try {
    entry.source.disconnect();
    entry.analyser.disconnect();
  } catch {
    // Already torn down.
  }
  watched.delete(id);
  if (speaking.has(id)) {
    const next = new Set(speaking);
    next.delete(id);
    speaking = next;
  }
}

export function unwatchAll(): void {
  for (const id of [...watched.keys()]) unwatchLevel(id);
  speaking = new Set();
}

/**
 * Takes a fresh reading of everyone being watched. Called from the draw loop,
 * which already runs every frame.
 */
export function sampleLevels(now = Date.now()): void {
  if (watched.size === 0) {
    if (speaking.size > 0) speaking = new Set();
    return;
  }
  const next = new Set<string>();
  for (const [id, entry] of watched) {
    entry.analyser.getByteTimeDomainData(entry.samples);
    const loudness = loudnessOf(entry.samples);
    if (loudness >= SPEAKING_RMS) entry.lastLoudAt = now;
    if (stillSpeaking(loudness, entry.lastLoudAt, now)) next.add(id);
  }
  // Keep the same object while nothing changes, so nothing redraws needlessly.
  if (next.size !== speaking.size || [...next].some((id) => !speaking.has(id))) {
    speaking = next;
  }
}

export function speakingNow(): ReadonlySet<string> {
  return speaking;
}

const NOBODY: ReadonlySet<string> = new Set();

export function nobodySpeaking(): ReadonlySet<string> {
  return NOBODY;
}
