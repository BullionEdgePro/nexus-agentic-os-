import { Hono, type Context } from "hono";
import {
  deletePermissionSet,
  deleteTeam,
  findOrganizationBySlug,
  listPermissionSets,
  listTeams,
  savePermissionSet,
  saveTeam,
  setStaffPermissionSet,
} from "@nexus/db";
import { parsePermissionSet, parseTeam } from "@nexus/shared";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";

/**
 * REM's teams and permission sets (16 Dec 2026, migration 130): the owner or a
 * business admin keeps a business's teams (name, leader, members) and its
 * permission sets (named bundles of rights) and gives a set to staff. What
 * the rights open is read on each request (lib/staff-rights.ts).
 */
export const staffAccessRoute = new Hono();

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };
const isAdmin = (scope: SessionScope) => scope.role === "operator" || seesWholeBusiness(scope);
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMINS_ONLY = "Only an admin can do that.";

/** The business, if it exists and the caller may manage it; else the answer to give. */
async function manage(c: Context): Promise<{ id: string } | Response> {
  const org = await findOrganizationBySlug(c.req.param("slug") ?? "");
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const scope = scopeOf(c);
  if (!isAdmin(scope)) return c.json({ error: ADMINS_ONLY }, 403);
  // A business admin manages their own business only.
  if (scope.role === "employee" && scope.organizationId !== org.id) return c.json({ error: ADMINS_ONLY }, 403);
  return org;
}
const json = (c: Context) => c.req.json().catch(() => null);

staffAccessRoute.get("/:slug/staff-teams", async (c) => {
  const org = await manage(c);
  if (org instanceof Response) return org;
  return c.json({ teams: await listTeams(org.id) });
});

async function writeTeam(c: Context, id: string | null) {
  const org = await manage(c);
  if (org instanceof Response) return org;
  if (id !== null && !ID.test(id)) return c.json({ error: "Team not found" }, 404);
  const parsed = parseTeam(await json(c));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const team = await saveTeam(org.id, id, parsed.value);
  if (team === "taken") return c.json({ error: "There is already a team with that name." }, 409);
  if (team === "not-staff") return c.json({ error: "Pick the team's members from this business's staff." }, 400);
  if (!team) return c.json({ error: "Team not found" }, 404);
  return c.json({ team }, id ? 200 : 201);
}
staffAccessRoute.post("/:slug/staff-teams", (c) => writeTeam(c, null));
staffAccessRoute.put("/:slug/staff-teams/:id", (c) => writeTeam(c, c.req.param("id")));

staffAccessRoute.delete("/:slug/staff-teams/:id", async (c) => {
  const org = await manage(c);
  if (org instanceof Response) return org;
  const id = c.req.param("id");
  if (!ID.test(id) || !(await deleteTeam(org.id, id))) return c.json({ error: "Team not found" }, 404);
  return c.json({ ok: true });
});

staffAccessRoute.get("/:slug/permission-sets", async (c) => {
  const org = await manage(c);
  if (org instanceof Response) return org;
  return c.json({ sets: await listPermissionSets(org.id) });
});

async function writeSet(c: Context, id: string | null) {
  const org = await manage(c);
  if (org instanceof Response) return org;
  if (id !== null && !ID.test(id)) return c.json({ error: "Permission set not found" }, 404);
  const parsed = parsePermissionSet(await json(c));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const set = await savePermissionSet(org.id, id, parsed.value);
  if (set === "taken") return c.json({ error: "There is already a permission set with that name." }, 409);
  if (!set) return c.json({ error: "Permission set not found" }, 404);
  return c.json({ set }, id ? 200 : 201);
}
staffAccessRoute.post("/:slug/permission-sets", (c) => writeSet(c, null));
staffAccessRoute.put("/:slug/permission-sets/:id", (c) => writeSet(c, c.req.param("id")));

staffAccessRoute.delete("/:slug/permission-sets/:id", async (c) => {
  const org = await manage(c);
  if (org instanceof Response) return org;
  const id = c.req.param("id");
  if (!ID.test(id) || !(await deletePermissionSet(org.id, id))) return c.json({ error: "Permission set not found" }, 404);
  return c.json({ ok: true });
});

staffAccessRoute.put("/:slug/staff/:employeeId/permission-set", async (c) => {
  const org = await manage(c);
  if (org instanceof Response) return org;
  const employeeId = c.req.param("employeeId");
  const raw = (await json(c)) as { setId?: unknown } | null;
  const setId = raw?.setId === null || raw?.setId === undefined || raw?.setId === "" ? null : raw.setId;
  if (!ID.test(employeeId) || (setId !== null && (typeof setId !== "string" || !ID.test(setId)))) {
    return c.json({ error: "Staff member or permission set not found" }, 404);
  }
  if (!(await setStaffPermissionSet(org.id, employeeId, setId as string | null))) {
    return c.json({ error: "Staff member or permission set not found" }, 404);
  }
  return c.json({ ok: true });
});
