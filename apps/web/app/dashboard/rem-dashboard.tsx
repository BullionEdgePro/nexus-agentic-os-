"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  DASH_PERIODS,
  changePct,
  coachingTip,
  greetingAt,
  leadStatus,
  type DashActivityKind,
  type DashFigure,
  type DashFigureKey,
  type DashLead,
  type DashPeriod,
  type LeadGoals,
  type RemDashboard as Dashboard,
} from "@nexus/shared";
import type { BusinessSlug } from "@nexus/shared";
import { getDashboard, readableError, saveLeadGoals } from "@/lib/api";
import { Avatar } from "@/app/kit/avatar";
import { BusinessBrand } from "./business-brand";

/**
 * REM's dashboard for Nexus (17 Dec 2026), for staff and admins alike: what
 * needs you now, seven figure cards, the day, the pipeline, the month's goals,
 * the hot / warm / cold queue, the team, latest activity, won this month, the
 * funnel, coaching, the 12-week trend, sources, risks and the listings with
 * the most leads. Admins see the whole business, leaders their team, staff
 * their own. Our own words; REM's layout. Audit:
 * docs/superpowers/specs/2026-12-17-rem-dashboard-audit.md
 *
 * Not drawn since 26 Dec 2026: the owner asked for a simpler one
 * (sales-dashboard.tsx), which shares the small parts below.
 */

// ---- formatting ------------------------------------------------------------------------

const trim = (n: number) => (Math.round(n * 10) / 10).toString().replace(/\.0$/, "");
export function aed(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `AED ${trim(n / 1e9)}B`;
  if (a >= 1e6) return `AED ${trim(n / 1e6)}M`;
  if (a >= 1e3) return `AED ${trim(n / 1e3)}K`;
  return `AED ${Math.round(n)}`;
}
export function duration(s: number): string {
  if (s < 60) return `${Math.round(s)}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return m ? `${h}h ${m}m` : `${h}h`;
}
export function ago(iso: string, now: Date): string {
  const mins = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// ---- small parts ------------------------------------------------------------------------

export function Info({ about }: { about: string }) {
  return (
    <button type="button" className="dash-info" title={about} aria-label={about}>
      i
    </button>
  );
}

export function CardHead({ title, sub, about, children }: { title: string; sub?: ReactNode; about: string; children?: ReactNode }) {
  return (
    <header className="dash-card-head">
      <div>
        <h2>
          {title} <Info about={about} />
        </h2>
        {sub ? <p className="dash-card-sub">{sub}</p> : null}
      </div>
      {children ? <div className="dash-card-tools">{children}</div> : null}
    </header>
  );
}

export function Spark({ points, tone }: { points: number[]; tone: string }) {
  if (points.length < 2) return null;
  const max = Math.max(...points, 1);
  const w = 72;
  const h = 22;
  const step = w / (points.length - 1);
  const d = points.map((p, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${(h - 2 - (p / max) * (h - 4)).toFixed(1)}`).join(" ");
  const last = points[points.length - 1]!;
  return (
    <svg className="dash-spark" viewBox={`-3 -3 ${w + 6} ${h + 6}`} aria-hidden="true" style={{ color: tone }}>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={w} cy={h - 2 - (last / max) * (h - 4)} r="2.6" fill="currentColor" />
    </svg>
  );
}

const FIGURES: Record<DashFigureKey, { label: string; about: string; href: string; tone: string; show: (v: number) => string }> = {
  active: { label: "Active leads", about: "Leads still in play: not closed, not lost.", href: "/deck/leads", tone: "#0EA5E9", show: (v) => v.toLocaleString("en-US") },
  pipeline: { label: "Pipeline", about: "What the active leads are worth: their own amount, else their listing's price.", href: "/deck/leads", tone: "#F97316", show: aed },
  new: { label: "New leads", about: "Leads that came in during the period.", href: "/deck/leads", tone: "#EF4444", show: (v) => v.toLocaleString("en-US") },
  response: { label: "Avg. first reply", about: "How long a waiting customer waited for a person's reply, on average.", href: "/inbox", tone: "#14B8A6", show: duration },
  won: { label: "Closed", about: "Leads moved to Sale closed during the period.", href: "/deck/leads?status=sale_closed", tone: "#22C55E", show: (v) => v.toLocaleString("en-US") },
  revenue: { label: "Closed value", about: "What the leads closed during the period were worth.", href: "/deck/leads?status=sale_closed", tone: "#6366F1", show: aed },
  waiting: { label: "Customers waiting", about: "Customers whose last message has no reply yet.", href: "/inbox", tone: "#A855F7", show: (v) => v.toLocaleString("en-US") },
};

