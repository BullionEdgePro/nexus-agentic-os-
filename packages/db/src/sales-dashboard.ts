import {
  CLOSE_CHANCE,
  FORECAST_FRESH_DAYS,
  LEAD_FINISHED,
  LEAD_FUNNEL,
  PACE_DAYS,
  expectedDeals,
  forecastLeads,
  type AgentForecast,
  type LeadOrigin,
  type LeadStatusKey,
  type SalesDashboard,
} from "@nexus/shared";
import { getPool, withTenant } from "./client.js";
import { listAttention } from "./attention.js";
import { LEAD_AMOUNT, LEAD_ORIGIN } from "./lead-capture.js";
import { LIVE_ON_A_PORTAL, SEES_LISTING } from "./live-listings.js";
import { leadGoals } from "./rem-dashboard.js";
import type { Viewer } from "./workflow-board.js";

/**
 * The simple dashboard's figures (26 Dec 2026): active listings, leads and
 * their forecast, closed and expected deals, and each agent's own. An admin
 * sees the business, a leader their team, everyone else only what is theirs.
 */

const FINISHED = [...LEAD_FINISHED];
const DAY = 24 * 3600e3;
/** Leads this viewer holds, their team's, or all of them: $2 sees all, $3 the viewer, $4 the team. */
const HELD = `(l.organization_id = $1 and ($2::boolean or l.assigned_employee_id = $3::uuid or l.assigned_employee_id = any($4::uuid[])))`;
/** SQL: a lead's chance to close, nothing once it has gone quiet for FORECAST_FRESH_DAYS. */
const CHANCE = `(case when greatest(l.status_changed_at, l.created_at) < now() - interval '${FORECAST_FRESH_DAYS} days' then 0
  else case l.status ${Object.entries(CLOSE_CHANCE).map(([k, v]) => `when '${k}' then ${v}`).join(" ")} else 0 end end)`;

const n = (v: unknown) => Number(v ?? 0);

