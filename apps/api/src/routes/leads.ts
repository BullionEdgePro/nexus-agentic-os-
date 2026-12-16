import { Hono, type Context } from "hono";
import { parseLeadForm, parseLeadStatusChange } from "@nexus/shared";
import {
  assignLead,
  capturedLeads,
  createLeadForm,
  findOrganizationBySlug,
  leadForms,
  leadReport,
  markLeadContacted,
  setLeadStatus,
  takeLead,
  updateLeadForm,
  type Actor,
  type Viewer,
} from "@nexus/db";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";
import { apiBaseUrl, appBaseUrl } from "../lib/public-urls.js";

/**
 * Leads (16 Dec 2026): the leads lead forms brought in — staff see theirs and
 * the ones they may take; an admin sees all, gives leads out by hand and keeps
 * the forms. Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */
export const leadsRoute = new Hono();

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };
const isAdmin = (scope: SessionScope) => scope.role === "operator" || seesWholeBusiness(scope);
const viewerOf = (scope: SessionScope): Viewer =>
  scope.role === "operator" ? { employeeId: null, seesAll: true } : { employeeId: scope.employeeId ?? null, seesAll: seesWholeBusiness(scope) };
const actorOf = (scope: SessionScope): Actor | null =>
  scope.role === "operator" ? (scope.adminId ? { adminId: scope.adminId } : null) : scope.employeeId ? { employeeId: scope.employeeId } : null;

async function business(c: Context) {
  const organization = await findOrganizationBySlug(c.req.param("slug") ?? "");
  return organization ?? null;
}
async function body(c: Context): Promise<Record<string, unknown>> {
  const raw = await c.req.json().catch(() => null);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}
const ADMINS_ONLY = "Only an admin can do that.";
const formLinks = (token: string) => ({
  url: `${appBaseUrl()}/lead/${token}`,
  webhookUrl: `${apiBaseUrl()}/lead-forms/${token}`,
});

// Its own address: /:slug/leads is the personal-phone leads in employees.ts,
// mounted first (QA, 16 Dec 2026; no-two-routes-share-an-address).
leadsRoute.get("/:slug/captured-leads", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  return c.json({ leads: await capturedLeads(org.id, viewerOf(scopeOf(c))), admin: isAdmin(scopeOf(c)) });
});

leadsRoute.post("/:slug/captured-leads/:id/take", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  return (await takeLead(org.id, viewerOf(scopeOf(c)), c.req.param("id")))
    ? c.json({ ok: true })
    : c.json({ error: "Someone already took this lead." }, 409);
});

leadsRoute.post("/:slug/captured-leads/:id/contacted", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  return (await markLeadContacted(org.id, viewerOf(scopeOf(c)), c.req.param("id"))) ? c.json({ ok: true }) : c.json({ error: "Lead not found" }, 404);
});

// REM statuses (16 Dec 2026): the holder or an admin moves a lead, marks it
// hot / warm / cold, or sets its AED amount.
leadsRoute.post("/:slug/captured-leads/:id/status", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const parsed = parseLeadStatusChange(await body(c));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return (await setLeadStatus(org.id, viewerOf(scopeOf(c)), c.req.param("id"), parsed.value))
    ? c.json({ ok: true })
    : c.json({ error: "Lead not found" }, 404);
});

// REM's lead reports (16 Dec 2026): staff see their own leads only.
leadsRoute.get("/:slug/lead-report", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const days = Number(c.req.query("days") ?? 30);
  return c.json({ report: await leadReport(org.id, viewerOf(scopeOf(c)), days), admin: isAdmin(scopeOf(c)) });
});

leadsRoute.post("/:slug/captured-leads/:id/assign", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!isAdmin(scopeOf(c))) return c.json({ error: ADMINS_ONLY }, 403);
  const employeeId = (await body(c)).employeeId;
  if (typeof employeeId !== "string") return c.json({ error: "employeeId is required." }, 400);
  return (await assignLead(org.id, c.req.param("id"), employeeId)) ? c.json({ ok: true }) : c.json({ error: "Lead or person not found" }, 404);
});

leadsRoute.get("/:slug/lead-forms", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!isAdmin(scopeOf(c))) return c.json({ error: ADMINS_ONLY }, 403);
  return c.json({ forms: (await leadForms(org.id)).map((f) => ({ ...f, ...formLinks(f.token) })) });
});

leadsRoute.post("/:slug/lead-forms", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const scope = scopeOf(c);
  const actor = actorOf(scope);
  if (!isAdmin(scope) || !actor) return c.json({ error: ADMINS_ONLY }, 403);
  const parsed = parseLeadForm(await body(c));
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const form = await createLeadForm(org.id, actor, parsed.form);
  return c.json({ form: { ...form, ...formLinks(form.token) } }, 201);
});

leadsRoute.patch("/:slug/lead-forms/:id", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!isAdmin(scopeOf(c))) return c.json({ error: ADMINS_ONLY }, 403);
  const parsed = parseLeadForm(await body(c));
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const form = await updateLeadForm(org.id, c.req.param("id"), parsed.form);
  return form ? c.json({ form: { ...form, ...formLinks(form.token) } }) : c.json({ error: "Form not found" }, 404);
});
