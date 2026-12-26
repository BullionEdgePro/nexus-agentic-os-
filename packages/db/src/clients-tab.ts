/**
 * Owners as clients (SFS staff CRM piece 3, 7 Dec 2026): finding the owner in
 * the add form, the Clients tab, tags on a person, and what a saved draft still
 * needs before Bayut.
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §3
 */
import { listingMissing, personTagsAfter, unitStatusChip, type UnitChip } from "@nexus/shared";
import { getPool, withTenant } from "./client.js";
import { contactServedBy } from "./contacts.js";
import { unitsWhere, type Viewer } from "./workflow-board.js";
import { bayutContextFor, listingContext } from "./portal-listings.js";

export type OwnerMatch = {
  contactId: string;
  name: string;
  phone: string;
  /** In the viewer's own book. False for an exact phone match held elsewhere in the business. */
  inBook: boolean;
};

/** A chat (w) whose tags and dates this viewer may use: any for an admin; staff, not one a colleague holds, unless shared with them. */
const chatSeen = (all: string, emp: string) => `(${all}::boolean or w.employee_id is null or w.employee_id = ${emp}::uuid or ${emp}::uuid = any (coalesce(w.collaborator_ids, '{}')))`;
const NAME = `coalesce(nullif(btrim(ct.display_name), ''), ct.wa_id, ct.external_id)`;

/**
 * Step 1's search: the viewer's own clients by name or number (an admin: every
 * person the business serves), and an exact number match across the whole
 * business, so the same owner is never made twice. At most 10.
 */
export async function findOwners(organizationId: string, viewer: Viewer, q: string, exactWaId: string | null): Promise<OwnerMatch[]> {
  const text = q.trim();
  if (text.length < 2 && !exactWaId) return [];
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ id: string; name: string; wa_id: string | null; in_book: boolean; with_colleague: boolean }>(
      `select ct.id, ${NAME} as name, ct.wa_id,
              (coalesce(ct.owner_employee_id <> $3::uuid, false)
               or exists (select 1 from conversations c where c.contact_id = ct.id and coalesce(c.routed_organization_id, c.organization_id) = $1
                            and c.employee_id <> $3::uuid)) as with_colleague,
              coalesce(ct.owner_employee_id = $3::uuid, false) as in_book
         from contacts ct
        where ${contactServedBy("$1")}
          and (
                (($2::boolean or ct.owner_employee_id = $3::uuid)
                  and length($4) >= 2
                  and (ct.display_name ilike '%' || $4 || '%' or ct.wa_id like '%' || regexp_replace($4, '\\D', '', 'g') || '%'
                       and regexp_replace($4, '\\D', '', 'g') <> ''))
             or ($5::text is not null and ct.wa_id = $5)
              )
        order by (ct.wa_id = $5) desc nulls last, in_book desc, name
        limit 10`,
      [organizationId, viewer.seesAll, viewer.employeeId, text, exactWaId]
    );
    // A colleague's client is recognised, so the owner is not made twice, but not named (26 Dec 2026).
    return rows.map((r) => ({ contactId: r.id, name: !viewer.seesAll && !r.in_book && r.with_colleague ? "Existing client" : r.name, phone: r.wa_id ?? "", inBook: viewer.seesAll || r.in_book }));
  });
}

/** The person the business already has on this number, if any. */
export async function contactByWaId(organizationId: string, waId: string): Promise<{ contactId: string; ownerEmployeeId: string | null } | null> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ id: string; owner_employee_id: string | null }>(
      `select ct.id, ct.owner_employee_id from contacts ct where ${contactServedBy("$1")} and ct.wa_id = $2 limit 1`,
      [organizationId, waId]
    );
    return rows[0] ? { contactId: rows[0].id, ownerEmployeeId: rows[0].owner_employee_id } : null;
  });
}

