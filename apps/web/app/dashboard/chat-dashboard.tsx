"use client";

import { useCallback, useEffect, useState } from "react";
import {
  DASH_PERIODS,
  changePct,
  channelWord,
  greetingAt,
  type BusinessSlug,
  type ChatActivityKind,
  type ChatDashboard as Dashboard,
  type ChatDashFigure,
  type ChatFigureKey,
  type ChatFunnelStep,
  type DashPeriod,
} from "@nexus/shared";
import { getChatDashboard, readableError } from "@/lib/api";
import { Avatar } from "@/app/kit/avatar";
import { CardHead, Empty, Info, Spark, ago, duration, plural } from "./rem-dashboard";
import { BusinessBrand } from "./business-brand";

/**
 * Zipicka's and ABR's dashboard, REM style (19 Dec 2026): what needs you now,
 * seven figure cards, the day, where chats come from, when customers write,
 * tasks due, team replies, live activity, the funnel and the month, all from
 * the chats, appointments and tasks the business already has. REM's look, the
 * inbox's words. Spec: docs/superpowers/specs/2026-12-19-chat-dashboard-design.md
 */

const count = (v: number) => v.toLocaleString("en-US");
const pct = (v: number) => `${v}%`;

function figures(targetMinutes: number): Record<ChatFigureKey, { label: string; about: string; href: string; tone: string; show: (v: number) => string }> {
  return {
    chats: { label: "New chats", about: "Chats a customer started during the period. A bulk send counts once the customer writes back.", href: "/inbox", tone: "#0EA5E9", show: count },
    customers: { label: "New customers", about: "People writing to this business for the first time during the period.", href: "/deck/customers", tone: "#EF4444", show: count },
    response: { label: "Avg. first reply", about: "How long a waiting customer waited for a person's reply, on average.", href: "/inbox", tone: "#14B8A6", show: duration },
    inTime: {
      label: "Replied in time",
      about: `Replies to a waiting customer sent within ${targetMinutes} minutes, the inbox's target.`,
      href: "/inbox",
      tone: "#22C55E",
      show: pct,
    },
    messages: { label: "Messages in", about: "Messages customers sent during the period.", href: "/inbox", tone: "#6366F1", show: count },
    booked: { label: "Appointments", about: "Appointments falling in the period. Cancelled ones are left out.", href: "/deck/bookings", tone: "#F97316", show: count },
    waiting: { label: "Customers waiting", about: "Customers whose last message has no reply yet.", href: "/inbox", tone: "#A855F7", show: count },
  };
}

function FigureCard({ f, days, targetMinutes }: { f: ChatDashFigure; days: number; targetMinutes: number }) {
  const def = figures(targetMinutes)[f.key];
  const change = changePct(f.value, f.prior);
  // For a reply time, shorter is better.
  const good = change == null ? null : f.key === "response" ? change <= 0 : change >= 0;
  const foot =
    change != null ? `vs prior ${days} days` : f.key === "waiting" ? "right now" : f.key === "inTime" ? `within ${targetMinutes} minutes` : `last ${days} days`;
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
          <span>{foot}</span>
        </span>
        <Spark points={f.spark} tone={def.tone} />
      </div>
      <a className="dash-fig-link" href={def.href}>
        View records →
      </a>
    </article>
  );
}

const KIND_WORDS: Record<ChatActivityKind, string> = { chat: "Chat", booking: "Appointment", task: "Task done", closed: "Closed" };
const KIND_FILTERS: [ChatActivityKind | "all", string][] = [
  ["all", "All"],
  ["chat", "Chats"],
  ["booking", "Appointments"],
  ["task", "Tasks"],
  ["closed", "Closed"],
];
const FUNNEL_WORDS: Record<ChatFunnelStep, string> = { started: "Started a chat", answered: "Answered by a person", booked: "Booked", customer: "Became a customer" };
const CHANNEL_TONE: Record<string, string> = { whatsapp: "#22C55E", instagram: "#EC4899", facebook: "#3B82F6", email: "#F97316", sms: "#14B8A6", phone: "#6366F1" };

