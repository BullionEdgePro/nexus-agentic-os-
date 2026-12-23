/**
 * The AI desk manager's door (23 Dec 2026): /api/organizations/:slug/desk/ai,
 * behind the tenant guard. The JurisPrime family only. Staff read and undo and
 * resolve; only an admin (the owner or a business admin) changes the switch;
 * "View as staff" reads and writes nothing. No model name, stored input or raw
 * error leaves.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (139 applied),
 * run with --test-concurrency=1 and --experimental-test-module-mocks.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Hono } from "hono";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const here = dirname(fileURLToPath(import.meta.url));

mock.module(new URL("../src/lib/logger.ts", import.meta.url), {
  exports: { logger: { error() {}, warn() {}, info() {}, debug() {} } },
});

const id = (n) => `17000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STAFF_L = id(11);
const ADMIN = id(14);
const AI = { ai: true };

let owner;
let dbTurn;
let lib;
let route;
let guard;
let tenant;
let LEGAL; // juris-prime-legal
let PRIME; // juris-prime
const createdOrgs = [];
const contacts = [];

const scopes = () => {
  const staff = { sub: "s", role: "employee", employeeId: STAFF_L, organizationId: LEGAL, organizationSlug: "juris-prime-legal" };
  return {
    staff,
    bizAdmin: { ...staff, businessAdmin: true },
    admin: { sub: "owner@x", role: "operator", adminId: ADMIN },
    // "View as staff": the previewed business, nobody's name on it.
    preview: { sub: "o", role: "employee", organizationId: LEGAL, organizationSlug: "juris-prime-legal" },
  };
};

/** The route as index.ts mounts it: the tenant guard, then the business's database scope. `guarded: false` leaves the route on its own. */
function as(scope, { guarded = true } = {}) {
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("scope", scope);
    await next();
  });
  if (guarded) app.use("/:slug/*", guard);
  app.use("/:slug/*", tenant);
  app.route("/", route);
  return app;
}