/** A contact this viewer may name as an owner by id: an admin anyone served, staff only their own book. */
export async function ownerInBook(organizationId: string, viewer: Viewer, contactId: string): Promise<boolean> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select 1 from contacts ct where ct.id = $2 and ${contactServedBy("$1")} and ($3::boolean or ct.owner_employee_id = $4::uuid)`,
      [organizationId, contactId, viewer.seesAll, viewer.employeeId]
    );
    return rows.length > 0;
  });
}

export type ClientUnit = { id: string; reference: string; community: string | null; chip: UnitChip };
export type OwnerClientRow = {
  contactId: string;
  name: string;
  phone: string;
  email: string | null;
  tags: string[];
  lastContactAt: string | null;
  units: ClientUnit[];
};

/**
 * The Clients tab: every person who owns a unit. Staff see the owners in their
 * book or owning a unit they made or are agent of, with only the units they
 * can open on the board; an admin sees every owner and unit.
 */
export async function listClients(organizationId: string, viewer: Viewer): Promise<OwnerClientRow[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{
      id: string;
      name: string;
      wa_id: string | null;
      email: string | null;
      tags: string[] | null;
      last_message_at: Date | null;
      units: { id: string; reference: string; community: string | null; closed_reason: string | null; wanted: boolean; state: string | null; seen: boolean }[];
    }>(
      `with owned as (
         select u.owner_contact_id as contact_id,
                json_agg(json_build_object(
                  'id', u.id, 'reference', u.reference, 'community', u.community, 'closed_reason', u.closed_reason,
                  'wanted', coalesce(p.wanted, false),
                  -- A listing brought in from Bayut is live there though Nexus never sent it.
                  'state', coalesce(p.remote_state, case when u.bayut_import_id is not null then 'live' end),
                  'seen', ($2::boolean or u.agent_employee_id = $3::uuid or u.created_by_employee_id = $3::uuid)
                ) order by u.closed_at nulls first, u.created_at desc) as units,
                bool_or($2::boolean or u.agent_employee_id = $3::uuid or u.created_by_employee_id = $3::uuid) as mine
           from property_units u
           left join unit_portals p on p.unit_id = u.id and p.portal = 'bayut'
          where u.organization_id = $1 and u.owner_contact_id is not null
          group by u.owner_contact_id
       )
       select ct.id, ${NAME} as name, ct.wa_id, case when $2::boolean or ct.owner_employee_id = $3::uuid then ct.attributes->>'email' end as email, o.units,
              -- Staff: from their own chats with the person, never a colleague's (26 Dec 2026).
              case when $2::boolean or ct.owner_employee_id = $3::uuid then ct.last_message_at
                   else (select max(m.created_at) from messages m join conversations w on w.id = m.conversation_id
                          where w.contact_id = ct.id and coalesce(w.routed_organization_id, w.organization_id) = $1 and ${chatSeen("$2", "$3")}) end as last_message_at,
              (select array_agg(distinct t order by t)
                 from conversations w, unnest(coalesce(w.tags, '{}')) t
                where w.contact_id = ct.id and coalesce(w.routed_organization_id, w.organization_id) = $1 and ${chatSeen("$2", "$3")}) as tags
         from owned o
         join contacts ct on ct.id = o.contact_id
        where o.mine or ct.owner_employee_id = $3::uuid
        order by lower(${NAME})`,
      [organizationId, viewer.seesAll, viewer.employeeId]
    );
    return rows.map((r) => ({
      contactId: r.id,
      name: r.name,
      phone: r.wa_id ?? "",
      email: r.email,
      tags: r.tags ?? [],
      lastContactAt: r.last_message_at ? r.last_message_at.toISOString() : null,
      units: r.units
        .filter((u) => u.seen)
        .map((u) => ({
          id: u.id,
          reference: u.reference,
          community: u.community,
          chip: unitStatusChip({ closedReason: u.closed_reason, bayutWanted: u.wanted, bayutState: u.state }),
        })),
    }));
  });
}

/** Tags a person may carry: trimmed, at most 40 characters each, 15 in all, no repeats (as on a chat). */
export function cleanTags(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.some((t) => typeof t !== "string")) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of raw as string[]) {
    const tag = t.trim();
    if (!tag || tag.length > 40 || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out.length > 15 ? null : out;
}

/**
 * Sets a person's tags in this business (spec §3d): tags live on their chats;
 * a new tag goes on their latest chat, a removed one leaves every chat. Staff
 * may tag a person in their book, one whose chat is theirs or shared with them,
 * or the owner of a unit they made or are agent of. Null: not theirs to tag.
 * "no-chat": the person has no chat in this business to keep tags on.
 */
export async function setPersonTags(
  organizationId: string,
  viewer: Viewer,
  contactId: string,
  tags: string[]
): Promise<string[] | "no-chat" | null> {
  return withTenant(organizationId, async () => {
    const db = getPool();
    const { rows: allowed } = await db.query(
      `select 1 from contacts ct
        where ct.id = $2 and ${contactServedBy("$1")}
          and ($3::boolean
               or ct.owner_employee_id = $4::uuid
               or exists (select 1 from conversations c
                           where c.contact_id = ct.id and coalesce(c.routed_organization_id, c.organization_id) = $1
                             and (c.employee_id = $4::uuid or $4::uuid = any (coalesce(c.collaborator_ids, '{}'))))
               or exists (select 1 from property_units u
                           where u.organization_id = $1 and u.owner_contact_id = ct.id
                             and (u.agent_employee_id = $4::uuid or u.created_by_employee_id = $4::uuid)))`,
      [organizationId, contactId, viewer.seesAll, viewer.employeeId]
    );
    if (allowed.length === 0) return null;
    const { rows: chats } = await db.query<{ id: string; tags: string[] | null }>(
      `select w.id, w.tags
         from conversations w
        where w.contact_id = $2 and coalesce(w.routed_organization_id, w.organization_id) = $1 and ${chatSeen("$3", "$4")}
        order by coalesce((select max(m.created_at) from messages m where m.conversation_id = w.id), w.opened_at) desc, w.id
        for update of w`,
      [organizationId, contactId, viewer.seesAll, viewer.employeeId]
    );
    if (chats.length === 0) return "no-chat";
    const before = chats.map((c) => ({ id: c.id, tags: c.tags ?? [] }));
    const after = personTagsAfter(before, before[0].id, tags);
    for (let i = 0; i < after.length; i++) {
      if (after[i].tags.join("\u0000") !== before[i].tags.join("\u0000")) {
        await db.query(`update conversations set tags = $2 where id = $1`, [after[i].id, after[i].tags]);
      }
    }
    const union = new Map<string, string>();
    for (const c of after) for (const t of c.tags) if (!union.has(t.toLowerCase())) union.set(t.toLowerCase(), t);
    return [...union.values()].sort((a, b) => a.localeCompare(b));
  });
}

/** What a saved unit still needs before Bayut, as the add form shows it (as if on Listing & ads). Null: not found. */
export async function unitListingMissing(organizationId: string, viewer: Viewer, unitId: string, today: string): Promise<string[] | null> {
  return withTenant(organizationId, async () => {
    const [unit] = await unitsWhere(organizationId, viewer, "u.id = $4", [unitId]);
    if (!unit) return null;
    return listingMissing(unit, await listingContext(organizationId, unit, today, false), await bayutContextFor(organizationId, unit));
  });
}

/**
 * What the add form needs beside its own fields to say what is still missing
 * (the same rules Save uses): the agency's ORN, the agent's BRN, whether Bayut
 * is connected and whether the agent is linked to a Bayut user.
 */
export async function addFormContext(
  organizationId: string,
  agentEmployeeId: string | null
): Promise<{ orn: string | null; agentBrn: string | null; agentActive: boolean; bayutConnected: boolean; agentOnBayut: boolean }> {
  return withTenant(organizationId, async () => {
    const db = getPool();
    const { rows: s } = await db.query<{ orn: string | null; saved: boolean }>(
      `select orn, bayut_token_sealed is not null as saved from portal_settings where organization_id = $1`,
      [organizationId]
    );
    const { rows: a } = agentEmployeeId
      ? await db.query<{ brn: string | null; is_active: boolean; on_bayut: boolean }>(
          `select e.brn, e.is_active,
                  exists (select 1 from bayut_agents b where b.organization_id = $1 and b.employee_id = e.id) as on_bayut
             from employees e where e.organization_id = $1 and e.id = $2`,
          [organizationId, agentEmployeeId]
        )
      : { rows: [] as { brn: string | null; is_active: boolean; on_bayut: boolean }[] };
    return {
      orn: s[0]?.orn ?? null,
      agentBrn: a[0]?.brn ?? null,
      agentActive: a[0] ? a[0].is_active : true,
      bayutConnected: s[0]?.saved === true,
      agentOnBayut: a[0]?.on_bayut === true,
    };
  });
}

/**
 * Asking prices of the business's own open listings like this one (piece 4's
 * price check): same purpose and property type, the same community (any case),
 * the same bedrooms. Units made in Nexus and listings brought in from Bayut alike.
 */
export async function similarListingPrices(
  organizationId: string,
  like: { purpose: "rent" | "sale"; propertyType: string; community: string; bedrooms: number | null }
): Promise<number[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ price: string }>(
      `select u.price_aed::text as price
         from property_units u
        where u.organization_id = $1 and u.closed_at is null and u.price_aed is not null
          and u.purpose = $2 and u.property_type = $3
          and lower(btrim(u.community)) = lower(btrim($4))
          and u.bedrooms is not distinct from $5::int
        limit 500`,
      [organizationId, like.purpose, like.propertyType, like.community, like.bedrooms]
    );
    return rows.map((r) => Number(r.price)).filter((n) => Number.isFinite(n) && n > 0);
  });
}
