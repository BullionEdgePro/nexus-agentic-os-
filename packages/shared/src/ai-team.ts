import { inJurisPrimeFamily } from "./desks/index.js";
import { businessDay } from "./business-day.js";
import { MIN_ACTIVE_DAYS, MIN_BACKTEST_DAYS, MIN_HISTORY_DAYS } from "./forecast.js";
import { isJobStalled, knowledgeRefreshBoundHours, type ScheduledJob } from "./schedule.js";
import { BUSINESSES_WITH_WORKFLOW } from "./workflows/index.js";

/**
 * THE AI TEAM (24 Dec 2026): one page per business, showing every AI agent that
 * business has and the work each one really did.
 *
 * Pure. packages/db ai-team.ts reads the figures of one business; this decides
 * which agents it has, how each one is doing, and the words. Two rules bind it:
 *
 *   NOTHING IS CLAIMED THAT IS NOT RECORDED. A figure is a count of rows. An
 *   agent with no work says why, in one sentence. A helper whose uses were
 *   never counted has `recent: null`, which is not a zero.
 *
 *   NOBODY IS NAMED. The reads bring codes ("high", "customer-waiting"), never
 *   a title or a message, because those hold customers' names.
 *
 * Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md
 */

export type AiAgentKey =
  | "chat" | "judge" | "memory"
  | "scorer" | "assigner" | "desk" | "reader" | "followups" | "bayut"
  | "knowledge" | "learning" | "watchtower" | "guard" | "forecaster"
  | "replies" | "writer" | "lister" | "analyst" | "guide";
export type AiAgentCrew = "customers" | "work" | "watch" | "staff";
/** "ai" runs a model; "auto" follows fixed rules. The page says which is which. */
export type AiAgentKind = "ai" | "auto";
export type AiAgentState = "working" | "ready" | "waiting" | "off" | "trouble";
/** What several quiet agents may be waiting for together. */
export type AiTeamNeed = "line" | "pages" | "history";

/** The helpers staff use on demand: counted in ai_helper_uses (migration 141). */
export const AI_HELPERS = ["replies", "writer", "lister", "analyst", "guide"] as const;
export type AiHelper = (typeof AI_HELPERS)[number];

export const AI_CREWS: { key: AiAgentCrew; name: string }[] = [
  { key: "customers", name: "Talks to customers" },
  { key: "work", name: "Runs the work" },
  { key: "watch", name: "Learns and keeps watch" },
  { key: "staff", name: "Helps the staff" },
];

/** How many days of bars an agent shows, and the "30 days" in every figure. */
export const AI_TEAM_DAYS = 30;
const DAY_MS = 24 * 3600e3;
const FEED_LINES = 10;
const LATEST_LINES = 8;

export type AiTeamWork = { recent: number; all: number; lastAt: string | null; byDay: Record<string, number> };
/** One piece of work, as codes: the words are made here. */
export type AiTeamMoment = { at: string; code: string; detail?: string | null };
export type AiTeamBeat = { lastFinishedAt: string | null; lastErrorAt: string | null };
/** One website check. It passed (`ok`) only when Business HQ has no warning about it; `problem` is that warning. */
export type AiTeamCheck = {
  kind: string; ok: boolean | null; ranAt: string;
  ms: number | null; until: string | null; score: number | null; problem: string | null;
};
/** This business's own Bayut key. The sync runs for every business, so its heartbeat says nothing about one. */
export type AiTeamBayutKey = "none" | "unchecked" | "working" | "unreachable" | "account-off" | "refused";

/** What the database read brings, for ONE business. */
export type AiTeamCounts = {
  slug: string;
  name: string;
  now: string;
  /** Whether a WhatsApp number the AI answers on reaches this business. */
  line: boolean;
  chatOn: boolean;
  chatModel: string | null;
  deskMode: "off" | "watch" | "act";
  openFiles: number;
  /** The desk manager's hand-offs still waiting for a person. */
  handed: number;
  autoAssign: boolean;
  /** null: there is no record to count (the helper counter is not there yet). */
  work: Partial<Record<AiAgentKey, AiTeamWork | null>>;
  latest: Partial<Record<AiAgentKey, AiTeamMoment[]>>;
  beats: Partial<Record<ScheduledJob, AiTeamBeat>>;
  /** `missed`: replies of the last 24 hours the checker's model never read. They are in none of the others. */
  judged: { low: number; medium: number; high: number; personal: number; missed: number };
  notes: number;
  rules: { on: number; waiting: number };
  knowledge: { pages: number; passages: number; failing: number; lastCheckedAt: string | null };
  priorities: { urgent: number; high: number; normal: number; low: number };
  alerts: { open: number; urgent: number; solved: number; kinds: { kind: string; n: number }[] };
  checks: AiTeamCheck[];
  forecast: { next: { day: string; predicted: number; low: number; high: number } | null; scored: number; inRange: number };
  portals: { portal: string; live: number; refused: number }[];
  bayutKey: AiTeamBayutKey;
};

