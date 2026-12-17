/**
 * REM's dashboard for Nexus (17 Dec 2026): the shape the API sends and the small
 * rules both ends share. Audit: docs/superpowers/specs/2026-12-17-rem-dashboard-audit.md
 *
 * One dashboard for staff and admins: an admin (or a business admin) sees the
 * whole business, a team leader their team, everyone else their own leads.
 */
import type { LeadStatusKey, LeadTemperature } from "./lead-status.js";

export const DASH_PERIODS = [7, 30, 90] as const;
export type DashPeriod = (typeof DASH_PERIODS)[number];

export function dashPeriod(raw: unknown): DashPeriod {
  const n = Number(raw);
  return (DASH_PERIODS as readonly number[]).includes(n) ? (n as DashPeriod) : 30;
}

export type DashFigureKey = "active" | "pipeline" | "new" | "response" | "won" | "revenue" | "waiting";

export type DashFigure = {
  key: DashFigureKey;
  /** Null when there is nothing to measure (no replies to time, say). */
  value: number | null;
  /** The same measure over the period before; null when it cannot be compared. */
  prior: number | null;
  /** One point per day of the period, oldest first, for the small trend line. */
  spark: number[];
};

export type DashLead = {
  id: string;
  name: string;
  status: LeadStatusKey;
  temperature: LeadTemperature | null;
  agent: string | null;
  amountAed: number | null;
  lastActivityAt: string;
};

export type DashAgendaItem = { id: string; kind: "task" | "booking"; title: string; start: string; end: string | null; who: string | null; done: boolean };

export type DashActivityKind = "new_lead" | "status" | "task_done" | "meeting" | "call";
export type DashActivity = { kind: DashActivityKind; at: string; title: string; detail: string | null; who: string | null };

export type DashPerson = { id: string; name: string; moved: number; won: number; wonAed: number; lastActiveAt: string | null };

export type LeadGoals = { newLeads: number | null; closedLeads: number | null; dealValueAed: number | null };

export type RemDashboard = {
  generatedAt: string;
  timezone: string;
  days: DashPeriod;
  /** Whose figures these are. */
  scope: "business" | "team" | "mine";
  firstName: string | null;
  pending: { uncontacted: number; overdueTasks: number; dueToday: number; waiting: number; cooling: number };
  figures: DashFigure[];
  agenda: DashAgendaItem[];
  pipeline: { status: LeadStatusKey; leads: number; amountAed: number }[];
  goals: LeadGoals;
  month: { newLeads: number; closedLeads: number; dealValueAed: number; daysLeft: number; monthName: string };
  queue: { hot: DashLead[]; warm: DashLead[]; cold: DashLead[]; counts: { hot: number; warm: number; cold: number } };
  /** The people in scope: an admin's whole team, a leader's team; empty for one person. */
  people: DashPerson[];
  activity: DashActivity[];
  won: { monthAed: number; monthDeals: number; pendingAed: number; forecastAed: number };
  funnel: { step: "new" | "contacted" | "interested" | "negotiating" | "won"; leads: number }[];
  coaching: { streakDays: number; onTimePct: number | null; viewingsPerWeek: number; repliesThisWeek: number; targetMinutes: number };
  trajectory: { weekStart: string; wonAed: number }[];
  sources: { source: string; leads: number; won: number; wonAed: number }[];
  risks: { cooling: DashLead[]; overdueTasks: number; longWaiting: number };
  spotlight: { unitId: string; title: string; priceAed: number | null; leads: number; hot: number }[];
};

const DAY = 24 * 3600 * 1000;

/** REM's queue: hot up to 5 days since the lead's last activity, warm 6 to 30, cold after. */
export function activityBucket(lastActivityIso: string, now: Date): "hot" | "warm" | "cold" {
  const days = Math.floor((now.getTime() - new Date(lastActivityIso).getTime()) / DAY);
  if (days <= 5) return "hot";
  if (days <= 30) return "warm";
  return "cold";
}

/** A lead that moves down a bucket before tomorrow: exactly 5 or 30 whole days since its last activity. */
export function coolsToday(lastActivityIso: string, now: Date): boolean {
  const days = Math.floor((now.getTime() - new Date(lastActivityIso).getTime()) / DAY);
  return days === 5 || days === 30;
}

/**
 * The change against the period before, in whole percent. Null when there is no
 * honest comparison: nothing measured now, or nothing the period before.
 */
export function changePct(value: number | null, prior: number | null): number | null {
  if (value == null || prior == null || prior === 0) return null;
  return Math.round(((value - prior) / prior) * 100);
}

/** Morning before 12, afternoon before 17, evening after, by the business's clock. */
export function greetingAt(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** The coaching tip: one plain next step from the person's own numbers. */
export function coachingTip(c: RemDashboard["coaching"], pending: RemDashboard["pending"]): { text: string; href: string; action: string } {
  if (pending.uncontacted > 0) {
    return {
      text: `${pending.uncontacted === 1 ? "One lead has" : `${pending.uncontacted} leads have`} not been contacted yet. The first call wins most deals.`,
      href: "/deck/leads?status=uncontacted",
      action: "Open them",
    };
  }
  if (c.onTimePct != null && c.onTimePct < 80) {
    return { text: `${c.onTimePct}% of replies went out within ${c.targetMinutes} minutes this period. Quick answers keep buyers talking.`, href: "/inbox", action: "Open chats" };
  }
  if (c.streakDays === 0) {
    return { text: "No replies yet today. One touchpoint a day keeps every lead warm.", href: "/inbox", action: "Open chats" };
  }
  if (c.viewingsPerWeek < 1) {
    return { text: "No viewings booked lately. A viewing turns interest into an offer.", href: "/deck/bookings?add=1", action: "Book a viewing" };
  }
  return { text: `${c.streakDays} day${c.streakDays === 1 ? "" : "s"} in a row with replies sent. Keep the streak going.`, href: "/deck/leads", action: "Open leads" };
}

const GOAL_MAX = { newLeads: 1_000_000, closedLeads: 1_000_000, dealValueAed: 100_000_000_000 } as const;

/** Monthly goals from a form: whole numbers, or empty for "no target". */
export function parseLeadGoals(raw: unknown): { ok: true; value: LeadGoals } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Send the goals." };
  const r = raw as Record<string, unknown>;
  const value: LeadGoals = { newLeads: null, closedLeads: null, dealValueAed: null };
  for (const key of ["newLeads", "closedLeads", "dealValueAed"] as const) {
    const v = r[key];
    if (v == null || (typeof v === "string" && v.trim() === "")) continue;
    const n = typeof v === "number" ? v : Number(String(v).replace(/[,\s]/g, ""));
    if (!Number.isInteger(n) || n < 0 || n > GOAL_MAX[key]) return { ok: false, error: "Goals are whole numbers, or empty for no target." };
    value[key] = n;
  }
  return { ok: true, value };
}
