import { offPlanOnWebsite, portalProblems, publicOffPlan, websiteShows, type PublicOffPlan, type WebsiteSettingsFields } from "@nexus/shared";
import { getPool, withAllTenants, withTenant } from "./client.js";
import { createLeadForm } from "./lead-capture.js";
import { listOffPlan } from "./offplan.js";
import { listingContext } from "./portal-listings.js";
import { unitsWhere, type Actor, type Viewer } from "./workflow-board.js";

/**
 * The agency website (16 Dec 2026, migration 132). Off until an admin switches
 * it on. What goes public: units that pass Bayut's advert checks and are not
 * pocket listings (never the owner, the building's unit number, the notes or
 * the reference), and off-plan projects still selling and switched on for the
 * website (never the team notes, the project page link or the reference).
 */
const EVERYONE: Viewer = { employeeId: null, seesAll: true };
const SLUG = /^[a-z0-9-]{1,60}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type WebsiteSettings = WebsiteSettingsFields & { leadFormId: string | null };

export type WebsiteListing = {
  id: string;
  title: string;
  description: string;
  purpose: "rent" | "sale";
  priceAed: number;
  propertyType: string;
  bedrooms: number | null;
  bathrooms: number | null;
  sizeSqft: number;
  furnishing: string | null;
  community: string;
  subCommunity: string | null;
  amenities: string[];
  photoIds: string[];
  agent: { name: string; brn: string; whatsapp: string | null };
  permitNumber: string;
  /** Bayut has it as not completed yet (26 Dec 2026). */
  offPlan: boolean;
};
export type PublicWebsite = {
  businessName: string;
  headline: string | null;
  about: string | null;
  orn: string | null;
  leadToken: string | null;
  listings: WebsiteListing[];
  offPlan: PublicOffPlan[];
};

export async function websiteSettings(organizationId: string): Promise<WebsiteSettings> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(`select enabled, headline, about, lead_form_id from agency_websites where organization_id = $1`, [organizationId]);
    const r = rows[0];
    return r
      ? { enabled: r.enabled, headline: r.headline ?? null, about: r.about ?? null, leadFormId: r.lead_form_id ? String(r.lead_form_id) : null }
      : { enabled: false, headline: null, about: null, leadFormId: null };
  });
}

/**
 * The website's "Website enquiries" lead form, made once (REM polish, 17 Dec
 * 2026): two admins switching the site on at the same instant used to make
 * two forms. A per-business lock makes the second wait and find the first.
 * Making the form does not switch the site on; saveWebsiteSettings does that.
 */
export async function ensureWebsiteLeadForm(organizationId: string, actor: Actor): Promise<string> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    await pool.query(`select pg_advisory_xact_lock(hashtext('agency-website-form:' || $1::text))`, [organizationId]);
    const { rows } = await pool.query(`select lead_form_id from agency_websites where organization_id = $1`, [organizationId]);
    if (rows[0]?.lead_form_id) return String(rows[0].lead_form_id);
    const form = await createLeadForm(organizationId, actor, { name: "Website enquiries", source: "Website", mode: "rotation", agentIds: [], passAfterMinutes: null, active: true });
    await pool.query(
      `insert into agency_websites (organization_id, enabled, lead_form_id) values ($1, false, $2)
       on conflict (organization_id) do update set lead_form_id = $2, updated_at = now()`,
      [organizationId, form.id]
    );
    return form.id;
  });
}

/** leadFormId null keeps the form already linked. */
export async function saveWebsiteSettings(organizationId: string, f: WebsiteSettingsFields, leadFormId: string | null): Promise<WebsiteSettings> {
  return withTenant(organizationId, async () => {
    await getPool().query(
      `insert into agency_websites (organization_id, enabled, headline, about, lead_form_id)
       values ($1, $2, $3, $4, $5)
       on conflict (organization_id) do update
         set enabled = excluded.enabled, headline = excluded.headline, about = excluded.about,
             lead_form_id = coalesce(excluded.lead_form_id, agency_websites.lead_form_id), updated_at = now()`,
      [organizationId, f.enabled, f.headline, f.about, leadFormId]
    );
    return websiteSettings(organizationId);
  });
}

const waDigits = (n: string | null) => {
  const d = n && !/[a-z]/i.test(n) ? n.replace(/\D/g, "") : "";
  return d.length >= 6 && d.length <= 20 ? d : null;
};
const todayIn = (timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());

/** The switched-on site's business, or null (one answer for every reason). */
async function siteOrg(slug: string) {
  if (!SLUG.test(slug)) return null;
  return withAllTenants("agency website: the address names its business", async () => {
    const { rows } = await getPool().query(
      `select o.id, o.name, o.timezone, w.headline, w.about, f.token as lead_token
         from organizations o
         join agency_websites w on w.organization_id = o.id and w.enabled
         left join lead_forms f on f.id = w.lead_form_id and f.active
        where o.slug = $1 and o.is_active`,
      [slug]
    );
    return rows[0] ?? null;
  });
}

