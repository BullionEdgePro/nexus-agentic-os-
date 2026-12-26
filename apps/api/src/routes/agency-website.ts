import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import {
  captureLead,
  ensureWebsiteLeadForm,
  findOrganizationBySlug,
  publicWebsite,
  saveWebsiteSettings,
  websitePhoto,
  websiteProjectName,
  websiteSettings,
  websiteUnitTitle,
} from "@nexus/db";
import { parseLeadInput, parseWebsiteSettings } from "@nexus/shared";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";
import { clientKey } from "../lib/login-throttle.js";
import { LEADS_PER_SENDER, overPublicLimit } from "../lib/public-limit.js";
import { cachedWebsitePage, forgetWebsitePages } from "../lib/website-page-cache.js";
import { notifyNewLead } from "../services/push-dispatcher.js";

/**
 * The agency website (16 Dec 2026, migration 132).
 *
 * websiteRoute (signed in, under /api/organizations): the owner or a business
 * admin switches the site on or off and sets its headline. The first switch-on
 * makes a "Website enquiries" lead form, so enquiries follow the business's
 * lead routing like any other form.
 *
 * websitePublicRoute (no sign-in, at /site): the page's data, photos of units
 * the site shows, and the enquiry form.
 */
export const websiteRoute = new Hono();
export const websitePublicRoute = new Hono();

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };
const ADMINS_ONLY = "Only an admin can change the website.";

async function manage(c: Context) {
  const org = await findOrganizationBySlug(c.req.param("slug") ?? "");
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const scope = scopeOf(c);
  if (scope.role !== "operator" && !(seesWholeBusiness(scope) && scope.organizationId === org.id)) return c.json({ error: ADMINS_ONLY }, 403);
  return { org, scope };
}

// Staff of the business read it too: the link is theirs to share.
websiteRoute.get("/:slug/website", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug") ?? "");
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const scope = scopeOf(c);
  const canEdit = scope.role === "operator" || (seesWholeBusiness(scope) && scope.organizationId === org.id);
  if (!canEdit && scope.organizationId !== org.id) return c.json({ error: "Not your business." }, 403);
  return c.json({ settings: await websiteSettings(org.id), path: `/site/${org.slug}`, canEdit });
});

websiteRoute.put("/:slug/website", async (c) => {
  const m = await manage(c);
  if (m instanceof Response) return m;
  const parsed = parseWebsiteSettings(await c.req.json().catch(() => null));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  let formId: string | null = null;
  if (parsed.value.enabled && !(await websiteSettings(m.org.id)).leadFormId) {
    const actor = m.scope.role === "operator" ? (m.scope.adminId ? { adminId: m.scope.adminId } : null) : m.scope.employeeId ? { employeeId: m.scope.employeeId } : null;
    if (!actor) return c.json({ error: ADMINS_ONLY }, 403);
    formId = await ensureWebsiteLeadForm(m.org.id, actor);
  }
  const settings = await saveWebsiteSettings(m.org.id, parsed.value, formId);
  forgetWebsitePages(m.org.slug);
  return c.json({ settings, path: `/site/${m.org.slug}`, canEdit: true });
});

// ---- the public site ---------------------------------------------------------

/**
 * Each site is built at most once a minute (launch review, 16 Dec 2026):
 * building it checks every open listing, so a busy page or a flood of
 * enquiries must not rebuild it on every request. The owner's save drops the
 * copy, so a change shows at once.
 */
const websitePage = (slug: string) => cachedWebsitePage(slug, () => publicWebsite(slug));
export { forgetWebsitePages };
/** The page itself carries this many off-plan projects; the browser asks for the rest (26 Dec 2026). */
const PROJECTS_ON_PAGE = 24;

const PHOTO = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jpg$/i;
const notFound = (c: Context) => c.json({ error: "This website is not available." }, 404);

websitePublicRoute.get("/:slug", async (c) => {
  const site = await websitePage(c.req.param("slug"));
  if (!site) return notFound(c);
  // The form's key stays here: the page posts enquiries to this route instead.
  const { leadToken, ...page } = site;
  c.header("Cache-Control", "public, max-age=60");
  return c.json({ ...page, offPlan: page.offPlan.slice(0, PROJECTS_ON_PAGE), offPlanTotal: page.offPlan.length, takesEnquiries: leadToken !== null });
});

// Every off-plan project the site shows, for its search (26 Dec 2026).
websitePublicRoute.get("/:slug/off-plan", compress(), async (c) => {
  const site = await websitePage(c.req.param("slug"));
  if (!site) return notFound(c);
  c.header("Cache-Control", "public, max-age=60");
  return c.json({ projects: site.offPlan });
});

websitePublicRoute.get("/:slug/photos/:unitId/:file", async (c) => {
  const file = PHOTO.exec(c.req.param("file"));
  if (!file) return notFound(c);
  const bytes = await websitePhoto(c.req.param("slug"), c.req.param("unitId"), file[1].toLowerCase());
  if (!bytes) return notFound(c);
  return c.body(bytes, 200, { "content-type": "image/jpeg", "cache-control": "public, max-age=3600" });
});

websitePublicRoute.post("/:slug/enquiry", bodyLimit({ maxSize: 32 * 1024, onError: (c) => c.json({ error: "That message is too long." }, 413) }), async (c) => {
  const raw = await c.req.json().catch(() => null);
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const parsed = parseLeadInput(body);
  if ("spam" in parsed) return c.json({ ok: true });
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const slug = c.req.param("slug");
  // The sender's limit first: a flood is turned away before any work is done.
  if (await overPublicLimit(clientKey(c.req.raw.headers), LEADS_PER_SENDER)) {
    return c.json({ error: "Too many messages just now. Please try again in an hour, or call us." }, 429);
  }
  const site = await websitePage(slug);
  if (!site?.leadToken) return notFound(c);
  const about = typeof body.unitId === "string" ? await websiteUnitTitle(slug, body.unitId) : null;
  // An off-plan project is checked the same way: only one the site shows is named (26 Dec 2026).
  const project = !about && typeof body.projectId === "string" ? await websiteProjectName(slug, body.projectId) : null;
  const message = project ? `About the off-plan project ${project}: ${parsed.lead.message ?? "I'm interested."}` : about ? `About ${about}: ${parsed.lead.message ?? "I'm interested."}` : parsed.lead.message;
  const got = await captureLead(site.leadToken, { ...parsed.lead, message: message ? message.slice(0, 2000) : null }, { unitId: about ? (body.unitId as string) : null });
  if (got === null) return notFound(c);
  if ("limited" in got) return c.json({ error: "Too many messages just now. Please try again in an hour, or call us." }, 429);
  // Juris growth (22 Dec 2026): a lead sent twice is thanked; a JurisPrime one without consent is asked for it.
  if ("test" in got || "already" in got) return c.json({ ok: true });
  if ("refused" in got) return c.json({ error: got.refused }, 400);
  if (got.assignedTo) {
    void notifyNewLead(got.assignedTo.id, `New lead from the website: ${parsed.lead.name}`).catch((err) =>
      console.error("[website] could not alert the agent:", err instanceof Error ? err.message : err)
    );
  }
  return c.json({ ok: true }, 201);
});