/** A small chart of the agent's own kind of work, besides its thirty daily bars. */
export type AiAgentPicture =
  /** One bar, split. A part with a tone is a verdict; without, the parts run from most to least. `label` says which days it covers. */
  | { kind: "split"; label: string; parts: { label: string; n: number; tone?: "good" | "warn" | "bad" }[] }
  | { kind: "list"; label: string; rows: { label: string; n: number }[] }
  | { kind: "checks"; rows: { label: string; ok: boolean | null }[] }
  | { kind: "range"; label: string; low: number; high: number; expected: number }
  | { kind: "mode"; modes: string[]; on: number };

export type AiTeamAgent = {
  key: AiAgentKey;
  name: string;
  role: string;
  never: string;
  kind: AiAgentKind;
  model: string | null;
  crew: AiAgentCrew;
  rhythm: string;
  state: AiAgentState;
  why: string;
  need: AiTeamNeed | null;
  /** Work in the last 30 days, and ever; null when nothing counts it yet. */
  recent: number | null;
  all: number | null;
  /** What one piece of work is called: [one, many]. */
  unit: [string, string];
  /** One figure per Dubai day, oldest first; null when only the latest state is kept. */
  days: number[] | null;
  lastAt: string | null;
  facts: { label: string; value: string }[];
  picture: AiAgentPicture | null;
  latest: { at: string; text: string }[];
  href: string;
};
export type AiTeamFeedLine = { agent: AiAgentKey; name: string; at: string; text: string };
export type AiTeam = {
  slug: string;
  name: string;
  at: string;
  headline: string;
  totals: { agents: number; working: number; recent: number; needsPerson: number };
  /** The one thing that would wake several agents at once. */
  wake: { need: AiTeamNeed; agents: string[]; title: string; text: string; href: string } | null;
  agents: AiTeamAgent[];
  feed: AiTeamFeedLine[];
};

// ---------------------------------------------------------------- who they are

type Profile = Pick<AiTeamAgent, "name" | "role" | "never" | "kind" | "crew" | "rhythm" | "unit" | "href"> & {
  model?: string;
  /** Only the latest state is kept, so there is no daily chart. */
  noDays?: true;
};

const PROFILES: Record<AiAgentKey, Profile> = {
  chat: {
    name: "Chat agent", kind: "ai", crew: "customers", rhythm: "Whenever a customer writes",
    role: "Answers customers on WhatsApp, day and night, from the business's own pages.",
    never: "Never guesses. When it is not sure, it hands the chat to a person.",
    unit: ["reply", "replies"], href: "/deck/agent",
  },
  judge: {
    name: "Safety checker", kind: "ai", crew: "customers", rhythm: "Before every AI reply",
    role: "Reads every AI reply before the customer does, and stops a risky one.",
    never: "Never writes to a customer itself.",
    unit: ["check", "checks"], href: "/deck/quality", model: "claude-haiku-4-5",
  },
  memory: {
    name: "Memory keeper", kind: "ai", crew: "customers", rhythm: "After an AI chat",
    role: "Keeps a short note on each customer, so the next chat starts where the last one ended.",
    never: "Never guesses about a person. It writes down only what was said.",
    unit: ["note", "notes"], href: "/deck/customers", model: "claude-haiku-4-5", noDays: true,
  },
  scorer: {
    name: "Lead scorer", kind: "auto", crew: "work", rhythm: "On every new message",
    role: "Marks each new message by how urgent and how promising it is.",
    never: "Never hides a message or answers it. It only marks it.",
    unit: ["message scored", "messages scored"], href: "/inbox",
  },
  assigner: {
    name: "Chat sharer", kind: "auto", crew: "work", rhythm: "When a chat has nobody",
    role: "Gives each waiting chat to a member of staff who is on shift, in turn.",
    never: "Never takes a chat away from the person who has it.",
    unit: ["chat given out", "chats given out"], href: "/inbox",
  },
  desk: {
    name: "Desk manager", kind: "ai", crew: "work", rhythm: "Every 15 minutes, and when a client writes",
    role: "Moves each client's file to its next step, sends the quote and asks for what is missing.",
    never: "Never records a payment. A person ticks Paid.",
    unit: ["decision", "decisions"], href: "/deck/desk", model: "claude-sonnet-5",
  },
  reader: {
    name: "Document reader", kind: "ai", crew: "work", rhythm: "When a client sends a document",
    role: "Looks at each document a client sends and files it under the right name.",
    never: "Never says a document is valid. It only says what it is.",
    unit: ["document", "documents"], href: "/deck/desk", model: "claude-haiku-4-5",
  },
  followups: {
    name: "Follow-up reminder", kind: "auto", crew: "work", rhythm: "Every hour",
    role: "Gives staff a task when an enquiry or a quote has gone quiet.",
    never: "Never writes to the client itself.",
    unit: ["reminder", "reminders"], href: "/deck/tasks",
  },
  bayut: {
    name: "Listings sync", kind: "auto", crew: "work", rhythm: "Every 2 minutes",
    role: "Keeps the listings level with the board and brings in every enquiry.",
    never: "Never puts a unit on a portal unless a person switched it on.",
    unit: ["enquiry brought in", "enquiries brought in"], href: "/deck/bayut",
  },
  knowledge: {
    name: "Knowledge reader", kind: "ai", crew: "watch", rhythm: "Every 6 hours",
    role: "Reads the business's web pages and files, so the AI answers from real facts.",
    never: "Never reads private chats.",
    unit: ["page checked", "pages checked"], href: "/deck/knowledge", model: "gemini-embedding-001", noDays: true,
  },
  learning: {
    name: "Rule learner", kind: "ai", crew: "watch", rhythm: "Every night",
    role: "Studies chats the AI handled well and suggests better answer rules.",
    never: "Never switches a rule on. A person says yes first.",
    unit: ["rule suggested", "rules suggested"], href: "/deck/procedures", model: "claude-haiku-4-5",
  },
  watchtower: {
    name: "Watchtower", kind: "auto", crew: "watch", rhythm: "Every 10 minutes",
    role: "Looks for customers left waiting, late follow-ups and broken connections.",
    never: "Never clears an alert until the problem is really gone.",
    unit: ["problem found", "problems found"], href: "/deck/operators",
  },
  guard: {
    name: "Website guard", kind: "auto", crew: "watch", rhythm: "Every morning at 6:00",
    role: "Checks the website: is it up, is it safe, can Google read it, when must it be renewed.",
    never: "Never changes the website.",
    unit: ["check", "checks"], href: "/deck/hq",
  },
  forecaster: {
    name: "Forecaster", kind: "auto", crew: "watch", rhythm: "Every night",
    role: "Works out how many chats to expect, then marks itself against what really came.",
    never: "Never shows a forecast it has not first tested on past days.",
    unit: ["forecast", "forecasts"], href: "/deck/forecast",
  },
  replies: {
    name: "Reply helper", kind: "ai", crew: "staff", rhythm: "When staff ask",
    role: "Drafts a reply, fixes the wording, sums up a long chat, turns a note into a task.",
    never: "Never sends anything. A person presses Send.",
    unit: ["time used", "times used"], href: "/inbox", model: "claude-haiku-4-5",
  },
  writer: {
    name: "Message writer", kind: "ai", crew: "staff", rhythm: "When staff ask",
    role: "Writes a WhatsApp message to many customers, for a person to check.",
    never: "Never sends a message by itself.",
    unit: ["time used", "times used"], href: "/deck/bulk", model: "claude-opus-5-5",
  },
  lister: {
    name: "Listing writer", kind: "ai", crew: "staff", rhythm: "When staff ask",
    role: "Writes a property's title and description from its facts.",
    never: "Never adds a feature the property does not have.",
    unit: ["time used", "times used"], href: "/deck/workflow", model: "claude-opus-5-5",
  },
  analyst: {
    name: "Data analyst", kind: "ai", crew: "staff", rhythm: "When you ask",
    role: "Answers questions about the business in plain words, from its real figures.",
    never: "Never mixes in another business's figures.",
    unit: ["question answered", "questions answered"], href: "/deck/quality", model: "claude-haiku-4-5",
  },
  guide: {
    name: "Nexus guide", kind: "ai", crew: "staff", rhythm: "When staff press Ask",
    role: "Explains how to do anything in Nexus, step by step.",
    never: "Never changes anything for you.",
    unit: ["question answered", "questions answered"], href: "/deck/whats-new", model: "claude-sonnet-5",
  },
};

