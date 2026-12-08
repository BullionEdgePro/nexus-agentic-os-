// A staff member adds a new owner on a shared number (8 Dec 2026).
//
// The owner, 8 Dec: two SFS staff (Rinal and a colleague) could not save the
// add form ("The platform had a problem with that"), while Pooja could. Pooja
// picked an owner already in her book; they typed a NEW owner's name and mobile.
//
// SFS answers on a number Zipicka owns, so a new person's contact row lands
// under Zipicka (ensureContactForServingBusiness switches to it on the same
// connection). addClient then stamped the staff member as its owner inside
// withTenant(Zipicka) -- which, inside SFS's own request, keeps SFS (3 Nov 2026),
// so the update matched no row, toClient(undefined) threw, the request answered
// 500 and rolled back the whole unit. Postgres logged nothing: no statement
// failed. Since 3 Nov no staff member on a shared number could add a new client
// (the add form, and "Add client" on My Desk).
//
// Seeds as the owner role and acts as nexus_app, so row-level security does the
// work. Takes its turn at the shared test database (advisory lock 20261102).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const NUMBER_OWNER = "82828282-0000-4000-8000-000000000001"; // owns the shared number (Zipicka)
const SERVING = "82828282-0000-4000-8000-000000000002"; // answers on it (SFS)
const ORGS = [NUMBER_OWNER, SERVING];
const STAFF = "e8282820-0000-4000-8000-000000000001"; // SERVING's staff member (Rinal)

let owner;
let dbTurn;
let app;
let lib;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, is_number_owner)
     values ($1, 'ano-owner', 'Number Owner', '940001', '840001', 'Asia/Dubai', true),
            ($2, 'ano-serving', 'Serving Agency', '940001', '840001', 'Asia/Dubai', false)`,
    ORGS
  );
  await owner.query(`insert into employees (id, organization_id, employee_code, full_name) values ($1, $2, 'ANO1', 'Serving Staff')`, [
    STAFF,
    SERVING,
  ]);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  const { Hono } = await import("hono");
  const { tenantContext } = await import("../src/middleware/tenant-context.ts");
  // Mounted exactly as index.ts mounts it: the request runs as SERVING.
  app = new Hono();
  app.use("/api/organizations/:slug/*", tenantContext);
  app.use("/api/*", tenantContext);
  app.post("/api/organizations/:slug/add-client", async (c) => {
    const { waId, name } = await c.req.json();
    return c.json(await lib.addClient({ organizationId: SERVING, employeeId: STAFF, waId, displayName: name }));
  });
  // The add form's Save, as the route does it: the new owner, then the unit with that owner.
  app.post("/api/organizations/:slug/add-unit", async (c) => {
    const added = await lib.addClient({ organizationId: SERVING, employeeId: STAFF, waId: "971594000003", displayName: "Townhouse Owner" });
    if (!added.ok) return c.json({ added }, 409);
    const result = await lib.addUnitFromForm(SERVING, { employeeId: STAFF }, { employeeId: STAFF, seesAll: false }, {
      reference: "Damac Lagoons · TH 12",
      ownerContactId: added.client.id,
      purpose: "sale",
      propertyType: "townhouse",
      bedrooms: 4,
      title: "4 BEDROOMS + MAID | CORNER UNIT | READY TO MOVE",
      addKey: "ano-add-key-0001",
    });
    return c.json(result);
  });
});

after(async () => {
  if (db.skip) return;
  try {
    const list = ORGS.map((o) => `'${o}'`).join(", ");
    await owner.query(`delete from messages where organization_id in (${list}) or serving_organization_id in (${list})`);
    await owner.query(`delete from conversations where organization_id in (${list}) or routed_organization_id in (${list})`);
    await owner.query(`delete from property_units where organization_id in (${list})`);
    await owner.query(`delete from organizations where id in (${list})`);
  } finally {
    await dbTurn.query("select pg_advisory_unlock(20261102)");
    dbTurn.release();
    await owner.end();
    await lib?.getPool().end();
  }
});

test("inside the business's own request, a new person goes into the staff member's book", db, async () => {
  const res = await app.request("/api/organizations/ano-serving/add-client", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ waId: "971594000001", name: "New Owner" }),
  });
  assert.equal(res.status, 200, "no 500 for a new person");
  const answer = await res.json();
  assert.equal(answer.ok, true);
  assert.equal(answer.client.waId ?? answer.client.wa_id ?? "971594000001", "971594000001");
  const { rows } = await owner.query(`select organization_id, owner_employee_id from contacts where wa_id = '971594000001'`);
  assert.equal(rows.length, 1, "one row, kept: the request committed");
  assert.equal(rows[0].organization_id, NUMBER_OWNER, "the row is the number owner's, as the webhook keys it");
  assert.equal(rows[0].owner_employee_id, STAFF, "and it is in the staff member's book");
});

test("the add form's save goes through with a new owner: the unit is kept, with its owner", db, async () => {
  const res = await app.request("/api/organizations/ano-serving/add-unit", { method: "POST" });
  assert.equal(res.status, 200);
  const answer = await res.json();
  assert.equal(answer.repeated, false);
  assert.equal(answer.unit.owner?.name, "Townhouse Owner", "the staff member sees the owner they just typed");
  const { rows } = await owner.query(`select created_by_employee_id from property_units where add_key = 'ano-add-key-0001'`);
  assert.equal(rows[0]?.created_by_employee_id, STAFF, "the unit is kept");
});

test("outside a request it still works, as before", db, async () => {
  const answer = await lib.addClient({ organizationId: SERVING, employeeId: STAFF, waId: "971594000002", displayName: "Second Owner" });
  assert.equal(answer.ok, true);
  const { rows } = await owner.query(`select owner_employee_id from contacts where wa_id = '971594000002'`);
  assert.equal(rows[0]?.owner_employee_id, STAFF);
});
