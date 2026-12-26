import { getPool } from "./client.js";
import type { ConversationSourceKind, CustomerChip, CustomerFilter, CustomersPage, CustomerRow } from "@nexus/shared";
import { CHAT_SOURCE_DETAIL, CHAT_SOURCE_KIND, NEEDS_CONFIRMING, chatSourceJoins } from "./chat-source.js";

/**
 * THE CUSTOMERS TAB (7 Dec 2026).
 *
 * The owner: "customer tab remove all unnecessary contact their make only
 * customer from bayut, meta, dubizle, came for outsource not the staff or
 * someone contact be smart to do that". Asked who counts: "Anyone from outside".
 *
 * A person is a customer of this business when they wrote to it themselves (an
 * imported list never did), are not marked "not a customer", are not one of the
 * team, and are not only the owner of a unit (an owner who also came by a
 * portal, an ad or a campaign is both). Where they came from is their FIRST
 * chat in this business that they wrote in, by the rule the inbox uses
 * (chat-source.ts), so the two screens never disagree.
 *
 * A chat on a staff member's own number that nothing explains (a friend, a
 * relative) waits as "to confirm" until that person says "Customer".
 *
 * A staff member sees the people in their book and the people whose chats are
 * theirs or shared with them — the inbox's own rule. An admin sees everyone,
 * and "Nobody's yet": customers with no book owner and no assigned chat.
 * Every count is over what the viewer may see.
 */

export type { CustomerFilter };

export const CUSTOMER_FILTERS: CustomerFilter[] = [
  "all",
  "bayut",
  "dubizzle",
  "property_finder",
  "ad",
  "campaign",
  "staff_link",
  "direct",
  "nobodys",
  "to_confirm",
];

export type { CustomersPage, CustomerRow };

const PORTAL_OR_PAID = `('bayut', 'dubizzle', 'property_finder', 'ad', 'campaign')`;

/**
 * The viewer's people, with every verdict the list needs. Parameters:
 * $1 business, $2 viewer (null = admin), $3 name pattern, $4 number pattern,
 * $5 local-number pattern (05… searched as 9715…).
 */
export const VIEWER_PEOPLE_SQL = `
  with chats as materialized (
    select c.id, c.contact_id, c.employee_id, coalesce(c.collaborator_ids, '{}') as collaborator_ids,
           coalesce(c.tags, '{}') as tags, c.first_inbound_at, c.origin_unit_id,
           ${CHAT_SOURCE_KIND("c")} as kind,
           ${CHAT_SOURCE_DETAIL("c")} as detail,
           ${NEEDS_CONFIRMING("c")} as needs_confirming
      from conversations c
      ${chatSourceJoins("c")}
     where coalesce(c.routed_organization_id, c.organization_id) = $1
  ),
  colleagues as (
    select distinct regexp_replace(e.whatsapp_number, '[^0-9]', '', 'g') as wa
      from employees e
     where e.organization_id = $1 and e.is_active and e.whatsapp_number is not null
  ),
  -- One pass over the chats, per person: no per-person rescans.
  per_person as (
    select w.contact_id,
           bool_or(w.first_inbound_at is not null and not w.needs_confirming) as confirmed,
           bool_or(w.employee_id is not null) as has_assigned,
           bool_or($2::uuid is not null and (w.employee_id = $2::uuid or $2::uuid = any (w.collaborator_ids))) as viewer_chat,
           (array_agg(w.id order by w.first_inbound_at, w.id) filter (where w.first_inbound_at is not null))[1] as origin_id
      from chats w
     group by w.contact_id
  ),
  owners as (
    select distinct pu.owner_contact_id as contact_id
      from property_units pu
     where pu.organization_id = $1 and pu.owner_contact_id is not null
  ),
  people as (
    select ct.id as contact_id, ct.wa_id, coalesce(ct.display_name, ct.external_id) as name,
           ct.last_message_at, ct.owner_employee_id,
           o.id as conversation_id, o.kind, o.detail, o.first_inbound_at, o.origin_unit_id,
           case when o.kind in ('bayut', 'dubizzle', 'property_finder', 'ad', 'campaign', 'staff_link')
                then o.kind else 'direct' end as chip,
           pp.confirmed, pp.has_assigned,
           (ow.contact_id is not null) as owns_unit
      from per_person pp
      join chats o on o.id = pp.origin_id
      join contacts ct on ct.id = pp.contact_id
      left join owners ow on ow.contact_id = ct.id
     where ct.not_a_customer_at is null
       and not exists (
         select 1 from colleagues cl
          where length(cl.wa) >= 8 and cl.wa = regexp_replace(coalesce(ct.wa_id, ''), '[^0-9]', '', 'g'))
       and ($2::uuid is null
            or ct.owner_employee_id = $2::uuid
            or pp.viewer_chat)
       and ($3::text is null
            or lower(coalesce(ct.display_name, '')) like $3
            or ($4::text is not null and ct.wa_id like $4)
            or ($5::text is not null and ct.wa_id like $5))
  ),
  scoped as materialized (
    select p.*,
           (p.owns_unit and p.chip not in ${PORTAL_OR_PAID}) as client_only,
           (p.confirmed and not (p.owns_unit and p.chip not in ${PORTAL_OR_PAID})) as is_customer,
           (not p.confirmed and not (p.owns_unit and p.chip not in ${PORTAL_OR_PAID})) as is_waiting,
           (p.owner_employee_id is null and not p.has_assigned) as is_nobodys
      from people p
  )`;

