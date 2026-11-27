import { dateKeyInZone } from "@/lib/dates";
import { PLANT_IDS } from "@/lib/world/map";
import { validateFocusMinutes } from "@/lib/presence/focus";
import { latestEntryByUser, resolvePresence } from "@/lib/presence/derive";
import { cleanSay, knockVerdict, validateSay } from "@/lib/talk/rules";
import {
  BOARD_MAX,
  CHECKIN_FIELD_MAX,
  INVITE_LIFETIME_MS,
  NAME_MAX,
  NOTE_MAX,
  WORKSPACE_NAME_MAX,
  canChangeRole,
  canRemoveMember,
  cleanLine,
  cleanText,
  validateCheckIn,
  validateName,
  canRemovePhoto,
  randomPose,
  validatePhoto,
  validateCode,
  validateScore,
  withPhoto,
  withScore,
  PHOTO_GAP_MS,
} from "../rules";
import type {
  ActionResult,
  CheckIn,
  Invite,
  OfficeActions,
  OfficeConnection,
  OfficeState,
  OfficeStore,
  Role,
} from "../types";
import { LOCAL_CONNECTION_ID, createSeed } from "./seed";
import { simulateStep } from "./simulate";

/**
 * In-memory stand-in for the real backend. Lives for as long as the browser
 * tab does; a reload brings back the original sample office.
 */

const SIMULATION_INTERVAL_MS = 7_000;
const CLOCK_INTERVAL_MS = 20_000;

const OK: ActionResult = { ok: true };

const LOADING: OfficeConnection = { phase: "loading" };

let state: OfficeState | null = null;
let snapshot: OfficeConnection = LOADING;
const listeners = new Set<() => void>();
let simulationTimer: ReturnType<typeof setInterval> | null = null;
let clockTimer: ReturnType<typeof setInterval> | null = null;

function browserZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function getState(): OfficeState {
  if (!state) {
    state = createSeed(Date.now(), browserZone());
    snapshot = { phase: "ready", state };
  }
  return state;
}

function getSnapshot(): OfficeConnection {
  getState();
  return snapshot;
}

function commit(recipe: (current: OfficeState) => OfficeState): void {
  state = recipe({ ...getState(), now: Date.now() });
  snapshot = { phase: "ready", state };
  for (const listener of listeners) listener();
}

function startTimers(): void {
  if (simulationTimer === null) {
    simulationTimer = setInterval(() => {
      commit((current) => simulateStep(current, Math.random, () => crypto.randomUUID()));
    }, SIMULATION_INTERVAL_MS);
  }
  if (clockTimer === null) {
    clockTimer = setInterval(() => commit((current) => current), CLOCK_INTERVAL_MS);
  }
}

function stopTimers(): void {
  if (simulationTimer !== null) clearInterval(simulationTimer);
  if (clockTimer !== null) clearInterval(clockTimer);
  simulationTimer = null;
  clockTimer = null;
}

function isValidZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, "0")).join("");
}

function newMockLineId(): string {
  return crypto.randomUUID();
}

/** Why a knock didn't go anywhere, in words for the person who tried. */
function mockRefusal(reason: "focus" | "offline" | "yourself" | "already", name: string): string {
  switch (reason) {
    case "focus":
      return `${name} is in focus time. Try when they're back.`;
    case "offline":
      return `${name} isn't in the office right now.`;
    case "yourself":
      return "That's you.";
    case "already":
      return "Finish your conversation first.";
  }
}

const MOCK_REPLIES = [
  "Makes sense to me.",
  "Nice one — go for it.",
  "Ha, same here.",
  "Can you put that in the check-in too?",
  "Give me five and I'll take a look.",
  "Good shout, thanks!",
];
let mockReply = 0;

function pickMockReply(): string {
  const text = MOCK_REPLIES[mockReply % MOCK_REPLIES.length];
  mockReply += 1;
  return text;
}

/** A pretend teammate answering after a beat, so the sample office feels alive. */
function replyLater(fromId: string, text: string): void {
  window.setTimeout(() => {
    const live = getState();
    if (live.talk?.phase !== "open" || live.talk.withId !== fromId) return;
    const line = { id: newMockLineId(), from: fromId, text, at: Date.now() };
    commit((s) =>
      s.talk?.phase === "open" ? { ...s, talk: { ...s.talk, lines: [...s.talk.lines, line] } } : s,
    );
  }, 1100);
}

