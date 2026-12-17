import { Hono, type Context } from "hono";
import { can, dashPeriod, leadActor, leadViewer, parseLeadForm, parseLeadGoals, parseLeadStatusChange, parseReportSchedule, parseSequence, type StaffAccess } from "@nexus/shared";
import {
  assignLead,
  capturedLeads,
  capturedLeadTotals,
  createLeadForm,
  deleteSequence,
  findOrganizationBySlug,
  leadForms,
  leadReport,
  leadVisible,
  listSequences,
  markLeadContacted,
  remDashboard,
  reportSchedule,
  saveLeadGoals,
  saveSequence,
  setLeadStatus,
  setReportSchedule,
  staffAccess,
  takeLead,
  updateLeadForm,
  type Actor,
  type Viewer,
} from "@nexus/db";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";
import { apiBaseUrl, appBaseUrl } from "../lib/public-urls.js";
import { sendLeadReportNow } from "../services/lead-report-mail.js";

/**
 * Leads (16 Dec 2026): the leads lead forms brought in — staff see theirs and
 * the ones they may take; an admin sees all, gives leads out by hand and keeps
 * the forms. Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */
export const leadsRoute = new Hono();

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };
const isAdmin = (scope: SessionScope) => scope.role === "operator" || seesWholeBusiness(scope);
/**
 * What this caller may do here (REM teams and permission sets, 16 Dec 2026):
 * the owner and a business admin everything; other staff their permission
 * set's rights, and the leads of the team they lead. Read on each request, so
 * a change an admin makes applies at once.
 */
async function accessOf(c: Context, org: { id: string }): Promise<StaffAccess> {
  const scope = scopeOf(c);
  if (isAdmin(scope)) return { employeeId: scope.role === "operator" ? null : scope.employeeId ?? null, admin: true, permissions: [], ledTeamMemberIds: [] };
  const employeeId = scope.employeeId ?? null;
  if (!employeeId || scope.organizationId !== org.id) return { employeeId, admin: false, permissions: [], ledTeamMemberIds: [] };
  return { employeeId, admin: false, ...(await staffAccess(org.id, employeeId)) };
}
const viewerOf = async (c: Context, org: { id: string }): Promise<Viewer> => leadViewer(await accessOf(c, org));
const changerOf = async (c: Context, org: { id: string }): Promise<Viewer> => leadActor(await accessOf(c, org));
const runsSettings = async (c: Context, org: { id: string }) => can(await accessOf(c, org), "manage_lead_settings");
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
  const access = await accessOf(c, org);
  const viewer = leadViewer(access);
  // REM's side menu (17 Dec 2026): Pool Leads and Data Leads are this same list, narrowed.
  const asked = c.req.query("view");
  const view = asked === "pool" || asked === "data" ? asked : "live";
  const leads = await capturedLeads(org.id, viewer, { view });
  const totals = await capturedLeadTotals(org.id, viewer, { view });
  return c.json({
    leads,
    // REM's tiles count every lead the viewer sees, not only the 200 listed (REM polish, 17 Dec 2026).
    totals,
    admin: access.admin,
    rights: { assign: can(access, "assign_leads"), settings: can(access, "manage_lead_settings"), team: !access.admin && access.ledTeamMemberIds.length > 0 },
  });
});

leadsRoute.post("/:slug/captured-leads/:id/take", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  return (await takeLead(org.id, await viewerOf(c, org), c.req.param("id")))
    ? c.json({ ok: true })
    : c.json({ error: "Someone already took this lead." }, 409);
});

leadsRoute.post("/:slug/captured-leads/:id/contacted", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  return (await markLeadContacted(org.id, await changerOf(c, org), c.req.param("id"))) ? c.json({ ok: true }) : c.json({ error: "Lead not found" }, 404);
});

// REM statuses (16 Dec 2026): the holder or an admin moves a lead, marks it
// hot / warm / cold, or sets its AED amount.
leadsRoute.post("/:slug/captured-leads/:id/status", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const parsed = parseLeadStatusChange(await body(c));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return (await setLeadStatus(org.id, await changerOf(c, org), c.req.param("id"), parsed.value))
    ? c.json({ ok: true })
    : c.json({ error: "Lead not found" }, 404);
});

// REM's lead reports (16 Dec 2026): staff see their own leads only.
leadsRoute.get("/:slug/lead-report", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const days = Number(c.req.query("days") ?? 30);
  const viewer = await viewerOf(c, org);
  // "admin" here means the report names agents: an admin, or a team leader for their team.
  return c.json({ report: await leadReport(org.id, viewer, days), admin: viewer.seesAll || (viewer.team ?? []).length > 0 });
});

leadsRoute.post("/:slug/captured-leads/:id/assign", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const access = await accessOf(c, org);
  if (!can(access, "assign_leads")) return c.json({ error: ADMINS_ONLY }, 403);
  const employeeId = (await body(c)).employeeId;
  if (typeof employeeId !== "string") return c.json({ error: "employeeId is required." }, 400);
  // Someone with the right hands on only leads they can see themselves.
  if (!access.admin && !(await leadVisible(org.id, leadViewer(access), c.req.param("id")))) return c.json({ error: "Lead or person not found" }, 404);
  return (await assignLead(org.id, c.req.param("id"), employeeId)) ? c.json({ ok: true }) : c.json({ error: "Lead or person not found" }, 404);
});

