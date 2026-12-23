import { Hono, type Context } from "hono";
import {
  closeFile,
  createService,
  deskConflicts,
  deskDashboard,
  fileHistory,
  filesForContact,
  findOrganizationBySlug,
  getDesk,
  listServices,
  moveFile,
  openFile,
  reopenFile,
  updateFile,
  updateService,
  type Actor,
  type FileFields,
  type ServiceFields,
} from "@nexus/db";
import { conflictWords, dashPeriod, deskFor, inJurisPrimeFamily, LANES, type LaneId } from "@nexus/shared";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";
import { actorOf as personOf } from "../lib/actor.js";
import { tellClient } from "../lib/tell-client.js";
import { aiDeskAfterStaffEdit } from "../services/ai-desk-triggers.js";

/**
 * The client desk (1 Dec 2026): JurisPrime staff move clients' files through a
 * lane's steps, as the SFS workflow board moves deals.
 *
 * MOUNTED UNDER /api/organizations/:slug, behind the tenant guard, so staff
 * reach only their own business's desk and an operator any.
 *
 * WHO ACTED comes from the session and never from the request body. "View as
 * staff" has nobody's name on it, so it may look but not change anything.
 * Services (the fees and documents the AI quotes) are an admin's to edit, and
 * only an admin reopens a closed file.
 *
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */
export const clientDeskRoute = new Hono();

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };

function actorOf(scope: SessionScope): Actor | null {
  if (scope.role === "operator") return scope.adminId ? { adminId: scope.adminId } : null;
  return scope.employeeId ? { employeeId: scope.employeeId } : null;
}

const LOOK_ONLY = "Viewing as staff is look-only here.";
const ADMINS_ONLY = "Only an admin can do this.";
const CLOSED = "This file is closed.";
const ALREADY_OPEN = "This client already has an open file on this lane.";
const LANE_IDS = Object.keys(LANES);

/** A step's name from its id, whichever lane it is on. */
const stepName = (id: string) =>
  Object.values(LANES)
    .flatMap((l) => l.steps)
    .find((s) => s.id === id)?.name ?? id;

/** The business, if it has a desk; otherwise the answer to send. */
async function deskBusiness(c: Context) {
  const organization = await findOrganizationBySlug(c.req.param("slug") ?? "");
  if (!organization) return { answer: c.json({ error: "Organization not found" }, 404) };
  if (!deskFor(organization.slug)) return { answer: c.json({ error: "This business has no desk." }, 404) };
  return { organization };
}

/** Every write by staff or admin: the business and who acted — or the answer to send. */
async function writer(c: Context) {
  const { organization, answer } = await deskBusiness(c);
  if (!organization) return { answer };
  const actor = actorOf(scopeOf(c));
  if (!actor) return { answer: c.json({ error: LOOK_ONLY }, 403) };
  return { organization, actor };
}

/** An admin's writes: the business and the admin — or the answer to send. */
async function adminWriter(c: Context) {
  if (scopeOf(c).role !== "operator") return { answer: c.json({ error: ADMINS_ONLY }, 403) };
  return writer(c);
}

