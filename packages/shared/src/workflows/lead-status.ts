import { BUSINESSES_WITH_WORKFLOW } from "./registry.js";

/**
 * Lead statuses like REM CRM (16 Dec 2026): a status and a sub-status, hot /
 * warm / cold, and an AED amount, so Leads and the dashboard can show REM's
 * coloured tiles with a count and an AED total. One list, read by the API, the
 * database checks and every screen. Colours are dark enough for white words.
 */
export type LeadStatusKey =
  | "uncontacted"
  | "contacted"
  | "interested"
  | "not_interested"
  | "call_booked"
  | "meeting_planned"
  | "follow_up_done"
  | "negotiating"
  | "qualified"
  | "booked_elsewhere"
  | "sale_closed"
  // The owner's own funnel (26 Dec 2026), below.
  | "no_answer"
  | "follow_up"
  | "never_answer"
  | "agent"
  | "junk";

export type LeadTemperature = "hot" | "warm" | "cold";

export type LeadStatusDef = { key: LeadStatusKey; label: string; colour: string; subs: string[] };

export const LEAD_STATUSES: readonly LeadStatusDef[] = [
  { key: "uncontacted", label: "Un-contacted", colour: "#C2410C", subs: ["New lead", "Tried, no answer", "Switched off"] },
  { key: "contacted", label: "Contacted", colour: "#15803D", subs: ["Call back later", "WhatsApp sent", "Email sent"] },
  { key: "interested", label: "Interested", colour: "#047857", subs: ["Viewing scheduled", "Proposal sent", "Needs more options"] },
  { key: "not_interested", label: "Not interested", colour: "#B91C1C", subs: ["Budget too low", "Wrong area", "Already bought", "Just browsing"] },
  { key: "call_booked", label: "Call booked", colour: "#1550B8", subs: ["Today", "This week"] },
  { key: "meeting_planned", label: "Meeting planned", colour: "#0F766E", subs: ["Office meeting", "Site visit", "Online call"] },
  { key: "follow_up_done", label: "Follow-up done", colour: "#7C5A43", subs: ["Waiting for client", "Second viewing"] },
  { key: "negotiating", label: "Negotiating", colour: "#6D28D9", subs: ["Offer made", "Counter offer", "Waiting for owner"] },
  { key: "qualified", label: "Qualified", colour: "#4D7C0F", subs: ["Mortgage approved", "Cash buyer", "Ready to move"] },
  { key: "booked_elsewhere", label: "Booked elsewhere", colour: "#0A4879", subs: ["With another agency", "Direct with owner"] },
  { key: "sale_closed", label: "Sale closed", colour: "#52525B", subs: ["Deposit paid", "Form F signed", "Transferred"] },
];

/**
 * A real-estate business's own funnel (26 Dec 2026), in the owner's words and
 * order: "new lead, contacted (sub selection via WhatsApp, call, email), no
 * answer, follow up, interested, never answer, not interested, negotiations,
 * closed, agent, junk". Other businesses keep LEAD_STATUSES.
 */
export const LEAD_FUNNEL: readonly LeadStatusDef[] = [
  { key: "uncontacted", label: "New lead", colour: "#0369A1", subs: [] },
  { key: "contacted", label: "Contacted", colour: "#15803D", subs: ["WhatsApp", "Call", "Email"] },
  { key: "no_answer", label: "No answer", colour: "#B45309", subs: [] },
  { key: "follow_up", label: "Follow up", colour: "#6D28D9", subs: [] },
  { key: "interested", label: "Interested", colour: "#0F766E", subs: ["Viewing scheduled", "Proposal sent", "Needs more options"] },
  { key: "never_answer", label: "Never answer", colour: "#78350F", subs: [] },
  { key: "not_interested", label: "Not interested", colour: "#B91C1C", subs: ["Budget too low", "Wrong area", "Already bought", "Just browsing", "Booked elsewhere"] },
  { key: "negotiating", label: "Negotiations", colour: "#BE185D", subs: ["Offer made", "Counter offer", "Waiting for owner"] },
  { key: "sale_closed", label: "Closed", colour: "#166534", subs: ["Deposit paid", "Form F signed", "Transferred", "Rented"] },
  { key: "agent", label: "Agent", colour: "#3730A3", subs: [] },
  { key: "junk", label: "Junk", colour: "#475569", subs: [] },
];

/** The statuses a business's leads move through: the funnel where it has a real-estate workflow, else REM's list. */
export function statusesFor(slug: string | null | undefined): readonly LeadStatusDef[] {
  return slug && BUSINESSES_WITH_WORKFLOW.includes(slug) ? LEAD_FUNNEL : LEAD_STATUSES;
}

/** Leads that are over: closed, lost, never answering, another agent or junk. */
export const LEAD_FINISHED: ReadonlySet<LeadStatusKey> = new Set<LeadStatusKey>([
  "sale_closed",
  "not_interested",
  "booked_elsewhere",
  "never_answer",
  "agent",
  "junk",
]);

export const LEAD_TEMPERATURES: readonly LeadTemperature[] = ["hot", "warm", "cold"];

/** Every status either list has, REM's words first. */
const EVERY = new Map([...LEAD_FUNNEL, ...LEAD_STATUSES].map((s) => [s.key as string, s]));

/** The status for a key, in a business's own words when its list is given; an unknown key reads as the first one. */
export function leadStatus(key: string | null | undefined, list: readonly LeadStatusDef[] = LEAD_STATUSES): LeadStatusDef {
  return list.find((s) => s.key === key) ?? EVERY.get(key ?? "") ?? list[0];
}

