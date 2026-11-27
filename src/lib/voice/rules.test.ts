import { describe, expect, it } from "vitest";
import {
  KEEP_EXTRA,
  SEATED_RANGE,
  WALK_RANGE,
  canHear,
  voiceGroup,
  type VoicePerson,
} from "./rules";

function person(over: Partial<VoicePerson> & { id: string }): VoicePerson {
  return {
    x: 0,
    y: 0,
    voiceOn: true,
    focusing: false,
    seated: false,
    zone: "desks",
    ...over,
  };
}

const NOBODY = new Set<string>();

describe("canHear", () => {
  it("needs both microphones on", () => {
    const a = person({ id: "a" });
    expect(canHear(a, person({ id: "b", x: 10 }))).toBe(true);
    expect(canHear(a, person({ id: "b", x: 10, voiceOn: false }))).toBe(false);
    expect(canHear(person({ id: "a", voiceOn: false }), person({ id: "b", x: 10 }))).toBe(false);
  });

  it("never connects you to yourself", () => {
    expect(canHear(person({ id: "a" }), person({ id: "a" }))).toBe(false);
  });

  it("carries about three tiles when walking", () => {
    const a = person({ id: "a" });
    expect(canHear(a, person({ id: "b", x: WALK_RANGE - 1 }))).toBe(true);
    expect(canHear(a, person({ id: "b", x: WALK_RANGE + 1 }))).toBe(false);
  });

  it("reaches further when both are sitting, so a table hears each other", () => {
    const far = SEATED_RANGE - 1;
    expect(canHear(person({ id: "a", seated: true }), person({ id: "b", x: far, seated: true }))).toBe(true);
    // One of them standing up drops it back to walking range.
    expect(canHear(person({ id: "a", seated: true }), person({ id: "b", x: far }))).toBe(false);
  });

  it("holds on a little longer once connected, so walking the edge doesn't stutter", () => {
    const a = person({ id: "a" });
    const edge = person({ id: "b", x: WALK_RANGE + KEEP_EXTRA - 1 });
    expect(canHear(a, edge)).toBe(false);
    expect(canHear(a, edge, true)).toBe(true);
    // But not for ever.
    expect(canHear(a, person({ id: "b", x: WALK_RANGE + KEEP_EXTRA + 1 }), true)).toBe(false);
  });

  it("puts the whole meeting room together, however far apart", () => {
    const a = person({ id: "a", zone: "meeting" });
    const b = person({ id: "b", x: 5000, zone: "meeting" });
    expect(canHear(a, b)).toBe(true);
    // Only when both are actually in it.
    expect(canHear(a, person({ id: "b", x: 5000, zone: "desks" }))).toBe(false);
  });

  it("keeps the quiet rooms quiet, even standing together", () => {
    for (const zone of ["focus", "nap"] as const) {
      expect(canHear(person({ id: "a", zone }), person({ id: "b", x: 10, zone }))).toBe(false);
      // And it is enough for one of the two to be in there.
      expect(canHear(person({ id: "a", zone }), person({ id: "b", x: 10 }))).toBe(false);
    }
  });

  it("leaves anyone in a focus session alone", () => {
    expect(canHear(person({ id: "a", focusing: true }), person({ id: "b", x: 10 }))).toBe(false);
    expect(canHear(person({ id: "a" }), person({ id: "b", x: 10, focusing: true }))).toBe(false);
  });
});

describe("voiceGroup", () => {
  const me = person({ id: "me" });

  it("is empty when your own microphone is off", () => {
    expect(voiceGroup(person({ id: "me", voiceOn: false }), [person({ id: "a", x: 10 })], NOBODY, 6))
      .toEqual([]);
  });

  it("is empty while you are focusing or in a quiet room", () => {
    const near = [person({ id: "a", x: 10 })];
    expect(voiceGroup(person({ id: "me", focusing: true }), near, NOBODY, 6)).toEqual([]);
    expect(voiceGroup(person({ id: "me", zone: "nap" }), near, NOBODY, 6)).toEqual([]);
  });

  it("picks up everyone in range", () => {
    const group = voiceGroup(me, [person({ id: "a", x: 10 }), person({ id: "b", x: 20 })], NOBODY, 6);
    expect(group.sort()).toEqual(["a", "b"]);
  });

  it("leaves out anyone too far away", () => {
    expect(voiceGroup(me, [person({ id: "far", x: 10_000 })], NOBODY, 6)).toEqual([]);
  });

  it("keeps the nearest when more people are around than the cap allows", () => {
    const crowd = [
      person({ id: "far", x: 140 }),
      person({ id: "near", x: 10 }),
      person({ id: "mid", x: 80 }),
    ];
    expect(voiceGroup(me, crowd, NOBODY, 2)).toEqual(["near", "mid"]);
  });

  it("lets someone already connected drift further before being dropped", () => {
    const drifting = [person({ id: "a", x: WALK_RANGE + KEEP_EXTRA - 1 })];
    expect(voiceGroup(me, drifting, NOBODY, 6)).toEqual([]);
    expect(voiceGroup(me, drifting, new Set(["a"]), 6)).toEqual(["a"]);
  });

  it("holds nobody when the cap is zero", () => {
    expect(voiceGroup(me, [person({ id: "a", x: 10 })], NOBODY, 0)).toEqual([]);
  });
});