leadsRoute.get("/:slug/lead-forms", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!(await runsSettings(c, org))) return c.json({ error: ADMINS_ONLY }, 403);
  return c.json({ forms: (await leadForms(org.id)).map((f) => ({ ...f, ...formLinks(f.token) })) });
});

leadsRoute.post("/:slug/lead-forms", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const scope = scopeOf(c);
  const actor = actorOf(scope);
  if (!(await runsSettings(c, org)) || !actor) return c.json({ error: ADMINS_ONLY }, 403);
  const parsed = parseLeadForm(await body(c));
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const form = await createLeadForm(org.id, actor, parsed.form);
  return c.json({ form: { ...form, ...formLinks(form.token) } }, 201);
});

leadsRoute.patch("/:slug/lead-forms/:id", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!(await runsSettings(c, org))) return c.json({ error: ADMINS_ONLY }, 403);
  const parsed = parseLeadForm(await body(c));
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const form = await updateLeadForm(org.id, c.req.param("id"), parsed.form);
  return form ? c.json({ form: { ...form, ...formLinks(form.token) } }) : c.json({ error: "Form not found" }, 404);
});

// REM's scheduled email report (16 Dec 2026): admins choose Off / every morning /
// every Monday and up to five addresses; "Send now" sends it straight away.
// REM's dashboard (17 Dec 2026): everyone's own, scoped like Leads; 7, 30 or 90 days.
leadsRoute.get("/:slug/dashboard", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const access = await accessOf(c, org);
  const dashboard = await remDashboard(org.id, leadViewer(access), dashPeriod(c.req.query("days")));
  return c.json({ dashboard, canSetGoals: can(access, "manage_lead_settings") });
});

// The month's goals on the dashboard: set by those who run lead settings.
leadsRoute.put("/:slug/lead-goals", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!(await runsSettings(c, org))) return c.json({ error: ADMINS_ONLY }, 403);
  const parsed = parseLeadGoals(await c.req.json().catch(() => null));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return c.json({ goals: await saveLeadGoals(org.id, parsed.value) });
});

leadsRoute.get("/:slug/lead-report-schedule", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!(await runsSettings(c, org))) return c.json({ error: ADMINS_ONLY }, 403);
  return c.json({ schedule: await reportSchedule(org.id) });
});

leadsRoute.put("/:slug/lead-report-schedule", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!(await runsSettings(c, org))) return c.json({ error: ADMINS_ONLY }, 403);
  const parsed = parseReportSchedule(await c.req.json().catch(() => null));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  await setReportSchedule(org.id, parsed.value);
  return c.json({ schedule: await reportSchedule(org.id) });
});

leadsRoute.post("/:slug/lead-report-schedule/send-now", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!(await runsSettings(c, org))) return c.json({ error: ADMINS_ONLY }, 403);
  const result = await sendLeadReportNow({ id: org.id, name: org.name, slug: org.slug });
  return "error" in result ? c.json(result, 409) : c.json(result);
});

// REM's email follow-up sequences (16 Dec 2026): admins write them; the hourly job sends them.
const SEQUENCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_SEQUENCE = "Follow-up not found";

/** Loaded when asked, so this route does not pull the whole mail stack in at start-up. A failure reads as "no mailbox". */
async function hasBusinessMailbox(organizationId: string): Promise<boolean> {
  try {
    const { resolveCampaignMailbox } = await import("../services/campaign-mailbox.js");
    return !("error" in (await resolveCampaignMailbox(organizationId, null)));
  } catch {
    return false;
  }
}

leadsRoute.get("/:slug/lead-sequences", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!(await runsSettings(c, org))) return c.json({ error: ADMINS_ONLY }, 403);
  // Follow-ups wait while there is no business mailbox to send from: the card says so (REM polish, 17 Dec 2026).
  return c.json({ sequences: await listSequences(org.id), businessMailbox: await hasBusinessMailbox(org.id) });
});

leadsRoute.post("/:slug/lead-sequences", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!(await runsSettings(c, org))) return c.json({ error: ADMINS_ONLY }, 403);
  const parsed = parseSequence(await c.req.json().catch(() => null));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  return c.json({ sequence: await saveSequence(org.id, null, parsed.value) }, 201);
});

leadsRoute.put("/:slug/lead-sequences/:id", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!(await runsSettings(c, org))) return c.json({ error: ADMINS_ONLY }, 403);
  const id = c.req.param("id");
  if (!SEQUENCE_ID.test(id)) return c.json({ error: NO_SEQUENCE }, 404);
  const parsed = parseSequence(await c.req.json().catch(() => null));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const sequence = await saveSequence(org.id, id, parsed.value);
  if (sequence === "steps_locked") {
    return c.json({ error: "This sequence has already sent emails, so emails cannot be added or removed. Reword or re-time them, or make a new sequence." }, 409);
  }
  return sequence ? c.json({ sequence }) : c.json({ error: NO_SEQUENCE }, 404);
});

leadsRoute.delete("/:slug/lead-sequences/:id", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!(await runsSettings(c, org))) return c.json({ error: ADMINS_ONLY }, 403);
  const id = c.req.param("id");
  if (!SEQUENCE_ID.test(id) || !(await deleteSequence(org.id, id))) return c.json({ error: NO_SEQUENCE }, 404);
  return c.json({ ok: true });
});
