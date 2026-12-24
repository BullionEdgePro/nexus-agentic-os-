/**
 * The staff helpers leave a count for the AI team page (24 Dec 2026), through
 * the real routes and the real request wrapper, with only the AI replaced.
 *
 * What could go wrong, and must not: a use counted for the owner of a shared
 * WhatsApp number instead of the business the chat belongs to; an answer that
 * never came counted as work; and, worst, a count that cannot be saved costing
 * the person the answer they asked for.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL. Uses the slug
 * "sfs-international" because listings exist only on its workflow, and takes
 * the same turn as the add-form test, which uses it too.
 */
import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Hono } from "hono";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `14130000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, HOST, ME, SARA, CHAT] = [id(1), id(2), id(3), id(4), id(5)];
const SLUG = "sfs-international";
const staff = { sub: ME, role: "employee", employeeId: ME, organizationId: ORG, organizationSlug: SLUG };
const admin = { sub: "admin", role: "operator" };

let owner;
let dbTurn;
let app;
/** What the AI says next; null is "not available right now". */
let ai = "An answer.";
/** The reason, when the message writer turns a request down. */
let declined = null;
let matched = true;

const src = (path) => new URL(`../src/${path}`, import.meta.url).href;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(readFileSync(new URL("../../../packages/db/migrations/141-ai-helper-uses.sql", import.meta.url), "utf8"));
  await cleanUp();
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, is_number_owner)
     values ($1, $3, 'SFS', '914131', '814131', 'Asia/Dubai', false), ($2, 'ahu-host', 'Host', '914131', '814131', 'Asia/Dubai', true)`,
    [ORG, HOST, SLUG]
  );
  await owner.query(`insert into employees (id, organization_id, employee_code, full_name, is_active) values ($1, $2, 'HU1', 'Me Agent', true)`, [ME, ORG]);
  await owner.query(`insert into contacts (id, organization_id, wa_id, display_name) values ($1, $2, '971507014131', 'Sara')`, [SARA, HOST]);
  // The chat came in on the host's number and belongs to SFS.
  await owner.query(`insert into conversations (id, organization_id, contact_id, status, channel, routed_organization_id, employee_id) values ($1, $2, $3, 'open', 'whatsapp', $4, $5)`, [CHAT, HOST, SARA, ORG, ME]);
  await owner.query(`insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body) values ($1, $2, $3, 'inbound', 'contact', 'Is it still for rent?')`, [HOST, CHAT, SARA]);
  process.env.DATABASE_URL = APP_URL;

  const agents = await import("@nexus/agents");
  mock.module("@nexus/agents", {
    exports: {
      ...agents,
      completeText: async () => ai,
      completeRich: async () => (ai === null ? { ok: false, reason: "failed" } : { ok: true, text: ai }),
      askCopilot: async () => ({ matched, answer: "42", rows: [] }),
    },
  });
  mock.module(src("lib/message-writer.ts"), {
    exports: {
      takeWriterTurn: () => true,
      writeDrafts: async () => ai && (declined ? { drafts: [], note: declined } : { drafts: [ai], note: null }),
      rewriteDraft: async () => ai && (declined ? { note: declined } : ai),
    },
  });
  const listing = await import("../src/lib/listing-writer.ts");
  mock.module(src("lib/listing-writer.ts"), { exports: { ...listing, writeListing: async () => ai && { title: ai, description: ai } } });
  mock.module(src("queue/bayut-sync-queue.ts"), { exports: { queueBayutUnit: async () => undefined, queueBayutCycle: async () => undefined } });
  mock.module(src("queue/pf-sync-queue.ts"), { exports: { queuePfUnit: async () => undefined, queuePfCycle: async () => undefined } });

  const { requireTenantScope, requireConversationScope } = await import("../src/middleware/require-tenant-scope.ts");
  const { tenantContext } = await import("../src/middleware/tenant-context.ts");
  const { conversationsRoute } = await import("../src/routes/conversations.ts");
  const { conversationTasksRoute } = await import("../src/routes/tasks.ts");
  const { adminBulkWritingRoute } = await import("../src/routes/admin-bulk-writing.ts");
  const { workflowBoardRoute } = await import("../src/routes/workflow-board.ts");
  const { qualityRoute } = await import("../src/routes/quality.ts");
  const { assistantRoute } = await import("../src/routes/assistant.ts");
  // The same order as index.ts: scope, then the request's transaction, then the route.
  app = new Hono();
  app.use("*", async (c, next) => (c.set("scope", JSON.parse(c.req.header("x-test-scope"))), next()));
  app.use("/api/organizations/:slug/*", requireTenantScope);
  app.use("/api/organizations/:slug/*", tenantContext);
  app.use("/api/conversations/:id/*", requireConversationScope);
  app.use("/api/*", tenantContext);
  app.route("/api/organizations", workflowBoardRoute);
  app.route("/api/bulk", adminBulkWritingRoute);
  app.route("/api/quality", qualityRoute);
  app.route("/api/assistant", assistantRoute);
  app.route("/api/conversations", conversationTasksRoute);
  app.route("/api/conversations", conversationsRoute);
});

