import { randomBytes } from "node:crypto";
import {
  BAYUT_PORTALS,
  bayutProblems,
  portalProblems,
  portalProblemSentence,
  toPortalListing,
  type BayutContext,
  type BayutPortal,
  type BoardUnit,
  type PortalListing,
  type PortalTarget,
} from "@nexus/shared";
import { getPool, withAllTenants, withTenant } from "./client.js";
import { unitsWhere, type Actor, type Viewer } from "./workflow-board.js";

/**
 * Portal listings (7 Nov 2026): a unit's photos, its publish switches, the
 * business's ORN and feed address, each agent's BRN, and what the portals are
 * given.
 *
 * WHAT IS PUBLISHED IS DECIDED WHEN IT IS READ: a unit is in a portal's output
 * only while it is wanted there AND ready (portalProblems, @nexus/shared). A
 * permit that expires overnight or a card that closes leaves the portals with
 * no job and no stale flag, and comes back when fixed if still wanted.
 *
 * Two lookups have no business to start from — the feed, which arrives with a
 * token, and a public photo, which arrives with its id. Each looks across
 * businesses for that one row and then works inside the business it found.
 *
 * Spec: docs/superpowers/specs/2026-11-07-portal-listings-design.md §2, §3, §5, §6
 */

export const MAX_PHOTOS = 30;
const TOO_MANY = "A unit has at most 30 photos.";
export const POCKET_STAYS_OFF = "A pocket listing stays off the portals — turn Pocket off to publish it.";
const BAD_ORDER = "The order must list each of this unit's photos once.";

type Refused = { refused: string };
const actorIds = (actor: Actor): [string | null, string | null] =>
  "employeeId" in actor ? [actor.employeeId, null] : [null, actor.adminId];
const EVERYONE: Viewer = { employeeId: null, seesAll: true };

/**
 * The open unit, locked AND marked changed for a change to its listing; false
 * when there is none or it is closed. A photo or a switch is a change to what
 * the portals show, so it moves the listing's "last updated" on as an edit does
 * (final review) — one statement both locks the row and records it.
 */
async function touchOpenUnit(organizationId: string, unitId: string, actor: Actor): Promise<boolean> {
  const [employeeId, adminId] = actorIds(actor);
  const { rowCount } = await getPool().query(
    `update property_units set updated_at = now(), updated_by_employee_id = $3, updated_by_admin_id = $4
      where organization_id = $1 and id = $2 and closed_at is null`,
    [organizationId, unitId, employeeId, adminId]
  );
  return (rowCount ?? 0) > 0;
}

