import type { RealtimeChannel } from "@supabase/supabase-js";
import { PLANT_IDS } from "@/lib/world/map";
import { validateFocusMinutes } from "@/lib/presence/focus";
import { latestEntryByUser, resolvePresence } from "@/lib/presence/derive";
import { cleanSay, inboxTopic, knockVerdict, validateSay } from "@/lib/talk/rules";
import {
  BOARD_MAX,
  NAME_MAX,
  NOTE_MAX,
  SHARED_EMOTES,
  WORKSPACE_NAME_MAX,
  canChangeRole,
  canRemoveMember,
  cleanLine,
  validateCheckIn,
  validateName,
  cleanCode,
  validateCode,
  validatePhoto,
  validateScore,
  PHOTO_WALL_SIZE,
} from "../rules";
import {
  AVATAR_COLORS,
  AVATAR_SHAPES,
  GAMES,
  PHOTO_BACKDROPS,
  PHOTO_POSES,
  type ActionResult,
  type AvatarColor,
  type AvatarShape,
  type CheckIn,
  type GameId,
  type GameScore,
  type GuestProfile,
  type Invite,
  type Member,
  type OfficeActions,
  type OfficeConnection,
  type OfficeStore,
  type OfficeThings,
  type Photo,
  type PhotoBackdrop,
  type PhotoPerson,
  type PhotoPose,
  type PresenceEntry,
  type PresenceStatus,
  type WorldMessage,
  type Talk,
  type VoiceSignal,
  type TalkLine,
  type Workspace,
} from "../types";
import { getSupabase } from "./client";
import type { Json } from "./database.types";
import { needsRevive } from "./revive";

/**
 * The real office. Saved data lives in Postgres and is read through row-level
 * security; who is here right now, where they are standing and their waves
 * travel over one live channel per workspace.
 */

const CLOCK_INTERVAL_MS = 20_000;
/** How often to check the live link is still up, as a safety net for dropped tabs. */
const REVIVE_CHECK_MS = 20_000;
/** Ignore revive nudges that land within this of the last, so events don't stack. */
const REVIVE_DEBOUNCE_MS = 1_000;
const REFETCH_DELAY_MS = 120;
const HISTORY_DAYS = 31;

const LOADING: OfficeConnection = { phase: "loading" };
const SIGNED_OUT: OfficeConnection = { phase: "signed-out" };
const OK: ActionResult = { ok: true };
const fail = (error: string): ActionResult => ({ ok: false, error });

const UNREACHABLE = "We couldn't reach the office. Check your connection and try again.";
const STATUSES: readonly PresenceStatus[] = ["online", "busy", "away"];

type Table =
  | "workspaces"
  | "workspace_members"
  | "profiles"
  | "check_ins"
  | "invites"
  | "game_scores"
  | "photos";
/** Everything there is to read, for a first load or catching up after a dropped connection. */
const ALL_TABLES = ["workspaces", "workspace_members", "check_ins", "invites", "game_scores", "photos"] as const;

let snapshot: OfficeConnection = LOADING;
const listeners = new Set<() => void>();
const worldListeners = new Set<(message: WorldMessage) => void>();

let started = false;
let userId: string | null = null;
let workspace: Workspace | null = null;
let members: Member[] = [];
let checkIns: CheckIn[] = [];
let invites: Invite[] = [];
let presence: PresenceEntry[] = [];
const NO_THINGS: OfficeThings = { board: null, plants: {}, scores: [], photos: [] };
let things: OfficeThings = NO_THINGS;

let channel: RealtimeChannel | null = null;
let channelReady = false;
/** My own talk inbox: private, so a conversation never crosses the office channel. */
let inbox: RealtimeChannel | null = null;
/** A send-only handle on the other person's inbox, kept for the current chat. */
let outbox: RealtimeChannel | null = null;
let outboxFor: string | null = null;
/** The one knock or conversation on the go. */
let talk: Talk | null = null;
/** My microphone switch. Per-tab and per-visit: it rides presence, never the database. */
let myVoiceOn = false;
const voiceListeners = new Set<(signal: VoiceSignal) => void>();
/** When we last rebuilt the live link, so quick repeat nudges are ignored. */
let lastReviveAt = 0;
/** Bumped on every (re)connect so a slow, older attempt can't overwrite a newer one. */
let attempt = 0;
/** While the guest form is signing in and joining, it drives the connection itself. */
let entering = false;
const pendingTables = new Set<Table>();
let refetchTimer: ReturnType<typeof setTimeout> | null = null;

function notify(): void {
  for (const listener of listeners) listener();
}

function setConnection(next: OfficeConnection): void {
  snapshot = next;
  notify();
}

/** Rebuilds the snapshot from the current pieces and tells React. */
function publish(): void {
  if (!userId || !workspace) return;
  setConnection({
    phase: "ready",
    state: {
      now: Date.now(),
      workspace,
      currentUserId: userId,
      members,
      presence,
      checkIns,
      invites,
      things,
      talk,
    },
  });
}

/** Database errors raised on purpose carry a message written for people. */
function describe(error: { code?: string; message: string }): string {
  return error.code === "P0001" ? error.message : "Something went wrong. Please try again.";
}

