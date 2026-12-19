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
 * list and the Customers tab never disagree.
 *
 * ONLY CUSTOMERS AND BAYUT/DUBIZZLE (8 Dec 2026). The owner: "need attension
 * if all came from customer only and bayut,dubdrizzle no morethn that". So the
 * list holds customers' chats (new, waiting) and Bayut/dubizzle problems on
 * units, nothing else: follow-ups live on Follow-ups, viewings on Appointments,
 * tags on Customers and Clients. And admins see this same list now (viewer
 * null = the whole business), instead of the sweep's checks.
 *
 * Run inside withTenant(organizationId, …).
 */

const KIND_ORDER: AttentionKind[] = ["new_customer", "waiting", "unit"];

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

/**
 * Whether the viewer ($2) can open chat `c`: theirs, or shared with them. A chat
 * that belongs to nobody is the admin's until assigned, and the API answers a
 * staff member "not found" for it (conversationVisibleTo). Such an item keeps
 * the person and drops the chat, so its button opens the person instead. An
 * admin ($2 null) can open every chat.
 */
const CAN_OPEN_SQL = `($2::uuid is null or c.employee_id = $2::uuid or $2::uuid = any (coalesce(c.collaborator_ids, '{}')))`;

const PEOPLE_PARAMS = (organizationId: string, viewer: string | null) => [organizationId, viewer, null, null, null];

/**
 * The viewer's customers in this business (piece 1's rule) and where each came
 * from, read ONCE and passed to the chat queries as an id list. Joined inside
 * those queries instead, the planner guessed a dozen people where there were
 * 1,700 and compared every customer with every chat (2.2 million comparisons,
 * 1.2 s over 2,600 people, measured 7 Dec).
 */
async function viewerCustomers(organizationId: string, viewer: string | null): Promise<Map<string, CustomerChip>> {
  const { rows } = await getPool().query<{ contact_id: string; chip: CustomerChip }>(
    `${VIEWER_PEOPLE_SQL}
     select contact_id, chip from scoped where is_customer`,
    PEOPLE_PARAMS(organizationId, viewer)
  );
  return new Map(rows.map((row) => [row.contact_id, row.chip]));
}

/** 1–2. Their customers' chats that no person has answered yet, or where the customer wrote last. */
async function chatsWaiting(
  organizationId: string,
  viewer: string | null,
  customers: Map<string, CustomerChip>
): Promise<AttentionItem[]> {
  if (customers.size === 0) return [];
  const { rows } = await getPool().query<{
    conversation_id: string;
    contact_id: string;
    name: string;
    first_inbound_at: Date;
    is_new: boolean;
    last_at: Date;
    can_open: boolean;
  }>(
    `with theirs as (
       select c.id as conversation_id, c.contact_id, ${PERSON_LABEL("ct")} as name, c.first_inbound_at,
              (c.first_inbound_at > now() - make_interval(days => ${NEW_FOR_DAYS})
               and not exists (select 1 from messages m
                                where m.conversation_id = c.id and m.sender_type = 'human_agent')) as is_new,
              last.sender_type as last_sender, last.created_at as last_at,
              ${CAN_OPEN_SQL} as can_open
         from conversations c
         join contacts ct on ct.id = c.contact_id
         join lateral (
           select m.sender_type, m.created_at
             from messages m
            where m.conversation_id = c.id
            -- The same tiebreak as services/operators.ts: a reply on the same
            -- microsecond as the message it answers is the later one.
            order by m.created_at desc, case when m.direction = 'outbound' then 0 else 1 end
            limit 1
         ) last on true
        where coalesce(c.routed_organization_id, c.organization_id) = $1
          and c.contact_id = any ($3::uuid[])
          and c.first_inbound_at is not null
          and c.status in ('open', 'pending')
          and ${NOT_SNOOZED_SQL}
          and not exists (select 1 from lead_assessments la
                           where la.conversation_id = c.id and la.category = 'inbound_pitch')
          -- Theirs: assigned to them, shared with them, or nobody's chat of a person in their book.
          -- An admin ($2 null): every customer's chat in the business.
          and ($2::uuid is null
               or c.employee_id = $2::uuid
               or $2::uuid = any (coalesce(c.collaborator_ids, '{}'))
               or (c.employee_id is null and ct.owner_employee_id = $2::uuid))
     )
     select conversation_id, contact_id, name, first_inbound_at, is_new, last_at, can_open
       from theirs
      where is_new
         or (last_sender = 'contact' and last_at < now() - make_interval(hours => ${WAITING_HOURS}))`,
    [organizationId, viewer, [...customers.keys()]]
  );
  return rows.map((row) => ({
    kind: row.is_new ? "new_customer" : "waiting",
    id: row.conversation_id,
    conversationId: row.can_open ? row.conversation_id : null,
    contactId: row.contact_id,
    name: row.name,
    chip: customers.get(row.contact_id) ?? null,
    problem: null,
    reason: null,
    at: iso(row.is_new ? row.first_inbound_at : row.last_at),
    isClient: false,
  }));
}

