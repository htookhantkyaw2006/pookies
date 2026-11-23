import type { OfficeConnection } from "@/lib/data/types";

/** The health of the live realtime link, as the store sees it right now. */
export interface LinkHealth {
  /** The office connection phase; we only revive a tab that should be in an office. */
  phase: OfficeConnection["phase"];
  /** Whether the WebSocket to Supabase is currently connected. */
  socketConnected: boolean;
  /** The presence channel's state (RealtimeChannel.state), or null if there is no channel. */
  channelState: string | null;
}

/**
 * Presence rides on a WebSocket that browsers throttle in a background tab, so
 * a tab that was hidden or asleep can be dropped by the Supabase server. This
 * is the safety-net check: it says whether a tab that should be in an office
 * needs its live channel rebuilt — when the socket is down, or the channel has
 * settled into a dead state. A channel still "joining" or "leaving" is left to
 * finish on its own, so the check never churns a connection that is recovering.
 *
 * (Returning to the foreground, or the network coming back, rebuilds the link
 * outright instead of going through this; see the store's revive handlers.)
 */
export function needsRevive(health: LinkHealth): boolean {
  if (health.phase !== "ready") return false;
  if (!health.socketConnected) return true;
  return (
    health.channelState === null ||
    health.channelState === "closed" ||
    health.channelState === "errored"
  );
}