function filterSql(filter: CustomerFilter): string {
  switch (filter) {
    case "all":
      return "is_customer";
    case "to_confirm":
      return "is_waiting";
    case "nobodys":
      return "is_customer and is_nobodys";
    default:
      return `is_customer and chip = '${filter}'`;
  }
}

function searchParams(search: string | undefined): [string | null, string | null, string | null] {
  const text = search?.trim().toLowerCase() ?? "";
  if (!text) return [null, null, null];
  const digits = text.replace(/[^0-9]/g, "");
  const local = digits.length >= 4 && digits.startsWith("0") ? `%971${digits.slice(1)}%` : null;
  return [`%${text}%`, digits.length >= 3 ? `%${digits}%` : null, local];
}

interface Row {
  contact_id: string;
  name: string | null;
  wa_id: string | null;
  conversation_id: string;
  kind: string;
  detail: string | null;
  chip: string;
  first_inbound_at: Date | string;
  unit_id: string | null;
  unit_reference: string | null;
  last_message_at: Date | string | null;
  tags: string[] | null;
  next_follow_up_at: Date | string | null;
}

const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : new Date(value).toISOString();

export async function listCustomers(
  organizationId: string,
  opts: { viewer: string | null; filter?: CustomerFilter; search?: string; limit?: number; offset?: number }
): Promise<CustomersPage> {
  const filter = opts.filter ?? "all";
  if (!CUSTOMER_FILTERS.includes(filter)) throw new Error(`Unknown filter: ${filter}`);
  const viewer = opts.viewer ?? null;
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 100), 1), 200);
  const offset = Math.max(Math.trunc(opts.offset ?? 0), 0);
  const params = [organizationId, viewer, ...searchParams(opts.search)];

  // "Nobody's yet" is an admin's view.
  const effective: CustomerFilter = filter === "nobodys" && viewer ? "all" : filter;
  const empty = filter === "nobodys" && viewer !== null;

  // One query: the counts and the page share one pass over the chats.
  const { rows: combined } = await getPool().query<Row & Record<string, string>>(
    `${VIEWER_PEOPLE_SQL},
     tally as (
       select count(*) filter (where is_customer) as n_all,
              count(*) filter (where is_customer and chip = 'bayut') as n_bayut,
              count(*) filter (where is_customer and chip = 'dubizzle') as n_dubizzle,
              count(*) filter (where is_customer and chip = 'property_finder') as n_property_finder,
              count(*) filter (where is_customer and chip = 'ad') as n_ad,
              count(*) filter (where is_customer and chip = 'campaign') as n_campaign,
              count(*) filter (where is_customer and chip = 'staff_link') as n_staff_link,
              count(*) filter (where is_customer and chip = 'direct') as n_direct,
              count(*) filter (where is_waiting) as n_to_confirm,
              count(*) filter (where is_customer and is_nobodys) as n_nobodys
         from scoped
     )
     select tally.*, page.*
       from tally
       left join lateral (
         select s.contact_id, s.name, s.wa_id, s.conversation_id, s.kind, s.detail, s.chip, s.first_inbound_at,
                u.id as unit_id, u.reference as unit_reference, s.last_message_at,
                (select coalesce(array_agg(distinct t order by t), '{}')
                   from conversations w, unnest(coalesce(w.tags, '{}')) t
                  where w.contact_id = s.contact_id
                    and coalesce(w.routed_organization_id, w.organization_id) = $1
                    -- A person two staff share: each sees their own tags and follow-ups (26 Dec 2026).
                    and ($2::uuid is null or w.employee_id = $2::uuid or $2::uuid = any (coalesce(w.collaborator_ids, '{}')))) as tags,
                (select min(tk.due_at) from tasks tk
                  where tk.status = 'open' and tk.due_at is not null
                    and ($2::uuid is null or tk.employee_id = $2::uuid or $2::uuid = any (coalesce(tk.helper_employee_ids, '{}')))
                    and ((tk.contact_id = s.contact_id and tk.organization_id = $1)
                         or tk.conversation_id in (select w.id from conversations w
                                                    where w.contact_id = s.contact_id
                                                      and coalesce(w.routed_organization_id, w.organization_id) = $1))) as next_follow_up_at
           from scoped s
           left join property_units u on u.id = s.origin_unit_id and u.organization_id = $1
          where ${empty ? "false" : filterSql(effective)}
          order by s.last_message_at desc nulls last, s.contact_id
          limit ${limit} offset ${offset}
       ) page on true`,
    params
  );
  const rowsResult = { rows: combined.filter((row) => row.contact_id) };

  const c: Record<string, unknown> = combined[0] ?? {};
  const n = (key: string) => Number(c[`n_${key}`] ?? 0);
  const counts = {
    all: n("all"),
    bayut: n("bayut"),
    dubizzle: n("dubizzle"),
    property_finder: n("property_finder"),
    ad: n("ad"),
    campaign: n("campaign"),
    staff_link: n("staff_link"),
    direct: n("direct"),
  };
  const nobodys = viewer ? null : n("nobodys");
  const toConfirm = n("to_confirm");
  const total = empty
    ? 0
    : effective === "all"
      ? counts.all
      : effective === "to_confirm"
        ? toConfirm
        : effective === "nobodys"
          ? (nobodys ?? 0)
          : counts[effective];

  return {
    rows: rowsResult.rows.map((row) => ({
      contactId: row.contact_id,
      name: row.name,
      waId: row.wa_id,
      conversationId: row.conversation_id,
      source: { kind: row.kind as ConversationSourceKind, detail: row.detail ?? null },
      chip: row.chip as CustomerChip,
      firstWroteAt: iso(row.first_inbound_at) as string,
      unit: row.unit_id && row.unit_reference ? { id: row.unit_id, reference: row.unit_reference } : null,
      lastMessageAt: iso(row.last_message_at),
      tags: row.tags ?? [],
      nextFollowUpAt: iso(row.next_follow_up_at),
    })),
    total,
    counts,
    toConfirm,
    nobodys,
  };
}