/**
 * 3. Problems on units they are the agent on (an admin: every unit): Bayut refused it (or refused its
 * last change while it stays live or waits for Bayut), its permit ends within 14 days of Dubai's
 * today or has ended, or another listing on Bayut has the same DLD permit (11 Dec 2026: five
 * SFS permits were each on Bayut twice; Bayut keeps one listing per permit and deactivates the
 * other). The other listing counts open or closed (a closed card brought in from Bayut stays on
 * Bayut); the reason names it. A failed send is a connection fault the sync retries, so
 * it is not the agent's to act on. dubizzle goes out through Bayut's connection.
 */
async function unitProblems(organizationId: string, viewer: string | null): Promise<AttentionItem[]> {
  const { rows } = await getPool().query<{
    id: string;
    reference: string;
    problem: "refused" | "permit" | "duplicate";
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
            and (up.remote_state = 'refused' or (up.remote_state in ('live', 'pending') and up.remote_message is not null))
          order by (up.portal = 'bayut') desc
          limit 1
       ) p on true
      where u.organization_id = $1 and ($2::uuid is null or u.agent_employee_id = $2::uuid) and u.closed_at is null
     union all
     select u.id, u.reference, 'permit', null, (u.permit_expires_on::timestamp at time zone 'Asia/Dubai')
       from property_units u
      where u.organization_id = $1 and ($2::uuid is null or u.agent_employee_id = $2::uuid) and u.closed_at is null
        and u.permit_expires_on is not null
        and u.permit_expires_on <= (now() at time zone 'Asia/Dubai')::date + ${PERMIT_WARN_DAYS}
     union all
     select u.id, u.reference, 'duplicate', other.name, u.updated_at
       from property_units u
       join lateral (
         select coalesce(nullif(o.reference, ''), o.title) as name
           from property_units o
          where o.organization_id = u.organization_id and o.id <> u.id
            and regexp_replace(coalesce(o.permit_number, ''), '\\D', '', 'g') = regexp_replace(u.permit_number, '\\D', '', 'g')
            and (exists (select 1 from unit_portals op where op.unit_id = o.id and op.portal in ('bayut', 'dubizzle')
                                and op.remote_state in ('live', 'pending', 'draft'))
              or o.bayut_import->'portals'->>'bayut' in ('active', 'pending', 'draft')
              or o.bayut_import->'portals'->>'dubizzle' in ('active', 'pending', 'draft'))
          order by o.created_at
          limit 1
       ) other on true
      where u.organization_id = $1 and ($2::uuid is null or u.agent_employee_id = $2::uuid) and u.closed_at is null
        and regexp_replace(coalesce(u.permit_number, ''), '\\D', '', 'g') <> ''
        and (exists (select 1 from unit_portals op where op.unit_id = u.id and op.portal in ('bayut', 'dubizzle')
                                and op.remote_state in ('live', 'pending', 'draft'))
              or u.bayut_import->'portals'->>'bayut' in ('active', 'pending', 'draft')
              or u.bayut_import->'portals'->>'dubizzle' in ('active', 'pending', 'draft'))`,
    [organizationId, viewer]
  );
  return rows.map((row) => ({
    kind: "unit",
    id: row.id,
    conversationId: null,
    contactId: null,
    name: row.reference,
    chip: null,
    problem: row.problem,
    reason: row.reason,
    at: iso(row.at),
    isClient: false,
  }));
}

export async function listAttention(organizationId: string, viewer: string | null): Promise<AttentionList> {
  // One connection under the tenant: the groups run one after another.
  const customers = await viewerCustomers(organizationId, viewer);
  const all: AttentionItem[] = [
    ...(await chatsWaiting(organizationId, viewer, customers)),
    ...(await unitProblems(organizationId, viewer)),
  ];
  all.sort(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.at.localeCompare(b.at) || a.id.localeCompare(b.id)
  );
  // Counted before the cut, so a dashboard never says 200 for 250 (audit 19 Dec 2026).
  const kinds: Partial<Record<AttentionKind, number>> = {};
  for (const item of all) kinds[item.kind] = (kinds[item.kind] ?? 0) + 1;
  const dayAgo = Date.now() - 24 * 3600e3;
  const longWaiting = all.filter(
    (item) => (item.kind === "waiting" || item.kind === "new_customer") && item.at && new Date(item.at).getTime() < dayAgo
  ).length;
  return { items: all.slice(0, LIMIT), total: all.length, kinds, longWaiting, checkedAt: new Date().toISOString() };
}
