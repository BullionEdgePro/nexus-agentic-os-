import { randomBytes } from "node:crypto";
import {
  PROPOSAL_DAYS,
  PROPOSAL_MAX_UNITS,
  portalProblems,
  type BoardUnit,
  type DealProposal,
  type ProposalCurrency,
  type ProposalOptions,
  type ProposalLanguage,
  type ProposalUnit,
  type ProposalView,
} from "@nexus/shared";
import { getPool, withAllTenants, withTenant } from "./client.js";
import { LIVE_ON_A_PORTAL, SEES_LISTING } from "./live-listings.js";
import { listingContext } from "./portal-listings.js";
import { SEES_DEAL, unitsWhere, type Actor, type Viewer } from "./workflow-board.js";

/**
 * Proposals (16 Dec 2026): the units offered to a deal, sent to the client in
 * one private link. A unit goes in only when it could be advertised: live on
 * Bayut or dubizzle already, or meeting the portals' own rule (permit, BRN,
 * ORN, photos…) — Dubai's advertising rules apply to any advert. The page is
 * built fresh on every read, so a unit that closes or stops being ready drops
 * out, and a revoked or expired link shows nothing.
 * Spec: docs/superpowers/specs/2026-12-16-proposals-design.md
 */

type Refused = { refused: string };
export type LeftOut = { unitId: string; title: string; reason: string };
export type CreatedProposal = {
  proposal: DealProposal;
  token: string;
  leftOut: LeftOut[];
  recipient: { firstName: string | null; number: string | null };
  /** The sender's first name, for the message's signature. */
  senderFirstName: string | null;
};

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVERYONE: Viewer = { employeeId: null, seesAll: true };
const VIEW_EVERY_MINUTES = 10;
const NOTHING_OFFERED = "Offer a unit to this deal first.";
// An agent sends only their own listings (26 Dec 2026); a colleague's is left out without its name.
const NOT_YOURS = { title: "another agent's unit", reason: "its own agent, or an admin, to send it" };
const ONLY_OTHERS = "The units on this deal are listed by another agent. Offer one of your own first.";

const actorIds = (actor: Actor): [string | null, string | null] =>
  "employeeId" in actor ? [actor.employeeId, null] : [null, actor.adminId];
