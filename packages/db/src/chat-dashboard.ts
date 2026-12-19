import {
  buildChatDashboard,
  type ChatDashBooking,
  type ChatDashChat,
  type ChatDashboard,
  type ChatDashDay,
  type ChatDashHour,
  type ChatDashPerson,
  type ChatDashTask,
  type DashAgendaItem,
  type DashPeriod,
} from "@nexus/shared";
import { getPool, withTenant } from "./client.js";
import { calendarEntries } from "./calendar.js";
import { listAttention } from "./attention.js";
import { getStaffResponseTimes } from "./response-times.js";
import { getInboxSettings } from "./inbox.js";
import type { Viewer } from "./workflow-board.js";

/**
 * Zipicka's and ABR's dashboard, REM style (19 Dec 2026). Reads only: the chats
 * the business served (coalesce(routed, owner), as the inbox counts them; a
 * bulk send nobody answered is not a chat until the customer writes), the
 * messages per day and hour, appointments, tasks, reply times, waiting
 * customers and today's agenda. The cards are worked out in @nexus/shared
 * (buildChatDashboard).
 *
 * An admin sees the whole business; staff see their own chats (theirs or shared
 * with them), their appointments and tasks, and their own reply times.
 * Spec: docs/superpowers/specs/2026-12-19-chat-dashboard-design.md
 */