/** Adds a photo at the end. null: no such open unit. */
export async function addUnitPhoto(
  organizationId: string,
  unitId: string,
  photo: { bytes: Uint8Array; width: number; height: number },
  actor: Actor
): Promise<{ id: string } | Refused | null> {
  return withTenant(organizationId, async () => {
    if (!(await touchOpenUnit(organizationId, unitId, actor))) return null;
    const { rows: count } = await getPool().query<{ n: number }>(`select count(*)::int as n from unit_photos where unit_id = $1`, [unitId]);
    if (count[0].n >= MAX_PHOTOS) return { refused: TOO_MANY };
    const [employeeId, adminId] = actorIds(actor);
    const { rows } = await getPool().query<{ id: string }>(
      `insert into unit_photos (organization_id, unit_id, position, bytes, width, height, size, uploaded_by_employee_id, uploaded_by_admin_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [organizationId, unitId, count[0].n, Buffer.from(photo.bytes), photo.width, photo.height, photo.bytes.byteLength, employeeId, adminId]
    );
    return { id: String(rows[0].id) };
  });
}

/** A photo's bytes for the signed-in board; null when it is not this unit's. */
export async function unitPhotoBytes(organizationId: string, unitId: string, photoId: string): Promise<Uint8Array<ArrayBuffer> | null> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ bytes: Buffer }>(
      `select bytes from unit_photos where organization_id = $1 and unit_id = $2 and id = $3`,
      [organizationId, unitId, photoId]
    );
    return rows[0] ? new Uint8Array(rows[0].bytes) : null;
  });
}

/** Puts the photos in this order; every photo exactly once, or nothing changes. */
export async function orderUnitPhotos(organizationId: string, unitId: string, ids: string[], actor: Actor): Promise<true | Refused | null> {
  return withTenant(organizationId, async () => {
    if (!(await touchOpenUnit(organizationId, unitId, actor))) return null;
    const { rows } = await getPool().query<{ id: string }>(`select id from unit_photos where unit_id = $1`, [unitId]);
    const have = new Set(rows.map((r) => String(r.id)));
    if (ids.length !== have.size || new Set(ids).size !== ids.length || !ids.every((x) => have.has(x))) return { refused: BAD_ORDER };
    // The (unit, position) rule is checked at commit, so the swap may pass through clashes.
    await getPool().query(
      `update unit_photos p set position = (o.ord - 1)::int
         from unnest($2::uuid[]) with ordinality as o(id, ord)
        where p.unit_id = $1 and p.id = o.id`,
      [unitId, ids]
    );
    return true;
  });
}

/** Removes a photo and closes the gap it leaves. */
export async function removeUnitPhoto(organizationId: string, unitId: string, photoId: string, actor: Actor): Promise<boolean> {
  return withTenant(organizationId, async () => {
    if (!(await touchOpenUnit(organizationId, unitId, actor))) return false;
    const { rowCount } = await getPool().query(`delete from unit_photos where unit_id = $1 and id = $2`, [unitId, photoId]);
    if (!rowCount) return false;
    await getPool().query(
      `update unit_photos p set position = r.n
         from (select id, (row_number() over (order by position) - 1)::int as n from unit_photos where unit_id = $1) r
        where p.id = r.id and p.position <> r.n`,
      [unitId]
    );
    return true;
  });
}

/** The ORN, the agent's BRN and the photo count: what the rule needs beside the card. Pocket shares use the same. */
export async function listingContext(organizationId: string, unit: BoardUnit, today: string, closed: boolean) {
  const { rows: s } = await getPool().query<{ orn: string | null }>(`select orn from portal_settings where organization_id = $1`, [organizationId]);
  const { rows: a } = unit.agent
    ? await getPool().query<{ brn: string | null; is_active: boolean }>(
        `select brn, is_active from employees where organization_id = $1 and id = $2`,
        [organizationId, unit.agent.id]
      )
    : { rows: [] as { brn: string | null; is_active: boolean }[] };
  return {
    today,
    orn: s[0]?.orn ?? null,
    agentBrn: a[0]?.brn ?? null,
    agentActive: a[0] ? a[0].is_active : true,
    photoCount: unit.photos.length,
    closed,
  };
}

/**
 * What Bayut's own rule needs beside the card (23 Nov 2026): whether the business
 * has saved a Bayut token, the unit's Bayut location, and the Bayut user its
 * agent is linked to. The caller runs it inside withTenant.
 * Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §5, §6, §8
 */
export async function bayutContextFor(organizationId: string, unit: BoardUnit): Promise<BayutContext> {
  const { rows: s } = await getPool().query<{ saved: boolean }>(
    `select bayut_token_sealed is not null as saved from portal_settings where organization_id = $1`,
    [organizationId]
  );
  const { rows: link } = unit.agent
    ? await getPool().query<{ bayut_user_id: number }>(
        `select bayut_user_id from bayut_agents where organization_id = $1 and employee_id = $2`,
        [organizationId, unit.agent.id]
      )
    : { rows: [] as { bayut_user_id: number }[] };
  return {
    tokenSaved: s[0]?.saved === true,
    locationId: unit.bayutLocation?.id ?? null,
    userId: link[0] ? Number(link[0].bayut_user_id) : null,
  };
}

const isBayutPortal = (portal: PortalTarget): portal is BayutPortal => (BAYUT_PORTALS as readonly PortalTarget[]).includes(portal);

/**
 * Turns a portal on or off for a unit. On is refused, in the rule's words,
 * unless the unit is ready — for Bayut and dubizzle, by Bayut's rule too, in the
 * same sentence (23 Nov 2026); off is always allowed. "closed" for a closed card.
 */
export const BROUGHT_IN_STAYS_OFF =
  "This listing is on Bayut already: it was brought in from Bayut. Turning it on here would put it on Bayut twice. To remove it from Bayut, use Take off Bayut on this card.";

export async function setUnitPortal(
  organizationId: string,
  unitId: string,
  portal: PortalTarget,
  wanted: boolean,
  actor: Actor,
  viewer: Viewer,
  today: string
): Promise<BoardUnit | Refused | "closed" | null> {
  return withTenant(organizationId, async () => {
    const [current] = await unitsWhere(organizationId, viewer, "u.id = $4", [unitId]);
    if (!current) return null;
    if (current.closed) return "closed";
    // A pocket listing is off-market: its switches only ever go off (pocket listings, 7 Nov 2026).
    if (wanted && current.pocket.on) return { refused: POCKET_STAYS_OFF };
    // A card brought in from Bayut is that listing already: on here would list it twice (5 Dec 2026).
    if (wanted && isBayutPortal(portal) && current.bayutImport) return { refused: BROUGHT_IN_STAYS_OFF };
    if (wanted) {
      const problems = portalProblems(current, await listingContext(organizationId, current, today, false));
      if (isBayutPortal(portal)) problems.push(...bayutProblems(current, await bayutContextFor(organizationId, current)));
      const sentence = portalProblemSentence(problems);
      if (sentence) return { refused: sentence };
    }
    const [employeeId, adminId] = actorIds(actor);
    if (!(await touchOpenUnit(organizationId, unitId, actor))) return "closed";
    // Bayut and dubizzle go on together: one listing on Bayut's side, published on both (owner, 7 Dec
    // 2026). Off is one portal, so one can still be taken down alone.
    const portals: PortalTarget[] = wanted && isBayutPortal(portal) ? [...BAYUT_PORTALS] : [portal];
    for (const p of portals) {
      await getPool().query(
        `insert into unit_portals (organization_id, unit_id, portal, wanted, changed_by_employee_id, changed_by_admin_id)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (unit_id, portal) do update
           set wanted = excluded.wanted, changed_at = now(),
               changed_by_employee_id = excluded.changed_by_employee_id, changed_by_admin_id = excluded.changed_by_admin_id,
               -- A person's switch now, not one Bayut turned off (31 Dec 2026).
               remote_message = case when unit_portals.remote_message like 'Bayut took it off on %' then null else unit_portals.remote_message end`,
        [organizationId, unitId, p, wanted, employeeId, adminId]
      );
    }
    const [after] = await unitsWhere(organizationId, viewer, "u.id = $4", [unitId]);
    const { closed: _closed, ...card } = after;
    return card;
  });
}

export type PortalSettings = { orn: string | null; feedToken: string | null; feedLastReadAt: string | null; feedLastReadBy: string | null };

export async function portalSettings(organizationId: string): Promise<PortalSettings> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ orn: string | null; feed_token: string | null; feed_last_read_at: Date | null; feed_last_read_by: string | null }>(
      `select orn, feed_token, feed_last_read_at, feed_last_read_by from portal_settings where organization_id = $1`,
      [organizationId]
    );
    const r = rows[0];
    return {
      orn: r?.orn ?? null,
      feedToken: r?.feed_token ?? null,
      feedLastReadAt: r?.feed_last_read_at ? new Date(r.feed_last_read_at).toISOString() : null,
      feedLastReadBy: r?.feed_last_read_by ?? null,
    };
  });
}

export async function setPortalOrn(organizationId: string, orn: string | null): Promise<void> {
  return withTenant(organizationId, async () => {
    await getPool().query(
      `insert into portal_settings (organization_id, orn) values ($1, $2)
       on conflict (organization_id) do update set orn = excluded.orn`,
      [organizationId, orn]
    );
  });
}

/** A new feed address; the old one stops working at once. */
export async function newPortalFeed(organizationId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  return withTenant(organizationId, async () => {
    await getPool().query(
      `insert into portal_settings (organization_id, feed_token, feed_created_at) values ($1, $2, now())
       on conflict (organization_id) do update
         set feed_token = excluded.feed_token, feed_created_at = now(), feed_last_read_at = null, feed_last_read_by = null`,
      [organizationId, token]
    );
    return token;
  });
}

/** The business a feed token belongs to: one lookup across businesses. */
export async function feedByToken(token: string): Promise<{ organizationId: string; timezone: string } | null> {
  return withAllTenants("portal feed: the token names its business", async () => {
    const { rows } = await getPool().query<{ organization_id: string; timezone: string }>(
      `select ps.organization_id, o.timezone from portal_settings ps join organizations o on o.id = ps.organization_id
        where ps.feed_token = $1 and o.is_active`,
      [token]
    );
    return rows[0] ? { organizationId: String(rows[0].organization_id), timezone: rows[0].timezone } : null;
  });
}

/**
 * The units published to these portals today: open, wanted on at least one of
 * `targets`, and ready. Newest change first. Nothing private leaves here.
 */
export async function publishedListings(
  organizationId: string,
  targets: PortalTarget[],
  today: string,
  photoUrl: (photoId: string) => string
): Promise<PortalListing[]> {
  return withTenant(organizationId, async () => {
    const units = await unitsWhere(
      organizationId,
      EVERYONE,
      // A pocket unit is never published, whatever a switch says (pocket listings, 7 Nov 2026).
      `u.closed_at is null and not u.pocket
         and exists (select 1 from unit_portals up where up.unit_id = u.id and up.wanted and up.portal = any($4::text[]))`,
      [targets],
      "u.updated_at desc"
    );
    if (units.length === 0) return [];
    const { rows: s } = await getPool().query<{ orn: string | null }>(`select orn from portal_settings where organization_id = $1`, [organizationId]);
    const orn = s[0]?.orn ?? null;
    const agentIds = [...new Set(units.map((u) => u.agent?.id).filter((x): x is string => !!x))];
    const { rows: agents } = await getPool().query<{
      id: string;
      full_name: string;
      email: string | null;
      whatsapp_number: string | null;
      brn: string | null;
      is_active: boolean;
    }>(
      `select id, full_name, email, whatsapp_number, brn, is_active from employees where organization_id = $1 and id = any($2::uuid[])`,
      [organizationId, agentIds]
    );
    const byId = new Map(agents.map((a) => [String(a.id), a]));
    const listings: PortalListing[] = [];
    for (const unit of units) {
      const agent = unit.agent ? byId.get(unit.agent.id) : undefined;
      // An agent who has left the staff is never published (final review).
      const problems = portalProblems(unit, {
        today,
        orn,
        agentBrn: agent?.brn ?? null,
        agentActive: agent ? agent.is_active : true,
        photoCount: unit.photos.length,
      });
      if (problems.length > 0 || !agent?.brn || !agent.is_active || !orn) continue;
      listings.push(
        toPortalListing(unit, {
          orn,
          agent: { name: agent.full_name, email: agent.email, phone: agent.whatsapp_number, brn: agent.brn },
          photoUrls: unit.photos.map((p) => photoUrl(p.id)),
          portals: targets.filter((t) => unit.portals[t].wanted),
        })
      );
    }
    return listings;
  });
}

/** Notes that the feed was read, and by whom (at most once a minute). */
export async function noteFeedRead(organizationId: string, userAgent: string): Promise<void> {
  return withTenant(organizationId, async () => {
    await getPool().query(
      `update portal_settings set feed_last_read_at = now(), feed_last_read_by = left($2, 200)
        where organization_id = $1 and (feed_last_read_at is null or feed_last_read_at < now() - interval '1 minute')`,
      [organizationId, userAgent]
    );
  });
}

/**
 * A photo for the portals to fetch: only while its unit is open and wanted on
 * at least one portal. One lookup across businesses finds the business; the
 * bytes are read inside it.
 */
export async function publicPhoto(photoId: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const found = await withAllTenants("portal photo: the id names its business", async () => {
    const { rows } = await getPool().query<{ organization_id: string }>(
      `select p.organization_id from unit_photos p join property_units u on u.id = p.unit_id
        where p.id = $1 and u.closed_at is null
          and exists (select 1 from unit_portals up where up.unit_id = u.id and up.wanted)`,
      [photoId]
    );
    return rows[0] ? String(rows[0].organization_id) : null;
  });
  if (!found) return null;
  return withTenant(found, async () => {
    const { rows } = await getPool().query<{ bytes: Buffer }>(`select bytes from unit_photos where id = $1`, [photoId]);
    return rows[0] ? new Uint8Array(rows[0].bytes) : null;
  });
}

/** An agent's broker licence; false when they are not this business's staff. */
export async function setEmployeeBrn(organizationId: string, employeeId: string, brn: string | null): Promise<boolean> {
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(`update employees set brn = $3 where organization_id = $1 and id = $2`, [organizationId, employeeId, brn]);
    return (rowCount ?? 0) > 0;
  });
}

/** The business's active staff and their BRNs, for an admin to fill in. */
export async function portalAgents(organizationId: string): Promise<{ id: string; name: string; brn: string | null }[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ id: string; full_name: string; brn: string | null }>(
      `select id, full_name, brn from employees where organization_id = $1 and is_active order by full_name`,
      [organizationId]
    );
    return rows.map((r) => ({ id: String(r.id), name: r.full_name, brn: r.brn }));
  });
}
