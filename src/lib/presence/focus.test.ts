import { describe, expect, it } from "vitest";
import {
  FOCUS_MAX_MINUTES,
  FOCUS_MIN_MINUTES,
  focusBackIn,
  focusMinutesLeft,
  isFocusing,
  validateFocusMinutes,
} from "./focus";

const NOW = 1_700_000_000_000;

describe("isFocusing", () => {
  it("is false when there is no session", () => {
    expect(isFocusing(null, NOW)).toBe(false);
  });

  it("runs until the finishing time, then stops on its own", () => {
    expect(isFocusing(NOW + 1, NOW)).toBe(true);
    expect(isFocusing(NOW, NOW)).toBe(false);
    expect(isFocusing(NOW - 1, NOW)).toBe(false);
  });
});

describe("focusMinutesLeft", () => {
  it("is 0 once the session is over", () => {
    expect(focusMinutesLeft(null, NOW)).toBe(0);
    expect(focusMinutesLeft(NOW - 60_000, NOW)).toBe(0);
  });

  it("rounds part-minutes up, so it never says 0 while still running", () => {
    expect(focusMinutesLeft(NOW + 1, NOW)).toBe(1);
    expect(focusMinutesLeft(NOW + 60_000, NOW)).toBe(1);
    expect(focusMinutesLeft(NOW + 61_000, NOW)).toBe(2);
    expect(focusMinutesLeft(NOW + 25 * 60_000, NOW)).toBe(25);
  });
});

describe("focusBackIn", () => {
  it("says nothing when the session is over", () => {
    expect(focusBackIn(null, NOW)).toBe("");
    expect(focusBackIn(NOW, NOW)).toBe("");
  });

  it("counts in minutes under the hour", () => {
    expect(focusBackIn(NOW + 7 * 60_000, NOW)).toBe("back in 7 min");
    expect(focusBackIn(NOW + 59 * 60_000, NOW)).toBe("back in 59 min");
  });

  it("switches to hours and minutes past the hour", () => {
    expect(focusBackIn(NOW + 60 * 60_000, NOW)).toBe("back in 1h 00m");
    expect(focusBackIn(NOW + 65 * 60_000, NOW)).toBe("back in 1h 05m");
    expect(focusBackIn(NOW + 180 * 60_000, NOW)).toBe("back in 3h 00m");
  });
});

describe("validateFocusMinutes", () => {
  it("accepts the lengths the database allows", () => {
    expect(validateFocusMinutes(FOCUS_MIN_MINUTES).ok).toBe(true);
    expect(validateFocusMinutes(25).ok).toBe(true);
    expect(validateFocusMinutes(FOCUS_MAX_MINUTES).ok).toBe(true);
  });

  it("refuses anything outside them, matching start_focus", () => {
    expect(validateFocusMinutes(FOCUS_MIN_MINUTES - 1).ok).toBe(false);
    expect(validateFocusMinutes(FOCUS_MAX_MINUTES + 1).ok).toBe(false);
    expect(validateFocusMinutes(0).ok).toBe(false);
    expect(validateFocusMinutes(-25).ok).toBe(false);
  });

  it("refuses numbers that aren't whole minutes", () => {
    expect(validateFocusMinutes(25.5).ok).toBe(false);
    expect(validateFocusMinutes(Number.NaN).ok).toBe(false);
    expect(validateFocusMinutes(Number.POSITIVE_INFINITY).ok).toBe(false);
  });
});