export type LeadStatusChange = {
  status?: LeadStatusKey;
  subStatus?: string | null;
  temperature?: LeadTemperature | null;
  amountAed?: number | null;
  /** When to follow up (26 Dec 2026); null clears it. */
  followUpAt?: string | null;
  /** What the person wrote in the window the move opens. */
  comment?: string | null;
};

/** The longest comment on a lead (lead_notes, migration 144). */
export const LEAD_COMMENT_MAX = 2000;

/** A comment as it is kept: trimmed, or null for none. */
export function leadComment(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (text.length > LEAD_COMMENT_MAX) return { ok: false, error: `Keep the comment under ${LEAD_COMMENT_MAX.toLocaleString("en-US")} characters.` };
  return { ok: true, value: text || null };
}

const MAX_AED = 1e11;

/** Checks a status change sent by a screen. Only the fields sent are changed. */
export function parseLeadStatusChange(raw: unknown, list: readonly LeadStatusDef[] = LEAD_STATUSES): { ok: true; value: LeadStatusChange } | { ok: false; error: string } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const value: LeadStatusChange = {};
  if ("status" in r) {
    const def = list.find((s) => s.key === r.status);
    if (!def) return { ok: false, error: "Pick one of the statuses." };
    value.status = def.key;
    const sub = r.subStatus;
    if (sub === undefined || sub === null || sub === "") value.subStatus = null;
    else if (typeof sub !== "string" || !def.subs.includes(sub)) return { ok: false, error: `That sub-status does not belong to ${def.label}.` };
    else value.subStatus = sub;
  } else if ("subStatus" in r && r.subStatus !== undefined) {
    return { ok: false, error: "Send the status with its sub-status." };
  }
  if ("temperature" in r) {
    const t = r.temperature;
    if (t === null || t === "") value.temperature = null;
    else if (typeof t !== "string" || !(LEAD_TEMPERATURES as readonly string[]).includes(t)) return { ok: false, error: "Hot, warm or cold." };
    else value.temperature = t as LeadTemperature;
  }
  if ("amountAed" in r) {
    const a = r.amountAed;
    if (a === null || a === "") value.amountAed = null;
    else {
      const n = typeof a === "number" ? a : typeof a === "string" ? Number(a.replace(/[,\s]/g, "")) : NaN;
      if (!Number.isFinite(n) || n < 0 || n > MAX_AED) return { ok: false, error: "The amount must be a number of dirhams." };
      value.amountAed = Math.round(n);
    }
  }
  if ("followUpAt" in r) {
    const f = r.followUpAt;
    if (f === null || f === "") value.followUpAt = null;
    else {
      const at = typeof f === "string" ? new Date(f) : null;
      // Ten years either way: a slip of the finger in the year box is caught, a missed day is not.
      if (!at || Number.isNaN(at.getTime()) || Math.abs(at.getTime() - Date.now()) > 10 * 366 * 86_400_000) return { ok: false, error: "Pick a day and time to follow up." };
      value.followUpAt = at.toISOString();
    }
  }
  if (Object.keys(value).length === 0) return { ok: false, error: "Nothing to change." };
  if ("comment" in r) {
    const c = leadComment(r.comment);
    if (!c.ok) return c;
    if (c.value) value.comment = c.value;
  }
  return { ok: true, value };
}

/** REM's lead reports (16 Dec 2026), as the API sends them. */
export type LeadReport = {
  byStatus: Array<{ status: LeadStatusKey; leads: number; amountAed: number; avgHours: number }>;
  days: Array<{ day: string; newLeads: number; closed: number }>;
  agents: Array<{ id: string; name: string; received: number; passedOn: number; closed: number }>;
};

export type LeadTotal = { count: number; amountAed: number };

/** A zero for every status either list has. */
export function emptyLeadTotals(): Record<LeadStatusKey, LeadTotal> {
  return Object.fromEntries([...EVERY.keys()].map((k) => [k, { count: 0, amountAed: 0 }])) as Record<LeadStatusKey, LeadTotal>;
}

/** REM's tiles: a count and an AED total for every status, and for All. */
export function leadTotals(leads: ReadonlyArray<{ status: string; amountAed: number | null }>): {
  all: LeadTotal;
  byStatus: Record<LeadStatusKey, LeadTotal>;
} {
  const byStatus = emptyLeadTotals();
  const all = { count: 0, amountAed: 0 };
  for (const l of leads) {
    const t = byStatus[leadStatus(l.status).key];
    t.count += 1;
    t.amountAed += l.amountAed ?? 0;
    all.count += 1;
    all.amountAed += l.amountAed ?? 0;
  }
  return { all, byStatus };
}

/** "1.4M", "850K", "12,500": REM writes AED totals short on its tiles. */
export function shortAed(n: number): string {
  // Up to two decimals below ten, none from ten up; trailing decimal zeros dropped.
  const fmt = (v: number) => (v >= 10 ? String(Math.round(v)) : v.toFixed(2).replace(/\.?0+$/, ""));
  if (n >= 999_500_000) return `${fmt(n / 1e9)}B`;
  if (n >= 999_500) return `${fmt(n / 1e6)}M`;
  if (n >= 1e5) return `${Math.round(n / 1e3)}K`;
  return Math.round(n).toLocaleString("en-US");
}
