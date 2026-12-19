import { withServingTenant, getPool } from "./client.js";
import { contactServedBy } from "./contacts.js";

/**
 * Follow-ups, attached to the conversation they came from.
 *
 * THE GAP. A customer messages, the agent answers, an employee takes over and
 * gets a handover brief telling them what was already promised. Then the trail
 * stops. What the employee agreed to DO — call back Tuesday, chase the
 * attestation, send the quote — has been living in their head. On a platform
 * whose premise is that conversations become work, the work was the one thing
 * not being recorded.
 *
 * WHAT THIS IS NOT. Not boards, not swimlanes, not dependencies, not Monday
 * parity. ARCHITECTURE-ABOS.md §F7 is explicit that parity is years and that
 * "boards + tasks tied to conversations is weeks". This is the second thing.
 */

export type TaskStatus = "open" | "done" | "cancelled";

export interface TaskRecord {
  id: string;
  organizationId: string;
  businessName: string;
  businessSlug: string;
  conversationId: string | null;
  contactId: string | null;
  contactName: string | null;
  contactWaId: string | null;
  employeeId: string | null;
  employeeName: string | null;
  title: string;
  notes: string | null;
  dueAt: string | null;
  status: TaskStatus;
  /** Computed against the database clock, not the browser's. See below. */
  isOverdue: boolean;
  completedAt: string | null;
  completedByName: string | null;
  createdAt: string;
}

interface TaskRow {
  id: string;
  organization_id: string;
  business_name: string;
  business_slug: string;
  conversation_id: string | null;
  contact_id: string | null;
  contact_name: string | null;
  contact_wa_id: string | null;
  employee_id: string | null;
  employee_name: string | null;
  title: string;
  notes: string | null;
  due_at: string | null;
  status: TaskStatus;
  is_overdue: boolean;
  completed_at: string | null;
  completed_by_name: string | null;
  created_at: string;
}

/**
 * Overdue is decided by the database, not by the client.
 *
 * The obvious alternative — ship `dueAt` and compare it to `Date.now()` in the
 * browser — makes the single most operationally important flag on this page
 * depend on the correctness of an operator's laptop clock. A machine an hour
 * fast shows a column of false alarms; one an hour slow hides the thing that is
 * actually late. `due_at` is timestamptz, so `< now()` is unambiguous
 * regardless of where either end is sitting.
 */
const TASK_FIELDS = `
  t.id, t.organization_id,
  o.name  as business_name,
  o.slug  as business_slug,
  t.conversation_id, t.contact_id,
  ct.display_name as contact_name,
  ct.wa_id        as contact_wa_id,
  t.employee_id,
  e.full_name     as employee_name,
  t.title, t.notes, t.due_at, t.status,
  (t.status = 'open' and t.due_at is not null and t.due_at < now()) as is_overdue,
  t.completed_at,
  cb.full_name    as completed_by_name,
  t.created_at
`;

const TASK_JOINS = `
  join organizations o on o.id = t.organization_id
  left join contacts  ct on ct.id = t.contact_id
  left join employees e  on e.id = t.employee_id
  left join employees cb on cb.id = t.completed_by
`;

/** Plain reads: the table is the source. */
const TASK_SELECT = `select ${TASK_FIELDS} from tasks t ${TASK_JOINS}`;

/**
 * Reads that follow a write in the SAME statement — and why they cannot just
 * re-read the table.
 *
 * A data-modifying CTE's effects are invisible to the rest of the statement it
 * lives in: every part of the query runs against the snapshot taken when the
 * statement began. So
 *
 *     with inserted as (insert into tasks ... returning id)
 *     select ... from tasks t where t.id = (select id from inserted)
 *
 * reads `tasks` as it was BEFORE the insert and matches nothing. The first
 * version of this file did exactly that, in all four writers, and the failures
 * were not equally loud:
 *
 *   insert — no prior row, zero rows returned, `rows[0].id` throws. Caught the
 *            first time it ran.
 *   update — the row already exists, so it matches, and comes back with its
 *            PRE-UPDATE values. The write commits and the caller is told the
 *            task is still open. Nothing errors. That one would have shipped.
 *
 * Selecting FROM the CTE takes the returned rows directly. The joined tables
 * are untouched by the write, so their snapshot is fine.
 */
const returning = (cte: string) => `select ${TASK_FIELDS} from ${cte} t ${TASK_JOINS}`;

