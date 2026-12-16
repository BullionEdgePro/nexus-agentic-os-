import { taskProgress, type CalendarEntry, type ChecklistItem, type Label, type TaskPlan, type TaskPriority } from "@nexus/shared";
import { getPool, withTenant } from "./client.js";
import type { Viewer } from "./workflow-board.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A helper who is not on this business's staff: the one task refusal said in words. */
export class HelperRefused extends Error {}

/**
 * The calendar (16 Dec 2026): a person's tasks (theirs and the ones they help
 * on) and appointments in a range — an admin sees everyone's; a task's plan;
 * moving an appointment (counted as rescheduled); colour labels.
 * Spec: docs/superpowers/specs/2026-12-16-calendar-and-tasks-design.md
 */

const iso = (v: Date | string) => (v instanceof Date ? v : new Date(v)).toISOString();

type TaskRow = {
  id: string;
  title: string;
  due_at: Date;
  status: string;
  label: Label | null;
  priority: TaskPriority;
  checklist: ChecklistItem[];
  employee_id: string | null;
  helper_employee_ids: string[];
  contact_name: string | null;
  owner_name: string | null;
  helper_names: string[] | null;
};
type BookingRow = {
  id: string;
  subject: string | null;
  starts_at: Date;
  ends_at: Date;
  status: string;
  label: Label | null;
  employee_id: string | null;
  rescheduled_count: number;
  contact_name: string | null;
  owner_name: string | null;
};

const TASKS = `
  select t.id, t.title, t.due_at, t.status, t.label, t.priority, t.checklist, t.employee_id, t.helper_employee_ids,
         ct.display_name as contact_name, e.full_name as owner_name,
         (select array_agg(h.full_name order by array_position(t.helper_employee_ids, h.id))
            from employees h where h.id = any(t.helper_employee_ids)) as helper_names
    from tasks t
    left join contacts ct on ct.id = t.contact_id
    left join employees e on e.id = t.employee_id`;
const BOOKINGS = `
  select b.id, b.subject, b.starts_at, b.ends_at, b.status, b.label, b.employee_id, b.rescheduled_count,
         ct.display_name as contact_name, e.full_name as owner_name
    from bookings b
    join contacts ct on ct.id = b.contact_id
    left join employees e on e.id = b.employee_id`;

function taskEntry(r: TaskRow): CalendarEntry {
  const checklist = Array.isArray(r.checklist) ? r.checklist : [];
  return {
    kind: "task",
    id: r.id,
    title: r.title,
    start: iso(r.due_at),
    end: null,
    status: r.status,
    label: r.label,
    priority: r.priority,
    checklist,
    progress: taskProgress(checklist),
    people: [r.owner_name, ...(r.helper_names ?? [])].filter((n): n is string => !!n),
    ownerId: r.employee_id,
    helperIds: r.helper_employee_ids ?? [],
    contactName: r.contact_name,
    rescheduledCount: 0,
  };
}
function bookingEntry(r: BookingRow): CalendarEntry {
  return {
    kind: "appointment",
    id: r.id,
    title: r.subject?.trim() || (r.contact_name ? `Appointment with ${r.contact_name}` : "Appointment"),
    start: iso(r.starts_at),
    end: iso(r.ends_at),
    status: r.status,
    label: r.label,
    priority: null,
    checklist: [],
    progress: null,
    people: r.owner_name ? [r.owner_name] : [],
    ownerId: r.employee_id,
    helperIds: [],
    contactName: r.contact_name,
    rescheduledCount: r.rescheduled_count,
  };
}

const me = (viewer: Viewer) => viewer.employeeId ?? null;

export async function calendarEntries(
  organizationId: string,
  viewer: Viewer,
  fromIso: string,
  toIso: string
): Promise<{ timezone: string; entries: CalendarEntry[] }> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const [org, tasks, bookings] = await Promise.all([
      pool.query<{ timezone: string | null }>(`select timezone from organizations where id = $1`, [organizationId]),
      pool.query<TaskRow>(
        `${TASKS}
          where t.organization_id = $1 and t.due_at >= $2 and t.due_at < $3
            and ($4::boolean or t.employee_id = $5::uuid or $5::uuid = any(t.helper_employee_ids))
          order by t.due_at`,
        [organizationId, fromIso, toIso, viewer.seesAll, me(viewer)]
      ),
      pool.query<BookingRow>(
        `${BOOKINGS}
          where b.organization_id = $1 and b.starts_at < $3 and b.ends_at > $2
            and ($4::boolean or b.employee_id = $5::uuid)
          order by b.starts_at`,
        [organizationId, fromIso, toIso, viewer.seesAll, me(viewer)]
      ),
    ]);
    return {
      timezone: org.rows[0]?.timezone || "Asia/Dubai",
      entries: [...tasks.rows.map(taskEntry), ...bookings.rows.map(bookingEntry)].sort((a, b) => a.start.localeCompare(b.start)),
    };
  });
}