export async function chatDashboard(organizationId: string, slug: string, viewer: Viewer, days: DashPeriod, now: Date = new Date()): Promise<ChatDashboard> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const nowIso = now.toISOString();
    const mine = viewer.seesAll ? null : (viewer.employeeId ?? "00000000-0000-0000-0000-000000000000");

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

    const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

    // The chats: open ones, and any started, closed or turned customer inside the window.
    const chatRows = await pool.query(
      `with served as (
         select c.id, c.contact_id, c.channel, c.ad_referral is not null as from_ad, c.first_inbound_at, c.status,
                c.closed_at, c.employee_id, c.collaborator_ids, c.confirmed_customer_at,
                min(c.first_inbound_at) over (partition by c.contact_id) as contact_first,
                coalesce(ct.display_name, '+' || ct.wa_id, ct.external_id) as client
           from conversations c
           join contacts ct on ct.id = c.contact_id
          where coalesce(c.routed_organization_id, c.organization_id) = $1
            and c.first_inbound_at is not null
       )
       select s.id, s.contact_id, s.channel, s.from_ad, s.first_inbound_at, s.employee_id, s.confirmed_customer_at,
              s.first_inbound_at = s.contact_first as first_chat, s.client,
              case when s.status in ('open', 'pending') then null
                   else coalesce(s.closed_at, (select max(x.created_at) from messages x where x.conversation_id = s.id), s.first_inbound_at)
              end as closed_at,
              (select min(x.created_at) from messages x
                where x.conversation_id = s.id and x.direction = 'outbound' and x.sender_type = 'human_agent') as answered_at
         from served s
        where ($3::uuid is null or s.employee_id = $3::uuid or $3::uuid = any (coalesce(s.collaborator_ids, '{}')))
          and (s.status in ('open', 'pending') or s.first_inbound_at >= $2::timestamptz
               or s.closed_at >= $2::timestamptz or s.confirmed_customer_at >= $2::timestamptz)`,
      [organizationId, since, mine]
    );
    const chats: ChatDashChat[] = chatRows.rows.map((r) => ({
      id: String(r.id),
      contactId: String(r.contact_id),
      client: r.client == null ? null : String(r.client),
      channel: String(r.channel ?? "whatsapp"),
      fromAd: !!r.from_ad,
      startedAt: iso(r.first_inbound_at)!,
      closedAt: iso(r.closed_at),
      assigneeId: r.employee_id == null ? null : String(r.employee_id),
      answeredAt: iso(r.answered_at),
      customerAt: iso(r.confirmed_customer_at),
      firstChat: !!r.first_chat,
    }));

    // Messages per business day, and inbound ones per hour inside the period.
    // From the start of the period's first business day, as the cards count.
    const periodStart = new Date(dayStart.getTime() - (days - 1) * 24 * 3600e3).toISOString();
    const dayRows = await pool.query(
      `select to_char((m.created_at at time zone $3)::date, 'YYYY-MM-DD') as day,
              count(*) filter (where m.direction = 'inbound')::int as inbound,
              count(*) filter (where m.direction = 'outbound')::int as outbound,
              case when m.created_at >= $5::timestamptz then extract(hour from m.created_at at time zone $3)::int end as hour
         from messages m
         join conversations c on c.id = m.conversation_id
        where m.serving_organization_id = $1
          and m.created_at >= $2::timestamptz
          and ($4::uuid is null or c.employee_id = $4::uuid or $4::uuid = any (coalesce(c.collaborator_ids, '{}')))
        group by 1, 4`,
      [organizationId, since, tz, mine, periodStart]
    );
    const byDay = new Map<string, ChatDashDay>();
    const byHour = new Map<number, number>();
    for (const r of dayRows.rows) {
      const d = byDay.get(r.day) ?? { day: String(r.day), inbound: 0, outbound: 0 };
      d.inbound += Number(r.inbound);
      d.outbound += Number(r.outbound);
      byDay.set(r.day, d);
      if (r.hour != null) byHour.set(Number(r.hour), (byHour.get(Number(r.hour)) ?? 0) + Number(r.inbound));
    }
    const messages = [...byDay.values()];
    const hours: ChatDashHour[] = [...byHour.entries()].map(([hour, inbound]) => ({ hour, inbound }));

    const bookingRows = await pool.query(
      `select b.id, b.contact_id, coalesce(ct.display_name, '+' || ct.wa_id, ct.external_id) as client,
              b.starts_at, b.created_at, b.status, e.full_name as who
         from bookings b
         left join contacts ct on ct.id = b.contact_id
         left join employees e on e.id = b.employee_id
        where b.organization_id = $1
          and (b.starts_at >= $2::timestamptz or b.created_at >= $2::timestamptz)
          and ($3::uuid is null or b.employee_id = $3::uuid)
        order by b.starts_at
        limit 5000`,
      [organizationId, since, mine]
    );
    const bookings: ChatDashBooking[] = bookingRows.rows.map((r) => ({
      id: String(r.id),
      contactId: String(r.contact_id),
      client: r.client == null ? null : String(r.client),
      startsAt: iso(r.starts_at)!,
      createdAt: iso(r.created_at)!,
      status: String(r.status),
      who: r.who == null ? null : String(r.who),
    }));

    const taskRows = await pool.query(
      `select t.id, t.title, coalesce(ct.display_name, '+' || ct.wa_id, ct.external_id) as client,
              t.due_at, t.status, t.completed_at, e.full_name as who
         from tasks t
         left join contacts ct on ct.id = t.contact_id
         left join employees e on e.id = t.employee_id
        where t.organization_id = $1
          and (t.status = 'open' or t.completed_at >= $2::timestamptz)
          and ($3::uuid is null or t.employee_id = $3::uuid or $3::uuid = any (coalesce(t.helper_employee_ids, '{}')))
        order by t.due_at nulls last
        limit 5000`,
      [organizationId, since, mine]
    );
    const tasks: ChatDashTask[] = taskRows.rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      client: r.client == null ? null : String(r.client),
      dueAt: iso(r.due_at),
      status: String(r.status),
      completedAt: iso(r.completed_at),
      who: r.who == null ? null : String(r.who),
    }));

    // Reply times: the business's for an admin, the person's own for staff.
    const targetMinutes = (await getInboxSettings(organizationId)).slaMinutes;
    const times = (await getStaffResponseTimes(organizationId, days, targetMinutes)).filter(
      // A preview (no staff record) has none: never the "not attributed" bucket (audit 19 Dec 2026, C7).
      (t) => viewer.seesAll || (viewer.employeeId != null && t.staffId === viewer.employeeId)
    );
    const timed = times.filter((t) => t.responses > 0 && t.averageSeconds != null);
    const responses = timed.reduce((a, t) => a + t.responses, 0);
    const averageSeconds = responses > 0 ? Math.round(timed.reduce((a, t) => a + (t.averageSeconds ?? 0) * t.responses, 0) / responses) : null;
    const withinTarget = timed.reduce((a, t) => a + t.withinTarget, 0);
    const team: ChatDashPerson[] = viewer.seesAll
      ? times
          .filter((t) => t.repliesSent > 0)
          .map((t) => ({ id: t.staffId, name: t.name, repliesSent: t.repliesSent, responses: t.responses, averageSeconds: t.averageSeconds, withinTarget: t.withinTarget }))
          .sort((a, b) => b.repliesSent - a.repliesSent)
      : [];

    // Waiting customers: the business's for an admin, the person's own for staff,
    // nobody's in a preview (listAttention(org, null) is the admin's list), and
    // counted in full, not from the first 200 (audit 19 Dec 2026, C7 and C9).
    const attention = viewer.seesAll || viewer.employeeId ? await listAttention(organizationId, viewer.seesAll ? null : viewer.employeeId) : null;
    const newWaiting = attention?.kinds.new_customer ?? 0;
    const waiting = (attention?.kinds.waiting ?? 0) + newWaiting;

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

    return buildChatDashboard({
      slug,
      timezone: tz,
      days,
      now,
      firstName,
      chats,
      bookings,
      tasks,
      messages,
      hours,
      team,
      reply: { averageSeconds, responses, withinTarget, targetMinutes },
      waiting,
      newWaiting,
      agenda,
    });
  });
}