function toColor(value: string): AvatarColor {
  return (AVATAR_COLORS as readonly string[]).includes(value) ? (value as AvatarColor) : "lilac";
}

function toShape(value: string): AvatarShape {
  return (AVATAR_SHAPES as readonly string[]).includes(value) ? (value as AvatarShape) : "bear";
}

// ---------------------------------------------------------------------------
// Reading saved data
// ---------------------------------------------------------------------------

interface WorkspaceAndThings {
  workspace: Workspace;
  /** Scores and photos live in their own tables and are read separately. */
  things: Omit<OfficeThings, "scores" | "photos">;
}

function toPlants(value: Json): Record<string, number> {
  const plants: Record<string, number> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return plants;
  for (const [id, at] of Object.entries(value)) {
    const time = typeof at === "string" ? Date.parse(at) : Number.NaN;
    if (Number.isFinite(time)) plants[id] = time;
  }
  return plants;
}

async function fetchWorkspace(id: string): Promise<WorkspaceAndThings | null> {
  const { data, error } = await getSupabase()
    .from("workspaces")
    .select("id, name, is_demo, join_code, board_text, board_by, board_at, plants")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    workspace: { id: data.id, name: data.name, demo: data.is_demo, code: data.join_code ?? undefined },
    things: {
      board: data.board_text
        ? {
            text: data.board_text,
            authorId: data.board_by,
            updatedAt: data.board_at ? Date.parse(data.board_at) : Date.now(),
          }
        : null,
      plants: toPlants(data.plants),
    },
  };
}

async function fetchMembers(workspaceId: string): Promise<Member[]> {
  const { data, error } = await getSupabase()
    .from("workspace_members")
    .select(
      "user_id, role, status, status_note, status_updated_at, focus_until, joined_at, profiles(display_name, avatar_color, avatar_shape, timezone)",
    )
    .eq("workspace_id", workspaceId);
  if (error) throw error;
  return data.flatMap((row) => {
    const profile = row.profiles;
    if (!profile) return [];
    return [
      {
        id: row.user_id,
        displayName: profile.display_name,
        avatar: { color: toColor(profile.avatar_color), shape: toShape(profile.avatar_shape) },
        timezone: profile.timezone,
        role: row.role,
        status: row.status,
        statusNote: row.status_note,
        statusUpdatedAt: Date.parse(row.status_updated_at),
        focusUntil: row.focus_until ? Date.parse(row.focus_until) : null,
        joinedAt: Date.parse(row.joined_at),
      },
    ];
  });
}

async function fetchCheckIns(workspaceId: string): Promise<CheckIn[]> {
  const since = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const { data, error } = await getSupabase()
    .from("check_ins")
    .select("id, user_id, check_in_date, yesterday, today, blockers, created_at, updated_at")
    .eq("workspace_id", workspaceId)
    .gte("check_in_date", since);
  if (error) throw error;
  return data.map((row) => ({
    id: row.id,
    userId: row.user_id,
    date: row.check_in_date,
    yesterday: row.yesterday,
    today: row.today,
    blockers: row.blockers,
    createdAt: Date.parse(row.created_at),
    updatedAt: Date.parse(row.updated_at),
  }));
}

async function fetchScores(workspaceId: string): Promise<GameScore[]> {
  const { data, error } = await getSupabase()
    .from("game_scores")
    .select("game, user_id, score, scored_at")
    .eq("workspace_id", workspaceId);
  if (error) throw error;
  return data
    .filter((row) => (GAMES as readonly string[]).includes(row.game))
    .map((row) => ({
      game: row.game as GameId,
      userId: row.user_id,
      score: row.score,
      at: Date.parse(row.scored_at),
    }));
}

/** One person in a saved photo, if the row looks right. */
function toPhotoPerson(value: Json): PhotoPerson | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { id, name, color, shape, pose } = value;
  if (typeof id !== "string" || typeof name !== "string") return null;
  return {
    id,
    name,
    avatar: { color: toColor(String(color)), shape: toShape(String(shape)) },
    pose: (PHOTO_POSES as readonly string[]).includes(String(pose)) ? (pose as PhotoPose) : "wave",
  };
}

async function fetchPhotos(workspaceId: string): Promise<Photo[]> {
  const { data, error } = await getSupabase()
    .from("photos")
    .select("id, taken_by, taken_at, backdrop, people")
    .eq("workspace_id", workspaceId)
    .order("taken_at", { ascending: false })
    .limit(PHOTO_WALL_SIZE);
  if (error) throw error;
  return data.flatMap((row) => {
    const people = Array.isArray(row.people)
      ? row.people.map(toPhotoPerson).filter((person): person is PhotoPerson => person !== null)
      : [];
    if (people.length === 0 || !(PHOTO_BACKDROPS as readonly string[]).includes(row.backdrop)) return [];
    return [
      {
        id: row.id,
        takenAt: Date.parse(row.taken_at),
        takenBy: row.taken_by,
        backdrop: row.backdrop as PhotoBackdrop,
        people,
      },
    ];
  });
}

