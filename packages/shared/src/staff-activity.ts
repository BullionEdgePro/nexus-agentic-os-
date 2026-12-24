/**
 * STAFF ACTIVITY (24 Dec 2026): everything every member of staff did, for the
 * admin account. What counts, over which time, and the shapes the server sends.
 * Spec: docs/superpowers/specs/2026-12-24-staff-activity-design.md
 */

/** One kind of work a person can do in Nexus or from an account connected to it. */
export type StaffActKind =
  | "reply" | "note" | "chat" | "task" | "call" | "booking" | "campaign" | "team"
  | "listing" | "photo" | "portal" | "document" | "pocket" | "proposal" | "agreement"
  | "file" | "customer" | "connected";

/** The three lights of the wall: WhatsApp, every other channel, and work inside Nexus. */
export const STAFF_ACT_GROUPS = ["whatsapp", "chats", "nexus"] as const;
export type StaffActGroup = (typeof STAFF_ACT_GROUPS)[number];
export const staffActGroup = (kind: StaffActKind, channel: string | null): StaffActGroup =>
  kind !== "reply" ? "nexus" : channel === "whatsapp" ? "whatsapp" : "chats";

const [MINUTE, HOUR] = [60_000, 3_600_000];
/** Each range has its own step, so that a day, a week and a month all read as a rhythm. */
export const STAFF_RANGES = {
  day: { bins: 96, step: 15 * MINUTE },
  week: { bins: 168, step: HOUR },
  month: { bins: 120, step: 6 * HOUR },
} as const;
export type StaffRange = keyof typeof STAFF_RANGES;

/** Dubai keeps one offset all year, so its midnights are always the edge of a step. */
const DUBAI = 4 * HOUR;
/** The time a range covers: whole steps, the last of them holding `now`. */
export function staffWindow(range: StaffRange, now: number): { from: number; to: number; bins: number; step: number } {
  const { bins, step } = STAFF_RANGES[range];
  const to = (Math.floor((now + DUBAI) / step) + 1) * step - DUBAI;
  return { from: to - bins * step, to, bins, step };
}

/** How many of one kind: replies are told apart by their channel. */
export type StaffActCount = { kind: StaffActKind; channel: string | null; n: number };

export type StaffPulsePerson = {
  employeeId: string;
  fullName: string;
  jobTitle: string | null;
  businessSlug: string;
  businessName: string;
  /** Where in the range something happened: [step, how many], by group. */
  beats: Record<StaffActGroup, Array<[number, number]>>;
  counts: StaffActCount[];
  /** The last thing they did, in or before the range. Null: nothing Nexus can see. */
  lastAt: string | null;
  /** Customers whose last message nobody has answered. */
  waiting: number;
  oldestWaitingAt: string | null;
  /** Whether any account of theirs is connected: without one, Nexus cannot see their chats. */
  connected: boolean;
};
export type StaffPulse = { at: string; range: StaffRange; from: string; to: string; people: StaffPulsePerson[] };

/** The header tab's few figures: the last 24 hours. */
export type StaffNow = { at: string; staff: number; active: number; pieces: number; beats: number[] };

/** One piece of work, in the list. */
export type StaffAct = {
  id: string;
  at: string;
  kind: StaffActKind;
  channel: string | null;
  /** Null: done from an account the business shares, and nobody can say by whom. */
  person: { id: string; name: string; left: boolean } | null;
  businessSlug: string;
  /** A code that says which of its kind: "moved", "on", "assigned"... */
  what: string | null;
  /** The words that go with it: the message, the task, the step. */
  detail: string | null;
  contact: string | null;
  conversationId: string | null;
  unitId: string | null;
  unit: string | null;
  /** How many at once: photos, people a campaign went to. */
  n: number;
  /** Brought in from before the account was connected. */
  old: boolean;
};
export type StaffActsPage = { acts: StaffAct[]; next: string | null };

/** One connected account, and how the reading of it stands. */
export type StaffAccount = {
  id: string;
  provider: string;
  /** Null: the business's own. */
  person: { id: string; name: string } | null;
  businessSlug: string;
  businessName: string;
  /** The number, address or Page. */
  name: string | null;
  connectedAt: string;
  lastReadAt: string | null;
  /** Why it has to be connected again, in words. */
  problem: string | null;
  /** WhatsApp takes replies but no new conversations, and why. */
  cannotStart: string | null;
  lastInAt: string | null;
  lastOutAt: string | null;
  inWeek: number;
  outWeek: number;
  /** The oldest message of it that is in Nexus. */
  oldestAt: string | null;
  past: { state: "done" | "importing" | "requested" | "declined" | "refused"; progress: number; imported: number; chats: number; oldest: string | null; stalled: boolean; requestedAt: string | null; error: string | null; updatedAt: string } | null;
  broughtIn: { messages: number; oldest: string | null; done: boolean } | null;
};
export type StaffAccounts = {
  at: string;
  accounts: StaffAccount[];
  /** Active staff with no account connected at all. */
  without: Array<{ id: string; name: string; businessSlug: string }>;
};