/** Sets (or clears) my focus session on both the member row and my presence. */
function withMyFocus(current: OfficeState, focusUntil: number | null): OfficeState {
  const me = current.currentUserId;
  return {
    ...current,
    members: current.members.map((m) =>
      m.id === me ? { ...m, focusUntil, statusUpdatedAt: current.now } : m,
    ),
    presence: current.presence.map((entry) =>
      entry.userId === me ? { ...entry, focusUntil, updatedAt: current.now } : entry,
    ),
  };
}

const actions: OfficeActions = {
  async setStatus(status) {
    commit((current) => {
      const me = current.currentUserId;
      const mine = current.members.find((m) => m.id === me);
      const note = mine?.statusNote ?? "";
      const focusUntil = mine?.focusUntil ?? null;
      return {
        ...current,
        members: current.members.map((m) =>
          m.id === me ? { ...m, status, statusUpdatedAt: current.now } : m,
        ),
        presence: [
          ...current.presence.filter((entry) => entry.userId !== me),
          {
            userId: me,
            connectionId: LOCAL_CONNECTION_ID,
            status,
            note,
            updatedAt: current.now,
            focusUntil,
            voiceOn: current.presence.find((entry) => entry.userId === me)?.voiceOn ?? false,
          },
        ],
      };
    });
    return OK;
  },

  async setStatusNote(rawNote) {
    const note = cleanLine(rawNote, NOTE_MAX);
    commit((current) => {
      const me = current.currentUserId;
      const mine = current.members.find((m) => m.id === me);
      const status = mine?.status ?? "online";
      const focusUntil = mine?.focusUntil ?? null;
      return {
        ...current,
        members: current.members.map((m) =>
          m.id === me ? { ...m, statusNote: note, statusUpdatedAt: current.now } : m,
        ),
        presence: [
          ...current.presence.filter((entry) => entry.userId !== me),
          {
            userId: me,
            connectionId: LOCAL_CONNECTION_ID,
            status,
            note,
            updatedAt: current.now,
            focusUntil,
            voiceOn: current.presence.find((entry) => entry.userId === me)?.voiceOn ?? false,
          },
        ],
      };
    });
    return OK;
  },

  async setVoice(on) {
    commit((s) => ({
      ...s,
      presence: s.presence.map((entry) =>
        entry.userId === s.currentUserId ? { ...entry, voiceOn: on } : entry,
      ),
    }));
    return OK;
  },

  async startFocus(minutes) {
    const valid = validateFocusMinutes(minutes);
    if (!valid.ok) return valid;
    commit((current) => withMyFocus(current, current.now + minutes * 60_000));
    return OK;
  },

  async endFocus() {
    commit((current) => withMyFocus(current, null));
    return OK;
  },

  async saveCheckIn(input) {
    const valid = validateCheckIn(input);
    if (!valid.ok) return valid;
    commit((current) => {
      const me = current.members.find((m) => m.id === current.currentUserId);
      if (!me) return current;
      const date = dateKeyInZone(current.now, me.timezone);
      const fields = {
        yesterday: cleanText(input.yesterday, CHECKIN_FIELD_MAX),
        today: cleanText(input.today, CHECKIN_FIELD_MAX),
        blockers: cleanText(input.blockers, CHECKIN_FIELD_MAX),
      };
      const existing = current.checkIns.find((c) => c.userId === me.id && c.date === date);
      if (existing) {
        return {
          ...current,
          checkIns: current.checkIns.map((c) =>
            c.id === existing.id ? { ...c, ...fields, updatedAt: current.now } : c,
          ),
        };
      }
      const created: CheckIn = {
        id: crypto.randomUUID(),
        userId: me.id,
        date,
        ...fields,
        createdAt: current.now,
        updatedAt: current.now,
      };
      return { ...current, checkIns: [...current.checkIns, created] };
    });
    return OK;
  },

  async updateProfile(input) {
    const valid = validateName(input.displayName, "Your name", NAME_MAX);
    if (!valid.ok) return valid;
    if (!isValidZone(input.timezone)) {
      return { ok: false, error: "Pick a time zone from the list." };
    }
    commit((current) => ({
      ...current,
      members: current.members.map((m) =>
        m.id === current.currentUserId
          ? {
              ...m,
              displayName: cleanLine(input.displayName, NAME_MAX),
              avatar: input.avatar,
              timezone: input.timezone,
            }
          : m,
      ),
    }));
    return OK;
  },

  async renameWorkspace(name) {
    if (!isAdmin(getState())) return { ok: false, error: "Only admins can rename the workspace." };
    const valid = validateName(name, "Workspace name", WORKSPACE_NAME_MAX);
    if (!valid.ok) return valid;
    commit((current) => ({
      ...current,
      workspace: { ...current.workspace, name: cleanLine(name, WORKSPACE_NAME_MAX) },
    }));
    return OK;
  },

  async setMemberRole(userId, role) {
    const current = getState();
    const allowed = canChangeRole(current.members, current.currentUserId, userId, role);
    if (!allowed.ok) return allowed;
    commit((s) => ({
      ...s,
      members: s.members.map((m) => (m.id === userId ? { ...m, role } : m)),
    }));
    return OK;
  },

  async removeMember(userId) {
    const current = getState();
    const allowed = canRemoveMember(current.members, current.currentUserId, userId);
    if (!allowed.ok) return allowed;
    commit((s) => ({
      ...s,
      members: s.members.filter((m) => m.id !== userId),
      presence: s.presence.filter((entry) => entry.userId !== userId),
      checkIns: s.checkIns.filter((c) => c.userId !== userId),
      things: {
        ...s.things,
        scores: s.things.scores.filter((score) => score.userId !== userId),
        // Someone who leaves is taken out of the photos (a photo of only them goes).
        photos: s.things.photos
          .map((photo) => ({
            ...photo,
            takenBy: photo.takenBy === userId ? null : photo.takenBy,
            people: photo.people.filter((person) => person.id !== userId),
          }))
          .filter((photo) => photo.people.length > 0),
      },
    }));
    return OK;
  },

  async createInvite() {
    if (!isAdmin(getState())) return { ok: false, error: "Only admins can create invite links." };
    commit((current) => {
      const invite: Invite = {
        id: crypto.randomUUID(),
        token: newToken(),
        createdBy: current.currentUserId,
        createdAt: current.now,
        expiresAt: current.now + INVITE_LIFETIME_MS,
        revokedAt: null,
        useCount: 0,
      };
      return { ...current, invites: [invite, ...current.invites] };
    });
    return OK;
  },

  async revokeInvite(inviteId) {
    if (!isAdmin(getState())) return { ok: false, error: "Only admins can revoke invite links." };
    commit((current) => ({
      ...current,
      invites: current.invites.map((invite) =>
        invite.id === inviteId && invite.revokedAt === null
          ? { ...invite, revokedAt: current.now }
          : invite,
      ),
    }));
    return OK;
  },

  async writeBoard(text) {
    const cleaned = cleanLine(text, BOARD_MAX + 1);
    if (cleaned.length > BOARD_MAX) {
      return { ok: false, error: `Keep the whiteboard to ${BOARD_MAX} characters.` };
    }
    commit((current) => ({
      ...current,
      things: {
        ...current.things,
        board: cleaned
          ? { text: cleaned, authorId: current.currentUserId, updatedAt: current.now }
          : null,
      },
    }));
    return OK;
  },

  async waterPlant(plantId) {
    if (!PLANT_IDS.includes(plantId)) return { ok: false, error: "That isn't a plant." };
    commit((current) => ({
      ...current,
      things: { ...current.things, plants: { ...current.things.plants, [plantId]: current.now } },
    }));
    return OK;
  },

  async pinPhoto(backdrop, peopleIds) {
    const current = getState();
    const valid = validatePhoto(backdrop, peopleIds, current.currentUserId, current.members);
    if (!valid.ok) return valid;
    const mine = current.things.photos.find((photo) => photo.takenBy === current.currentUserId);
    if (mine && current.now - mine.takenAt < PHOTO_GAP_MS) {
      return { ok: false, error: "One photo at a time! Try again in a moment." };
    }
    commit((s) => ({
      ...s,
      things: {
        ...s.things,
        photos: withPhoto(s.things.photos, {
          id: crypto.randomUUID(),
          takenAt: Date.now(),
          takenBy: s.currentUserId,
          backdrop,
          people: peopleIds.map((id) => {
            const member = s.members.find((m) => m.id === id)!;
            return { id, name: member.displayName, avatar: member.avatar, pose: randomPose() };
          }),
        }),
      },
    }));
    return OK;
  },

  async removePhoto(photoId) {
    const current = getState();
    const photo = current.things.photos.find((item) => item.id === photoId);
    if (!photo) return OK;
    if (!canRemovePhoto(photo, current.currentUserId, isAdmin(current))) {
      return { ok: false, error: "Only people in the photo can take it down." };
    }
    commit((s) => ({
      ...s,
      things: { ...s.things, photos: s.things.photos.filter((item) => item.id !== photoId) },
    }));
    return OK;
  },

  async knock(targetId) {
    const current = getState();
    const them = current.members.find((member) => member.id === targetId);
    if (!them) return { ok: false, error: "They aren't in this office any more." };

    const latest = latestEntryByUser(current.presence);
    const verdict = knockVerdict({
      status: resolvePresence(targetId, latest, current.now).status,
      isYou: targetId === current.currentUserId,
      alreadyTalking: current.talk !== null,
    });
    if (verdict.kind === "no") {
      return { ok: false, error: mockRefusal(verdict.reason, them.displayName) };
    }

    if (verdict.kind === "open") {
      commit((s) => ({ ...s, talk: { phase: "open", withId: targetId, lines: [] } }));
      replyLater(targetId, `Hey! What's up?`);
    } else {
      commit((s) => ({
        ...s,
        talk: { phase: "waiting", withId: targetId, since: s.now },
      }));
      // A pretend teammate takes a moment, then says yes.
      window.setTimeout(() => {
        const live = getState();
        if (live.talk?.phase !== "waiting" || live.talk.withId !== targetId) return;
        commit((s) => ({ ...s, talk: { phase: "open", withId: targetId, lines: [] } }));
        replyLater(targetId, "Sure, got a minute. What's up?");
      }, 1400);
    }
    return OK;
  },

  async answerKnock(accept) {
    const current = getState();
    if (current.talk?.phase !== "ringing") {
      return { ok: false, error: "There's nobody at the door." };
    }
    const withId = current.talk.withId;
    commit((s) => ({ ...s, talk: accept ? { phase: "open", withId, lines: [] } : null }));
    return OK;
  },

  async say(text) {
    const current = getState();
    if (current.talk?.phase !== "open") return { ok: false, error: "That conversation is over." };
    const valid = validateSay(text);
    if (!valid.ok) return valid;

    const withId = current.talk.withId;
    const line = { id: newMockLineId(), from: current.currentUserId, text: cleanSay(text), at: current.now };
    commit((s) =>
      s.talk?.phase === "open" ? { ...s, talk: { ...s.talk, lines: [...s.talk.lines, line] } } : s,
    );
    replyLater(withId, pickMockReply());
    return OK;
  },

  async endTalk() {
    commit((s) => ({ ...s, talk: null }));
    return OK;
  },

  async submitScore(game, score) {
    const valid = validateScore(game, score);
    if (!valid.ok) return valid;
    commit((current) => ({
      ...current,
      things: {
        ...current.things,
        scores: withScore(current.things.scores, {
          game,
          userId: current.currentUserId,
          score,
          at: current.now,
        }),
      },
    }));
    return OK;
  },
};