const LEGAL_AI = "/juris-prime-legal/desk/ai";
const send = (who, method, path, body) =>
  as(scopes()[who]).request(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const ROUTES = (slug, actionId = id(99)) => [
  ["GET", `/${slug}/desk/ai/mode`],
  ["PUT", `/${slug}/desk/ai/mode`, { mode: "act" }],
  ["GET", `/${slug}/desk/ai/actions?since=today`],
  ["POST", `/${slug}/desk/ai/actions/${actionId}/undo`],
  ["GET", `/${slug}/desk/ai/needs-person`],
  ["POST", `/${slug}/desk/ai/needs-person/${actionId}/resolve`],
  ["GET", `/${slug}/desk/ai/brief`],
];

let n = 0;
/** A client of `org` with a file (visa unless said) the AI just opened. */
async function opened(org, lane = "visa") {
  n += 1;
  const { rows } = await owner.query(
    `insert into contacts (organization_id, wa_id, display_name) values ($1, $2, $3) returning id`,
    [org, `9715077700${String(n).padStart(2, "0")}`, `AIDoor Client ${n}`]
  );
  contacts.push(rows[0].id);
  return (await lib.openFile(org, { adminId: ADMIN }, { contactId: rows[0].id, lane })).file;
}

const log = (org, fileId, action, over = {}) =>
  lib.recordAiAction(org, { fileId, action, input: {}, reason: "Because.", confidence: "high", result: "done", ...over });

/** An AI move from V1 to V2, logged as the runner logs it. */
async function moved(org = LEGAL) {
  const f = await opened(org);
  await lib.moveFile(org, AI, f.id, { from: "V1", to: "V2" });
  return { file: f, action: await log(org, f.id, "move", { input: { from: "V1", to: "V2" } }) };
}

const row = async (table, rowId) => (await owner.query(`select * from ${table} where id = $1`, [rowId])).rows[0];

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261201)");
  const { rows: made } = await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'juris-prime-legal', 'AIDoor Legal', '917000', '817000', 'Asia/Dubai'),
            ($2, 'juris-prime', 'AIDoor Prime', '917000', '817000', 'Asia/Dubai'),
            ($3, 'sfs-international', 'AIDoor SFS', '917001', '817001', 'Asia/Dubai'),
            ($4, 'abr', 'AIDoor ABR', '917002', '817002', 'Asia/Dubai')
     on conflict (slug) do nothing returning id`,
    [id(1), id(2), id(3), id(4)]
  );
  createdOrgs.push(...made.map((r) => r.id));
  const orgs = (await owner.query(`select id, slug from organizations where slug in ('juris-prime-legal', 'juris-prime')`)).rows;
  [LEGAL, PRIME] = ["juris-prime-legal", "juris-prime"].map((slug) => orgs.find((r) => r.slug === slug).id);
  await owner.query(`delete from contacts where wa_id like '9715077700%'`);
  await owner.query(`delete from employees where id = $1`, [STAFF_L]);
  await owner.query(`insert into employees (id, organization_id, employee_code, full_name, is_active) values ($1, $2, 'AIDOOR1', 'Dana', true)`, [STAFF_L, LEGAL]);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  await owner.query(`insert into admins (id, email, full_name, password_hash, is_active) values ($1, 'aidoor-admin@localhost.test', 'AIDoor Admin', 'x', true)`, [ADMIN]);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  route = (await import("../src/routes/juris-ai-desk.ts")).jurisAiDeskRoute;
  guard = (await import("../src/middleware/require-tenant-scope.ts")).requireTenantScope;
  tenant = (await import("../src/middleware/tenant-context.ts")).tenantContext;
});

after(async () => {
  if (db.skip) return;
  await owner.query(`update organizations set ai_desk_manager = 'off' where id = any($1::uuid[])`, [[LEGAL, PRIME]]);
  await owner.query(`delete from contacts where id = any($1::uuid[])`, [contacts]);
  await owner.query(`delete from employees where id = $1`, [STAFF_L]);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  if (createdOrgs.length) await owner.query(`delete from organizations where id = any($1::uuid[])`, [createdOrgs]);
  await dbTurn.query("select pg_advisory_unlock(20261201)");
  dbTurn.release();
  await owner.end();
  await lib.getPool().end();
});

test("the door sits behind the tenant guard, under /api/organizations/:slug", () => {
  const index = readFileSync(join(here, "..", "src", "index.ts"), "utf8");
  assert.match(index, /app\.route\("\/api\/organizations", jurisAiDeskRoute\)/);
  assert.ok(index.indexOf('app.use("/api/organizations/:slug/*", requireTenantScope)') < index.indexOf("jurisAiDeskRoute)"));
});

test("SFS gets 404 on every AI route", db, async () => {
  for (const slug of ["sfs-international", "abr", "nobody"]) {
    for (const [method, path, body] of ROUTES(slug)) {
      assert.equal((await send("admin", method, path, body)).status, 404, `${method} ${path}`);
    }
  }
});

test("staff can read but not change the mode", db, async () => {
  await owner.query(`update organizations set ai_desk_manager = 'off' where id = $1`, [LEGAL]);
  const got = await send("staff", "GET", `${LEGAL_AI}/mode`);
  assert.equal(got.status, 200);
  assert.deepEqual(await got.json(), { mode: "off" });
  assert.equal((await send("staff", "PUT", `${LEGAL_AI}/mode`, { mode: "act" })).status, 403);
  assert.equal((await row("organizations", LEGAL)).ai_desk_manager, "off");
});

test("admin sets watch; a business admin may too", db, async () => {
  const set = await send("admin", "PUT", `${LEGAL_AI}/mode`, { mode: "watch" });
  assert.equal(set.status, 200);
  assert.deepEqual(await set.json(), { mode: "watch" });
  assert.deepEqual(await (await send("admin", "GET", `${LEGAL_AI}/mode`)).json(), { mode: "watch" });
  assert.equal((await send("bizAdmin", "PUT", `${LEGAL_AI}/mode`, { mode: "off" })).status, 200);
  assert.equal((await row("organizations", LEGAL)).ai_desk_manager, "off");
});

test("bad mode is 400", db, async () => {
  for (const body of [{ mode: "on" }, { mode: 1 }, {}, null, []]) {
    const res = await send("admin", "PUT", `${LEGAL_AI}/mode`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match((await res.json()).error, /Off, Watch or Act/);
  }
});

test("today's actions, newest first, with no model name, stored input or raw error", db, async () => {
  const { file, action } = await moved();
  const failed = await log(LEGAL, file.id, "wait", { result: "failed", reason: "The run failed: 401 invalid x-api-key", model: "claude-secret" });
  const watched = await log(LEGAL, file.id, "message_client", {
    result: "watched",
    input: { decision: { action: "message_client", message: "Please send your photo.", messageKind: "documents", reason: "Docs.", confidence: "high" }, lookAgainAfter: "2026-12-24T00:00:00Z" },
    model: "claude-secret",
  });
  const old = await log(LEGAL, file.id, "wait");
  await owner.query(`update ai_desk_actions set at = now() - interval '2 days' where id = $1`, [old]);

  const res = await send("staff", "GET", `${LEGAL_AI}/actions?since=today`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.doesNotMatch(text, /claude-secret|x-api-key|lookAgainAfter/);
  const { actions } = JSON.parse(text);
  const mine = actions.filter((a) => a.fileId === file.id);
  assert.deepEqual(mine.map((a) => a.id), [watched, failed, action]);
  assert.deepEqual(mine[0].input, { message: "Please send your photo.", messageKind: "documents" });
  assert.equal(mine[1].reason, "The run failed. Check this file by hand.");
  assert.deepEqual([mine[2].action, mine[2].lane, mine[2].input], ["move", "visa", { from: "V1", to: "V2" }]);
  assert.match(mine[2].clientName, /^AIDoor Client/);
  assert.equal(mine[2].model, null);
});

test("staff undo the AI's action; twice is 409 with words", db, async () => {
  const { file, action } = await moved();
  const res = await send("staff", "POST", `${LEGAL_AI}/actions/${action}/undo`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { undone: true });
  assert.equal((await row("client_files", file.id)).step, "V1");
  assert.equal((await row("ai_desk_actions", action)).undone_by_employee_id, STAFF_L);
  const again = await send("staff", "POST", `${LEGAL_AI}/actions/${action}/undo`);
  assert.equal(again.status, 409);
  assert.match((await again.json()).error, /already undone/);
});

test("undo of an older action is 409 with words", db, async () => {
  const { file, action } = await moved();
  await lib.moveFile(LEGAL, AI, file.id, { from: "V2", to: "V1" });
  await log(LEGAL, file.id, "move", { input: { from: "V2", to: "V1" } });
  const res = await send("admin", "POST", `${LEGAL_AI}/actions/${action}/undo`);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /latest action/);
  assert.equal((await row("client_files", file.id)).ai_paused_until, null);
});

test("a watched, refused, failed or handed row has nothing to undo", db, async () => {
  const { file } = await moved();
  for (const result of ["watched", "refused", "failed", "handed"]) {
    const action = await log(LEGAL, file.id, result === "handed" ? "hand_to_person" : "move", { result, input: { from: "V1", to: "V2" } });
    const res = await send("staff", "POST", `${LEGAL_AI}/actions/${action}/undo`);
    assert.equal(res.status, 409, result);
    assert.match((await res.json()).error, /Nothing to undo/);
  }
  const stored = await row("client_files", file.id);
  assert.deepEqual([stored.step, stored.ai_paused_until], ["V2", null]);
});

test("view as staff cannot undo, resolve or set the mode, but can read", db, async () => {
  const { file, action } = await moved();
  const hand = await log(LEGAL, file.id, "hand_to_person", { result: "handed" });
  for (const path of [`${LEGAL_AI}/actions/${action}/undo`, `${LEGAL_AI}/needs-person/${hand}/resolve`]) {
    const res = await send("preview", "POST", path);
    assert.equal(res.status, 403, path);
    assert.match((await res.json()).error, /look-only/);
  }
  assert.equal((await send("preview", "PUT", `${LEGAL_AI}/mode`, { mode: "act" })).status, 403);
  assert.equal((await row("client_files", file.id)).step, "V2");
  assert.equal((await row("ai_desk_actions", hand)).resolved_at, null);
  for (const path of ["mode", "actions?since=today", "needs-person", "brief"]) {
    assert.equal((await send("preview", "GET", `${LEGAL_AI}/${path}`)).status, 200, path);
  }
});

test("needs a person: listed, and only an open hand-off resolves", db, async () => {
  const { file, action } = await moved();
  const hand = await log(LEGAL, file.id, "hand_to_person", { result: "handed", reason: "Check this one.", model: "claude-secret" });
  const { items } = await (await send("staff", "GET", `${LEGAL_AI}/needs-person`)).json();
  const item = items.find((i) => i.id === hand);
  assert.deepEqual([item.reason, item.model, item.fileId], ["Check this one.", null, file.id]);
  assert.ok(!items.some((i) => i.id === action));

  assert.equal((await send("staff", "POST", `${LEGAL_AI}/needs-person/${action}/resolve`)).status, 404, "a done row");
  assert.equal((await send("staff", "POST", `${LEGAL_AI}/needs-person/not-an-id/resolve`)).status, 404);
  const res = await send("staff", "POST", `${LEGAL_AI}/needs-person/${hand}/resolve`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { resolved: true });
  assert.ok((await row("ai_desk_actions", hand)).resolved_at);
  assert.equal((await send("staff", "POST", `${LEGAL_AI}/needs-person/${hand}/resolve`)).status, 404, "twice");
});

test("the sister business's action is a 404: untouched and not told", db, async () => {
  // Attestation is the sister's lane; a done row of its own is enough to try to undo.
  const file = await opened(PRIME, "attestation");
  const action = await log(PRIME, file.id, "move", { input: { from: "A1", to: "A2" } });
  const hand = await log(PRIME, file.id, "hand_to_person", { result: "handed", reason: "Sister's own words." });
  for (const who of ["admin", "bizAdmin", "staff"]) {
    for (const path of [`${LEGAL_AI}/actions/${action}/undo`, `${LEGAL_AI}/needs-person/${hand}/resolve`]) {
      const res = await send(who, "POST", path);
      assert.equal(res.status, 404, `${who} ${path}`);
      assert.deepEqual(await res.json(), { error: "Not found" });
    }
  }
  assert.equal((await send("admin", "POST", `${LEGAL_AI}/actions/not-an-id/undo`)).status, 404);
  const stored = await row("client_files", file.id);
  assert.deepEqual([stored.step, stored.ai_paused_until], [file.step, null]);
  assert.equal((await row("ai_desk_actions", action)).undone_at, null);
  assert.equal((await row("ai_desk_actions", hand)).resolved_at, null);
  for (const path of ["actions?since=today", "needs-person", "brief"]) {
    assert.doesNotMatch(await (await send("admin", "GET", `${LEGAL_AI}/${path}`)).text(), new RegExp(`${file.id}|Sister's own words`), path);
  }
  // Staff of one business do not reach the other's door at all.
  assert.equal((await send("staff", "GET", "/juris-prime/desk/ai/actions?since=today")).status, 403);
});

