import { Hono } from "hono";
import { findOrganizationBySlug, listAttention } from "@nexus/db";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";

/**
 * NEEDS ATTENTION (7 Dec 2026, piece 2; 8 Dec 2026).
 *
 * The signed-in staff member's own list, computed live: new customers nobody
 * has answered, customers waiting on them, and Bayut/dubizzle problems on their
 * units (packages/db attention.ts) — since 8 Dec 2026 nothing else.
 *
 * The viewer is the session's employee, never a request parameter. An admin
 * (operator) gets the same list for the whole business (8 Dec 2026, the owner:
 * Needs attention holds only customers and Bayut/dubizzle). The business is
 * checked by requireTenantScope and the reads run in its tenant transaction
 * (tenantContext), both mounted on /api/organizations/:slug/* in index.ts.
 */
export const attentionRoute = new Hono();

attentionRoute.get("/:slug/attention", async (c) => {
  const scope = c.get("scope") as SessionScope | undefined;
  // The admin, or the business's own admin (migration 119): the whole business.
  const isAdmin = seesWholeBusiness(scope);
  const viewer = isAdmin ? null : scope?.role === "employee" ? (scope.employeeId ?? null) : null;
  if (!isAdmin && !viewer) {
    return c.json({ error: "Needs attention is a staff member's own list." }, 403);
  }
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  c.header("cache-control", "no-store");
  return c.json(await listAttention(organization.id, viewer));
});
