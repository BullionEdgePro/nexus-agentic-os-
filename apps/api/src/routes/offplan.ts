import { Hono, type Context } from "hono";
import { deleteOffPlan, findOrganizationBySlug, listOffPlan, saveOffPlan } from "@nexus/db";
import { parseOffPlan } from "@nexus/shared";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";

/**
 * REM-style off-plan projects (16 Dec 2026, migration 131): everyone in the
 * business reads the list and sends projects to customers; the owner or a
 * business admin keeps it.
 */
export const offPlanRoute = new Hono();

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMINS_ONLY = "Only an admin can change the off-plan projects.";

/** The business and whether the caller may change its list; or the answer to give. */
async function access(c: Context): Promise<{ org: { id: string }; canEdit: boolean } | Response> {
  const org = await findOrganizationBySlug(c.req.param("slug") ?? "");
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const scope = scopeOf(c);
  if (scope.role === "operator") return { org, canEdit: true };
  if (scope.organizationId !== org.id) return c.json({ error: "Organization not found" }, 403);
  return { org, canEdit: seesWholeBusiness(scope) };
}
const json = (c: Context) => c.req.json().catch(() => null);

offPlanRoute.get("/:slug/offplan-projects", async (c) => {
  const a = await access(c);
  if (a instanceof Response) return a;
  return c.json({ projects: await listOffPlan(a.org.id), canEdit: a.canEdit });
});

async function write(c: Context, id: string | null) {
  const a = await access(c);
  if (a instanceof Response) return a;
  if (!a.canEdit) return c.json({ error: ADMINS_ONLY }, 403);
  if (id !== null && !ID.test(id)) return c.json({ error: "Project not found" }, 404);
  const parsed = parseOffPlan(await json(c));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const project = await saveOffPlan(a.org.id, id, parsed.value);
  if (project === "taken") return c.json({ error: "There is already a project with that name." }, 409);
  if (!project) return c.json({ error: "Project not found" }, 404);
  return c.json({ project }, id ? 200 : 201);
}
offPlanRoute.post("/:slug/offplan-projects", (c) => write(c, null));
offPlanRoute.put("/:slug/offplan-projects/:id", (c) => write(c, c.req.param("id")));

offPlanRoute.delete("/:slug/offplan-projects/:id", async (c) => {
  const a = await access(c);
  if (a instanceof Response) return a;
  if (!a.canEdit) return c.json({ error: ADMINS_ONLY }, 403);
  // Checked as PUT is: a malformed id was a Postgres error, so a 500 (audit 19 Dec 2026).
  const id = c.req.param("id");
  if (!ID.test(id)) return c.json({ error: "Project not found" }, 404);
  return (await deleteOffPlan(a.org.id, id)) ? c.json({ ok: true }) : c.json({ error: "Project not found" }, 404);
});