export async function salesDashboard(organizationId: string, viewer: Viewer, now: Date = new Date()): Promise<SalesDashboard> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const team = viewer.team ?? [];
    const args = [organizationId, viewer.seesAll, viewer.employeeId, team];
    const at = now.toISOString();

    const clock = (
      await pool.query(
        `with o as (select coalesce(nullif(timezone, ''), 'Asia/Dubai') as tz from organizations where id = $1),
              t as (select o.tz, ($2::timestamptz at time zone o.tz) as here from o)
         select tz, to_char(here, 'FMMonth') as month, extract(day from here)::int as day,
                extract(day from date_trunc('month', here) + interval '1 month - 1 day')::int as days,
                date_trunc('day', here) at time zone tz as day_start,
                date_trunc('month', here) at time zone tz as month_start,
                (date_trunc('month', here) - interval '1 month') at time zone tz as last_month_start,
                least(date_trunc('month', here), here - interval '1 month') at time zone tz as last_month_same,
                date_trunc('week', here) at time zone tz as week_start
           from t`,
        [organizationId, at]
      )
    ).rows[0];
    const dayStart = new Date(clock.day_start);
    const dayEnd = new Date(dayStart.getTime() + DAY);
    const left = clock.days - clock.day;

    const name = viewer.employeeId
      ? (await pool.query(`select full_name from employees where organization_id = $1 and id = $2`, [organizationId, viewer.employeeId])).rows[0]?.full_name
      : null;

    // ---- listings ------------------------------------------------------------------------------
    const listings = (
      await pool.query(
        `select count(*) filter (where x.live)::int as live,
                count(*) filter (where x.live and x.purpose = 'sale')::int as sale,
                count(*) filter (where x.live and x.purpose = 'rent')::int as rent,
                count(*) filter (where x.live and x.bayut)::int as bayut,
                count(*) filter (where x.live and x.dubizzle)::int as dubizzle,
                count(*) filter (where not x.live)::int as not_live,
                coalesce(sum(x.price_aed) filter (where x.live and x.purpose = 'sale'), 0) as sale_aed
           from (select u.purpose, u.price_aed, ${LIVE_ON_A_PORTAL} as live,
                        case when u.bayut_import is not null then u.bayut_import -> 'portals' ->> 'bayut' = 'active'
                             else exists (select 1 from unit_portals up where up.unit_id = u.id and up.portal = 'bayut' and up.remote_state = 'live') end as bayut,
                        case when u.bayut_import is not null then u.bayut_import -> 'portals' ->> 'dubizzle' = 'active'
                             else exists (select 1 from unit_portals up where up.unit_id = u.id and up.portal = 'dubizzle' and up.remote_state = 'live') end as dubizzle
                   from property_units u
                  where u.organization_id = $1 and u.closed_at is null and ${SEES_LISTING}) x`,
        args
      )
    ).rows[0];

    // ---- leads -----------------------------------------------------------------------------------
    // Counted by the day each came in, past enquiries too, so the pace is the real one.
    const leads = (
      await pool.query(
        `select count(*) filter (where l.status <> all($5::text[]) and not (l.from_history and l.status = 'uncontacted'))::int as open,
                count(*) filter (where l.created_at >= $6)::int as today,
                count(*) filter (where l.created_at >= $7)::int as month,
                count(*) filter (where l.created_at >= $8 and l.created_at < $9)::int as last_same,
                count(*) filter (where l.created_at >= $6::timestamptz - interval '${PACE_DAYS} days' and l.created_at < $6)::int as pace,
                count(*) filter (where l.assigned_employee_id is null and not l.from_history and l.status <> all($5::text[]))::int as unheld,
                count(*) filter (where l.status = 'uncontacted' and not l.from_history)::int as new_leads,
                count(*) filter (where l.status <> all($5::text[]) and l.follow_up_at >= $6 and l.follow_up_at < $10)::int as follow_ups,
                count(*) filter (where l.status <> all($5::text[]) and l.follow_up_at < $6)::int as overdue
           from captured_leads l where ${HELD}`,
        [...args, FINISHED, clock.day_start, clock.month_start, clock.last_month_start, clock.last_month_same, dayEnd]
      )
    ).rows[0];

    const byStatus = await pool.query(
      `select l.status, count(*)::int as leads, coalesce(sum(${LEAD_AMOUNT}), 0) as aed,
              count(*) filter (where l.status = 'sale_closed' and l.status_changed_at >= $5)::int as closed_month,
              coalesce(sum(${LEAD_AMOUNT}) filter (where l.status = 'sale_closed' and l.status_changed_at >= $5), 0) as closed_aed,
              count(*) filter (where ${CHANCE} > 0)::int as fresh,
              coalesce(sum(${LEAD_AMOUNT} * ${CHANCE}), 0) as expected_aed
         from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
        where ${HELD} and not (l.from_history and l.status = 'uncontacted')
        group by l.status`,
      [...args, clock.month_start]
    );
    const at_ = new Map(byStatus.rows.map((r) => [r.status as string, r]));
    const fresh = Object.fromEntries(byStatus.rows.map((r) => [r.status, r.fresh])) as Partial<Record<LeadStatusKey, number>>;

    const sources = await pool.query(
      `select ${LEAD_ORIGIN} as origin, count(*)::int as leads
         from captured_leads l join lead_forms f on f.id = l.form_id
        where ${HELD} and l.created_at >= $5 group by 1 order by 2 desc`,
      [...args, clock.month_start]
    );

    // ---- eight weeks back, this one, and three to come ---------------------------------------------
    const weekly = await pool.query(
      `select to_char(w.start at time zone $5, 'YYYY-MM-DD') as start,
              (select count(*)::int from captured_leads l where ${HELD} and l.created_at >= w.start and l.created_at < w.start + interval '7 days') as leads
         from (select ($6::timestamptz at time zone $5 - make_interval(weeks => g)) at time zone $5 as start from generate_series(0, 8) g) w
        order by w.start`,
      [...args, clock.tz, clock.week_start]
    );
    const forecast = forecastLeads(leads.month, leads.pace, left);
    const paceDay = leads.pace / PACE_DAYS;
    const weekStart = new Date(clock.week_start);
    const daysOfWeekLeft = Math.max(0, Math.round((weekStart.getTime() + 7 * DAY - dayEnd.getTime()) / DAY));
    const weeks: SalesDashboard["weeks"] = weekly.rows.map((r, i) =>
      i === weekly.rows.length - 1
        ? { start: r.start, leads: r.leads, expected: Math.round(r.leads + paceDay * daysOfWeekLeft), kind: "now" as const }
        : { start: r.start, leads: r.leads, expected: null, kind: "past" as const }
    );
    const thisWeek = new Date(`${weekly.rows[weekly.rows.length - 1].start}T00:00:00Z`);
    for (let i = 1; i <= 3; i += 1) {
      weeks.push({ start: new Date(thisWeek.getTime() + i * 7 * DAY).toISOString().slice(0, 10), leads: 0, expected: Math.round(paceDay * 7), kind: "next" });
    }

    // ---- each agent ---------------------------------------------------------------------------------
    const people = await pool.query(
      `select e.id, e.full_name as name,
              (select count(*)::int from property_units u where u.organization_id = $1 and u.closed_at is null and u.agent_employee_id = e.id and ${LIVE_ON_A_PORTAL}) as listings,
              x.*
         from employees e
         left join lateral (
           select count(*) filter (where l.status <> all($5::text[]) and not (l.from_history and l.status = 'uncontacted'))::int as open,
                  count(*) filter (where l.created_at >= $6)::int as month,
                  count(*) filter (where l.created_at >= $6 and l.status <> 'uncontacted')::int as worked,
                  count(*) filter (where l.status = 'sale_closed' and l.status_changed_at >= $6)::int as closed,
                  coalesce(sum(${LEAD_AMOUNT}) filter (where l.status = 'sale_closed' and l.status_changed_at >= $6), 0) as closed_aed,
                  count(*) filter (where l.created_at >= $7::timestamptz - interval '${PACE_DAYS} days' and l.created_at < $7)::int as pace,
                  coalesce(sum(${CHANCE}) filter (where not (l.from_history and l.status = 'uncontacted')), 0) as deals,
                  coalesce(sum(${LEAD_AMOUNT} * ${CHANCE}) filter (where not (l.from_history and l.status = 'uncontacted')), 0) as deals_aed,
                  count(*) filter (where l.status <> all($5::text[]) and l.follow_up_at < $7)::int as overdue
             from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
            where l.organization_id = $1 and l.assigned_employee_id = e.id) x on true
        where e.organization_id = $1 and e.is_active and ($2::boolean or e.id = $3::uuid or e.id = any($4::uuid[]))
        order by x.month desc, x.open desc, e.full_name`,
      [...args, FINISHED, clock.month_start, clock.day_start]
    );
    const agents: AgentForecast[] = people.rows.map((r) => ({
      id: String(r.id),
      name: r.name,
      listings: r.listings,
      openLeads: r.open,
      monthLeads: r.month,
      monthWorked: r.worked,
      closedMonth: r.closed,
      closedAed: n(r.closed_aed),
      expectedLeads: forecastLeads(r.month, r.pace, left).expected,
      expectedDeals: Math.round(n(r.deals) * 10) / 10,
      expectedAed: Math.round(n(r.deals_aed)),
      overdue: r.overdue,
    }));

    // ---- what is waiting today ------------------------------------------------------------------------
    // Nobody's in a preview (a staff view with no person behind it).
    const attention = viewer.seesAll || viewer.employeeId ? await listAttention(organizationId, viewer.seesAll ? null : viewer.employeeId) : null;
    const waiting = (attention?.kinds.waiting ?? 0) + (attention?.kinds.new_customer ?? 0);
    const tasks = (
      await pool.query(
        `select count(*)::int as c from tasks t
          where t.organization_id = $1 and t.status = 'open' and t.due_at < $5
            and ($2::boolean or t.employee_id = $3::uuid or t.employee_id = any($4::uuid[]) or $3::uuid = any (coalesce(t.helper_employee_ids, '{}')))`,
        [...args, dayEnd]
      )
    ).rows[0].c;

    return {
      generatedAt: at,
      timezone: clock.tz,
      scope: viewer.seesAll ? "business" : team.length ? "team" : "mine",
      firstName: name ? String(name).trim().split(/\s+/)[0] : null,
      month: { name: clock.month, day: clock.day, days: clock.days, left },
      listings: { live: listings.live, sale: listings.sale, rent: listings.rent, bayut: listings.bayut, dubizzle: listings.dubizzle, notLive: listings.not_live, saleAed: n(listings.sale_aed) },
      leads: { open: leads.open, today: leads.today, month: leads.month, lastMonthSameDay: leads.last_same, unheld: viewer.seesAll ? leads.unheld : 0 },
      forecast,
      weeks,
      deals: {
        closedMonth: at_.get("sale_closed")?.closed_month ?? 0,
        closedAed: n(at_.get("sale_closed")?.closed_aed),
        expected: expectedDeals(fresh),
        expectedAed: Math.round(byStatus.rows.reduce((a, r) => a + n(r.expected_aed), 0)),
      },
      funnel: LEAD_FUNNEL.map((s) => ({ status: s.key, leads: at_.get(s.key)?.leads ?? 0, amountAed: n(at_.get(s.key)?.aed) })),
      sources: sources.rows.map((r) => ({ origin: r.origin as LeadOrigin, leads: r.leads })),
      today: { newLeads: leads.new_leads, followUps: leads.follow_ups, overdue: leads.overdue, waiting, tasks },
      goals: await leadGoals(organizationId),
      agents,
    };
  });
}