/**
 * May this viewer see this person on Customers? Admin (null): anyone this
 * business has a chat with. Staff: in their book, or a chat of theirs.
 */
export async function customerVisibleTo(organizationId: string, contactId: string, viewer: string | null): Promise<boolean> {
  const { rows } = await getPool().query(
    `select 1
       from contacts ct
      where ct.id = $2
        and exists (select 1 from conversations c
                     where c.contact_id = ct.id
                       and coalesce(c.routed_organization_id, c.organization_id) = $1)
        and ($3::uuid is null
             or ct.owner_employee_id = $3::uuid
             or exists (select 1 from conversations c
                         where c.contact_id = ct.id
                           and coalesce(c.routed_organization_id, c.organization_id) = $1
                           and (c.employee_id = $3::uuid or $3::uuid = any (coalesce(c.collaborator_ids, '{}')))))`,
    [organizationId, contactId, viewer]
  );
  return rows.length > 0;
}

/**
 * Is this person a colleague's, and not also this staff member's (26 Dec 2026)?
 * In a colleague's book, or chatting with one; and not in their own book, no
 * chat of theirs or shared with them, and not the owner of a unit of theirs.
 * Used before a staff member adds, claims, books or files a task on somebody
 * they reached by a typed number or an id. Somebody nobody has is free.
 */
