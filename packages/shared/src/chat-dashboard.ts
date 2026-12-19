/**
 * Zipicka's and ABR's dashboard, REM style (19 Dec 2026): businesses with no
 * leads board and no client desk get theirs from what they do have, the chats,
 * customers, appointments, tasks and reply times. The shape the API sends and
 * the rules that build it, so the screen only draws.
 * Spec: docs/superpowers/specs/2026-12-19-chat-dashboard-design.md
 */
import type { DashAgendaItem, DashPeriod } from "./workflows/rem-dashboard.js";

export type ChatFigureKey = "chats" | "customers" | "response" | "inTime" | "messages" | "booked" | "waiting";
export type ChatDashFigure = { key: ChatFigureKey; value: number | null; prior: number | null; spark: number[] };

/** One chat the business served. `startedAt` is the customer's first message in it. */
export type ChatDashChat = {
  id: string;
  contactId: string;
  client: string | null;
  channel: string;
  fromAd: boolean;
  startedAt: string;
  closedAt: string | null;
  assigneeId: string | null;
  /** The first reply a person (not the AI) sent in it. */
  answeredAt: string | null;
  /** When someone marked the person a customer. */
  customerAt: string | null;
  /** The person's first chat with this business: a new customer. */
  firstChat: boolean;
};

export type ChatDashBooking = {
  id: string;
  contactId: string;
  client: string | null;
  startsAt: string;
  createdAt: string;
  status: "confirmed" | "cancelled" | "completed" | "no_show" | string;
  who: string | null;
};

export type ChatDashTask = {
  id: string;
  title: string;
  client: string | null;
  dueAt: string | null;
  status: "open" | "done" | "cancelled" | string;
  completedAt: string | null;
  who: string | null;
};

/** Messages per business day (YYYY-MM-DD), and inbound messages per hour of the business's clock. */
export type ChatDashDay = { day: string; inbound: number; outbound: number };
export type ChatDashHour = { hour: number; inbound: number };

export type ChatDashPerson = {
  id: string | null;
  name: string;
  repliesSent: number;
  responses: number;
  averageSeconds: number | null;
  withinTarget: number;
};

export type ChatActivityKind = "chat" | "booking" | "task" | "closed";
export type ChatFunnelStep = "started" | "answered" | "booked" | "customer";

export type ChatDashboard = {
  generatedAt: string;
  timezone: string;
  days: DashPeriod;
  slug: string;
  firstName: string | null;
  targetMinutes: number;
  openChats: number;
  pending: { waiting: number; newWaiting: number; overdueTasks: number; bookingsToday: number; unassigned: number };
  figures: ChatDashFigure[];
  agenda: DashAgendaItem[];
  channels: { channel: string; chats: number; fromAd: number }[];
  /** Inbound messages in the period, per hour of the day (0-23), by the business's clock. */
  hours: number[];
  due: { id: string; title: string; client: string | null; dueAt: string; overdue: boolean; who: string | null }[];
  team: ChatDashPerson[];
  activity: { kind: ChatActivityKind; at: string; title: string; detail: string | null; who: string | null }[];
  funnel: { step: ChatFunnelStep; chats: number }[];
  month: { monthName: string; daysLeft: number; chats: number; customers: number; booked: number };
};

export const CHANNEL_WORDS: Record<string, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
  email: "Email",
  sms: "SMS",
  phone: "Phone",
};
export const channelWord = (c: string) => CHANNEL_WORDS[c] ?? c.charAt(0).toUpperCase() + c.slice(1);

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
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const live = (b: ChatDashBooking) => b.status !== "cancelled";