function FigureCard({ f, days }: { f: DashFigure; days: number }) {
  const def = FIGURES[f.key];
  const change = changePct(f.value, f.prior);
  // For a reply time, shorter is better.
  const good = change == null ? null : f.key === "response" ? change <= 0 : change >= 0;
  return (
    <article className="dash-fig">
      <div className="dash-fig-top">
        <span className="dash-fig-label">{def.label}</span>
        <Info about={def.about} />
      </div>
      <strong className="dash-fig-value">{f.value == null ? "N/A" : def.show(f.value)}</strong>
      <div className="dash-fig-foot">
        <span className="dash-fig-vs">
          {change != null ? (
            <span className={`dash-change ${good ? "up" : "down"}`}>{change > 0 ? `+${change}%` : change < 0 ? `−${Math.abs(change)}%` : "0%"}</span>
          ) : null}
          <span>{change != null ? `vs prior ${days} days` : f.key === "waiting" || f.key === "active" || f.key === "pipeline" ? "right now" : `last ${days} days`}</span>
        </span>
        <Spark points={f.spark} tone={def.tone} />
      </div>
      <a className="dash-fig-link" href={def.href}>
        View records →
      </a>
    </article>
  );
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="dash-empty">
      <span className="dash-empty-icon" aria-hidden="true">
        {icon}
      </span>
      <strong>{title}</strong>
      {children ? <span>{children}</span> : null}
    </div>
  );
}

export function Meter({ value, of, tone = "#1C9EEB" }: { value: number; of: number; tone?: string }) {
  const pct = of > 0 ? Math.min(100, Math.round((value / of) * 100)) : 0;
  return (
    <span className="dash-meter" role="img" aria-label={`${pct}%`}>
      <span style={{ width: `${pct}%`, background: tone }} />
    </span>
  );
}

function LeadRow({ l, now }: { l: DashLead; now: Date }) {
  const def = leadStatus(l.status);
  return (
    <li className="dash-lead">
      <Avatar name={l.name} size={30} />
      <span className="dash-lead-main">
        <strong dir="auto">{l.name}</strong>
        <span className="dash-lead-meta">
          <span className="dash-status" style={{ background: def.colour }}>
            {def.label}
          </span>
          {l.agent ? <span>{l.agent}</span> : <span className="dash-muted">Not given yet</span>}
        </span>
      </span>
      <span className="dash-lead-when">{ago(l.lastActivityAt, now)}</span>
    </li>
  );
}

// ---- the trend chart --------------------------------------------------------------------

function TrendChart({ weeks, weeklyGoal }: { weeks: Dashboard["trajectory"]; weeklyGoal: number | null }) {
  const W = 640;
  const H = 200;
  const pad = { l: 52, r: 12, t: 12, b: 26 };
  // A scale of whole, round steps (1, 2 or 5 × a power of ten), so no two labels read the same.
  const top = Math.max(weeklyGoal ?? 0, ...weeks.map((w) => w.wonAed));
  const rough = Math.max(top, 1) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((v) => v >= rough) ?? 10 * power;
  const max = step * 3;
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(1, weeks.length - 1);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const d = weeks.map((w, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(w.wonAed).toFixed(1)}`).join(" ");
  const ticks = [0, step, step * 2, step * 3];
  if (top <= 0)
    return <p className="dash-trend-empty">No sales closed in the last 12 weeks yet. Each won lead's value shows here by week.</p>;
  return (
    <svg className="dash-trend" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Closed value per week: ${weeks.map((w) => aed(w.wonAed)).join(", ")}`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="dash-grid" />
          <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="dash-axis">
            {aed(t).replace("AED ", "")}
          </text>
        </g>
      ))}
      {weeklyGoal ? <line x1={pad.l} x2={W - pad.r} y1={y(weeklyGoal)} y2={y(weeklyGoal)} className="dash-goal-line" /> : null}
      <path d={d} className="dash-trend-line" />
      {weeks.map((w, i) => (
        <circle key={w.weekStart} cx={x(i)} cy={y(w.wonAed)} r={i === weeks.length - 1 ? 5 : 3.2} className="dash-trend-dot">
          <title>{`Week of ${w.weekStart}: ${aed(w.wonAed)}`}</title>
        </circle>
      ))}
      {weeks.map((w, i) =>
        i % 2 === 0 || i === weeks.length - 1 ? (
          <text key={`l${w.weekStart}`} x={x(i)} y={H - 6} textAnchor="middle" className="dash-axis">
            W{i + 1}
          </text>
        ) : null
      )}
    </svg>
  );
}

// ---- goals --------------------------------------------------------------------------------

