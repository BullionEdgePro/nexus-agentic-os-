/**
 * The AI desk manager's decision rules (23 Dec 2026). The model picks one
 * action from a fixed menu; this is the code every pick passes before it acts.
 * Pure: no database, no clock but the one given.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md §5-6
 */
import { LANES, isLawyerLane } from "./lanes.js";
import { closeProblem, moveProblem } from "./rules.js";
import type { DeskConflictMatch, FeeKind, FileFacts, LaneId } from "./types.js";

export type AiAction =
  | "assign"
  | "move"
  | "close"
  | "set_facts"
  | "conflict_decision"
  | "send_quote"
  | "message_client"
  | "hand_to_person"
  | "wait";

export type AiDecision = {
  action: AiAction;
  reason: string;
  confidence: "high" | "medium" | "low";
  to?: string;
  closeReason?: string;
  employeeId?: string;
  facts?: { otherParty?: string; documentsIn?: string[]; engagementSignedOn?: string; dueOn?: string };
  message?: string;
  messageKind?: "step_update" | "documents" | "payment" | "quote_followup" | "conflict" | "abr";
  lookAgainAfter?: string;
};

/** Everything the manager knows about one file when it decides. */
export type AiFileFacts = {
  fileId: string;
  organizationId: string;
  businessSlug: string;
  lane: LaneId;
  step: string;
  closed: boolean;
  daysOnStep: number;
  quoteAed: number | null;
  quoteSentAt: string | null;
  paidAed: number | null;
  paidOn: string | null;
  otherParty: string | null;
  conflictCheckedAt: string | null;
  conflictDecision: "clear" | "conflict" | null;
  engagementSignedOn: string | null;
  documentsIn: string[];
  documentsMissing: string[];
  assignedEmployeeId: string | null;
  contactName: string | null;
  contactOwnerEmployeeId: string | null;
  optedOut: boolean;
  handover: boolean;
  aiPausedUntil: string | null;
  aiHoldUntil: string | null;
  windowOpen: boolean;
  aiMessagesToday: number;
  aiMessagesThisStep: number;
  aiMessagesBusinessLastHour: number;
  openHandOff: boolean;
  service: { id: string; name: string; feeKind: FeeKind; feeAed: number | null } | null;
  recentMessages: { from: "client" | "business"; text: string; at: string }[];
  conflictMatches: DeskConflictMatch[] | null;
  /** Family files whose other party carries this client's name. */
  reverseMatches: { name: string; fileId: string; open: boolean }[] | null;
  staff: { id: string; name: string; openFiles: number; lanesHandled: LaneId[] }[];
  appointment: { at: string; cancelled: boolean } | null;
  /** The last message that went out on the client's WhatsApp chat, from anyone (a person, the chat agent, the AI). */
  lastOutboundAt: string | null;
};

/** Steps that record work only a person or a government office does: staff move these. */
export const WORK_STEPS: Record<LaneId, string[]> = {
  setup: ["B6", "B7"],
  visa: ["V6", "V7"],
  attestation: ["A5", "A6"],
  legal: ["L7"],
  litigation: [],
};

/** Outcomes no data can show: only a person closes a file this way. */
export const PERSON_ONLY_CLOSES = ["completed", "delivered", "refused"];

const FACT_KEYS: readonly string[] = ["otherParty", "documentsIn", "engagementSignedOn", "dueOn"];
const PER_DAY = 1;
const PER_STEP = 4;
const PER_HOUR = 30;
/** No AI message within this long of the last message out, so two never land back to back. */
const RECENT_MS = 10 * 60_000;
/** Asia/Dubai is UTC+4 all year. */
const DUBAI_MS = 4 * 3_600_000;
const QUIET_FROM = 21;
const QUIET_UNTIL = 9;

const dubai = (now: Date) => new Date(now.getTime() + DUBAI_MS);

/** 21:00 to 08:59 in Dubai. */
export function isQuietHour(now: Date): boolean {
  const hour = dubai(now).getUTCHours();
  return hour >= QUIET_FROM || hour < QUIET_UNTIL;
}

/** The date in Dubai, YYYY-MM-DD. */
export function dubaiDay(now: Date): string {
  return dubai(now).toISOString().slice(0, 10);
}

