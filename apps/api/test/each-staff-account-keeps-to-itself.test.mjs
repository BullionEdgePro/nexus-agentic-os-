/**
 * Each staff account keeps to itself (26 Dec 2026). The owner: "make sure it
 * won't happen, each staff account has different dashboard and information".
 * A check of every door a member of staff can open found these still answering
 * with, or changing, a colleague's things. Aisha is signed in; Bilal is the
 * colleague; Pooja is their business's admin, who still does all of it.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (143 applied),
 * run with --test-concurrency=1.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `14314314-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const OTHER = id(2);
const [AISHA, BILAL, POOJA, STRANGER] = [11, 12, 13, 14].map(id);
const [HIS, MINE, NOBODYS, FREE] = [21, 22, 23, 24].map(id); // customers
const [HIS_CHAT, MY_CHAT, OPEN_CHAT] = [31, 32, 33].map(id);
const [HIS_UNIT, MY_UNIT] = [41, 42].map(id);
const DEAL = id(51);
const HIS_BOOKING = id(61);
const MY_BOOKING = id(62);
const HIS_LEAD = id(71);
const SLUG = "keeps-to-itself";

let owner;
let dbTurn;
let lib;
let app;
let who;

const staff = { role: "employee", organizationId: SFS, organizationSlug: SLUG };
const aisha = { ...staff, sub: "aisha", employeeId: AISHA };
const pooja = { ...staff, sub: "pooja", employeeId: POOJA, businessAdmin: true };
const as = (scope, method, path, body) => {
  who = scope;
  return app.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
};
const slot = (h) => ({ startsAt: `2027-03-01T${h}:00:00Z`, endsAt: `2027-03-01T${h}:30:00Z` });

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = any($1::uuid[])`, [[SFS, OTHER]]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, $3, 'SFS International', '914314', '814314', 'Asia/Dubai'), ($2, 'keeps-other', 'Other Firm', '914315', '814315', 'Asia/Dubai')`,
    [SFS, OTHER, SLUG]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active, is_business_admin)
     values ($1, $5, 'KI1', 'Aisha Khan', '971500000061', true, false), ($2, $5, 'KI2', 'Bilal Rana', '971500000062', true, false),
            ($3, $5, 'KI3', 'Pooja', '971500000063', true, true), ($4, $6, 'KI4', 'Stranger', '971500000064', true, false)`,
    [AISHA, BILAL, POOJA, STRANGER, SFS, OTHER]
  );
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, display_name, owner_employee_id)
     values ($1, $5, '971501430001', 'His Customer', $6), ($2, $5, '971501430002', 'My Customer', $7),
            ($3, $5, '971501430003', 'Chatting With Bilal', null), ($4, $5, '971501430004', 'Free Person', null)`,
    [HIS, MINE, NOBODYS, FREE, SFS, BILAL, AISHA]
  );
  await owner.query(
    `insert into conversations (id, organization_id, contact_id, employee_id, tags)
     values ($1, $4, $5, $8, '{his-tag}'), ($2, $4, $6, $9, '{my-tag}'), ($3, $4, $7, $8, '{open-tag}')`,
    [HIS_CHAT, MY_CHAT, OPEN_CHAT, SFS, HIS, MINE, NOBODYS, BILAL, AISHA]
  );
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, purpose, agent_employee_id, owner_contact_id, bayut_import_id, bayut_import)
     values ($1, $3, 'S7', 'HIS-1', 'sale', $4, $6, '143143', '{}'), ($2, $3, 'S7', 'MY-1', 'sale', $5, $7, null, null)`,
    [HIS_UNIT, MY_UNIT, SFS, BILAL, AISHA, HIS, MINE]
  );
  await owner.query(`insert into property_deals (id, organization_id, step, purpose, contact_id, agent_employee_id) values ($1, $2, 'D5', 'sale', $3, $4)`, [DEAL, SFS, MINE, AISHA]);
  await owner.query(`insert into property_deal_units (organization_id, deal_id, unit_id) values ($1, $2, $3)`, [SFS, DEAL, HIS_UNIT]);
  await owner.query(
    `insert into property_units (organization_id, step, reference, purpose, agent_employee_id, closed_at, closed_reason)
     values ($1, 'S7', 'HIS-SOLD', 'sale', $2, now(), 'sold'), ($1, 'S7', 'MY-SOLD', 'sale', $3, now(), 'sold')`,
    [SFS, BILAL, AISHA]
  );
  await owner.query(
    `insert into property_deals (organization_id, step, purpose, contact_id, agent_employee_id, commission_aed, closed_at, closed_reason)
     values ($1, 'D5', 'sale', $2, $3, 50000, now(), 'won')`,
    [SFS, HIS, BILAL]
  );
  await owner.query(
    `insert into bookings (id, organization_id, contact_id, employee_id, starts_at, ends_at, status)
     values ($1, $3, $4, $6, '2027-02-01T08:00Z', '2027-02-01T09:00Z', 'confirmed'), ($2, $3, $5, $7, '2027-02-01T08:00Z', '2027-02-01T09:00Z', 'confirmed')`,
    [HIS_BOOKING, MY_BOOKING, SFS, HIS, MINE, BILAL, AISHA]
  );
  await owner.query(
    `insert into lead_assessments (id, organization_id, serving_organization_id, contact_id, conversation_id, score, priority, category)
     values ($1, $2, $2, $3, $4, 80, 'high', 'property')`,
    [HIS_LEAD, SFS, HIS, HIS_CHAT]
  );
  process.env.DATABASE_URL = APP_URL;
  process.env.NEXUS_TOKEN_KEY = "a-test-only-token-key-of-at-least-32-chars";
  lib = await import("@nexus/db");
  const { Hono } = await import("hono");
  const { tenantContext } = await import("../src/middleware/tenant-context.ts");
  const [{ bookingsRoute }, { tasksRoute }, { contactsRoute }, { employeesRoute, conversationAssignmentRoute }, { myDeskRoute }, { operatorsRoute }, { workflowAuditRoute }] = await Promise.all([
    import("../src/routes/bookings.ts"),
    import("../src/routes/tasks.ts"),
    import("../src/routes/contacts.ts"),
    import("../src/routes/employees.ts"),
    import("../src/routes/my-desk.ts"),
    import("../src/routes/operators.ts"),
    import("../src/routes/workflow-audit.ts"),
  ]);
  app = new Hono();
  app.use("*", async (c, next) => (c.set("scope", who), next()));
  app.use("/api/*", tenantContext);
  app.route("/api/bookings", bookingsRoute);
  app.route("/api/tasks", tasksRoute);
  app.route("/api/organizations", contactsRoute);
  app.route("/api/organizations", employeesRoute);
  app.route("/api/organizations", workflowAuditRoute);
  app.route("/api/conversations", conversationAssignmentRoute);
  app.route("/api/my", myDeskRoute);
  app.route("/api/operators", operatorsRoute);
});

after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from property_units where organization_id = $1`, [SFS]);
    await owner.query(`delete from organizations where id = any($1::uuid[])`, [[SFS, OTHER]]);
  } finally {
    await dbTurn.query("select pg_advisory_unlock(20261102)");
    dbTurn.release();
    await owner.end();
    await lib?.getPool().end();
  }
});

test("a colleague's appointment cannot be cancelled or taken; one's own can; the admin's word goes", db, async () => {
  assert.equal((await as(aisha, "PATCH", `/api/bookings/${HIS_BOOKING}`, { status: "cancelled" })).status, 404);
  assert.equal((await as(aisha, "PATCH", `/api/bookings/${HIS_BOOKING}`, { employeeId: AISHA })).status, 404);
  const { rows } = await owner.query(`select status, employee_id from bookings where id = $1`, [HIS_BOOKING]);
  assert.deepEqual(rows[0], { status: "confirmed", employee_id: BILAL });
  assert.equal((await as(aisha, "PATCH", `/api/bookings/${MY_BOOKING}`, { status: "cancelled" })).status, 200);
  assert.equal((await as(pooja, "PATCH", `/api/bookings/${HIS_BOOKING}`, { status: "completed" })).status, 200);
});

test("no task or appointment is made on a colleague's customer, and the answer names nobody", db, async () => {
  for (const contactId of [HIS, NOBODYS]) {
    for (const [path, body] of [["/api/tasks", { title: "Call", contactId }], ["/api/bookings", { ...slot("08"), contactId, employeeId: AISHA }]]) {
      const res = await as(aisha, "POST", path, body);
      assert.equal(res.status, 403, path);
      assert.doesNotMatch(await res.text(), /His Customer|Chatting With|97150143/);
    }
  }
  assert.equal((await as(aisha, "POST", "/api/tasks", { title: "Call", conversationId: HIS_CHAT })).status, 403);
  // The chat has no agent, but its customer is a colleague's.
  await owner.query(`update conversations set employee_id = null where id = $1`, [HIS_CHAT]);
  const loose = await as(aisha, "POST", "/api/tasks", { title: "Call", conversationId: HIS_CHAT });
  await owner.query(`update conversations set employee_id = $2 where id = $1`, [HIS_CHAT, BILAL]);
  assert.equal(loose.status, 403);
  assert.equal((await as(aisha, "POST", "/api/tasks", { title: "Call", contactId: MINE })).status, 201);
  assert.equal((await as(aisha, "POST", "/api/tasks", { title: "Call", contactId: FREE })).status, 201, "someone nobody has yet");
  assert.equal((await as(aisha, "POST", "/api/bookings", { ...slot("09"), contactId: FREE, employeeId: AISHA })).status, 201);
  assert.equal((await as(pooja, "POST", "/api/tasks", { title: "Call", contactId: HIS })).status, 201);
});

test("typing a colleague's customer's number says a colleague has them, and gives no id to use", db, async () => {
  const res = await as(aisha, "POST", `/api/organizations/${SLUG}/contacts`, { waId: "971501430001", displayName: "x" });
  assert.equal(res.status, 409);
  assert.doesNotMatch(await res.text(), new RegExp(`${HIS}|${HIS_CHAT}|His Customer`));
  assert.equal((await as(pooja, "POST", `/api/organizations/${SLUG}/contacts`, { waId: "971501430001" })).status, 200);
});

test("a customer who is chatting with a colleague cannot be claimed; one nobody has can", db, async () => {
  assert.equal((await as(aisha, "POST", `/api/my/clients/${NOBODYS}/claim`)).status, 409);
  assert.equal((await owner.query(`select owner_employee_id from contacts where id = $1`, [NOBODYS])).rows[0].owner_employee_id, null);
  assert.equal((await as(aisha, "POST", `/api/my/clients/${FREE}/claim`)).status, 200);
});

test("taking a chat to WhatsApp is always on one's own number, never a colleague's or another firm's", db, async () => {
  for (const employeeId of [BILAL, STRANGER]) {
    const res = await as(aisha, "POST", `/api/conversations/${MY_CHAT}/direct-contact`, { employeeId });
    assert.equal(res.status, 403);
    assert.doesNotMatch(await res.text(), /97150000006/);
  }
  assert.equal((await as(pooja, "POST", `/api/conversations/${MY_CHAT}/direct-contact`, { employeeId: STRANGER })).status, 400, "not even an admin, for another firm's staff");
});

test("calendars: a staff member's own only", db, async () => {
  await owner.query(
    `insert into employee_calendars (organization_id, employee_id, ics_url, created_by) values ($1, $2, 'https://example.com/a.ics', 'test'), ($1, $3, 'https://example.com/b.ics', 'test')`,
    [SFS, AISHA, BILAL]
  );
  const seen = async (scope) => (await (await as(scope, "GET", `/api/organizations/${SLUG}/calendars`)).json()).calendars.map((c) => c.employeeId).sort();
  assert.deepEqual(await seen(aisha), [AISHA]);
  assert.deepEqual(await seen(pooja), [AISHA, BILAL].sort());
});

test("the list of every WhatsApp number is an admin's", db, async () => {
  assert.equal((await as(aisha, "GET", "/api/my/channel/available")).status, 403);
});

test("a lead is logged in one's own name, and a colleague's lead is not theirs to judge", db, async () => {
  const res = await as(aisha, "POST", `/api/organizations/${SLUG}/leads`, { employeeId: BILAL, whatsappNumber: "971501439999", note: "wants a flat" });
  assert.equal(res.status, 403);
  assert.equal((await as(aisha, "PUT", `/api/organizations/${SLUG}/leads/${HIS_LEAD}/label`, { worthAttention: false })).status, 404);
  assert.equal((await as(pooja, "PUT", `/api/organizations/${SLUG}/leads/${HIS_LEAD}/label`, { worthAttention: true })).status, 200);
});

test("a warning about a colleague's chat is not theirs to put away; one about their own is", db, async () => {
  const [his, mine] = [id(81), id(82)];
  await owner.query(
    `insert into operator_findings (id, organization_id, serving_organization_id, operator, fingerprint, severity, title, subject_kind, subject_id)
     values ($1, $3, $3, 'customer-waiting', 'ki-his', 'warn', 'Waiting', 'conversation', $4), ($2, $3, $3, 'customer-waiting', 'ki-mine', 'warn', 'Waiting', 'conversation', $5)`,
    [his, mine, SFS, HIS_CHAT, MY_CHAT]
  );
  assert.equal((await as(aisha, "POST", `/api/operators/findings/${his}/dismiss`)).status, 404);
  assert.equal((await as(aisha, "POST", `/api/operators/findings/${mine}/dismiss`)).status, 200);
  assert.equal((await as(pooja, "POST", `/api/operators/findings/${his}/dismiss`)).status, 200);
});

test("the whole team's figures are an admin's; a staff member has their own board", db, async () => {
  assert.equal((await as(aisha, "GET", `/api/organizations/${SLUG}/workflow-audit`)).status, 403);
  assert.equal((await as(pooja, "GET", `/api/organizations/${SLUG}/workflow-audit`)).status, 200);
});

const asAisha = { employeeId: AISHA, seesAll: false };
const asPooja = { employeeId: POOJA, seesAll: true };

test("the board's 'closed in 30 days' and commission are one's own; the admin's are the business's", db, async () => {
  const mine = await lib.getBoard({ organizationId: SFS, timezone: "Asia/Dubai", viewer: asAisha });
  assert.deepEqual(mine.closed30, { let: 0, sold: 1, won: 0, commissionAed: 0 });
  const all = await lib.getBoard({ organizationId: SFS, timezone: "Asia/Dubai", viewer: asPooja });
  assert.deepEqual(all.closed30, { let: 0, sold: 2, won: 1, commissionAed: 50000 });
});

test("an agreement on a colleague's listing leaves the owner blank; the admin's is filled", db, async () => {
  await lib.ensureAgreementTemplates?.(SFS);
  const template = (await lib.saveAgreementTemplate(SFS, null, {
    name: "Test form",
    fields: [{ key: "owner_name", label: "Owner", type: "text", value: null }, { key: "owner_phone", label: "Phone", type: "text", value: null }, { key: "unit_reference", label: "Unit", type: "text", value: null }],
    signerRoles: ["Seller", "Agent"],
    terms: "Terms",
    active: true,
  }));
  const mine = await lib.startAgreement(SFS, { employeeId: AISHA }, asAisha, DEAL, template.id);
  assert.ok(!JSON.stringify(mine).includes("His Customer") && !JSON.stringify(mine).includes("971501430001"));
  assert.match(JSON.stringify(mine), /HIS-1/, "the listing itself is still filled in");
  const hers = await lib.startAgreement(SFS, { employeeId: POOJA }, asPooja, DEAL, template.id);
  assert.match(JSON.stringify(hers), /His Customer/);
});

test("a number that is a colleague's client is recognised without their name; tags on the colleague's chat stay unseen and untouched", db, async () => {
  const [found] = await lib.findOwners(SFS, asAisha, "0501430001", "971501430001");
  assert.equal(found.inBook, false);
  assert.notEqual(found.name, "His Customer");
  assert.equal((await lib.findOwners(SFS, asPooja, "0501430001", "971501430001"))[0].name, "His Customer");
  await owner.query(`update property_units set owner_contact_id = $2 where id = $1`, [MY_UNIT, HIS]);
  try {
    const row = (await lib.listClients(SFS, asAisha)).find((r) => r.contactId === HIS);
    assert.deepEqual(row.tags, []);
    assert.equal(row.lastContactAt, null);
    await lib.setPersonTags(SFS, asAisha, HIS, []);
    assert.deepEqual((await owner.query(`select tags from conversations where id = $1`, [HIS_CHAT])).rows[0].tags, ["his-tag"]);
    assert.deepEqual((await lib.listClients(SFS, asPooja)).find((r) => r.contactId === HIS).tags, ["his-tag"]);
  } finally {
    await owner.query(`update property_units set owner_contact_id = $2 where id = $1`, [MY_UNIT, MINE]);
  }
});

test("a customer two people share: each sees their own chat with them, not the other's", db, async () => {
  const second = id(34);
  await owner.query(`insert into conversations (id, organization_id, contact_id, employee_id, tags) values ($1, $2, $3, $4, '{bilals-note}')`, [second, SFS, MINE, BILAL]);
  try {
    const seen = await lib.withTenant(SFS, () => lib.getContact(SFS, MINE, AISHA));
    assert.deepEqual(seen.conversationList.map((c) => c.id), [MY_CHAT]);
    assert.equal((await lib.withTenant(SFS, () => lib.getContact(SFS, MINE, null))).conversationList.length, 2);
  } finally {
    await owner.query(`delete from conversations where id = $1`, [second]);
  }
});