/** The order they stand in, crew by crew. */
const ORDER: AiAgentKey[] = [
  "chat", "judge", "memory",
  "scorer", "assigner", "desk", "reader", "followups", "bayut",
  "knowledge", "learning", "watchtower", "guard", "forecaster",
  "replies", "writer", "lister", "analyst", "guide",
];

/** Whether this business has this agent. One that has worked there stays, even switched off. */
function has(key: AiAgentKey, c: AiTeamCounts): boolean {
  if ((c.work[key]?.all ?? 0) > 0) return true;
  if (key === "desk" || key === "reader" || key === "followups") return inJurisPrimeFamily(c.slug);
  if (key === "bayut" || key === "lister") return BUSINESSES_WITH_WORKFLOW.includes(c.slug);
  if (key === "assigner") return c.autoAssign;
  return true;
}

// ---------------------------------------------------------------- plain words

/** "claude-haiku-4-5-20251001" as people say it: "Claude Haiku 4.5". */
export function modelName(id: string): string {
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  if (claude) return `Claude ${claude[1]![0]!.toUpperCase()}${claude[1]!.slice(1)} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  if (/^gemini-embedding/.test(id)) return "Gemini Embedding";
  return id;
}

const plural = (n: number, [one, many]: [string, string]) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const spaced = (code: string) => code.replace(/[-_]+/g, " ").trim();
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "4 minutes", "5 hours", "3 days": how long ago, without the "ago". */
function since(iso: string, now: string): string {
  const minutes = Math.max(0, Math.round((Date.parse(now) - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return plural(minutes, ["minute", "minutes"]);
  if (minutes < 48 * 60) return plural(Math.round(minutes / 60), ["hour", "hours"]);
  return plural(Math.round(minutes / 1440), ["day", "days"]);
}

/** "6 Feb 2027" from an ISO day or instant. */
function longDay(iso: string): string {
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dubai" }).format(d);
}

const CATEGORY: Record<string, string> = {
  general_inquiry: "a general question",
  inbound_pitch: "a sales pitch",
  purchase_intent: "wants to buy",
  booking_intent: "wants an appointment",
  legal_inquiry: "a legal question",
  complaint: "a complaint",
  high_value: "a big order",
};

/** Each alert: what it is called in a list of figures, and how the feed says it was found. */
const ALERT: Record<string, [label: string, found: string]> = {
  "customer-waiting": ["Customers waiting", "a customer waiting for a reply"],
  "handover-abandoned": ["Handovers nobody took", "a handover nobody took"],
  "overdue-followup": ["Late follow-ups", "a follow-up that is late"],
  "unowned-followup": ["Tasks with nobody", "a task with nobody on it"],
  "booking-unassigned": ["Appointments with nobody", "an appointment with nobody on it"],
  "booking-without-anyone": ["Booking switched off", "that booking is off because nobody is on a rota"],
  "broken-knowledge": ["Pages that cannot be read", "a page the AI cannot read"],
  "thin-knowledge": ["Too few pages to answer from", "that the AI has too little to answer from"],
  "knowledge-not-refreshing": ["Pages gone stale", "pages that have gone stale"],
  "retrieval-unavailable": ["Knowledge search failing", "that the knowledge search is failing"],
  "judge-offline": ["Safety checks missed", "a reply the safety checker missed"],
  "agent-unavailable": ["AI cannot answer", "that the AI could not answer"],
  "delivery-failing": ["Replies not arriving", "replies that did not reach the customer"],
  "account-standing": ["WhatsApp number problems", "a problem with the WhatsApp number"],
  "template-rejected": ["Templates refused", "a message template that was refused"],
  "reengagement-candidate": ["Customers gone quiet", "a customer who has gone quiet"],
  "procedure-awaiting-review": ["Rules waiting for you", "a suggested rule waiting for a decision"],
  "procedure-switched-on": ["Rules nobody approved", "a rule nobody approved"],
  "wording-awaiting-review": ["Wording waiting for you", "wording waiting for a decision"],
  "intent-unclassified": ["Topics not recorded", "chats recorded with no topic"],
  "job-failing": ["Scheduled work failing", "scheduled work that is failing"],
  "schedule-stalled": ["Scheduled work stopped", "scheduled work that had stopped"],
  "backup-unprotected": ["Backup problems", "a problem with the nightly backup"],
  "unreachable-from-outside": ["Nexus unreachable", "that Nexus could not be reached from outside"],
};
const alertLabel = (kind: string) => ALERT[kind]?.[0] ?? sentence(spaced(kind));
const alertFound = (kind: string) => ALERT[kind]?.[1] ?? spaced(kind);

const CHECK: Record<string, string> = {
  http: "Website is up", tls: "Safe-site certificate", rdap: "Website name (domain)", dns: "Address book (DNS)",
  seo: "Ready for Google", speed: "Page speed", platform: "Hosting",
};
const portalName = (portal: string) => (portal === "bayut" ? "Bayut" : portal);
const checkLabel = (kind: string) => CHECK[kind] ?? sentence(spaced(kind));

/** The desk manager's picks: [when it did it, when it would have, on watch]. */
const DESK: Record<string, [did: string, would: string]> = {
  assign: ["Gave a file to a member of staff", "given a file to a member of staff"],
  move: ["Moved a file to its next step", "moved a file to its next step"],
  close: ["Closed a file", "closed a file"],
  set_facts: ["Filled in a file's details", "filled in a file's details"],
  conflict_decision: ["Decided a conflict check", "decided a conflict check"],
  send_quote: ["Sent a quote", "sent a quote"],
  message_client: ["Wrote to a client", "written to a client"],
  hand_to_person: ["Handed a file to a person", "handed a file to a person"],
  wait: ["Looked at a file and chose to wait", "waited"],
};

/** One piece of work, said plainly and with nobody's name. */
function say(key: AiAgentKey, m: AiTeamMoment): string {
  const detail = m.detail ?? "";
  switch (key) {
    case "chat":
      return "Answered a customer on WhatsApp.";
    case "judge":
      return m.code === "low" ? "Checked an AI reply: safe to send." : `Checked an AI reply: ${spaced(m.code)} risk.`;
    case "memory":
      return "Updated a customer's note.";
    case "scorer":
      return `Scored a message: ${spaced(m.code)}, ${CATEGORY[detail] ?? (spaced(detail) || "no topic")}.`;
    case "assigner":
      return "Gave a waiting chat to a member of staff.";
    case "desk": {
      const [did, would] = DESK[detail] ?? [sentence(spaced(detail)) || "Worked on a file", spaced(detail) || "worked on a file"];
      if (m.code === "watched") {
        const sends = detail === "send_quote" || detail === "message_client";
        return `Would have ${would}. On watch, so nothing was ${sends ? "sent" : "changed"}.`;
      }
      if (m.code === "refused") return `Would have ${would}, but its safety rules said no.`;
      if (m.code === "held") return "Put a quote on a file. It was not sent, so a person was asked.";
      if (m.code === "unreached") return "Looked at a file and got no answer from the AI model. It tries again by itself.";
      if (m.code === "failed") return `Tried, and it did not go through: ${did.toLowerCase()}.`;
      return `${did}.`;
    }
    case "reader":
      return detail ? `Filed a document: ${detail}.` : "Filed a document.";
    case "followups":
      return m.code.startsWith("quote") ? "Reminded staff about a quote with no answer." : "Reminded staff about a quiet enquiry.";
    case "bayut":
      return "Brought in an enquiry from Bayut.";
    case "knowledge":
      return `Checked ${plural(Number(detail) || 1, ["page", "pages"])} for changes.`;
    case "learning":
      return "Suggested an answer rule.";
    case "watchtower":
      return m.code === "solved" ? `Cleared: ${alertFound(detail)}.` : `Found ${alertFound(detail)}.`;
    case "guard":
      return `Checked the website: ${detail} checks passed.`;
    case "forecaster":
      return `Made ${plural(Number(detail) || 1, ["forecast", "forecasts"])}.`;
    case "replies":
      return "Helped staff with a reply.";
    case "writer":
      return "Wrote a message for staff to check.";
    case "lister":
      return "Wrote a property listing for staff to check.";
    case "analyst":
      return "Answered a question about the figures.";
    case "guide":
      return "Explained something in Nexus.";
  }
}

// ---------------------------------------------------------------- how each is doing

type Verdict = { state: AiAgentState; why: string; need?: AiTeamNeed };

/** A scheduled agent whose runs have stopped, are failing, or never began; null when it is on time. */
function clock(job: ScheduledJob, c: AiTeamCounts): Verdict | null {
  const beat = c.beats[job];
  if (!beat?.lastFinishedAt) {
    return beat?.lastErrorAt
      ? { state: "trouble", why: `It has not finished a run. The last try failed ${since(beat.lastErrorAt, c.now)} ago.` }
      : { state: "waiting", why: "It has not had its first run yet." };
  }
  if (isJobStalled(job, new Date(beat.lastFinishedAt), new Date(c.now), new Date(c.now))) {
    return { state: "trouble", why: `It has stopped. Its last run was ${since(beat.lastFinishedAt, c.now)} ago.` };
  }
  if (beat.lastErrorAt && beat.lastErrorAt > beat.lastFinishedAt) {
    return { state: "trouble", why: `Its last run failed ${since(beat.lastErrorAt, c.now)} ago. It tries again by itself.` };
  }
  return null;
}

function verdict(key: AiAgentKey, c: AiTeamCounts): Verdict {
  const w = c.work[key];
  const lastAt = w?.lastAt ?? null;
  const today = lastAt !== null && Date.parse(c.now) - Date.parse(lastAt) <= DAY_MS;
  const last = lastAt ? `${since(lastAt, c.now)} ago` : null;
  const ranAgo = (job: ScheduledJob) => since(c.beats[job]!.lastFinishedAt!, c.now);
  const line = (why: string): Verdict => ({ state: "waiting", need: "line", why });

  switch (key) {
    case "chat":
      if (!c.chatOn) return { state: "off", why: "Switched off on the AI agent page." };
      if (today) return { state: "working", why: `Its last reply was ${last}.` };
      if (!c.line) return line("No WhatsApp number reaches it. Connect one on Channels and it starts to answer.");
      return { state: "ready", why: last ? `Listening. Its last reply was ${last}.` : "Listening. Nobody has written to it yet." };

    case "judge":
      if (c.judged.missed > 0) {
        return { state: "trouble", why: `It could not check ${plural(c.judged.missed, ["AI reply", "AI replies"])} in the last 24 hours, because its model gave no answer.` };
      }
      if (today) return { state: "working", why: `Its last check was ${last}.` };
      if (!c.line && c.deskMode !== "act") return line("It has nothing to check until the AI is talking to customers.");
      return { state: "ready", why: "It checks the next AI reply before it goes out." };

    case "memory":
      if (today) return { state: "working", why: `It last updated a note ${last}.` };
      if (!c.line) return line("It writes its next note after the next AI chat.");
      return { state: "ready", why: "It writes its next note after the next AI chat." };

    case "scorer":
      if (today) return { state: "working", why: `It scored its last message ${last}.` };
      return { state: "ready", why: last ? `Nothing new to score. It scored its last message ${last}.` : "It scores the first message that comes in." };

    case "assigner":
      if (!c.autoAssign) return { state: "off", why: "Switched off in the inbox settings, so staff take chats themselves." };
      if (today) return { state: "working", why: `It gave out its last chat ${last}.` };
      return { state: "ready", why: "It gives out the next new chat to somebody on shift." };

    case "desk": {
      if (c.deskMode === "off") return { state: "off", why: "Switched off on the Client Desk page." };
      const stopped = clock("juris-ai-desk", c);
      if (stopped) return stopped;
      const watch = c.deskMode === "watch";
      // Its newest try got nowhere: whatever it decided before that is not how it is doing now.
      const newest = c.latest.desk?.[0];
      if (newest?.code === "unreached" && Date.parse(c.now) - Date.parse(newest.at) <= DAY_MS) {
        return { state: "trouble", why: `The AI model gave it no answer ${since(newest.at, c.now)} ago. It tries again by itself.` };
      }
      if (today) {
        return watch
          ? { state: "working", why: `On watch: it decided ${last}, and changes nothing.` }
          : { state: "working", why: `Its last decision was ${last}.` };
      }
      const looks = `${watch ? "On watch. It" : "It"} looked ${ranAgo("juris-ai-desk")} ago`;
      if (c.openFiles === 0) return { state: "ready", why: `${looks}: there are no client files on the desk yet.` };
      return { state: "ready", why: `${looks}: ${plural(c.openFiles, ["open file", "open files"])}, nothing for it to do now.` };
    }

    case "reader":
      if (c.deskMode === "off") return { state: "off", why: "It works with the Desk manager, which is switched off." };
      if (today) return { state: "working", why: `It filed its last document ${last}.` };
      if (!c.line) return line("It reads the first document a client sends on WhatsApp.");
      return { state: "ready", why: "It reads the next document a client sends." };

    case "followups": {
      const stopped = clock("desk-followups", c);
      if (stopped) return stopped;
      if (today) return { state: "working", why: `Its last reminder was ${last}.` };
      return c.openFiles === 0
        ? { state: "ready", why: `It looked ${ranAgo("desk-followups")} ago: no client files to chase yet.` }
        : { state: "ready", why: `It looked ${ranAgo("desk-followups")} ago: nothing new to chase.` };
    }

    case "bayut": {
      if (c.bayutKey === "none") return { state: "waiting", why: "No Bayut key is saved, so nothing comes in. Add it in Portal settings on the Workflow board." };
      if (c.bayutKey === "unchecked") return { state: "waiting", why: "The Bayut key has not been checked yet. Check it in Portal settings on the Workflow board." };
      if (c.bayutKey === "account-off") return { state: "trouble", why: "Bayut has switched off the company's account, so nothing comes in. An admin needs to contact Bayut. It tries again by itself." };
      if (c.bayutKey === "refused") return { state: "trouble", why: "Bayut refused the key, so nothing comes in. Put in a new one in Portal settings on the Workflow board." };
      const stopped = clock("bayut-sync", c);
      if (stopped) return stopped;
      if (c.bayutKey === "unreachable") return { state: "trouble", why: "It could not reach Bayut the last time it tried. It tries again by itself." };
      const live = Math.max(0, ...c.portals.map((p) => p.live));
      return { state: "working", why: `It checked ${ranAgo("bayut-sync")} ago. ${plural(live, ["unit is", "units are"])} live.` };
    }

    case "knowledge": {
      if (c.knowledge.pages === 0) return { state: "waiting", need: "pages", why: "It has no pages to read. Add the website on the Knowledge page." };
      const stopped = clock("knowledge-reindex", c);
      if (stopped) return stopped;
      if (c.knowledge.failing >= c.knowledge.pages) return { state: "trouble", why: "None of its pages can be read." };
      // Its own pages, not the job: one run takes a few pages from every business in turn.
      const checked = c.knowledge.lastCheckedAt;
      if (!checked) return { state: "waiting", why: "Its pages are waiting for their first read." };
      const hours = (Date.parse(c.now) - Date.parse(checked)) / 3600e3;
      const failing = c.knowledge.failing ? ` ${plural(c.knowledge.failing, ["page", "pages"])} could not be read.` : "";
      if (hours > knowledgeRefreshBoundHours() * 2) return { state: "trouble", why: `It last checked a page ${since(checked, c.now)} ago. Every page is due once a day.${failing}` };
      return { state: hours <= 24 ? "working" : "ready", why: `It last checked a page ${since(checked, c.now)} ago.${failing}` };
    }

    case "learning": {
      const stopped = clock("procedure-inference", c);
      if (stopped) return stopped;
      if (today) return { state: "working", why: `It suggested a rule ${last}.` };
      if (!c.line) return line("It learns only from chats the AI finished by itself, and no new one can start.");
      return { state: "ready", why: "It needs five good AI chats on one subject before it suggests a rule." };
    }

    case "watchtower": {
      const stopped = clock("operators", c);
      if (stopped) return stopped;
      const looked = `It looked ${ranAgo("operators")} ago.`;
      return c.alerts.open === 0
        ? { state: "working", why: `${looked} All clear.` }
        : { state: "working", why: `${looked} ${plural(c.alerts.open, ["thing needs", "things need"])} a person.` };
    }

    case "guard": {
      const stopped = clock("hq-checks", c);
      if (stopped) return stopped;
      if (c.checks.length === 0) return { state: "waiting", why: "It has not checked this business's website yet." };
      const newest = c.checks.map((x) => x.ranAt).sort().at(-1)!;
      const when = `${since(newest, c.now)} ago`;
      // The job may be on time and have missed this one website.
      if (isJobStalled("hq-checks", new Date(newest), new Date(c.now), new Date(c.now))) {
        return { state: "trouble", why: `It last checked this website ${when}. It should do so every morning.` };
      }
      const passed = `${c.checks.filter((x) => x.ok === true).length} of ${c.checks.length} checks passed`;
      const up = c.checks.find((x) => x.kind === "http");
      if (up?.ok === false) return { state: "working", why: `The website did not answer ${when}. ${passed}.` };
      return { state: "working", why: `${passed} ${when}.` };
    }

    case "forecaster": {
      const stopped = clock("forecast-cycle", c);
      if (stopped) return stopped;
      const next = c.forecast.next;
      if (!next) {
        // Enough days to see each weekday four times, and as many again as it must first be tested on.
        const days = MIN_HISTORY_DAYS + MIN_BACKTEST_DAYS;
        return { state: "waiting", need: "history", why: `It needs ${days} days of chats, with customers on ${MIN_ACTIVE_DAYS} of them, before it may forecast.` };
      }
      return { state: "working", why: `It expects about ${plural(Math.round(next.predicted), ["chat", "chats"])} on ${longDay(next.day)}.` };
    }

    case "replies":
    case "writer":
    case "lister":
    case "analyst":
    case "guide":
      if (today) return { state: "working", why: `Last used ${last}.` };
      return { state: "ready", why: last ? `Ready. Last used ${last}.` : "Ready whenever somebody asks." };
  }
}

// ---------------------------------------------------------------- figures of its own

function facts(key: AiAgentKey, c: AiTeamCounts): { label: string; value: string }[] {
  const n = (x: number) => x.toLocaleString("en-US");
  const w = c.work[key];
  const ever = w ? [{ label: "Since it began", value: n(w.all) }] : [];
  switch (key) {
    case "chat":
      return [...ever, { label: "WhatsApp number", value: c.line ? "Connected" : "Not connected" }];
    case "judge": {
      const { low, medium, high, personal } = c.judged;
      return [
        { label: "Since it began", value: n(low + medium + high) },
        { label: "Safe", value: n(low) },
        { label: "Medium risk", value: n(medium) },
        { label: "High risk", value: n(high) },
        ...(personal ? [{ label: "Held personal details", value: n(personal) }] : []),
      ];
    }
    case "memory":
      return [{ label: "Customers it remembers", value: n(c.notes) }];
    case "scorer":
      return [
        { label: "Urgent, 30 days", value: n(c.priorities.urgent) },
        { label: "High, 30 days", value: n(c.priorities.high) },
        { label: "Normal, 30 days", value: n(c.priorities.normal) },
        { label: "Low, 30 days", value: n(c.priorities.low) },
        ...ever,
      ];
    case "assigner":
      return [{ label: "Switch", value: c.autoAssign ? "On" : "Off" }, ...ever];
    case "desk":
      return [
        { label: "Mode", value: c.deskMode === "act" ? "Act: it does the work" : c.deskMode === "watch" ? "Watch: it decides, a person acts" : "Off" },
        { label: "Open client files", value: n(c.openFiles) },
        { label: "Waiting for a person", value: n(c.handed) },
        ...ever,
      ];
    case "reader":
    case "followups":
    case "learning":
      return key === "learning"
        ? [{ label: "Rules in use", value: n(c.rules.on) }, { label: "Waiting for your yes", value: n(c.rules.waiting) }]
        : ever;
    case "bayut":
      return [
        ...c.portals.map((p) => ({ label: `Live on ${portalName(p.portal)}`, value: n(p.live) })),
        { label: "Refused by the portals", value: n(c.portals.reduce((s, p) => s + p.refused, 0)) },
        { label: "Enquiries, 30 days", value: n(w?.recent ?? 0) },
      ];
    case "knowledge":
      return [
        { label: "Pages it knows", value: n(c.knowledge.pages) },
        { label: "Passages it can search", value: n(c.knowledge.passages) },
        ...(c.knowledge.failing ? [{ label: "Pages it cannot read", value: n(c.knowledge.failing) }] : []),
      ];
    case "watchtower":
      return [
        { label: "Open now", value: n(c.alerts.open) },
        { label: "Solved, 30 days", value: n(c.alerts.solved) },
        ...c.alerts.kinds.slice(0, 4).map((k) => ({ label: alertLabel(k.kind), value: n(k.n) })),
      ];
    case "guard":
      return c.checks.map((x) => ({
        label: checkLabel(x.kind),
        value:
          x.ok === null ? "Could not be checked"
          : !x.ok ? (x.problem ?? "Failed")
          : x.kind === "http" && x.ms ? `Yes, in ${n(x.ms)} ms`
          : x.until ? `Good until ${longDay(x.until)}`
          : x.score !== null ? `${x.score} out of 100 on a phone`
          : "Passed",
      }));
    case "forecaster":
      return [
        ...(c.forecast.next ? [{ label: `Expected on ${longDay(c.forecast.next.day)}`, value: `${n(Math.round(c.forecast.next.low))} to ${n(Math.round(c.forecast.next.high))} chats` }] : []),
        { label: "Forecasts checked", value: n(c.forecast.scored) },
        ...(c.forecast.scored ? [{ label: "Inside its range", value: `${Math.round((100 * c.forecast.inRange) / c.forecast.scored)}%` }] : []),
      ];
    default:
      return [{ label: "Counted since", value: w ? "This page began" : "Counting has not begun" }];
  }
}

/** The agent's own chart, or null when there is nothing to draw. */
function picture(key: AiAgentKey, c: AiTeamCounts): AiAgentPicture | null {
  const some = <P extends { n: number }>(parts: P[]) => (parts.some((p) => p.n > 0) ? parts : null);
  switch (key) {
    case "judge": {
      const parts = some([
        { label: "Safe", n: c.judged.low, tone: "good" as const },
        { label: "Medium risk", n: c.judged.medium, tone: "warn" as const },
        { label: "High risk", n: c.judged.high, tone: "bad" as const },
      ]);
      return parts && { kind: "split", label: "Every check since it began", parts };
    }
    case "scorer": {
      const { urgent, high, normal, low } = c.priorities;
      const parts = some([{ label: "Urgent", n: urgent }, { label: "High", n: high }, { label: "Normal", n: normal }, { label: "Low", n: low }]);
      return parts && { kind: "split", label: "The last 30 days, by urgency", parts };
    }
    case "watchtower": {
      const rows = c.alerts.kinds.slice(0, 2).map((k) => ({ label: alertLabel(k.kind), n: k.n }));
      const rest = c.alerts.open - rows.reduce((n, r) => n + r.n, 0);
      if (rest > 0) rows.push({ label: "Everything else", n: rest });
      return rows.length ? { kind: "list", label: "Open now", rows } : null;
    }
    case "bayut": {
      const refused = c.portals.reduce((n, p) => n + p.refused, 0);
      const rows = some([
        ...c.portals.map((p) => ({ label: `Live on ${portalName(p.portal)}`, n: p.live })),
        ...(refused ? [{ label: "Refused by the portals", n: refused }] : []),
      ]);
      return rows && { kind: "list", label: "On the portals now", rows };
    }
    case "guard":
      return c.checks.length ? { kind: "checks", rows: c.checks.map((x) => ({ label: checkLabel(x.kind), ok: x.ok })) } : null;
    case "forecaster": {
      const next = c.forecast.next;
      return next && { kind: "range", label: `Chats expected on ${longDay(next.day)}`, low: Math.round(next.low), high: Math.round(next.high), expected: Math.round(next.predicted) };
    }
    case "desk":
      return { kind: "mode", modes: ["Off", "Watch", "Act"], on: ["off", "watch", "act"].indexOf(c.deskMode) };
    default:
      return null;
  }
}

// ---------------------------------------------------------------- the team

/** The thirty Dubai days ending today, oldest first. */
function dayKeys(now: string): string[] {
  const today = Date.parse(`${businessDay(now, "Asia/Dubai")}T12:00:00Z`);
  return Array.from({ length: AI_TEAM_DAYS }, (_, i) => new Date(today - (AI_TEAM_DAYS - 1 - i) * DAY_MS).toISOString().slice(0, 10));
}

const WAKE: Record<AiTeamNeed, { title: string; text: (name: string, agents: number) => string; href: string }> = {
  line: {
    title: "One WhatsApp number would wake them",
    text: (name, agents) => `${agents} agents of ${name} start with a customer's first WhatsApp message, and no number reaches them today.`,
    href: "/deck/connections",
  },
  pages: { title: "It needs pages to read", text: (name) => `Add the website of ${name} on the Knowledge page.`, href: "/deck/knowledge" },
  history: { title: "It needs more days of chats", text: (name) => `${name} has too few days of chats to forecast from.`, href: "/deck/forecast" },
};

