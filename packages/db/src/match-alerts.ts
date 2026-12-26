import { hasWants, matchUnits, type MatchCandidate } from "@nexus/shared";
import { getPool, withTenant } from "./client.js";
import { LIVE_ON_A_PORTAL } from "./live-listings.js";
import { getBoard } from "./workflow-board.js";

/**
 * Match alerts (16 Dec 2026, listing plus): a listing that went on Bayut or
 * dubizzle in the last day, or whose price dropped in the last day, and fits
 * an open deal's wants (the matchmaking rules, `matchUnits`), is told to that
 * deal's agent. Each deal, listing and kind is told once — a price drop once
 * for each new price — so a run every ten minutes never repeats itself.
 *
 * Only listings live on a portal, and only the deal's agent's own (26 Dec 2026:
 * an agent sees only their own property; a business admin every one). A unit
 * already offered to the deal is never a match. Nothing is sent from here: the caller pushes what this returns.
 *
 * Spec: docs/superpowers/specs/2026-12-16-listing-plus-design.md
 */

export type MatchAlertDue = {
  employeeId: string;
  dealId: string;
  unitId: string;
  kind: "new" | "price_drop";
  text: string;
};

type Fresh = {
  id: string;
  purpose: "rent" | "sale";
  price_aed: string | null;
  price_before_drop_aed: string | null;
  property_type: string | null;
  bedrooms: number | null;
  building: string | null;
  sub_community: string | null;
  community: string | null;
  title: string | null;
  updated_at: Date;
  dropped: boolean;
  agent_employee_id: string | null;
  created_by_employee_id: string | null;
};

const SEES_ALL = { employeeId: null, seesAll: true } as const;
const aed = (n: number) => `AED ${Math.round(n).toLocaleString("en-US")}`;

export async function takeMatchAlerts(organizationId: string, timezone: string): Promise<MatchAlertDue[]> {
  const { fresh, admins } = await withTenant(organizationId, async () => {
    const { rows } = await getPool().query<Fresh>(
      `select u.id, u.purpose, u.price_aed::text as price_aed, u.price_before_drop_aed::text as price_before_drop_aed,
              u.property_type, u.bedrooms, u.building, u.sub_community, u.community, u.title, u.updated_at,
              u.agent_employee_id, u.created_by_employee_id,
              (u.price_dropped_at > now() - interval '1 day' and u.price_aed < u.price_before_drop_aed) as dropped
         from property_units u
        where u.organization_id = $1 and u.closed_at is null and u.purpose is not null
          and ${LIVE_ON_A_PORTAL}
          and (u.created_at > now() - interval '1 day'
               or (u.price_dropped_at > now() - interval '1 day' and u.price_aed < u.price_before_drop_aed))`,
      [organizationId]
    );
    const { rows: admin } = await getPool().query<{ id: string }>(`select id from employees where organization_id = $1 and is_business_admin`, [organizationId]);
    return { fresh: rows, admins: new Set(admin.map((a) => String(a.id))) };
  });
  if (fresh.length === 0) return [];

  const byId = new Map(fresh.map((f) => [f.id, f]));
  const candidates: MatchCandidate[] = fresh.map((f) => {
    const place = [f.building, f.sub_community, f.community].filter((p): p is string => !!p && p.trim() !== "").join(", ");
    return {
      unitId: f.id,
      purpose: f.purpose,
      priceAed: f.price_aed === null ? null : Number(f.price_aed),
      propertyType: f.property_type,
      bedrooms: f.bedrooms,
      place: place || null,
      title: f.title,
      cover: null,
      agentName: null,
      canOpen: false,
      updatedAt: new Date(f.updated_at).toISOString(),
    };
  });

  const board = await getBoard({ organizationId, timezone, viewer: SEES_ALL });
  const due: MatchAlertDue[] = [];
  for (const deal of board.deals) {
    if (!deal.agent || deal.purpose === null) continue;
    const wants = {
      purpose: deal.purpose,
      budgetMinAed: deal.budgetMinAed,
      budgetAed: deal.budgetAed,
      wantCommunities: deal.wantCommunities,
      wantPropertyTypes: deal.wantPropertyTypes,
      wantBedroomsMin: deal.wantBedroomsMin,
      wantBedroomsMax: deal.wantBedroomsMax,
      unitIds: deal.unitIds,
    };
    if (!hasWants(wants)) continue;
    const agentId = deal.agent.id;
    const theirs = candidates.filter((c) => {
      const f = byId.get(c.unitId)!;
      return admins.has(agentId) || f.agent_employee_id === agentId || f.created_by_employee_id === agentId;
    });
    for (const m of matchUnits(wants, theirs)) {
      const f = byId.get(m.candidate.unitId)!;
      const kind = f.dropped ? "price_drop" : "new";
      // A new listing is told once whatever its price; a drop once for each new price.
      const keyPrice = kind === "price_drop" ? f.price_aed : null;
      const kept = await withTenant(organizationId, async () =>
        getPool().query(
          `insert into match_alerts (organization_id, deal_id, listing_key, kind, price_aed, employee_id)
           values ($1, $2, $3, $4, $5, $6) on conflict do nothing returning id`,
          [organizationId, deal.id, f.id, kind, keyPrice, deal.agent!.id]
        )
      );
      if (kept.rowCount === 0) continue;
      const customer = deal.contact.name ?? "your customer";
      const what = f.title ?? m.candidate.place ?? "A listing";
      const price = m.candidate.priceAed;
      const text =
        kind === "price_drop" && price !== null && f.price_before_drop_aed !== null
          ? `Price dropped for ${customer}: ${what} is now ${aed(price)} (was ${aed(Number(f.price_before_drop_aed))})`
          : `New listing for ${customer}: ${what} · ${m.reasons.join(" · ")}`;
      due.push({ employeeId: deal.agent.id, dealId: deal.id, unitId: f.id, kind, text });
    }
  }
  return due;
}
