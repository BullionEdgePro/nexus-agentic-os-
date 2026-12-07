import { Hono } from "hono";
import { findOrganizationBySlug, listAttention } from "@nexus/db";
import type { SessionScope } from "../lib/session.js";

/**
 * NEEDS ATTENTION FOR STAFF (7 Dec 2026, piece 2).
 *
 * The signed-in staff member's own list, computed live: new customers nobody
 * has answered, customers waiting on them, follow-ups due, viewings soon, unit
 * problems, people tagged Urgent or To do (packages/db attention.ts).
 *
 * The viewer is the session's employee, never a request parameter. The business
 * is checked by requireTenantScope and the reads run in its tenant transaction
 * (tenantContext), both mounted on /api/organizations/:slug/* in index.ts.
 *
 * Admins keep their own Needs attention (GET /api/operators, the sweep's
 * findings); this list is not theirs.
 */
export const attentionRoute = new Hono();

attentionRoute.get("/:slug/attention", async (c) => {
  const scope = c.get("scope") as SessionScope | undefined;
  if (scope?.role !== "employee" || !scope.employeeId) {
    return c.json({ error: "Needs attention for staff is a staff member's own list." }, 403);
  }
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  c.header("cache-control", "no-store");
  return c.json(await listAttention(organization.id, scope.employeeId));
});