export function buildAiTeam(c: AiTeamCounts): AiTeam {
  const keys = dayKeys(c.now);
  const agents: AiTeamAgent[] = ORDER.filter((key) => has(key, c)).map((key) => {
    const { model, noDays, ...profile } = PROFILES[key];
    const w = c.work[key];
    const v = verdict(key, c);
    const modelId = profile.kind === "auto" ? null : key === "chat" ? (c.chatModel ?? "claude-sonnet-5") : (model ?? null);
    // A helper with no counter yet has no figure at all; anything else with no rows has done none.
    const counted = w !== null;
    return {
      key,
      ...profile,
      model: modelId ? modelName(modelId) : null,
      state: v.state,
      why: v.why,
      need: v.need ?? null,
      recent: counted ? (w?.recent ?? 0) : null,
      all: counted ? (w?.all ?? 0) : null,
      days: noDays || !counted ? null : keys.map((d) => w?.byDay[d] ?? 0),
      lastAt: w?.lastAt ?? null,
      facts: facts(key, c),
      picture: picture(key, c),
      latest: (c.latest[key] ?? []).slice(0, LATEST_LINES).map((m) => ({ at: m.at, text: say(key, m) })),
    };
  });

  const working = agents.filter((a) => a.state === "working").length;
  const asleep = agents.filter((a) => a.need === "line");
  const wake = asleep.length >= 2
    ? { need: "line" as const, agents: asleep.map((a) => a.name), title: WAKE.line.title, text: WAKE.line.text(c.name, asleep.length), href: WAKE.line.href }
    : null;
  const headline =
    `${working} of ${agents.length} agents worked in the last 24 hours.` +
    (asleep.length ? ` ${asleep.length} ${asleep.length === 1 ? "is" : "are"} waiting for a WhatsApp line.` : "");

  return {
    slug: c.slug,
    name: c.name,
    at: c.now,
    headline,
    totals: {
      agents: agents.length,
      working,
      recent: agents.reduce((n, a) => n + (a.recent ?? 0), 0),
      needsPerson: c.alerts.open + c.handed,
    },
    wake,
    agents,
    feed: agents
      .flatMap((a) => a.latest.map((m) => ({ agent: a.key, name: a.name, at: m.at, text: m.text })))
      .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : 0))
      .slice(0, FEED_LINES),
  };
}
