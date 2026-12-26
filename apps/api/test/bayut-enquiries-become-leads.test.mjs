/**
 * Bayut enquiries become leads (16 Dec 2026): an enquiry on a listing goes to
 * the agent of that listing; one Nexus cannot tie to a unit goes round the
 * business's Bayut rule; a returning customer stays with their agent; the same
 * enquiry read twice is one lead. The Bayut rule has no public link.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (125 applied),
 * run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-16-listing-plus-design.md
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `12512512-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const AISHA = id(11);
const BILAL = id(12);
const UNIT = id(21);
const IMPORTED = id(22);
const admin = { employeeId: null, seesAll: true };
const asAisha = { employeeId: AISHA, seesAll: false };

let owner;
let dbTurn;
let lib;

const enquiry = (over = {}) => ({
  externalId: "email|one",
  channel: "email",
  at: "2026-12-16T09:30:00.000Z",
  name: "Sara Khan",
  phone: "971501112233",
  email: null,
  message: "Is it still free?",
  bayutId: "7788123",
  reference: "SFS-D3197111",
  ...over,
});
const contact = async (wa) => (await owner.query(`select * from contacts where organization_id = $1 and wa_id = $2`, [SFS, wa])).rows[0];

async function clear() {
  await owner.query(`delete from captured_leads where organization_id = $1`, [SFS]);
  await owner.query(`delete from lead_forms where organization_id = $1`, [SFS]);
  await owner.query(`delete from contacts where organization_id = $1`, [SFS]);
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'enq-sfs', 'SFS International', '912501', '812501', 'Asia/Dubai')`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $3, 'EQ1', 'Aisha Khan', '971500000011', true), ($2, $3, 'EQ2', 'Bilal', '971500000012', true)`,
    [AISHA, BILAL, SFS]
  );
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, community, property_type, bedrooms, purpose, price_aed, agent_employee_id, title, bayut_import_id, bayut_import)
     values ($1, $3, 'S7', 'SFS-D3197111', 'Dubai Marina', 'apartment', 2, 'sale', 1450000, $4, 'Marina 2-bed', null, null),
            ($2, $3, 'S7', 'SFS-IMP1', 'JVC', 'apartment', 1, 'sale', 800000, $5, 'JVC 1-bed', '9900001', '{}'::jsonb)`,
    [UNIT, IMPORTED, SFS, AISHA, BILAL]
  );
  await owner.query(
    `insert into unit_portals (organization_id, unit_id, portal, wanted, remote_ref, remote_state) values ($1, $2, 'bayut', true, '7788123', 'live')`,
    [SFS, UNIT]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

beforeEach(async () => {
  if (db.skip) return;
  await clear();
});

after(async () => {
  if (db.skip) return;
  try {
    await clear();
    await owner.query(`delete from organizations where id = $1`, [SFS]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

test("an enquiry on a listing goes to that listing's agent, as a Bayut customer", db, async () => {
  const [got] = await lib.captureBayutEnquiries(SFS, [enquiry()]);
  assert.equal(got.assignedTo.id, AISHA);
  assert.equal(got.source, "Bayut");
  assert.equal(got.unitTitle, "Marina 2-bed");
  const sara = await contact("971501112233");
  assert.equal(sara.lead_source, "Bayut");
  assert.equal(sara.owner_employee_id, AISHA);
  const [listed] = await lib.capturedLeads(SFS, asAisha);
  assert.equal(listed.formName, "Bayut enquiries");
  assert.equal(listed.unit.id, UNIT);
  assert.equal(listed.channel, "email");
});

test("a listing brought in from Bayut is found by its Bayut id too", db, async () => {
  const [got] = await lib.captureBayutEnquiries(SFS, [enquiry({ bayutId: "9900001", reference: "OTHER" })]);
  assert.equal(got.assignedTo.id, BILAL);
});

test("the same enquiry read twice is one lead", db, async () => {
  assert.equal((await lib.captureBayutEnquiries(SFS, [enquiry()])).length, 1);
  assert.equal((await lib.captureBayutEnquiries(SFS, [enquiry(), enquiry()])).length, 0);
  assert.equal((await lib.capturedLeads(SFS, admin)).length, 1);
});

test("a listing Nexus does not know waits for an admin: it is never given to a random member of staff (26 Dec 2026)", db, async () => {
  const got = await lib.captureBayutEnquiries(SFS, [
    enquiry({ externalId: "a", bayutId: "1", reference: "X1", phone: "971500000101" }),
    enquiry({ externalId: "b", bayutId: "2", reference: "X2", phone: "971500000102" }),
  ]);
  assert.deepEqual(got.map((g) => g.assignedTo), [null, null]);
  assert.equal((await contact("971500000101")).owner_employee_id, null, "nor is the customer");
  assert.equal((await lib.capturedLeads(SFS, asAisha)).length, 0, "no staff member sees a lead that may be a colleague's");
  assert.equal((await lib.capturedLeadTotals(SFS, asAisha)).all.count, 0, "nor counts it");
  const [first] = await lib.capturedLeads(SFS, admin);
  assert.equal(await lib.takeLead(SFS, asAisha, first.id), false, "nor takes it");
  assert.equal((await lib.capturedLeads(SFS, admin)).length, 2, "an admin has both to give out");
});

test("the reference Bayut gave a listing finds it, in any case", db, async () => {
  await owner.query(`update property_units set bayut_import = '{"bayutReference":"104733-AbC9xY"}'::jsonb where id = $1`, [IMPORTED]);
  const [got] = await lib.captureBayutEnquiries(SFS, [enquiry({ bayutId: null, reference: "104733-ABC9XY" })]);
  assert.equal(got.assignedTo.id, BILAL);
});

test("an enquiry from an agent's own Bayut page goes to that agent", db, async () => {
  await owner.query(`insert into bayut_agents (organization_id, employee_id, bayut_user_id, bayut_user_name) values ($1, $2, 2468101, 'Bilal R') on conflict do nothing`, [SFS, BILAL]);
  const [got] = await lib.captureBayutEnquiries(SFS, [enquiry({ bayutId: null, reference: null, agentUserId: "2468101" })]);
  assert.equal(got.assignedTo.id, BILAL);
});

test("the lead goes to the listing's own agent even when the customer is a colleague's; the customer stays the colleague's", db, async () => {
  await owner.query(`insert into contacts (organization_id, wa_id, display_name, owner_employee_id) values ($1, '971501112233', 'Sara', $2)`, [SFS, BILAL]);
  const [got] = await lib.captureBayutEnquiries(SFS, [enquiry()]);
  assert.equal(got.assignedTo.id, AISHA);
  assert.equal((await contact("971501112233")).owner_employee_id, BILAL);
  assert.equal((await lib.capturedLeads(SFS, { employeeId: BILAL, seesAll: false })).length, 0);
});

test("a returning customer asking about a listing Nexus does not know stays with their agent", db, async () => {
  await owner.query(`insert into contacts (organization_id, wa_id, display_name, owner_employee_id) values ($1, '971501112233', 'Sara', $2)`, [SFS, BILAL]);
  const [got] = await lib.captureBayutEnquiries(SFS, [enquiry({ bayutId: "1", reference: "X1" })]);
  assert.equal(got.assignedTo.id, BILAL);
  assert.equal(got.returningCustomer, true);
});

test("a lead nobody has goes to its listing's agent as soon as Nexus knows the listing, and only then", db, async () => {
  await lib.captureBayutEnquiries(SFS, [
    enquiry({ externalId: "late", bayutId: null, reference: null, message: "Bayut: https://www.bayut.com/pm/9900077/abc", phone: "971500000201" }),
    enquiry({ externalId: "never", bayutId: null, reference: null, message: "https://www.bayut.com/pm/5550000/abc", phone: "971500000202" }),
  ]);
  assert.equal(await lib.tieBayutLeads(SFS), 0);
  await owner.query(`update property_units set bayut_import_id = '9900077' where id = $1`, [IMPORTED]);
  try {
    assert.equal(await lib.tieBayutLeads(SFS), 1);
    const all = Object.fromEntries((await lib.capturedLeads(SFS, admin)).map((l) => [l.phone, l]));
    assert.equal(all["971500000201"].assignedTo.id, BILAL);
    assert.equal(all["971500000201"].unit.id, IMPORTED);
    assert.equal(all["971500000202"].assignedTo, null);
    assert.equal((await contact("971500000201")).owner_employee_id, BILAL, "their customer comes with it");
    assert.equal(await lib.tieBayutLeads(SFS), 0, "once");
  } finally {
    await owner.query(`update property_units set bayut_import_id = '9900001' where id = $1`, [IMPORTED]);
  }
});

test("the Bayut rule shows on the Leads page but has no public link", db, async () => {
  await lib.captureBayutEnquiries(SFS, [enquiry()]);
  const [rule] = await lib.leadForms(SFS);
  assert.equal(rule.name, "Bayut enquiries");
  assert.equal(rule.builtIn, true);
  assert.equal(await lib.leadFormPublic(rule.token), null);
  const changed = await lib.updateLeadForm(SFS, rule.id, { name: "Bayut", source: "Bayut", mode: "one", agentIds: [BILAL], passAfterMinutes: 30, active: true });
  assert.equal(changed.mode, "one");
  const [got] = await lib.captureBayutEnquiries(SFS, [enquiry({ externalId: "z", bayutId: "nope", reference: "nope", phone: "971500000199" })]);
  assert.equal(got.assignedTo.id, BILAL, "the rule an admin set is followed");
});