/** Only admins get rows back; for everyone else this is simply empty. */
async function fetchInvites(workspaceId: string): Promise<Invite[]> {
  const { data, error } = await getSupabase()
    .from("invites")
    .select("id, token, created_by, created_at, expires_at, revoked_at, use_count")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data.map((row) => ({
    id: row.id,
    token: row.token,
    createdBy: row.created_by ?? "",
    createdAt: Date.parse(row.created_at),
    expiresAt: Date.parse(row.expires_at),
    revokedAt: row.revoked_at ? Date.parse(row.revoked_at) : null,
    useCount: row.use_count,
  }));
}

/** Re-reads the given tables. Returns false if we turn out to be gone from the workspace. */
async function refresh(tables: Iterable<Table>): Promise<boolean> {
  if (!workspace || !userId) return false;
  const id = workspace.id;
  const wanted = new Set(tables);
  // A role change can change who may see invite links.
  if (wanted.has("workspace_members")) wanted.add("invites");

  // Someone leaving takes their scores with them, and steps out of the photos.
  if (wanted.has("workspace_members")) {
    wanted.add("game_scores");
    wanted.add("photos");
  }

  const [nextWorkspace, nextMembers, nextCheckIns, nextInvites, nextScores, nextPhotos] = await Promise.all([
    wanted.has("workspaces") ? fetchWorkspace(id) : { workspace, things },
    wanted.has("workspace_members") || wanted.has("profiles") ? fetchMembers(id) : members,
    wanted.has("check_ins") ? fetchCheckIns(id) : checkIns,
    wanted.has("invites") ? fetchInvites(id) : invites,
    wanted.has("game_scores") ? fetchScores(id) : things.scores,
    wanted.has("photos") ? fetchPhotos(id) : things.photos,
  ]);

  if (!nextWorkspace || !nextMembers.some((member) => member.id === userId)) return false;
  workspace = nextWorkspace.workspace;
  things = { ...nextWorkspace.things, scores: nextScores, photos: nextPhotos };
  members = nextMembers;
  checkIns = nextCheckIns;
  invites = nextInvites;
  return true;
}

function scheduleRefetch(table: unknown): void {
  const known: readonly string[] = [...ALL_TABLES, "profiles"];
  if (typeof table !== "string" || !known.includes(table)) return;
  pendingTables.add(table as Table);
  if (refetchTimer) return;
  refetchTimer = setTimeout(() => {
    refetchTimer = null;
    const tables = [...pendingTables];
    pendingTables.clear();
    const current = attempt;
    refresh(tables)
      .then((stillHere) => {
        if (current !== attempt) return;
        if (stillHere) publish();
        else disconnect(SIGNED_OUT); // removed from the workspace
      })
      .catch(() => {
        // A missed refresh is harmless: the next change or reconnect catches up.
      });
  }, REFETCH_DELAY_MS);
}

// ---------------------------------------------------------------------------
// The live channel: presence, positions, waves, "something changed" pings
// ---------------------------------------------------------------------------

function emitWorld(message: WorldMessage): void {
  for (const listener of worldListeners) listener(message);
}

function readPresence(source: RealtimeChannel): PresenceEntry[] {
  const state = source.presenceState<{
    status?: unknown;
    note?: unknown;
    updated_at?: unknown;
    focus_until?: unknown;
    voice?: unknown;
  }>();
  const entries: PresenceEntry[] = [];
  for (const [key, metas] of Object.entries(state)) {
    for (const meta of metas) {
      const status = STATUSES.find((candidate) => candidate === meta.status);
      if (!status) continue;
      entries.push({
        userId: key,
        connectionId: meta.presence_ref,
        status,
        note: typeof meta.note === "string" ? cleanLine(meta.note, NOTE_MAX) : "",
        updatedAt: typeof meta.updated_at === "number" ? meta.updated_at : 0,
        focusUntil: typeof meta.focus_until === "number" ? meta.focus_until : null,
        voiceOn: meta.voice === true,
      });
    }
  }
  return entries;
}

/** Announces this tab on the presence channel with our current status. */
async function trackMe(): Promise<void> {
  const me = members.find((member) => member.id === userId);
  if (!channel || !channelReady || !me) return;
  await channel.track({
    status: me.status,
    note: me.statusNote,
    updated_at: me.statusUpdatedAt,
    focus_until: me.focusUntil,
    voice: myVoiceOn,
  });
}

function closeChannel(): void {
  if (channel) void getSupabase().removeChannel(channel);
  channel = null;
  channelReady = false;
  presence = [];
}