function toTask(row: TaskRow): TaskRecord {
  return {
    id: row.id,
    organizationId: row.organization_id,
    businessName: row.business_name,
    businessSlug: row.business_slug,
    conversationId: row.conversation_id,
    contactId: row.contact_id,
    contactName: row.contact_name,
    contactWaId: row.contact_wa_id,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    title: row.title,
    notes: row.notes,
    dueAt: row.due_at,
    status: row.status,
    isOverdue: row.is_overdue,
    completedAt: row.completed_at,
    completedByName: row.completed_by_name,
    createdAt: row.created_at,
  };
}

export interface TaskFilter {
  /** One business, or every business the caller's context can see. */
  organizationId?: string | null;
  /** One person's list. */
  employeeId?: string | null;
  /** Defaults to open only — a done list nobody asked for buries the live one. */
  status?: TaskStatus | "all";
  limit?: number;
}

/**
 * Ordering is the feature.
 *
 * A flat list sorted by creation date is a list nobody reads twice. These sort
 * by when the work is due, with undated tasks last: something with a date is a
 * commitment to a customer, something without is an intention, and the two
 * should not interleave. `nulls last` is doing that work explicitly — Postgres
 * would otherwise sort nulls first on an ascending order and put every vague
 * intention above tomorrow morning's callback.
 */
export async function listTasks(filter: TaskFilter = {}): Promise<TaskRecord[]> {
  const status = filter.status ?? "open";
  const { rows } = await getPool().query<TaskRow>(
    `${TASK_SELECT}
      where ($1::uuid is null or t.organization_id = $1)
        and ($2::uuid is null or t.employee_id = $2)
        and ($3::text = 'all' or t.status = $3)
      order by
        case when t.status = 'open' then 0 else 1 end,
        t.due_at asc nulls last,
        t.created_at desc
      limit $4`,
    [filter.organizationId ?? null, filter.employeeId ?? null, status, filter.limit ?? 200]
  );
  return rows.map(toTask);
}

export async function listTasksForConversation(conversationId: string): Promise<TaskRecord[]> {
  const { rows } = await getPool().query<TaskRow>(
    `${TASK_SELECT}
      where t.conversation_id = $1
      order by case when t.status = 'open' then 0 else 1 end,
               t.due_at asc nulls last, t.created_at desc`,
    [conversationId]
  );
  return rows.map(toTask);
}

/**
 * What we still owe this customer — asked on the inbound reply path.
 *
 * THE PROBLEM THIS SOLVES. A follow-up is recorded at the moment a promise is
 * made and then read on a page somebody opens later. The moment it actually
 * matters is neither of those: it is when that customer messages again. Until
 * now, a customer writing "did you call me back?" reached an agent with no idea
 * a callback had ever been owed, and an employee taking over saw a summary of
 * the transcript that could not mention a commitment made outside it.
 *
 * Scoped by organization AND contact. Contact ids are already unique per
 * organization, so the organization filter is redundant — and it is here
 * anyway, because on a shared number the same person talks to a shop and a law
 * firm, and a mistake in which business's obligations surface would be
 * invisible in the output. Belt and braces on the failure that would not look
 * like one.
 *
 * Deliberately NOT limited to one conversation: the promise may have been made
 * last month in a thread that has since gone quiet. Owing someone a callback
 * does not expire because they started a new conversation.
 */
/**
 * SELF-SCOPING, because the caller forgetting is how this went wrong five times.
 *
 * All five businesses answer on one WhatsApp number, so the reply path runs
 * inside a transaction scoped to the number's OWNER while asking about the
 * SERVING business. Under RLS that is zero rows rather than an error, and every
 * caller reads it as "this business has nothing configured".
 *
 * The processor already wrapped this call correctly. That is exactly the
 * arrangement that failed for `loadActiveAgentConfig` and `searchKnowledge`: a
 * rule every call site has to remember is a rule the next call site will not.
 * Wrapped here, the guarantee travels with the function, and
 * `shared-number-check` can prove it by calling this rather than a hand-written
 * query that would only re-measure RLS.
 *
 * `withServingTenant` is a safe drop-in: no ambient transaction degrades to
 * `withTenant`, the same organization is a no-op, and an unrelated business
 * throws instead of widening.
 */
export async function listOpenTasksForContact(
  organizationId: string,
  contactId: string
): Promise<TaskRecord[]> {
  return withServingTenant(organizationId, () => listOpenTasksForContactScoped(organizationId, contactId));
}

async function listOpenTasksForContactScoped(
  organizationId: string,
  contactId: string
): Promise<TaskRecord[]> {
  const { rows } = await getPool().query<TaskRow>(
    `${TASK_SELECT}
      where t.organization_id = $1
        and t.contact_id = $2
        and t.status = 'open'
      order by t.due_at asc nulls last
      limit 10`,
    [organizationId, contactId]
  );
  return rows.map(toTask);
}

