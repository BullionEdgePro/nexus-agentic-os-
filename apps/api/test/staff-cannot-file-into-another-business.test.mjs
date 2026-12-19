/**
 * Audit 19 Dec 2026: a staff member's new task or appointment stays in their own
 * business. POST /api/tasks and /api/bookings took the business from the
 * conversation named in the body, so a staff member holding another business's
 * conversation id filed work into it and read back that customer's name and
 * number. With `within` (the staff member's business) the conversation and the
 * customer must be that business's own; routed chats still count as its own.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `19121940-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MINE = id(1);
const THEIRS = id(2);
const MY_CUSTOMER = id(21);
const THEIR_CUSTOMER = id(22);
const ROUTED_CUSTOMER = id(23);
const MY_CHAT = id(31);
const THEIR_CHAT = id(32);
const ROUTED_CHAT = id(33);
const STAFF = id(11);
const COLLEAGUE = id(12);
const MY_TASK = id(41);
const THEIR_TASK = id(42);
const HELPING_TASK = id(43);
let owner;
let app;
let token;
let dbTurn;
let lib;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261240)");
  await owner.query(`delete from organizations where id in ($1, $2)`, [MINE, THEIRS]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'sf-mine', 'Mine', '919401', '819401', 'Asia/Dubai'), ($2, 'sf-theirs', 'Theirs', '919402', '819402', 'Asia/Dubai')`,
    [MINE, THEIRS]
  );
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, display_name) values
       ($1, $4, '971507019401', 'My customer'), ($2, $5, '971507019402', 'Their customer'), ($3, $5, '971507019403', 'Routed to me')`,
    [MY_CUSTOMER, THEIR_CUSTOMER, ROUTED_CUSTOMER, MINE, THEIRS]
  );
  await owner.query(
    `insert into conversations (id, organization_id, contact_id, status, routed_organization_id) values
       ($1, $4, $5, 'open', null), ($2, $6, $7, 'open', null), ($3, $6, $8, 'open', $4)`,
    [MY_CHAT, THEIR_CHAT, ROUTED_CHAT, MINE, MY_CUSTOMER, THEIRS, THEIR_CUSTOMER, ROUTED_CUSTOMER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active) values ($1, $2, 'SF1', 'Staff Mine', '971500001941', true)`,
    [STAFF, MINE]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active) values ($1, $2, 'SF2', 'Colleague', '971500001942', true)`,
    [COLLEAGUE, MINE]
  );
  await owner.query(
    `insert into tasks (id, organization_id, title, employee_id, helper_employee_ids) values
       ($1, $4, 'Mine to do', $5, '{}'), ($2, $4, 'Colleague''s', $6, '{}'), ($3, $4, 'I help', $6, array[$5]::uuid[])`,
    [MY_TASK, THEIR_TASK, HELPING_TASK, MINE, STAFF, COLLEAGUE]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  const { signSession } = await import("../../web/lib/auth.ts");
  token = await signSession("sf-staff@localhost.test", { role: "employee", employeeId: STAFF, organizationId: MINE, organizationSlug: "sf-mine" });
  const { Hono } = await import("hono");
  const { requireAuth } = await import("../src/middleware/require-auth.ts");
  const { tenantContext } = await import("../src/middleware/tenant-context.ts");
  const { tasksRoute } = await import("../src/routes/tasks.ts");
  const { bookingsRoute } = await import("../src/routes/bookings.ts");
  const { automationsRoute } = await import("../src/routes/automations.ts");
  app = new Hono();
  app.use("/api/*", requireAuth);
  app.use("/api/*", tenantContext);
  app.route("/api/tasks", tasksRoute);
  app.route("/api/bookings", bookingsRoute);
  app.route("/api/automations", automationsRoute);
});

after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id in ($1, $2)`, [MINE, THEIRS]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261240)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const soon = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const post = async (path, body) => {
  const r = await app.request(path, { method: "POST", headers: { cookie: `nexus_session=${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const refusedText = /does not exist, or is not visible from here|not a customer of this business/;

test("a task in another business's chat is refused, and says nothing of that customer", db, async () => {
  const r = await post("/api/tasks", { conversationId: THEIR_CHAT, title: "Sneak in" });
  assert.equal(r.status, 400);
  assert.match(r.body.error, refusedText);
  assert.ok(!JSON.stringify(r.body).includes("Their customer"));
  const n = (await owner.query(`select count(*)::int as n from tasks where organization_id = $1`, [THEIRS])).rows[0].n;
  assert.equal(n, 0);
});

test("a task in my own chat, and in one routed to me, is made in my business", db, async () => {
  const own = await post("/api/tasks", { conversationId: MY_CHAT, title: "Mine" });
  assert.equal(own.status, 201);
  assert.equal(own.body.task.organizationId, MINE);
  const routed = await post("/api/tasks", { conversationId: ROUTED_CHAT, title: "Routed" });
  assert.equal(routed.status, 201);
  assert.equal(routed.body.task.organizationId, MINE);
});

test("a task naming another business's customer is refused; one routed to me is fine", db, async () => {
  const r = await post("/api/tasks", { contactId: THEIR_CUSTOMER, title: "Their person" });
  assert.equal(r.status, 400);
  assert.match(r.body.error, refusedText);
  const ok = await post("/api/tasks", { contactId: ROUTED_CUSTOMER, title: "A person routed to me" });
  assert.equal(ok.status, 201);
});

test("an appointment in another business's chat, or with its customer, is refused; my own is made", db, async () => {
  const a = await post("/api/bookings", { conversationId: THEIR_CHAT, startsAt: soon(24), endsAt: soon(25) });
  assert.equal(a.status, 400);
  assert.match(a.body.error, refusedText);
  const b = await post("/api/bookings", { contactId: THEIR_CUSTOMER, startsAt: soon(26), endsAt: soon(27) });
  assert.equal(b.status, 400);
  assert.match(b.body.error, refusedText);
  const ok = await post("/api/bookings", { conversationId: MY_CHAT, startsAt: soon(28), endsAt: soon(29) });
  assert.equal(ok.status, 201);
});

test("automations are the owner's: staff cannot create, switch off or delete a rule (audit 19 Dec 2026)", db, async () => {
  const made = await post("/api/automations", { name: "Staff rule", trigger: "no_reply", action: "create_task" });
  assert.equal(made.status, 403);
  for (const method of ["PATCH", "DELETE"]) {
    const r = await app.request("/api/automations/19121940-0000-4000-8000-000000000099", {
      method,
      headers: { cookie: `nexus_session=${token}`, "content-type": "application/json" },
      body: method === "PATCH" ? JSON.stringify({ enabled: false }) : undefined,
    });
    assert.equal(r.status, 403, method);
  }
  const list = await app.request("/api/automations", { headers: { cookie: `nexus_session=${token}` } });
  assert.equal(list.status, 200, "reading stays open, as before");
});

// ---- A5b: a member of staff changes only the follow-ups that are theirs ----------------------------

const patch = async (taskId, body) => {
  const r = await app.request(`/api/tasks/${taskId}`, { method: "PATCH", headers: { cookie: `nexus_session=${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

test("staff cannot close, move or take a colleague's follow-up (audit 19 Dec 2026, A5b)", db, async () => {
  assert.equal((await patch(THEIR_TASK, { status: "done" })).status, 404);
  assert.equal((await patch(THEIR_TASK, { employeeId: STAFF })).status, 404);
  assert.equal((await patch(THEIR_TASK, { dueAt: soon(5) })).status, 404);
  const row = (await owner.query(`select status, employee_id from tasks where id = $1`, [THEIR_TASK])).rows[0];
  assert.deepEqual(row, { status: "open", employee_id: COLLEAGUE });
});

test("staff close and hand on their own; a helper may close or move it, not take or give it away", db, async () => {
  assert.equal((await patch(MY_TASK, { dueAt: soon(6) })).status, 200);
  assert.equal((await patch(MY_TASK, { employeeId: COLLEAGUE })).status, 200);
  assert.equal((await patch(HELPING_TASK, { status: "done" })).status, 200);
  assert.equal((await patch(HELPING_TASK, { employeeId: STAFF })).status, 404);
});
