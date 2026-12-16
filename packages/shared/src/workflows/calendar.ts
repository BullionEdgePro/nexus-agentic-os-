/**
 * The calendar and task plans (16 Dec 2026): which days a day, week or month
 * shows, where an entry falls in the business's own time zone, and a task's
 * plan — priority, colour label, checklist and the people helping.
 * Spec: docs/superpowers/specs/2026-12-16-calendar-and-tasks-design.md
 */

export const CALENDAR_VIEWS = ["day", "week", "month"] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

export const TASK_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const PRIORITY_WORDS: Record<TaskPriority, string> = { low: "Low", normal: "Normal", high: "High", urgent: "Urgent" };

export const LABELS = ["red", "amber", "green", "blue", "purple", "grey"] as const;
export type Label = (typeof LABELS)[number];
export const LABEL_WORDS: Record<Label, string> = { red: "Red", amber: "Amber", green: "Green", blue: "Blue", purple: "Purple", grey: "Grey" };

export const CHECKLIST_MAX = 30;
export const CHECKLIST_TEXT_MAX = 140;
export const HELPERS_MAX = 10;
const MOVE_HOURS_MAX = 12;

export type ChecklistItem = { text: string; done: boolean };
export type TaskPlan = { priority?: TaskPriority; label?: Label | null; checklist?: ChecklistItem[]; helperIds?: string[] };

/** One thing on the calendar: a task (at its due time) or an appointment. */
export type CalendarEntry = {
  kind: "task" | "appointment";
  id: string;
  title: string;
  start: string;
  end: string | null;
  /** Tasks: open, done, cancelled. Appointments: confirmed, completed, cancelled, no_show. */
  status: string;
  label: Label | null;
  priority: TaskPriority | null;
  checklist: ChecklistItem[];
  progress: number | null;
  /** The owner first, then helpers. */
  people: string[];
  ownerId: string | null;
  helperIds: string[];
  contactName: string | null;
  rescheduledCount: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A YYYY-MM-DD date moved by whole days (UTC arithmetic, no clock involved). */
function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Monday = 0 … Sunday = 6. */
const weekday = (date: string) => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;

/** The days a view shows around an anchor date; `to` is the day after the last. */
export function calendarRange(view: CalendarView, anchor: string): { from: string; to: string; days: string[] } {
  let first: string;
  let count: number;
  if (view === "day") {
    first = anchor;
    count = 1;
  } else if (view === "week") {
    first = addDays(anchor, -weekday(anchor));
    count = 7;
  } else {
    const monthStart = `${anchor.slice(0, 7)}-01`;
    first = addDays(monthStart, -weekday(monthStart));
    const nextMonth = moveAnchor("month", anchor, 1);
    const lastDay = addDays(nextMonth, -1);
    const last = addDays(lastDay, 6 - weekday(lastDay));
    count = Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / 86_400_000) + 1;
  }
  const days = Array.from({ length: count }, (_, i) => addDays(first, i));
  return { from: first, to: addDays(first, count), days };
}

/** Back or next: a day, a week, or the first of the month before/after. */
export function moveAnchor(view: CalendarView, anchor: string, step: 1 | -1): string {
  if (view === "day") return addDays(anchor, step);
  if (view === "week") return addDays(anchor, 7 * step);
  const [y, m] = anchor.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + step, 1));
  return d.toISOString().slice(0, 10);
}

/** The business's own date of an instant. */
export function dayOf(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Entries grouped by the business's day, each day in time order. Days outside the list are dropped. */
export function placeEntries<T extends { start: string }>(entries: T[], days: string[], timeZone: string): Record<string, T[]> {
  const out: Record<string, T[]> = Object.fromEntries(days.map((d) => [d, [] as T[]]));
  for (const e of [...entries].sort((a, b) => a.start.localeCompare(b.start))) {
    const day = dayOf(e.start, timeZone);
    if (out[day]) out[day].push(e);
  }
  return out;
}

export function parseChecklist(raw: unknown): { checklist: ChecklistItem[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "A checklist is a list of items." };
  const items: ChecklistItem[] = [];
  for (const r of raw) {
    const o = (r ?? {}) as { text?: unknown; done?: unknown };
    const text = typeof o.text === "string" ? o.text.trim() : "";
    if (!text) continue;
    if (text.length > CHECKLIST_TEXT_MAX) return { error: `Keep each checklist item under ${CHECKLIST_TEXT_MAX} characters.` };
    items.push({ text, done: o.done === true });
  }
  if (items.length > CHECKLIST_MAX) return { error: `A checklist holds at most ${CHECKLIST_MAX} items.` };
  return { checklist: items };
}

/** The share of checklist items done, 0–100; null with no checklist. */
export function taskProgress(checklist: ChecklistItem[]): number | null {
  if (checklist.length === 0) return null;
  return Math.round((checklist.filter((c) => c.done).length / checklist.length) * 100);
}

export function parseTaskPlan(raw: unknown): { plan: TaskPlan } | { error: string } {
  const o = (raw ?? {}) as Record<string, unknown>;
  const plan: TaskPlan = {};
  if ("priority" in o) {
    if (!(TASK_PRIORITIES as readonly unknown[]).includes(o.priority)) return { error: "Choose a priority: low, normal, high or urgent." };
    plan.priority = o.priority as TaskPriority;
  }
  if ("label" in o) {
    if (o.label !== null && !(LABELS as readonly unknown[]).includes(o.label)) return { error: "Choose one of the colours, or none." };
    plan.label = (o.label ?? null) as Label | null;
  }
  if ("checklist" in o) {
    const c = parseChecklist(o.checklist);
    if ("error" in c) return c;
    plan.checklist = c.checklist;
  }
  if ("helperIds" in o) {
    if (!Array.isArray(o.helperIds) || !o.helperIds.every((h) => typeof h === "string" && UUID.test(h))) return { error: "That is not a person here." };
    const ids = [...new Set(o.helperIds as string[])];
    if (ids.length > HELPERS_MAX) return { error: `At most ${HELPERS_MAX} people can help on one task.` };
    plan.helperIds = ids;
  }
  if (Object.keys(plan).length === 0) return { error: "Nothing to change." };
  return { plan };
}

/** A new time for an appointment. */
export function parseMove(raw: unknown): { move: { startsAt: string; endsAt: string } } | { error: string } {
  const o = (raw ?? {}) as Record<string, unknown>;
  const s = typeof o.startsAt === "string" ? Date.parse(o.startsAt) : NaN;
  const e = typeof o.endsAt === "string" ? Date.parse(o.endsAt) : NaN;
  if (Number.isNaN(s) || Number.isNaN(e)) return { error: "Give the new start and end as a date and time." };
  if (e <= s) return { error: "An appointment has to end after it starts." };
  if (e - s > MOVE_HOURS_MAX * 3_600_000) return { error: `An appointment can be at most ${MOVE_HOURS_MAX} hours long.` };
  return { move: { startsAt: new Date(s).toISOString(), endsAt: new Date(e).toISOString() } };
}