export function ChatDashboardView(props: {
  data: Dashboard;
  now: Date;
  onPeriod: (days: DashPeriod) => void;
  onRefresh: () => void;
  refreshing?: boolean;
  autoRefresh?: boolean;
  onAutoRefresh?: (on: boolean) => void;
}) {
  const { data: d, now } = props;
  const [kind, setKind] = useState<ChatActivityKind | "all">("all");

  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: d.timezone, ...o }).format(now);
  const hour = Number(fmt({ hour: "2-digit", hour12: false }));
  const dateLine = `${fmt({ weekday: "long" })} · ${fmt({ day: "numeric", month: "long" })} · ${fmt({ hour: "2-digit", minute: "2-digit", hour12: false })}`.toUpperCase();

  const p = d.pending;
  // "Waiting" includes the new customers nobody answered; each is said once.
  const oldWaiting = Math.max(0, p.waiting - p.newWaiting);
  const needs: { href: string; text: string; tone: string }[] = [];
  if (p.newWaiting) needs.push({ href: "/inbox", text: `${plural(p.newWaiting, "new customer", "new customers")} nobody has answered`, tone: "rose" });
  if (oldWaiting) needs.push({ href: "/inbox", text: `${plural(oldWaiting, "customer", "customers")} waiting for a reply`, tone: "amber" });
  if (p.overdueTasks) needs.push({ href: "/deck/tasks", text: `${plural(p.overdueTasks, "task", "tasks")} past due`, tone: "rose" });
  if (p.bookingsToday) needs.push({ href: "/deck/bookings", text: `${plural(p.bookingsToday, "appointment", "appointments")} today`, tone: "sky" });
  if (p.unassigned) needs.push({ href: "/inbox", text: `${plural(p.unassigned, "open chat", "open chats")} with nobody on it`, tone: "amber" });

  const chanMax = Math.max(1, ...d.channels.map((c) => c.chats));
  const chanTotal = d.channels.reduce((a, c) => a + c.chats, 0);
  const adTotal = d.channels.reduce((a, c) => a + c.fromAd, 0);
  const hourMax = Math.max(0, ...d.hours);
  const hourTotal = d.hours.reduce((a, b) => a + b, 0);
  const peak = hourMax > 0 ? d.hours.indexOf(hourMax) : -1;
  const funnelMax = Math.max(1, d.funnel[0]?.chats ?? 0);
  const feed = d.activity.filter((a) => kind === "all" || a.kind === kind);
  const team = d.team.length > 0;
  const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: d.timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
  const dayClock = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: d.timezone, day: "numeric", month: "short" }).format(new Date(iso));
  const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

  return (
    <div className="dash">
      {/* ---- head ---- */}
      <header className="dash-head">
        <div>
          <BusinessBrand slug={d.slug} />
          <p className="dash-date">{dateLine}</p>
          <h1 className="dash-greeting">{d.firstName ? `${greetingAt(hour)}, ${d.firstName}` : greetingAt(hour)}</h1>
          <p className="dash-lede">Here is how your chats are doing.</p>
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
          <FigureCard key={f.key} f={f} days={d.days} targetMinutes={d.targetMinutes} />
        ))}
      </div>

      {/* ---- agenda · channels · hours ---- */}
      <div className="dash-grid-3">
        <section className="dash-card">
          <CardHead title="Today's agenda" sub={d.agenda.length ? plural(d.agenda.length, "item", "items") : "Nothing today"} about="Tasks and appointments for today." />
          {d.agenda.length ? (
            <ul className="dash-agenda">
              {d.agenda.map((a) => (
                <li key={a.kind + a.id} className={a.done ? "done" : undefined}>
                  <time>{clock(a.start)}</time>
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
          <CardHead
            title="Where chats come from"
            sub={chanTotal ? `${plural(chanTotal, "new chat", "new chats")} · ${adTotal} from an ad` : `Last ${d.days} days`}
            about="The period's new chats by the channel the customer wrote on, and how many came from an ad."
          />
          {d.channels.length ? (
            <ul className="dash-bars">
              {d.channels.map((c) => (
                <li key={c.channel}>
                  <a href="/inbox" title={c.fromAd ? `${c.fromAd} from an ad` : undefined}>
                    <span className="dash-bar-label">{channelWord(c.channel)}</span>
                    <span className="dash-bar-track">
                      <span style={{ width: `${(c.chats / chanMax) * 100}%`, background: CHANNEL_TONE[c.channel] ?? "#1C9EEB" }} />
                    </span>
                    <b>{c.chats}</b>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <Empty icon="💬" title={`No chats in the last ${d.days} days`}>
              <a href="/deck/channels">Check the channels</a>
            </Empty>
          )}
        </section>

        <section className="dash-card">
          <CardHead
            title="When customers write"
            sub={peak >= 0 ? `Busiest around ${hh(peak)}` : `Last ${d.days} days`}
            about="Messages customers sent in the period, by hour of the day on the business's clock."
          />
          {hourTotal > 0 ? (
            <>
              <div className="dash-hours" role="img" aria-label={`Messages by hour, busiest around ${hh(peak)}`}>
                {d.hours.map((n, h) => (
                  <span key={h} className={h === peak ? "peak" : undefined} style={{ height: `${(n / hourMax) * 100}%` }} title={`${hh(h)}: ${plural(n, "message", "messages")}`} />
                ))}
              </div>
              <div className="dash-hours-axis" aria-hidden="true">
                <span>00</span>
                <span>06</span>
                <span>12</span>
                <span>18</span>
                <span>23</span>
              </div>
            </>
          ) : (
            <Empty icon="🕑" title={`No messages in the last ${d.days} days`} />
          )}
        </section>
      </div>

      {/* ---- tasks due · team ---- */}
      <div className="dash-grid-2">
        <section className="dash-card">
          <CardHead title="Tasks due" sub="Past due, then the next 7 days" about="Open tasks whose time has passed or falls in the next 7 days." />
          {d.due.length ? (
            <ul className="dash-agenda">
              {d.due.map((t) => (
                <li key={t.id}>
                  <time>{dayClock(t.dueAt)}</time>
                  <span>
                    <strong dir="auto">{t.title}</strong>
                    <small dir="auto">{[t.client, t.who].filter(Boolean).join(" · ") || "No customer"}</small>
                  </span>
                  <span className={`dash-tag ${t.overdue ? "late" : "soon"}`}>{t.overdue ? "Past due" : "Due"}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty icon="✓" title="No tasks due this week">
              <a href="/deck/tasks">Open tasks</a>
            </Empty>
          )}
        </section>

        {team ? (
          <section className="dash-card">
            <CardHead title="Team replies" sub={`Last ${d.days} days`} about="Replies each person sent, their average wait for a waiting customer, and how many were within the target." />
            <ul className="dash-people">
              {d.team.map((x) => (
                <li key={x.id ?? x.name}>
                  <Avatar name={x.name} size={30} />
                  <span className="dash-person-main">
                    <strong>{x.name}</strong>
                    <small>{x.averageSeconds != null ? `Avg. reply ${duration(x.averageSeconds)}` : "No waiting customer answered"}</small>
                  </span>
                  <span className="dash-person-num">
                    <b>{x.repliesSent}</b>
                    <small>replies</small>
                  </span>
                  <span className="dash-person-num">
                    <b>{x.responses ? `${Math.round((x.withinTarget / x.responses) * 100)}%` : "–"}</b>
                    <small>in time</small>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <section className="dash-card">
            <CardHead title={d.month.monthName} sub={plural(d.month.daysLeft, "day left", "days left")} about="This month so far." />
            <dl className="dash-stats">
              <div>
                <dt>New chats</dt>
                <dd>{d.month.chats}</dd>
              </div>
              <div>
                <dt>New customers</dt>
                <dd>{d.month.customers}</dd>
              </div>
              <div>
                <dt>Appointments</dt>
                <dd>{d.month.booked}</dd>
              </div>
              <div>
                <dt>Open chats</dt>
                <dd>{d.openChats}</dd>
              </div>
            </dl>
          </section>
        )}
      </div>

      {/* ---- live activity ---- */}
      <section className="dash-card dash-live">
        <CardHead title="Live activity" about="New chats, appointments booked, tasks done and chats closed in the last 7 days, newest first.">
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
          <Empty icon="〰" title="Nothing in the last 7 days">
            New chats, appointments and finished tasks show here as they happen.
          </Empty>
        )}
      </section>

      {/* ---- funnel · month ---- */}
      <div className="dash-grid-2">
        <section className="dash-card">
          <CardHead title="Funnel" sub={`Chats started in the last ${d.days} days`} about="How far the period's new chats have gone: answered by a person, booked, became a customer." />
          <ul className="dash-funnel">
            {d.funnel.map((f) => (
              <li key={f.step}>
                <span>{FUNNEL_WORDS[f.step]}</span>
                <span className="dash-funnel-bar">
                  <span style={{ width: `${(f.chats / funnelMax) * 100}%` }} />
                </span>
                <b>{f.chats}</b>
              </li>
            ))}
          </ul>
          {d.funnel[0]?.chats ? (
            <p className="dash-small">{Math.round(((d.funnel[1]?.chats ?? 0) / d.funnel[0].chats) * 100)}% of new chats answered by a person</p>
          ) : null}
        </section>

        <section className="dash-card">
          <CardHead title={`This month: ${d.month.monthName}`} sub={plural(d.month.daysLeft, "day left", "days left")} about="This month so far." />
          <strong className="dash-big">{count(d.month.chats)}</strong>
          <p className="dash-card-sub">new chats</p>
          <dl className="dash-pairs">
            <div>
              <dt>New customers</dt>
              <dd>{d.month.customers}</dd>
            </div>
            <div>
              <dt>Appointments</dt>
              <dd>{d.month.booked}</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}

// ---- the loader --------------------------------------------------------------------------------

export function ChatDashboard({ slug }: { slug: BusinessSlug }) {
  const [days, setDays] = useState<DashPeriod>(30);
  const [data, setData] = useState<Dashboard | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(
    (period: DashPeriod) => {
      setBusy(true);
      return getChatDashboard(slug, period)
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
      <ChatDashboardView
        data={data}
        now={now}
        refreshing={busy}
        onPeriod={setDays}
        onRefresh={() => void load(days)}
        autoRefresh={auto}
        onAutoRefresh={setAuto}
      />
    </>
  );
}
