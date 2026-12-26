/**
 * REM's dashboard screen (17 Dec 2026), for staff and admins.
 * Audit: docs/superpowers/specs/2026-12-17-rem-dashboard-audit.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RemDashboardView } from "@/app/dashboard/rem-dashboard";

const NOW = new Date("2026-12-17T12:42:00Z"); // 16:42 in Dubai
const lead = (over) => ({ id: "l1", name: "Sara Khan", status: "interested", temperature: "hot", agent: "Amir Agent", amountAed: 1450000, lastActivityAt: "2026-12-16T09:00:00Z", ...over });
const base = (over = {}) => ({
  generatedAt: NOW.toISOString(), timezone: "Asia/Dubai", days: 30, scope: "mine", firstName: "Aisha",
  pending: { uncontacted: 0, overdueTasks: 0, dueToday: 0, waiting: 0, cooling: 0 },
  figures: [
    { key: "active", value: 12, prior: null, spark: [1, 2, 3] },
    { key: "pipeline", value: 18500000, prior: null, spark: [1, 2, 3] },
    { key: "new", value: 15, prior: 10, spark: [1, 0, 2] },
    { key: "response", value: 540, prior: null, spark: [] },
    { key: "won", value: 2, prior: 4, spark: [0, 1, 1] },
    { key: "revenue", value: 3200000, prior: null, spark: [0, 1, 1] },
    { key: "waiting", value: 3, prior: null, spark: [] },
  ],
  agenda: [],
  pipeline: [{ status: "uncontacted", leads: 4, amountAed: 0 }, { status: "interested", leads: 6, amountAed: 9000000 }],
  goals: { newLeads: null, closedLeads: null, dealValueAed: null },
  month: { newLeads: 15, closedLeads: 2, dealValueAed: 3200000, daysLeft: 14, monthName: "December" },
  queue: { hot: [lead()], warm: [], cold: [], counts: { hot: 1, warm: 0, cold: 0 } },
  people: [],
  activity: [],
  won: { monthAed: 3200000, monthDeals: 2, pendingAed: 900000, forecastAed: 4100000 },
  funnel: [{ step: "new", leads: 15 }, { step: "contacted", leads: 10 }, { step: "interested", leads: 6 }, { step: "negotiating", leads: 3 }, { step: "won", leads: 2 }],
  coaching: { streakDays: 3, onTimePct: 92, viewingsPerWeek: 1.5, repliesThisWeek: 40, targetMinutes: 15 },
  trajectory: Array.from({ length: 12 }, (_, i) => ({ weekStart: `2026-09-${String(i + 1).padStart(2, "0")}`, wonAed: i * 100000 })),
  sources: [{ source: "Bayut", leads: 9, won: 1, wonAed: 1200000 }],
  risks: { cooling: [], overdueTasks: 0, longWaiting: 0 },
  spotlight: [],
  ...over,
});
const view = (data, props = {}) => renderToStaticMarkup(createElement(RemDashboardView, { data, now: NOW, canSetGoals: false, onPeriod() {}, onRefresh() {}, onSaveGoals: async () => {}, ...props }));

test("the head: the business's date and time, a greeting with the first name, the period and Refresh now", () => {
  const html = view(base());
  assert.match(html, /THURSDAY · 17 DECEMBER · 16:42/);
  assert.match(html, /<h1[^>]*>Good afternoon, Aisha<\/h1>/);
  assert.match(html, /<select[^>]*aria-label="Period"/);
  assert.match(html, /Last 7 days/);
  assert.match(html, />Refresh now</);
});

test("nothing pending reads as all caught up; pending work is listed with where to go", () => {
  assert.match(view(base()), /all caught up/i);
  const busy = view(base({ pending: { uncontacted: 2, overdueTasks: 1, dueToday: 0, waiting: 3, cooling: 1 } }));
  assert.match(busy, /href="\/deck\/leads\?status=uncontacted"[^>]*>[\s\S]*?2 leads not contacted yet/);
  assert.match(busy, /href="\/inbox"[^>]*>[\s\S]*?3 customers waiting for a reply/);
  assert.match(busy, /1 task overdue/);
  assert.match(busy, /1 lead cools today/);
  assert.doesNotMatch(busy, /all caught up/i);
});

test("seven figure cards: label, figure, change against the period before, trend line and View records", () => {
  const html = view(base());
  for (const label of ["Active leads", "Pipeline", "New leads", "Avg. first reply", "Closed", "Closed value", "Customers waiting"]) {
    assert.match(html, new RegExp(`class="dash-fig-label"[^>]*>${label}<`), label);
  }
  assert.match(html, /AED 18\.5M/);
  assert.match(html, />9m</, "540 seconds reads as 9 minutes");
  assert.match(html, /class="dash-change up"[^>]*>\+50%/);
  assert.match(html, /class="dash-change down"[^>]*>−50%/);
  assert.equal(html.split("View records").length - 1, 7);
  assert.match(html, /<svg class="dash-spark"/);
});

test("agenda, pipeline and goals: empty states say what to do; goals point to settings only for those who run them", () => {
  const staff = view(base());
  assert.match(staff, /Nothing booked today/);
  // Staff see their own month, not the business's goals (audit 19 Dec 2026).
  assert.match(staff, /December: your month so far/);
  assert.doesNotMatch(staff, />Set goals</);
  assert.match(view(base({ scope: "business" })), /No goals set for December/);
  assert.match(view(base({ scope: "business" }), { canSetGoals: true }), />Set goals</);
  const withGoals = view(base({ scope: "business", goals: { newLeads: 30, closedLeads: 4, dealValueAed: 8000000 } }));
  assert.match(withGoals, /15 of 30/);
  assert.match(withGoals, /2 of 4/);
  assert.match(withGoals, /14 days left/);
  assert.match(staff, /Interested[\s\S]*?>6</);
});

test("the queue: Hot, Warm and Cold tabs with counts; each lead with its status, agent and last activity", () => {
  const html = view(base());
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>[\s\S]*?Hot[\s\S]*?1/);
  assert.match(html, /Warm[\s\S]*?0/);
  assert.match(html, />Sara Khan</);
  assert.match(html, /Amir Agent/);
  assert.match(html, /href="\/deck\/leads"[^>]*>View all/);
});

test("one person: their week instead of the team; an admin: the team, idle agents and top performers", () => {
  const mine = view(base());
  assert.match(mine, /Your week/);
  assert.doesNotMatch(mine, /Quiet agents/);
  assert.doesNotMatch(mine, /Top performers/);
  const people = [
    { id: "e1", name: "Aisha Khan", moved: 5, won: 2, wonAed: 3200000, lastActiveAt: "2026-12-17T12:30:00Z" },
    { id: "e2", name: "Bilal Rana", moved: 0, won: 0, wonAed: 0, lastActiveAt: "2026-12-17T08:00:00Z" },
  ];
  const all = view(base({ scope: "business", firstName: null, people }));
  assert.match(all, /<h1[^>]*>Good afternoon<\/h1>/);
  assert.match(all, /Team activity/);
  assert.match(all, /Quiet agents/);
  assert.match(all, /1 of 2/, "Bilal quiet for over 30 minutes");
  assert.match(all, /Top performers/);
  assert.match(all, /title="Aisha Khan"/);
});

test("won this month, funnel, coaching tip, trend with goal, sources, risks and the spotlight", () => {
  const html = view(base({ risks: { cooling: [lead({ name: "Omar" })], overdueTasks: 2, longWaiting: 1 }, spotlight: [{ unitId: "u1", title: "2 bed Marina", priceAed: 1400000, leads: 3, hot: 1 }] }));
  assert.match(html, /Won this month/);
  assert.match(html, /AED 3\.2M/);
  assert.match(html, /Forecast/);
  assert.match(html, /13% of new leads closed/, "2 of 15");
  assert.match(html, /Coaching corner/);
  assert.match(html, /3 days/);
  assert.match(html, /92%/);
  assert.match(html, /Tip of the day/);
  assert.match(html, /Closed value, last 12 weeks/);
  assert.match(html, /Lead sources/);
  assert.match(html, />Bayut</);
  assert.match(html, /Risks and alerts/);
  assert.match(html, /Omar/);
  assert.match(html, /2 tasks overdue/);
  assert.match(html, /Listings spotlight/);
  assert.match(html, /2 bed Marina/);
  assert.match(html, /AED 1\.4M/);
});

test("each card explains itself with an ⓘ", () => {
  const html = view(base());
  assert.ok(html.split('class="dash-info"').length - 1 >= 10);
});

test("staff land on the dashboard first; the admin overview opens with it too", () => {
  const home = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(home, /<SalesDashboard[\s\S]*?<MyDay compact/);
  // Since 19 Dec 2026 the admin home picks the business first; SFS has had the simple one since 26 Dec 2026.
  const deck = readFileSync(new URL("../app/deck-console.tsx", import.meta.url), "utf8");
  assert.match(deck, /<BusinessDashboards picked=\{picked\} \/>/);
  const sw = readFileSync(new URL("../app/dashboard/business-dashboards.tsx", import.meta.url), "utf8");
  assert.match(sw, /<SalesDashboard/);
});

test("the 12-week chart: no sales says so plainly; its scale never repeats a label", () => {
  const zero = view(base({ trajectory: Array.from({ length: 12 }, (_, i) => ({ weekStart: `2026-09-${String(i + 1).padStart(2, "0")}`, wonAed: 0 })) }));
  assert.match(zero, /No sales closed in the last 12 weeks/);
  assert.doesNotMatch(zero, /class="dash-trend"/);
  const some = view(base({ trajectory: Array.from({ length: 12 }, (_, i) => ({ weekStart: `2026-09-${String(i + 1).padStart(2, "0")}`, wonAed: i === 11 ? 1450000 : i * 37000 })) }));
  const labels = [...some.matchAll(/<text[^>]*text-anchor="end"[^>]*class="dash-axis"[^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.ok(labels.length >= 3, `scale labels: ${labels}`);
  assert.equal(new Set(labels).size, labels.length, `no repeated label: ${labels}`);
});

test("top performers: sales closed with no agent on them say so, not 'no sales'", () => {
  const quiet = [{ id: "e9", name: "Dinah Cruz", moved: 1, won: 0, wonAed: 0, lastActiveAt: "2026-12-17T08:00:00Z" }];
  const html = view(base({ scope: "business", firstName: null, people: quiet }));
  assert.match(html, /no agent named on them yet/);
  assert.doesNotMatch(html, /No sales closed in this period yet/);
  const none = base({ scope: "business", firstName: null, people: quiet });
  none.figures = none.figures.map((f) => (f.key === "won" ? { ...f, value: 0 } : f));
  assert.match(view(none), /No sales closed in this period yet/);
});


// ---- audit 19 Dec 2026 ----------------------------------------------------------------------------

test("staff are not measured against the whole business's goal: no 'Behind', no '3 of 50'", () => {
  const goals = { newLeads: 50, closedLeads: 10, dealValueAed: 20000000 };
  const staff = view(base({ scope: "mine", goals }));
  assert.doesNotMatch(staff, /Behind|On track/);
  assert.doesNotMatch(staff, /15 of 50/);
  assert.doesNotMatch(staff, /of the monthly goal/);
  assert.match(staff, /Your month so far/);
  const admin = view(base({ scope: "business", goals }));
  assert.match(admin, /15 of 50/);
  assert.match(admin, /of the monthly goal/);
});

test("Active leads and Pipeline are right-now figures and say so", () => {
  const html = view(base());
  const active = html.slice(html.indexOf("Active leads"), html.indexOf("Active leads") + 900);
  assert.match(active, /right now/);
  assert.doesNotMatch(active, /last 30 days/);
});
