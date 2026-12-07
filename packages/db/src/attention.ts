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
/** A permit this close to its end (or past it) is the agent's to renew. */
const PERMIT_WARN_DAYS = 14;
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

/**
 * 5. Problems on units they are the agent on: Bayut refused it (or refused its
 * last change while it stays live), or its permit ends within 14 days of Dubai's
 * today or has ended. A failed send is a connection fault the sync retries, so
 * it is not the agent's to act on. dubizzle goes out through Bayut's connection.
 */
async function unitProblems(organizationId: string, viewer: string): Promise<AttentionItem[]> {
  const { rows } = await getPool().query<{
    id: string;
    reference: string;
    problem: "refused" | "permit";
    reason: string | null;
    at: Date;
  }>(
    `select u.id, u.reference, 'refused' as problem, p.remote_message as reason, coalesce(p.synced_at, p.changed_at) as at
       from property_units u
       join lateral (
         select up.remote_message, up.synced_at, up.changed_at
           from unit_portals up
          where up.unit_id = u.id
            and up.portal in ('bayut', 'dubizzle')
            and up.wanted
            and (up.remote_state = 'refused' or (up.remote_state = 'live' and up.remote_message is not null))
          order by (up.portal = 'bayut') desc
          limit 1
       ) p on true
      where u.organization_id = $1 and u.agent_employee_id = $2 and u.closed_at is null
     union all
     select u.id, u.reference, 'permit', null, (u.permit_expires_on::timestamp at time zone 'Asia/Dubai')
       from property_units u
      where u.organization_id = $1 and u.agent_employee_id = $2 and u.closed_at is null
        and u.permit_expires_on is not null
        and u.permit_expires_on <= (now() at time zone 'Asia/Dubai')::date + ${PERMIT_WARN_DAYS}`,
    [organizationId, viewer]
  );
  return rows.map((row) => ({
    kind: "unit",
    id: row.id,
    conversationId: null,
    name: row.reference,
    chip: null,
    problem: row.problem,
    reason: row.reason,
    at: iso(row.at),
    isClient: false,
  }));
}

/**
 * 6. Their customers and clients carrying Urgent or To do on any chat in this
 * business (tags live on conversations, §3d), until the tag is removed. A client
 * is an owner of a unit they are the agent on, or an owner in their book.
 */
async function taggedPeople(organizationId: string, viewer: string): Promise<AttentionItem[]> {
  // Most days nobody in the business carries either tag: skip the people query then.
  const { rows: any } = await getPool().query<{ tagged: boolean }>(
    `select exists (
       select 1 from conversations c, unnest(c.tags) as t(name)
        where coalesce(c.routed_organization_id, c.organization_id) = $1
          and lower(btrim(t.name)) in ('urgent', 'to do')) as tagged`,
    [organizationId]
  );
  if (!any[0]?.tagged) return [];
  const { rows } = await getPool().query<{
    contact_id: string;
    name: string;
    chip: CustomerChip | null;
    is_client: boolean;
    conversation_id: string;
    matched: string[];
    last_at: Date;
  }>(
    `${VIEWER_PEOPLE_SQL},
     clients as (
       select distinct u.owner_contact_id as contact_id
         from property_units u
         join contacts oc on oc.id = u.owner_contact_id
        where u.organization_id = $1
          and (u.agent_employee_id = $2::uuid or oc.owner_employee_id = $2::uuid)
     ),
     mine as (
       select s.contact_id, s.chip, false as is_client from scoped s where s.is_customer
       union all
       select cl.contact_id, null, true
         from clients cl
        where not exists (select 1 from scoped s where s.contact_id = cl.contact_id and s.is_customer)
     )
     select m.contact_id, ${PERSON_LABEL("ct")} as name, m.chip, m.is_client,
            latest.id as conversation_id, latest.last_at,
            array(select wanted.tag
                    from unnest(array['Urgent', 'To do']) with ordinality as wanted(tag, place)
                   where exists (select 1
                                   from conversations c, unnest(coalesce(c.tags, '{}')) as t(name)
                                  where c.contact_id = m.contact_id
                                    and coalesce(c.routed_organization_id, c.organization_id) = $1
                                    and lower(btrim(t.name)) = lower(wanted.tag))
                   order by wanted.place) as matched
       from mine m
       join contacts ct on ct.id = m.contact_id
       join lateral (
         select c.id, coalesce((select max(ms.created_at) from messages ms where ms.conversation_id = c.id), c.opened_at) as last_at
           from conversations c
          where c.contact_id = m.contact_id
            and coalesce(c.routed_organization_id, c.organization_id) = $1
            and exists (select 1 from unnest(coalesce(c.tags, '{}')) as t(name)
                         where lower(btrim(t.name)) in ('urgent', 'to do'))
          order by 2 desc
          limit 1
       ) latest on true`,
    PEOPLE_PARAMS(organizationId, viewer)
  );
  return rows.map((row) => ({
    kind: "tagged",
    id: row.contact_id,
    conversationId: row.conversation_id,
    name: row.name,
    chip: row.chip,
    problem: null,
    reason: row.matched.join(" · "),
    at: iso(row.last_at),
    isClient: row.is_client,
  }));
}

export async function listAttention(organizationId: string, viewer: string): Promise<AttentionList> {
  // One connection under the tenant: the groups run one after another.
  const all: AttentionItem[] = [
    ...(await chatsWaiting(organizationId, viewer)),
    ...(await followUpsDue(organizationId, viewer)),
    ...(await viewingsSoon(organizationId, viewer)),
    ...(await unitProblems(organizationId, viewer)),
    ...(await taggedPeople(organizationId, viewer)),
  ];
  all.sort(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.at.localeCompare(b.at) || a.id.localeCompare(b.id)
  );
  return { items: all.slice(0, LIMIT), total: all.length, checkedAt: new Date().toISOString() };
}