/** Change a task's priority, colour, checklist or helpers. Null when it is not the viewer's to change. */
export async function setTaskPlan(organizationId: string, viewer: Viewer, taskId: string, plan: TaskPlan): Promise<CalendarEntry | null> {
  if (!UUID.test(taskId)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const { rows } = await pool.query<{ employee_id: string | null; helper_employee_ids: string[] }>(
      `select employee_id, helper_employee_ids from tasks where id = $1 and organization_id = $2`,
      [taskId, organizationId]
    );
    const task = rows[0];
    if (!task) return null;
    const mine = me(viewer);
    if (!viewer.seesAll && !(mine && (task.employee_id === mine || task.helper_employee_ids.includes(mine)))) return null;

    let helpers = plan.helperIds;
    if (helpers) {
      helpers = helpers.filter((h) => h !== task.employee_id);
      const found = await pool.query<{ n: number }>(
        `select count(*)::int as n from employees where organization_id = $1 and is_active and id = any($2::uuid[])`,
        [organizationId, helpers]
      );
      if ((found.rows[0]?.n ?? 0) !== helpers.length) throw new HelperRefused("That person does not work for this business, so they cannot help on this task.");
    }

    await pool.query(
      `update tasks
          set priority = coalesce($3, priority),
              label = case when $4::boolean then $5 else label end,
              checklist = coalesce($6::jsonb, checklist),
              helper_employee_ids = coalesce($7::uuid[], helper_employee_ids),
              updated_at = now()
        where id = $1 and organization_id = $2`,
      [
        taskId,
        organizationId,
        plan.priority ?? null,
        "label" in plan,
        plan.label ?? null,
        plan.checklist ? JSON.stringify(plan.checklist) : null,
        helpers ?? null,
      ]
    );
    const saved = await pool.query<TaskRow>(`${TASKS} where t.id = $1`, [taskId]);
    return saved.rows[0] ? taskEntry(saved.rows[0]) : null;
  });
}

async function bookingFor(organizationId: string, viewer: Viewer, bookingId: string) {
  const { rows } = await getPool().query<{ employee_id: string | null; status: string }>(
    `select employee_id, status from bookings where id = $1 and organization_id = $2`,
    [bookingId, organizationId]
  );
  const b = rows[0];
  if (!b) return null;
  const mine = me(viewer);
  return viewer.seesAll || (mine && b.employee_id === mine) ? b : null;
}

/**
 * Move a confirmed appointment and count it as rescheduled. "taken" when the
 * agent already has an appointment at that time; null when it is not the
 * viewer's, or is no longer confirmed.
 */
export async function rescheduleBooking(
  organizationId: string,
  viewer: Viewer,
  bookingId: string,
  move: { startsAt: string; endsAt: string }
): Promise<CalendarEntry | "taken" | null> {
  if (!UUID.test(bookingId)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const b = await bookingFor(organizationId, viewer, bookingId);
    if (!b || b.status !== "confirmed") return null;
    await pool.query("savepoint calendar_move");
    try {
      await pool.query(
        `update bookings
            set starts_at = $3, ends_at = $4, rescheduled_count = rescheduled_count + 1, rescheduled_at = now(), updated_at = now()
          where id = $1 and organization_id = $2`,
        [bookingId, organizationId, move.startsAt, move.endsAt]
      );
    } catch (err) {
      const e = err as { code?: string; constraint?: string };
      if (e.code === "23P01" && e.constraint === "bookings_no_double_booking") {
        await pool.query("rollback to savepoint calendar_move");
        return "taken";
      }
      throw err;
    }
    await pool.query("release savepoint calendar_move");
    const saved = await pool.query<BookingRow>(`${BOOKINGS} where b.id = $1`, [bookingId]);
    return saved.rows[0] ? bookingEntry(saved.rows[0]) : null;
  });
}

/** An appointment's colour label (any status). Null when it is not the viewer's. */
export async function setBookingLabel(organizationId: string, viewer: Viewer, bookingId: string, label: Label | null): Promise<CalendarEntry | null> {
  if (!UUID.test(bookingId)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    const pool = getPool();
    if (!(await bookingFor(organizationId, viewer, bookingId))) return null;
    await pool.query(`update bookings set label = $3, updated_at = now() where id = $1 and organization_id = $2`, [bookingId, organizationId, label]);
    const saved = await pool.query<BookingRow>(`${BOOKINGS} where b.id = $1`, [bookingId]);
    return saved.rows[0] ? bookingEntry(saved.rows[0]) : null;
  });
}
