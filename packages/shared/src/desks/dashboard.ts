/**
 * Juris Prime's dashboard, REM style (19 Dec 2026): the shape the API sends and
 * the rules that build it from the desk's own files, so the dashboard and the
 * desk never disagree. Spec: docs/superpowers/specs/2026-12-19-juris-prime-dashboard-design.md
 */
import type { DashAgendaItem, DashPeriod } from "../workflows/rem-dashboard.js";
import { deskFor, LANES } from "./lanes.js";
import { isStuck, quoteStatus } from "./rules.js";
import type { LaneId } from "./types.js";

export type DeskFigureKey = "open" | "new" | "response" | "completed" | "collected" | "outstanding" | "waiting";
export type DeskDashFigure = { key: DeskFigureKey; value: number | null; prior: number | null; spark: number[] };

/** One client file, as the dashboard needs it. Dates (`paidOn`, `dueOn`) are the business's days. */
export type DeskDashFile = {
  id: string;
  client: string | null;
  lane: LaneId;
  step: string;
  serviceName: string | null;
  assigneeId: string | null;
  inStepSince: string;
  createdAt: string;
  quoteAed: number | null;
  quoteSentAt: string | null;
  paidAed: number | null;
  paidOn: string | null;
  dueOn: string | null;
  closedAt: string | null;
  closedReason: string | null;
};

export type DeskDashMove = {
  kind: "open" | "move" | "close" | "reopen";
  at: string;
  fileId: string;
  client: string | null;
  lane: LaneId;
  fromStep: string | null;
  toStep: string | null;
  closedReason: string | null;
  whoId: string | null;
  who: string | null;
};

export type DeskActivityKind = "opened" | "moved" | "closed" | "reopened";

export type DeskDashboard = {
  generatedAt: string;
  timezone: string;
  days: DashPeriod;
  slug: string;
  firstName: string | null;
  pending: { waiting: number; unpaidQuotes: number; overdue: number; stuck: number; dueToday: number };
  figures: DeskDashFigure[];
  agenda: DashAgendaItem[];
  pipeline: { lane: LaneId; laneName: string; steps: { step: string; name: string; files: number }[] }[];
  services: { name: string; open: number; collectedAed: number }[];
  due: { id: string; client: string | null; lane: LaneId; stepName: string; dueOn: string; overdue: boolean }[];
  activity: { kind: DeskActivityKind; at: string; title: string; detail: string | null; who: string | null }[];
  people: { id: string; name: string; moved: number; completed: number; lastActiveAt: string | null }[];
  funnel: { step: "opened" | "quoted" | "paid" | "completed"; files: number }[];
  month: { monthName: string; daysLeft: number; collectedAed: number; completed: number; opened: number };
};

/** A close that means the work was done, not lost. */
export const DESK_DONE = ["completed", "delivered"] as const;
const done = (f: { closedReason: string | null }) => f.closedReason != null && (DESK_DONE as readonly string[]).includes(f.closedReason);

