"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  DASH_PERIODS,
  changePct,
  greetingAt,
  inJurisPrimeFamily,
  type BusinessSlug,
  type DashPeriod,
  type DeskActivityKind,
  type DeskDashboard as Dashboard,
  type DeskDashFigure,
  type DeskFigureKey,
} from "@nexus/shared";
import { getDeskDashboard, readableError } from "@/lib/api";
import { Avatar } from "@/app/kit/avatar";
import { CardHead, Empty, Info, Spark, aed, ago, duration, plural } from "./rem-dashboard";
import { BusinessBrand } from "./business-brand";
import { WhereClientsSection } from "./where-clients";
import { AiDeskSection } from "./ai-desk-card";

/**
 * Juris Prime's dashboard, REM style (19 Dec 2026): what needs you now, seven
 * figure cards, the day, the desk's pipeline, services, files due soon, live
 * activity, the team, the funnel and the month, all from the Client Desk's own
 * files. REM's look, the desk's words.
 * Spec: docs/superpowers/specs/2026-12-19-juris-prime-dashboard-design.md
 */

const count = (v: number) => v.toLocaleString("en-US");

function figures(slug: string): Record<DeskFigureKey, { label: string; about: string; href: string; tone: string; show: (v: number) => string }> {
  const desk = `/deck/desk?business=${slug}`;
  return {
    open: { label: "Open files", about: "Client files still in progress on the desk.", href: desk, tone: "#0EA5E9", show: count },
    new: { label: "New files", about: "Client files opened during the period.", href: desk, tone: "#EF4444", show: count },
    response: { label: "Avg. first reply", about: "How long a waiting customer waited for a person's reply, on average.", href: "/inbox", tone: "#14B8A6", show: duration },
    completed: { label: "Completed", about: "Files closed as completed or delivered during the period.", href: desk, tone: "#22C55E", show: count },
    collected: { label: "Fees collected", about: "Payments received during the period, by the day they were paid.", href: desk, tone: "#6366F1", show: aed },
    outstanding: { label: "Quotes unpaid", about: "Quotes sent to clients and not paid yet, on open files.", href: desk, tone: "#F97316", show: aed },
    waiting: { label: "Customers waiting", about: "Customers whose last message has no reply yet.", href: "/inbox", tone: "#A855F7", show: count },
  };
}

function FigureCard({ f, days, slug }: { f: DeskDashFigure; days: number; slug: string }) {
  const def = figures(slug)[f.key];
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
          <span>{change != null ? `vs prior ${days} days` : f.key === "waiting" || f.key === "open" || f.key === "outstanding" ? "right now" : `last ${days} days`}</span>
        </span>
        <Spark points={f.spark} tone={def.tone} />
      </div>
      <a className="dash-fig-link" href={def.href}>
        View records →
      </a>
    </article>
  );
}

const KIND_WORDS: Record<DeskActivityKind, string> = { opened: "Opened", moved: "Moved", closed: "Closed", reopened: "Reopened" };
const KIND_FILTERS: [DeskActivityKind | "all", string][] = [
  ["all", "All"],
  ["opened", "Opened"],
  ["moved", "Moved"],
  ["closed", "Closed"],
];
const FUNNEL_WORDS: Record<Dashboard["funnel"][number]["step"], string> = { opened: "Opened", quoted: "Quoted", paid: "Paid", completed: "Completed" };
const LANE_TONE: Record<string, string> = { legal: "#6366F1", setup: "#0EA5E9", visa: "#14B8A6", attestation: "#F97316" };

