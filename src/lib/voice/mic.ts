/**
 * The microphone switch.
 *
 * Off until someone turns it on, and the choice is remembered in this browser
 * — but never turned on by itself on a later visit without asking, because the
 * browser will not hand over a microphone without a tap anyway.
 *
 * This owns only the microphone. Who can hear whom is decided in `rules.ts`,
 * and the connections live in `peers.ts`.
 */

const STORAGE_KEY = "pookies-voice";

export type MicState =
  /** Off, and nothing has gone wrong. */
  | { on: false; error: string | null }
  /** Asking the browser for the microphone. */
  | { on: false; asking: true; error: null }
  /** Live, with a stream to send. */
  | { on: true; stream: MediaStream; muted: boolean; error: null };

let state: MicState = { on: false, error: null };
const listeners = new Set<() => void>();

function publish(): void {
  for (const listener of listeners) listener();
}

export function subscribeMic(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function micState(): MicState {
  return state;
}

/** For the server render, where there is no microphone at all. */
export function micOffState(): MicState {
  return OFF;
}

const OFF: MicState = { on: false, error: null };

/** Whether this browser was last left with voice on, as a hint for the button. */
export function micRemembered(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

function remember(on: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // Private browsing: the switch just won't be remembered.
  }
}

/**
 * Asks for the microphone and goes live. Returns true once there is a stream.
 * Saying no to the browser prompt is not an error worth shouting about, so it
 * comes back as a short message on the state.
 */
export async function startMic(): Promise<boolean> {
  if (state.on) return true;
  state = { on: false, asking: true, error: null };
  publish();

  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    state = { on: false, error: "This browser won't share a microphone." };
    publish();
    return false;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    state = { on: true, stream, muted: false, error: null };
    remember(true);
    publish();
    return true;
  } catch (error) {
    const denied =
      error instanceof DOMException &&
      (error.name === "NotAllowedError" || error.name === "SecurityError");
    state = {
      on: false,
      error: denied
        ? "Pookies needs your microphone. Allow it in your browser, then try again."
        : "No microphone found.",
    };
    remember(false);
    publish();
    return false;
  }
}

/** Hangs up the microphone and releases it, so the browser's light goes out. */
export function stopMic(): void {
  if (state.on) {
    for (const track of state.stream.getTracks()) track.stop();
  }
  state = OFF;
  remember(false);
  publish();
}

/** Keeps the microphone open but stops sending sound. */
export function setMuted(muted: boolean): void {
  if (!state.on) return;
  for (const track of state.stream.getAudioTracks()) track.enabled = !muted;
  state = { ...state, muted };
  publish();
}

/** Clears a message after it has been read, so it doesn't linger. */
export function clearMicError(): void {
  if (!state.on && state.error !== null) {
    state = OFF;
    publish();
  }
}
