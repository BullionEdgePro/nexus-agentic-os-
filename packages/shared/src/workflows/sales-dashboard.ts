import type { LeadGoals } from "./rem-dashboard.js";
import type { LeadOrigin } from "./lead-board.js";
import type { LeadStatusKey } from "./lead-status.js";

/**
 * The simple dashboard of a real-estate business (26 Dec 2026). The owner:
 * "dashboard make it more simple like active listing, leads forecast, agent
 * performance forecast, similar things like this". An admin sees the whole
 * business, a team leader their team, everyone else only their own.
 *
 * The forecasts are plain sums anyone can check, and each card says how.
 */

/**
 * How likely an open lead is to close, by status: the starting guesses behind
 * "Expected deals". Finished leads count for nothing.
 */
export const CLOSE_CHANCE: Partial<Record<LeadStatusKey, number>> = {
  uncontacted: 0.02,
  no_answer: 0.02,
  contacted: 0.05,
  follow_up: 0.1,
  interested: 0.2,
  negotiating: 0.6,
};
/** An open lead nothing has happened to for this long no longer counts towards the expected deals. */
export const FORECAST_FRESH_DAYS = 60;
/** The pace is measured over this many whole days. */
export const PACE_DAYS = 28;

export type LeadForecast = {
  /** Leads that came in this month, today included. */
  soFar: number;
  /** Where the month ends at the last 28 days' pace. */
  expected: number;
  /** The likely range around it. */
  low: number;
  high: number;
  /** Leads a day, one decimal. */
  perDay: number;
};

/**
 * Where the month ends: what came in so far, plus the pace of the last 28 whole
 * days for each day left. The range is the ordinary spread of arrivals that
 * come by chance (one and a half times the square root of what is still to
 * come), never below what is already in.
 */
export function forecastLeads(soFar: number, lastDays: number, daysLeft: number, paceDays = PACE_DAYS): LeadForecast {
  const perDay = lastDays / Math.max(1, paceDays);
  const toCome = perDay * Math.max(0, daysLeft);
  const spread = 1.5 * Math.sqrt(toCome);
  return {
    soFar,
    expected: Math.round(soFar + toCome),
    low: Math.max(soFar, Math.floor(soFar + toCome - spread)),
    high: Math.ceil(soFar + toCome + spread),
    perDay: Math.round(perDay * 10) / 10,
  };
}

/** Expected deals from open leads: each status's leads times its chance. One decimal. */
export function expectedDeals(open: Partial<Record<LeadStatusKey, number>>): number {
  let n = 0;
  for (const [status, count] of Object.entries(open)) n += (CLOSE_CHANCE[status as LeadStatusKey] ?? 0) * (count ?? 0);
  return Math.round(n * 10) / 10;
}

export type AgentForecast = {
  id: string;
  name: string;
  listings: number;
  openLeads: number;
  /** Leads that came in this month, and how many of them somebody has worked on. */
  monthLeads: number;
  monthWorked: number;
  closedMonth: number;
  closedAed: number;
  /** Forecast: leads by the end of the month, and the deals their open leads should bring. */
  expectedLeads: number;
  expectedDeals: number;
  expectedAed: number;
  /** Follow-ups whose day has passed. */
  overdue: number;
};

export type SalesDashboard = {
  generatedAt: string;
  timezone: string;
  scope: "business" | "team" | "mine";
  firstName: string | null;
  month: { name: string; day: number; days: number; left: number };
  listings: { live: number; sale: number; rent: number; bayut: number; dubizzle: number; notLive: number; saleAed: number };
  leads: { open: number; today: number; month: number; lastMonthSameDay: number; unheld: number };
  forecast: LeadForecast;
  /** Whole weeks, oldest first, then this week and the weeks to come. */
  weeks: { start: string; leads: number; expected: number | null; kind: "past" | "now" | "next" }[];
  deals: { closedMonth: number; closedAed: number; expected: number; expectedAed: number };
  funnel: { status: LeadStatusKey; leads: number; amountAed: number }[];
  sources: { origin: LeadOrigin; leads: number }[];
  today: { newLeads: number; followUps: number; overdue: number; waiting: number; tasks: number };
  goals: LeadGoals;
  /** Everyone in view; one person for a member of staff. */
  agents: AgentForecast[];
};
