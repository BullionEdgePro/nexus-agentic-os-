import { Hono, type Context } from "hono";
import { STAFF_ACT_GROUPS, STAFF_RANGES, type StaffActGroup, type StaffRange } from "@nexus/shared";
import {
  getEmployeeActivity,
  getRecentActivity,
  findOrganizationBySlug,
  getStaffResponseTimes,
  getInboxSettings,
  staffWorkOverview,
  staffMemberWork,
  staffActs,
  staffNow,
  staffPulse,
} from "@nexus/db";
// The same rule the customer-waiting operator uses to tell a pitch from a customer.
import { looksLikeAnInboundPitch } from "../services/operators.js";
import { staffAccounts } from "../services/staff-accounts.js";
import type { SessionScope } from "../lib/session.js";

/**
 * Employee activity, for the people who run the platform.
 *
 * Mounted under /api/* so `requireAuth` covers it, and additionally gated
 * operator-only at the mount — an employee must not be able to read their
 * colleagues' numbers, and on a shared platform "colleagues" would mean every
 * other business's staff too.
 *
 * An admin sees everyone by default, or one business with ?business=<slug>.
 */
export const activityRoute = new Hono();

activityRoute.get("/", async (c) => {
  const slug = c.req.query("business");

  let organizationId: string | null = null;
  if (slug) {
    const organization = await findOrganizationBySlug(slug);
    if (!organization) return c.json({ error: "Organization not found" }, 404);
    organizationId = organization.id;
  }

  const [employees, events] = await Promise.all([
    getEmployeeActivity(organizationId),
    getRecentActivity(40),
  ]);

  return c.json({
    employees,
    events: slug ? events.filter((event) => event.organizationSlug === slug) : events,
  });
});

/**
 * How fast each person answers a waiting customer — per business or across all,
 * over the last 7, 30 or 90 days. Operator-only by the same mount as the rest
 * of /api/activity (index.ts), for the same reason: it is a colleague's numbers.
 *
 * The target is the business's own reply-time target (inbox settings, migration
 * 090) when one business is chosen, and the default when looking across all.
 */
const PERIODS = new Set([7, 30, 90]);

activityRoute.get("/response-times", async (c) => {
  const slug = c.req.query("business");
  const days = Number(c.req.query("days") ?? 30);
  if (!PERIODS.has(days)) return c.json({ error: "Choose 7, 30 or 90 days." }, 400);

  let organizationId: string | null = null;
  let targetMinutes = 180;
  if (slug) {
    const organization = await findOrganizationBySlug(slug);
    if (!organization) return c.json({ error: "Organization not found" }, 404);
    organizationId = organization.id;
    targetMinutes = (await getInboxSettings(organization.id)).slaMinutes;
  }

  const staff = await getStaffResponseTimes(organizationId, days, targetMinutes);
  return c.json({ staff, days, targetMinutes });
});

/**
 * Staff work: every staff member's chats, replies and activity (22 Oct 2026).
 * Operator-only at the mount (/api/activity/*), like everything here.
 */
activityRoute.get("/staff-work", async (c) => {
  const slug = c.req.query("business");
  let organizationId: string | null = null;
  if (slug) {
    const organization = await findOrganizationBySlug(slug);
    if (!organization) return c.json({ error: "Organization not found" }, 404);
    organizationId = organization.id;
  }
  return c.json(await staffWorkOverview(organizationId, looksLikeAnInboundPitch));
});

activityRoute.get("/staff-work/:employeeId", async (c) => {
  const work = await staffMemberWork(c.req.param("employeeId"), looksLikeAnInboundPitch);
  if (!work) return c.json({ error: "Staff member not found" }, 404);
  return c.json(work);
});

/**
 * STAFF ACTIVITY (24 Dec 2026): everything every member of staff did. The
 * owner: "only full admin can see that tab". The mount refuses everybody but an
 * admin account already; asked again here, so that no change there opens it.
 * Spec: docs/superpowers/specs/2026-12-24-staff-activity-design.md
 */
async function staffScope(c: Context): Promise<{ refused: Response } | { organizationId: string | null }> {
  const scope = c.get("scope") as SessionScope | undefined;
  if (!scope || scope.role !== "operator") return { refused: c.json({ error: "Staff activity is for the admin account only." }, 403) };
  c.header("cache-control", "no-store");
  const slug = c.req.query("business");
  if (!slug) return { organizationId: null };
  const organization = await findOrganizationBySlug(slug);
  return organization ? { organizationId: organization.id } : { refused: c.json({ error: "Organization not found" }, 404) };
}

activityRoute.get("/pulse", async (c) => {
  const asked = await staffScope(c);
  if ("refused" in asked) return asked.refused;
  const range = c.req.query("range") ?? "week";
  if (!Object.hasOwn(STAFF_RANGES, range)) return c.json({ error: "Choose day, week or month." }, 400);
  return c.json(await staffPulse(asked.organizationId, range as StaffRange, looksLikeAnInboundPitch));
});

activityRoute.get("/now", async (c) => {
  const asked = await staffScope(c);
  if ("refused" in asked) return asked.refused;
  return c.json(await staffNow(asked.organizationId));
});

activityRoute.get("/accounts", async (c) => {
  const asked = await staffScope(c);
  if ("refused" in asked) return asked.refused;
  return c.json(await staffAccounts(asked.organizationId));
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

activityRoute.get("/acts", async (c) => {
  const asked = await staffScope(c);
  if ("refused" in asked) return asked.refused;
  const [person, group, before] = [c.req.query("person"), c.req.query("group"), c.req.query("before")];
  if (person && !UUID.test(person)) return c.json({ error: "Staff member not found" }, 404);
  if (group && !(STAFF_ACT_GROUPS as readonly string[]).includes(group)) return c.json({ error: "Choose whatsapp, chats or nexus." }, 400);
  if (before && Number.isNaN(Date.parse(before.split("|")[0]!))) return c.json({ error: "That is not a day." }, 400);
  return c.json(await staffActs(asked.organizationId, { person: person || null, group: (group || null) as StaffActGroup | null, before: before || null }));
});
