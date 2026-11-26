/**
 * Focus time: a stretch of quiet that nobody can knock on.
 *
 * A focus session is only a finishing time, so it lapses on its own with no
 * clock running anywhere. Everything here is pure and takes `now`, so the
 * screens, the knock rules and the tests all agree on when a session is over.
 */

/** The lengths offered in the UI, in minutes. */
export const FOCUS_CHOICES = [25, 50] as const;

/** Matches the limits `start_focus` enforces in the database. */
export const FOCUS_MIN_MINUTES = 5;
export const FOCUS_MAX_MINUTES = 180;

/** True while a focus session is still running. */
export function isFocusing(focusUntil: number | null, now: number): boolean {
  return focusUntil !== null && focusUntil > now;
}

/** Whole minutes still to go, rounded up; 0 once the session is over. */
export function focusMinutesLeft(focusUntil: number | null, now: number): number {
  if (!isFocusing(focusUntil, now)) return 0;
  return Math.ceil(((focusUntil as number) - now) / 60_000);
}

/**
 * How long until they're back, for a label on the map: "back in 7 min",
 * "back in 1h 05m". Empty when the session is over.
 */
export function focusBackIn(focusUntil: number | null, now: number): string {
  const left = focusMinutesLeft(focusUntil, now);
  if (left === 0) return "";
  if (left < 60) return `back in ${left} min`;
  const hours = Math.floor(left / 60);
  const minutes = left % 60;
  return `back in ${hours}h ${String(minutes).padStart(2, "0")}m`;
}

/** The database refuses anything outside its limits; say so before asking. */
export function validateFocusMinutes(minutes: number): { ok: true } | { ok: false; error: string } {
  if (!Number.isFinite(minutes) || !Number.isInteger(minutes)) {
    return { ok: false, error: "Pick how long to focus for." };
  }
  if (minutes < FOCUS_MIN_MINUTES || minutes > FOCUS_MAX_MINUTES) {
    return { ok: false, error: "A focus session runs from 5 minutes to 3 hours." };
  }
  return { ok: true };
}
