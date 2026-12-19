import {
  LEAD_FINISHED,
  LEAD_STATUSES,
  activityBucket,
  coolsToday,
  leadStatus,
  type DashActivity,
  type DashAgendaItem,
  type DashFigure,
  type DashLead,
  type DashPeriod,
  type DashPerson,
  type LeadGoals,
  type LeadStatusKey,
  type LeadTemperature,
  type RemDashboard,
} from "@nexus/shared";
import { getPool, withTenant } from "./client.js";
import { calendarEntries } from "./calendar.js";
import { listAttention } from "./attention.js";
import { getStaffResponseTimes } from "./response-times.js";
import { getInboxSettings } from "./inbox.js";
import type { Viewer } from "./workflow-board.js";

/**
 * REM's dashboard for Nexus (17 Dec 2026). One call builds every card, scoped
 * like Leads: an admin (or business admin) sees the whole business, a team
 * leader their team, everyone else their own leads. Reads run one after another
 * inside one tenant transaction. Audit: docs/superpowers/specs/2026-12-17-rem-dashboard-audit.md
 */

const FINISHED = [...LEAD_FINISHED];
/** A lead's own amount, else its listing's price (the same rule as Leads). */
const AMOUNT = `case when l.amount_set then l.amount_aed else coalesce(l.amount_aed, u.price_aed) end`;
/** The last thing that happened to a lead. */
const LAST = `greatest(l.status_changed_at, coalesce(l.contacted_at, l.created_at), l.created_at)`;
/**
 * Leads the viewer may see: $2 sees all, $3 the viewer, $4 their team. Live leads
 * only: the past Bayut leads (Data leads, migration 135) stay off the dashboard,
 * as they stay off Live leads (audit 19 Dec 2026).
 */
const SEES = `(not l.from_history and ($2::boolean or l.assigned_employee_id = $3::uuid or l.assigned_employee_id = any($4::uuid[])))`;

const num = (v: unknown) => (v == null ? 0 : Number(v));

export async function leadGoals(organizationId: string): Promise<LeadGoals> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(`select new_leads, closed_leads, deal_value_aed from lead_goals where organization_id = $1`, [organizationId]);
    const r = rows[0];
    return {
      newLeads: r?.new_leads ?? null,
      closedLeads: r?.closed_leads ?? null,
      dealValueAed: r?.deal_value_aed == null ? null : Number(r.deal_value_aed),
    };
  });
}

export async function saveLeadGoals(organizationId: string, goals: LeadGoals): Promise<LeadGoals> {
  return withTenant(organizationId, async () => {
    await getPool().query(
      `insert into lead_goals (organization_id, new_leads, closed_leads, deal_value_aed, updated_at)
       values ($1, $2, $3, $4, now())
       on conflict (organization_id) do update
         set new_leads = excluded.new_leads, closed_leads = excluded.closed_leads,
             deal_value_aed = excluded.deal_value_aed, updated_at = now()`,
      [organizationId, goals.newLeads, goals.closedLeads, goals.dealValueAed]
    );
    return leadGoals(organizationId);
  });
}

