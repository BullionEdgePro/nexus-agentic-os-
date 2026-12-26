"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CLOSE_CHANCE,
  FORECAST_FRESH_DAYS,
  LEAD_ORIGINS,
  PACE_DAYS,
  greetingAt,
  leadStatus,
  LEAD_FUNNEL,
  type BusinessSlug,
  type LeadGoals,
  type SalesDashboard as Figures,
} from "@nexus/shared";
import { getSalesDashboard, readableError, saveLeadGoals } from "@/lib/api";
import { Avatar } from "@/app/kit/avatar";
import { BusinessBrand } from "./business-brand";
import { CardHead, Empty, GoalsForm, Info, Meter, aed, plural } from "./rem-dashboard";

/**
 * The simple dashboard of a real-estate business (26 Dec 2026). The owner:
 * "dashboard make it more simple like active listing, leads forecast, agent
 * performance forecast". Four figures, the leads forecast, the funnel and each
 * agent's month. An admin sees the business, everyone else only their own.
 */

const num = (n: number) => n.toLocaleString("en-US");
const one = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const share = (part: number, of: number) => (of > 0 ? Math.round((part / of) * 100) : 0);
const dayWords = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const chances = LEAD_FUNNEL.filter((s) => CLOSE_CHANCE[s.key]).map((s) => `${s.label} ${Math.round((CLOSE_CHANCE[s.key] ?? 0) * 100)}%`).join(", ");
const HOW_LEADS = `Leads so far this month, plus the daily pace of the last ${PACE_DAYS} days for each day left. The range is the usual ups and downs.`;
const HOW_DEALS = `Each open lead counts by its status: ${chances}. A lead nobody has touched for ${FORECAST_FRESH_DAYS} days counts for nothing. These are starting guesses, not a promise.`;

