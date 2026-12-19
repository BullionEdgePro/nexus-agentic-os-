import { buildDeskDashboard, type DashAgendaItem, type DashPeriod, type DeskDashboard, type DeskDashFile, type DeskDashMove, type LaneId } from "@nexus/shared";
import { getPool, withTenant } from "./client.js";
import { calendarEntries } from "./calendar.js";
import { listAttention } from "./attention.js";
import { getStaffResponseTimes } from "./response-times.js";
import { getInboxSettings } from "./inbox.js";
import type { Viewer } from "./workflow-board.js";

/**
 * Juris Prime's dashboard, REM style (19 Dec 2026). Reads only: the desk's files
 * and moves, the team, reply times, waiting customers and today's agenda; the
 * cards themselves are worked out in @nexus/shared (buildDeskDashboard), so
 * the dashboard and the desk count the same way.
 *
 * Everyone in a desk business sees the whole desk, as the desk itself does;
 * reply times, waiting customers and the agenda are a staff member's own.
 * Spec: docs/superpowers/specs/2026-12-19-juris-prime-dashboard-design.md
 */
export async function deskDashboard(organizationId: string, slug: string, viewer: Viewer, days: DashPeriod, now: Date = new Date()): Promise<DeskDashboard> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const nowIso = now.toISOString();

    const clock = (
      await pool.query(
        `with o as (select coalesce(nullif(timezone, ''), 'Asia/Dubai') as tz from organizations where id = $1)
         select o.tz,
                (date_trunc('day', $2::timestamptz at time zone o.tz) at time zone o.tz) as day_start,
                (date_trunc('month', $2::timestamptz at time zone o.tz) at time zone o.tz) as month_start
           from o`,
        [organizationId, nowIso]
      )
    ).rows[0] ?? { tz: "Asia/Dubai", day_start: nowIso, month_start: nowIso };
    const tz: string = clock.tz;
    const dayStart = new Date(clock.day_start);
    const dayEnd = new Date(dayStart.getTime() + 24 * 3600e3);
    // The earliest moment any card looks at: the period before, or the start of the month.
    const since = new Date(Math.min(now.getTime() - (days * 2 + 1) * 24 * 3600e3, new Date(clock.month_start).getTime())).toISOString();

    const me = viewer.employeeId
      ? (await pool.query(`select full_name from employees where id = $1 and organization_id = $2`, [viewer.employeeId, organizationId])).rows[0]
      : null;
    const firstName = me?.full_name ? String(me.full_name).trim().split(/\s+/)[0]! : null;

    // Open files, and any made, closed or paid inside the window.
    const fileRows = await pool.query(
      `select f.id, coalesce(ct.display_name, ct.external_id, ct.wa_id) as client, f.lane, f.step,
              s.name as service_name, f.assigned_employee_id, f.in_step_since, f.created_at,
              f.quote_aed::text as quote_aed, f.quote_sent_at, f.paid_aed::text as paid_aed, f.paid_on::text as paid_on,
              f.due_on::text as due_on, f.closed_at, f.closed_reason
         from client_files f
         left join contacts ct on ct.id = f.contact_id
         left join desk_services s on s.id = f.service_id and s.organization_id = $1
        where f.organization_id = $1
          and (f.closed_at is null or f.created_at >= $2::timestamptz or f.closed_at >= $2::timestamptz
               or f.paid_on >= ($2::timestamptz at time zone $3)::date)`,
      [organizationId, since, tz]
    );
    const n = (v: unknown) => (v == null ? null : Number(v));
    const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
    const files: DeskDashFile[] = fileRows.rows.map((r) => ({
      id: String(r.id),
      client: r.client == null ? null : String(r.client),
      lane: r.lane as LaneId,
      step: String(r.step),
      serviceName: r.service_name == null ? null : String(r.service_name),
      assigneeId: r.assigned_employee_id == null ? null : String(r.assigned_employee_id),
      inStepSince: iso(r.in_step_since)!,
      createdAt: iso(r.created_at)!,
      quoteAed: n(r.quote_aed),
      quoteSentAt: iso(r.quote_sent_at),
      paidAed: n(r.paid_aed),
      paidOn: r.paid_on == null ? null : String(r.paid_on),
      dueOn: r.due_on == null ? null : String(r.due_on),
      closedAt: iso(r.closed_at),
      closedReason: r.closed_reason == null ? null : String(r.closed_reason),
    }));

    // What happened to the files: the last 90 days, enough for "last active".
    const moveRows = await pool.query(
      `select m.kind, m.at, m.file_id, coalesce(ct.display_name, ct.external_id, ct.wa_id) as client, f.lane,
              m.from_step, m.to_step, m.closed_reason, m.by_employee_id,
              case when m.by_ai then 'Nexus AI' else coalesce(e.full_name, a.full_name) end as who
         from client_file_moves m
         join client_files f on f.id = m.file_id and f.organization_id = $1
         left join contacts ct on ct.id = f.contact_id
         left join employees e on e.id = m.by_employee_id
         left join admins a on a.id = m.by_admin_id
        where m.organization_id = $1 and m.at >= $2::timestamptz - interval '90 days'
        order by m.at desc
        limit 2000`,
      [organizationId, nowIso]
    );
    const moves: DeskDashMove[] = moveRows.rows.map((r) => ({
      kind: r.kind as DeskDashMove["kind"],
      at: iso(r.at)!,
      fileId: String(r.file_id),
      client: r.client == null ? null : String(r.client),
      lane: r.lane as LaneId,
      fromStep: r.from_step == null ? null : String(r.from_step),
      toStep: r.to_step == null ? null : String(r.to_step),
      closedReason: r.closed_reason == null ? null : String(r.closed_reason),
      whoId: r.by_employee_id == null ? null : String(r.by_employee_id),
      who: r.who == null ? null : String(r.who),
    }));

    const staff = viewer.seesAll
      ? (
          await pool.query(`select id, full_name from employees where organization_id = $1 and is_active order by full_name`, [organizationId])
        ).rows.map((r) => ({ id: String(r.id), name: String(r.full_name) }))
      : [];

    // Reply times and waiting customers: the business's for an admin, the person's own for staff.
    const targetMinutes = (await getInboxSettings(organizationId)).slaMinutes;
    const times = await getStaffResponseTimes(organizationId, days, targetMinutes);
    // A preview (no staff record) is nobody: never the "not attributed" bucket (audit 19 Dec 2026, C7).
    const timed = times.filter(
      (t) => (viewer.seesAll || (viewer.employeeId != null && t.staffId === viewer.employeeId)) && t.responses > 0 && t.averageSeconds != null
    );
    const responses = timed.reduce((a, t) => a + t.responses, 0);
    const replySeconds = responses > 0 ? Math.round(timed.reduce((a, t) => a + (t.averageSeconds ?? 0) * t.responses, 0) / responses) : null;

    // Nobody's in a preview, and counted in full rather than from the first 200 (audit 19 Dec 2026, C7 and C9).
    const attention = viewer.seesAll || viewer.employeeId ? await listAttention(organizationId, viewer.seesAll ? null : viewer.employeeId) : null;
    const waiting = (attention?.kinds.waiting ?? 0) + (attention?.kinds.new_customer ?? 0);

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

    return buildDeskDashboard({ slug, timezone: tz, days, now, firstName, files, moves, staff, replySeconds, waiting, agenda });
  });
}