export function buildChatDashboard(input: {
  slug: string;
  timezone: string;
  days: DashPeriod;
  now: Date;
  firstName: string | null;
  chats: ChatDashChat[];
  bookings: ChatDashBooking[];
  tasks: ChatDashTask[];
  messages: ChatDashDay[];
  hours: ChatDashHour[];
  team: ChatDashPerson[];
  reply: { averageSeconds: number | null; responses: number; withinTarget: number; targetMinutes: number };
  waiting: number;
  newWaiting: number;
  agenda: DashAgendaItem[];
}): ChatDashboard {
  const { timezone: tz, days, now, chats } = input;
  const today = dayOf(now.toISOString(), tz);
  const first = addDays(today, -(days - 1));
  const priorFirst = addDays(first, -days);
  const period = Array.from({ length: days }, (_, i) => addDays(first, i));
  const inPeriod = (day: string | null) => day != null && day >= first && day <= today;
  const inPrior = (day: string | null) => day != null && day >= priorFirst && day < first;

  const started = (c: ChatDashChat) => dayOf(c.startedAt, tz);
  const startsOn = (b: ChatDashBooking) => dayOf(b.startsAt, tz);
  const perDay = <T>(xs: T[], pick: (x: T) => string | null) => period.map((day) => xs.filter((x) => pick(x) === day).length);
  const newCustomers = chats.filter((c) => c.firstChat);
  const liveBookings = input.bookings.filter(live);
  const msg = new Map(input.messages.map((m) => [m.day, m.inbound]));
  const inboundOn = (day: string) => msg.get(day) ?? 0;
  const priorDays = Array.from({ length: days }, (_, i) => addDays(priorFirst, i));

  const figures: ChatDashFigure[] = [
    { key: "chats", value: chats.filter((c) => inPeriod(started(c))).length, prior: chats.filter((c) => inPrior(started(c))).length, spark: perDay(chats, started) },
    {
      key: "customers",
      value: newCustomers.filter((c) => inPeriod(started(c))).length,
      prior: newCustomers.filter((c) => inPrior(started(c))).length,
      spark: perDay(newCustomers, started),
    },
    { key: "response", value: input.reply.averageSeconds, prior: null, spark: [] },
    {
      key: "inTime",
      value: input.reply.responses > 0 ? Math.round((input.reply.withinTarget / input.reply.responses) * 100) : null,
      prior: null,
      spark: [],
    },
    { key: "messages", value: sum(period.map(inboundOn)), prior: sum(priorDays.map(inboundOn)), spark: period.map(inboundOn) },
    {
      key: "booked",
      value: liveBookings.filter((b) => inPeriod(startsOn(b))).length,
      prior: liveBookings.filter((b) => inPrior(startsOn(b))).length,
      spark: perDay(liveBookings, startsOn),
    },
    { key: "waiting", value: input.waiting, prior: null, spark: [] },
  ];

  const open = chats.filter((c) => c.closedAt === null);
  const openTasks = input.tasks.filter((t) => t.status === "open" && t.dueAt != null);
  const nowMs = now.getTime();
  const weekAhead = nowMs + 7 * DAY_MS;
  const due = openTasks
    .filter((t) => new Date(t.dueAt!).getTime() <= weekAhead)
    .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))
    .slice(0, 8)
    .map((t) => ({ id: t.id, title: t.title, client: t.client, dueAt: t.dueAt!, overdue: new Date(t.dueAt!).getTime() < nowMs, who: t.who }));

  const channelMap = new Map<string, { channel: string; chats: number; fromAd: number }>();
  for (const c of chats) {
    if (!inPeriod(started(c))) continue;
    const row = channelMap.get(c.channel) ?? { channel: c.channel, chats: 0, fromAd: 0 };
    row.chats += 1;
    if (c.fromAd) row.fromAd += 1;
    channelMap.set(c.channel, row);
  }
  const channels = [...channelMap.values()].sort((a, b) => b.chats - a.chats || a.channel.localeCompare(b.channel));

  const hours = Array.from({ length: 24 }, (_, h) => sum(input.hours.filter((x) => x.hour === h).map((x) => x.inbound)));

  const weekAgo = nowMs - 7 * DAY_MS;
  const recent = (at: string | null): at is string => at != null && new Date(at).getTime() >= weekAgo && new Date(at).getTime() <= nowMs;
  const activity: ChatDashboard["activity"] = [
    ...chats
      .filter((c) => recent(c.startedAt))
      .map((c) => ({
        kind: "chat" as const,
        at: c.startedAt,
        title: c.client ?? "A customer",
        detail: `${c.firstChat ? "New customer" : "Wrote again"} on ${channelWord(c.channel)}${c.fromAd ? ", from an ad" : ""}`,
        who: null,
      })),
    ...chats
      .filter((c) => recent(c.closedAt))
      .map((c) => ({ kind: "closed" as const, at: c.closedAt!, title: c.client ?? "A customer", detail: "Chat closed", who: null })),
    ...input.bookings
      .filter((b) => recent(b.createdAt))
      .map((b) => ({
        kind: "booking" as const,
        at: b.createdAt,
        title: b.client ?? "A customer",
        detail: `Appointment ${new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(b.startsAt))}${b.status === "cancelled" ? " (cancelled)" : ""}`,
        who: b.who,
      })),
    ...input.tasks
      .filter((t) => t.status === "done" && recent(t.completedAt))
      .map((t) => ({ kind: "task" as const, at: t.completedAt!, title: t.title, detail: t.client, who: t.who })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 40);

  const opened = chats.filter((c) => inPeriod(started(c)));
  const booked = new Set(liveBookings.map((b) => b.contactId));
  const funnel: ChatDashboard["funnel"] = [
    { step: "started", chats: opened.length },
    { step: "answered", chats: opened.filter((c) => c.answeredAt != null).length },
    { step: "booked", chats: opened.filter((c) => booked.has(c.contactId)).length },
    { step: "customer", chats: opened.filter((c) => c.customerAt != null).length },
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
    targetMinutes: input.reply.targetMinutes,
    openChats: open.length,
    pending: {
      waiting: input.waiting,
      newWaiting: input.newWaiting,
      overdueTasks: openTasks.filter((t) => new Date(t.dueAt!).getTime() < nowMs).length,
      bookingsToday: input.bookings.filter((b) => b.status === "confirmed" && startsOn(b) === today).length,
      unassigned: open.filter((c) => c.assigneeId == null).length,
    },
    figures,
    agenda: input.agenda,
    channels,
    hours,
    due,
    team: input.team,
    activity,
    funnel,
    month: {
      monthName,
      daysLeft: monthDays - Number(today.slice(8, 10)),
      chats: chats.filter((c) => started(c).startsWith(month)).length,
      customers: newCustomers.filter((c) => started(c).startsWith(month)).length,
      booked: liveBookings.filter((b) => startsOn(b).startsWith(month)).length,
    },
  };
}
