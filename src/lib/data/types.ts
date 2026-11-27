/**
 * Domain types shared by every data source (the Phase 1 mock and, later,
 * Supabase). Screens depend only on these, never on a concrete backend.
 */

/** A status a person chooses for themselves. */
export type PresenceStatus = "online" | "busy" | "away";

/**
 * What the room shows. Neither extra is ever chosen from the status picker:
 * "offline" means "not connected", and "focus" means a focus session is still
 * running (see `focusUntil`), which outranks whatever status was picked.
 */
export type DisplayStatus = PresenceStatus | "offline" | "focus";

export type Role = "admin" | "member";

export const AVATAR_COLORS = [
  "peach",
  "mint",
  "sky",
  "lilac",
  "butter",
  "rose",
] as const;
export type AvatarColor = (typeof AVATAR_COLORS)[number];

export const AVATAR_SHAPES = ["round", "bear", "cat", "bunny"] as const;
export type AvatarShape = (typeof AVATAR_SHAPES)[number];

export interface AvatarStyle {
  color: AvatarColor;
  shape: AvatarShape;
}

export interface Member {
  id: string;
  displayName: string;
  avatar: AvatarStyle;
  /** IANA time zone, e.g. "Europe/Lisbon". */
  timezone: string;
  role: Role;
  /** Durable copy of the chosen status, restored after a reload. */
  status: PresenceStatus;
  statusNote: string;
  statusUpdatedAt: number;
  /** When their focus session ends, or null when they aren't in one. */
  focusUntil: number | null;
  joinedAt: number;
}

/**
 * One live connection (one browser tab) in the workspace presence channel.
 * A person with no entries is offline; a person with several tabs has several.
 */
export interface PresenceEntry {
  userId: string;
  connectionId: string;
  status: PresenceStatus;
  note: string;
  updatedAt: number;
  /** When their focus session ends, or null when they aren't in one. */
  focusUntil: number | null;
  /**
   * Their microphone is switched on, so they can be heard by anyone the voice
   * rules put them with. Lives only in presence: it is per-tab and per-visit,
   * never saved.
   */
  voiceOn: boolean;
}

export interface CheckIn {
  id: string;
  userId: string;
  /** The author's local calendar day, "YYYY-MM-DD". One check-in per day. */
  date: string;
  yesterday: string;
  today: string;
  blockers: string;
  createdAt: number;
  updatedAt: number;
}

export interface CheckInInput {
  yesterday: string;
  today: string;
  blockers: string;
}

export interface Invite {
  id: string;
  token: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  revokedAt: number | null;
  useCount: number;
}

export interface Workspace {
  id: string;
  name: string;
  /** The shared guest office anyone can walk into (as opposed to a team's own workspace). */
  demo?: boolean;
  /** The office's code (like "PKX4QZ"): type it in to join. */
  code?: string;
}

/** The message on the meeting room whiteboard. */
export interface BoardNote {
  text: string;
  /** Who wrote it; null once they have left the workspace. */
  authorId: string | null;
  updatedAt: number;
}

/** The games in the game corner. */
export const GAMES = ["snack", "darts"] as const;
export type GameId = (typeof GAMES)[number];

/** Someone's best score in one game. */
export interface GameScore {
  game: GameId;
  userId: string;
  score: number;
  at: number;
}

/** Backdrops for the photo booth. */
export const PHOTO_BACKDROPS = ["garden", "stars", "confetti", "sunset"] as const;
export type PhotoBackdrop = (typeof PHOTO_BACKDROPS)[number];

/** How each pookie poses for the camera (picked for them). */
export const PHOTO_POSES = ["wave", "peace", "jump", "heart"] as const;
export type PhotoPose = (typeof PHOTO_POSES)[number];

/** Someone in a photo, as they looked when it was taken. */
export interface PhotoPerson {
  id: string;
  name: string;
  avatar: AvatarStyle;
  pose: PhotoPose;
}

/** A team photo from the booth, pinned on the photo wall. */
export interface Photo {
  id: string;
  takenAt: number;
  /** Who pressed the button; null once they've left. */
  takenBy: string | null;
  backdrop: PhotoBackdrop;
  /** One to four people, left to right. */
  people: PhotoPerson[];
}

/** Shared things in the office itself, saved for everyone. */
export interface OfficeThings {
  board: BoardNote | null;
  /** Plant id (from the office map) to when it was last watered. */
  plants: Record<string, number>;
  /** Everyone's best score in each game (one per person per game). */
  scores: GameScore[];
  /** The photo wall, newest first. */
  photos: Photo[];
}

export interface OfficeState {
  /** Current time, refreshed by the store so rendering stays pure. */
  now: number;
  workspace: Workspace;
  currentUserId: string;
  members: Member[];
  presence: PresenceEntry[];
  checkIns: CheckIn[];
  invites: Invite[];
  things: OfficeThings;
  /** The one conversation you're in, or being asked about. Null most of the time. */
  talk: Talk | null;
}

/** One line of a conversation. */
export interface TalkLine {
  id: string;
  /** Who said it. */
  from: string;
  text: string;
  at: number;
}

/**
 * A knock and the conversation it opens, as one small state machine. Only one
 * runs at a time: a knock arriving while you're in a conversation is turned
 * away for you.
 */
export type Talk =
  /** You knocked on someone who was busy; waiting to hear back. */
  | { phase: "waiting"; withId: string; since: number }
  /** Someone knocked on you and is waiting for an answer. */
  | { phase: "ringing"; withId: string; since: number }
  /** You're chatting. */
  | { phase: "open"; withId: string; lines: TalkLine[] }
  /** They said not now. */
  | { phase: "declined"; withId: string };

export type ActionResult = { ok: true } | { ok: false; error: string };