const DAY_MS = 24 * 3600e3;
/** The business's calendar day of an instant, as YYYY-MM-DD. */
function dayOf(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}
/** A YYYY-MM-DD day moved by whole days. */
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  return new Date(d.getTime() + n * DAY_MS).toISOString().slice(0, 10);
}
const stepName = (lane: LaneId, id: string | null) => (id ? (LANES[lane]?.steps.find((s) => s.id === id)?.name ?? id) : "");
const closeName = (lane: LaneId, id: string | null) => (id ? (LANES[lane]?.closes.find((c) => c.id === id)?.name ?? id) : "");
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function buildDeskDashboard(input: {
  slug: string;
  timezone: string;
  days: DashPeriod;
  now: Date;
  firstName: string | null;
  files: DeskDashFile[];
  moves: DeskDashMove[];
  staff: { id: string; name: string }[];
  replySeconds: number | null;
  waiting: number;
  agenda: DashAgendaItem[];
}): DeskDashboard {
  const { timezone: tz, days, now, files } = input;
  const today = dayOf(now.toISOString(), tz);
  const first = addDays(today, -(days - 1));
  const priorFirst = addDays(first, -days);
  const period = Array.from({ length: days }, (_, i) => addDays(first, i));
  const inPeriod = (day: string | null) => day != null && day >= first && day <= today;
  const inPrior = (day: string | null) => day != null && day >= priorFirst && day < first;

  const open = files.filter((f) => f.closedAt === null);
  const created = (f: DeskDashFile) => dayOf(f.createdAt, tz);
  const closedDay = (f: DeskDashFile) => (f.closedAt ? dayOf(f.closedAt, tz) : null);
  const owed = (f: DeskDashFile) => ["sent", "expired"].includes(quoteStatus(f, now));

  const perDay = (pick: (f: DeskDashFile) => string | null, weight: (f: DeskDashFile) => number = () => 1) =>
    period.map((day) => sum(files.filter((f) => pick(f) === day).map(weight)));
  const paid = (f: DeskDashFile) => f.paidAed ?? 0;
  const completedDay = (f: DeskDashFile) => (done(f) ? closedDay(f) : null);

  const figures: DeskDashFigure[] = [
    {
      key: "open",
      value: open.length,
      prior: null,
      // Open at the end of each day: made by then and not yet closed.
      spark: period.map((day) => files.filter((f) => created(f) <= day && (closedDay(f) == null || closedDay(f)! > day)).length),
    },
    { key: "new", value: files.filter((f) => inPeriod(created(f))).length, prior: files.filter((f) => inPrior(created(f))).length, spark: perDay(created) },
    { key: "response", value: input.replySeconds, prior: null, spark: [] },
    {
      key: "completed",
      value: files.filter((f) => inPeriod(completedDay(f))).length,
      prior: files.filter((f) => inPrior(completedDay(f))).length,
      spark: perDay(completedDay),
    },
    {
      key: "collected",
      value: sum(files.filter((f) => inPeriod(f.paidOn)).map(paid)),
      prior: sum(files.filter((f) => inPrior(f.paidOn)).map(paid)),
      spark: perDay((f) => f.paidOn, paid),
    },
    { key: "outstanding", value: sum(open.filter(owed).map((f) => f.quoteAed ?? 0)), prior: null, spark: [] },
    { key: "waiting", value: input.waiting, prior: null, spark: [] },
  ];

  const lanes = deskFor(input.slug)?.lanes ?? [];
  const pipeline = lanes.map((l) => ({
    lane: l.id,
    laneName: l.name,
    steps: l.steps.map((s) => ({ step: s.id, name: s.name, files: open.filter((f) => f.lane === l.id && f.step === s.id).length })),
  }));

  const serviceMap = new Map<string, { name: string; open: number; collectedAed: number }>();
  for (const f of files) {
    const name = f.serviceName ?? "No service picked";
    const s = serviceMap.get(name) ?? { name, open: 0, collectedAed: 0 };
    if (f.closedAt === null) s.open += 1;
    if (inPeriod(f.paidOn)) s.collectedAed += paid(f);
    serviceMap.set(name, s);
  }
  const services = [...serviceMap.values()].filter((s) => s.open > 0 || s.collectedAed > 0).sort((a, b) => b.open - a.open || b.collectedAed - a.collectedAed);

  const weekEnd = addDays(today, 7);
  const due = open
    .filter((f) => f.dueOn != null && f.dueOn <= weekEnd)
    .sort((a, b) => a.dueOn!.localeCompare(b.dueOn!))
    .slice(0, 8)
    .map((f) => ({ id: f.id, client: f.client, lane: f.lane, stepName: stepName(f.lane, f.step), dueOn: f.dueOn!, overdue: f.dueOn! < today }));

  const weekAgo = now.getTime() - 7 * DAY_MS;
  const recent = input.moves.filter((m) => new Date(m.at).getTime() >= weekAgo).sort((a, b) => b.at.localeCompare(a.at));
  const KIND: Record<DeskDashMove["kind"], DeskActivityKind> = { open: "opened", move: "moved", close: "closed", reopen: "reopened" };
  const activity = recent.slice(0, 40).map((m) => ({
    kind: KIND[m.kind],
    at: m.at,
    title: m.client ?? "A client",
    detail:
      m.kind === "move"
        ? `${stepName(m.lane, m.fromStep)} → ${stepName(m.lane, m.toStep)}`
        : m.kind === "close"
          ? `Closed: ${closeName(m.lane, m.closedReason)}`
          : m.kind === "open"
            ? `Opened at ${stepName(m.lane, m.toStep)}`
            : `Reopened at ${stepName(m.lane, m.toStep)}`,
    who: m.who,
  }));

  const people = input.staff.map((p) => {
    const mine = input.moves.filter((m) => m.whoId === p.id);
    const week = mine.filter((m) => new Date(m.at).getTime() >= weekAgo);
    const last = mine.reduce<string | null>((a, m) => (a == null || m.at > a ? m.at : a), null);
    return {
      id: p.id,
      name: p.name,
      moved: week.length,
      completed: week.filter((m) => m.kind === "close" && m.closedReason != null && (DESK_DONE as readonly string[]).includes(m.closedReason)).length,
      lastActiveAt: last,
    };
  });

  const opened = files.filter((f) => inPeriod(created(f)));
  const funnel: DeskDashboard["funnel"] = [
    { step: "opened", files: opened.length },
    { step: "quoted", files: opened.filter((f) => f.quoteSentAt != null || f.paidOn != null).length },
    { step: "paid", files: opened.filter((f) => f.paidOn != null).length },
    { step: "completed", files: opened.filter(done).length },
  ];

  const month = today.slice(0, 7);
  const [y, mo] = month.split("-").map(Number);
  const monthDays = new Date(Date.UTC(y!, mo!, 0)).getUTCDate();
  const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-15T00:00:00Z`));

  return {
    generatedAt: now.toISOString(),
    timezone: tz,
    days,
    slug: input.slug,
    firstName: input.firstName,
    pending: {
      waiting: input.waiting,
      unpaidQuotes: open.filter(owed).length,
      overdue: open.filter((f) => f.dueOn != null && f.dueOn < today).length,
      stuck: open.filter((f) => isStuck(f, now)).length,
      dueToday: open.filter((f) => f.dueOn === today).length,
    },
    figures,
    agenda: input.agenda,
    pipeline,
    services,
    due,
    activity,
    people,
    funnel,
    month: {
      monthName,
      daysLeft: monthDays - Number(today.slice(8, 10)),
      collectedAed: sum(files.filter((f) => f.paidOn?.startsWith(month)).map(paid)),
      completed: files.filter((f) => completedDay(f)?.startsWith(month)).length,
      opened: files.filter((f) => created(f).startsWith(month)).length,
    },
  };
}
