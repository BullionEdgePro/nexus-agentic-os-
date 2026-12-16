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
  | "sale_closed";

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

export const LEAD_TEMPERATURES: readonly LeadTemperature[] = ["hot", "warm", "cold"];

const BY_KEY = new Map(LEAD_STATUSES.map((s) => [s.key as string, s]));

/** The status for a key; an unknown key reads as un-contacted. */
export function leadStatus(key: string | null | undefined): LeadStatusDef {
  return BY_KEY.get(key ?? "") ?? LEAD_STATUSES[0];
}

export type LeadStatusChange = {
  status?: LeadStatusKey;
  subStatus?: string | null;
  temperature?: LeadTemperature | null;
  amountAed?: number | null;
};

const MAX_AED = 1e11;

/** Checks a status change sent by a screen. Only the fields sent are changed. */
export function parseLeadStatusChange(raw: unknown): { ok: true; value: LeadStatusChange } | { ok: false; error: string } {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const value: LeadStatusChange = {};
  if ("status" in r) {
    if (typeof r.status !== "string" || !BY_KEY.has(r.status)) return { ok: false, error: "Pick one of the statuses." };
    const def = BY_KEY.get(r.status)!;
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
  if (Object.keys(value).length === 0) return { ok: false, error: "Nothing to change." };
  return { ok: true, value };
}

/** REM's lead reports (16 Dec 2026), as the API sends them. */
export type LeadReport = {
  byStatus: Array<{ status: LeadStatusKey; leads: number; amountAed: number; avgHours: number }>;
  days: Array<{ day: string; newLeads: number; closed: number }>;
  agents: Array<{ id: string; name: string; received: number; passedOn: number; closed: number }>;
};

export type LeadTotal = { count: number; amountAed: number };

/** REM's tiles: a count and an AED total for every status, and for All. */
export function leadTotals(leads: ReadonlyArray<{ status: string; amountAed: number | null }>): {
  all: LeadTotal;
  byStatus: Record<LeadStatusKey, LeadTotal>;
} {
  const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s.key, { count: 0, amountAed: 0 }])) as Record<LeadStatusKey, LeadTotal>;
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
