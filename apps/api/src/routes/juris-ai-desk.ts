import { Hono, type Context } from "hono";
import {
  aiActions,
  aiNeedsPerson,
  findOrganizationBySlug,
  getAiDeskMode,
  morningBrief,
  resolveHandOff,
  setAiDeskMode,
  undoAiAction,
  type Actor,
  type AiActionRow,
} from "@nexus/db";
import { dubaiDay, inJurisPrimeFamily } from "@nexus/shared";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";

/**
 * The AI desk manager's door (23 Dec 2026), the JurisPrime family only: the
 * Off / Watch / Act switch, today's AI actions with Undo, the "AI needs a
 * person" list with Resolve, and the morning brief.
 *
 * MOUNTED UNDER /api/organizations/:slug, behind the tenant guard. Staff read,
 * undo and resolve; only an admin (the owner or the business's admin) changes
 * the switch; "View as staff" has nobody's name on it, so it only reads. Every
 * read and write is the business in the path: another business's row, the
 * sister's included, is a 404.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */
export const jurisAiDeskRoute = new Hono();

const LOOK_ONLY = "Viewing as staff is look-only here.";
const ADMINS_ONLY = "Only an admin can do this.";
const NOT_YOURS = "You don't have access to that business.";
const BAD_MODE = "Pick Off, Watch or Act.";
const RUN_FAILED = "The run failed. Check this file by hand.";
const MODES = ["off", "watch", "act"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };

/** Who acted, from the session, never the body; null for "View as staff". */
function actorOf(scope: SessionScope): Actor | null {
  if (scope.role === "operator") return scope.adminId ? { adminId: scope.adminId } : null;
  return scope.employeeId ? { employeeId: scope.employeeId } : null;
}

/** The JurisPrime business in the path, or the answer to send. */
async function family(c: Context) {
  const organization = await findOrganizationBySlug(c.req.param("slug") ?? "");
  if (!organization || !inJurisPrimeFamily(organization.slug)) return { answer: c.json({ error: "Not found" }, 404) };
  return { organization };
}

/** A write stays in the caller's own business, checked here as well as by the tenant guard. */
const own = (scope: SessionScope, organizationId: string) => scope.role === "operator" || scope.organizationId === organizationId;

/** A write: the business and who acted, or the answer to send. */
async function writer(c: Context) {
  const { organization, answer } = await family(c);
  if (!organization) return { answer };
  const scope = scopeOf(c);
  const actor = actorOf(scope);
  if (!actor) return { answer: c.json({ error: LOOK_ONLY }, 403) };
  if (!own(scope, organization.id)) return { answer: c.json({ error: NOT_YOURS }, 403) };
  return { organization, actor };
}

/** What a screen may read of an action's stored input; nothing else leaves. */
const SHOWN = ["from", "to", "closeReason", "employeeId", "quoteAed", "messageKind", "message", "facts", "decision", "check", "sent", "heldWhy", "heldNotice"] as const;

/**
 * One log row as a screen gets it: no model name, only the input it shows, and no raw error. refusedWhy,
 * heldWhy and heldNotice are the code's own words; a failed run's reason quotes the error, so it is replaced.
 */
function forScreen(row: AiActionRow): AiActionRow {
  // A watched or refused row keeps what the AI picked under `decision`; a conflict check's `decision` is its answer.
  const picked = typeof row.input.decision === "object" && row.input.decision ? (row.input.decision as Record<string, unknown>) : {};
  const all: Record<string, unknown> = { ...picked, ...row.input };
  const input = Object.fromEntries(
    SHOWN.filter((key) => all[key] !== undefined && !(key === "decision" && typeof all[key] !== "string")).map((key) => [key, all[key]])
  );
  return { ...row, input, model: null, reason: row.result === "failed" ? RUN_FAILED : row.reason };
}

jurisAiDeskRoute.get("/:slug/desk/ai/mode", async (c) => {
  const w = await family(c);
  if (!w.organization) return w.answer;
  return c.json({ mode: await getAiDeskMode(w.organization.id) });
});

jurisAiDeskRoute.put("/:slug/desk/ai/mode", async (c) => {
  const w = await family(c);
  if (!w.organization) return w.answer;
  const scope = scopeOf(c);
  const actor = actorOf(scope);
  if (!actor || !seesWholeBusiness(scope) || !own(scope, w.organization.id)) return c.json({ error: ADMINS_ONLY }, 403);
  const raw = (await c.req.json().catch(() => null)) as { mode?: unknown } | null;
  const mode = MODES.find((m) => m === raw?.mode);
  if (!mode) return c.json({ error: BAD_MODE }, 400);
  if (!(await setAiDeskMode(w.organization.id, mode, actor))) return c.json({ error: "Not found" }, 404);
  return c.json({ mode });
});

/** Today's, by the Dubai day; with ?fileId=, that file's from any day, for its window. */
jurisAiDeskRoute.get("/:slug/desk/ai/actions", async (c) => {
  const w = await family(c);
  if (!w.organization) return w.answer;
  const fileId = c.req.query("fileId");
  if (fileId !== undefined && !UUID.test(fileId)) return c.json({ actions: [] });
  const since = fileId ? new Date(0) : new Date(`${dubaiDay(new Date())}T00:00:00+04:00`);
  const actions = await aiActions(w.organization.id, { since, limit: fileId ? 50 : 200, fileId });
  return c.json({ actions: actions.map(forScreen) });
});

jurisAiDeskRoute.post("/:slug/desk/ai/actions/:id/undo", async (c) => {
  const w = await writer(c);
  if (!w.organization) return w.answer;
  const actionId = c.req.param("id");
  const result = UUID.test(actionId) ? await undoAiAction(w.organization.id, actionId, w.actor) : null;
  if (!result) return c.json({ error: "Not found" }, 404);
  return "refused" in result ? c.json({ error: result.refused }, 409) : c.json(result);
});

jurisAiDeskRoute.get("/:slug/desk/ai/needs-person", async (c) => {
  const w = await family(c);
  if (!w.organization) return w.answer;
  return c.json({ items: (await aiNeedsPerson(w.organization.id)).map(forScreen) });
});

jurisAiDeskRoute.post("/:slug/desk/ai/needs-person/:id/resolve", async (c) => {
  const w = await writer(c);
  if (!w.organization) return w.answer;
  const actionId = c.req.param("id");
  const resolved = UUID.test(actionId) && (await resolveHandOff(w.organization.id, actionId, w.actor));
  return resolved ? c.json({ resolved: true }) : c.json({ error: "Not found" }, 404);
});

/** Yesterday, in Dubai. */
jurisAiDeskRoute.get("/:slug/desk/ai/brief", async (c) => {
  const w = await family(c);
  if (!w.organization) return w.answer;
  return c.json({ brief: await morningBrief(w.organization.id, new Date()) });
});