/**
 * The same list, reached from a conversation.
 *
 * Resolves through the conversation's SERVING business — `routed_organization_id`
 * where the switchboard set one — for the reason that recurs everywhere on this
 * platform: every conversation is owned by the shared number's owner, so using
 * the owner here would show one business's outstanding promises to another's
 * staff, and show them nothing of their own.
 */
export async function listOpenTasksForConversation(
  conversationId: string
): Promise<TaskRecord[]> {
  const { rows } = await getPool().query<{ organization_id: string; contact_id: string | null }>(
    `select coalesce(routed_organization_id, organization_id) as organization_id, contact_id
       from conversations where id = $1`,
    [conversationId]
  );
  const row = rows[0];
  if (!row?.contact_id) return [];
  return listOpenTasksForContact(row.organization_id, row.contact_id);
}

export interface TaskCounts {
  open: number;
  overdue: number;
  unassigned: number;
}

/**
 * The three numbers worth putting on a dashboard.
 *
 * `unassigned` counts only OPEN tasks. A finished task with no owner recorded
 * is a bookkeeping detail; an open one is work nobody has agreed to do, and it
 * will still be undone next week. Counting the two together would let closed
 * history inflate the number until the operator stops believing it.
 */
/** The heading's counts: the business's, or one staff member's own when `employeeId` is given (audit 19 Dec 2026). */
export async function countTasks(organizationId?: string | null, employeeId?: string | null): Promise<TaskCounts> {
  const { rows } = await getPool().query<{ open: string; overdue: string; unassigned: string }>(
    `select
       count(*) filter (where status = 'open')::text as open,
       count(*) filter (where status = 'open' and due_at is not null and due_at < now())::text as overdue,
       count(*) filter (where status = 'open' and employee_id is null)::text as unassigned
     from tasks
     where ($1::uuid is null or organization_id = $1)
       and ($2::uuid is null or employee_id = $2)`,
    [organizationId ?? null, employeeId ?? null]
  );
  return {
    open: Number(rows[0]?.open ?? 0),
    overdue: Number(rows[0]?.overdue ?? 0),
    unassigned: Number(rows[0]?.unassigned ?? 0),
  };
}

export interface CreateTaskInput {
  /** Ignored when `conversationId` is given — see the note in createTask. */
  organizationId?: string | null;
  conversationId?: string | null;
  contactId?: string | null;
  employeeId?: string | null;
  title: string;
  notes?: string | null;
  dueAt?: string | null;
  /**
   * A staff member's own business (audit 19 Dec 2026): the conversation and the
   * customer must be its own (routed to it counts). Null for an admin.
   */
  within?: string | null;
}

const TITLE_MAX = 200;
const NOTES_MAX = 4000;