export async function colleagueHasContact(organizationId: string, contactId: string, employeeId: string): Promise<boolean> {
  const { rows } = await getPool().query<{ held: boolean; mine: boolean }>(
    `select (coalesce(ct.owner_employee_id <> $3::uuid, false)
             or exists (select 1 from conversations c
                         where c.contact_id = ct.id and coalesce(c.routed_organization_id, c.organization_id) = $1
                           and c.employee_id <> $3::uuid)) as held,
            (coalesce(ct.owner_employee_id = $3::uuid, false)
             or exists (select 1 from conversations c
                         where c.contact_id = ct.id and coalesce(c.routed_organization_id, c.organization_id) = $1
                           and (c.employee_id = $3::uuid or $3::uuid = any (coalesce(c.collaborator_ids, '{}'))))
             or exists (select 1 from property_units u
                         where u.organization_id = $1 and u.owner_contact_id = ct.id
                           and (u.agent_employee_id = $3::uuid or u.created_by_employee_id = $3::uuid))) as mine
       from contacts ct where ct.id = $2`,
    [organizationId, contactId, employeeId]
  );
  return rows[0] ? rows[0].held && !rows[0].mine : false;
}

/**
 * A chat brought in by a staff member's history import that a person was
 * already answering counts as confirmed — the backfill's rule for every chat
 * that existed before 117, so reconnecting a line never empties anyone's
 * Customers list (review, 7 Dec 2026). Returns whether it was confirmed now.
 */
export async function confirmIfAnswered(conversationId: string): Promise<boolean> {
  const { rowCount } = await getPool().query(
    `update conversations c
        set confirmed_customer_at = now()
      where c.id = $1
        and c.confirmed_customer_at is null
        and c.first_inbound_at is not null
        and exists (select 1 from messages m
                     where m.conversation_id = c.id
                       and m.direction = 'outbound'
                       and m.sender_type = 'human_agent')`,
    [conversationId]
  );
  return (rowCount ?? 0) > 0;
}

/**
 * "Customer" on a chat waiting to be confirmed: every such chat of theirs in
 * this business is confirmed, if the viewer may see them. Returns how many.
 */
export async function confirmCustomer(organizationId: string, contactId: string, viewer: string | null): Promise<number> {
  if (!(await customerVisibleTo(organizationId, contactId, viewer))) return 0;
  const { rowCount } = await getPool().query(
    `update conversations
        set confirmed_customer_at = now()
      where id in (
        select c.id
          from conversations c
          ${chatSourceJoins("c")}
         where coalesce(c.routed_organization_id, c.organization_id) = $1
           and c.contact_id = $2
           and c.first_inbound_at is not null
           and ${NEEDS_CONFIRMING("c")})`,
    [organizationId, contactId]
  );
  return rowCount ?? 0;
}
