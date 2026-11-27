import type { ZoneKind } from "@/lib/world/map";

/**
 * Who can hear whom.
 *
 * Voice follows where people are standing, so this is the one place that
 * decides it. Everything is pure, so the map, the connections and the tests
 * all agree, and nothing here touches a microphone or a network.
 */

/** Walking past someone: roughly three tiles (a tile is 48px). */
export const WALK_RANGE = 150;
/** Sitting together reaches further, so a whole table hears each other. */
export const SEATED_RANGE = 250;
/**
 * Once connected, people stay connected a little further out than it took to
 * join. Without this, pacing on the edge of a group makes the audio stutter.
 */
export const KEEP_EXTRA = 60;

/** Rooms where nobody is heard, however close they stand. */
const QUIET_ZONES: readonly ZoneKind[] = ["focus", "nap"];
/** Rooms where everyone in the room hears everyone, however far apart. */
const ROOM_WIDE_ZONES: readonly ZoneKind[] = ["meeting"];

/** One person, as the voice rules need to see them. */
export interface VoicePerson {
  id: string;
  x: number;
  y: number;
  /** Their microphone is switched on. */
  voiceOn: boolean;
  /** They are in a focus session, so they are left alone. */
  focusing: boolean;
  /** Sitting down, which widens their reach to the rest of the table. */
  seated: boolean;
  /** The room they are standing in, if any. */
  zone: ZoneKind | null;
}

/**
 * Whether these two should be able to hear each other. `already` is true when
 * they are connected now, which lets them drift a little further apart before
 * being cut off.
 */
export function canHear(a: VoicePerson, b: VoicePerson, already = false): boolean {
  if (a.id === b.id) return false;
  if (!a.voiceOn || !b.voiceOn) return false;
  // Focus time is left alone, exactly as it is for knocking.
  if (a.focusing || b.focusing) return false;
  // The quiet rooms stay quiet, even for two people standing together.
  if (isQuiet(a.zone) || isQuiet(b.zone)) return false;

  // A meeting is the whole room, wherever people are sitting in it.
  if (a.zone !== null && a.zone === b.zone && ROOM_WIDE_ZONES.includes(a.zone)) return true;

  const reach = (a.seated && b.seated ? SEATED_RANGE : WALK_RANGE) + (already ? KEEP_EXTRA : 0);
  return Math.hypot(a.x - b.x, a.y - b.y) <= reach;
}

function isQuiet(zone: ZoneKind | null): boolean {
  return zone !== null && QUIET_ZONES.includes(zone);
}

/**
 * Everyone `me` should be hearing right now, nearest first. `connected` is who
 * we already have a line to, so they keep the benefit of the wider reach.
 *
 * `limit` caps how many run at once: each one is its own connection, and a
 * crowded room would otherwise bog the browser down.
 */
export function voiceGroup(
  me: VoicePerson,
  others: readonly VoicePerson[],
  connected: ReadonlySet<string>,
  limit: number,
): string[] {
  if (!me.voiceOn || me.focusing || isQuiet(me.zone)) return [];
  return others
    .filter((person) => canHear(me, person, connected.has(person.id)))
    .map((person) => ({ id: person.id, away: Math.hypot(me.x - person.x, me.y - person.y) }))
    // Nearest first, so the cap keeps the people you're most likely talking to.
    .sort((one, two) => one.away - two.away)
    .slice(0, Math.max(0, limit))
    .map((person) => person.id);
}