test("a refused row says why it was refused", db, async () => {
  const { file } = await moved();
  const why = "The file has moved since; it is now on V3.";
  const refused = await log(LEGAL, file.id, "move", { result: "refused", refusedWhy: why, input: { decision: { action: "move", to: "V2" } } });
  const { actions } = await (await send("staff", "GET", `${LEGAL_AI}/actions?since=today`)).json();
  assert.equal(actions.find((a) => a.id === refused).refusedWhy, why);
});

test("a quote or notice that was held does not look sent", db, async () => {
  const { file } = await moved();
  const heldWhy = "The reply judge held this message.";
  const quote = await log(LEGAL, file.id, "send_quote", {
    input: { before: { quoteAed: null }, quoteAed: 900, messageKind: "quote_followup", sent: false, heldWhy },
  });
  const heldNotice = { messageKind: "conflict", message: "We are unable to act for you on this matter.", heldWhy };
  const close = await log(LEGAL, file.id, "close", { input: { closeReason: "conflict", heldNotice } });
  const { actions } = await (await send("staff", "GET", `${LEGAL_AI}/actions?since=today`)).json();
  assert.deepEqual(actions.find((a) => a.id === quote).input, { quoteAed: 900, messageKind: "quote_followup", sent: false, heldWhy });
  assert.deepEqual(actions.find((a) => a.id === close).input, { closeReason: "conflict", heldNotice });
});

