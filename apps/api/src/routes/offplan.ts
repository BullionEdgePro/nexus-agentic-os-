import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteOffPlan, findOrganizationBySlug, listOffPlan, loadOffPlanRows, saveOffPlan, setOffPlanOnWebsite } from "@nexus/db";
import { OFFPLAN_SHEET_MOST, parseOffPlan, parseOffPlanRows } from "@nexus/shared";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";
import { forgetWebsitePages } from "../lib/website-page-cache.js";

/**
 * REM-style off-plan projects (16 Dec 2026, migration 131): everyone in the
 * business reads the list and sends projects to customers; the owner or a
 * business admin keeps it. Since 26 Dec 2026 an admin also loads many at once
 * from a spreadsheet and says which ones the agency website shows.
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
  // Only a project that came from a spreadsheet may have no plan; the save checks which it is.
  const parsed = parseOffPlan(await json(c), { planOptional: id !== null });
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const project = await saveOffPlan(a.org.id, id, parsed.value);
  if (project === "taken") return c.json({ error: "There is already a project with that name." }, 409);
  if (project === "needs_plan") return c.json({ error: "Add the payment plan. Its parts must add up to 100%." }, 400);
  if (!project) return c.json({ error: "Project not found" }, 404);
  forgetWebsitePages(c.req.param("slug"));
  return c.json({ project }, id ? 200 : 201);
}
offPlanRoute.post("/:slug/offplan-projects", (c) => write(c, null));
offPlanRoute.put("/:slug/offplan-projects/:id", (c) => write(c, c.req.param("id")));

// Many projects from a spreadsheet, in one request (26 Dec 2026).
offPlanRoute.post(
  "/:slug/offplan-projects/import",
  bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: "That sheet is too large. Load fewer projects at a time." }, 413) }),
  async (c) => {
    const a = await access(c);
    if (a instanceof Response) return a;
    if (!a.canEdit) return c.json({ error: ADMINS_ONLY }, 403);
    const body = (await json(c)) as { rows?: unknown } | null;
    if (!Array.isArray(body?.rows) || body.rows.length === 0) return c.json({ error: "There are no projects in that sheet." }, 400);
    if (body.rows.length > OFFPLAN_SHEET_MOST) return c.json({ error: "Load up to 1,000 projects at a time." }, 400);
    const checked = parseOffPlanRows(body.rows);
    const saved = await loadOffPlanRows(a.org.id, checked.rows);
    forgetWebsitePages(c.req.param("slug"));
    const problems = [...checked.problems, ...saved.problems].sort((x, y) => x.line - y.line);
    return c.json({ added: saved.added, updated: saved.updated, skipped: problems.length, problems });
  }
);

offPlanRoute.put("/:slug/offplan-projects/:id/website", async (c) => {
  const a = await access(c);
  if (a instanceof Response) return a;
  if (!a.canEdit) return c.json({ error: ADMINS_ONLY }, 403);
  const id = c.req.param("id");
  if (!ID.test(id)) return c.json({ error: "Project not found" }, 404);
  const on = ((await json(c)) as { on?: unknown } | null)?.on;
  if (typeof on !== "boolean") return c.json({ error: "Say whether the website shows it." }, 400);
  const project = await setOffPlanOnWebsite(a.org.id, id, on);
  if (!project) return c.json({ error: "Project not found" }, 404);
  forgetWebsitePages(c.req.param("slug"));
  return c.json({ project });
});

offPlanRoute.delete("/:slug/offplan-projects/:id", async (c) => {
  const a = await access(c);
  if (a instanceof Response) return a;
  if (!a.canEdit) return c.json({ error: ADMINS_ONLY }, 403);
  // Checked as PUT is: a malformed id was a Postgres error, so a 500 (audit 19 Dec 2026).
  const id = c.req.param("id");
  if (!ID.test(id)) return c.json({ error: "Project not found" }, 404);
  if (!(await deleteOffPlan(a.org.id, id))) return c.json({ error: "Project not found" }, 404);
  forgetWebsitePages(c.req.param("slug"));
  return c.json({ ok: true });
});
