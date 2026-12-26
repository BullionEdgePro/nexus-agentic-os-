import { leadStatus, LEAD_FUNNEL, type CapturedLead, type LeadBoard, type LeadStatusChange, type LeadStatusKey } from "@nexus/shared";

/** The Leads board's decisions, with no screen in them (26 Dec 2026). */

const DAY = 86_400_000;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysFrom = (iso: string, now: Date) => Math.round((midnight(new Date(iso)) - midnight(now)) / DAY);
const clock = (d: Date) => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayMonth = (d: Date, now: Date) =>
  d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });

/** When something happened: "Today 14:05", "Yesterday 09:30", "12 Dec". */
export function whenWords(iso: string, now = new Date()): string {
  const days = daysFrom(iso, now);
  const d = new Date(iso);
  if (days === 0) return `Today ${clock(d)}`;
  if (days === -1) return `Yesterday ${clock(d)}`;
  return dayMonth(d, now);
}

export type FollowUpWords = { text: string; state: "late" | "today" | "later" };
/** A follow-up's day, and whether it is late, today or still to come. */
export function followUpWords(iso: string, now = new Date()): FollowUpWords {
  const d = new Date(iso);
  const days = daysFrom(iso, now);
  if (days < 0) return { text: days === -1 ? "Late by 1 day" : `Late by ${-days} days`, state: "late" };
  if (days === 0) return d.getTime() < now.getTime() ? { text: `Due since ${clock(d)}`, state: "late" } : { text: `Today ${clock(d)}`, state: "today" };
  if (days === 1) return { text: `Tomorrow ${clock(d)}`, state: "later" };
  return { text: `${dayMonth(d, now)} ${clock(d)}`, state: "later" };
}

/** Quick picks for a follow-up: later today (only while the day has room), then mornings at ten. */
export function followUpPresets(now = new Date()): { key: string; label: string; at: Date }[] {
  const morning = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 10, 0);
  const later = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 3, 0);
  return [
    ...(now.getHours() < 18 ? [{ key: "later", label: "In 3 hours", at: later }] : []),
    { key: "tomorrow", label: "Tomorrow", at: morning(1) },
    { key: "3days", label: "In 3 days", at: morning(3) },
    { key: "week", label: "Next week", at: morning(7) },
    { key: "month", label: "Next month", at: morning(30) },
  ];
}

/** A date as a datetime-local box wants it. */
export function forInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export type MoveDraft = { subStatus: string; followUp: string; amount: string; comment: string };
/** Statuses that ask for an amount. */
export const ASKS_AMOUNT: readonly LeadStatusKey[] = ["negotiating", "sale_closed"];

/** What still has to be picked before a move can be saved; null when it can. */
export function moveProblem(to: LeadStatusKey, d: MoveDraft): string | null {
  if (to === "contacted" && !d.subStatus) return "Pick how you contacted them: WhatsApp, Call or Email.";
  if (to === "follow_up" && !d.followUp) return "Pick a day to follow up.";
  if (d.followUp && Number.isNaN(new Date(d.followUp).getTime())) return "Pick a day and time to follow up.";
  if (d.amount && !/^[\d,\s]+$/.test(d.amount)) return "Write the amount in dirhams, like 1,400,000.";
  return null;
}

/** The change a filled-in move sends. */
export function moveChange(to: LeadStatusKey, d: MoveDraft): LeadStatusChange {
  return {
    status: to,
    subStatus: d.subStatus || null,
    ...(d.followUp ? { followUpAt: new Date(d.followUp).toISOString() } : {}),
    ...(ASKS_AMOUNT.includes(to) && d.amount.trim() ? { amountAed: Number(d.amount.replace(/[,\s]/g, "")) } : {}),
    ...(d.comment.trim() ? { comment: d.comment.trim() } : {}),
  };
}

/**
 * The board just after a move was saved, before it is read again: the card on
 * top of its new column and both counts right.
 */
export function afterMove(board: LeadBoard, id: string, change: LeadStatusChange, author: string, now = new Date()): LeadBoard {
  const lead = board.leads.find((l) => l.id === id);
  if (!lead || !change.status) return board;
  const amount = change.amountAed !== undefined ? change.amountAed ?? null : lead.amountAed ?? null;
  const moved: CapturedLead = {
    ...lead,
    status: change.status,
    subStatus: change.subStatus ?? null,
    amountAed: amount,
    followUpAt: change.followUpAt ?? null,
    statusChangedAt: now.toISOString(),
    note: change.comment ? { author, body: change.comment, at: now.toISOString() } : lead.note,
  };
  const by = { ...board.totals.byStatus };
  const from = by[lead.status];
  by[lead.status] = { count: from.count - 1, amountAed: from.amountAed - (lead.amountAed ?? 0) };
  const to = by[change.status];
  by[change.status] = { count: to.count + 1, amountAed: to.amountAed + (amount ?? 0) };
  return { ...board, leads: [moved, ...board.leads.filter((l) => l.id !== id)], totals: { ...board.totals, byStatus: by } };
}

/** The funnel's word and colour for a status, also for one only the older list has. */
export const funnelStatus = (key: LeadStatusKey) => leadStatus(key, LEAD_FUNNEL);

/** One history line in words. */
export function noteWords(n: { kind: string; fromStatus: LeadStatusKey | null; toStatus: LeadStatusKey | null; subStatus: string | null }): string {
  if (n.kind === "added") return "added this lead";
  if (n.kind === "given") return "";
  if (n.kind === "status" && n.toStatus) return `moved it to ${funnelStatus(n.toStatus).label}${n.subStatus ? ` (${n.subStatus})` : ""}`;
  return "commented";
}
