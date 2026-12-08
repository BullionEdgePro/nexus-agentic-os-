// A staff member can be one business's admin (8 Dec 2026).
//
// The owner: "make pooja admin of sfs international realestate only no other
// company be reliable and smart doing it". An admin account owns all five
// businesses, so Pooja keeps her staff record and her sign-in, and a flag on
// that record (employees.is_business_admin, migration 119) lifts the "only your
// own" narrowing inside her own business. Everything that keeps one business
// out of another stays as it is: she is still an `employee` scope, so the slug
// check, the conversation check, the business's row-level security and every
// admins-only door still apply.
//
// Proven here against a real database, with real signed cookies through the
// real requireAuth and the routes mounted as index.ts mounts them:
//   - flag on: the whole of her own business (chats, unassigned chats, Needs
//     attention, customers, tasks, appointments, search, the board, a
//     colleague's chats); flag off: her own only, as before;
//   - flag on: still refused every other business, every admins-only route and
//     every owner-only action;
//   - the flag is read from the database on every request: a cookie claiming it
//     grants nothing, and switching it off ends it on the next click;
//   - only an admin account can switch it, and only for that business's staff.
//
// Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (119 applied),
// run with --test-concurrency=1.
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const SFS = "95959595-0000-4000-8000-000000000001";
const OTHER = "95959595-0000-4000-8000-000000000002";
const POOJA = "95959595-0000-4000-8000-0000000000e1";
const COLLEAGUE = "95959595-0000-4000-8000-0000000000e2";
const OTHER_STAFF = "95959595-0000-4000-8000-0000000000e3";
const ADMIN = "95959595-0000-4000-8000-0000000000a1";
const SEAT = "95959595-0000-4000-8000-0000000000e4";
// The real slug: the workflow board exists only for the businesses that have one.
const SFS_SLUG = "sfs-international";
const OTHER_SLUG = "ba-other";
const SFS_NUMBER = "959001";
const OTHER_NUMBER = "959002";
process.env.NEXUS_SESSION_SECRET = "probe-session-secret";

// The Bayut and Property Finder sends are queued after a board write; no Redis here.
mock.module(new URL("../src/queue/bayut-sync-queue.ts", import.meta.url).href, {
  exports: { queueBayutUnit: async () => undefined, queueBayutCycle: async () => undefined },
});
mock.module(new URL("../src/queue/pf-sync-queue.ts", import.meta.url).href, {
  exports: { queuePfUnit: async () => undefined, queuePfCycle: async () => undefined },
});

let owner;
let dbTurn;
let lib;
let app;
let signSession;
const seeded = {};
let n = 0;

const person = (k) => `95959595-0000-4000-8000-1000000000${String(k).padStart(2, "0")}`;

async function chat(org, employee, number, name) {
  n += 1;
  const contact = person(n);
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, channel, display_name, owner_employee_id)
     values ($1, $2, $3, 'whatsapp', $4, $5)`,
    [contact, org, `9715595900${String(n).padStart(2, "0")}`, name, employee]
  );
  const id = (
    await owner.query(
      `insert into conversations (organization_id, contact_id, channel, phone_number_id, employee_id, collaborator_ids, status)
       values ($1, $2, 'whatsapp', $3, $4, '{}', 'open') returning id`,
      [org, contact, number, employee]
    )
  ).rows[0].id;
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
     values ($1, $2, $3, 'inbound', 'contact', 'Is the flat still free?', now() - interval '90 minutes')`,
    [org, id, contact]
  );
  return { id, contact };
}

const flag = (employeeId, on) => owner.query(`update employees set is_business_admin = $2 where id = $1`, [employeeId, on]);

const staffCookie = (employeeId, org, slug, extra = {}) =>
  signSession(`${employeeId}@localhost.test`, { role: "employee", employeeId, organizationId: org, organizationSlug: slug, ...extra });

