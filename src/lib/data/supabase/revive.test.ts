import { describe, expect, it } from "vitest";
import { needsRevive } from "./revive";

describe("needsRevive (safety-net link check)", () => {
  it("leaves a healthy, joined link alone", () => {
    expect(
      needsRevive({ phase: "ready", socketConnected: true, channelState: "joined" }),
    ).toBe(false);
  });

  it("rebuilds when the socket is down, whatever the channel says", () => {
    expect(
      needsRevive({ phase: "ready", socketConnected: false, channelState: "joined" }),
    ).toBe(true);
    expect(
      needsRevive({ phase: "ready", socketConnected: false, channelState: null }),
    ).toBe(true);
  });

  it("rebuilds a channel that has died but a socket that is still up", () => {
    expect(
      needsRevive({ phase: "ready", socketConnected: true, channelState: "closed" }),
    ).toBe(true);
    expect(
      needsRevive({ phase: "ready", socketConnected: true, channelState: "errored" }),
    ).toBe(true);
    expect(
      needsRevive({ phase: "ready", socketConnected: true, channelState: null }),
    ).toBe(true);
  });

  it("leaves a link that is still joining or leaving to finish on its own", () => {
    expect(
      needsRevive({ phase: "ready", socketConnected: true, channelState: "joining" }),
    ).toBe(false);
    expect(
      needsRevive({ phase: "ready", socketConnected: true, channelState: "leaving" }),
    ).toBe(false);
  });

  it("never revives a tab that isn't in an office", () => {
    for (const phase of ["loading", "signed-out", "error"] as const) {
      expect(needsRevive({ phase, socketConnected: false, channelState: null })).toBe(false);
    }
  });
});
