/**
 * Leads come in and find an agent (16 Dec 2026): a lead form's link takes a
 * lead, the lead becomes a customer with the form's source, and the form's rule
 * gives it out — fair rotation, everyone can take it, one agent, by hand. A
 * returning customer stays with their agent. An untouched lead is passed on.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (122 applied),
 * run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `12212212-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const AISHA = id(11);
const BILAL = id(12);
const GONE = id(13);
const admin = { employeeId: null, seesAll: true };
const asAisha = { employeeId: AISHA, seesAll: false };
const asBilal = { employeeId: BILAL, seesAll: false };
const actor = { employeeId: AISHA };

let owner;
let dbTurn;
let lib;

const form = (over = {}) => lib.createLeadForm(SFS, actor, { name: "Website", source: "Website", mode: "rotation", agentIds: [], passAfterMinutes: null, active: true, ...over });
const lead = (token, over = {}) => lib.captureLead(token, { name: "Sara Khan", phone: "971501112233", email: null, message: "2 bed in JVC", ...over });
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
     values ($1, 'lead-sfs', 'SFS International', '912201', '812201', 'Asia/Dubai')`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $4, 'LD1', 'Aisha Khan', '971500000001', true), ($2, $4, 'LD2', 'Bilal', '971500000002', true), ($3, $4, 'LD3', 'Gone', '971500000003', false)`,
    [AISHA, BILAL, GONE, SFS]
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

test("a lead becomes a customer with the form's source, given to an agent in turn", db, async () => {
  const f = await form();
  assert.match(f.token, /^[A-Za-z0-9_-]{43}$/);
  const one = await lead(f.token);
  const two = await lead(f.token, { name: "Omar", phone: "971502223344" });
  assert.ok(one.assignedTo && two.assignedTo);
  assert.notEqual(one.assignedTo.id, two.assignedTo.id, "the second goes to the other agent");
  assert.ok([AISHA, BILAL].includes(one.assignedTo.id), "never someone who left");
  const sara = await contact("971501112233");
  assert.equal(sara.display_name, "Sara Khan");
  assert.equal(sara.lead_source, "Website");
  assert.equal(sara.owner_employee_id, one.assignedTo.id);
  const [listed] = await lib.leadForms(SFS);
  assert.equal(listed.leadsThisWeek, 2);
});

test("a returning customer stays with their agent", db, async () => {
  await owner.query(`insert into contacts (organization_id, wa_id, display_name, owner_employee_id) values ($1, '971501112233', 'Sara', $2)`, [SFS, BILAL]);
  const f = await form({ mode: "one", agentIds: [AISHA] });
  const got = await lead(f.token);
  assert.equal(got.assignedTo.id, BILAL);
  assert.equal(got.returningCustomer, true);
  assert.equal((await contact("971501112233")).owner_employee_id, BILAL);
});

test("everyone can take it: first to press wins; staff see their own and what they can take", db, async () => {
  const f = await form({ mode: "open", agentIds: [AISHA, BILAL] });
  const got = await lead(f.token);
  assert.equal(got.assignedTo, null);
  const [seen] = await lib.capturedLeads(SFS, asBilal);
  assert.equal(seen.canTake, true);
  assert.equal(await lib.takeLead(SFS, asBilal, got.leadId), true);
  assert.equal(await lib.takeLead(SFS, asAisha, got.leadId), false, "already taken");
  assert.equal((await lib.capturedLeads(SFS, asAisha)).length, 0, "Aisha no longer sees Bilal's lead");
  assert.equal((await contact("971501112233")).owner_employee_id, BILAL);
});

test("by hand: an admin gives it out; only the holder or an admin marks it contacted", db, async () => {
  const f = await form({ mode: "manual" });
  const got = await lead(f.token);
  assert.equal(got.assignedTo, null);
  assert.equal((await lib.capturedLeads(SFS, asAisha)).length, 0);
  assert.equal(await lib.assignLead(SFS, got.leadId, AISHA), true);
  assert.equal(await lib.assignLead(SFS, got.leadId, GONE), false, "not someone who left");
  assert.equal(await lib.markLeadContacted(SFS, asBilal, got.leadId), false);
  assert.equal(await lib.markLeadContacted(SFS, asAisha, got.leadId), true);
  const [l] = await lib.capturedLeads(SFS, admin);
  assert.ok(l.contactedAt);
  assert.equal(l.assignedTo.name, "Aisha Khan");
});

test("an untouched lead is passed to the next agent once its time is up", db, async () => {
  const f = await form({ passAfterMinutes: 30 });
  const got = await lead(f.token);
  const first = got.assignedTo.id;
  assert.deepEqual(await lib.passOnUntouchedLeads(), [], "not yet");
  await owner.query(`update captured_leads set assigned_at = now() - interval '31 minutes' where id = $1`, [got.leadId]);
  const passed = await lib.passOnUntouchedLeads();
  assert.equal(passed.length, 1);
  assert.notEqual(passed[0].to, first);
  assert.equal((await contact("971501112233")).owner_employee_id, passed[0].to, "the new customer moves with it");
  await owner.query(`update captured_leads set assigned_at = now() - interval '31 minutes', contacted_at = now() where id = $1`, [got.leadId]);
  assert.deepEqual(await lib.passOnUntouchedLeads(), [], "contacted leads stay");
});

test("a switched-off form, a made-up link and a flood are all refused", db, async () => {
  const f = await form({ active: false });
  assert.equal(await lib.leadFormPublic(f.token), null);
  assert.equal(await lead(f.token), null);
  assert.equal(await lead("x".repeat(43)), null);
  const on = await form({ name: "Busy" });
  assert.equal((await lib.leadFormPublic(on.token)).businessName, "SFS International");
  await owner.query(
    `insert into captured_leads (organization_id, form_id, name, phone, source) select $1, $2, 'x', '971500000000', 'x' from generate_series(1, 60)`,
    [SFS, on.id]
  );
  assert.deepEqual(await lead(on.token), { limited: true });
});

test("QA S2: the same email-only lead sent twice at once is one customer, never an error", db, async () => {
  const f = await form();
  const both = await Promise.all([lead(f.token, { phone: null, email: "twice@mail.com" }), lead(f.token, { phone: null, email: "twice@mail.com" })]);
  assert.ok(both.every((g) => g && g.leadId));
  const { rows } = await owner.query(`select count(*)::int as n from contacts where organization_id = $1 and lower(external_id) = 'twice@mail.com'`, [SFS]);
  assert.equal(rows[0].n, 1);
});

test("QA S7: a customer whose agent left moves to the agent who gets the new lead", db, async () => {
  await owner.query(`insert into contacts (organization_id, wa_id, display_name, owner_employee_id) values ($1, '971501112233', 'Sara', $2)`, [SFS, GONE]);
  const f = await form({ mode: "one", agentIds: [AISHA] });
  const got = await lead(f.token);
  assert.equal(got.assignedTo.id, AISHA);
  assert.equal((await contact("971501112233")).owner_employee_id, AISHA);
});

test("QA S3: a customer on the shared number, served by this business, stays with their agent", db, async () => {
  const HOME = id(2);
  await owner.query(`delete from organizations where id = $1`, [HOME]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'lead-home', 'Shared number home', '912202', '812202', 'Asia/Dubai')`,
    [HOME]
  );
  try {
    await owner.query(
      `insert into contacts (organization_id, wa_id, display_name, owner_employee_id, served_organization_ids) values ($1, '971501112233', 'Sara', $2, array[$3::uuid])`,
      [HOME, BILAL, SFS]
    );
    const f = await form({ mode: "one", agentIds: [AISHA] });
    const got = await lead(f.token);
    assert.equal(got.returningCustomer, true);
    assert.equal(got.assignedTo.id, BILAL);
    const { rows } = await owner.query(`select count(*)::int as n from contacts where wa_id = '971501112233'`);
    assert.equal(rows[0].n, 1, "no second customer made");
  } finally {
    await owner.query(`delete from captured_leads where organization_id = $1`, [SFS]);
    await owner.query(`delete from contacts where organization_id = $1`, [HOME]);
    await owner.query(`delete from organizations where id = $1`, [HOME]);
  }
});

test("QA S4: a lead is passed on at most five times, then stays with its last agent", db, async () => {
  const f = await form({ passAfterMinutes: 5 });
  const got = await lead(f.token);
  const holder = got.assignedTo.id;
  const tried = [holder, ...Array.from({ length: 5 }, () => (holder === AISHA ? BILAL : AISHA))];
  await owner.query(`update captured_leads set assigned_at = now() - interval '1 hour', tried_employee_ids = $2::uuid[] where id = $1`, [got.leadId, tried]);
  const passed = await lib.passOnUntouchedLeads();
  assert.equal(passed.filter((p) => p.leadId === got.leadId).length, 0);
});

test("a lead that found nobody waits for an admin: no staff member sees it or takes it (26 Dec 2026)", db, async () => {
  const f = await form({ mode: "one", agentIds: [GONE] });
  const got = await lead(f.token);
  assert.equal(got.assignedTo, null);
  assert.equal((await lib.capturedLeads(SFS, asBilal)).find((l) => l.id === got.leadId), undefined);
  assert.equal(await lib.takeLead(SFS, asBilal, got.leadId), false);
  assert.ok((await lib.capturedLeads(SFS, { employeeId: null, seesAll: true })).some((l) => l.id === got.leadId), "the admin has it to give out");
  const m = await form({ name: "By hand", mode: "manual" });
  const byHand = await lead(m.token, { phone: "971509990001" });
  assert.equal(await lib.takeLead(SFS, asAisha, byHand.leadId), false, "a by-hand lead waits for an admin");
});

test("a lead about a listing goes to the listing's own agent, whatever the form's rule (26 Dec 2026)", db, async () => {
  const f = await form({ mode: "one", agentIds: [BILAL] });
  const { rows } = await owner.query(
    `insert into property_units (organization_id, step, reference, purpose, agent_employee_id) values ($1, 'S7', 'WEB-1', 'sale', $2) returning id`,
    [SFS, AISHA]
  );
  try {
    const got = await lib.captureLead(f.token, { name: "Web Wafa", phone: "971509990077", email: null, message: "hi" }, { unitId: rows[0].id });
    assert.equal(got.assignedTo.id, AISHA);
    const [mine] = await lib.capturedLeads(SFS, asAisha);
    assert.equal(mine.unit.id, rows[0].id);
  } finally {
    await owner.query(`delete from captured_leads where organization_id = $1`, [SFS]);
    await owner.query(`delete from property_units where organization_id = $1 and reference = 'WEB-1'`, [SFS]);
  }
});
