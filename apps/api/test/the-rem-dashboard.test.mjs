/**
 * REM's dashboard for Nexus (17 Dec 2026): one query builds every card, scoped
 * like Leads (an admin the whole business, staff their own leads).
 * Audit: docs/superpowers/specs/2026-12-17-rem-dashboard-audit.md
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (134 applied).
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `13413413-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const AISHA = id(11);
const BILAL = id(12);
const UNIT = id(51);
const admin = { employeeId: null, seesAll: true };
const asAisha = { employeeId: AISHA, seesAll: false };
let owner;
let dbTurn;
let lib;

async function clear() {
  await owner.query(`delete from captured_leads where organization_id = $1`, [SFS]);
  await owner.query(`delete from lead_forms where organization_id = $1`, [SFS]);
  await owner.query(`delete from tasks where organization_id = $1`, [SFS]);
  await owner.query(`delete from lead_goals where organization_id = $1`, [SFS]);
}
async function addLead(over = {}) {
  const l = { name: "Sara", holder: AISHA, status: "uncontacted", amount: null, unit: null, source: "Bayut", created: "now()", changed: "now()", temp: null, history: false, ...over };
  const form = (await owner.query(`select id from lead_forms where organization_id = $1 limit 1`, [SFS])).rows[0].id;
  await owner.query(
    `insert into captured_leads (organization_id, form_id, name, phone, source, assigned_employee_id, assigned_at, tried_employee_ids, status, amount_aed, amount_set, unit_id, temperature, created_at, status_changed_at, from_history)
     values ($1, $2, $3, '971501112233', $4, $5, now(), array[$5]::uuid[], $6, $7::numeric, $7::numeric is not null, $8, $9, ${l.created}, ${l.changed}, $10)`,
    [SFS, form, l.name, l.source, l.holder, l.status, l.amount, l.unit, l.temp, l.history]
  );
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
     values ($1, 'dash-sfs', 'SFS International', '913401', '813401', 'Asia/Dubai')`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $3, 'DA1', 'Aisha Khan', '971500000071', true), ($2, $3, 'DA2', 'Bilal Rana', '971500000072', true)`,
    [AISHA, BILAL, SFS]
  );
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, community, purpose, price_aed, title)
     values ($1, $2, 'S7', 'DA-1', 'Dubai Marina', 'sale', 1400000, '2 bed Marina')`,
    [UNIT, SFS]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

beforeEach(async () => {
  if (db.skip) return;
  await clear();
  await owner.query(`insert into lead_forms (organization_id, name, source, mode, token) values ($1, 'Website', 'Website', 'one', repeat('D', 43))`, [SFS]);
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

const fig = (d, key) => d.figures.find((f) => f.key === key);

test("an admin sees the whole business; staff see only their own leads", db, async () => {
  await addLead({ name: "Aisha new", amount: 1000000 });
  await addLead({ name: "Bilal new", holder: BILAL, amount: 2000000 });
  await addLead({ name: "Aisha won", status: "sale_closed", amount: 3000000 });
  await addLead({ name: "Aisha lost", status: "not_interested", amount: 500000 });
  const all = await lib.remDashboard(SFS, admin, 30);
  assert.equal(all.scope, "business");
  assert.equal(fig(all, "active").value, 2, "won and lost leads are not active");
  assert.equal(fig(all, "pipeline").value, 3000000);
  assert.equal(fig(all, "new").value, 4);
  assert.equal(fig(all, "won").value, 1);
  assert.equal(fig(all, "revenue").value, 3000000);
  assert.equal(fig(all, "active").spark.length, 30);
  assert.deepEqual(all.people.map((p) => p.name).sort(), ["Aisha Khan", "Bilal Rana"]);

  const mine = await lib.remDashboard(SFS, asAisha, 30);
  assert.equal(mine.scope, "mine");
  assert.equal(mine.firstName, "Aisha");
  assert.equal(fig(mine, "active").value, 1);
  assert.equal(fig(mine, "new").value, 3);
  assert.deepEqual(mine.people, [], "one person sees no team list");
});

test("the period before is compared: leads made 40 days ago count as last period's", db, async () => {
  await addLead({ name: "Now" });
  await addLead({ name: "Then 1", created: "now() - interval '40 days'", changed: "now() - interval '40 days'" });
  await addLead({ name: "Then 2", created: "now() - interval '45 days'", changed: "now() - interval '45 days'" });
  const d = await lib.remDashboard(SFS, admin, 30);
  assert.equal(fig(d, "new").value, 1);
  assert.equal(fig(d, "new").prior, 2);
});

test("the queue sorts active leads by last activity: hot up to 5 days, warm to 30, cold after; won and lost stay out", db, async () => {
  await addLead({ name: "Hot one", changed: "now() - interval '2 days'" });
  await addLead({ name: "Warm one", changed: "now() - interval '10 days'", created: "now() - interval '12 days'" });
  await addLead({ name: "Cold one", changed: "now() - interval '40 days'", created: "now() - interval '41 days'" });
  await addLead({ name: "Cools today", changed: "now() - interval '5 days 2 hours'", created: "now() - interval '6 days'" });
  await addLead({ name: "Won", status: "sale_closed", changed: "now() - interval '40 days'", created: "now() - interval '41 days'" });
  const d = await lib.remDashboard(SFS, admin, 30);
  assert.deepEqual(d.queue.counts, { hot: 2, warm: 1, cold: 1 });
  assert.deepEqual(d.queue.cold.map((l) => l.name), ["Cold one"]);
  assert.equal(d.queue.hot[0].agent, "Aisha Khan");
  assert.deepEqual(d.risks.cooling.map((l) => l.name), ["Cools today"]);
  assert.equal(d.pending.cooling, 1);
});

test("what needs the person now: their un-contacted leads and their overdue tasks", db, async () => {
  await addLead({ name: "Call me" });
  await addLead({ name: "Not mine", holder: BILAL });
  await owner.query(
    `insert into tasks (organization_id, employee_id, title, due_at, status) values
       ($1, $2, 'Late one', now() - interval '2 hours', 'open'),
       ($1, $2, 'Done one', now() - interval '2 hours', 'done'),
       ($1, $3, 'Bilal late', now() - interval '2 hours', 'open')`,
    [SFS, AISHA, BILAL]
  );
  const d = await lib.remDashboard(SFS, asAisha, 30);
  assert.equal(d.pending.uncontacted, 1);
  assert.equal(d.pending.overdueTasks, 1);
  const all = await lib.remDashboard(SFS, admin, 30);
  assert.equal(all.pending.overdueTasks, 2);
});

test("goals: none set reads as empty; saved goals come back and the month counts toward them", db, async () => {
  assert.deepEqual((await lib.remDashboard(SFS, admin, 30)).goals, { newLeads: null, closedLeads: null, dealValueAed: null });
  await lib.saveLeadGoals(SFS, { newLeads: 50, closedLeads: 4, dealValueAed: 8000000 });
  await addLead({ name: "Won this month", status: "sale_closed", amount: 2500000 });
  const d = await lib.remDashboard(SFS, admin, 30);
  assert.deepEqual(d.goals, { newLeads: 50, closedLeads: 4, dealValueAed: 8000000 });
  assert.equal(d.month.closedLeads, 1);
  assert.equal(d.month.dealValueAed, 2500000);
  assert.ok(d.month.daysLeft >= 0 && d.month.daysLeft <= 31);
  assert.equal(d.won.monthAed, 2500000);
  await lib.saveLeadGoals(SFS, { newLeads: null, closedLeads: null, dealValueAed: null });
  assert.equal((await lib.remDashboard(SFS, admin, 30)).goals.newLeads, null, "goals can be cleared");
});

test("funnel, sources and the listings spotlight", db, async () => {
  await addLead({ name: "A", source: "Bayut", unit: UNIT, temp: "hot" });
  await addLead({ name: "B", source: "Bayut", unit: UNIT, status: "interested" });
  await addLead({ name: "C", source: "Website", status: "negotiating", amount: 900000 });
  await addLead({ name: "D", source: "Website", status: "sale_closed", amount: 1200000 });
  const d = await lib.remDashboard(SFS, admin, 30);
  assert.deepEqual(d.funnel.map((f) => [f.step, f.leads]), [["new", 4], ["contacted", 3], ["interested", 3], ["negotiating", 2], ["won", 1]]);
  const bayut = d.sources.find((s) => s.source === "Bayut");
  assert.deepEqual(bayut, { source: "Bayut", leads: 2, won: 0, wonAed: 0 });
  assert.deepEqual(d.sources.find((s) => s.source === "Website"), { source: "Website", leads: 2, won: 1, wonAed: 1200000 });
  assert.deepEqual(d.spotlight, [{ unitId: UNIT, title: "2 bed Marina", priceAed: 1400000, leads: 2, hot: 1 }]);
  assert.equal(d.won.pendingAed, 900000, "negotiating and qualified leads are pending");
  assert.equal(d.trajectory.length, 12);
  assert.equal(d.pipeline.find((p) => p.status === "interested").leads, 1);
});

test("past Bayut leads (Data leads) stay off the dashboard, as they stay off Live leads", db, async () => {
  await addLead({ name: "Aisha live", amount: 1000000 });
  await addLead({ name: "Old Bayut", amount: 9000000, history: true });
  await addLead({ name: "Old Bayut 5 days", amount: 7000000, history: true, created: "now() - interval '5 days'", changed: "now() - interval '5 days'" });
  const d = await lib.remDashboard(SFS, admin, 30);
  assert.equal(fig(d, "active").value, 1);
  assert.equal(fig(d, "pipeline").value, 1000000);
  assert.equal(fig(d, "new").value, 1);
  assert.equal(d.pending.cooling, 0, "a past lead never cools on the dashboard");
  const report = await lib.leadReport(SFS, admin, 30);
  assert.ok(!JSON.stringify(report).includes("9000000"), "the report leaves them out too");
});

test("replies typed in the inbox count for coaching and last active; the AI's replies do not", db, async () => {
  const OWNER_BIZ = id(2);
  const CONTACT = id(61);
  const CHAT = id(62);
  await owner.query(`delete from organizations where id = $1`, [OWNER_BIZ]);
  await owner.query(`insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id) values ($1, 'rd-shared', 'Shared number', '913402', '813402')`, [OWNER_BIZ]);
  try {
    // The shared number belongs to another business; the chat was routed to SFS.
    await owner.query(`insert into contacts (id, organization_id, wa_id, display_name) values ($1, $2, '971507013461', 'Routed')`, [CONTACT, OWNER_BIZ]);
    await owner.query(`insert into conversations (id, organization_id, contact_id, status, employee_id, routed_organization_id) values ($1, $2, $3, 'open', $4, $5)`, [CHAT, OWNER_BIZ, CONTACT, AISHA, SFS]);
    await owner.query(
      `insert into messages (organization_id, serving_organization_id, conversation_id, contact_id, direction, sender_type, sender_id, employee_id, body, created_at) values
         ($1, $2, $3, $4, 'outbound', 'human_agent', $5, null, 'typed in the inbox', now() - interval '1 hour'),
         ($1, $2, $3, $4, 'outbound', 'ai_agent', null, $5::uuid, 'the AI, on Aisha''s chat', now() - interval '2 hours')`,
      [OWNER_BIZ, SFS, CHAT, CONTACT, AISHA]
    );
    const mine = await lib.remDashboard(SFS, asAisha, 30);
    assert.equal(mine.coaching.repliesThisWeek, 1);
    assert.equal(mine.coaching.streakDays >= 1, true);
    const all = await lib.remDashboard(SFS, admin, 30);
    const aisha = all.people.find((p) => p.name === "Aisha Khan");
    assert.ok(aisha.lastActiveAt, "her inbox reply makes her active");
    assert.ok(Date.now() - new Date(aisha.lastActiveAt).getTime() < 2 * 3600e3 - 60e3, "the AI's later-looking reply is not hers");
  } finally {
    await owner.query(`delete from organizations where id = $1`, [OWNER_BIZ]);
  }
});

test("the active-leads line keeps yesterday as it was: a lead closed today still counted active before today", db, async () => {
  await addLead({ name: "Closed today", status: "sale_closed", amount: 2000000, created: "now() - interval '10 days'", changed: "now()" });
  const d = await lib.remDashboard(SFS, admin, 7);
  const active = fig(d, "active");
  assert.equal(active.value, 0, "not active now");
  assert.equal(active.spark[5], 1, "yesterday it was");
  assert.equal(active.spark[6], 0, "today it is not");
  assert.equal(fig(d, "pipeline").spark[5], 2000000);
});