export async function createTask(input: CreateTaskInput): Promise<TaskRecord> {
  const title = input.title.trim();
  if (!title) throw new Error("A task needs a title — that is the part someone reads in a list.");
  if (title.length > TITLE_MAX) {
    throw new Error(`Keep the title under ${TITLE_MAX} characters; put the detail in the notes.`);
  }
  const notes = input.notes?.trim() || null;
  if (notes && notes.length > NOTES_MAX) {
    throw new Error(`Notes are limited to ${NOTES_MAX} characters.`);
  }

  if (input.dueAt) {
    // Rejected here rather than at the column. Postgres would raise a type
    // error that surfaces as a 500 and tells the operator nothing about which
    // field they got wrong.
    const parsed = Date.parse(input.dueAt);
    if (Number.isNaN(parsed)) throw new Error(`"${input.dueAt}" is not a date I can read.`);
  }

  let organizationId = input.organizationId ?? null;
  let contactId = input.contactId ?? null;

  if (input.conversationId) {
    // THE BUSINESS IS TAKEN FROM THE CONVERSATION, NOT FROM THE CALLER.
    //
    // Five businesses answer one WhatsApp number, so every conversation is
    // OWNED by the number's owner (Zipicka) while `routed_organization_id`
    // holds the business the enquiry was actually routed to. Trusting a caller
    // -supplied organization_id — or reading the wrong column here — files
    // every follow-up from a shared-number conversation under Zipicka. The law
    // firm's tasks would then be invisible to the law firm and visible to a
    // retailer, and nothing would look broken: there would simply be a busy
    // list under one business and empty lists under four.
    //
    // listConversationsForEmployee already resolves the business this way; the
    // coalesce is the same one, deliberately.
    const { rows } = await getPool().query<{ organization_id: string; contact_id: string }>(
      `select coalesce(routed_organization_id, organization_id) as organization_id, contact_id
         from conversations where id = $1`,
      [input.conversationId]
    );
    if (!rows[0]) throw new Error("That conversation does not exist, or is not visible from here.");
    organizationId = rows[0].organization_id;
    contactId = contactId ?? rows[0].contact_id;
  }

  if (!organizationId) {
    throw new Error("A task must belong to a business — pass a conversation or an organization.");
  }

  // A staff member files work into their own business only (audit 19 Dec 2026):
  // the conversation's serving business must be theirs, and so must the customer
  // (theirs, or a person whose chat was routed to them).
  if (input.within) {
    if (organizationId !== input.within) throw new Error("That conversation does not exist, or is not visible from here.");
    if (contactId) {
      const { rows: ok } = await getPool().query(
        `select 1 from contacts ct where ct.id = $1 and ${contactServedBy("$2")}`,
        [contactId, input.within]
      );
      if (!ok[0]) throw new Error("That person is not a customer of this business.");
    }
  }

  if (input.employeeId) {
    // A foreign key to employees does not say WHICH business's employee. Left
    // unchecked, an operator could assign ABR's litigation follow-up — customer
    // name, phone number and all — to a shop assistant at a different company,
    // and it would appear on that person's list as ordinary work. RLS does not
    // catch this: both rows are legitimately visible to a cross-tenant operator
    // context, which is exactly the context the deck runs in.
    const { rows } = await getPool().query<{ n: string }>(
      `select count(*)::text as n from employees
        where id = $1 and organization_id = $2 and is_active = true`,
      [input.employeeId, organizationId]
    );
    if (Number(rows[0]?.n ?? 0) !== 1) {
      throw new Error("That person does not work for this business, so the task cannot be theirs.");
    }
  }

  const { rows } = await getPool().query<TaskRow>(
    `with inserted as (
       insert into tasks (organization_id, conversation_id, contact_id, employee_id, title, notes, due_at)
       values ($1, $2, $3, $4, $5, $6, $7::timestamptz)
       returning *
     )
     ${returning("inserted")}`,
    [
      organizationId,
      input.conversationId ?? null,
      contactId,
      input.employeeId ?? null,
      title,
      notes,
      input.dueAt ?? null,
    ]
  );
  return toTask(rows[0]);
}

/**
 * THE `withinOrganization` ARGUMENT ON EVERY MUTATOR BELOW.
 *
 * `/api/tasks` carries no organization slug, so it runs in a CROSS-TENANT
 * database context — RLS is wide open for the length of that request by design,
 * because the operator deck genuinely spans all five businesses. Which means
 * nothing underneath these functions will stop an employee at one company from
 * closing, cancelling or reassigning another company's follow-up if they hold
 * its id. The row would change, the response would look entirely ordinary, and
 * the only trace would be a task quietly marked done that nobody did.
 *
 * So the constraint travels with the query. Null means "no restriction" and is
 * what an operator passes; an employee's session organization is what everyone
 * else passes. Expressed as `$n::uuid is null or organization_id = $n` rather
 * than as a caller-side check, because a caller-side check is one someone
 * forgets to write on the next endpoint.
 */

/**
 * Close a task, recording who closed it.
 *
 * `completedBy` is optional because an operator has no employee row — they
 * administer the platform rather than work in one of its businesses. So a task
 * closed from the deck records the time but not a person, and the UI says
 * "closed from the deck" rather than inventing an owner.
 *
 * Guarded on `status = 'open'` so a second click cannot overwrite the original
 * completion time and the person credited with it.
 */
export async function completeTask(
  taskId: string,
  completedBy?: string | null,
  withinOrganization?: string | null
): Promise<TaskRecord | null> {
  const { rows } = await getPool().query<TaskRow>(
    `with updated as (
       update tasks
          set status = 'done', completed_at = now(), completed_by = $2, updated_at = now()
        where id = $1 and status = 'open'
          and ($3::uuid is null or organization_id = $3)
        returning *
     )
     ${returning("updated")}`,
    [taskId, completedBy ?? null, withinOrganization ?? null]
  );
  return rows[0] ? toTask(rows[0]) : null;
}

/**
 * Reopen a closed task, or cancel an open one.
 *
 * Cancelling rather than deleting, and reopening rather than re-creating, both
 * for the same reason: the row is the record that something was owed to a
 * customer. Deleting it loses the fact that anyone ever agreed to it.
 */