function isAdmin(current: OfficeState): boolean {
  return current.members.some((m) => m.id === current.currentUserId && m.role === "admin");
}

export const mockStore: OfficeStore = {
  kind: "sample",
  subscribe(listener) {
    listeners.add(listener);
    startTimers();
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) stopTimers();
    };
  },
  getSnapshot,
  getServerSnapshot: () => LOADING,
  actions,
  // The sample office has no accounts and nobody else's browser to talk to:
  // you're always signed in, so these just let you through.
  session: {
    createOffice: async () => OK,
    joinOffice: async (code) => validateCode(code),
    leave: async () => {},
    deleteOffice: async () => OK,
    retry: () => {},
  },

  // The sample office has no second browser to talk to, so voice shows its
  // button and the mic over people's heads, but carries no sound.
  voice: {
    available: false,
    send: () => {},
    subscribe: () => () => {},
  },

  world: {
    teammates: "simulated",
    sendPosition: () => true,
    sendWave: () => {},
    sendEmote: () => {},
    sendSnap: () => {},
    subscribe: () => () => {},
  },
};

/**
 * Prototype-only: flip your own role so you can preview the app as an admin
 * or as a regular member. Skips the usual rules on purpose.
 */
export function previewAsRole(role: Role): void {
  commit((current) => ({
    ...current,
    members: current.members.map((m) =>
      m.id === current.currentUserId ? { ...m, role } : m,
    ),
  }));
}
