import { getPool } from "./client.js";
import type { AttentionItem, AttentionKind, AttentionList, CustomerChip } from "@nexus/shared";
import { VIEWER_PEOPLE_SQL } from "./customers.js";
import { NOT_SNOOZED_SQL } from "./conversations.js";

/**
 * NEEDS ATTENTION FOR STAFF (7 Dec 2026, piece 2).
 *
 * The owner: "for need attentions only includes for attention impoteant matter
 * in bayut came from customer section".
 *
 * What one staff member must act on today, about their own customers and units,
 * computed live when asked (not from the ten-minute sweep, so it is never
 * stale). Who is their customer is piece 1's rule (VIEWER_PEOPLE_SQL), so this
 * list and the Customers tab never disagree. Admin Needs attention is not this:
 * it keeps reading operator_findings.
 *
 * Run inside withTenant(organizationId, …).
 */

const KIND_ORDER: AttentionKind[] = ["new_customer", "waiting", "follow_up", "viewing", "unit", "tagged"];

/** A customer is "new" while their first message is this recent and no person has answered. */
const NEW_FOR_DAYS = 14;
/** Today's customer-waiting rule (services/operators.ts WAITING_WARN_HOURS). */
const WAITING_HOURS = 2;
const LIMIT = 200;

const iso = (value: Date | string): string => (value instanceof Date ? value : new Date(value)).toISOString();

/** How a person is named: their name, else the number, else the address or handle they wrote from. */
const PERSON_LABEL = (ct: string) =>
  `coalesce(${ct}.display_name, '+' || ${ct}.wa_id, ${ct}.external_id, 'A customer')`;

const PEOPLE_PARAMS = (organizationId: string, viewer: string) => [organizationId, viewer, null, null, null];

/** 1–2. Their customers' chats that no person has answered yet, or where the customer wrote last. */
async function chatsWaiting(organizationId: string, viewer: string): Promise<AttentionItem[]> {
  const { rows } = await getPool().query<{
    conversation_id: string;
    name: string;
    chip: CustomerChip;
    first_inbound_at: Date;
    is_new: boolean;
    last_at: Date;
  }>(
    `${VIEWER_PEOPLE_SQL},
     theirs as (
       select c.id as conversation_id, ${PERSON_LABEL("ct")} as name, s.chip, c.first_inbound_at,
              (c.first_inbound_at > now() - make_interval(days => ${NEW_FOR_DAYS})
               and not exists (select 1 from messages m
                                where m.conversation_id = c.id and m.sender_type = 'human_agent')) as is_new,
              last.sender_type as last_sender, last.created_at as last_at
         from scoped s
         join contacts ct on ct.id = s.contact_id
         join conversations c
           on c.contact_id = s.contact_id
          and coalesce(c.routed_organization_id, c.organization_id) = $1
         join lateral (
           select m.sender_type, m.created_at
             from messages m
            where m.conversation_id = c.id
            -- The same tiebreak as services/operators.ts: a reply on the same
            -- microsecond as the message it answers is the later one.
            order by m.created_at desc, case when m.direction = 'outbound' then 0 else 1 end
            limit 1
         ) last on true
        where s.is_customer
          and c.first_inbound_at is not null
          and c.status in ('open', 'pending')
          and ${NOT_SNOOZED_SQL}
          and not exists (select 1 from lead_assessments la
                           where la.conversation_id = c.id and la.category = 'inbound_pitch')
          -- Theirs: assigned to them, shared with them, or nobody's chat of a person in their book.
          and (c.employee_id = $2::uuid
               or $2::uuid = any (coalesce(c.collaborator_ids, '{}'))
               or (c.employee_id is null and s.owner_employee_id = $2::uuid))
     )
     select conversation_id, name, chip, first_inbound_at, is_new, last_at
       from theirs
      where is_new
         or (last_sender = 'contact' and last_at < now() - make_interval(hours => ${WAITING_HOURS}))`,
    PEOPLE_PARAMS(organizationId, viewer)
  );
  return rows.map((row) => ({
    kind: row.is_new ? "new_customer" : "waiting",
    id: row.conversation_id,
    conversationId: row.conversation_id,
    name: row.name,
    chip: row.chip,
    problem: null,
    reason: null,
    at: iso(row.is_new ? row.first_inbound_at : row.last_at),
    isClient: false,
  }));
}

/** The end of Dubai's day `days` from today (1 = tonight's midnight), as SQL. */
const DUBAI_DAY_END = (days: number) =>
  `((date_trunc('day', now() at time zone 'Asia/Dubai') + make_interval(days => ${days})) at time zone 'Asia/Dubai')`;

/** 3. Their open follow-ups due by the end of Dubai's today, late ones included. */
async function followUpsDue(organizationId: string, viewer: string): Promise<AttentionItem[]> {
  const { rows } = await getPool().query<{ id: string; title: string; due_at: Date; conversation_id: string | null }>(
    `select t.id, t.title, t.due_at, t.conversation_id
       from tasks t
      where t.organization_id = $1
        and t.employee_id = $2
        and t.status = 'open'
        and t.due_at is not null
        and t.due_at < ${DUBAI_DAY_END(1)}`,
    [organizationId, viewer]
  );
  return rows.map((row) => ({
    kind: "follow_up",
    id: row.id,
    conversationId: row.conversation_id,
    name: row.title,
    chip: null,
    problem: null,
    reason: null,
    at: iso(row.due_at),
    isClient: false,
  }));
}

/** 4. Their confirmed viewings not over yet that start before the end of Dubai's tomorrow. */
async function viewingsSoon(organizationId: string, viewer: string): Promise<AttentionItem[]> {
  const { rows } = await getPool().query<{
    id: string;
    name: string;
    subject: string | null;
    starts_at: Date;
    conversation_id: string | null;
  }>(
    `select b.id, ${PERSON_LABEL("ct")} as name, b.subject, b.starts_at, b.conversation_id
       from bookings b
       join contacts ct on ct.id = b.contact_id
      where b.organization_id = $1
        and b.employee_id = $2
        and b.status = 'confirmed'
        and b.ends_at > now()
        and b.starts_at < ${DUBAI_DAY_END(2)}`,
    [organizationId, viewer]
  );
  return rows.map((row) => ({
    kind: "viewing",
    id: row.id,
    conversationId: row.conversation_id,
    name: row.name,
    chip: null,
    problem: null,
    reason: row.subject,
    at: iso(row.starts_at),
    isClient: false,
  }));
}

export async function listAttention(organizationId: string, viewer: string): Promise<AttentionList> {
  // One connection under the tenant: the groups run one after another.
  const all: AttentionItem[] = [
    ...(await chatsWaiting(organizationId, viewer)),
    ...(await followUpsDue(organizationId, viewer)),
    ...(await viewingsSoon(organizationId, viewer)),
  ];
  all.sort(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.at.localeCompare(b.at) || a.id.localeCompare(b.id)
  );
  return { items: all.slice(0, LIMIT), total: all.length, checkedAt: new Date().toISOString() };
}