export interface ProfileInput {
  displayName: string;
  avatar: AvatarStyle;
  timezone: string;
}

/** Everything a screen can ask the backend to do. Async so Supabase fits later. */
export interface OfficeActions {
  setStatus(status: PresenceStatus): Promise<ActionResult>;
  setStatusNote(note: string): Promise<ActionResult>;
  /** Switches your microphone on or off for everyone the voice rules put you with. */
  setVoice(on: boolean): Promise<ActionResult>;
  /** Starts (or extends) a focus session, so nobody can knock for a while. */
  startFocus(minutes: number): Promise<ActionResult>;
  /** Ends a focus session early; you go back to whatever status you had. */
  endFocus(): Promise<ActionResult>;
  saveCheckIn(input: CheckInInput): Promise<ActionResult>;
  updateProfile(input: ProfileInput): Promise<ActionResult>;
  renameWorkspace(name: string): Promise<ActionResult>;
  setMemberRole(userId: string, role: Role): Promise<ActionResult>;
  removeMember(userId: string): Promise<ActionResult>;
  createInvite(): Promise<ActionResult>;
  revokeInvite(inviteId: string): Promise<ActionResult>;
  /** Anyone in the workspace can write on the whiteboard. Empty text wipes it. */
  writeBoard(text: string): Promise<ActionResult>;
  waterPlant(plantId: string): Promise<ActionResult>;
  /** Saves a finished round. Only beats your best if it's higher. */
  submitScore(game: GameId, score: number): Promise<ActionResult>;
  /** Pins a booth photo of these people (you must be one of them) to the wall. */
  pinPhoto(backdrop: PhotoBackdrop, peopleIds: string[]): Promise<ActionResult>;
  /** Takes a photo off the wall: anyone in it, whoever took it, or an admin. */
  removePhoto(photoId: string): Promise<ActionResult>;
  /** Knocks on a teammate. Opens the chat if they're free, or asks if they're busy. */
  knock(userId: string): Promise<ActionResult>;
  /** Answers a knock someone made on you: accept opens the chat, decline says not now. */
  answerKnock(accept: boolean): Promise<ActionResult>;
  /** Sends a line in the open conversation. */
  say(text: string): Promise<ActionResult>;
  /** Closes the conversation (or clears a knock that went nowhere) for both sides. */
  endTalk(): Promise<ActionResult>;
}

/** Where this browser stands with the office. */
export type OfficeConnection =
  | { phase: "loading" }
  /** Not in an office yet: pick a nickname, then create one or join with a code. */
  | { phase: "signed-out" }
  | { phase: "error"; message: string }
  | { phase: "ready"; state: OfficeState };



export interface GuestProfile {
  displayName: string;
  avatar: AvatarStyle;
  timezone: string;
}

export interface SessionActions {
  /** Make a new office with your nickname and pookie, and walk in as its admin. */
  createOffice(profile: GuestProfile): Promise<ActionResult>;
  /** Walk into a friend's office by its code. */
  joinOffice(code: string, profile: GuestProfile): Promise<ActionResult>;
  /** Leave the office for good (your name goes with you); come back any time with the code. */
  leave(): Promise<void>;
  /** Admin only: close the whole office. It and everyone's things go, and everyone drops to the lobby. */
  deleteOffice(): Promise<ActionResult>;
  /** Try connecting again after an error. */
  retry(): void;
}

/** What travels between browsers so everyone sees everyone else move. */
export type WorldMessage =
  /** `seat` is the seat they are sitting in, if any. */
  | { type: "position"; id: string; x: number; y: number; seat: string | null }
  | { type: "wave"; id: string }
  /** A quick emoji over someone's head, or (hold) something they carry for a while. */
  | { type: "emote"; id: string; emoji: string; hold: boolean }
  /** Someone started the photo booth countdown. */
  | { type: "snap"; id: string; backdrop: PhotoBackdrop }
  /** Someone just connected: a good moment to tell them where you are. */
  | { type: "peer-joined"; id: string };

/**
 * What two browsers say to each other to open a voice line. It is only the
 * handshake: the sound itself goes directly between them, never through here.
 */
export interface VoiceSignal {
  from: string;
  kind: "offer" | "answer" | "ice" | "hangup";
  /** The session description, for an offer or an answer. */
  sdp?: string;
  /** One network candidate, for "ice". */
  candidate?: unknown;
}

/** Carries voice handshakes over each person's private inbox. */
export interface VoiceTransport {
  /** True when this office can actually carry voice (the sample office can't). */
  available: boolean;
  send(toId: string, signal: Omit<VoiceSignal, "from">): void;
  subscribe(listener: (signal: VoiceSignal) => void): () => void;
}

export interface WorldTransport {
  /**
   * "simulated": teammates are sample people, walked around locally.
   * "live": teammates are real, and move when their browser says so.
   */
  teammates: "simulated" | "live";
  /** Returns false if it couldn't be sent yet (still connecting): try again shortly. */
  sendPosition(x: number, y: number, seat: string | null): boolean;
  sendWave(): void;
  sendEmote(emoji: string, hold: boolean): void;
  /** Tells everyone the photo booth countdown just started. */
  sendSnap(backdrop: PhotoBackdrop): void;
  subscribe(listener: (message: WorldMessage) => void): () => void;
}

export interface OfficeStore {
  /** "sample" is the built-in pretend office; "live" is the real backend. */
  kind: "sample" | "live";
  subscribe(listener: () => void): () => void;
  /** Must return the same object until something changes. */
  getSnapshot(): OfficeConnection;
  /** The server never has an office: it only exists once a browser connects. */
  getServerSnapshot(): OfficeConnection;
  actions: OfficeActions;
  session: SessionActions;
  world: WorldTransport;
  voice: VoiceTransport;
}
