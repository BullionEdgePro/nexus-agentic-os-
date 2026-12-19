import { Hono } from "hono";
import { chatDashboard, findOrganizationBySlug } from "@nexus/db";
import { dashPeriod } from "@nexus/shared";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";

/**
 * THE CHAT DASHBOARD (19 Dec 2026): Zipicka's and ABR's REM-style home, from
 * the chats, customers, appointments, tasks and reply times every business has
 * (packages/db chat-dashboard.ts). 7, 30 or 90 days.
 *
 * The admin, or the business's own admin (migration 119), sees the whole
 * business; staff see their own chats, appointments, tasks and reply times.
 * The viewer is the session's, never a request parameter. The business is
 * checked by requireTenantScope, mounted on /api/organizations/:slug/*.
 * Spec: docs/superpowers/specs/2026-12-19-chat-dashboard-design.md
 */
export const chatDashboardRoute = new Hono();

chatDashboardRoute.get("/:slug/chat-dashboard", async (c) => {
  const scope = c.get("scope") as SessionScope | undefined;
  const whole = seesWholeBusiness(scope);
  const employeeId = scope?.role === "employee" ? (scope.employeeId ?? null) : null;
  if (!whole && !employeeId) return c.json({ error: "The dashboard is for the business's admins and staff." }, 403);
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  c.header("cache-control", "no-store");
  const dashboard = await chatDashboard(
    organization.id,
    organization.slug,
    whole ? { employeeId, seesAll: true } : { employeeId, seesAll: false },
    dashPeriod(c.req.query("days"))
  );
  return c.json({ dashboard });
});
