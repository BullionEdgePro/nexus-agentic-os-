/**
 * Lead statuses like REM CRM (16 Dec 2026): two levels (a status and its
 * sub-status), hot / warm / cold, and an AED amount per lead, so the Leads
 * page and the dashboard can show REM's coloured tiles with a count and an
 * AED total. The pure rules are tested here; the database half below.
 *
 * Real database half: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (126 applied).
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { LEAD_STATUSES, leadStatus, parseLeadStatusChange, leadTotals } from "@nexus/shared";

test("REM's statuses, in REM's order, each with a colour and its sub-statuses", () => {
  const keys = LEAD_STATUSES.map((s) => s.key);
  assert.deepEqual(keys, [
    "uncontacted", "contacted", "interested", "not_interested", "call_booked", "meeting_planned",
    "follow_up_done", "negotiating", "qualified", "booked_elsewhere", "sale_closed",
  ]);
  for (const s of LEAD_STATUSES) {
    assert.match(s.colour, /^#[0-9A-F]{6}$/);
    assert.ok(s.label.length > 2);
    assert.ok(Array.isArray(s.subs));
  }
  assert.ok(leadStatus("interested").subs.includes("Viewing scheduled"));
  assert.equal(leadStatus("made-up").key, "uncontacted", "an unknown status reads as un-contacted");
});

test("a change is checked: a known status, a sub-status of that status, a temperature and a sane amount", () => {
  assert.deepEqual(parseLeadStatusChange({ status: "interested", subStatus: "Viewing scheduled", temperature: "hot", amountAed: "1,450,000" }), {
    ok: true,
    value: { status: "interested", subStatus: "Viewing scheduled", temperature: "hot", amountAed: 1450000 },
  });
  assert.deepEqual(parseLeadStatusChange({ status: "contacted" }), { ok: true, value: { status: "contacted", subStatus: null } });
  assert.equal(parseLeadStatusChange({ status: "won" }).ok, false);
  assert.equal(parseLeadStatusChange({ status: "interested", subStatus: "Deposit paid" }).ok, false, "a sub-status of another status");
  assert.equal(parseLeadStatusChange({ status: "interested", temperature: "boiling" }).ok, false);
  assert.equal(parseLeadStatusChange({ status: "interested", amountAed: -5 }).ok, false);
  assert.equal(parseLeadStatusChange({ status: "interested", amountAed: 9e12 }).ok, false);
  assert.deepEqual(parseLeadStatusChange({ temperature: null, amountAed: "" }), { ok: true, value: { temperature: null, amountAed: null } }, "clearing is allowed");
  assert.equal(parseLeadStatusChange({}).ok, false, "nothing to change");
});

test("tile totals: a count and an AED sum per status, and All", () => {
  const leads = [
    { status: "uncontacted", amountAed: 1000000 },
    { status: "uncontacted", amountAed: null },
    { status: "interested", amountAed: 2500000 },
  ];
  const t = leadTotals(leads);
  assert.deepEqual(t.all, { count: 3, amountAed: 3500000 });
  assert.deepEqual(t.byStatus.uncontacted, { count: 2, amountAed: 1000000 });
  assert.deepEqual(t.byStatus.interested, { count: 1, amountAed: 2500000 });
  assert.deepEqual(t.byStatus.sale_closed, { count: 0, amountAed: 0 });
});

// ---- the database half -------------------------------------------------------------------

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `12612612-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const AISHA = id(11);
const BILAL = id(12);
const UNIT = id(51);
const admin = { employeeId: null, seesAll: true };
const asAisha = { employeeId: AISHA, seesAll: false };
const asBilal = { employeeId: BILAL, seesAll: false };
let owner;
let dbTurn;
let lib;

async function clear() {
  await owner.query(`delete from captured_leads where organization_id = $1`, [SFS]);
  await owner.query(`delete from lead_forms where organization_id = $1`, [SFS]);
  await owner.query(`delete from contacts where organization_id = $1`, [SFS]);
}
async function addLead(over = {}) {
  const l = { name: "Sara", phone: "971501112233", holder: AISHA, tried: [AISHA], status: "uncontacted", amount: null, unit: null, created: "now()", changed: "now()", ...over };
  const form = (await owner.query(`select id from lead_forms where organization_id = $1 limit 1`, [SFS])).rows[0].id;
  const { rows } = await owner.query(
    `insert into captured_leads (organization_id, form_id, name, phone, source, assigned_employee_id, assigned_at, tried_employee_ids, status, amount_aed, unit_id, created_at, status_changed_at)
     values ($1, $2, $3, $4, 'Website', $5, now(), $6::uuid[], $7, $8, $9, ${l.created}, ${l.changed}) returning id`,
    [SFS, form, l.name, l.phone, l.holder, l.tried, l.status, l.amount, l.unit]
  );
  return String(rows[0].id);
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
     values ($1, 'status-sfs', 'SFS International', '912601', '812601', 'Asia/Dubai')`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $3, 'ST1', 'Aisha Khan', '971500000061', true), ($2, $3, 'ST2', 'Bilal', '971500000062', true)`,
    [AISHA, BILAL, SFS]
  );
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, community, purpose, price_aed, title)
     values ($1, $2, 'S7', 'ST-1', 'Dubai Marina', 'sale', 1400000, '2 bed Marina')`,
    [UNIT, SFS]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

beforeEach(async () => {
  if (db.skip) return;
  await clear();
  await owner.query(`insert into lead_forms (organization_id, name, source, mode, token) values ($1, 'Website', 'Website', 'one', repeat('S', 43))`, [SFS]);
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

test("a lead carries its status, sub-status, temperature and amount; a listing's price stands in for no amount", db, async () => {
  await addLead({ name: "Own amount", amount: 900000 });
  await addLead({ name: "From listing", unit: UNIT });
  const leads = await lib.capturedLeads(SFS, admin);
  const own = leads.find((l) => l.name === "Own amount");
  assert.equal(own.status, "uncontacted");
  assert.equal(own.subStatus, null);
  assert.equal(own.temperature, null);
  assert.equal(own.amountAed, 900000);
  assert.equal(leads.find((l) => l.name === "From listing").amountAed, 1400000);
});

test("the holder or an admin moves a lead; another agent cannot; moving it counts as contacted", db, async () => {
  const lead = await addLead();
  assert.equal(await lib.setLeadStatus(SFS, asBilal, lead, { status: "interested" }), false);
  assert.equal(await lib.setLeadStatus(SFS, asAisha, lead, { status: "interested", subStatus: "Viewing scheduled", temperature: "hot", amountAed: 2000000 }), true);
  const row = (await owner.query(`select * from captured_leads where id = $1`, [lead])).rows[0];
  assert.equal(row.status, "interested");
  assert.equal(row.sub_status, "Viewing scheduled");
  assert.equal(row.temperature, "hot");
  assert.equal(Number(row.amount_aed), 2000000);
  assert.ok(row.contacted_at, "a moved lead is no longer passed on as untouched");
  assert.equal(await lib.setLeadStatus(SFS, admin, lead, { temperature: "cold" }), true);
  const after = (await owner.query(`select status, temperature from captured_leads where id = $1`, [lead])).rows[0];
  assert.deepEqual({ ...after }, { status: "interested", temperature: "cold" }, "only the fields sent change");
});

test("marking contacted moves an un-contacted lead to Contacted, and leaves a further status alone", db, async () => {
  const a = await addLead({ name: "A" });
  const b = await addLead({ name: "B", status: "negotiating" });
  await lib.markLeadContacted(SFS, asAisha, a);
  await lib.markLeadContacted(SFS, asAisha, b);
  const rows = (await owner.query(`select name, status from captured_leads where organization_id = $1 order by name`, [SFS])).rows;
  assert.deepEqual(rows.map((r) => r.status), ["contacted", "negotiating"]);
});

test("the report: per status count, AED and hours in it; new and closed by day; received and passed on by agent", db, async () => {
  await addLead({ name: "U1", amount: 1000000, changed: "now() - interval '10 hours'" });
  await addLead({ name: "U2", changed: "now() - interval '20 hours'" });
  await addLead({ name: "C1", status: "sale_closed", amount: 3000000, holder: BILAL, tried: [AISHA, BILAL] });
  const r = await lib.leadReport(SFS, admin, 14);
  const un = r.byStatus.find((s) => s.status === "uncontacted");
  assert.equal(un.leads, 2);
  assert.equal(un.amountAed, 1000000);
  assert.ok(un.avgHours >= 14 && un.avgHours <= 16, `about 15 hours, got ${un.avgHours}`);
  assert.equal(r.byStatus.find((s) => s.status === "sale_closed").leads, 1);
  assert.equal(r.days.length, 14);
  const today = r.days[r.days.length - 1];
  assert.equal(today.newLeads, 3);
  assert.equal(today.closed, 1);
  const aisha = r.agents.find((a) => a.name === "Aisha Khan");
  assert.deepEqual({ received: aisha.received, passedOn: aisha.passedOn }, { received: 3, passedOn: 1 });
  const bilal = r.agents.find((a) => a.name === "Bilal");
  assert.deepEqual({ received: bilal.received, passedOn: bilal.passedOn }, { received: 1, passedOn: 0 });
});

test("an agent's report covers only their own leads, and names no other agent", db, async () => {
  await addLead({ name: "Mine" });
  await addLead({ name: "His", holder: BILAL, tried: [BILAL] });
  const r = await lib.leadReport(SFS, asAisha, 7);
  assert.equal(r.byStatus.reduce((a, s) => a + s.leads, 0), 1);
  assert.deepEqual(r.agents, []);
});

test("AED is written short as REM writes it, without losing a digit", async () => {
  const { shortAed } = await import("@nexus/shared");
  const cases = [[1650000, "1.65M"], [1400000, "1.4M"], [10000000, "10M"], [12500000, "13M"], [100000000, "100M"],
    [999999, "1M"], [850000, "850K"], [100000, "100K"], [12500, "12,500"], [2000000000, "2B"], [1250000000, "1.25B"], [0, "0"]];
  for (const [n, want] of cases) assert.equal(shortAed(n), want, `${n}`);
});

// ---- REM polish (17 Dec 2026) --------------------------------------------------------------

test("the tiles count every lead the viewer sees, not only the 200 the list loads", db, async () => {
  const form = (await owner.query(`select id from lead_forms where organization_id = $1 limit 1`, [SFS])).rows[0].id;
  await owner.query(
    `insert into captured_leads (organization_id, form_id, name, phone, source, assigned_employee_id, assigned_at, tried_employee_ids, status, amount_aed)
     select $1, $2, 'Bulk ' || g, '9715' || lpad(g::text, 8, '0'), 'Website', $3, now(), array[$3]::uuid[], case when g % 2 = 0 then 'interested' else 'uncontacted' end, 1000
       from generate_series(1, 205) g`,
    [SFS, form, AISHA]
  );
  await addLead({ name: "Bilal's", holder: BILAL, tried: [BILAL], status: "sale_closed", amount: 5000 });
  assert.equal((await lib.capturedLeads(SFS, admin)).length, 200, "the list still loads 200");
  const all = await lib.capturedLeadTotals(SFS, admin);
  assert.deepEqual(all.all, { count: 206, amountAed: 210000 });
  assert.deepEqual(all.byStatus.interested, { count: 102, amountAed: 102000 });
  assert.deepEqual(all.byStatus.uncontacted, { count: 103, amountAed: 103000 });
  assert.deepEqual(all.byStatus.sale_closed, { count: 1, amountAed: 5000 });
  const bilal = await lib.capturedLeadTotals(SFS, asBilal);
  assert.deepEqual(bilal.all, { count: 1, amountAed: 5000 }, "an agent's tiles count only what their list would show");
});

test("a lead's AED can be cleared, even when its listing has a price", db, async () => {
  const lead = await addLead({ name: "Clear me", unit: UNIT, amount: 900000 });
  assert.equal(await lib.setLeadStatus(SFS, asAisha, lead, { amountAed: null }), true);
  let row = (await lib.capturedLeads(SFS, admin)).find((l) => l.id === lead);
  assert.equal(row.amountAed, null, "cleared stays cleared, the listing price does not come back");
  assert.equal((await lib.capturedLeadTotals(SFS, admin)).all.amountAed, 0);
  assert.equal(await lib.setLeadStatus(SFS, asAisha, lead, { amountAed: 750000 }), true);
  row = (await lib.capturedLeads(SFS, admin)).find((l) => l.id === lead);
  assert.equal(row.amountAed, 750000);
  const fresh = await addLead({ name: "Never set", unit: UNIT });
  assert.equal((await lib.capturedLeads(SFS, admin)).find((l) => l.id === fresh).amountAed, 1400000, "a lead never given an amount still shows its listing's price");
});
