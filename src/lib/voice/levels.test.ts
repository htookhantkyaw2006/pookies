import { describe, expect, it } from "vitest";
import { HANG_MS, SPEAKING_RMS, loudnessOf, stillSpeaking } from "./levels";

/** A slice of sound at a steady distance either side of the middle (128). */
function tone(away: number, length = 256): Uint8Array {
  return Uint8Array.from({ length }, (_, index) =>
    index % 2 === 0 ? 128 + away : 128 - away,
  );
}

describe("loudnessOf", () => {
  it("is zero for silence", () => {
    expect(loudnessOf(tone(0))).toBe(0);
    expect(loudnessOf(new Uint8Array())).toBe(0);
  });

  it("grows with the sound", () => {
    const quiet = loudnessOf(tone(2));
    const middling = loudnessOf(tone(20));
    const loud = loudnessOf(tone(100));
    expect(quiet).toBeLessThan(middling);
    expect(middling).toBeLessThan(loud);
  });

  it("tops out at about 1 for the loudest possible sound", () => {
    expect(loudnessOf(tone(128))).toBeCloseTo(1, 5);
  });

  it("reads the same however the sound is turned", () => {
    // Mirroring the wave doesn't change how loud it is.
    expect(loudnessOf(tone(40))).toBeCloseTo(loudnessOf(tone(-40)), 10);
  });
});

describe("stillSpeaking", () => {
  const NOW = 10_000;

  it("is true while they are loud enough", () => {
    expect(stillSpeaking(SPEAKING_RMS, 0, NOW)).toBe(true);
    expect(stillSpeaking(SPEAKING_RMS + 0.1, 0, NOW)).toBe(true);
  });

  it("is false for room noise below the line", () => {
    expect(stillSpeaking(SPEAKING_RMS - 0.001, 0, NOW)).toBe(false);
  });

  it("bridges the gaps between words", () => {
    expect(stillSpeaking(0, NOW - 100, NOW)).toBe(true);
    expect(stillSpeaking(0, NOW - (HANG_MS - 1), NOW)).toBe(true);
  });

  it("lets go once they have really stopped", () => {
    expect(stillSpeaking(0, NOW - HANG_MS, NOW)).toBe(false);
    expect(stillSpeaking(0, NOW - HANG_MS - 500, NOW)).toBe(false);
  });

  it("stays quiet for someone who has never spoken", () => {
    expect(stillSpeaking(0, 0, NOW)).toBe(false);
  });
});
