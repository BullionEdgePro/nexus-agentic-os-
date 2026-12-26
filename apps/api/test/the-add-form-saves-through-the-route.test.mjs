/**
 * SFS staff CRM piece 3 (7 Dec 2026), through the real routes signed in as a
 * staff member: the owner from step 1 (new, mine, or a number the business
 * already has), a double tap, List on Bayut, Clients and a person's tags.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (118 applied),
 * run with --test-concurrency=1. Uses the slug "sfs-international" because the
 * add form exists only on a business with the real-estate workflow.
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §3
 */
import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "96969696-0000-4000-8000-000000000001";
const ME = "96969696-0000-4000-8000-0000000000e1";
const COLLEAGUE = "96969696-0000-4000-8000-0000000000e2";
const NUMBER = "969001";
const SLUG = "sfs-international";

let owner;
let dbTurn;
let app;

// The Bayut and Property Finder sends are queued after a write; no Redis here.
mock.module(new URL("../src/queue/bayut-sync-queue.ts", import.meta.url).href, {
  exports: { queueBayutUnit: async () => undefined, queueBayutCycle: async () => undefined },
});
mock.module(new URL("../src/queue/pf-sync-queue.ts", import.meta.url).href, {
  exports: { queuePfUnit: async () => undefined, queuePfCycle: async () => undefined },
});

const staff = (employeeId) => ({ sub: employeeId, role: "employee", employeeId, organizationId: ORG, organizationSlug: SLUG });

async function call(scope, method, path, payload) {
  const { Hono } = await import("hono");
  const { workflowBoardRoute } = await import("../src/routes/workflow-board.ts");
  const { requireTenantScope } = await import("../src/middleware/require-tenant-scope.ts");
  const { tenantContext } = await import("../src/middleware/tenant-context.ts");
  app ??= (() => {
    const a = new Hono();
    a.use("*", async (c, next) => {
      c.set("scope", c.req.header("x-test-scope") ? JSON.parse(c.req.header("x-test-scope")) : null);
      await next();
    });
    a.use("/api/organizations/:slug/*", requireTenantScope);
    a.use("/api/organizations/:slug/*", tenantContext);
    a.route("/api/organizations", workflowBoardRoute);
    return a;
  })();
  const res = await app.request(`/api/organizations/${SLUG}/workflow-board${path}`, {
    method,
    headers: { "content-type": "application/json", "x-test-scope": JSON.stringify(scope) },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}

const unit = (extra = {}) => ({
  reference: "Marina Gate 1204",
  community: "Dubai Marina",
  propertyType: "apartment",
  bedrooms: 2,
  bathrooms: 2,
  sizeSqft: 1200,
  priceAed: 120000,
  purpose: "rent",
  title: "Bright two bedroom apartment in Dubai Marina",
  description: "A two bedroom apartment of 1,200 sq ft in Dubai Marina, unfurnished, ready to move in.",
  formASignedOn: "2026-12-01",
  permitNumber: "7123456789",
  permitExpiresOn: "2030-06-01",
  ...extra,
});

async function clear() {
  for (const table of ["workflow_moves", "unit_photos", "unit_portals", "messages", "conversations", "property_units", "contacts", "portal_settings"]) {
    await owner.query(`delete from ${table} where organization_id = $1`, [ORG]);
  }
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, is_number_owner)
     values ($1, $2, 'SFS', $3, '869001', 'Asia/Dubai', true)`,
    [ORG, SLUG, NUMBER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active, brn)
     values ($1, $3, 'SF1', 'Me Agent', true, '34623'), ($2, $3, 'SF2', 'Colleague Agent', true, '11111')`,
    [ME, COLLEAGUE, ORG]
  );
  process.env.DATABASE_URL = APP_URL;
});

beforeEach(async () => {
  if (db.skip) return;
  await clear();
  await owner.query(`insert into portal_settings (organization_id, orn) values ($1, '12345')`, [ORG]);
});