export function GoalsForm({ goals, onSave, onCancel }: { goals: LeadGoals; onSave: (g: Record<keyof LeadGoals, string>) => Promise<void>; onCancel: () => void }) {
  const [v, setV] = useState({
    newLeads: goals.newLeads?.toString() ?? "",
    closedLeads: goals.closedLeads?.toString() ?? "",
    dealValueAed: goals.dealValueAed?.toString() ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  return (
    <form
      className="dash-goals-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        setProblem("");
        onSave(v)
          .catch((err: unknown) => setProblem(readableError(err)))
          .finally(() => setBusy(false));
      }}
    >
      {(
        [
          ["newLeads", "New leads a month"],
          ["closedLeads", "Closed leads a month"],
          ["dealValueAed", "Closed value a month (AED)"],
        ] as const
      ).map(([k, label]) => (
        <label key={k}>
          <span>{label}</span>
          <input inputMode="numeric" value={v[k]} placeholder="No target" onChange={(e) => setV((o) => ({ ...o, [k]: e.target.value }))} />
        </label>
      ))}
      {problem ? (
        <p className="dash-problem" role="alert">
          {problem}
        </p>
      ) : null}
      <div className="dash-row-buttons">
        <button type="submit" className="dash-btn primary" disabled={busy}>
          {busy ? "Saving…" : "Save goals"}
        </button>
        <button type="button" className="dash-btn quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---- the view --------------------------------------------------------------------------------

const KIND_WORDS: Record<DashActivityKind, string> = { new_lead: "New lead", status: "Status", task_done: "Task done", meeting: "Appointment", call: "Call" };
const KIND_FILTERS: [DashActivityKind | "all", string][] = [
  ["all", "All"],
  ["new_lead", "New leads"],
  ["status", "Status"],
  ["task_done", "Tasks"],
  ["meeting", "Appointments"],
  ["call", "Calls"],
];
const QUIET_AFTER: [number, string][] = [
  [15, "15 min"],
  [30, "30 min"],
  [60, "1 h"],
  [120, "2 h"],
  [240, "4 h"],
];

export function RemDashboardView(props: {
  data: Dashboard;
  /** The business, for its logo at the head. */
  slug?: string;
  now: Date;
  canSetGoals: boolean;
  onPeriod: (days: DashPeriod) => void;
  onRefresh: () => void;
  onSaveGoals: (g: Record<keyof LeadGoals, string>) => Promise<void>;
  refreshing?: boolean;
  autoRefresh?: boolean;
  onAutoRefresh?: (on: boolean) => void;
}) {
  const { data: d, now } = props;
  const [bucket, setBucket] = useState<"hot" | "warm" | "cold">("hot");
  const [kind, setKind] = useState<DashActivityKind | "all">("all");
  const [quietAfter, setQuietAfter] = useState(30);
  const [editGoals, setEditGoals] = useState(false);

  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: d.timezone, ...o }).format(now);
  const hour = Number(fmt({ hour: "2-digit", hour12: false }));
  const dateLine = `${fmt({ weekday: "long" })} · ${fmt({ day: "numeric", month: "long" })} · ${fmt({ hour: "2-digit", minute: "2-digit", hour12: false })}`.toUpperCase();
  const lede = d.scope === "business" ? "Here is how the business is doing." : d.scope === "team" ? "Here is your team at a glance." : "Here is your day at a glance.";

  const p = d.pending;
  const needs: { href: string; text: string; tone: string }[] = [];
  if (p.uncontacted) needs.push({ href: "/deck/leads?status=uncontacted", text: `${plural(p.uncontacted, "lead", "leads")} not contacted yet`, tone: "rose" });
  if (p.waiting) needs.push({ href: "/inbox", text: `${plural(p.waiting, "customer", "customers")} waiting for a reply`, tone: "amber" });
  if (p.overdueTasks) needs.push({ href: "/deck/tasks", text: `${plural(p.overdueTasks, "task", "tasks")} overdue`, tone: "rose" });
  if (p.dueToday) needs.push({ href: "/deck/calendar", text: `${plural(p.dueToday, "task", "tasks")} due today`, tone: "sky" });
  if (p.cooling) needs.push({ href: "#dash-risks", text: `${p.cooling === 1 ? "1 lead cools" : `${p.cooling} leads cool`} today`, tone: "amber" });

  const team = d.scope !== "mine" && d.people.length > 0;
  const quiet = d.people.filter((x) => !x.lastActiveAt || now.getTime() - new Date(x.lastActiveAt).getTime() > quietAfter * 60000);
  const feed = d.activity.filter((a) => kind === "all" || a.kind === kind);
  const pipeMax = Math.max(1, ...d.pipeline.map((x) => x.leads));
  const funnelMax = Math.max(1, d.funnel[0]?.leads ?? 0);
  const newCount = d.funnel[0]?.leads ?? 0;
  const wonCount = d.funnel[d.funnel.length - 1]?.leads ?? 0;
  // The goals are the business's: only the whole-business view is measured against
  // them. A staff member's or team's own month is shown plainly (audit 19 Dec 2026).
  const businessView = d.scope === "business";
  const goals = businessView ? d.goals : { newLeads: null, closedLeads: null, dealValueAed: null };
  const anyGoal = goals.newLeads != null || goals.closedLeads != null || goals.dealValueAed != null;
  const weeklyGoal = goals.dealValueAed ? Math.round((goals.dealValueAed * 12) / 52) : null;
  const monthDays = new Date(Number(fmt({ year: "numeric" })), Number(fmt({ month: "numeric" })), 0).getDate();
  const elapsed = Math.max(0.01, (monthDays - d.month.daysLeft) / monthDays);
  const onTrack = goals.dealValueAed ? d.won.monthAed / goals.dealValueAed >= elapsed * 0.9 : null;
  const tip = coachingTip(d.coaching, d.pending);
  const top = [...d.people].filter((x) => x.won > 0).sort((a, b) => b.wonAed - a.wonAed || b.won - a.won).slice(0, 5);

  return (
    <div className="dash">
      {/* ---- head ---- */}
      <header className="dash-head">
        <div>
          {props.slug ? <BusinessBrand slug={props.slug} /> : null}
          <p className="dash-date">{dateLine}</p>
          <h1 className="dash-greeting">{d.firstName ? `${greetingAt(hour)}, ${d.firstName}` : greetingAt(hour)}</h1>
          <p className="dash-lede">{lede}</p>
        </div>
        <div className="dash-head-tools">
          <label className="dash-period">
            <span>Period</span>
            <select aria-label="Period" value={d.days} onChange={(e) => props.onPeriod(Number(e.target.value) as DashPeriod)}>
              {DASH_PERIODS.map((n) => (
                <option key={n} value={n}>
                  Last {n} days
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="dash-btn quiet" onClick={props.onRefresh} disabled={props.refreshing}>
            {props.refreshing ? "Refreshing…" : "Refresh now"}
          </button>
        </div>
      </header>

      {/* ---- what needs you now ---- */}
      <section className={`dash-needs${needs.length ? "" : " calm"}`} aria-label="What needs you now">
        {needs.length ? (
          <>
            <h2 className="dash-needs-title">Needs you now</h2>
            <ul>
              {needs.map((n) => (
                <li key={n.text}>
                  <a href={n.href} className={`dash-need ${n.tone}`}>
                    <span className="dash-need-dot" aria-hidden="true" />
                    {n.text}
                    <span aria-hidden="true">→</span>
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="dash-calm">
            <span aria-hidden="true">✦</span> You are all caught up: nothing needs you right now.
          </p>
        )}
      </section>

      {/* ---- figures ---- */}
      <div className="dash-figs">
        {d.figures.map((f) => (
          <FigureCard key={f.key} f={f} days={d.days} />
        ))}
      </div>

      {/* ---- agenda · pipeline · goals ---- */}
      <div className="dash-grid-3">
        <section className="dash-card">
          <CardHead title="Today's agenda" sub={d.agenda.length ? plural(d.agenda.length, "item", "items") : "Nothing today"} about="Your tasks and appointments for today." />
          {d.agenda.length ? (
            <ul className="dash-agenda">
              {d.agenda.map((a) => (
                <li key={a.kind + a.id} className={a.done ? "done" : undefined}>
                  <time>{new Intl.DateTimeFormat("en-GB", { timeZone: d.timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(a.start))}</time>
                  <span>
                    <strong dir="auto">{a.title}</strong>
                    {a.who ? <small dir="auto">{a.who}</small> : null}
                  </span>
                  <span className={`dash-tag ${a.kind}`}>{a.kind === "task" ? "Task" : "Appointment"}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty icon="📅" title="Nothing booked today">
              <a href="/deck/calendar">Open the calendar</a>
            </Empty>
          )}
        </section>

        <section className="dash-card">
          <CardHead title="Lead pipeline" sub={`${plural(d.pipeline.reduce((a, x) => a + x.leads, 0), "lead", "leads")} by status`} about="Every lead you can see, by its status now." />
          {d.pipeline.some((x) => x.leads > 0) ? (
            <ul className="dash-bars">
              {d.pipeline
                .filter((x) => x.leads > 0)
                .map((x) => {
                  const def = leadStatus(x.status);
                  return (
                    <li key={x.status}>
                      <a href={`/deck/leads?status=${x.status}`}>
                        <span className="dash-bar-label">{def.label}</span>
                        <span className="dash-bar-track">
                          <span style={{ width: `${(x.leads / pipeMax) * 100}%`, background: def.colour }} />
                        </span>
                        <b>{x.leads}</b>
                      </a>
                    </li>
                  );
                })}
            </ul>
          ) : (
            <Empty icon="📭" title="No leads yet" />
          )}
        </section>

        <section className="dash-card">
          <CardHead
            title={businessView ? `Goals for ${d.month.monthName}` : `${d.month.monthName}: your month so far`}
            sub={`${plural(d.month.daysLeft, "day", "days")} left`}
            about={businessView ? "The business's monthly targets and how far this month has come." : "Your own leads this month. The business's goals are tracked on the admin dashboard."}
          >
            {props.canSetGoals && !editGoals ? (
              <button type="button" className="dash-btn quiet small" onClick={() => setEditGoals(true)}>
                {anyGoal ? "Change goals" : "Set goals"}
              </button>
            ) : null}
          </CardHead>
          {editGoals ? (
            <GoalsForm
              goals={goals}
              onCancel={() => setEditGoals(false)}
              onSave={async (g) => {
                await props.onSaveGoals(g);
                setEditGoals(false);
              }}
            />
          ) : anyGoal ? (
            <ul className="dash-goals">
              {goals.newLeads != null ? (
                <li>
                  <span>New leads</span>
                  <b>
                    {d.month.newLeads} of {goals.newLeads}
                  </b>
                  <Meter value={d.month.newLeads} of={goals.newLeads} />
                </li>
              ) : null}
              {goals.closedLeads != null ? (
                <li>
                  <span>Closed leads</span>
                  <b>
                    {d.month.closedLeads} of {goals.closedLeads}
                  </b>
                  <Meter value={d.month.closedLeads} of={goals.closedLeads} tone="#22C55E" />
                </li>
              ) : null}
              {goals.dealValueAed != null ? (
                <li>
                  <span>Closed value</span>
                  <b>
                    {aed(d.month.dealValueAed)} of {aed(goals.dealValueAed)}
                  </b>
                  <Meter value={d.month.dealValueAed} of={goals.dealValueAed} tone="#6366F1" />
                </li>
              ) : null}
            </ul>
          ) : !businessView ? (
            <dl className="dash-stats">
              <div>
                <dt>New leads</dt>
                <dd>{d.month.newLeads}</dd>
              </div>
              <div>
                <dt>Closed</dt>
                <dd>{d.month.closedLeads}</dd>
              </div>
              <div>
                <dt>Closed value</dt>
                <dd>{aed(d.month.dealValueAed)}</dd>
              </div>
              <div>
                <dt>Your month so far</dt>
                <dd>{plural(d.month.daysLeft, "day", "days")} left</dd>
              </div>
            </dl>
          ) : (
            <div className="dash-empty dash-goals-empty">
              <strong>No goals set for {d.month.monthName}</strong>
              <span>{props.canSetGoals ? "Set targets for new leads, closed leads and closed value to track the month here." : "An admin can set this month's targets."}</span>
            </div>
          )}
        </section>
      </div>

      {/* ---- queue · team ---- */}
      <div className="dash-grid-2-1">
        <section className="dash-card">
          <CardHead title="Lead activity queue" sub="By last activity · Hot up to 5 days · Warm 6 to 30 · Cold after 30" about="Leads still in play, by how long since anything happened to them.">
            <a href="/deck/leads" className="dash-btn quiet small">
              View all →
            </a>
          </CardHead>
          <div className="dash-tabs" role="tablist" aria-label="Hot, warm or cold">
            {(["hot", "warm", "cold"] as const).map((b) => (
              <button key={b} type="button" role="tab" aria-selected={bucket === b} className={`dash-tab ${b}${bucket === b ? " on" : ""}`} onClick={() => setBucket(b)}>
                <span className="dash-tab-dot" aria-hidden="true" />
                {b === "hot" ? "Hot" : b === "warm" ? "Warm" : "Cold"} <b>{d.queue.counts[b]}</b>
              </button>
            ))}
          </div>
          {d.queue[bucket].length ? (
            <ul className="dash-leads">
              {d.queue[bucket].map((l) => (
                <LeadRow key={l.id} l={l} now={now} />
              ))}
            </ul>
          ) : (
            <Empty icon="👥" title={`No ${bucket} leads`}>
              Leads that are closed or lost are not shown.
            </Empty>
          )}
        </section>

        {team ? (
          <section className="dash-card">
            <CardHead title="Team activity" sub="Last 7 days" about="Leads each person moved this week, and when they last did something." />
            <ul className="dash-people">
              {d.people.map((x) => (
                <li key={x.id}>
                  <Avatar name={x.name} size={30} />
                  <span className="dash-person-main">
                    <strong>{x.name}</strong>
                    <small>{x.lastActiveAt ? `Active ${ago(x.lastActiveAt, now)}` : "No activity yet"}</small>
                  </span>
                  <span className="dash-person-num">
                    <b>{x.moved}</b>
                    <small>moved</small>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <section className="dash-card">
            <CardHead title="Your week" sub="Last 7 days" about="What you did this week." />
            <dl className="dash-stats">
              <div>
                <dt>Replies sent</dt>
                <dd>{d.coaching.repliesThisWeek}</dd>
              </div>
              <div>
                <dt>Viewings a week</dt>
                <dd>{d.coaching.viewingsPerWeek}</dd>
              </div>
              <div>
                <dt>Reply streak</dt>
                <dd>{plural(d.coaching.streakDays, "day", "days")}</dd>
              </div>
              <div>
                <dt>Leads in play</dt>
                <dd>{d.queue.counts.hot + d.queue.counts.warm + d.queue.counts.cold}</dd>
              </div>
            </dl>
          </section>
        )}
      </div>

      {/* ---- live activity ---- */}
      <section className="dash-card dash-live">
        <CardHead title="Live activity" about="What happened in the last 7 days, newest first.">
          {props.onAutoRefresh ? (
            <label className="dash-switch">
              <input type="checkbox" checked={!!props.autoRefresh} onChange={(e) => props.onAutoRefresh!(e.target.checked)} />
              <span>Auto-refresh every minute</span>
            </label>
          ) : null}
        </CardHead>
        <div className={team ? "dash-grid-2" : undefined}>
          <div className="dash-subcard">
            <div className="dash-chips" role="group" aria-label="Show">
              {KIND_FILTERS.map(([k, w]) => (
                <button key={k} type="button" aria-pressed={kind === k} className={`dash-chip${kind === k ? " on" : ""}`} onClick={() => setKind(k)}>
                  {w}
                </button>
              ))}
            </div>
            {feed.length ? (
              <ul className="dash-feed">
                {feed.map((a, i) => (
                  <li key={`${a.kind}${a.at}${i}`}>
                    <span className={`dash-tag ${a.kind}`}>{KIND_WORDS[a.kind]}</span>
                    <span className="dash-feed-main">
                      <strong dir="auto">{a.title}</strong>
                      {a.detail ? <small dir="auto">{a.detail}</small> : null}
                    </span>
                    <span className="dash-feed-who">
                      {a.who ? <span>{a.who}</span> : null}
                      <small>{ago(a.at, now)}</small>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty icon="〰" title="No activity in the last 7 days">
                New activity shows here as the work happens.
              </Empty>
            )}
          </div>
          {team ? (
            <div className="dash-subcard">
              <div className="dash-subhead">
                <h3>
                  Quiet agents <Info about="People with nothing done for longer than the time picked." />
                </h3>
                <span className="dash-badge">
                  {quiet.length} of {d.people.length}
                </span>
              </div>
              <div className="dash-chips" role="group" aria-label="Quiet for over">
                {QUIET_AFTER.map(([m, w]) => (
                  <button key={m} type="button" aria-pressed={quietAfter === m} className={`dash-chip${quietAfter === m ? " on" : ""}`} onClick={() => setQuietAfter(m)}>
                    {w}
                  </button>
                ))}
              </div>
              {quiet.length ? (
                <ul className="dash-people">
                  {quiet.map((x) => (
                    <li key={x.id}>
                      <Avatar name={x.name} size={28} />
                      <span className="dash-person-main">
                        <strong>{x.name}</strong>
                        <small>{x.lastActiveAt ? `Last active ${ago(x.lastActiveAt, now)}` : "No activity yet"}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty icon="✓" title="Everyone is active" />
              )}
            </div>
          ) : null}
        </div>
      </section>

      {/* ---- won · funnel · coaching ---- */}
      <div className="dash-grid-3">
        <section className="dash-card">
          <CardHead title="Won this month" about="Sales closed this month, what is in negotiation, and both together.">
            {onTrack != null ? <span className={`dash-badge ${onTrack ? "good" : "warn"}`}>{onTrack ? "On track" : "Behind"}</span> : null}
          </CardHead>
          <strong className="dash-big">{aed(d.won.monthAed)}</strong>
          <p className="dash-card-sub">{plural(d.won.monthDeals, "closed deal", "closed deals")}</p>
          <dl className="dash-pairs">
            <div>
              <dt>Pending</dt>
              <dd>{aed(d.won.pendingAed)}</dd>
            </div>
            <div>
              <dt>Forecast</dt>
              <dd className="accent">{aed(d.won.forecastAed)}</dd>
            </div>
          </dl>
          {goals.dealValueAed ? (
            <>
              <Meter value={d.won.monthAed} of={goals.dealValueAed} tone="#22C55E" />
              <p className="dash-small">{Math.round((d.won.monthAed / goals.dealValueAed) * 100)}% of the monthly goal ({aed(goals.dealValueAed)})</p>
            </>
          ) : (
            <p className="dash-small">No closed-value goal set for this month.</p>
          )}
        </section>

        <section className="dash-card">
          <CardHead title="Funnel" sub={`Leads that came in during the last ${d.days} days`} about="How far the period's new leads have gone." />
          {newCount ? (
            <>
              <ul className="dash-funnel">
                {d.funnel.map((f) => (
                  <li key={f.step}>
                    <span>{f.step === "new" ? "New" : f.step === "contacted" ? "Contacted" : f.step === "interested" ? "Interested" : f.step === "negotiating" ? "Negotiating" : "Closed"}</span>
                    <span className="dash-funnel-bar">
                      <span style={{ width: `${Math.max(4, (f.leads / funnelMax) * 100)}%` }} />
                    </span>
                    <b>{f.leads}</b>
                  </li>
                ))}
              </ul>
              <p className="dash-small">{Math.round((wonCount / newCount) * 100)}% of new leads closed</p>
            </>
          ) : (
            <Empty icon="⏳" title="No new leads in this period" />
          )}
        </section>

        <section className="dash-card">
          <CardHead title="Coaching corner" about="Your habits that win deals, from your own numbers." />
          <dl className="dash-coach">
            <div>
              <dt>🔥 Reply streak</dt>
              <dd>{plural(d.coaching.streakDays, "day", "days")}</dd>
            </div>
            <div>
              <dt>⏱ On-time replies</dt>
              <dd>{d.coaching.onTimePct == null ? "N/A" : `${d.coaching.onTimePct}%`}</dd>
            </div>
            <div>
              <dt>🔑 Viewings a week</dt>
              <dd>{d.coaching.viewingsPerWeek}</dd>
            </div>
            <div>
              <dt>💬 Replies this week</dt>
              <dd>{d.coaching.repliesThisWeek}</dd>
            </div>
          </dl>
          <div className="dash-tip">
            <span className="dash-tip-label">Tip of the day</span>
            <p>{tip.text}</p>
            <a href={tip.href}>{tip.action} →</a>
          </div>
        </section>
      </div>

      {/* ---- trend · top performers ---- */}
      <div className={team ? "dash-grid-2-1" : undefined}>
        <section className="dash-card">
          <CardHead title="Closed value, last 12 weeks" sub="Sales closed each week" about="What the leads closed each week were worth, against the monthly goal spread over the weeks.">
            <span className="dash-legend">
              <span className="dash-legend-line" /> Closed
              {weeklyGoal ? (
                <>
                  <span className="dash-legend-line dashed" /> Weekly goal
                </>
              ) : null}
            </span>
          </CardHead>
          <TrendChart weeks={d.trajectory} weeklyGoal={weeklyGoal} />
        </section>
        {team ? (
          <section className="dash-card">
            <CardHead title="Top performers" sub={`Last ${d.days} days`} about="Who closed the most value in the period." />
            {top.length ? (
              <ol className="dash-top">
                {top.map((x, i) => (
                  <li key={x.id}>
                    <span className="dash-rank">{i + 1}</span>
                    <Avatar name={x.name} size={30} />
                    <span className="dash-person-main">
                      <strong>{x.name}</strong>
                      <small>{plural(x.won, "sale", "sales")} closed</small>
                    </span>
                    <b>{aed(x.wonAed)}</b>
                  </li>
                ))}
              </ol>
            ) : (
              <Empty
                icon="🏆"
                title={
                  (d.figures.find((f) => f.key === "won")?.value ?? 0) > 0
                    ? "Sales closed in this period have no agent named on them yet"
                    : "No sales closed in this period yet"
                }
              />
            )}
          </section>
        ) : null}
      </div>

      {/* ---- sources · risks ---- */}
      <div className="dash-grid-2-1">
        <section className="dash-card">
          <CardHead title="Lead sources" sub={`Last ${d.days} days`} about="Where the period's leads came from and what they closed.">
            <a href="/deck/leads" className="dash-link">
              Open report →
            </a>
          </CardHead>
          {d.sources.length ? (
            <table className="rem-table dash-sources">
              <thead>
                <tr>
                  <th scope="col">Source</th>
                  <th scope="col" className="rem-num">
                    Leads
                  </th>
                  <th scope="col" className="rem-num">
                    Closed
                  </th>
                  <th scope="col" className="rem-num">
                    Closed value
                  </th>
                </tr>
              </thead>
              <tbody>
                {d.sources.map((s) => (
                  <tr key={s.source}>
                    <td data-label="Source">{s.source}</td>
                    <td data-label="Leads" className="rem-num">
                      {s.leads}
                    </td>
                    <td data-label="Closed" className="rem-num">
                      {s.won}
                    </td>
                    <td data-label="Closed value" className="rem-num">
                      {aed(s.wonAed)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty icon="🧭" title="No leads in this period" />
          )}
        </section>

        <section className="dash-card" id="dash-risks">
          <CardHead title="Risks and alerts" about="Leads about to go cold today, late tasks and long waits." />
          {d.risks.cooling.length || d.risks.overdueTasks || d.risks.longWaiting ? (
            <ul className="dash-risks">
              {d.risks.cooling.map((l) => (
                <li key={l.id}>
                  <span className="dash-risk-icon amber" aria-hidden="true">
                    ❄
                  </span>
                  <span>
                    <strong dir="auto">{l.name}</strong>
                    <small>cools today · {l.agent ?? "not given yet"}</small>
                  </span>
                </li>
              ))}
              {d.risks.overdueTasks ? (
                <li>
                  <span className="dash-risk-icon rose" aria-hidden="true">
                    !
                  </span>
                  <a href="/deck/tasks">{plural(d.risks.overdueTasks, "task", "tasks")} overdue</a>
                </li>
              ) : null}
              {d.risks.longWaiting ? (
                <li>
                  <span className="dash-risk-icon rose" aria-hidden="true">
                    ⌛
                  </span>
                  <a href="/inbox">{plural(d.risks.longWaiting, "customer", "customers")} waiting over a day</a>
                </li>
              ) : null}
            </ul>
          ) : (
            <div className="dash-ok">
              <span aria-hidden="true">✓</span>
              <span>
                <strong>No risks today</strong>
                <small>No lead goes cold today and nothing is late.</small>
              </span>
            </div>
          )}
        </section>
      </div>

      {/* ---- listings spotlight ---- */}
      <section className="dash-card">
        <CardHead title="Listings spotlight" sub={d.spotlight.length ? "The listings with the most leads" : "No listings have leads linked yet"} about="Listings ranked by the leads that asked about them.">
          <a href="/deck/workflow/board" className="dash-btn quiet small">
            All listings
          </a>
          <a href="/deck/workflow/board" className="dash-btn soft small">
            + Add a unit
          </a>
        </CardHead>
        {d.spotlight.length ? (
          <ul className="dash-spot">
            {d.spotlight.map((s) => (
              <li key={s.unitId}>
                <strong dir="auto">{s.title}</strong>
                <span className="dash-spot-price">{s.priceAed != null ? aed(s.priceAed) : "Price not set"}</span>
                <span className="dash-small">
                  {plural(s.leads, "lead", "leads")}
                  {s.hot ? ` · ${s.hot} hot` : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="dash-empty dash-dashed">When a lead asks about one of your listings, it shows here.</div>
        )}
      </section>
    </div>
  );
}

// ---- the loader --------------------------------------------------------------------------------

export function RemDashboard({ slug }: { slug: BusinessSlug }) {
  const [days, setDays] = useState<DashPeriod>(30);
  const [data, setData] = useState<{ dashboard: Dashboard; canSetGoals: boolean } | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(
    (period: DashPeriod) => {
      setBusy(true);
      return getDashboard(slug, period)
        .then((r) => {
          setData({ dashboard: r.dashboard, canSetGoals: (r as { canSetGoals?: boolean }).canSetGoals === true });
          setNow(new Date());
          setProblem("");
        })
        .catch((err: unknown) => setProblem(readableError(err, "The dashboard could not be loaded.")))
        .finally(() => setBusy(false));
    },
    [slug]
  );

  useEffect(() => {
    void load(days);
  }, [load, days]);

  useEffect(() => {
    if (!auto) return;
    const t = window.setInterval(() => void load(days), 60_000);
    return () => window.clearInterval(t);
  }, [auto, load, days]);

  if (!data) {
    return problem ? (
      <div className="dash">
        <div className="dash-card dash-failed" role="alert">
          <strong>{problem}</strong>
          <button type="button" className="dash-btn primary" onClick={() => void load(days)}>
            Try again
          </button>
        </div>
      </div>
    ) : (
      <div className="dash dash-loading" aria-busy="true" aria-label="Loading the dashboard">
        <div className="dash-skel head" />
        <div className="dash-figs">
          {Array.from({ length: 7 }, (_, i) => (
            <div key={i} className="dash-skel fig" />
          ))}
        </div>
        <div className="dash-grid-3">
          <div className="dash-skel card" />
          <div className="dash-skel card" />
          <div className="dash-skel card" />
        </div>
      </div>
    );
  }
  return (
    <>
      {problem ? (
        <p className="dash-problem" role="alert">
          {problem}
        </p>
      ) : null}
      <RemDashboardView
        slug={slug}
        data={data.dashboard}
        now={now}
        canSetGoals={data.canSetGoals}
        refreshing={busy}
        onPeriod={setDays}
        onRefresh={() => void load(days)}
        autoRefresh={auto}
        onAutoRefresh={setAuto}
        onSaveGoals={async (g) => {
          await saveLeadGoals(slug, g);
          await load(days);
        }}
      />
    </>
  );
}