async function cleanUp() {
  await owner.query(`delete from messages where organization_id in ($1, $2)`, [ORG, HOST]);
  await owner.query(`delete from organizations where id in ($1, $2)`, [ORG, HOST]);
}

after(async () => {
  if (db.skip) return;
  try {
    await cleanUp();
  } finally {
    await dbTurn.query("select pg_advisory_unlock(20261102)");
    dbTurn.release();
    await owner.end();
    const { getPool } = await import("@nexus/db");
    await getPool().end();
  }
});

beforeEach(async () => {
  if (db.skip) return;
  ai = "An answer.";
  matched = true;
  declined = null;
  await owner.query(`delete from ai_helper_uses where organization_id in ($1, $2)`, [ORG, HOST]);
});

const post = async (scope, path, body = {}) => {
  const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json", "x-test-scope": JSON.stringify(scope) }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const counted = async () => {
  const { rows } = await owner.query(`select organization_id, helper, count(*)::int as n from ai_helper_uses where organization_id in ($1, $2) group by 1, 2 order by 2`, [ORG, HOST]);
  return rows.map((r) => [r.organization_id === ORG ? "sfs" : "host", r.helper, r.n]);
};

/** Every way a staff helper is asked, and what each one counts as. */
const ASKS = [
  ["a drafted reply", "replies", staff, `/api/conversations/${CHAT}/suggest`, {}],
  ["a polished reply", "replies", staff, `/api/conversations/${CHAT}/polish`, { text: "helo" }],
  ["a chat summed up", "replies", staff, `/api/conversations/${CHAT}/summary`, {}],
  ["a note turned into a task", "replies", staff, `/api/conversations/${CHAT}/tasks/understand`, { text: "call Sara tomorrow" }],
  ["a bulk message written", "writer", admin, `/api/bulk/${SLUG}/write`, { kind: "quick", brief: "new listings" }],
  ["a bulk message rewritten", "writer", admin, `/api/bulk/${SLUG}/rewrite`, { kind: "quick", change: "shorter", text: "hello" }],
  ["a listing written", "lister", staff, `/api/organizations/${SLUG}/workflow-board/write-listing`, { purpose: "rent", propertyType: "apartment", bedrooms: 2, community: "Dubai Marina" }],
  ["a question for the data analyst", "analyst", admin, `/api/quality/${SLUG}/ask`, { question: "how many?" }],
  ["a question for the Nexus guide", "guide", staff, `/api/assistant`, { question: "how do I add a client?" }],
];

for (const [what, helper, scope, path, body] of ASKS) {
  test(`${what} is counted once, for the business it was for`, db, async () => {
    const res = await post(scope, path, body);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(await counted(), [["sfs", helper, 1]]);
  });
}

test("the AI being away is not work", db, async () => {
  ai = null;
  matched = false;
  for (const [what, , scope, path, body] of ASKS) {
    const res = await post(scope, path, body);
    assert.ok(res.status === 200 ? what.includes("analyst") : res.status >= 500, `${what}: ${res.status}`);
  }
  assert.deepEqual(await counted(), []);
});

test("a message the writer turned down is not a message written", db, async () => {
  declined = "That would not be allowed.";
  assert.equal((await post(admin, `/api/bulk/${SLUG}/write`, { kind: "quick", brief: "spam" })).status, 200);
  assert.equal((await post(admin, `/api/bulk/${SLUG}/rewrite`, { kind: "quick", change: "shorter", text: "hello" })).status, 422);
  assert.deepEqual(await counted(), []);
});

test("a count that is held up never keeps the person waiting", db, async () => {
  const holder = await owner.connect();
  await holder.query("begin");
  await holder.query("lock table ai_helper_uses in access exclusive mode");
  const letGo = setTimeout(() => holder.query("rollback").catch(() => undefined), 8000);
  try {
    const began = Date.now();
    // In a chat, for the person's own business, and for an admin: each way the count is written.
    const asked = await Promise.all([ASKS[0], ASKS[5], ASKS.at(-1)].map(([, , scope, path, body]) => post(scope, path, body)));
    const took = Date.now() - began;
    assert.deepEqual(asked.map((r) => r.status), [200, 200, 200]);
    assert.ok(took < 4000, `the answers took ${took} ms`);
  } finally {
    clearTimeout(letGo);
    await holder.query("rollback").catch(() => undefined);
    holder.release();
  }
  // And the limit was for the count alone: the next answer is counted as ever.
  assert.equal((await post(ASKS[0][2], ASKS[0][3], ASKS[0][4])).status, 200);
  assert.deepEqual(await counted(), [["sfs", "replies", 1]]);
});

test("a count that cannot be saved never costs the person their answer", db, async () => {
  await owner.query(`alter table ai_helper_uses rename to ai_helper_uses_away`);
  try {
    for (const [what, , scope, path, body] of ASKS) {
      const res = await post(scope, path, body);
      assert.equal(res.status, 200, `${what}: ${JSON.stringify(res.body)}`);
    }
  } finally {
    await owner.query(`alter table ai_helper_uses_away rename to ai_helper_uses`);
  }
});

test("the admin's own question belongs to no business, so none is given it", db, async () => {
  assert.equal((await post(admin, "/api/assistant", { question: "how do I add a business?" })).status, 200);
  assert.deepEqual(await counted(), []);
});