/** Units the site may show, read inside withTenant. */
async function shownUnits(organizationId: string, timezone: string, unitId?: string) {
  const units = unitId
    ? await unitsWhere(organizationId, EVERYONE, "u.closed_at is null and u.id = $4", [unitId])
    : await unitsWhere(organizationId, EVERYONE, "u.closed_at is null", []);
  const today = todayIn(timezone);
  const shown: { unit: (typeof units)[number]; orn: string | null }[] = [];
  for (const unit of units) {
    const ctx = await listingContext(organizationId, unit, today, false);
    if (websiteShows(unit, portalProblems(unit, ctx))) shown.push({ unit, orn: ctx.orn });
  }
  return shown;
}

export async function publicWebsite(slug: string): Promise<PublicWebsite | null> {
  const org = await siteOrg(slug);
  if (!org) return null;
  const organizationId = String(org.id);
  return withTenant(organizationId, async () => {
    const shown = await shownUnits(organizationId, org.timezone);
    const agentIds = [...new Set(shown.map((s) => s.unit.agent!.id))];
    const { rows: agents } = agentIds.length
      ? await getPool().query(`select id, full_name, brn, whatsapp_number from employees where organization_id = $1 and id = any($2::uuid[])`, [organizationId, agentIds])
      : { rows: [] as Record<string, unknown>[] };
    const agentOf = new Map(agents.map((a) => [String(a.id), a]));
    const { rows: unbuilt } = await getPool().query(
      `select id from property_units where organization_id = $1 and id = any($2::uuid[]) and purpose = 'sale' and bayut_import ->> 'offPlan' = 'true'`,
      [organizationId, shown.map((s) => s.unit.id)]
    );
    const isOffPlan = new Set(unbuilt.map((r) => String(r.id)));
    const listings: WebsiteListing[] = [];
    for (const { unit } of shown) {
      const a = agentOf.get(unit.agent!.id);
      if (!a?.brn) continue;
      listings.push({
        id: unit.id,
        title: unit.title!,
        description: unit.description!,
        purpose: unit.purpose!,
        priceAed: unit.priceAed!,
        propertyType: unit.propertyType!,
        bedrooms: unit.bedrooms,
        bathrooms: unit.bathrooms,
        sizeSqft: unit.sizeSqft!,
        furnishing: unit.furnishing,
        community: unit.community!,
        subCommunity: unit.subCommunity,
        amenities: unit.amenities,
        photoIds: unit.photos.map((p) => p.id),
        agent: { name: String(a.full_name), brn: String(a.brn), whatsapp: waDigits((a.whatsapp_number as string | null) ?? null) },
        permitNumber: unit.permitNumber!,
        offPlan: isOffPlan.has(unit.id),
      });
    }
    // Newest first: the website is not told when a project was added, so it keeps this order.
    const offPlan = (await listOffPlan(organizationId))
      .filter(offPlanOnWebsite)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(publicOffPlan);
    return {
      businessName: String(org.name),
      headline: org.headline ?? null,
      about: org.about ?? null,
      orn: shown[0]?.orn ?? null,
      leadToken: org.lead_token ? String(org.lead_token) : null,
      listings,
      offPlan,
    };
  });
}

/** One photo of a unit the site shows, or null. */
export async function websitePhoto(slug: string, unitId: string, photoId: string): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!UUID.test(unitId) || !UUID.test(photoId)) return null;
  const org = await siteOrg(slug);
  if (!org) return null;
  const organizationId = String(org.id);
  return withTenant(organizationId, async () => {
    if ((await shownUnits(organizationId, org.timezone, unitId)).length === 0) return null;
    const { rows } = await getPool().query<{ bytes: Buffer }>(`select bytes from unit_photos where organization_id = $1 and unit_id = $2 and id = $3`, [
      organizationId,
      unitId,
      photoId,
    ]);
    return rows[0] ? new Uint8Array(rows[0].bytes) : null;
  });
}

/** Which unit an enquiry is about, by title, only if the site shows it. */
export async function websiteUnitTitle(slug: string, unitId: string): Promise<string | null> {
  if (!UUID.test(unitId)) return null;
  const org = await siteOrg(slug);
  if (!org) return null;
  return withTenant(String(org.id), async () => {
    const [found] = await shownUnits(String(org.id), org.timezone, unitId);
    return found?.unit.title ?? null;
  });
}

/** Which off-plan project an enquiry is about, by name, only if the site shows it (26 Dec 2026). */
export async function websiteProjectName(slug: string, projectId: string): Promise<string | null> {
  if (!UUID.test(projectId)) return null;
  const org = await siteOrg(slug);
  if (!org) return null;
  return (await listOffPlan(String(org.id))).filter(offPlanOnWebsite).find((p) => p.id === projectId.toLowerCase())?.name ?? null;
}