/** Leads a week: what came in, what the rest of this week should bring, and three weeks to come. */
function ForecastChart({ weeks }: { weeks: Figures["weeks"] }) {
  const W = 720;
  const H = 230;
  const pad = { l: 36, r: 8, t: 22, b: 30 };
  const top = Math.max(1, ...weeks.map((w) => Math.max(w.leads, w.expected ?? 0)));
  const rough = top / 3;
  const power = 10 ** Math.floor(Math.log10(Math.max(rough, 1)));
  const step = [1, 2, 5, 10].map((m) => m * power).find((v) => v >= rough) ?? 10 * power;
  const max = step * 3;
  const slot = (W - pad.l - pad.r) / weeks.length;
  const bar = Math.min(38, slot * 0.62);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const base = y(0);
  const words = (w: Figures["weeks"][number]) =>
    w.kind === "past"
      ? `Week of ${dayWords(w.start)}: ${plural(w.leads, "lead", "leads")}`
      : w.kind === "now"
        ? `This week: ${plural(w.leads, "lead", "leads")} so far, about ${w.expected} expected`
        : `Week of ${dayWords(w.start)}: about ${plural(w.expected ?? 0, "lead", "leads")} expected`;
  return (
    <svg className="sd-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Leads a week. ${weeks.map(words).join(". ")}`}>
      {[0, step, step * 2, max].map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="sd-grid" />
          <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="sd-axis">
            {t}
          </text>
        </g>
      ))}
      {weeks.map((w, i) => {
        const x = pad.l + slot * i + (slot - bar) / 2;
        const guess = w.expected ?? 0;
        return (
          <g key={w.start} className="sd-week">
            <title>{words(w)}</title>
            <rect x={pad.l + slot * i} y={pad.t} width={slot} height={base - pad.t} fill="transparent" />
            {guess > w.leads ? <rect x={x} y={y(guess)} width={bar} height={Math.max(0, base - y(guess))} rx="4" className="sd-guess" /> : null}
            {w.leads > 0 ? <rect x={x} y={y(w.leads)} width={bar} height={Math.max(0, base - y(w.leads))} rx="4" className="sd-real" /> : null}
            <text x={x + bar / 2} y={y(Math.max(w.leads, guess)) - 6} textAnchor="middle" className="sd-value">
              {w.kind === "past" ? w.leads : `~${guess}`}
            </text>
            <text x={x + bar / 2} y={H - 9} textAnchor="middle" className={`sd-axis${w.kind === "now" ? " now" : ""}`}>
              {w.kind === "now" ? "This week" : dayWords(w.start)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function SalesDashboardView({
  data: d,
  slug,
  now,
  canSetGoals,
  refreshing,
  onRefresh,
  onSaveGoals,
}: {
  data: Figures;
  slug: string;
  now: Date;
  canSetGoals: boolean;
  refreshing?: boolean;
  onRefresh: () => void;
  onSaveGoals: (g: Record<keyof LeadGoals, string>) => Promise<void>;
}) {
  const [editGoals, setEditGoals] = useState(false);
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: d.timezone, ...o }).format(now);
  const mine = d.scope === "mine";
  const to = (path: string) => `${path}${path.includes("?") ? "&" : "?"}business=${encodeURIComponent(slug)}`;

  const t = d.today;
  const needs = [
    t.newLeads ? { href: to("/deck/leads?status=uncontacted&age=live"), text: `${plural(t.newLeads, "new lead", "new leads")} to contact`, tone: "rose" } : null,
    t.overdue ? { href: to("/deck/leads?due=1"), text: `${plural(t.overdue, "follow-up", "follow-ups")} late`, tone: "rose" } : null,
    t.followUps ? { href: to("/deck/leads?due=1"), text: `${plural(t.followUps, "follow-up", "follow-ups")} today`, tone: "amber" } : null,
    t.waiting ? { href: to("/inbox"), text: `${plural(t.waiting, "customer", "customers")} waiting for a reply`, tone: "amber" } : null,
    t.tasks ? { href: to("/deck/tasks"), text: `${plural(t.tasks, "task", "tasks")} due`, tone: "sky" } : null,
    d.leads.unheld ? { href: to("/deck/leads?agent=none"), text: `${plural(d.leads.unheld, "lead", "leads")} without an agent`, tone: "rose" } : null,
  ].filter((n) => n !== null);

  const change = d.leads.month - d.leads.lastMonthSameDay;
  const funnelMax = Math.max(1, ...d.funnel.map((f) => f.leads));
  const sourceTotal = d.sources.reduce((a, s) => a + s.leads, 0);
  // The goals are the business's; one person's or one team's month is shown without them.
  const goals = d.scope === "business" ? d.goals : { newLeads: null, closedLeads: null, dealValueAed: null };
  const anyGoal = Object.values(goals).some((g) => g != null);

  return (
    <div className="dash sd">
      <header className="dash-head">
        <div>
          <BusinessBrand slug={slug} />
          <p className="dash-date">{`${fmt({ weekday: "long" })} · ${fmt({ day: "numeric", month: "long" })}`.toUpperCase()}</p>
          <h1 className="dash-greeting">{`${greetingAt(Number(fmt({ hour: "2-digit", hour12: false })))}${d.firstName ? `, ${d.firstName}` : ""}`}</h1>
          <p className="dash-lede">{d.scope === "business" ? "The whole business." : d.scope === "team" ? "You and your team." : "Your own listings and leads."}</p>
        </div>
        <div className="dash-head-tools">
          <button type="button" className="dash-btn quiet" onClick={onRefresh} disabled={refreshing}>
            {refreshing ? "Refreshing" : "Refresh"}
          </button>
        </div>
      </header>

      <section className={`dash-needs${needs.length ? "" : " calm"}`} aria-label="To do today">
        {needs.length ? (
          <>
            <h2 className="dash-needs-title">To do today</h2>
            <ul>
              {needs.map((n) => (
                <li key={n.text}>
                  <a className={`dash-need ${n.tone}`} href={n.href}>
                    <span className="dash-need-dot" aria-hidden="true" />
                    {n.text}
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="dash-calm">Nothing waiting. All caught up.</p>
        )}
      </section>

      <div className="sd-figs">
        <article className="sd-fig">
          <h2>Active listings</h2>
          <strong>{num(d.listings.live)}</strong>
          <p>
            <a href={to("/deck/bayut?purpose=sale")}>{num(d.listings.sale)} for sale</a> · <a href={to("/deck/bayut?purpose=rent")}>{num(d.listings.rent)} for rent</a>
          </p>
          <p className="sd-soft">
            {num(d.listings.bayut)} on Bayut · {num(d.listings.dubizzle)} on dubizzle
            {d.listings.notLive ? (
              <>
                {" · "}
                <a href={to("/deck/bayut?tab=off")}>{num(d.listings.notLive)} not live</a>
              </>
            ) : null}
          </p>
        </article>
        <article className="sd-fig">
          <h2>Leads in {d.month.name}</h2>
          <strong>{num(d.leads.month)}</strong>
          <p>
            {num(d.leads.today)} today ·{" "}
            <span className={change > 0 ? "sd-up" : change < 0 ? "sd-down" : undefined}>
              {change === 0 ? "same as last month by this day" : `${num(Math.abs(change))} ${change > 0 ? "more" : "fewer"} than last month by this day`}
            </span>
          </p>
          <p className="sd-soft">
            <a href={to("/deck/leads")}>{num(d.leads.open)} open now</a>
          </p>
        </article>
        <article className="sd-fig guess">
          <h2>
            Leads forecast <Info about={HOW_LEADS} />
          </h2>
          <strong>{num(d.forecast.expected)}</strong>
          <p>by the end of {d.month.name}</p>
          <p className="sd-soft">
            Likely {num(d.forecast.low)} to {num(d.forecast.high)} · {one(d.forecast.perDay)} a day
          </p>
        </article>
        <article className="sd-fig guess">
          <h2>
            Deals forecast <Info about={HOW_DEALS} />
          </h2>
          <strong>{one(d.deals.expected)}</strong>
          <p>expected from open leads{d.deals.expectedAed ? ` · ${aed(d.deals.expectedAed)}` : ""}</p>
          <p className="sd-soft">
            <a href={to("/deck/leads?status=sale_closed")}>{num(d.deals.closedMonth)} closed</a> in {d.month.name}
            {d.deals.closedAed ? ` · ${aed(d.deals.closedAed)}` : ""}
          </p>
        </article>
      </div>

      <div className="dash-grid-2-1">
        <div className="sd-left">
          <section className="dash-card">
            <CardHead title="Leads forecast by week" about={HOW_LEADS} sub={mine ? "Leads given to you" : undefined}>
              <span className="sd-key"><i className="real" aria-hidden="true" /> Came in</span>
              <span className="sd-key"><i className="guess" aria-hidden="true" /> Expected</span>
            </CardHead>
            <ForecastChart weeks={d.weeks} />
            <details className="sd-table">
              <summary>Show as a table</summary>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Week of</th>
                    <th scope="col">Came in</th>
                    <th scope="col">Expected</th>
                  </tr>
                </thead>
                <tbody>
                  {d.weeks.map((w) => (
                    <tr key={w.start}>
                      <td>{dayWords(w.start)}</td>
                      <td>{w.kind === "next" ? "" : w.leads}</td>
                      <td>{w.expected ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </section>
          <section className="dash-card">
            <CardHead title={`Where ${d.month.name}'s leads came from`} about="Leads that came in this month, by source." />
            {sourceTotal ? (
              <ul className="sd-funnel">
                {d.sources.map((s) => (
                  <li key={s.origin}>
                    <a href={to(`/deck/leads?origin=${s.origin}`)}>
                      <span>{LEAD_ORIGINS.find((o) => o.key === s.origin)?.label ?? s.origin}</span>
                      <span className="sd-track" aria-hidden="true">
                        <i style={{ width: `${share(s.leads, sourceTotal)}%` }} />
                      </span>
                      <b>{num(s.leads)}</b>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="dash-small">No leads yet this month.</p>
            )}
          </section>
        </div>
        <section className="dash-card">
          <CardHead title="Lead funnel" about="How many leads sit in each status now. Past enquiries nobody has worked on are left out." />
          <ul className="sd-funnel">
            {d.funnel.map((f) => {
              const s = leadStatus(f.status, LEAD_FUNNEL);
              return (
                <li key={f.status}>
                  <a href={to(`/deck/leads?status=${f.status}${f.status === "uncontacted" ? "&age=live" : ""}`)}>
                    <span>{s.label}</span>
                    <span className="sd-track" aria-hidden="true">
                      <i style={{ width: `${(f.leads / funnelMax) * 100}%`, background: s.colour }} />
                    </span>
                    <b>{num(f.leads)}</b>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <section className="dash-card">
        <CardHead title={mine ? "My performance forecast" : "Agent performance forecast"} about={`${HOW_LEADS} ${HOW_DEALS}`} sub={`${d.month.name}, day ${d.month.day} of ${d.month.days}`} />
        {d.agents.length ? (
          <div className="sd-agents-wrap">
            <table className="sd-agents">
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col">Active listings</th>
                  <th scope="col">Open leads</th>
                  <th scope="col">Leads this month</th>
                  <th scope="col">Worked on</th>
                  <th scope="col">Closed</th>
                  <th scope="col" className="guess">Leads forecast</th>
                  <th scope="col" className="guess">Deals forecast</th>
                </tr>
              </thead>
              <tbody>
                {d.agents.map((a) => (
                  <tr key={a.id}>
                    <th scope="row">
                      <a href={mine ? to("/deck/leads") : to(`/deck/leads?agent=${a.id}`)}>
                        <Avatar name={a.name} size={28} />
                        <span>
                          {a.name}
                          {a.overdue ? <small>{plural(a.overdue, "follow-up", "follow-ups")} late</small> : null}
                        </span>
                      </a>
                    </th>
                    <td data-label="Active listings">{num(a.listings)}</td>
                    <td data-label="Open leads">{num(a.openLeads)}</td>
                    <td data-label="Leads this month">{num(a.monthLeads)}</td>
                    <td data-label="Worked on">
                      {a.monthLeads ? (
                        <span className="sd-worked">
                          <Meter value={a.monthWorked} of={a.monthLeads} />
                          {share(a.monthWorked, a.monthLeads)}%
                        </span>
                      ) : (
                        "None yet"
                      )}
                    </td>
                    <td data-label="Closed">
                      {num(a.closedMonth)}
                      {a.closedAed ? <small>{aed(a.closedAed)}</small> : null}
                    </td>
                    <td data-label="Leads forecast" className="guess">{num(a.expectedLeads)}</td>
                    <td data-label="Deals forecast" className="guess">
                      {one(a.expectedDeals)}
                      {a.expectedAed ? <small>{aed(a.expectedAed)}</small> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon="👥" title="No agents yet" />
        )}
      </section>

      {d.scope === "business" ? (
        <section className="dash-card">
          <CardHead title={`${d.month.name} goals`} about="The business's own targets for a month.">
            {canSetGoals && !editGoals ? (
              <button type="button" className="dash-btn soft small" onClick={() => setEditGoals(true)}>
                {anyGoal ? "Change goals" : "Set goals"}
              </button>
            ) : null}
          </CardHead>
          {editGoals ? (
            <GoalsForm goals={d.goals} onSave={(g) => onSaveGoals(g).then(() => setEditGoals(false))} onCancel={() => setEditGoals(false)} />
          ) : anyGoal ? (
            <ul className="dash-goals">
              {goals.newLeads != null ? (
                <li>
                  <span>New leads</span>
                  <b>{num(d.leads.month)} of {num(goals.newLeads)}</b>
                  <Meter value={d.leads.month} of={goals.newLeads} />
                  <small className="sd-soft">On this pace the month ends at {num(d.forecast.expected)}.</small>
                </li>
              ) : null}
              {goals.closedLeads != null ? (
                <li>
                  <span>Closed deals</span>
                  <b>{num(d.deals.closedMonth)} of {num(goals.closedLeads)}</b>
                  <Meter value={d.deals.closedMonth} of={goals.closedLeads} />
                </li>
              ) : null}
              {goals.dealValueAed != null ? (
                <li>
                  <span>Closed value</span>
                  <b>{aed(d.deals.closedAed)} of {aed(goals.dealValueAed)}</b>
                  <Meter value={d.deals.closedAed} of={goals.dealValueAed} />
                </li>
              ) : null}
            </ul>
          ) : (
            <p className="dash-small">No goals set yet.</p>
          )}
        </section>
      ) : null}
    </div>
  );
}

export function SalesDashboard({ slug }: { slug: BusinessSlug }) {
  const [data, setData] = useState<{ dashboard: Figures; canSetGoals: boolean } | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    try {
      setData(await getSalesDashboard(slug));
      setProblem("");
    } catch (err) {
      setProblem(readableError(err, "The dashboard could not be loaded."));
    } finally {
      setBusy(false);
    }
  }, [slug]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!data)
    return problem ? (
      <div className="dash">
        <div className="dash-card dash-failed" role="alert">
          <strong>{problem}</strong>
          <button type="button" className="dash-btn primary" onClick={() => void load()}>
            Try again
          </button>
        </div>
      </div>
    ) : (
      <div className="dash dash-loading" aria-busy="true" aria-label="Loading the dashboard">
        <div className="dash-skel head" />
        <div className="sd-figs">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="dash-skel fig" />
          ))}
        </div>
        <div className="dash-skel card" />
      </div>
    );
  return (
    <>
      {problem ? <p className="dash-problem" role="alert">{problem}</p> : null}
      <SalesDashboardView
        data={data.dashboard}
        slug={slug}
        now={new Date(data.dashboard.generatedAt)}
        canSetGoals={data.canSetGoals}
        refreshing={busy}
        onRefresh={() => void load()}
        onSaveGoals={async (g) => {
          await saveLeadGoals(slug, g);
          await load();
        }}
      />
    </>
  );
}
