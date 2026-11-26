import type { ActionResult, DisplayStatus } from "@/lib/data/types";
import { cleanLine } from "@/lib/data/rules";

/** The longest one chat line can be. Plenty for a quick back-and-forth. */
export const SAY_MAX = 300;

/** What a tap on a teammate can do, decided by the status the room shows. */
export type KnockVerdict =
  /** They're free: the chatbox opens for both of you straight away. */
  | { kind: "open" }
  /** They're heads-down: send a request they can accept or turn down. */
  | { kind: "ask" }
  /** Nothing doing, and why. */
  | { kind: "no"; reason: "focus" | "offline" | "yourself" | "already" };

/**
 * The knock rules, in one place so the map, the person card and the tests all
 * agree. Focus time is the only status that refuses outright — being busy or
 * away just means asking first.
 */
export function knockVerdict(input: {
  status: DisplayStatus;
  isYou: boolean;
  /** True when you're already in a conversation: one at a time. */
  alreadyTalking: boolean;
}): KnockVerdict {
  if (input.isYou) return { kind: "no", reason: "yourself" };
  if (input.alreadyTalking) return { kind: "no", reason: "already" };
  switch (input.status) {
    case "online":
      return { kind: "open" };
    case "busy":
    case "away":
      return { kind: "ask" };
    case "focus":
      return { kind: "no", reason: "focus" };
    case "offline":
      return { kind: "no", reason: "offline" };
  }
}

/** Tidies a chat line the way the rest of the app tidies single-line text. */
export function cleanSay(text: string): string {
  return cleanLine(text, SAY_MAX);
}

/** An empty line is nothing to send; an over-long one is refused. */
export function validateSay(text: string): ActionResult {
  const cleaned = cleanSay(text);
  if (cleaned.length === 0) return { ok: false, error: "Type something first." };
  if (cleaned.length > SAY_MAX) return { ok: false, error: `Keep it to ${SAY_MAX} characters.` };
  return { ok: true };
}

/**
 * The topic of someone's talk inbox. Everyone listens to their own and writes
 * to the other person's, so a conversation never travels on the office-wide
 * channel where the rest of the room could read it.
 */
export function inboxTopic(workspaceId: string, userId: string): string {
  return `talk:${workspaceId}:${userId}`;
}