test("the route itself refuses another business's admin on every write", db, async () => {
  const { file, action } = await moved();
  const hand = await log(LEGAL, file.id, "hand_to_person", { result: "handed" });
  await owner.query(`update organizations set ai_desk_manager = 'off' where id = $1`, [LEGAL]);
  // The sister's business admin, with the tenant guard taken away.
  const sister = { sub: "p", role: "employee", employeeId: STAFF_L, organizationId: PRIME, organizationSlug: "juris-prime", businessAdmin: true };
  const app = as(sister, { guarded: false });
  for (const [method, path, body] of [
    ["PUT", `${LEGAL_AI}/mode`, { mode: "act" }],
    ["POST", `${LEGAL_AI}/actions/${action}/undo`],
    ["POST", `${LEGAL_AI}/needs-person/${hand}/resolve`],
  ]) {
    const res = await app.request(path, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
    assert.equal(res.status, 403, `${method} ${path}`);
  }
  assert.equal((await row("organizations", LEGAL)).ai_desk_manager, "off");
  assert.equal((await row("client_files", file.id)).step, "V2");
  assert.equal((await row("ai_desk_actions", hand)).resolved_at, null);
});

test("a done wait has nothing to undo", db, async () => {
  const f = await opened(LEGAL);
  const wait = await log(LEGAL, f.id, "wait");
  const res = await send("staff", "POST", `${LEGAL_AI}/actions/${wait}/undo`);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "Nothing to undo." });
  assert.equal((await row("client_files", f.id)).ai_paused_until, null);
});

test("the brief is yesterday's, in Dubai", db, async () => {
  const res = await send("staff", "GET", `${LEGAL_AI}/brief`);
  assert.equal(res.status, 200);
  const { brief } = await res.json();
  const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(new Date(Date.now() - 86_400_000));
  assert.equal(brief.date, yesterday);
  assert.ok(Array.isArray(brief.waiting));
});

test("one file's AI actions come from any day, newest first; another business's or a bad id gives none", db, async () => {
  const { file, action } = await moved();
  await owner.query(`update ai_desk_actions set at = now() - interval '9 days' where id = $1`, [action]);
  const other = await moved();
  const res = await send("staff", "GET", `${LEGAL_AI}/actions?fileId=${file.id}`);
  assert.equal(res.status, 200);
  const { actions } = await res.json();
  assert.deepEqual(actions.map((a) => a.id), [action]);
  assert.equal(actions[0].model, null);
  assert.deepEqual((await (await send("staff", "GET", `${LEGAL_AI}/actions?fileId=nonsense`)).json()).actions, []);
  const sister = await (await send("admin", "GET", `/juris-prime/desk/ai/actions?fileId=${other.file.id}`)).json();
  assert.deepEqual(sister.actions, []);
});