const firstWord = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;
const iso = (v: Date | string | null) => (v ? new Date(v).toISOString() : null);
const todayIn = (timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
const unitTitle = (u: BoardUnit) => u.title ?? ([u.subCommunity, u.community].filter(Boolean).join(", ") || "A unit");

/** A WhatsApp number's digits; null for anything else. */
function waDigits(number: string | null | undefined): string | null {
  if (!number || /[a-z]/i.test(number)) return null;
  const digits = number.replace(/\D/g, "");
  return digits.length >= 6 && digits.length <= 20 ? digits : null;
}

/** Which of these units are live on Bayut or dubizzle now. The caller runs it inside withTenant. */
async function liveIds(organizationId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await getPool().query<{ id: string }>(
    `select u.id from property_units u where u.organization_id = $1 and u.id = any($2::uuid[]) and u.closed_at is null and ${LIVE_ON_A_PORTAL}`,
    [organizationId, ids]
  );
  return new Set(rows.map((r) => String(r.id)));
}

/** Which of these units this viewer may send: an agent their own, a team leader their team's too, an admin any. */
async function sendableBy(organizationId: string, viewer: Viewer, ids: string[]): Promise<Set<string>> {
  const { rows } = await getPool().query<{ id: string }>(
    `select u.id from property_units u where u.organization_id = $1 and u.id = any($5::uuid[]) and ${SEES_LISTING}`,
    [organizationId, viewer.seesAll, viewer.employeeId, viewer.team ?? [], ids]
  );
  return new Set(rows.map((r) => String(r.id)));
}

/**
 * The units that may be shown, in the given order, and why the others may not.
 * The caller runs it inside withTenant.
 */
async function sendable(
  organizationId: string,
  ids: string[],
  purpose: string,
  today: string
): Promise<{ units: BoardUnit[]; leftOut: LeftOut[] }> {
  if (ids.length === 0) return { units: [], leftOut: [] };
  const found = await unitsWhere(organizationId, EVERYONE, "u.id = any($4::uuid[])", [ids]);
  const byId = new Map(found.map((u) => [u.id, u]));
  const live = await liveIds(organizationId, ids);
  const units: BoardUnit[] = [];
  const leftOut: LeftOut[] = [];
  for (const unitId of ids) {
    const u = byId.get(unitId);
    if (!u) continue;
    if (u.closed) leftOut.push({ unitId, title: unitTitle(u), reason: "the card is closed" });
    else if (u.purpose !== purpose) leftOut.push({ unitId, title: unitTitle(u), reason: purpose === "rent" ? "it is not for rent" : "it is not for sale" });
    else if (live.has(unitId)) units.push(u);
    else {
      const problems = portalProblems(u, await listingContext(organizationId, u, today, false));
      if (problems.length === 0) units.push(u);
      else leftOut.push({ unitId, title: unitTitle(u), reason: problems.join(", ") });
    }
  }
  return { units, leftOut };
}

const PROPOSAL_SELECT = `
  select p.id, p.deal_id, p.unit_ids, p.currency, p.language, p.show_price, coalesce(se.full_name, sa.full_name) as shared_by,
         p.created_at, p.expires_at, p.revoked_at, p.first_viewed_at, p.last_viewed_at, p.view_count, p.interested_unit_ids,
         (p.revoked_at is null and p.expires_at > now()) as active
    from deal_proposals p
    left join employees se on se.id = p.created_by_employee_id
    left join admins sa on sa.id = p.created_by_admin_id`;

function toProposal(r: Record<string, unknown>): DealProposal {
  return {
    id: String(r.id),
    dealId: String(r.deal_id),
    unitIds: ((r.unit_ids as string[]) ?? []).map(String),
    currency: r.currency as ProposalCurrency,
    language: r.language as ProposalLanguage,
    showPrice: Boolean(r.show_price),
    sharedBy: (r.shared_by as string | null) ?? null,
    createdAt: iso(r.created_at as Date)!,
    expiresAt: iso(r.expires_at as Date)!,
    revokedAt: iso(r.revoked_at as Date | null),
    firstViewedAt: iso(r.first_viewed_at as Date | null),
    lastViewedAt: iso(r.last_viewed_at as Date | null),
    viewCount: Number(r.view_count),
    interestedUnitIds: ((r.interested_unit_ids as string[]) ?? []).map(String),
    active: Boolean(r.active),
  };
}

/** The deal, if this viewer may see it. The caller runs it inside withTenant. */
async function visibleDeal(organizationId: string, viewer: Viewer, dealId: string) {
  if (!UUID.test(dealId)) return null;
  const { rows } = await getPool().query<{ purpose: string; closed_at: Date | null; display_name: string | null; wa_id: string | null }>(
    `select d.purpose, d.closed_at, ct.display_name, ct.wa_id
       from property_deals d left join contacts ct on ct.id = d.contact_id
      where d.organization_id = $1 and d.id = $4 and ${SEES_DEAL}`,
    [organizationId, viewer.seesAll, viewer.employeeId, dealId]
  );
  return rows[0] ?? null;
}

/**
 * A private link of the units offered to a deal (all, or the ones asked for).
 * Null when the deal is out of this viewer's reach; "closed" for a closed deal;
 * refused in words when nothing can be sent.
 */
export async function createProposal(
  organizationId: string,
  actor: Actor,
  viewer: Viewer,
  dealId: string,
  options: ProposalOptions,
  today: string
): Promise<CreatedProposal | Refused | "closed" | null> {
  return withTenant(organizationId, async () => {
    const deal = await visibleDeal(organizationId, viewer, dealId);
    if (!deal) return null;
    if (deal.closed_at) return "closed";
    const { rows: offered } = await getPool().query<{ unit_id: string }>(
      `select unit_id from property_deal_units where organization_id = $1 and deal_id = $2 order by added_at, unit_id`,
      [organizationId, dealId]
    );
    const offeredIds = offered.map((r) => String(r.unit_id));
    const wanted = options.unitIds ? offeredIds.filter((u) => options.unitIds!.includes(u)) : offeredIds;
    if (wanted.length === 0) return { refused: NOTHING_OFFERED };
    const theirs = await sendableBy(organizationId, viewer, wanted);
    const own = wanted.filter((u) => theirs.has(u));
    if (own.length === 0) return { refused: ONLY_OTHERS };
    const { units, leftOut } = await sendable(organizationId, own, deal.purpose, today);
    if (units.length === 0) {
      return { refused: `None of the offered units can be sent yet: ${[...new Set(leftOut.map((l) => l.reason))].join("; ")}.` };
    }
    leftOut.push(...wanted.filter((u) => !theirs.has(u)).map((unitId) => ({ unitId, ...NOT_YOURS })));
    const kept = units.slice(0, PROPOSAL_MAX_UNITS).map((u) => u.id);
    const [employeeId, adminId] = actorIds(actor);
    const token = randomBytes(32).toString("base64url");
    const { rows } = await getPool().query<{ id: string }>(
      `insert into deal_proposals (organization_id, deal_id, token, unit_ids, currency, language, show_price,
                                   created_by_employee_id, created_by_admin_id, expires_at)
       values ($1, $2, $3, $4::uuid[], $5, $6, $7, $8, $9, now() + make_interval(days => $10))
       returning id`,
      [organizationId, dealId, token, kept, options.currency, options.language, options.showPrice, employeeId, adminId, PROPOSAL_DAYS]
    );
    const { rows: made } = await getPool().query(`${PROPOSAL_SELECT} where p.organization_id = $1 and p.id = $2`, [organizationId, rows[0].id]);
    const number = deal.wa_id && /^\d{6,20}$/.test(deal.wa_id) ? deal.wa_id : null;
    const proposal = toProposal(made[0]);
    return { proposal, token, leftOut, recipient: { firstName: firstWord(deal.display_name), number }, senderFirstName: firstWord(proposal.sharedBy) };
  });
}

/** A deal's proposals, newest first; null when the deal is out of this viewer's reach. */
export async function dealProposals(organizationId: string, viewer: Viewer, dealId: string): Promise<DealProposal[] | null> {
  return withTenant(organizationId, async () => {
    if (!(await visibleDeal(organizationId, viewer, dealId))) return null;
    const { rows } = await getPool().query(`${PROPOSAL_SELECT} where p.organization_id = $1 and p.deal_id = $2 order by p.created_at desc`, [
      organizationId,
      dealId,
    ]);
    return rows.map(toProposal);
  });
}

/** Revokes one active proposal of a deal this viewer can see; false when there is none. */
export async function revokeProposal(organizationId: string, viewer: Viewer, dealId: string, proposalId: string): Promise<boolean> {
  if (!UUID.test(proposalId)) return false;
  return withTenant(organizationId, async () => {
    if (!(await visibleDeal(organizationId, viewer, dealId))) return false;
    const { rowCount } = await getPool().query(
      `update deal_proposals set revoked_at = now() where organization_id = $1 and deal_id = $2 and id = $3 and revoked_at is null`,
      [organizationId, dealId, proposalId]
    );
    return (rowCount ?? 0) > 0;
  });
}

// ---------------------------------------------------------------------------
// The client's page (no sign-in). The token is looked up across businesses
// once; everything after runs as the business it names.
// ---------------------------------------------------------------------------

type Found = { organizationId: string; proposalId: string; contactId: string | null; view: ProposalView };

async function findProposal(token: string): Promise<Found | null> {
  if (!TOKEN.test(token)) return null;
  const row = await withAllTenants("proposal: the token names its business", async () => {
    const { rows } = await getPool().query<{
      id: string;
      organization_id: string;
      deal_id: string;
      unit_ids: string[];
      currency: ProposalCurrency;
      language: ProposalLanguage;
      show_price: boolean;
      created_by_employee_id: string | null;
      expires_at: Date;
      interested_unit_ids: string[];
      name: string;
      timezone: string;
    }>(
      `select p.id, p.organization_id, p.deal_id, p.unit_ids, p.currency, p.language, p.show_price, p.created_by_employee_id,
              p.expires_at, p.interested_unit_ids, o.name, o.timezone
         from deal_proposals p join organizations o on o.id = p.organization_id
        where p.token = $1 and p.revoked_at is null and p.expires_at > now() and o.is_active`,
      [token]
    );
    return rows[0] ?? null;
  });
  if (!row) return null;
  const organizationId = String(row.organization_id);
  return withTenant(organizationId, async () => {
    const { rows: deals } = await getPool().query<{
      purpose: string;
      display_name: string | null;
      contact_id: string | null;
      contact_name: string | null;
      contact_whatsapp: string | null;
    }>(
      `select d.purpose, ct.display_name, e.id as contact_id, e.full_name as contact_name, e.whatsapp_number as contact_whatsapp
         from property_deals d
         left join contacts ct on ct.id = d.contact_id
         left join employees e on e.organization_id = $1 and e.is_active
                              and e.id = coalesce(d.agent_employee_id, ct.owner_employee_id, $3::uuid)
        where d.organization_id = $1 and d.id = $2`,
      [organizationId, String(row.deal_id), row.created_by_employee_id ?? null]
    );
    const deal = deals[0];
    if (!deal) return null;
    const ids = (row.unit_ids ?? []).map(String);
    const { units } = await sendable(organizationId, ids, deal.purpose, todayIn(row.timezone));
    if (units.length === 0) return null;

    const agentIds = [...new Set(units.map((u) => u.agent?.id).filter((a): a is string => !!a))];
    const { rows: agents } = await getPool().query<{ id: string; full_name: string; brn: string | null; whatsapp_number: string | null }>(
      `select id, full_name, brn, whatsapp_number from employees where organization_id = $1 and id = any($2::uuid[])`,
      [organizationId, agentIds]
    );
    const agentOf = new Map(agents.map((a) => [String(a.id), a]));
    const { rows: settings } = await getPool().query<{ orn: string | null }>(`select orn from portal_settings where organization_id = $1`, [organizationId]);

    const shown: ProposalUnit[] = units.map((u) => {
      const box = u.bayutImport as unknown as { photos?: unknown } | null;
      const bayutPhotos = Array.isArray(box?.photos) ? (box!.photos as unknown[]).filter((p): p is string => typeof p === "string") : [];
      const agent = u.agent ? agentOf.get(u.agent.id) : undefined;
      return {
        unitId: u.id,
        title: unitTitle(u),
        description: u.description,
        purpose: u.purpose!,
        priceAed: row.show_price ? u.priceAed : null,
        propertyType: u.propertyType,
        bedrooms: u.bedrooms,
        bathrooms: u.bathrooms,
        sizeSqft: u.sizeSqft,
        furnishing: u.furnishing,
        community: u.community,
        subCommunity: u.subCommunity,
        amenities: u.amenities,
        availableFrom: u.availableFrom,
        photos: u.bayutImport ? bayutPhotos : u.photos.map((p) => `${u.id}/${p.id}`),
        permitNumber: u.permitNumber,
        agent: { name: agent?.full_name ?? u.agent?.name ?? "", brn: agent?.brn ?? null },
      };
    });
    const firstAgent = units[0].agent ? agentOf.get(units[0].agent.id) : undefined;
    const contact = deal.contact_id
      ? { id: String(deal.contact_id), name: deal.contact_name!, whatsapp: deal.contact_whatsapp }
      : { id: firstAgent ? String(firstAgent.id) : null, name: firstAgent?.full_name ?? row.name, whatsapp: firstAgent?.whatsapp_number ?? null };
    return {
      organizationId,
      proposalId: String(row.id),
      contactId: contact.id,
      view: {
        businessName: row.name,
        recipientFirstName: firstWord(deal.display_name),
        currency: row.currency,
        language: row.language,
        orn: settings[0]?.orn ?? null,
        contact: { name: contact.name, firstName: firstWord(contact.name) ?? contact.name, whatsapp: waDigits(contact.whatsapp) },
        expiresAt: iso(row.expires_at)!,
        units: shown,
        interestedUnitIds: (row.interested_unit_ids ?? []).map(String).filter((u) => shown.some((s) => s.unitId === u)),
      },
    };
  });
}

/** The client's page, or null when the link does not work (one answer for every reason). */
export async function proposalView(token: string): Promise<{ organizationId: string; proposalId: string; view: ProposalView } | null> {
  const found = await findProposal(token);
  return found ? { organizationId: found.organizationId, proposalId: found.proposalId, view: found.view } : null;
}

/** A view, counted at most once per ten minutes. */
export async function noteProposalView(organizationId: string, proposalId: string): Promise<void> {
  return withTenant(organizationId, async () => {
    await getPool().query(
      `update deal_proposals
          set view_count = view_count + 1, first_viewed_at = coalesce(first_viewed_at, now()), last_viewed_at = now()
        where organization_id = $1 and id = $2
          and (last_viewed_at is null or last_viewed_at < now() - make_interval(mins => $3))`,
      [organizationId, proposalId, VIEW_EVERY_MINUTES]
    );
  });
}

/** One photo of a unit shown by the link, while it works; null otherwise. */
export async function proposalPhoto(token: string, unitId: string, photoId: string): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!UUID.test(unitId) || !UUID.test(photoId)) return null;
  const found = await findProposal(token);
  if (!found || !found.view.units.some((u) => u.unitId === unitId && u.photos.includes(`${unitId}/${photoId}`))) return null;
  return withTenant(found.organizationId, async () => {
    const { rows } = await getPool().query<{ bytes: Buffer }>(
      `select bytes from unit_photos where organization_id = $1 and unit_id = $2 and id = $3`,
      [found.organizationId, unitId, photoId]
    );
    return rows[0] ? new Uint8Array(rows[0].bytes) : null;
  });
}

/**
 * "I'm interested in this one": kept once per unit. `first` says whether this
 * press was it; `notify` is the buyer's own agent. Null when the link does not
 * work or the unit is not on it.
 */
export async function recordProposalInterest(
  token: string,
  unitId: string
): Promise<{ first: boolean; notify: string | null; title: string; recipientFirstName: string | null; agentFirstName: string } | null> {
  if (!UUID.test(unitId)) return null;
  const found = await findProposal(token);
  const unit = found?.view.units.find((u) => u.unitId === unitId);
  if (!found || !unit) return null;
  return withTenant(found.organizationId, async () => {
    const { rowCount } = await getPool().query(
      `update deal_proposals set interested_unit_ids = array_append(interested_unit_ids, $3::uuid)
        where organization_id = $1 and id = $2 and not ($3::uuid = any(interested_unit_ids))`,
      [found.organizationId, found.proposalId, unitId]
    );
    return {
      first: (rowCount ?? 0) > 0,
      notify: found.contactId,
      title: unit.title,
      recipientFirstName: found.view.recipientFirstName,
      agentFirstName: found.view.contact.firstName,
    };
  });
}