export async function remDashboard(organizationId: string, viewer: Viewer, days: DashPeriod, now: Date = new Date()): Promise<RemDashboard> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const team = viewer.team ?? [];
    const scope: RemDashboard["scope"] = viewer.seesAll ? "business" : team.length > 0 ? "team" : "mine";
    const args = [organizationId, viewer.seesAll, viewer.employeeId, team];
    const nowIso = now.toISOString();

    // ---- the clock: the business's day and month ------------------------------------------
    const clock = (
      await pool.query(
        `with o as (select coalesce(nullif(timezone, ''), 'Asia/Dubai') as tz from organizations where id = $1)
         select o.tz,
                (date_trunc('day', $2::timestamptz at time zone o.tz) at time zone o.tz) as day_start,
                (date_trunc('month', $2::timestamptz at time zone o.tz) at time zone o.tz) as month_start,
                extract(day from (date_trunc('month', $2::timestamptz at time zone o.tz) + interval '1 month - 1 day'))::int
                  - extract(day from ($2::timestamptz at time zone o.tz))::int as days_left,
                to_char($2::timestamptz at time zone o.tz, 'FMMonth') as month_name
           from o`,
        [organizationId, nowIso]
      )
    ).rows[0] ?? { tz: "Asia/Dubai", day_start: nowIso, month_start: nowIso, days_left: 0, month_name: "" };
    const tz: string = clock.tz;
    const dayStart = new Date(clock.day_start);
    const dayEnd = new Date(dayStart.getTime() + 24 * 3600e3);

    // ---- who is looking ----------------------------------------------------------------
    const me = viewer.employeeId
      ? (await pool.query(`select full_name from employees where id = $1 and organization_id = $2`, [viewer.employeeId, organizationId])).rows[0]
      : null;
    const firstName = me?.full_name ? String(me.full_name).trim().split(/\s+/)[0] : null;

    // ---- figures: now and the period before, one point per day ----------------------------
    const series = await pool.query(
      `with o as (select $6::text as tz),
            d as (select generate_series((($5::timestamptz at time zone (select tz from o))::date - ($7::int - 1)),
                                         ($5::timestamptz at time zone (select tz from o))::date, interval '1 day')::date as day)
       select d.day,
              (select count(*)::int from captured_leads l
                 where l.organization_id = $1 and ${SEES} and (l.created_at at time zone (select tz from o))::date = d.day) as new_leads,
              (select count(*)::int from captured_leads l
                 where l.organization_id = $1 and ${SEES} and l.status = 'sale_closed'
                   and (l.status_changed_at at time zone (select tz from o))::date = d.day) as won,
              (select coalesce(sum(${AMOUNT}), 0) from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
                 where l.organization_id = $1 and ${SEES} and l.status = 'sale_closed'
                   and (l.status_changed_at at time zone (select tz from o))::date = d.day) as won_aed,
              (select count(*)::int from captured_leads l
                 where l.organization_id = $1 and ${SEES}
                   -- Open at the end of that day: still open, or finished only after it (audit 19 Dec 2026).
                   and (l.status <> all($8::text[]) or (l.status_changed_at at time zone (select tz from o))::date > d.day)
                   and (l.created_at at time zone (select tz from o))::date <= d.day) as active,
              (select coalesce(sum(${AMOUNT}), 0) from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
                 where l.organization_id = $1 and ${SEES}
                   -- Open at the end of that day: still open, or finished only after it (audit 19 Dec 2026).
                   and (l.status <> all($8::text[]) or (l.status_changed_at at time zone (select tz from o))::date > d.day)
                   and (l.created_at at time zone (select tz from o))::date <= d.day) as pipeline
         from d order by d.day`,
      [...args, nowIso, tz, days, FINISHED]
    );
    const totals = (
      await pool.query(
        `select
           count(*) filter (where l.status <> all($6::text[]))::int as active,
           coalesce(sum(${AMOUNT}) filter (where l.status <> all($6::text[])), 0) as pipeline,
           count(*) filter (where l.created_at > $5::timestamptz - ($7::int * interval '1 day'))::int as new_now,
           count(*) filter (where l.created_at <= $5::timestamptz - ($7::int * interval '1 day')
                              and l.created_at > $5::timestamptz - ($7::int * 2 * interval '1 day'))::int as new_before,
           count(*) filter (where l.status = 'sale_closed' and l.status_changed_at > $5::timestamptz - ($7::int * interval '1 day'))::int as won_now,
           count(*) filter (where l.status = 'sale_closed' and l.status_changed_at <= $5::timestamptz - ($7::int * interval '1 day')
                              and l.status_changed_at > $5::timestamptz - ($7::int * 2 * interval '1 day'))::int as won_before,
           coalesce(sum(${AMOUNT}) filter (where l.status = 'sale_closed' and l.status_changed_at > $5::timestamptz - ($7::int * interval '1 day')), 0) as rev_now,
           coalesce(sum(${AMOUNT}) filter (where l.status = 'sale_closed' and l.status_changed_at <= $5::timestamptz - ($7::int * interval '1 day')
                              and l.status_changed_at > $5::timestamptz - ($7::int * 2 * interval '1 day')), 0) as rev_before,
           count(*) filter (where l.status = 'uncontacted' and not l.from_history)::int as uncontacted,
           coalesce(sum(${AMOUNT}) filter (where l.status in ('negotiating', 'qualified')), 0) as pending_aed
         from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
        where l.organization_id = $1 and ${SEES}`,
        [...args, nowIso, FINISHED, days]
      )
    ).rows[0];

    // Reply times: the business's (or the person's) replies to waiting customers.
    const targetMinutes = (await getInboxSettings(organizationId)).slaMinutes;
    const times = await getStaffResponseTimes(organizationId, days, targetMinutes);
    // A preview (no staff record) is nobody: never the "not attributed" bucket (audit 19 Dec 2026, C7).
    const inScope = (staffId: string | null) =>
      viewer.seesAll || (staffId != null && (staffId === viewer.employeeId || team.includes(staffId)));
    const timed = times.filter((t) => inScope(t.staffId) && t.responses > 0 && t.averageSeconds != null);
    const responses = timed.reduce((a, t) => a + t.responses, 0);
    const avgSeconds = responses > 0 ? Math.round(timed.reduce((a, t) => a + (t.averageSeconds ?? 0) * t.responses, 0) / responses) : null;
    const onTime = responses > 0 ? Math.round((timed.reduce((a, t) => a + t.withinTarget, 0) / responses) * 100) : null;

    // Nobody's in a preview, and counted in full rather than from the first 200 (audit 19 Dec 2026, C7 and C9).
    const attention = viewer.seesAll || viewer.employeeId ? await listAttention(organizationId, viewer.seesAll ? null : viewer.employeeId) : null;
    const waitingCount = (attention?.kinds.waiting ?? 0) + (attention?.kinds.new_customer ?? 0);
    const longWaiting = attention?.longWaiting ?? 0;

    const col = (k: string) => series.rows.map((r) => num(r[k]));
    const figures: DashFigure[] = [
      { key: "active", value: totals.active, prior: null, spark: col("active") },
      { key: "pipeline", value: num(totals.pipeline), prior: null, spark: col("pipeline") },
      { key: "new", value: totals.new_now, prior: totals.new_before, spark: col("new_leads") },
      { key: "response", value: avgSeconds, prior: null, spark: [] },
      { key: "won", value: totals.won_now, prior: totals.won_before, spark: col("won") },
      { key: "revenue", value: num(totals.rev_now), prior: num(totals.rev_before), spark: col("won_aed") },
      { key: "waiting", value: waitingCount, prior: null, spark: [] },
    ];

    // ---- tasks due and late ----------------------------------------------------------------
    const tasks = (
      await pool.query(
        `select count(*) filter (where t.due_at < $5::timestamptz)::int as overdue,
                count(*) filter (where t.due_at >= $6::timestamptz and t.due_at < $7::timestamptz)::int as today
           from tasks t
          where t.organization_id = $1 and t.status = 'open' and t.due_at is not null
            and ($2::boolean or t.employee_id = $3::uuid or $3::uuid = any(t.helper_employee_ids) or t.employee_id = any($4::uuid[]))`,
        [...args, nowIso, dayStart.toISOString(), dayEnd.toISOString()]
      )
    ).rows[0];

    // ---- today's agenda --------------------------------------------------------------------
    const cal = await calendarEntries(organizationId, viewer, dayStart.toISOString(), dayEnd.toISOString());
    const agenda: DashAgendaItem[] = cal.entries.slice(0, 12).map((e) => ({
      id: e.id,
      kind: e.kind === "task" ? "task" : "booking",
      title: e.title,
      start: e.start,
      end: e.end,
      who: e.contactName ?? e.people[0] ?? null,
      done: e.status === "done" || e.status === "completed",
    }));

    // ---- the pipeline by status, and the goals ------------------------------------------------
    const byStatus = await pool.query(
      `select l.status, count(*)::int as leads, coalesce(sum(${AMOUNT}), 0) as amount
         from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
        where l.organization_id = $1 and ${SEES}
        group by l.status`,
      args
    );
    const found = new Map(byStatus.rows.map((r) => [r.status as string, r]));
    const pipeline = LEAD_STATUSES.map((s) => ({ status: s.key, leads: found.get(s.key)?.leads ?? 0, amountAed: num(found.get(s.key)?.amount) }));
    const goals = await leadGoals(organizationId);
    const month = (
      await pool.query(
        `select count(*) filter (where l.created_at >= $5::timestamptz)::int as new_leads,
                count(*) filter (where l.status = 'sale_closed' and l.status_changed_at >= $5::timestamptz)::int as closed,
                coalesce(sum(${AMOUNT}) filter (where l.status = 'sale_closed' and l.status_changed_at >= $5::timestamptz), 0) as value
           from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
          where l.organization_id = $1 and ${SEES}`,
        [...args, new Date(clock.month_start).toISOString()]
      )
    ).rows[0];

    // ---- the hot / warm / cold queue -------------------------------------------------------
    const active = await pool.query(
      `select l.id, l.name, l.status, l.temperature, e.full_name as agent, ${AMOUNT} as amount, ${LAST} as last_at
         from captured_leads l
         left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
         left join employees e on e.id = l.assigned_employee_id
        where l.organization_id = $1 and ${SEES} and l.status <> all($5::text[])
        order by ${LAST} desc
        limit 3000`,
      [...args, FINISHED]
    );
    const queue: RemDashboard["queue"] = { hot: [], warm: [], cold: [], counts: { hot: 0, warm: 0, cold: 0 } };
    const cooling: DashLead[] = [];
    for (const r of active.rows) {
      const lead: DashLead = {
        id: String(r.id),
        name: r.name,
        status: leadStatus(r.status).key,
        temperature: (r.temperature as LeadTemperature | null) ?? null,
        agent: r.agent ?? null,
        amountAed: r.amount == null ? null : Number(r.amount),
        lastActivityAt: new Date(r.last_at).toISOString(),
      };
      const b = activityBucket(lead.lastActivityAt, now);
      queue.counts[b] += 1;
      if (queue[b].length < 6) queue[b].push(lead);
      if (coolsToday(lead.lastActivityAt, now) && cooling.length < 8) cooling.push(lead);
    }

    // ---- the people in scope ----------------------------------------------------------------
    let people: DashPerson[] = [];
    if (scope !== "mine") {
      const ppl = await pool.query(
        `select e.id, e.full_name,
                (select count(*)::int from captured_leads l where l.organization_id = $1 and l.assigned_employee_id = e.id
                    and l.status_changed_at > $5::timestamptz - interval '7 days') as moved,
                (select count(*)::int from captured_leads l where l.organization_id = $1 and l.assigned_employee_id = e.id
                    and l.status = 'sale_closed' and l.status_changed_at > $5::timestamptz - ($6::int * interval '1 day')) as won,
                (select coalesce(sum(${AMOUNT}), 0) from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
                  where l.organization_id = $1 and l.assigned_employee_id = e.id
                    and l.status = 'sale_closed' and l.status_changed_at > $5::timestamptz - ($6::int * interval '1 day')) as won_aed,
                greatest(
                  -- A person's reply: typed in the inbox (sender_id) or from their own phone (employee_id),
                  -- in the business that served the chat. Never the AI's, which carries the chat's employee.
                  (select max(m.created_at) from messages m where m.serving_organization_id = $1
                      and m.sender_type = 'human_agent' and coalesce(m.employee_id::text, m.sender_id) = e.id::text
                      and m.direction = 'outbound' and m.created_at > $5::timestamptz - interval '30 days'),
                  (select max(t.completed_at) from tasks t where t.organization_id = $1 and t.completed_by = e.id),
                  (select max(l.status_changed_at) from captured_leads l where l.organization_id = $1 and l.assigned_employee_id = e.id
                      and l.status_changed_at > l.created_at + interval '1 minute')
                ) as last_active
           from employees e
          where e.organization_id = $1 and e.is_active
            and ($2::boolean or e.id = $3::uuid or e.id = any($4::uuid[]))
          order by e.full_name`,
        [...args, nowIso, days]
      );
      people = ppl.rows.map((r) => ({
        id: String(r.id),
        name: r.full_name,
        moved: r.moved,
        won: r.won,
        wonAed: num(r.won_aed),
        lastActiveAt: r.last_active ? new Date(r.last_active).toISOString() : null,
      }));
    }

    // ---- latest activity (7 days) ------------------------------------------------------------
    const feed = await pool.query(
      `(select 'new_lead' as kind, l.created_at as at, l.name as title, l.source as detail, e.full_name as who
          from captured_leads l left join employees e on e.id = l.assigned_employee_id
         where l.organization_id = $1 and ${SEES} and l.created_at > $5::timestamptz - interval '7 days')
       union all
       (select 'status', l.status_changed_at, l.name, l.status, e.full_name
          from captured_leads l left join employees e on e.id = l.assigned_employee_id
         where l.organization_id = $1 and ${SEES} and l.status_changed_at > $5::timestamptz - interval '7 days'
           and l.status_changed_at > l.created_at + interval '1 minute')
       union all
       (select 'task_done', t.completed_at, t.title, null, e.full_name
          from tasks t left join employees e on e.id = t.completed_by
         where t.organization_id = $1 and t.status = 'done' and t.completed_at > $5::timestamptz - interval '7 days'
           and ($2::boolean or t.employee_id = $3::uuid or t.completed_by = $3::uuid or t.employee_id = any($4::uuid[])))
       union all
       (select 'meeting', b.created_at, coalesce(c.display_name, 'Appointment'), b.status, e.full_name
          from bookings b left join employees e on e.id = b.employee_id left join contacts c on c.id = b.contact_id
         where b.organization_id = $1 and b.created_at > $5::timestamptz - interval '7 days'
           and ($2::boolean or b.employee_id = $3::uuid or b.employee_id = any($4::uuid[])))
       union all
       (select 'call', cl.occurred_at, coalesce(c.display_name, 'A call'), cl.outcome, cl.logged_by
          from call_logs cl left join contacts c on c.id = cl.contact_id
         where cl.organization_id = $1 and $2::boolean and cl.occurred_at > $5::timestamptz - interval '7 days')
       order by at desc
       limit 40`,
      [...args, nowIso]
    );
    const activity: DashActivity[] = feed.rows.map((r) => ({
      kind: r.kind,
      at: new Date(r.at).toISOString(),
      title: r.title ?? "",
      detail: r.kind === "status" ? leadStatus(r.detail).label : (r.detail ?? null),
      who: r.who ?? null,
    }));

    // ---- funnel and sources for leads that came in this period ---------------------------------
    const cohort = await pool.query(
      `select l.source, l.status, ${AMOUNT} as amount
         from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
        where l.organization_id = $1 and ${SEES} and l.created_at > $5::timestamptz - ($6::int * interval '1 day')`,
      [...args, nowIso, days]
    );
    const INTERESTED = new Set<LeadStatusKey>(["interested", "call_booked", "meeting_planned", "follow_up_done", "negotiating", "qualified", "sale_closed"]);
    const NEGOTIATING = new Set<LeadStatusKey>(["negotiating", "qualified", "sale_closed"]);
    const statuses = cohort.rows.map((r) => leadStatus(r.status).key);
    const funnel: RemDashboard["funnel"] = [
      { step: "new", leads: statuses.length },
      { step: "contacted", leads: statuses.filter((s) => s !== "uncontacted").length },
      { step: "interested", leads: statuses.filter((s) => INTERESTED.has(s)).length },
      { step: "negotiating", leads: statuses.filter((s) => NEGOTIATING.has(s)).length },
      { step: "won", leads: statuses.filter((s) => s === "sale_closed").length },
    ];
    const bySource = new Map<string, { source: string; leads: number; won: number; wonAed: number }>();
    for (const r of cohort.rows) {
      const s = bySource.get(r.source) ?? { source: r.source, leads: 0, won: 0, wonAed: 0 };
      s.leads += 1;
      if (r.status === "sale_closed") {
        s.won += 1;
        s.wonAed += num(r.amount);
      }
      bySource.set(r.source, s);
    }
    const sources = [...bySource.values()].sort((a, b) => b.leads - a.leads || a.source.localeCompare(b.source)).slice(0, 8);

    // ---- coaching: replies, streak, viewings ------------------------------------------------
    const mine = viewer.seesAll ? null : viewer.employeeId;
    const replyDays = await pool.query(
      `select distinct to_char((m.created_at at time zone $3)::date, 'YYYY-MM-DD') as day
         from messages m
        where m.serving_organization_id = $1 and m.direction = 'outbound' and m.sender_type = 'human_agent'
          and coalesce(m.employee_id::text, m.sender_id) is not null
          and ($2::uuid is null or coalesce(m.employee_id::text, m.sender_id) = $2::text)
          and m.created_at > $4::timestamptz - interval '60 days'`,
      [organizationId, mine, tz, nowIso]
    );
    // The day as text from the database: a Date would be read in the server's own zone and shift a day.
    const daysWithReplies = new Set(replyDays.rows.map((r) => String(r.day)));
    let streakDays = 0;
    const todayLocal = new Date(dayStart.getTime() + 12 * 3600e3);
    for (let i = 0; i < 60; i++) {
      const d = new Date(todayLocal.getTime() - i * 24 * 3600e3);
      const key = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
      if (!daysWithReplies.has(key)) break;
      streakDays += 1;
    }
    const replies = (
      await pool.query(
        `select count(*)::int as n from messages m
          where m.serving_organization_id = $1 and m.direction = 'outbound' and m.sender_type = 'human_agent'
            and coalesce(m.employee_id::text, m.sender_id) is not null
            and ($2::uuid is null or coalesce(m.employee_id::text, m.sender_id) = $2::text) and m.created_at > $3::timestamptz - interval '7 days'`,
        [organizationId, mine, nowIso]
      )
    ).rows[0];
    const viewings = (
      await pool.query(
        `select count(*)::int as n from bookings b
          where b.organization_id = $1 and b.starts_at > $5::timestamptz - interval '28 days' and b.starts_at <= $5::timestamptz
            and b.status <> 'cancelled'
            and ($2::boolean or b.employee_id = $3::uuid or b.employee_id = any($4::uuid[]))`,
        [...args, nowIso]
      )
    ).rows[0];

    // ---- revenue trajectory: closed sales per week, 12 weeks --------------------------------
    const weeks = await pool.query(
      `with w as (select generate_series(date_trunc('week', $5::timestamptz at time zone $6) - interval '11 weeks',
                                         date_trunc('week', $5::timestamptz at time zone $6), interval '1 week') as wk)
       select to_char(w.wk, 'YYYY-MM-DD') as week_start,
              (select coalesce(sum(${AMOUNT}), 0) from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
                where l.organization_id = $1 and ${SEES} and l.status = 'sale_closed'
                  and (l.status_changed_at at time zone $6) >= w.wk and (l.status_changed_at at time zone $6) < w.wk + interval '1 week') as won
         from w order by w.wk`,
      [...args, nowIso, tz]
    );

    // ---- listings spotlight ----------------------------------------------------------------
    const spot = await pool.query(
      `select u.id, coalesce(nullif(u.title, ''), u.reference) as title, u.price_aed,
              count(l.id)::int as leads, count(l.id) filter (where l.temperature = 'hot')::int as hot
         from captured_leads l join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
        where l.organization_id = $1 and ${SEES}
        group by u.id, u.title, u.reference, u.price_aed
        order by count(l.id) desc, title
        limit 6`,
      args
    );

    return {
      generatedAt: nowIso,
      timezone: tz,
      days,
      scope,
      firstName,
      pending: { uncontacted: totals.uncontacted, overdueTasks: tasks.overdue, dueToday: tasks.today, waiting: waitingCount, cooling: cooling.length },
      figures,
      agenda,
      pipeline,
      goals,
      month: { newLeads: month.new_leads, closedLeads: month.closed, dealValueAed: num(month.value), daysLeft: num(clock.days_left), monthName: clock.month_name },
      queue,
      people,
      activity,
      won: { monthAed: num(month.value), monthDeals: month.closed, pendingAed: num(totals.pending_aed), forecastAed: num(month.value) + num(totals.pending_aed) },
      funnel,
      coaching: {
        streakDays,
        onTimePct: onTime,
        viewingsPerWeek: Math.round((viewings.n / 4) * 10) / 10,
        repliesThisWeek: replies.n,
        targetMinutes,
      },
      trajectory: weeks.rows.map((r) => ({ weekStart: r.week_start, wonAed: num(r.won) })),
      sources,
      risks: { cooling, overdueTasks: tasks.overdue, longWaiting },
      spotlight: spot.rows.map((r) => ({ unitId: String(r.id), title: r.title, priceAed: r.price_aed == null ? null : Number(r.price_aed), leads: r.leads, hot: r.hot })),
    };
  });
}