after(async () => {
  if (db.skip) return;
  try {
    await clear();
    await owner.query(`delete from employees where organization_id = $1`, [ORG]);
    await owner.query(`delete from organizations where id = $1`, [ORG]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    const lib = await import("@nexus/db");
    await lib.getPool().end();
  }
});

test("a new owner typed the local way goes into my book, and the unit is a draft with what it still needs", db, async () => {
  const res = await call(staff(ME), "POST", "/add-unit", {
    addKey: "sitting-0001",
    owner: { name: "Rashid Khan", phone: "050 111 2233", email: "rashid@example.com" },
    unit: unit(),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.unit.step, "S5");
  assert.equal(res.body.ownerNote, null);
  assert.deepEqual(res.body.missing, ["3 photos"]);
  const { rows } = await owner.query(`select wa_id, display_name, owner_employee_id from contacts where id = $1`, [res.body.unit.owner.contactId]);
  assert.deepEqual(rows[0], { wa_id: "971501112233", display_name: "Rashid Khan", owner_employee_id: ME });
});

test("the same sitting sent twice answers the first unit", db, async () => {
  const payload = { addKey: "sitting-0002", owner: { name: "Rashid", phone: "0501112244" }, unit: unit() };
  const first = await call(staff(ME), "POST", "/add-unit", payload);
  const second = await call(staff(ME), "POST", "/add-unit", payload);
  assert.equal(second.status, 200);
  assert.equal(second.body.repeated, true);
  assert.equal(second.body.unit.id, first.body.unit.id);
  const { rows } = await owner.query(`select count(*)::int as n from contacts where organization_id = $1`, [ORG]);
  assert.equal(rows[0].n, 1, "the owner is not made twice either");
});

test("a number a colleague already holds is linked, not made again, and says so", db, async () => {
  await owner.query(
    `insert into contacts (organization_id, wa_id, channel, display_name, owner_employee_id) values ($1, '971501112255', 'whatsapp', 'Their Owner', $2)`,
    [ORG, COLLEAGUE]
  );
  const res = await call(staff(ME), "POST", "/add-unit", { addKey: "sitting-0003", owner: { name: "Same person", phone: "+971 50 111 2255" }, unit: unit() });
  assert.equal(res.status, 201);
  assert.equal(res.body.ownerNote, "Already a SFS client — linked.");
  const { rows } = await owner.query(`select count(*)::int as n, min(owner_employee_id::text) as book from contacts where organization_id = $1`, [ORG]);
  assert.deepEqual(rows[0], { n: 1, book: COLLEAGUE }, "the colleague keeps their client");
});

test("a colleague's client cannot be named by id", db, async () => {
  const id = (
    await owner.query(
      `insert into contacts (organization_id, wa_id, channel, display_name, owner_employee_id) values ($1, '971501112266', 'whatsapp', 'X', $2) returning id`,
      [ORG, COLLEAGUE]
    )
  ).rows[0].id;
  const res = await call(staff(ME), "POST", "/add-unit", { addKey: "sitting-0004", owner: { contactId: id }, unit: unit() });
  assert.equal(res.status, 404);
});

test("a bad mobile or missing key is refused before anything is saved", db, async () => {
  const bad = await call(staff(ME), "POST", "/add-unit", { addKey: "sitting-0005", owner: { name: "A", phone: "123" }, unit: unit() });
  assert.equal(bad.status, 400);
  const noKey = await call(staff(ME), "POST", "/add-unit", { owner: { name: "A", phone: "0501112277" }, unit: unit() });
  assert.equal(noKey.status, 400);
  const { rows } = await owner.query(`select count(*)::int as n from property_units where organization_id = $1`, [ORG]);
  assert.equal(rows[0].n, 0);
});

test("List on Bayut refuses an incomplete draft with the reason; owner search finds the exact number", db, async () => {
  const saved = await call(staff(ME), "POST", "/add-unit", { addKey: "sitting-0006", owner: { name: "Owner", phone: "0501112288" }, unit: unit() });
  const listed = await call(staff(ME), "POST", `/units/${saved.body.unit.id}/list`);
  assert.equal(listed.status, 422);
  assert.match(listed.body.error, /3 photos/);
  const check = await call(staff(ME), "GET", `/units/${saved.body.unit.id}/listing-check`);
  assert.deepEqual(check.body, { missing: ["3 photos"] });
  const found = await call(staff(COLLEAGUE), "GET", `/owners?q=${encodeURIComponent("050 111 2288")}`);
  assert.deepEqual(found.body.owners.map((o) => [o.name, o.inBook]), [["Existing client", false]], "recognised, so not made twice, but a colleague's client is not named (26 Dec 2026)");
  const colleagueSees = await call(staff(COLLEAGUE), "POST", `/units/${saved.body.unit.id}/list`);
  assert.equal(colleagueSees.status, 404, "a unit a colleague did not make is not theirs to list");
});

test("Clients lists my owner; tags go on their chat; the form context names what Bayut needs", db, async () => {
  const saved = await call(staff(ME), "POST", "/add-unit", { addKey: "sitting-0007", owner: { name: "Aisha", phone: "0501112299" }, unit: unit() });
  const clients = await call(staff(ME), "GET", "/clients");
  assert.deepEqual(clients.body.clients.map((c) => [c.name, c.units.map((u) => u.chip)]), [["Aisha", ["Draft"]]]);
  const tagged = await call(staff(ME), "PUT", `/people/${saved.body.unit.owner.contactId}/tags`, { tags: ["Urgent", "urgent", " To do "] });
  assert.equal(tagged.status, 200, JSON.stringify(tagged.body));
  assert.deepEqual(tagged.body.tags, ["To do", "Urgent"]);
  const ctx = await call(staff(ME), "GET", "/add-context");
  assert.equal(ctx.body.orn, "12345");
  assert.equal(ctx.body.agentBrn, "34623");
  assert.equal(ctx.body.bayutConnected, false);
});

test("the price check compares SFS's own open listings like this one", db, async () => {
  let i = 0;
  for (const price of [100000, 120000, 140000]) {
    i += 1;
    await call(staff(ME), "POST", "/add-unit", {
      addKey: `sitting-price-${i}`,
      owner: { name: "Owner", phone: `05011130${String(i).padStart(2, "0")}` },
      unit: unit({ priceAed: price, community: i === 3 ? "dubai marina " : "Dubai Marina" }),
    });
  }
  const res = await call(staff(COLLEAGUE), "GET", "/price-check?purpose=rent&propertyType=apartment&community=Dubai%20Marina&bedrooms=2&price=150000");
  assert.equal(res.body.line, "3 SFS listings like this: AED 100k – 140k, middle 120k · yours is above the middle");
  const other = await call(staff(ME), "GET", "/price-check?purpose=sale&propertyType=apartment&community=Dubai%20Marina&bedrooms=2");
  assert.equal(other.body.line, "Not enough SFS listings like this to compare.");
  const incomplete = await call(staff(ME), "GET", "/price-check?purpose=rent&propertyType=apartment");
  assert.equal(incomplete.body.line, null);
});

test("Write it for me waits for type, rooms and community, without calling the AI", db, async () => {
  const res = await call(staff(ME), "POST", "/write-listing", { purpose: "rent", propertyType: "apartment" });
  assert.equal(res.status, 422);
  assert.equal(res.body.error, "Fill type, rooms and community first.");
});