async function body(c: Context): Promise<Record<string, unknown>> {
  const raw = await c.req.json().catch(() => null);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

// ---------------------------------------------------------------------------
// Fields. Unknown keys are dropped.
// ---------------------------------------------------------------------------

type Parse<T> = { fields: T } | { error: string };
type Check = (v: unknown) => { ok: true; value: unknown } | { ok: false };

const ok = (value: unknown) => ({ ok: true as const, value });
const bad = { ok: false as const };
const nullable = (check: Check): Check => (v) => (v === null ? ok(null) : check(v));

/** Dirhams: a number, or digits with an optional decimal point; 0 to 10,000,000. */
const money: Check = nullable((v) => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+(\.\d{1,2})?$/.test(v.trim()) ? Number(v.trim()) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? ok(n) : bad;
});
const day: Check = nullable((v) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return bad;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? ok(v) : bad;
});
/** Optional text: trimmed; blank is nothing. */
const text = (max: number): Check => nullable((v) => (typeof v === "string" && v.length <= max ? ok(v.trim() || null) : bad));
const oneOf = (values: readonly string[]): Check => nullable((v) => (typeof v === "string" && values.includes(v) ? ok(v) : bad));
const id: Check = nullable((v) => (typeof v === "string" && v.length > 0 && v.length <= 64 ? ok(v) : bad));
const flag: Check = (v) => (typeof v === "boolean" ? ok(v) : bad);
const whole = (min: number, max: number): Check => nullable((v) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? ok(v) : bad));
/** A payment link: https only, so a client is never sent to javascript: or plain http. */
const httpsLink: Check = nullable((v) => (typeof v === "string" && /^https:\/\//.test(v) && v.length <= 500 ? ok(v.trim()) : bad));
/** Documents: a list of names, each up to 120 characters, at most 40. */
const documents: Check = (v) =>
  Array.isArray(v) && v.length <= 40 && v.every((d) => typeof d === "string" && d.length <= 120) ? ok(v.map((d: string) => d.trim()).filter(Boolean)) : bad;

const FILE_CHECKS: Record<keyof FileFields, Check> = {
  serviceId: id,
  assignedEmployeeId: id,
  summary: text(500),
  quoteAed: money,
  paymentLink: httpsLink,
  paidAed: money,
  paidOn: day,
  documentsIn: documents,
  otherParty: text(200),
  conflictChecked: flag,
  engagementSignedOn: day,
  poaIssuedOn: day,
  dueOn: day,
  notes: text(4000),
};

const SERVICE_CHECKS: Record<string, Check> = {
  name: (v) => (typeof v === "string" && v.trim().length > 0 && v.length <= 160 ? ok(v.trim()) : bad),
  feeKind: oneOf(["fixed", "range", "lawyer_sets", "staff_confirms"]),
  feeFromAed: money,
  feeToAed: money,
  documents,
  turnaroundDays: whole(0, 365),
  nextServiceId: id,
  active: flag,
  sort: whole(-10_000, 10_000),
};

function parseWith<T>(raw: Record<string, unknown>, checks: Record<string, Check>): Parse<T> {
  const fields: Record<string, unknown> = {};
  for (const [key, check] of Object.entries(checks)) {
    if (!(key in raw) || raw[key] === undefined) continue;
    const result = check(raw[key]);
    if (!result.ok) return { error: `Invalid ${key}.` };
    fields[key] = result.value;
  }
  return { fields: fields as T };
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

/** A record, or one of the module's other answers, as a response. */
function answer(c: Context, result: unknown, created = false) {
  if (result === null) return c.json({ error: "Not found" }, 404);
  if (typeof result === "object" && result) {
    if ("refused" in result) return c.json({ error: (result as { refused: string }).refused }, 422);
    if ("closed" in result) return c.json({ error: CLOSED }, 409);
  }
  return c.json(result, created ? 201 : 200);
}

type MoveAnswer = { ok: unknown } | { moved: string } | { closed: true } | { refused: string } | null;

function answerMove(c: Context, result: MoveAnswer) {
  if (result === null) return c.json({ error: "File not found" }, 404);
  if ("moved" in result) {
    return c.json({ error: `Someone moved this file — it is now on ${stepName(result.moved)}.`, step: result.moved }, 409);
  }
  if ("closed" in result) return c.json({ error: CLOSED }, 409);
  if ("refused" in result) return c.json({ error: result.refused }, 422);
  return c.json(result.ok);
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

clientDeskRoute.get("/:slug/desk", async (c) => {
  const { organization, answer: no } = await deskBusiness(c);
  if (!organization) return no;
  return c.json(await getDesk({ organizationId: organization.id, slug: organization.slug, timezone: organization.timezone }));
});

// Juris Prime's dashboard, REM style (19 Dec 2026): the whole desk for everyone,
// as the desk itself; reply times, waiting customers and the agenda are a staff
// member's own. 7, 30 or 90 days.
clientDeskRoute.get("/:slug/desk/dashboard", async (c) => {
  const { organization, answer: no } = await deskBusiness(c);
  if (!organization) return no;
  const scope = scopeOf(c);
  const viewer =
    seesWholeBusiness(scope)
      ? { employeeId: scope.role === "operator" ? null : (scope.employeeId ?? null), seesAll: true }
      : { employeeId: scope.employeeId ?? null, seesAll: false };
  const dashboard = await deskDashboard(organization.id, organization.slug, viewer, dashPeriod(c.req.query("days")));
  return c.json({ dashboard });
});

clientDeskRoute.get("/:slug/desk/services", async (c) => {
  const { organization, answer: no } = await deskBusiness(c);
  if (!organization) return no;
  return c.json(await listServices(organization.id));
});

clientDeskRoute.post("/:slug/desk/services", async (c) => {
  const w = await adminWriter(c);
  if (!w.organization) return w.answer;
  const raw = await body(c);
  if (typeof raw.lane !== "string" || !LANE_IDS.includes(raw.lane)) return c.json({ error: "Invalid lane." }, 400);
  const parsed = parseWith<ServiceFields>(raw, SERVICE_CHECKS);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  if (typeof parsed.fields.name !== "string") return c.json({ error: "Invalid name." }, 400);
  const fields = { ...parsed.fields, lane: raw.lane as LaneId, name: parsed.fields.name };
  return answer(c, await createService(w.organization.id, w.actor, fields), true);
});

clientDeskRoute.patch("/:slug/desk/services/:id", async (c) => {
  const w = await adminWriter(c);
  if (!w.organization) return w.answer;
  const parsed = parseWith<ServiceFields>(await body(c), SERVICE_CHECKS);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  return answer(c, await updateService(w.organization.id, w.actor, c.req.param("id"), parsed.fields));
});

clientDeskRoute.get("/:slug/desk/contacts/:contactId/files", async (c) => {
  const { organization, answer: no } = await deskBusiness(c);
  if (!organization) return no;
  return c.json(await filesForContact(organization.id, c.req.param("contactId")));
});

clientDeskRoute.post("/:slug/desk/files", async (c) => {
  const w = await writer(c);
  if (!w.organization) return w.answer;
  const raw = await body(c);
  if (typeof raw.contactId !== "string" || !raw.contactId || raw.contactId.length > 64) return c.json({ error: "contactId is required." }, 400);
  if (typeof raw.lane !== "string" || !LANE_IDS.includes(raw.lane)) return c.json({ error: "Invalid lane." }, 400);
  const parsed = parseWith<{ serviceId?: string | null; summary?: string | null }>(raw, { serviceId: id, summary: text(500) });
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const result = await openFile(w.organization.id, w.actor, { ...parsed.fields, contactId: raw.contactId, lane: raw.lane as LaneId });
  if ("refused" in result) return c.json({ error: result.refused }, 422);
  return c.json(result, result.existing ? 200 : 201);
});

clientDeskRoute.patch("/:slug/desk/files/:id", async (c) => {
  const w = await writer(c);
  if (!w.organization) return w.answer;
  const parsed = parseWith<FileFields>(await body(c), FILE_CHECKS);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const result = await updateFile(w.organization.id, w.actor, c.req.param("id"), parsed.fields);
  // The AI desk manager looks at the file again (JurisPrime family only; never throws). A reassignment
  // just set the 30-minute hold, so its run waits that out; an edit of facts runs now.
  if (result && "id" in result) {
    await aiDeskAfterStaffEdit(w.organization.id, result.id, result.aiHoldUntil !== null && Date.parse(result.aiHoldUntil) > Date.now());
  }
  return answer(c, result);
});

clientDeskRoute.post("/:slug/desk/files/:id/move", async (c) => {
  const w = await writer(c);
  if (!w.organization) return w.answer;
  const raw = await body(c);
  if (typeof raw.from !== "string" || typeof raw.to !== "string") return c.json({ error: "from and to must be step ids." }, 400);
  const result = await moveFile(w.organization.id, w.actor, c.req.param("id"), { from: raw.from, to: raw.to });
  // A person's move holds the AI off the file for 30 minutes; its run comes after.
  if (result && "ok" in result) await aiDeskAfterStaffEdit(w.organization.id, c.req.param("id"), true);
  return answerMove(c, result);
});

clientDeskRoute.post("/:slug/desk/files/:id/close", async (c) => {
  const w = await writer(c);
  if (!w.organization) return w.answer;
  const raw = await body(c);
  if (typeof raw.reason !== "string" || !raw.reason) return c.json({ error: "reason is required." }, 400);
  const result = await closeFile(w.organization.id, w.actor, c.req.param("id"), { reason: raw.reason });
  if (result === null) return c.json({ error: "File not found" }, 404);
  if ("closed" in result) return c.json({ error: CLOSED }, 409);
  if ("refused" in result) return c.json({ error: result.refused }, 422);
  // As a move: held 30 minutes, so the run comes after (on a closed file it finds nothing to do).
  await aiDeskAfterStaffEdit(w.organization.id, c.req.param("id"), true);
  return c.json({ ok: true });
});

clientDeskRoute.post("/:slug/desk/files/:id/reopen", async (c) => {
  const w = await adminWriter(c);
  if (!w.organization) return w.answer;
  if (!("adminId" in w.actor)) return c.json({ error: ADMINS_ONLY }, 403);
  try {
    return answer(c, await reopenFile(w.organization.id, { adminId: w.actor.adminId }, c.req.param("id")));
  } catch (err) {
    // A new open of the same client and lane won the race for the unique index.
    if ((err as { code?: string } | null)?.code === "23505") return c.json({ error: ALREADY_OPEN }, 409);
    throw err;
  }
});

clientDeskRoute.get("/:slug/desk/files/:id/history", async (c) => {
  const { organization, answer: no } = await deskBusiness(c);
  if (!organization) return no;
  const moves = await fileHistory(organization.id, c.req.param("id"));
  return moves === null ? c.json({ error: "File not found" }, 404) : c.json(moves);
});

// ---------------------------------------------------------------------------
// Juris Prime growth (22 Dec 2026): the conflict search and Tell the client,
// for the two JurisPrime businesses alone. ABR's desk and every other business
// answer 404, as if the routes were not there.
// Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §2
// ---------------------------------------------------------------------------

const NOT_HERE = "This is not on this business's desk.";
const TELL_MAX = 4096;

/** Possible conflicts for a file's other party (or a name typed but not saved: ?name=). Never a file's notes. */
clientDeskRoute.get("/:slug/desk/files/:id/conflicts", async (c) => {
  const { organization, answer: no } = await deskBusiness(c);
  if (!organization) return no;
  if (!inJurisPrimeFamily(organization.slug)) return c.json({ error: NOT_HERE }, 404);
  const name = c.req.query("name");
  if (name !== undefined && name.length > 200) return c.json({ error: "The other party's name is at most 200 characters." }, 400);
  // One common word ("Mohammed") would list the sister firm's clients: a typed name needs two words of a name.
  if (name !== undefined && conflictWords(name).length < 2) {
    return c.json({ error: "Type at least two words of the other party's name to check past clients." }, 400);
  }
  const found = await deskConflicts(organization.id, c.req.param("id"), name ?? null);
  return found === null ? c.json({ error: "File not found" }, 404) : c.json(found);
});

/**
 * A person sends a step's sentence in the client's chat, through the inbox's
 * own door and only inside WhatsApp's 24 hours; the move remembers it was told.
 */
clientDeskRoute.post("/:slug/desk/files/:id/tell-client", async (c) => {
  const w = await writer(c);
  if (!w.organization) return w.answer;
  if (!inJurisPrimeFamily(w.organization.slug)) return c.json({ error: NOT_HERE }, 404);
  const raw = await body(c);
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (!text) return c.json({ error: "Write the message first." }, 400);
  if (text.length > TELL_MAX) return c.json({ error: "Keep the message under 4,096 characters." }, 400);
  const person = await personOf(c);
  const result = await tellClient({
    organizationId: w.organization.id,
    fileId: c.req.param("id"),
    text,
    sender: { id: person.id, name: person.name, employeeId: "employeeId" in w.actor ? w.actor.employeeId : null },
  });
  if (result === null) return c.json({ error: "File not found" }, 404);
  if ("error" in result) return c.json({ error: result.error }, result.status);
  return c.json({ sent: true });
});