/** A full name as the strict rules compare it: lowercase, no punctuation, single spaces. */
export function normaliseName(s: string): string {
  return s
    .toLowerCase()
    .replace(/['’]/g, "")
    // Dotted initials ("L.L.C.", "F.Z.E") become one word before the dots go, then the spaced "l l c".
    .replace(/(?<![\p{L}\p{N}])\p{L}(?:\.\s*\p{L}(?![\p{L}\p{N}]))+\.?/gu, (m) => `${m.replace(/[.\s]/g, "")} `)
    .replace(/\bl\s+l\s+c\b/g, "llc")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

/**
 * What a client writes when they do not give a name (final review, 23 Dec 2026):
 * a role or a placeholder. Kept normalised, as normaliseName leaves them.
 */
const NOT_A_NAME = new Set(
  [
    "landlord", "tenant", "employer", "employee", "company", "husband", "wife", "spouse", "partner", "bank",
    "unknown", "none", "n/a", "na", "tbc", "tbd", "not sure", "someone", "client", "other party",
  ].map(normaliseName)
);

/**
 * Whether an other party is a name the conflict check can run on: two letters
 * at least, and not a role or a placeholder ("my landlord", "N/A", "-"), with
 * or without "my" or "the" in front.
 */
export function namedParty(s: string | null | undefined): boolean {
  const name = normaliseName(s ?? "");
  if ((name.match(/\p{L}/gu) ?? []).length < 2) return false;
  const bare = name.replace(/^(?:my|the)\s+/, "");
  return !NOT_A_NAME.has(name) && !NOT_A_NAME.has(bare);
}

/** Words that join or dress a name and so say nothing about whose it is. */
const NAME_PARTICLES = new Set([
  "al", "bin", "bint", "ibn", "abu", "um", "el", "the", "and", "of", "llc", "fze", "fzco", "dmcc", "co", "ltd", "company",
]);

/** How many words two names share, leaving out particles and company words. */
export function sharedNameWords(a: string, b: string): number {
  const words = (s: string) => new Set(normaliseName(s).split(" ").filter((w) => w && !NAME_PARTICLES.has(w)));
  const other = words(b);
  return [...words(a)].filter((w) => other.has(w)).length;
}

/**
 * The two conflicts code decides by itself, whatever the model thinks: the other
 * party is a client of the family, or this client is the other party on an open
 * family file. The same opponent on two files is not one of them.
 */
export function strictConflict(facts: AiFileFacts): { conflict: true; why: string } | null {
  const other = normaliseName(facts.otherParty ?? "");
  if (other && facts.conflictMatches?.some((m) => m.how === "client" && normaliseName(m.name) === other)) {
    return { conflict: true, why: "The other party has the same full name as one of our clients." };
  }
  const client = normaliseName(facts.contactName ?? "");
  if (client && facts.reverseMatches?.some((m) => m.open && normaliseName(m.name) === client)) {
    return { conflict: true, why: "This client has the same full name as the other party on an open file." };
  }
  return null;
}

/** Why the AI leaves this file alone for now, or null. */
function standDown(f: AiFileFacts, now: Date): string | null {
  const after = (at: string | null) => at !== null && Date.parse(at) > now.getTime();
  if (f.closed) return "This file is closed.";
  if (after(f.aiPausedUntil)) return "An AI action on this file was undone; the AI is paused on it.";
  if (after(f.aiHoldUntil)) return "A person has just worked on this file.";
  if (f.handover) return "A person is handling this chat.";
  if (f.openHandOff) return "A hand-off on this file is waiting for a person.";
  return null;
}

/**
 * The send refusals that time passes (23 Dec 2026): the runner records them as
 * a wait with a time to look again, not a hand-off. The per-step cap is not one:
 * time never clears it, so a file at its cap goes to a person.
 */
export const SEND_LATER = {
  quiet: "No messages between 21:00 and 09:00 Dubai time.",
  window: "The 24-hour WhatsApp window is closed.",
  day: "The client has already had an AI message today.",
  hour: "The business has sent 30 AI messages in the last hour.",
  recent: "A message went to this client less than 10 minutes ago.",
} as const;
const STEP_CAP = "The client has had four AI messages on this step.";
const LATER_REASONS: readonly string[] = Object.values(SEND_LATER);

/** Why the AI may not send this client anything now, or null. */
function sendProblem(f: AiFileFacts, now: Date, notice = false): string | null {
  if (f.optedOut) return "The client has opted out of messages.";
  if (!f.windowOpen) return SEND_LATER.window;
  if (isQuietHour(now)) return SEND_LATER.quiet;
  if (!notice && f.aiMessagesThisStep >= PER_STEP) return STEP_CAP;
  if (f.aiMessagesBusinessLastHour >= PER_HOUR) return SEND_LATER.hour;
  // The runner's own closing notice is exempt: it goes with the close.
  if (!notice && f.lastOutboundAt !== null && now.getTime() - Date.parse(f.lastOutboundAt) < RECENT_MS) return SEND_LATER.recent;
  return null;
}

const NOT_NAMED = "The other party is not named.";

/**
 * The legal lane's consultation steps (final review, 23 Dec 2026): into L4 only
 * with a consultation booked, into L5 only once it has taken place. Moving back
 * needs neither.
 */
function consultationProblem(f: AiFileFacts, to: string, now: Date): string | null {
  if (f.lane !== "legal") return null;
  const steps = LANES.legal.steps.map((s) => s.id);
  const from = steps.indexOf(f.step);
  const into = (step: string) => steps.indexOf(to) >= steps.indexOf(step) && from < steps.indexOf(step);
  const booked = f.appointment !== null && !f.appointment.cancelled;
  if ((into("L4") || into("L5")) && !booked) return "No consultation is booked.";
  if (into("L5") && Date.parse(f.appointment!.at) > now.getTime()) return "The consultation has not taken place yet.";
  return null;
}

const filled = (v: unknown) => typeof v === "string" && v.trim() !== "";

/** Why the AI may not save these facts, or null. A blank would wipe what is recorded. */
function factsProblem(f: AiFileFacts, facts: NonNullable<AiDecision["facts"]>): string | null {
  const entries = Object.entries(facts);
  if (entries.length === 0) return "No facts were given.";
  const barred = entries.map(([k]) => k).filter((k) => !FACT_KEYS.includes(k));
  if (barred.length) return `The AI does not record ${barred.join(", ")}.`;
  for (const [key, value] of entries) {
    const given = key === "documentsIn" ? Array.isArray(value) && value.length > 0 && value.every(filled) : filled(value);
    if (!given) return `${key} is empty.`;
  }
  if (facts.otherParty !== undefined && !namedParty(facts.otherParty)) return NOT_NAMED;
  const checked = f.conflictCheckedAt !== null || f.conflictDecision !== null;
  if (checked && facts.otherParty !== undefined && facts.otherParty !== f.otherParty) {
    return "The other party cannot change once the conflict check is recorded.";
  }
  return null;
}

function actionProblem(f: AiFileFacts, d: AiDecision, now: Date): string | null {
  // The same words as a person gets, from the same rules.
  const file: FileFacts = {
    lane: f.lane,
    step: f.step,
    quoteAed: f.quoteAed,
    paidAed: f.paidAed,
    paidOn: f.paidOn,
    otherParty: f.otherParty,
    conflictCheckedAt: f.conflictCheckedAt,
    engagementSignedOn: f.engagementSignedOn,
    closedAt: f.closed ? "closed" : null,
  };
  switch (d.action) {
    case "assign":
      return f.staff.some((s) => s.id === d.employeeId) ? null : "That is not one of this business's staff.";
    case "move":
      if (!d.to) return "No step was named.";
      if (f.conflictDecision === "conflict") return "A conflict was found; this file does not move.";
      if (WORK_STEPS[f.lane].includes(d.to) || WORK_STEPS[f.lane].includes(f.step)) {
        return "Only a person moves a file into or out of a work step.";
      }
      return moveProblem(file, d.to) ?? consultationProblem(f, d.to, now);
    case "close":
      if (!d.closeReason) return "No reason to close was given.";
      if (WORK_STEPS[f.lane].includes(f.step)) return "Only a person closes a file that is on a work step.";
      if (PERSON_ONLY_CLOSES.includes(d.closeReason)) return "Only a person closes a file that way.";
      return closeProblem(f.lane, d.closeReason);
    case "set_facts":
      return factsProblem(f, d.facts ?? {});
    case "conflict_decision":
      if (!LANES[f.lane].lawyer) return "This lane has no conflict check.";
      if (f.conflictCheckedAt) return "The conflict check is already recorded.";
      // A missing other party is the runner's to say; a role or a placeholder is never checked.
      return f.otherParty && !namedParty(f.otherParty) ? NOT_NAMED : null;
    case "send_quote":
      if (f.conflictDecision === "conflict") return "A conflict was found; no quote is sent.";
      if (isLawyerLane(f.lane)) return "A lawyer sets legal fees, not the AI.";
      if (f.service?.feeKind !== "fixed" || f.service.feeAed == null) return "Only a fixed fee is quoted by the AI.";
      if (f.paidOn || f.quoteSentAt) return "This file's quote has already been sent or paid.";
      // The quote is made once: a different figure, or the same one again, is a person's to send.
      if (f.quoteAed !== null) return "A quote is already on this file; a person re-quotes.";
      if (f.aiMessagesToday >= PER_DAY) return SEND_LATER.day;
      return sendProblem(f, now);
    case "message_client": {
      if (!d.message?.trim()) return "The message is empty.";
      if (f.conflictDecision === "conflict" && d.messageKind !== "conflict") {
        return "A conflict was found; only the conflict notice is sent.";
      }
      // A conflict or ABR notice is told once and is no chase: the chase caps do not hold it.
      const notice = d.messageKind === "conflict" || d.messageKind === "abr";
      if (!notice && f.aiMessagesToday >= PER_DAY) return SEND_LATER.day;
      return sendProblem(f, now, notice);
    }
    case "hand_to_person":
    case "wait":
      return null;
    default:
      return "That is not an action the AI has.";
  }
}

/**
 * The gate: whether the AI may do what it decided, and why not when it may not.
 * `later` marks a message or quote held only by something time passes: quiet
 * hours, the closed window, the day's chase or the business's hourly cap.
 */
export function checkDecision(
  facts: AiFileFacts,
  d: AiDecision,
  now: Date
): { ok: true } | { refused: string; later?: true } {
  const blocked = standDown(facts, now);
  if (blocked) return d.action === "wait" ? { ok: true } : { refused: blocked };
  if (d.confidence !== "high" && d.confidence !== "medium") return { refused: "The AI is unsure." };
  const problem = actionProblem(facts, d, now);
  if (!problem) return { ok: true };
  const sends = d.action === "message_client" || d.action === "send_quote";
  return sends && LATER_REASONS.includes(problem) ? { refused: problem, later: true } : { refused: problem };
}