async function openChannel(workspaceId: string, me: string): Promise<void> {
  closeChannel();
  const supabase = getSupabase();
  await supabase.realtime.setAuth(); // private channels check who we are
  const current = attempt;

  const next = supabase.channel(`workspace:${workspaceId}`, {
    config: { private: true, presence: { key: me }, broadcast: { self: false } },
  });

  next
    .on("presence", { event: "sync" }, () => {
      if (channel !== next) return;
      presence = readPresence(next);
      publish();
    })
    .on("presence", { event: "join" }, ({ key }) => {
      if (channel === next && key !== me) emitWorld({ type: "peer-joined", id: key });
    })
    .on("broadcast", { event: "db" }, ({ payload }) => {
      if (channel === next) scheduleRefetch((payload as { table?: unknown } | null)?.table);
    })
    .on("broadcast", { event: "pos" }, ({ payload }) => {
      const data = payload as { id?: unknown; x?: unknown; y?: unknown; seat?: unknown } | null;
      if (
        channel === next &&
        data &&
        typeof data.id === "string" &&
        data.id !== me &&
        typeof data.x === "number" &&
        typeof data.y === "number" &&
        Number.isFinite(data.x) &&
        Number.isFinite(data.y)
      ) {
        emitWorld({
          type: "position",
          id: data.id,
          x: data.x,
          y: data.y,
          seat: typeof data.seat === "string" && data.seat.length <= 40 ? data.seat : null,
        });
      }
    })
    .on("broadcast", { event: "emote" }, ({ payload }) => {
      const data = payload as { id?: unknown; emoji?: unknown; hold?: unknown } | null;
      if (
        channel === next &&
        data &&
        typeof data.id === "string" &&
        data.id !== me &&
        typeof data.emoji === "string" &&
        SHARED_EMOTES.includes(data.emoji)
      ) {
        emitWorld({ type: "emote", id: data.id, emoji: data.emoji, hold: data.hold === true });
      }
    })
    .on("broadcast", { event: "snap" }, ({ payload }) => {
      const data = payload as { id?: unknown; backdrop?: unknown } | null;
      if (
        channel === next &&
        data &&
        typeof data.id === "string" &&
        data.id !== me &&
        typeof data.backdrop === "string" &&
        (PHOTO_BACKDROPS as readonly string[]).includes(data.backdrop)
      ) {
        emitWorld({ type: "snap", id: data.id, backdrop: data.backdrop as PhotoBackdrop });
      }
    })
    .on("broadcast", { event: "wave" }, ({ payload }) => {
      const id = (payload as { id?: unknown } | null)?.id;
      if (channel === next && typeof id === "string" && id !== me) emitWorld({ type: "wave", id });
    })
    .subscribe((status) => {
      if (channel !== next || current !== attempt) return;
      if (status === "SUBSCRIBED") {
        const reconnected = channelReady === false && snapshot.phase === "ready";
        channelReady = true;
        void trackMe();
        // After a dropped connection, catch up on anything we missed.
        if (reconnected) {
          for (const table of ALL_TABLES) scheduleRefetch(table);
        }
      } else {
        channelReady = false;
      }
    });

  channel = next;
}

/**
 * Rebuild the live link if it has gone stale. Presence rides on a WebSocket the
 * browser throttles in a background tab, so a tab that was hidden or asleep can
 * be dropped by the server without the page noticing — leaving you "offline" to
 * everyone until a reload. We nudge it back on three occasions:
 *   - the tab returns to the foreground (`visibilitychange`),
 *   - the network comes back (`online`),
 *   - a slow safety-net timer, in case neither fired.
 * `force` (the first two) rebuilds whatever shape the link is in, since coming
 * back from the background is exactly when a half-open socket needs replacing;
 * the timer passes `force: false` and leaves a healthy or still-joining link be.
 */
function reviveConnection(force: boolean): void {
  if (snapshot.phase !== "ready" || !userId || !workspace) return;

  const now = Date.now();
  if (now - lastReviveAt < REVIVE_DEBOUNCE_MS) return;

  const supabase = getSupabase();
  const socketConnected = supabase.realtime.isConnected();
  if (!force) {
    const stale = needsRevive({
      phase: snapshot.phase,
      socketConnected,
      channelState: channel ? channel.state : null,
    });
    if (!stale) return;
  }

  lastReviveAt = now;
  if (!socketConnected) supabase.realtime.connect();
  // Reopen the channel: this re-subscribes and re-announces our presence, so
  // the rest of the room sees us come back without anyone reloading.
  void openChannel(workspace.id, userId);
}

// ---------------------------------------------------------------------------
// Knock to talk: the private inbox channel
// ---------------------------------------------------------------------------

/**
 * What travels between two people. Everything is addressed to the other
 * person's inbox, which only they can read, so the rest of the office never
 * sees a knock or a line of chat.
 */
type TalkWire =
  | { kind: "knock"; from: string }
  /** They were free, so we're already talking. */
  | { kind: "open"; from: string }
  | { kind: "accept"; from: string }
  | { kind: "decline"; from: string }
  | { kind: "say"; from: string; id: string; text: string; at: number }
  | { kind: "bye"; from: string }
  /** Opening a voice line. The sound never comes this way, only the handshake. */
  | { kind: "voice"; from: string; signal: Omit<VoiceSignal, "from"> };

/** Who the current knock or conversation is with, if any. */
function talkPartner(): string | null {
  return talk ? talk.withId : null;
}

