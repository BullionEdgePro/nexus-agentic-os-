import { getPool } from "./client.js";
import { bayutReference, type LiveListing } from "@nexus/shared";
import type { Viewer } from "./workflow-board.js";

/**
 * The open listings live on Bayut or dubizzle (8 Dec 2026) that this viewer
 * may see. Until 26 Dec 2026 that was everyone's for everyone; the owner then
 * said an agent sees only their own property, and all agents' listings are the
 * admin's. So: an agent the ones they list or made, a team leader their team's
 * too, an admin every one.
 *
 * Live is where the portal has it: a listing brought in from Bayut that Bayut
 * says is active (and not gone), or one made in Nexus whose last answer from
 * Bayut is live. Only what the portals show; a Nexus listing's cover is its
 * first photo's public address, which serves only while it is wanted on a
 * portal (publicPhoto). Newest change first.
 *
 * Runs inside the business's tenant context (the route's tenantContext).
 */
type Row = {
  id: string;
  can_open: boolean;
  title: string | null;
  property_type: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  size_sqft: string | null;
  purpose: "rent" | "sale";
  price_aed: string | null;
  building: string | null;
  sub_community: string | null;
  community: string | null;
  agent_name: string | null;
  permit_number: string | null;
  bayut_import: Record<string, unknown> | null;
  nexus_bayut: boolean;
  nexus_dubizzle: boolean;
  cover_photo_id: string | null;
  updated_at: Date;
  fresh: "new" | "price_drop" | null;
};

const num = (v: string | null) => (v === null ? null : Number(v));

/**
 * The unit `u` is live on Bayut or dubizzle: brought in from Bayut, which says
 * it is active and not gone, or made in Nexus with Bayut's last answer live.
 * Also which listings a match alert may tell about (16 Dec 2026).
 */
export const LIVE_ON_A_PORTAL = `(
          (u.bayut_import is not null and coalesce((u.bayut_import ->> 'gone')::boolean, false) = false
           and 'active' in (u.bayut_import -> 'portals' ->> 'bayut', u.bayut_import -> 'portals' ->> 'dubizzle'))
          or (u.bayut_import is null
              and exists (select 1 from unit_portals up
                           where up.unit_id = u.id and up.portal in ('bayut', 'dubizzle') and up.remote_state = 'live'))
        )`;

/**
 * Whose listing `u` is this viewer's to see and offer (26 Dec 2026): $2 sees
 * all, $3 the viewer's employee id, $4 the staff of the team they lead.
 */
export const SEES_LISTING = `($2::boolean or u.agent_employee_id = $3::uuid or u.created_by_employee_id = $3::uuid
          or u.agent_employee_id = any($4::uuid[]) or u.created_by_employee_id = any($4::uuid[]))`;

export async function liveListings(
  organizationId: string,
  viewer: Viewer,
  opts: { agencyName: string | null; photoUrl: (photoId: string) => string }
): Promise<LiveListing[]> {
  const { rows } = await getPool().query<Row>(
    `select u.id,
            ($2::boolean or u.agent_employee_id = $3::uuid or u.created_by_employee_id = $3::uuid) as can_open,
            u.title, u.property_type, u.bedrooms, u.bathrooms, u.size_sqft::text as size_sqft, u.purpose,
            u.price_aed::text as price_aed, u.building, u.sub_community, u.community, ag.full_name as agent_name,
            u.permit_number, u.bayut_import,
            exists (select 1 from unit_portals up where up.unit_id = u.id and up.portal = 'bayut' and up.remote_state = 'live') as nexus_bayut,
            exists (select 1 from unit_portals up where up.unit_id = u.id and up.portal = 'dubizzle' and up.remote_state = 'live') as nexus_dubizzle,
            case when exists (select 1 from unit_portals up where up.unit_id = u.id and up.wanted)
                 then (select p.id from unit_photos p where p.unit_id = u.id order by p.position limit 1) end as cover_photo_id,
            u.updated_at,
            case when u.price_dropped_at > now() - interval '7 days' and u.price_aed < u.price_before_drop_aed then 'price_drop' when u.created_at > now() - interval '7 days' then 'new' end as fresh
       from property_units u
       left join employees ag on ag.id = u.agent_employee_id
      where u.organization_id = $1 and u.closed_at is null and ${SEES_LISTING}
        and ${LIVE_ON_A_PORTAL}
      order by u.updated_at desc, u.id`,
    [organizationId, viewer.seesAll, viewer.employeeId, viewer.team ?? []]
  );
  return rows.map((r) => {
    const box = r.bayut_import;
    const portals = (box?.portals ?? {}) as Record<string, unknown>;
    const photos = Array.isArray(box?.photos) ? (box.photos as unknown[]).filter((p): p is string => typeof p === "string") : [];
    const place = [r.building, r.sub_community, r.community].filter((p): p is string => !!p && p.trim() !== "").join(", ");
    return {
      unitId: r.id,
      canOpen: r.can_open === true,
      source: box ? "bayut" : "nexus",
      title: r.title,
      reference: box ? (typeof box.bayutReference === "string" ? box.bayutReference : null) : bayutReference(r.id, opts.agencyName),
      propertyType: r.property_type,
      bedrooms: r.bedrooms,
      bathrooms: r.bathrooms,
      sizeSqft: num(r.size_sqft),
      purpose: r.purpose,
      priceAed: num(r.price_aed),
      place: place || null,
      community: r.community?.trim() || null,
      agentName: r.agent_name,
      permitNumber: r.permit_number,
      onBayut: box ? portals.bayut === "active" : r.nexus_bayut,
      onDubizzle: box ? portals.dubizzle === "active" : r.nexus_dubizzle,
      cover: box ? (photos[0] ?? null) : r.cover_photo_id ? opts.photoUrl(r.cover_photo_id) : null,
      updatedAt: r.updated_at.toISOString(),
      offPlan: r.purpose === "sale" && box?.offPlan === true,
      fresh: r.fresh,
    } satisfies LiveListing;
  });
}
