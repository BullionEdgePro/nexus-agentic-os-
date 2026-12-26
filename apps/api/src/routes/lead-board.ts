import { Hono, type Context } from "hono";
import { BUSINESSES_WITH_WORKFLOW, can, leadActor, leadBoardFilter, leadComment, leadViewer, parseNewLead } from "@nexus/shared";
import { addLeadByHand, commentOnLead, findOrganizationBySlug, leadBoard, leadWithHistory, salesDashboard } from "@nexus/db";
import { accessOf, actorOf, scopeOf } from "../lib/lead-access.js";

/**
 * One Leads screen and the simple dashboard of a real-estate business
 * (26 Dec 2026). Staff see their own leads and figures only; an admin the
 * whole business. Other businesses keep their own Leads page and dashboard.
 * Spec: docs/superpowers/specs/2026-12-26-one-leads-screen-design.md
 */
export const leadBoardRoute = new Hono();

const NOT_HERE = "Organization not found";
async function business(c: Context) {
  const org = await findOrganizationBySlug(c.req.param("slug") ?? "");
  return org && BUSINESSES_WITH_WORKFLOW.includes(org.slug) ? org : null;
}
const body = async (c: Context) => (await c.req.json().catch(() => null)) as Record<string, unknown> | null;

leadBoardRoute.get("/:slug/lead-board", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: NOT_HERE }, 404);
  const access = await accessOf(c, org);
  const num = (key: string) => {
    const n = Number(c.req.query(key));
    return Number.isFinite(n) && c.req.query(key) ? n : undefined;
  };
  const board = await leadBoard(org.id, leadViewer(access), leadBoardFilter((k) => c.req.query(k)), {
    list: c.req.query("mode") === "list",
    per: num("per"),
    limit: num("limit"),
    offset: num("offset"),
  });
  return c.json({
    board,
    me: access.employeeId,
    admin: access.admin,
    rights: { assign: can(access, "assign_leads"), settings: can(access, "manage_lead_settings"), team: !access.admin && access.ledTeamMemberIds.length > 0 },
  });
});

leadBoardRoute.post("/:slug/lead-board", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: NOT_HERE }, 404);
  const actor = actorOf(scopeOf(c));
  if (!actor) return c.json({ error: "Only staff can add a lead." }, 403);
  const parsed = parseNewLead(await body(c));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const access = await accessOf(c, org);
  const added = await addLeadByHand(org.id, { employeeId: access.employeeId, seesAll: access.admin }, actor, parsed.value);
  return "refused" in added ? c.json({ error: added.refused }, 409) : c.json(added, "leadId" in added ? 201 : 200);
});

leadBoardRoute.get("/:slug/lead-board/:id", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: NOT_HERE }, 404);
  const access = await accessOf(c, org);
  const found = await leadWithHistory(org.id, leadViewer(access), c.req.param("id"));
  if (!found) return c.json({ error: "Lead not found" }, 404);
  // Seeing every lead is a right to look; only its holder, their leader or an admin moves it.
  const actor = leadActor(access);
  const holder = found.lead.assignedTo?.id ?? null;
  const canChange = actor.seesAll || (holder !== null && (holder === actor.employeeId || actor.team.includes(holder)));
  return c.json({ ...found, canChange });
});

leadBoardRoute.post("/:slug/lead-board/:id/comments", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: NOT_HERE }, 404);
  const actor = actorOf(scopeOf(c));
  if (!actor) return c.json({ error: "Only staff can comment." }, 403);
  const comment = leadComment((await body(c))?.body);
  if (!comment.ok) return c.json({ error: comment.error }, 400);
  if (!comment.value) return c.json({ error: "Write a comment first." }, 400);
  return (await commentOnLead(org.id, leadActor(await accessOf(c, org)), c.req.param("id"), actor, comment.value))
    ? c.json({ ok: true }, 201)
    : c.json({ error: "Lead not found" }, 404);
});

leadBoardRoute.get("/:slug/sales-dashboard", async (c) => {
  const org = await business(c);
  if (!org) return c.json({ error: NOT_HERE }, 404);
  const access = await accessOf(c, org);
  return c.json({ dashboard: await salesDashboard(org.id, leadViewer(access)), canSetGoals: can(access, "manage_lead_settings") });
});
