import { Hono, type Context } from "hono";
import { CALENDAR_VIEWS, LABELS, calendarRange, dayOf, parseMove, parseTaskPlan, type CalendarView, type Label } from "@nexus/shared";
import { HelperRefused, calendarEntries, findOrganizationBySlug, rescheduleBooking, setBookingLabel, setTaskPlan, type Viewer } from "@nexus/db";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";

/**
 * The calendar (16 Dec 2026): tasks and appointments by day, week or month;
 * a task's plan (priority, colour, checklist, helpers); moving an appointment;
 * an appointment's colour. Done / cancelled still go through /api/tasks and
 * /api/bookings, as they always have.
 * Spec: docs/superpowers/specs/2026-12-16-calendar-and-tasks-design.md
 */
export const calendarRoute = new Hono();

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };
const viewerOf = (scope: SessionScope): Viewer =>
  scope.role === "operator" ? { employeeId: null, seesAll: true } : { employeeId: scope.employeeId ?? null, seesAll: seesWholeBusiness(scope) };
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function body(c: Context): Promise<Record<string, unknown>> {
  const raw = await c.req.json().catch(() => null);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

calendarRoute.get("/:slug/calendar", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const view = (c.req.query("view") ?? "week") as CalendarView;
  // The business's own today, never the browser's clock; it is where the page opens.
  const today = dayOf(new Date().toISOString(), org.timezone || "Asia/Dubai");
  const date = c.req.query("date") || today;
  if (!(CALENDAR_VIEWS as readonly string[]).includes(view)) return c.json({ error: "View is day, week or month." }, 400);
  if (!DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return c.json({ error: "Give the date as YYYY-MM-DD." }, 400);
  const range = calendarRange(view, date);
  // A day either side, so an entry near midnight in the business's own zone is never missed.
  const from = new Date(Date.parse(`${range.from}T00:00:00Z`) - 86_400_000).toISOString();
  const to = new Date(Date.parse(`${range.to}T00:00:00Z`) + 86_400_000).toISOString();
  const { timezone, entries } = await calendarEntries(org.id, viewerOf(scopeOf(c)), from, to);
  return c.json({ view, date, today, days: range.days, timezone, entries });
});

calendarRoute.patch("/:slug/calendar/tasks/:id", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const parsed = parseTaskPlan(await body(c));
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  try {
    const entry = await setTaskPlan(org.id, viewerOf(scopeOf(c)), c.req.param("id"), parsed.plan);
    return entry ? c.json({ entry }) : c.json({ error: "That task is not yours to change." }, 404);
  } catch (err) {
    // Only the rule's own words reach the screen; a database error is logged, never shown (QA S1).
    if (err instanceof HelperRefused) return c.json({ error: err.message }, 400);
    throw err;
  }
});

calendarRoute.post("/:slug/calendar/appointments/:id/move", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const parsed = parseMove(await body(c));
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const moved = await rescheduleBooking(org.id, viewerOf(scopeOf(c)), c.req.param("id"), parsed.move);
  if (moved === "taken") return c.json({ error: "That time is already taken in this agent's diary." }, 409);
  return moved ? c.json({ entry: moved }) : c.json({ error: "Only a confirmed appointment of yours can be moved." }, 404);
});

calendarRoute.patch("/:slug/calendar/appointments/:id", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const label = (await body(c)).label ?? null;
  if (label !== null && !(LABELS as readonly unknown[]).includes(label)) return c.json({ error: "Choose one of the colours, or none." }, 400);
  const entry = await setBookingLabel(org.id, viewerOf(scopeOf(c)), c.req.param("id"), label as Label | null);
  return entry ? c.json({ entry }) : c.json({ error: "That appointment is not yours to change." }, 404);
});