export function DeskDashboardView(props: {
  data: Dashboard;
  now: Date;
  /** The owner: an empty Services card points to HQ's fees, which only the owner can open. */
  canSetFees?: boolean;
  onPeriod: (days: DashPeriod) => void;
  onRefresh: () => void;
  refreshing?: boolean;
  autoRefresh?: boolean;
  onAutoRefresh?: (on: boolean) => void;
  /** Where clients come from (22 Dec 2026): a JurisPrime business's owner only. */
  growth?: ReactNode;
  /** The AI desk manager (23 Dec 2026): the JurisPrime family only. */
  aiDesk?: ReactNode;
}) {
  const { data: d, now } = props;
  const [kind, setKind] = useState<DeskActivityKind | "all">("all");
  const desk = `/deck/desk?business=${d.slug}`;

  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: d.timezone, ...o }).format(now);
  const hour = Number(fmt({ hour: "2-digit", hour12: false }));
  const dateLine = `${fmt({ weekday: "long" })} · ${fmt({ day: "numeric", month: "long" })} · ${fmt({ hour: "2-digit", minute: "2-digit", hour12: false })}`.toUpperCase();

  const p = d.pending;
  const needs: { href: string; text: string; tone: string }[] = [];
  if (p.waiting) needs.push({ href: "/inbox", text: `${plural(p.waiting, "customer", "customers")} waiting for a reply`, tone: "amber" });
  if (p.overdue) needs.push({ href: desk, text: `${plural(p.overdue, "file", "files")} past the due date`, tone: "rose" });
  if (p.dueToday) needs.push({ href: desk, text: `${plural(p.dueToday, "file", "files")} due today`, tone: "sky" });
  if (p.unpaidQuotes) needs.push({ href: desk, text: `${plural(p.unpaidQuotes, "quote", "quotes")} not paid yet`, tone: "amber" });
  if (p.stuck) needs.push({ href: desk, text: `${plural(p.stuck, "file", "files")} stuck a week or more`, tone: "rose" });

  const openFiles = d.pipeline.reduce((a, l) => a + l.steps.reduce((b, s) => b + s.files, 0), 0);
  const pipeMax = Math.max(1, ...d.pipeline.flatMap((l) => l.steps.map((s) => s.files)));
  const funnelMax = Math.max(1, d.funnel[0]?.files ?? 0);
  const feed = d.activity.filter((a) => kind === "all" || a.kind === kind);
  const team = d.people.length > 0;
  const svcMax = Math.max(1, ...d.services.map((s) => s.open));
  const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

  return (
    <div className="dash">
      {/* ---- head ---- */}
      <header className="dash-head">
        <div>
          <BusinessBrand slug={d.slug} />
          <p className="dash-date">{dateLine}</p>
          <h1 className="dash-greeting">{d.firstName ? `${greetingAt(hour)}, ${d.firstName}` : greetingAt(hour)}</h1>
          <p className="dash-lede">Here is how the desk is doing.</p>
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

      {/* ---- the AI desk manager: JurisPrime only ---- */}
      {props.aiDesk ?? null}

      {/* ---- figures ---- */}
      <div className="dash-figs">
        {d.figures.map((f) => (
          <FigureCard key={f.key} f={f} days={d.days} slug={d.slug} />
        ))}
      </div>

      {/* ---- agenda · pipeline · services ---- */}
      <div className="dash-grid-3">
        <section className="dash-card">
          <CardHead title="Today's agenda" sub={d.agenda.length ? plural(d.agenda.length, "item", "items") : "Nothing today"} about="Tasks and appointments for today." />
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
          <CardHead title="File pipeline" sub={`${plural(openFiles, "open file", "open files")} by step`} about="Every open file on the desk, by the step it is on now." />
          {openFiles > 0 ? (
            d.pipeline.map((l) => (
              <div key={l.lane} className="dash-lane">
                {d.pipeline.length > 1 ? <h3 className="dash-lane-name">{l.laneName}</h3> : null}
                {l.steps.every((s) => s.files === 0) ? <p className="dash-small">No open files</p> : null}
                <ul className="dash-bars">
                  {/* Like REM's pipeline: only the steps that hold files. */}
                  {l.steps.filter((s) => s.files > 0).map((s) => (
                    <li key={s.step}>
                      <a href={desk}>
                        <span className="dash-bar-label">{s.name}</span>
                        <span className="dash-bar-track">
                          <span style={{ width: `${(s.files / pipeMax) * 100}%`, background: LANE_TONE[l.lane] ?? "#1C9EEB" }} />
                        </span>
                        <b>{s.files}</b>
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          ) : (
            <Empty icon="📂" title="No open files yet">
              <a href={desk}>Open a file on the desk</a>
            </Empty>
          )}
        </section>

        <section className="dash-card">
          <CardHead title="Services" sub={`Open files · fees in the last ${d.days} days`} about="Open files per service, and the fees each brought in during the period." />
          {d.services.length ? (
            <ul className="dash-bars">
              {d.services.map((s) => (
                <li key={s.name}>
                  <a href={desk} title={s.collectedAed ? `${aed(s.collectedAed)} collected` : undefined}>
                    <span className="dash-bar-label" dir="auto">
                      {s.name}
                    </span>
                    <span className="dash-bar-track">
                      <span style={{ width: `${(s.open / svcMax) * 100}%`, background: "#6366F1" }} />
                    </span>
                    <b>{s.open}</b>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <Empty icon="🧾" title="No service work yet">
              {props.canSetFees ? <a href={`/deck/hq/${d.slug}#services`}>Set fees and documents</a> : <a href={desk}>Open the desk</a>}
            </Empty>
          )}
        </section>
      </div>

      {/* ---- due soon · team ---- */}
      <div className="dash-grid-2">
        <section className="dash-card">
          <CardHead title="Due soon" sub="Past due, then the next 7 days" about="Open files with a due date that has passed or falls in the next 7 days." />
          {d.due.length ? (
            <ul className="dash-agenda">
              {d.due.map((x) => (
                <li key={x.id}>
                  <time>{dayFmt.format(new Date(`${x.dueOn}T12:00:00Z`))}</time>
                  <span>
                    <strong dir="auto">{x.client ?? "A client"}</strong>
                    <small>{x.stepName}</small>
                  </span>
                  <span className={`dash-tag ${x.overdue ? "late" : "soon"}`}>{x.overdue ? "Past due" : "Due"}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty icon="✓" title="Nothing due this week" />
          )}
        </section>

        {team ? (
          <section className="dash-card">
            <CardHead title="Team activity" sub="Last 7 days" about="Files each person opened, moved or closed this week, and when they last did something." />
            <ul className="dash-people">
              {d.people.map((x) => (
                <li key={x.id}>
                  <Avatar name={x.name} size={30} />
                  <span className="dash-person-main">
                    <strong>{x.name}</strong>
                    <small>{x.lastActiveAt ? `Active ${ago(x.lastActiveAt, now)}` : "No desk activity yet"}</small>
                  </span>
                  <span className="dash-person-num">
                    <b>{x.moved}</b>
                    <small>moves</small>
                  </span>
                  <span className="dash-person-num">
                    <b>{x.completed}</b>
                    <small>done</small>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <section className="dash-card">
            <CardHead title={d.month.monthName} sub={plural(d.month.daysLeft, "day left", "days left")} about="This month so far, for the whole desk." />
            <dl className="dash-stats">
              <div>
                <dt>Fees collected</dt>
                <dd>{aed(d.month.collectedAed)}</dd>
              </div>
              <div>
                <dt>Files completed</dt>
                <dd>{d.month.completed}</dd>
              </div>
              <div>
                <dt>Files opened</dt>
                <dd>{d.month.opened}</dd>
              </div>
              <div>
                <dt>Open now</dt>
                <dd>{openFiles}</dd>
              </div>
            </dl>
          </section>
        )}
      </div>

      {/* ---- live activity ---- */}
      <section className="dash-card dash-live">
        <CardHead title="Live activity" about="What happened on the desk in the last 7 days, newest first.">
          {props.onAutoRefresh ? (
            <label className="dash-switch">
              <input type="checkbox" checked={!!props.autoRefresh} onChange={(e) => props.onAutoRefresh!(e.target.checked)} />
              <span>Auto-refresh every minute</span>
            </label>
          ) : null}
        </CardHead>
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
          <Empty icon="〰" title="No desk activity in the last 7 days">
            Files opened, moved and closed show here as the work happens.
          </Empty>
        )}
      </section>

      {/* ---- where clients come from: the owner's, JurisPrime only ---- */}
      {props.growth ?? null}

      {/* ---- funnel · month ---- */}
      <div className="dash-grid-2">
        <section className="dash-card">
          <CardHead title="Funnel" sub={`Files opened in the last ${d.days} days`} about="How far the period's new files have gone: quoted, paid, completed." />
          <ul className="dash-funnel">
            {d.funnel.map((f) => (
              <li key={f.step}>
                <span>{FUNNEL_WORDS[f.step]}</span>
                <span className="dash-funnel-bar">
                  <span style={{ width: `${(f.files / funnelMax) * 100}%` }} />
                </span>
                <b>{f.files}</b>
              </li>
            ))}
          </ul>
          {d.funnel[0]?.files ? (
            <p className="dash-small">{Math.round(((d.funnel[3]?.files ?? 0) / d.funnel[0].files) * 100)}% of new files completed</p>
          ) : null}
        </section>

        <section className="dash-card">
          <CardHead title={`This month: ${d.month.monthName}`} sub={plural(d.month.daysLeft, "day left", "days left")} about="This month so far, for the whole desk." />
          <strong className="dash-big">{aed(d.month.collectedAed)}</strong>
          <p className="dash-card-sub">fees collected</p>
          <dl className="dash-pairs">
            <div>
              <dt>Completed</dt>
              <dd>{d.month.completed}</dd>
            </div>
            <div>
              <dt>Opened</dt>
              <dd>{d.month.opened}</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}

// ---- the loader --------------------------------------------------------------------------------

export function DeskDashboard({ slug, owner = false }: { slug: BusinessSlug; owner?: boolean }) {
  const [days, setDays] = useState<DashPeriod>(30);
  const [data, setData] = useState<Dashboard | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(
    (period: DashPeriod) => {
      setBusy(true);
      return getDeskDashboard(slug, period)
        .then((r) => {
          setData(r.dashboard);
          setNow(new Date());
          setProblem("");
        })
        .catch((err: unknown) => setProblem(readableError(err, "The dashboard could not be loaded.")))
        .finally(() => setBusy(false));
    },
    [slug]
  );

  useEffect(() => {
    setData(null);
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
      <DeskDashboardView
        data={data}
        now={now}
        canSetFees={owner}
        refreshing={busy}
        onPeriod={setDays}
        onRefresh={() => void load(days)}
        autoRefresh={auto}
        onAutoRefresh={setAuto}
        // Ad spend and ad files are the owner's: never staff, "View as staff" or ABR's desk.
        growth={owner && inJurisPrimeFamily(slug) ? <WhereClientsSection slug={slug} /> : undefined}
        aiDesk={inJurisPrimeFamily(slug) ? <AiDeskSection slug={slug} owner={owner} stamp={now.getTime()} /> : undefined}
      />
    </>
  );
}