export async function setTaskStatus(
  taskId: string,
  status: TaskStatus,
  withinOrganization?: string | null
): Promise<TaskRecord | null> {
  const { rows } = await getPool().query<TaskRow>(
    `with updated as (
       update tasks
          set status = $2,
              -- Reopening clears the completion record. Leaving it would show a
              -- live task stamped with the date it was finished and the name of
              -- whoever finished it, which reads as data corruption.
              completed_at = case when $2 = 'done' then completed_at else null end,
              completed_by = case when $2 = 'done' then completed_by else null end,
              updated_at = now()
        where id = $1 and status <> $2
          and ($3::uuid is null or organization_id = $3)
        returning *
     )
     ${returning("updated")}`,
    [taskId, status, withinOrganization ?? null]
  );
  return rows[0] ? toTask(rows[0]) : null;
}

/**
 * Who holds a follow-up: the person it is assigned to and the colleagues
 * helping. Null when there is no such task (in this business, if given). The
 * tasks route uses it so a member of staff changes only what is theirs (audit
 * 19 Dec 2026: any staff id could close or take a colleague's follow-up).
 */
export async function taskHolders(
  taskId: string,
  withinOrganization?: string | null
): Promise<{ employeeId: string | null; helperIds: string[] } | null> {
  const { rows } = await getPool().query<{ employee_id: string | null; helper_employee_ids: string[] | null }>(
    `select employee_id, helper_employee_ids from tasks
      where id = $1 and ($2::uuid is null or organization_id = $2)`,
    [taskId, withinOrganization ?? null]
  );
  if (!rows[0]) return null;
  return { employeeId: rows[0].employee_id, helperIds: rows[0].helper_employee_ids ?? [] };
}

/** Hand a task to someone else, or take the owner off it. */
export async function assignTask(
  taskId: string,
  employeeId: string | null,
  withinOrganization?: string | null
): Promise<TaskRecord | null> {
  if (employeeId) {
    // Same cross-business check as createTask, for the same reason — reassignment
    // is the other door into the identical mistake.
    const { rows } = await getPool().query<{ n: string }>(
      `select count(*)::text as n
         from tasks t
         join employees e on e.id = $2
                         and e.organization_id = t.organization_id
                         and e.is_active = true
        where t.id = $1`,
      [taskId, employeeId]
    );
    if (Number(rows[0]?.n ?? 0) !== 1) {
      throw new Error("That person does not work for this business, so the task cannot be theirs.");
    }
  }

  const { rows } = await getPool().query<TaskRow>(
    `with updated as (
       update tasks set employee_id = $2, updated_at = now()
        where id = $1 and ($3::uuid is null or organization_id = $3)
        returning *
     )
     ${returning("updated")}`,
    [taskId, employeeId, withinOrganization ?? null]
  );
  return rows[0] ? toTask(rows[0]) : null;
}

/**
 * Move a follow-up's due date, or take it off the calendar entirely.
 *
 * ============================================================
 * WHY THIS EXISTS
 * ============================================================
 *
 * The board (F7) arranges follow-ups by WHEN rather than by state — overdue,
 * today, later — because that is what a follow-up is. "Call them back at 4" has
 * a state of `open` whether it is due in an hour or was due last Tuesday, and a
 * board whose columns were open/done/cancelled would put every live commitment
 * in one pile and call it a workflow.
 *
 * So moving a card between those columns is a real change to a real field, and
 * this is the writer for it. Until now `tasks.due_at` could only be set when the
 * task was created: the PATCH route could close, cancel and reassign, and the
 * most ordinary edit anybody makes to a follow-up — moving it — had no door.
 *
 * `null` clears the date rather than rejecting it. A commitment with no date is
 * a real state the schema already allows and the list already shows; refusing to
 * return to it would make the board a one-way ratchet.
 *
 * `withinOrganization` for the same reason as assignTask and setTaskStatus, and
 * the reason is written out there: this is reached by a route that takes an id
 * and no slug, so without it an employee holding any task id could move another
 * business's commitment and the only trace would be a call that never happened.
 */
export async function rescheduleTask(
  taskId: string,
  dueAt: string | null,
  withinOrganization?: string | null
): Promise<TaskRecord | null> {
  const { rows } = await getPool().query<TaskRow>(
    `with updated as (
       update tasks set due_at = $2::timestamptz, updated_at = now()
        where id = $1 and ($3::uuid is null or organization_id = $3)
          -- A closed follow-up has no due date worth arguing about, and moving
          -- one back onto the calendar without reopening it would put a card in
          -- a column for work nobody is going to do.
          and status = 'open'
        returning *
     )
     ${returning("updated")}`,
    [taskId, dueAt, withinOrganization ?? null]
  );
  return rows[0] ? toTask(rows[0]) : null;
}