/** Why a knock didn't go anywhere, in words for the person who tried. */
function knockRefusal(reason: "focus" | "offline" | "yourself" | "already", name: string): string {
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

function closeInbox(): void {
  const supabase = getSupabase();
  if (inbox) void supabase.removeChannel(inbox);
  if (outbox) void supabase.removeChannel(outbox);
  inbox = null;
  outbox = null;
  outboxFor = null;
  talk = null;
}

/** Posts one message into someone else's inbox. Needs no subscription. */
async function sendTalk(toId: string, body: TalkWire): Promise<boolean> {
  if (!workspace) return false;
  const supabase = getSupabase();
  if (outboxFor !== toId || !outbox) {
    if (outbox) void supabase.removeChannel(outbox);
    outbox = supabase.channel(inboxTopic(workspace.id, toId), { config: { private: true } });
    outboxFor = toId;
  }
  const post = outbox;
  try {
    const result = await post.httpSend("talk", body);
    return result.success === true;
  } catch {
    return false;
  }
}

/** Reads an incoming message, trusting nothing about its shape. */
function readTalkWire(payload: unknown): TalkWire | null {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  const from = data.from;
  // Only someone actually in this office can be the sender.
  if (typeof from !== "string" || !members.some((member) => member.id === from)) return null;
  switch (data.kind) {
    case "knock":
    case "open":
    case "accept":
    case "decline":
    case "bye":
      return { kind: data.kind, from };
    case "voice": {
      const signal = data.signal;
      if (!signal || typeof signal !== "object") return null;
      const { kind, sdp, candidate } = signal as Record<string, unknown>;
      if (kind !== "offer" && kind !== "answer" && kind !== "ice" && kind !== "hangup") return null;
      return {
        kind: "voice",
        from,
        signal: {
          kind,
          sdp: typeof sdp === "string" ? sdp : undefined,
          candidate: candidate ?? undefined,
        },
      };
    }
    case "say": {
      const text = cleanSay(typeof data.text === "string" ? data.text : "");
      if (!text) return null;
      return {
        kind: "say",
        from,
        id: typeof data.id === "string" ? data.id.slice(0, 60) : newLineId(),
        text,
        at: typeof data.at === "number" && Number.isFinite(data.at) ? data.at : Date.now(),
      };
    }
    default:
      return null;
  }
}

function newLineId(): string {
  return crypto.randomUUID();
}

/** Applies a message that arrived in my inbox. */
function onTalkWire(wire: TalkWire): void {
  // Voice handshakes run alongside a conversation, not inside it: several
  // people can be in earshot while you chat with one of them.
  if (wire.kind === "voice") {
    for (const listener of voiceListeners) listener({ from: wire.from, ...wire.signal });
    return;
  }

  const partner = talkPartner();

  switch (wire.kind) {
    case "knock":
    case "open": {
      // Already in something: turn them away rather than losing the thread.
      if (talk) {
        void sendTalk(wire.from, { kind: "decline", from: userId ?? "" });
        return;
      }
      talk =
        wire.kind === "open"
          ? { phase: "open", withId: wire.from, lines: [] }
          : { phase: "ringing", withId: wire.from, since: Date.now() };
      break;
    }
    case "accept": {
      if (talk?.phase !== "waiting" || partner !== wire.from) return;
      talk = { phase: "open", withId: wire.from, lines: [] };
      break;
    }
    case "decline": {
      if (talk?.phase !== "waiting" || partner !== wire.from) return;
      talk = { phase: "declined", withId: wire.from };
      break;
    }
    case "say": {
      if (talk?.phase !== "open" || partner !== wire.from) return;
      talk = {
        ...talk,
        lines: [...talk.lines, { id: wire.id, from: wire.from, text: wire.text, at: wire.at }],
      };
      break;
    }
    case "bye": {
      if (partner !== wire.from) return;
      talk = null;
      break;
    }
  }
  publish();
}

/** Listens on my own inbox for knocks and chat. */
function openInbox(workspaceId: string, me: string): void {
  const supabase = getSupabase();
  if (inbox) void supabase.removeChannel(inbox);
  const next = supabase.channel(inboxTopic(workspaceId, me), { config: { private: true } });
  next
    .on("broadcast", { event: "talk" }, ({ payload }) => {
      if (inbox !== next) return;
      const wire = readTalkWire(payload);
      if (wire) onTalkWire(wire);
    })
    .subscribe();
  inbox = next;
}

// ---------------------------------------------------------------------------
// Connecting and disconnecting
// ---------------------------------------------------------------------------

function disconnect(next: OfficeConnection): void {
  attempt += 1;
  closeChannel();
  closeInbox();
  workspace = null;
  things = NO_THINGS;
  members = [];
  checkIns = [];
  invites = [];
  if (next.phase === "signed-out") userId = null;
  setConnection(next);
}

async function connect(me: string): Promise<void> {
  const current = (attempt += 1);
  userId = me;
  if (snapshot.phase !== "ready") setConnection(LOADING);

  try {
    const { data: membership, error } = await getSupabase()
      .from("workspace_members")
      .select("workspace_id")
      .eq("user_id", me)
      .maybeSingle();
    if (error) throw error;
    if (current !== attempt) return;

    if (!membership) {
      // Signed in as a guest, but not in an office yet: back to the lobby.
      closeChannel();
      workspace = null;
      setConnection(SIGNED_OUT);
      return;
    }

    workspace = { id: membership.workspace_id, name: "" };
    const stillHere = await refresh(ALL_TABLES);
    if (current !== attempt) return;
    if (!stillHere) {
      workspace = null;
      setConnection(SIGNED_OUT);
      return;
    }

    await openChannel(membership.workspace_id, me);
    if (current !== attempt) return;
    openInbox(membership.workspace_id, me);
    publish();
  } catch {
    if (current === attempt) setConnection({ phase: "error", message: UNREACHABLE });
  }
}

/**
 * Signs in as a guest (if not already), then runs `join` (create_room or
 * join_room) and connects to the office it lands you in.
 */
async function enterOffice(
  profile: GuestProfile,
  join: (supabase: ReturnType<typeof getSupabase>) => PromiseLike<{ error: { code?: string; message: string } | null }>,
): Promise<ActionResult> {
  const valid = validateName(profile.displayName, "Your nickname", NAME_MAX);
  if (!valid.ok) return valid;

  const supabase = getSupabase();
  entering = true;
  try {
    let me = (await supabase.auth.getSession()).data.session?.user.id ?? null;
    if (!me) {
      const { data, error } = await supabase.auth.signInAnonymously();
      if (error || !data.user) {
        return fail(
          error?.message.toLowerCase().includes("anonymous")
            ? "Guests are switched off for this project. Turn on anonymous sign-ins in Supabase."
            : "We couldn't open the door. Please try again.",
        );
      }
      me = data.user.id;
    }

    const { error } = await join(supabase);
    if (error) return fail(describe(error));

    await connect(me);
    return snapshot.phase === "ready" ? OK : fail(UNREACHABLE);
  } finally {
    entering = false;
  }
}

function start(): void {
  if (started) return;
  started = true;

  // Fires straight away with the saved session (or none), then on every change.
  // Work is deferred: the auth library asks not to call it back from in here.
  getSupabase().auth.onAuthStateChange((event, session) => {
    const next = session?.user.id ?? null;
    setTimeout(() => {
      if (entering) return;
      if (!next) {
        if (event === "INITIAL_SESSION" || event === "SIGNED_OUT") disconnect(SIGNED_OUT);
      } else if (next !== userId || snapshot.phase === "loading") {
        void connect(next);
      }
    }, 0);
  });

  setInterval(() => {
    if (snapshot.phase === "ready") publish(); // keeps "now" fresh for clocks and "5 min ago"
  }, CLOCK_INTERVAL_MS);

  // Bring the live link back after a background tab, sleep or network blip drops
  // it, so teammates don't get stuck showing each other offline.
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") reviveConnection(true);
    });
  }
  if (typeof window !== "undefined") {
    window.addEventListener("online", () => reviveConnection(true));
    setInterval(() => reviveConnection(false), REVIVE_CHECK_MS);
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Puts a focus session (or its ending) on my screen and on the live channel at
 * once, so the room sees it without waiting for a database read.
 */
function applyMyFocus(focusUntil: number | null): void {
  const me = members.find((member) => member.id === userId);
  if (!me) return;
  const now = Date.now();
  members = members.map((member) =>
    member.id === me.id ? { ...member, focusUntil, statusUpdatedAt: now } : member,
  );
  presence = presence.map((entry) =>
    entry.userId === me.id ? { ...entry, focusUntil, updatedAt: now } : entry,
  );
  publish();
  void trackMe();
}

/** Changes my own status or note everywhere at once: screen, presence, database. */
async function saveMyStatus(change: { status?: PresenceStatus; note?: string }): Promise<ActionResult> {
  const me = members.find((member) => member.id === userId);
  if (!me || !workspace) return fail(UNREACHABLE);

  const now = Date.now();
  const status = change.status ?? me.status;
  const note = change.note ?? me.statusNote;
  members = members.map((member) =>
    member.id === me.id ? { ...member, status, statusNote: note, statusUpdatedAt: now } : member,
  );
  presence = presence.map((entry) =>
    entry.userId === me.id ? { ...entry, status, note, updatedAt: now } : entry,
  );
  publish();
  void trackMe();

  const { error } = await getSupabase()
    .from("workspace_members")
    .update({ status, status_note: note, status_updated_at: new Date(now).toISOString() })
    .eq("workspace_id", workspace.id)
    .eq("user_id", me.id);
  return error ? fail(describe(error)) : OK;
}

/** Runs a change, then re-reads the tables it touched so the screen is right at once. */
async function act(
  run: () => PromiseLike<{ error: { code?: string; message: string } | null }>,
  tables: Table[],
): Promise<ActionResult> {
  const { error } = await run();
  if (error) return fail(describe(error));
  try {
    if (await refresh(tables)) publish();
  } catch {
    // The live "something changed" ping will bring the screen up to date.
  }
  return OK;
}

const actions: OfficeActions = {
  setStatus: (status) => saveMyStatus({ status }),
  setStatusNote: (note) => saveMyStatus({ note: cleanLine(note, NOTE_MAX) }),

  async setVoice(on) {
    myVoiceOn = on;
    const me = userId;
    if (me) {
      presence = presence.map((entry) =>
        entry.userId === me ? { ...entry, voiceOn: on } : entry,
      );
      publish();
    }
    void trackMe();
    return OK;
  },

  async startFocus(minutes) {
    const valid = validateFocusMinutes(minutes);
    if (!valid.ok) return valid;
    // Take the finishing time from the server, so everyone counts down to the
    // same moment however far off this browser's clock is.
    const { data, error } = await getSupabase().rpc("start_focus", { p_minutes: minutes });
    if (error) return fail(describe(error));
    applyMyFocus(typeof data === "string" ? Date.parse(data) : Date.now() + minutes * 60_000);
    return OK;
  },

  async endFocus() {
    const { error } = await getSupabase().rpc("end_focus");
    if (error) return fail(describe(error));
    applyMyFocus(null);
    return OK;
  },

  async saveCheckIn(input) {
    const valid = validateCheckIn(input);
    if (!valid.ok) return valid;
    return act(
      () =>
        getSupabase().rpc("save_check_in", {
          p_yesterday: input.yesterday,
          p_today: input.today,
          p_blockers: input.blockers,
        }),
      ["check_ins"],
    );
  },

  async updateProfile(input) {
    const valid = validateName(input.displayName, "Your name", NAME_MAX);
    if (!valid.ok) return valid;
    if (!userId) return fail(UNREACHABLE);
    const me = userId;
    return act(
      () =>
        getSupabase()
          .from("profiles")
          .update({
            display_name: cleanLine(input.displayName, NAME_MAX),
            avatar_color: input.avatar.color,
            avatar_shape: input.avatar.shape,
            timezone: input.timezone,
          })
          .eq("id", me),
      ["profiles"],
    );
  },

  async renameWorkspace(name) {
    const valid = validateName(name, "Workspace name", WORKSPACE_NAME_MAX);
    if (!valid.ok) return valid;
    if (!workspace) return fail(UNREACHABLE);
    const id = workspace.id;
    const { data, error } = await getSupabase()
      .from("workspaces")
      .update({ name: cleanLine(name, WORKSPACE_NAME_MAX) })
      .eq("id", id)
      .select("id, name");
    if (error) return fail(describe(error));
    // The database quietly changes nothing for people who aren't admins.
    if (data.length === 0) return fail("Only admins can rename the workspace.");
    workspace = data[0];
    publish();
    return OK;
  },

  async setMemberRole(targetId, role) {
    const allowed = canChangeRole(members, userId ?? "", targetId, role);
    if (!allowed.ok) return allowed;
    return act(
      () => getSupabase().rpc("set_member_role", { p_user_id: targetId, p_role: role }),
      ["workspace_members"],
    );
  },

  async removeMember(targetId) {
    const allowed = canRemoveMember(members, userId ?? "", targetId);
    if (!allowed.ok) return allowed;
    return act(
      () => getSupabase().rpc("remove_member", { p_user_id: targetId }),
      ["workspace_members", "check_ins"],
    );
  },

  createInvite: () => act(() => getSupabase().rpc("create_invite"), ["invites"]),

  revokeInvite: (inviteId) =>
    act(() => getSupabase().rpc("revoke_invite", { p_invite_id: inviteId }), ["invites"]),

  async writeBoard(text) {
    const cleaned = cleanLine(text, BOARD_MAX + 1);
    if (cleaned.length > BOARD_MAX) return fail(`Keep the whiteboard to ${BOARD_MAX} characters.`);
    return act(() => getSupabase().rpc("write_board", { p_text: cleaned }), ["workspaces"]);
  },

  async waterPlant(plantId) {
    if (!PLANT_IDS.includes(plantId)) return fail("That isn't a plant.");
    // Show the fresh plant straight away; the save catches up.
    things = { ...things, plants: { ...things.plants, [plantId]: Date.now() } };
    publish();
    return act(() => getSupabase().rpc("water_plant", { p_plant: plantId }), ["workspaces"]);
  },

  async submitScore(game, score) {
    const valid = validateScore(game, score);
    if (!valid.ok) return valid;
    const mine = things.scores.find((item) => item.game === game && item.userId === userId);
    // Nothing to save if it doesn't beat your best.
    if (mine && mine.score >= score) return OK;
    return act(() => getSupabase().rpc("submit_score", { p_game: game, p_score: score }), ["game_scores"]);
  },

  async pinPhoto(backdrop, peopleIds) {
    const valid = validatePhoto(backdrop, peopleIds, userId ?? "", members);
    if (!valid.ok) return valid;
    return act(
      () => getSupabase().rpc("pin_photo", { p_backdrop: backdrop, p_people: peopleIds }),
      ["photos"],
    );
  },

  removePhoto: (photoId) =>
    act(() => getSupabase().rpc("remove_photo", { p_photo: photoId }), ["photos"]),

  async knock(targetId) {
    const me = userId;
    if (!me || !workspace) return fail(UNREACHABLE);
    const them = members.find((member) => member.id === targetId);
    if (!them) return fail("They aren't in this office any more.");

    const latest = latestEntryByUser(presence);
    const verdict = knockVerdict({
      status: resolvePresence(targetId, latest, Date.now()).status,
      isYou: targetId === me,
      alreadyTalking: talk !== null,
    });
    if (verdict.kind === "no") return fail(knockRefusal(verdict.reason, them.displayName));

    // Show the waiting (or open) state straight away, then tell them.
    talk =
      verdict.kind === "open"
        ? { phase: "open", withId: targetId, lines: [] }
        : { phase: "waiting", withId: targetId, since: Date.now() };
    publish();

    const sent = await sendTalk(targetId, {
      kind: verdict.kind === "open" ? "open" : "knock",
      from: me,
    });
    if (!sent) {
      talk = null;
      publish();
      return fail("We couldn't reach them. Try again in a moment.");
    }
    return OK;
  },

  async answerKnock(accept) {
    const me = userId;
    if (!me || talk?.phase !== "ringing") return fail("There's nobody at the door.");
    const withId = talk.withId;
    talk = accept ? { phase: "open", withId, lines: [] } : null;
    publish();
    await sendTalk(withId, { kind: accept ? "accept" : "decline", from: me });
    return OK;
  },

  async say(text) {
    const me = userId;
    if (!me || talk?.phase !== "open") return fail("That conversation is over.");
    const valid = validateSay(text);
    if (!valid.ok) return valid;

    const line: TalkLine = { id: newLineId(), from: me, text: cleanSay(text), at: Date.now() };
    const withId = talk.withId;
    talk = { ...talk, lines: [...talk.lines, line] };
    publish();

    const sent = await sendTalk(withId, {
      kind: "say",
      from: me,
      id: line.id,
      text: line.text,
      at: line.at,
    });
    return sent ? OK : fail("That didn't send. Check your connection.");
  },

  async endTalk() {
    const me = userId;
    const withId = talkPartner();
    talk = null;
    publish();
    if (me && withId) await sendTalk(withId, { kind: "bye", from: me });
    return OK;
  },
};

export const supabaseStore: OfficeStore = {
  kind: "live",

  subscribe(listener) {
    listeners.add(listener);
    start();
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => snapshot,
  getServerSnapshot: () => LOADING,
  actions,

  session: {
    createOffice: (profile) =>
      enterOffice(profile, (supabase) =>
        supabase.rpc("create_room", {
          p_display_name: cleanLine(profile.displayName, NAME_MAX),
          p_avatar_color: profile.avatar.color,
          p_avatar_shape: profile.avatar.shape,
          p_timezone: profile.timezone,
        }),
      ),

    joinOffice: (code, profile) => {
      const valid = validateCode(code);
      if (!valid.ok) return Promise.resolve(valid);
      return enterOffice(profile, (supabase) =>
        supabase.rpc("join_room", {
          p_code: cleanCode(code),
          p_display_name: cleanLine(profile.displayName, NAME_MAX),
          p_avatar_color: profile.avatar.color,
          p_avatar_shape: profile.avatar.shape,
          p_timezone: profile.timezone,
        }),
      );
    },

    async leave() {
      const supabase = getSupabase();
      // Guests can't come back as the same person, so tidy their seat away
      // (and close the office if they were the last one in it).
      await supabase.rpc("leave_room");
      await supabase.auth.signOut();
      disconnect(SIGNED_OUT);
    },

    async deleteOffice() {
      const supabase = getSupabase();
      const { error } = await supabase.rpc("delete_room");
      if (error) return fail(describe(error));
      // The office is gone; step out as a guest like leaving does.
      await supabase.auth.signOut();
      disconnect(SIGNED_OUT);
      return OK;
    },

    retry() {
      if (userId) void connect(userId);
      else disconnect(SIGNED_OUT);
    },
  },

  voice: {
    available: true,
    send(toId, signal) {
      const me = userId;
      if (!me) return;
      void sendTalk(toId, { kind: "voice", from: me, signal });
    },
    subscribe(listener) {
      voiceListeners.add(listener);
      return () => {
        voiceListeners.delete(listener);
      };
    },
  },

  world: {
    teammates: "live",
    sendPosition(x, y, seat) {
      if (!channel || !channelReady || !userId) return false;
      void channel.send({
        type: "broadcast",
        event: "pos",
        payload: { id: userId, x: Math.round(x), y: Math.round(y), seat },
      });
      return true;
    },
    sendEmote(emoji, hold) {
      if (!channel || !channelReady || !userId) return;
      void channel.send({ type: "broadcast", event: "emote", payload: { id: userId, emoji, hold } });
    },
    sendWave() {
      if (!channel || !channelReady || !userId) return;
      void channel.send({ type: "broadcast", event: "wave", payload: { id: userId } });
    },
    sendSnap(backdrop) {
      if (!channel || !channelReady || !userId) return;
      void channel.send({ type: "broadcast", event: "snap", payload: { id: userId, backdrop } });
    },
    subscribe(listener) {
      worldListeners.add(listener);
      return () => {
        worldListeners.delete(listener);
      };
    },
  },
};
