import { describe, expect, it } from "vitest";
import { SAY_MAX, cleanSay, inboxTopic, knockVerdict, validateSay } from "./rules";

const base = { isYou: false, alreadyTalking: false };

describe("knockVerdict", () => {
  it("opens the chat straight away when they're free", () => {
    expect(knockVerdict({ ...base, status: "online" })).toEqual({ kind: "open" });
  });

  it("asks first when they're busy or away", () => {
    expect(knockVerdict({ ...base, status: "busy" })).toEqual({ kind: "ask" });
    expect(knockVerdict({ ...base, status: "away" })).toEqual({ kind: "ask" });
  });

  it("refuses outright during focus time", () => {
    expect(knockVerdict({ ...base, status: "focus" })).toEqual({ kind: "no", reason: "focus" });
  });

  it("refuses someone who isn't in the office", () => {
    expect(knockVerdict({ ...base, status: "offline" })).toEqual({ kind: "no", reason: "offline" });
  });

  it("refuses knocking on yourself", () => {
    expect(knockVerdict({ ...base, isYou: true, status: "online" })).toEqual({
      kind: "no",
      reason: "yourself",
    });
  });

  it("holds you to one conversation at a time", () => {
    expect(knockVerdict({ ...base, alreadyTalking: true, status: "online" })).toEqual({
      kind: "no",
      reason: "already",
    });
  });

  it("checks who you are before anything about them", () => {
    // Yourself beats every other reason, so the message is never confusing.
    expect(knockVerdict({ isYou: true, alreadyTalking: true, status: "focus" })).toEqual({
      kind: "no",
      reason: "yourself",
    });
  });
});

describe("chat lines", () => {
  it("refuses an empty line, however it was typed", () => {
    expect(validateSay("").ok).toBe(false);
    expect(validateSay("   ").ok).toBe(false);
    expect(validateSay("\n\t").ok).toBe(false);
  });

  it("accepts an ordinary line", () => {
    expect(validateSay("Morning!").ok).toBe(true);
  });

  it("trims a line down to the limit rather than losing it", () => {
    const long = "x".repeat(SAY_MAX + 50);
    expect(cleanSay(long).length).toBe(SAY_MAX);
    expect(validateSay(long).ok).toBe(true);
  });
});

describe("inboxTopic", () => {
  it("names one inbox per person per office", () => {
    expect(inboxTopic("w1", "u1")).toBe("talk:w1:u1");
    expect(inboxTopic("w1", "u2")).not.toBe(inboxTopic("w1", "u1"));
    expect(inboxTopic("w2", "u1")).not.toBe(inboxTopic("w1", "u1"));
  });
});