async function ask(token, method, path, payload) {
  const res = await app.request(path, {
    method,
    headers: { cookie: `nexus_session=${token}`, "content-type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body, text };
}

const get = (token, path) => ask(token, "GET", path);
const has = (res, id) => res.text.includes(id);

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, is_number_owner)
     values ($1, $3, 'BA SFS', $5, '859001', 'Asia/Dubai', true),
            ($2, $4, 'BA Other', $6, '859002', 'Asia/Dubai', true)`,
    [SFS, OTHER, SFS_SLUG, OTHER_SLUG, SFS_NUMBER, OTHER_NUMBER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active)
     values ($1, $4, 'BA1', 'Pooja Test', true), ($2, $4, 'BA2', 'Colleague Test', true), ($3, $5, 'BA3', 'Other Staff', true)`,
    [POOJA, COLLEAGUE, OTHER_STAFF, SFS, OTHER]
  );
  await owner.query(
    `insert into admins (id, email, full_name, password_hash, is_active) values ($1, 'ba-owner@localhost.test', 'BA Owner', 'x', true)`,
    [ADMIN]
  );
  // The colleague already signs in with a code of their own; the owner's seat at
  // SFS (an admin account's staff record) has none.
  await owner.query(`update employees set access_code_hash = 'colleague-has-a-code', access_code_set_at = now() where id = $1`, [COLLEAGUE]);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active, admin_id) values ($1, $2, 'BA4', 'Owner Seat', true, $3)`,
    [SEAT, SFS, ADMIN]
  );

  seeded.mine = await chat(SFS, POOJA, SFS_NUMBER, "Zed Pooja Customer");
  seeded.colleagues = await chat(SFS, COLLEAGUE, SFS_NUMBER, "Zed Colleague Customer");
  seeded.nobodys = await chat(SFS, null, SFS_NUMBER, "Zed Nobody Customer");
  seeded.other = await chat(OTHER, OTHER_STAFF, OTHER_NUMBER, "Zed Other Customer");
  // A customer who wrote to SFS's number and was routed to the other business:
  // owned by SFS's number, SERVED by the other business.
  seeded.routedAway = await chat(SFS, OTHER_STAFF, SFS_NUMBER, "Zed Routed Away");
  await owner.query(`update conversations set routed_organization_id = $2 where id = $1`, [seeded.routedAway.id, OTHER]);

  const task = (org, employee, title) =>
    owner.query(`insert into tasks (organization_id, employee_id, title, status) values ($1, $2, $3, 'open') returning id`, [org, employee, title]);
  seeded.colleagueTask = (await task(SFS, COLLEAGUE, "Zed call the colleague's customer")).rows[0].id;
  seeded.otherTask = (await task(OTHER, OTHER_STAFF, "Zed call the other business's customer")).rows[0].id;

  const booking = (org, contact, employee) =>
    owner.query(
      `insert into bookings (organization_id, contact_id, employee_id, starts_at, ends_at, status, subject)
       values ($1, $2, $3, now() + interval '1 day', now() + interval '1 day 1 hour', 'confirmed', 'Viewing') returning id`,
      [org, contact, employee]
    );
  seeded.colleagueBooking = (await booking(SFS, seeded.colleagues.contact, COLLEAGUE)).rows[0].id;
  seeded.otherBooking = (await booking(OTHER, seeded.other.contact, OTHER_STAFF)).rows[0].id;

  const unit = (org, agent, reference) =>
    owner.query(`insert into property_units (organization_id, step, reference, agent_employee_id) values ($1, 'S5', $2, $3) returning id`, [
      org,
      reference,
      agent,
    ]);
  seeded.colleagueUnit = (await unit(SFS, COLLEAGUE, "BA-COLLEAGUE-1")).rows[0].id;
  seeded.otherUnit = (await unit(OTHER, OTHER_STAFF, "BA-OTHER-1")).rows[0].id;

  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  ({ signSession } = await import("../../web/lib/auth.ts"));

  // Mounted in index.ts's order.
  const { Hono } = await import("hono");
  const { requireAuth } = await import("../src/middleware/require-auth.ts");
  const { requireTenantScope, requireConversationScope, operatorOnly } = await import("../src/middleware/require-tenant-scope.ts");
  const { tenantContext } = await import("../src/middleware/tenant-context.ts");
  const { organizationsRoute } = await import("../src/routes/organizations.ts");
  const { contactsRoute } = await import("../src/routes/contacts.ts");
  const { attentionRoute } = await import("../src/routes/attention.ts");
  const { employeesRoute, conversationAssignmentRoute } = await import("../src/routes/employees.ts");
  const { workflowBoardRoute } = await import("../src/routes/workflow-board.ts");
  const { conversationsRoute } = await import("../src/routes/conversations.ts");
  const { tasksRoute } = await import("../src/routes/tasks.ts");
  const { bookingsRoute } = await import("../src/routes/bookings.ts");
  const { searchRoute } = await import("../src/routes/search.ts");
  const { meRoute } = await import("../src/routes/me.ts");
  app = new Hono();
  app.use("/api/*", requireAuth);
  app.use("/api/organizations/:slug/*", requireTenantScope);
  app.use("/api/organizations/:slug/*", tenantContext);
  app.use("/api/conversations/:id/*", requireConversationScope);
  for (const prefix of ["metrics", "activity", "links", "quality", "broadcasts", "bulk", "catalog", "channels", "hq"]) {
    app.use(`/api/${prefix}`, operatorOnly);
    app.use(`/api/${prefix}/*`, operatorOnly);
    app.all(`/api/${prefix}`, (c) => c.json({ reached: prefix }));
    app.all(`/api/${prefix}/*`, (c) => c.json({ reached: prefix }));
  }
  app.use("/api/*", tenantContext);
  app.route("/api/organizations", organizationsRoute);
  app.route("/api/organizations", contactsRoute);
  app.route("/api/organizations", attentionRoute);
  app.route("/api/organizations", employeesRoute);
  app.route("/api/organizations", workflowBoardRoute);
  app.route("/api/conversations", conversationsRoute);
  app.route("/api/conversations", conversationAssignmentRoute);
  app.route("/api/tasks", tasksRoute);
  app.route("/api/bookings", bookingsRoute);
  app.route("/api/search", searchRoute);
  app.route("/api/me", meRoute);
});

after(async () => {
  if (db.skip) return;
  try {
    const orgs = [SFS, OTHER];
    for (const table of ["workflow_moves", "unit_portals", "property_units", "bookings", "tasks", "messages", "conversations", "contacts"]) {
      await owner.query(`delete from ${table} where organization_id = any($1)`, [orgs]);
    }
    await owner.query(`delete from admins where id = $1`, [ADMIN]);
    await owner.query(`delete from employees where organization_id = any($1)`, [orgs]);
    await owner.query(`delete from organizations where id = any($1)`, [orgs]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const pooja = () => staffCookie(POOJA, SFS, SFS_SLUG);
const sfs = (path) => `/api/organizations/${SFS_SLUG}${path}`;
const otherBiz = (path) => `/api/organizations/${OTHER_SLUG}${path}`;

// --- Without the flag she is a staff member like any other --------------------------------------

test("without the flag, Pooja sees her own chats and not a colleague's", db, async () => {
  await flag(POOJA, false);
  const token = await pooja();
  const list = await get(token, sfs("/conversations"));
  assert.equal(list.status, 200, list.text);
  assert.ok(has(list, seeded.mine.id));
  assert.ok(!has(list, seeded.colleagues.id), "a colleague's chat was listed to plain staff");
  assert.ok(!has(list, seeded.nobodys.id));
  assert.equal((await get(token, `/api/conversations/${seeded.colleagues.id}/messages`)).status, 404);
  assert.equal((await get(token, `/api/organizations/${SFS_SLUG}/workflow-board/units/${seeded.colleagueUnit}/listing-check`)).status, 404);
  assert.ok(!has(await get(token, "/api/tasks?status=all"), seeded.colleagueTask));
  assert.equal((await get(token, "/api/me")).body.businessAdmin ?? false, false);
});

// --- With the flag she sees the whole of SFS ---------------------------------------------------

test("with the flag, Pooja sees every SFS chat, unassigned ones too, and can open them", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  const list = await get(token, sfs("/conversations"));
  assert.equal(list.status, 200, list.text);
  for (const chatOf of [seeded.mine, seeded.colleagues, seeded.nobodys]) assert.ok(has(list, chatOf.id), `missing ${chatOf.id}`);
  assert.ok(!has(list, seeded.other.id), "another business's chat was listed");
  for (const chatOf of [seeded.colleagues, seeded.nobodys]) {
    const opened = await get(token, `/api/conversations/${chatOf.id}/messages`);
    assert.equal(opened.status, 200, opened.text);
  }
  const notes = await get(token, `/api/conversations/${seeded.colleagues.id}/details`);
  assert.equal(notes.status, 200, notes.text);
});

test("with the flag, she can assign an SFS chat to an SFS colleague, never to another business's staff", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  const toColleague = await ask(token, "POST", `/api/conversations/${seeded.nobodys.id}/assign`, { employeeId: COLLEAGUE });
  assert.equal(toColleague.status, 200, toColleague.text);
  const toOther = await ask(token, "POST", `/api/conversations/${seeded.nobodys.id}/assign`, { employeeId: OTHER_STAFF });
  assert.equal(toOther.status, 400, toOther.text);
  await owner.query(`update conversations set employee_id = null where id = $1`, [seeded.nobodys.id]);
});

test("with the flag, Needs attention, customers, tasks, appointments and search are all of SFS", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();

  const attention = await get(token, sfs("/attention"));
  assert.equal(attention.status, 200, attention.text);
  assert.ok(has(attention, seeded.colleagues.id), "a colleague's waiting customer is not on her Needs attention");
  assert.ok(!has(attention, seeded.other.id));

  const contacts = await get(token, sfs("/contacts?q=Zed"));
  assert.equal(contacts.status, 200, contacts.text);
  assert.ok(has(contacts, seeded.colleagues.contact));
  assert.ok(!has(contacts, seeded.other.contact));

  const tasks = await get(token, "/api/tasks?status=all");
  assert.equal(tasks.status, 200, tasks.text);
  assert.ok(has(tasks, seeded.colleagueTask), "a colleague's task is missing");
  assert.ok(!has(tasks, seeded.otherTask), "another business's task was listed");

  const bookings = await get(token, "/api/bookings?status=all");
  assert.equal(bookings.status, 200, bookings.text);
  assert.ok(has(bookings, seeded.colleagueBooking));
  assert.ok(!has(bookings, seeded.otherBooking));

  const found = await get(token, "/api/search?q=Zed");
  assert.equal(found.status, 200, found.text);
  assert.ok(has(found, seeded.colleagues.contact), "search did not find a colleague's customer");
  assert.ok(!has(found, seeded.other.contact), "search found another business's customer");
});

test("with the flag, the board shows every SFS unit and a colleague's chats", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  const board = await get(token, sfs("/workflow-board"));
  assert.equal(board.status, 200, board.text);
  assert.ok(has(board, seeded.colleagueUnit), "a colleague's unit is missing from the board");
  assert.ok(!has(board, seeded.otherUnit));
  assert.equal(board.body.viewer.seesAll, true);
  assert.equal(board.body.viewer.employeeId, POOJA, "My board is still hers");
  assert.equal((await get(token, sfs(`/workflow-board/units/${seeded.colleagueUnit}/listing-check`))).status, 200);
  assert.equal((await get(token, sfs(`/workflow-board/units/${seeded.otherUnit}/listing-check`))).status, 404);

  const colleaguesChats = await get(token, sfs(`/employees/${COLLEAGUE}/conversations`));
  assert.equal(colleaguesChats.status, 200, colleaguesChats.text);
  assert.ok(has(colleaguesChats, seeded.colleagues.id));
  assert.equal((await get(token, sfs(`/employees/${OTHER_STAFF}/conversations`))).status, 404);
});

test("her Me answer says she is SFS's admin", db, async () => {
  await flag(POOJA, true);
  const me = await get(await pooja(), "/api/me");
  assert.equal(me.status, 200, me.text);
  assert.equal(me.body.businessAdmin, true);
});

// --- With the flag she is still refused everything outside SFS ------------------------------------

test("with the flag, every other business is refused", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  for (const path of ["/conversations", "/attention", "/contacts", "/customers", "/workflow-board", "/employees", "/leads"]) {
    const res = await get(token, otherBiz(path));
    assert.equal(res.status, 403, `${path}: ${res.text}`);
  }
  for (const sub of ["messages", "details", "notes"]) {
    const res = await get(token, `/api/conversations/${seeded.other.id}/${sub}`);
    assert.ok(res.status === 403 || res.status === 404, `${sub}: ${res.status}`);
  }
  const assign = await ask(token, "POST", `/api/conversations/${seeded.other.id}/assign`, { employeeId: POOJA });
  assert.ok(assign.status === 403 || assign.status === 404, `assign: ${assign.status}`);
  const otherTask = await ask(token, "PATCH", `/api/tasks/${seeded.otherTask}`, { status: "done" });
  assert.notEqual(otherTask.status, 200, "she closed another business's task");
});

test("with the flag, every admins-only door stays shut", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  for (const prefix of ["metrics", "activity", "links", "quality", "broadcasts", "bulk", "catalog", "channels", "hq"]) {
    assert.equal((await get(token, `/api/${prefix}`)).status, 403, prefix);
    assert.equal((await get(token, `/api/${prefix}/anything`)).status, 403, `${prefix}/*`);
  }
});

test("with the flag, the owner's actions stay the owner's", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  const refused = [
    ["DELETE", sfs(`/employees/${COLLEAGUE}`)],
    ["GET", sfs("/employees-removed")],
    ["POST", sfs(`/employees/${COLLEAGUE}/access-code`), {}],
    ["PATCH", sfs(`/employees/${COLLEAGUE}/schedule`), {}],
    ["GET", sfs("/whatsapp-numbers")],
    ["GET", sfs("/campaign-readiness")],
    ["GET", sfs("/export/customers.csv")],
    ["GET", sfs("/export/messages.csv")],
    ["GET", sfs(`/contacts/${seeded.colleagues.contact}/export.json`)],
    ["DELETE", sfs(`/contacts/${seeded.colleagues.contact}/memory`)],
    ["GET", sfs("/workflow-board/portal-settings")],
    ["PATCH", sfs("/workflow-board/portal-settings"), {}],
    ["PUT", sfs("/workflow-board/portal-settings/bayut"), { token: "x" }],
    ["PUT", sfs("/workflow-board/portal-settings/bayut/import"), { on: false }],
    ["PATCH", sfs(`/employees/${COLLEAGUE}/business-admin`), { on: true }],
    ["PATCH", sfs(`/employees/${POOJA}/business-admin`), { on: true }],
  ];
  for (const [method, path, payload] of refused) {
    const res = await ask(token, method, path, payload);
    // The customer routes refuse with "Not found" by design (they never answer
    // 403); either way the route itself answered, and nothing was served.
    const refusedHere = res.status === 403 || (res.status === 404 && typeof res.body === "object" && typeof res.body.error === "string");
    assert.ok(refusedHere, `${method} ${path}: ${res.status} ${res.text}`);
  }
  const colleague = await owner.query(`select is_business_admin from employees where id = $1`, [COLLEAGUE]);
  assert.equal(colleague.rows[0].is_business_admin, false, "a business admin made a colleague an admin");
});

// --- She adds staff to her business (owner, 8 Dec 2026: "pooja can add new staff member on sfs
// international") and gives a newcomer their first sign-in, never a colleague's -------------------

const ownerToken = () => signSession("ba-owner@localhost.test", { role: "operator", adminId: ADMIN });

test("with the flag, Pooja adds a staff member to SFS, and to no other business", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  const added = await ask(token, "POST", sfs("/employees"), {
    fullName: "Zed New Hire",
    jobTitle: "Property Consultant",
    whatsappNumber: "+971 50 123 4567",
    email: "zed.newhire@localhost.test",
    // The owner's settings: never taken from her.
    aiPersonality: "Be pushy",
    responseStyle: "Shouty",
  });
  assert.equal(added.status, 201, added.text);
  const row = (
    await owner.query(`select organization_id, full_name, job_title, ai_personality, response_style, access_code_hash, admin_id, is_business_admin from employees where id = $1`, [
      added.body.employee.id,
    ])
  ).rows[0];
  assert.equal(row.organization_id, SFS);
  assert.equal(row.full_name, "Zed New Hire");
  assert.equal(row.job_title, "Property Consultant");
  assert.equal(row.ai_personality, null, "a business admin set the owner's AI settings");
  assert.equal(row.response_style, null);
  assert.equal(row.access_code_hash, null);
  assert.equal(row.admin_id, null);
  assert.equal(row.is_business_admin, false);
  seeded.newHire = added.body.employee.id;

  const elsewhere = await ask(token, "POST", otherBiz("/employees"), { fullName: "Zed Smuggled In" });
  assert.equal(elsewhere.status, 403, elsewhere.text);
  const smuggled = await owner.query(`select 1 from employees where full_name = 'Zed Smuggled In'`);
  assert.equal(smuggled.rowCount, 0);
});

test("without the flag, a staff member still cannot add anyone", db, async () => {
  await flag(POOJA, false);
  const res = await ask(await pooja(), "POST", sfs("/employees"), { fullName: "Zed Not Allowed" });
  assert.equal(res.status, 403, res.text);
  assert.equal((await owner.query(`select 1 from employees where full_name = 'Zed Not Allowed'`)).rowCount, 0);
});

test("she cannot add a staff record under an admin account's email", db, async () => {
  await flag(POOJA, true);
  const res = await ask(await pooja(), "POST", sfs("/employees"), { fullName: "Zed Lookalike", email: "BA-Owner@localhost.test" });
  assert.equal(res.status, 409, res.text);
  assert.equal((await owner.query(`select 1 from employees where full_name = 'Zed Lookalike'`)).rowCount, 0);
});

test("a newcomer never takes a sign-in another business's staff already use", db, async () => {
  // Sign-in looks a person up by email or staff code across every business and
  // refuses two matches: a duplicate would lock the other business's person out.
  await owner.query(`update employees set email = 'zed.other@localhost.test' where id = $1`, [OTHER_STAFF]);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active) values ($1, $2, 'zed-same-code', 'Zed Same Code', true)`,
    [person(91), OTHER]
  );
  await flag(POOJA, true);
  const token = await pooja();

  const email = await ask(token, "POST", sfs("/employees"), { fullName: "Zed Email Twin", email: "Zed.Other@localhost.test" });
  assert.equal(email.status, 409, email.text);
  const typed = await ask(token, "POST", sfs("/employees"), { fullName: "Zed Typed Twin", employeeCode: "BA3" });
  assert.equal(typed.status, 409, typed.text);
  const emailAsCode = await ask(token, "POST", sfs("/employees"), { fullName: "Zed Code Twin", email: "zed-same-code" });
  assert.equal(emailAsCode.status, 409, emailAsCode.text);

  const derived = await ask(token, "POST", sfs("/employees"), { fullName: "Zed Same Code" });
  assert.equal(derived.status, 201, derived.text);
  const code = derived.body.employee.employeeCode.toLowerCase();
  assert.notEqual(code, "zed-same-code");
  const sharing = await owner.query(
    `select count(*)::int as n from employees where lower(employee_code) = $1 or lower(email) = $1`,
    [code]
  );
  assert.equal(sharing.rows[0].n, 1, `the code ${code} is used twice`);
});

test("she gives a newcomer their first sign-in code, once", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  const first = await ask(token, "POST", sfs(`/employees/${seeded.newHire}/access-code`), {});
  assert.equal(first.status, 200, first.text);
  assert.match(first.body.accessCode, /\S{6,}/);
  assert.equal(first.body.employee.id, seeded.newHire);
  const stored = (await owner.query(`select access_code_hash from employees where id = $1`, [seeded.newHire])).rows[0].access_code_hash;
  assert.ok(stored, "no code stored");

  // A second press would replace the code the newcomer now holds: that is the owner's.
  const again = await ask(token, "POST", sfs(`/employees/${seeded.newHire}/access-code`), {});
  assert.equal(again.status, 403, again.text);
  assert.equal((await owner.query(`select access_code_hash from employees where id = $1`, [seeded.newHire])).rows[0].access_code_hash, stored);
});

test("she can never set the sign-in of a colleague who has one, the owner's seat, herself, or another business's staff", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  const before = (await owner.query(`select id, access_code_hash from employees where id = any($1) order by id`, [[COLLEAGUE, SEAT, POOJA, OTHER_STAFF]])).rows;
  for (const id of [COLLEAGUE, SEAT, POOJA]) {
    const res = await ask(token, "POST", sfs(`/employees/${id}/access-code`), {});
    assert.equal(res.status, 403, `${id}: ${res.status} ${res.text}`);
  }
  const crossed = await ask(token, "POST", sfs(`/employees/${OTHER_STAFF}/access-code`), {});
  assert.equal(crossed.status, 404, crossed.text);
  const elsewhere = await ask(token, "POST", otherBiz(`/employees/${OTHER_STAFF}/access-code`), {});
  assert.equal(elsewhere.status, 403, elsewhere.text);
  const after = (await owner.query(`select id, access_code_hash from employees where id = any($1) order by id`, [[COLLEAGUE, SEAT, POOJA, OTHER_STAFF]])).rows;
  assert.deepEqual(after, before, "a sign-in code changed");
});

test("another business admin's sign-in is not hers to set either", db, async () => {
  await flag(POOJA, true);
  await flag(COLLEAGUE, true);
  await owner.query(`update employees set access_code_hash = null where id = $1`, [COLLEAGUE]);
  try {
    const res = await ask(await pooja(), "POST", sfs(`/employees/${COLLEAGUE}/access-code`), {});
    assert.equal(res.status, 403, res.text);
    assert.equal((await owner.query(`select access_code_hash from employees where id = $1`, [COLLEAGUE])).rows[0].access_code_hash, null);
  } finally {
    await flag(COLLEAGUE, false);
    await owner.query(`update employees set access_code_hash = 'colleague-has-a-code' where id = $1`, [COLLEAGUE]);
  }
});

test("her Team list says who is waiting for a first sign-in; a plain staff member's does not", db, async () => {
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active) values ($1, $2, 'BA5', 'Zed Waiting', true)`,
    [person(90), SFS]
  );
  await flag(POOJA, true);
  const team = await get(await pooja(), sfs("/employees"));
  assert.equal(team.status, 200, team.text);
  const row = (id) => team.body.employees.find((e) => e.id === id);
  assert.equal(row(person(90)).canGiveFirstCode, true);
  assert.equal(row(COLLEAGUE).canGiveFirstCode, false);
  assert.equal(row(SEAT).canGiveFirstCode, false);
  assert.equal(row(POOJA).canGiveFirstCode, false);
  assert.ok(!team.text.includes("colleague-has-a-code"), "a code hash left the building");

  await flag(POOJA, false);
  const plain = await get(await pooja(), sfs("/employees"));
  assert.equal(plain.status, 200, plain.text);
  assert.ok(plain.body.employees.every((e) => e.canGiveFirstCode === undefined));
});

test("the owner still gives anyone at SFS a new code", db, async () => {
  const res = await ask(await ownerToken(), "POST", sfs(`/employees/${COLLEAGUE}/access-code`), {});
  assert.equal(res.status, 200, res.text);
  await owner.query(`update employees set access_code_hash = 'colleague-has-a-code' where id = $1`, [COLLEAGUE]);
});

// --- The flag comes from the database, never from the cookie ------------------------------------

test("a cookie claiming to be a business admin grants nothing", db, async () => {
  await flag(COLLEAGUE, false);
  const forged = await staffCookie(COLLEAGUE, SFS, SFS_SLUG, { businessAdmin: true });
  const list = await get(forged, sfs("/conversations"));
  assert.equal(list.status, 200, list.text);
  assert.ok(!has(list, seeded.mine.id), "a claim in the cookie widened a staff member");
  assert.equal((await get(forged, `/api/conversations/${seeded.mine.id}/messages`)).status, 404);
});

test("switching the flag off ends it on her next request", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  assert.equal((await get(token, `/api/conversations/${seeded.colleagues.id}/messages`)).status, 200);
  await flag(POOJA, false);
  assert.equal((await get(token, `/api/conversations/${seeded.colleagues.id}/messages`)).status, 404);
  assert.ok(!has(await get(token, sfs("/conversations")), seeded.colleagues.id));
});

test("a session for one business never becomes admin of it through another business's record", db, async () => {
  // The flag belongs to her record in SFS; a cookie naming her with the other
  // business is refused by the business lock and gets no admin view.
  await flag(POOJA, true);
  const crossed = await staffCookie(POOJA, OTHER, OTHER_SLUG);
  const list = await get(crossed, otherBiz("/conversations"));
  assert.ok(list.status === 401 || list.status === 403 || !has(list, seeded.other.id), `crossed session saw: ${list.status}`);
});

// --- Only the owner switches it ---------------------------------------------------------------

test("an admin account switches the flag for that business's staff only", db, async () => {
  await flag(POOJA, false);
  const ownerToken = await signSession("ba-owner@localhost.test", { role: "operator", adminId: ADMIN });
  const on = await ask(ownerToken, "PATCH", sfs(`/employees/${POOJA}/business-admin`), { on: true });
  assert.equal(on.status, 200, on.text);
  assert.equal(on.body.businessAdmin, true);
  assert.equal((await owner.query(`select is_business_admin from employees where id = $1`, [POOJA])).rows[0].is_business_admin, true);

  const crossed = await ask(ownerToken, "PATCH", sfs(`/employees/${OTHER_STAFF}/business-admin`), { on: true });
  assert.equal(crossed.status, 404, "the switch reached another business's staff member through SFS");
  const bad = await ask(ownerToken, "PATCH", sfs(`/employees/${POOJA}/business-admin`), { on: "yes" });
  assert.equal(bad.status, 400);

  const off = await ask(ownerToken, "PATCH", sfs(`/employees/${POOJA}/business-admin`), { on: false });
  assert.equal(off.status, 200, off.text);
  assert.equal((await owner.query(`select is_business_admin from employees where id = $1`, [POOJA])).rows[0].is_business_admin, false);
});

test("the Team list says who is the business's admin", db, async () => {
  await flag(POOJA, true);
  const ownerToken = await signSession("ba-owner@localhost.test", { role: "operator", adminId: ADMIN });
  const team = await get(ownerToken, sfs("/employees"));
  assert.equal(team.status, 200, team.text);
  const row = team.body.employees.find((e) => e.id === POOJA);
  assert.equal(row.businessAdmin, true);
  assert.equal(team.body.employees.find((e) => e.id === COLLEAGUE).businessAdmin, false);
});

// --- The live inbox stream ------------------------------------------------------------------

test("the live inbox gives a business admin their whole business, still pinned to it, and re-reads the flag", async () => {
  const { readFileSync } = await import("node:fs");
  const hub = readFileSync(new URL("../src/ws/inbox-hub.ts", import.meta.url), "utf8");
  // A staff socket is still pinned to the session's business.
  assert.match(hub, /organizationSlug: session\.organizationSlug \?\? ""/);
  assert.match(hub, /client\.organizationSlug === event\.organizationSlug/);
  // The flag comes from the staff record, for the session's business, never the cookie.
  assert.match(hub, /wholeBusiness: holder\?\.businessAdmin === true/);
  assert.match(hub, /sessionHolder\(\{ employeeId: verified\.employeeId, adminId: verified\.adminId, organizationId: verified\.organizationId \}\)/);
  assert.doesNotMatch(hub, /verified\.businessAdmin|session\.businessAdmin/);
  // Only the per-person filter is lifted.
  assert.match(hub, /hearsInboxEvent\(client, event, viewers\)/);
  // Switched off, the open stream narrows within a minute; a failed check narrows too.
  const sweep = hub.slice(hub.indexOf("const recheck = setInterval("));
  assert.match(sweep.slice(0, 1400), /client\.wholeBusiness = holder\.businessAdmin;/);
  assert.match(sweep.slice(0, 1400), /\.catch\(\(\) => \(\{ active: true, businessAdmin: false \}\)\)/);
});

// --- Shared numbers: the business SERVING a chat decides, not the number's owner ------------------

test("a chat on SFS's number routed to another business is not SFS's admin's", db, async () => {
  await flag(POOJA, true);
  const token = await pooja();
  const list = await get(token, sfs("/conversations"));
  assert.equal(list.status, 200, list.text);
  assert.ok(!has(list, seeded.routedAway.id), "a chat served by another business was listed");
  for (const sub of ["messages", "details"]) {
    const res = await get(token, `/api/conversations/${seeded.routedAway.id}/${sub}`);
    assert.ok(res.status === 403 || res.status === 404, `${sub}: ${res.status}`);
  }
  assert.ok(!has(await get(token, sfs("/attention")), seeded.routedAway.id));
  const viewers = await lib.conversationViewers(seeded.routedAway.id);
  assert.equal(viewers.servingOrganizationId, OTHER);
});

test("the live stream: a business admin hears their business's chats by the business serving them", async () => {
  const { hearsInboxEvent } = await import("../src/ws/inbox-audience.ts");
  const admin = { stream: "inbox", organizationSlug: "sfs-international", organizationId: SFS, employeeId: POOJA, wholeBusiness: true };
  const staff = { ...admin, wholeBusiness: false };
  const owner_ = { stream: "inbox", organizationSlug: null, organizationId: null, employeeId: null, wholeBusiness: false };
  const sfsChat = { servingOrganizationId: SFS, employeeId: COLLEAGUE, collaboratorIds: [] };
  const routedAway = { servingOrganizationId: OTHER, employeeId: OTHER_STAFF, collaboratorIds: [] };
  const routedIn = { servingOrganizationId: SFS, employeeId: null, collaboratorIds: [] };
  const sfsEvent = { organizationSlug: "sfs-international" };
  const otherOwnerEvent = { organizationSlug: "zipicka" };

  assert.equal(hearsInboxEvent(admin, sfsEvent, sfsChat), true, "a colleague's chat");
  assert.equal(hearsInboxEvent(admin, sfsEvent, routedAway), false, "SFS's number, served by another business");
  assert.equal(hearsInboxEvent(admin, otherOwnerEvent, routedIn), true, "another number, routed to SFS");
  assert.equal(hearsInboxEvent(admin, otherOwnerEvent, { ...routedAway }), false);
  assert.equal(hearsInboxEvent(admin, sfsEvent, null), false, "no lookup, nothing heard");
  // Plain staff: unchanged -- their own chats under their business's label.
  assert.equal(hearsInboxEvent(staff, sfsEvent, sfsChat), false);
  assert.equal(hearsInboxEvent(staff, sfsEvent, { ...sfsChat, employeeId: POOJA }), true);
  // The admin account: everything, or the business it watches.
  assert.equal(hearsInboxEvent(owner_, otherOwnerEvent, null), true);
  assert.equal(hearsInboxEvent({ ...owner_, organizationSlug: "zipicka" }, sfsEvent, null), false);
  // Team chat sockets never hear the inbox.
  assert.equal(hearsInboxEvent({ ...admin, stream: "team" }, sfsEvent, sfsChat), false);
});
