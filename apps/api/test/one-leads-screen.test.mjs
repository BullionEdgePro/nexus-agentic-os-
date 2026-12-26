/**
 * One Leads screen (26 Dec 2026): every lead in one place, each agent only
 * their own, moves kept with their comments, chats that become leads, leads
 * added by hand, follow-up reminders, and the simple dashboard's figures.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (144 applied).
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `14414414-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1), OTHER = id(2), AISHA = id(11), BILAL = id(12), CARA = id(13), STRANGER = id(14), FORM = id(31), UNIT = id(51), ADMIN = id(61);
const admin = { employeeId: null, seesAll: true };
const byAdmin = { adminId: ADMIN };
const as = (e, team) => ({ employeeId: e, seesAll: false, ...(team ? { team } : {}) });
let owner, dbTurn, lib, ALL;
let n = 0;

async function clear() {
  for (const t of ["captured_leads", "lead_forms", "tasks", "lead_goals"]) await owner.query(`delete from ${t} where organization_id = any($1)`, [[ORG, OTHER]]);
  await owner.query(`delete from messages where conversation_id in (select id from conversations where organization_id = $1)`, [ORG]);
  await owner.query(`delete from conversations where organization_id = $1`, [ORG]);
  await owner.query(`delete from contacts where organization_id = $1`, [ORG]);
}
async function lead(over = {}) {
  const l = { org: ORG, form: FORM, name: "Sara Noor", phone: "971501112233", holder: AISHA, status: "uncontacted", amount: null, unit: null, source: "Bayut", created: "now()", changed: "now()", history: false, followUp: "null", temp: null, message: null, ...over };
  return (await owner.query(
    `insert into captured_leads (organization_id, form_id, name, phone, source, assigned_employee_id, status, amount_aed, amount_set, unit_id, created_at, status_changed_at, from_history, follow_up_at, temperature, message)
     values ($1, $2, $3, $4, $5, $6, $7, $8::numeric, $8::numeric is not null, $9, ${l.created}, ${l.changed}, $10, ${l.followUp}, $11, $12) returning id`,
    [l.org, l.form, l.name, l.phone, l.source, l.holder, l.status, l.amount, l.unit, l.history, l.temp, l.message]
  )).rows[0].id;
}
/** Someone who wrote in: a contact, their chat, and its messages as [direction, sender, text, minutes ago]. */
async function chat({ name = "Omar", phone, ownerId = null, agent = null, says = [["inbound", "contact", "Is it still available?", 60]], notCustomer = false } = {}) {
  n += 1;
  const wa = phone ?? `97152000${String(n).padStart(4, "0")}`;
  const first = Math.max(...says.map((s) => s[3]));
  const c = (await owner.query(
    `insert into contacts (organization_id, wa_id, external_id, channel, display_name, owner_employee_id, not_a_customer_at) values ($1, $2, $2, 'whatsapp', $3, $4, case when $5 then now() end) returning id`,
    [ORG, wa, name, ownerId, notCustomer]
  )).rows[0].id;
  const v = (await owner.query(
    `insert into conversations (organization_id, contact_id, channel, employee_id, opened_at) values ($1, $2, 'whatsapp', $3, now() - make_interval(mins => $4)) returning id`,
    [ORG, c, agent, first]
  )).rows[0].id;
  for (const [direction, sender, text, ago] of says) {
    n += 1;
    await owner.query(
      `insert into messages (organization_id, conversation_id, direction, sender_type, body, wa_message_id, created_at, contact_id) values ($1, $2, $3, $4, $5, $6, now() - make_interval(mins => $7), $8)`,
      [ORG, v, direction, sender, text, `one-leads-${n}`, ago, c]
    );
  }
  return { contact: c, conversation: v, phone: wa };
}
const names = (b) => b.leads.map((l) => l.name).sort();

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = any($1)`, [[ORG, OTHER]]);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'one-leads', 'One Leads', '914401', '814401', 'Asia/Dubai'), ($2, 'one-leads-other', 'Other', '914402', '814402', 'Asia/Dubai')`, [ORG, OTHER]);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $5, 'OL1', 'Aisha Khan', '971500000081', true), ($2, $5, 'OL2', 'Bilal Rana', '971500000082', true),
            ($3, $5, 'OL3', 'Cara Diaz', '971500000083', true), ($4, $6, 'OL4', 'Stranger', '971500000084', true)`,
    [AISHA, BILAL, CARA, STRANGER, ORG, OTHER]);
  await owner.query(`insert into admins (id, email, full_name, password_hash) values ($1, 'one-leads@example.test', 'The Owner', 'x')`, [ADMIN]);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  ALL = (await import("@nexus/shared")).ALL_LEADS;
});

beforeEach(async () => {
  if (db.skip) return;
  await clear();
  await owner.query(`delete from property_units where organization_id = $1`, [ORG]);
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, community, purpose, price_aed, title, agent_employee_id) values ($1, $2, 'S7', 'OL-1', 'Dubai Marina', 'sale', 1400000, '2 bed Marina', $3)`,
    [UNIT, ORG, AISHA]);
  await owner.query(`insert into lead_forms (id, organization_id, name, source, mode, token) values ($1, $2, 'Website', 'Website', 'one', repeat('O', 43))`, [FORM, ORG]);
});

after(async () => {
  if (db.skip) return;
  try {
    await clear();
    await owner.query(`delete from organizations where id = any($1)`, [[ORG, OTHER]]);
    await owner.query(`delete from admins where id = $1`, [ADMIN]);
  } finally {
    await dbTurn.query("select pg_advisory_unlock(20261102)");
    dbTurn.release();
    await owner.end();
    await lib?.getPool().end();
  }
});

test("an agent sees only their own leads, past ones too; a leader their team's; an admin all of them", db, async () => {
  await lead({ name: "Aisha new" });
  await lead({ name: "Aisha past", history: true });
  await lead({ name: "Bilal new", holder: BILAL });
  await lead({ name: "Nobody's", holder: null });
  const mine = await lib.leadBoard(ORG, as(AISHA), ALL);
  assert.deepEqual(names(mine), ["Aisha new", "Aisha past"]);
  assert.equal(mine.totals.all.count, 2, "the counts are theirs alone too");
  assert.deepEqual(mine.agents, [], "and nobody else is named");
  assert.equal(mine.unheld, 0);
  assert.deepEqual(names(await lib.leadBoard(ORG, as(CARA), ALL)), []);
  assert.deepEqual(names(await lib.leadBoard(ORG, as(CARA, [BILAL]), ALL)), ["Bilal new"]);
  assert.deepEqual(names(await lib.leadBoard(ORG, as(null), ALL)), [], "nobody sees nothing");
  const all = await lib.leadBoard(ORG, admin, ALL);
  assert.equal(all.leads.length, 4);
  assert.equal(all.unheld, 1);
  assert.deepEqual(all.agents.map((a) => [a.name, a.leads]), [["Aisha Khan", 2], ["Bilal Rana", 1], ["Cara Diaz", 0]]);
  assert.deepEqual(names(await lib.leadBoard(ORG, as(AISHA), { ...ALL, agent: BILAL })), [], "asking for a colleague's finds nothing");
  assert.deepEqual(names(await lib.leadBoard(OTHER, admin, ALL)), [], "another business sees none");
});

test("the board shows so many of each status and still counts them all; the list goes page by page", db, async () => {
  for (let i = 0; i < 5; i += 1) await lead({ name: `New ${i}`, created: `now() - interval '${i} hours'`, amount: 100 });
  await lead({ name: "Deal", status: "negotiating", unit: UNIT });
  const b = await lib.leadBoard(ORG, admin, ALL, { per: 2 });
  assert.equal(b.leads.filter((l) => l.status === "uncontacted").length, 2);
  assert.deepEqual(b.totals.byStatus.uncontacted, { count: 5, amountAed: 500 });
  assert.deepEqual(b.totals.byStatus.negotiating, { count: 1, amountAed: 1400000 }, "no amount typed: the listing's price");
  const p1 = await lib.leadBoard(ORG, admin, { ...ALL, status: "uncontacted" }, { list: true, limit: 2 });
  const p2 = await lib.leadBoard(ORG, admin, { ...ALL, status: "uncontacted" }, { list: true, limit: 2, offset: 2 });
  assert.deepEqual([...p1.leads, ...p2.leads].map((l) => l.name), ["New 0", "New 1", "New 2", "New 3"]);
});

test("search and filters: words in any order, a number typed the local way, the source, past, hot, nobody's, due", db, async () => {
  await lead({ name: "Sara Noor", phone: "971501112233", unit: UNIT, temp: "hot" });
  await lead({ name: "Tom 100% Hill", phone: "971509998877", source: "dubizzle", history: true });
  await lead({ name: "Late", phone: "971505550000", status: "follow_up", followUp: "now() - interval '2 days'", holder: null });
  await lead({ name: "Next week", phone: "971505550000", status: "follow_up", followUp: "now() + interval '7 days'" });
  await lead({ name: "Late but closed", phone: "971505550000", status: "sale_closed", followUp: "now() - interval '2 days'" });
  const find = async (f) => names(await lib.leadBoard(ORG, admin, { ...ALL, ...f }));
  assert.deepEqual(await find({ q: "marina sara" }), ["Sara Noor"]);
  assert.deepEqual(await find({ q: "050 111 2233" }), ["Sara Noor"]);
  assert.deepEqual(await find({ q: "100%" }), ["Tom 100% Hill"]);
  assert.deepEqual(await find({ q: "_" }), [], "a typed underscore is not a wildcard");
  assert.deepEqual(await find({ origin: "dubizzle" }), ["Tom 100% Hill"]);
  assert.deepEqual(await find({ age: "past" }), ["Tom 100% Hill"]);
  assert.deepEqual(await find({ temperature: "hot" }), ["Sara Noor"]);
  assert.deepEqual(await find({ agent: "none" }), ["Late"]);
  assert.deepEqual(await find({ due: true }), ["Late"]);
  assert.equal((await lib.leadBoard(ORG, admin, ALL)).due, 1);
});

test("a move keeps its comment, who made it and when; the card shows the newest comment", db, async () => {
  const l = await lead();
  const at = new Date(Date.now() + 86400e3).toISOString();
  assert.equal(await lib.setLeadStatus(ORG, as(AISHA), l, { status: "follow_up", subStatus: null, followUpAt: at, comment: "Call after 6" }, { employeeId: AISHA }), true);
  assert.equal(await lib.commentOnLead(ORG, admin, l, byAdmin, "Offer the 3 bed too"), true);
  const { lead: now, notes } = await lib.leadWithHistory(ORG, as(AISHA), l);
  assert.equal(now.status, "follow_up");
  assert.equal(now.followUpAt, at);
  assert.deepEqual([now.note.author, now.note.body], ["The Owner", "Offer the 3 bed too"]);
  assert.deepEqual(notes.map((x) => [x.kind, x.author, x.mine, x.fromStatus, x.toStatus, x.body]), [
    ["comment", "The Owner", false, null, null, "Offer the 3 bed too"],
    ["status", "Aisha Khan", true, "uncontacted", "follow_up", "Call after 6"],
  ]);
  await lib.setLeadStatus(ORG, as(AISHA), l, { status: "interested", subStatus: null }, { employeeId: AISHA });
  assert.equal((await lib.leadWithHistory(ORG, as(AISHA), l)).lead.followUpAt, null, "moved on: the old follow-up day goes");
  await lib.setLeadStatus(ORG, as(AISHA), l, { temperature: "hot" }, { employeeId: AISHA });
  assert.equal((await lib.leadWithHistory(ORG, as(AISHA), l)).notes.length, 3, "a hot mark alone is not a move");
});

test("a colleague can neither open, move nor comment on a lead that is not theirs", db, async () => {
  const l = await lead();
  assert.equal(await lib.leadWithHistory(ORG, as(BILAL), l), null);
  assert.equal(await lib.commentOnLead(ORG, as(BILAL), l, { employeeId: BILAL }, "mine now"), false);
  assert.equal(await lib.setLeadStatus(ORG, as(BILAL), l, { status: "junk", comment: "no" }, { employeeId: BILAL }), false);
  assert.equal(await lib.leadWithHistory(OTHER, admin, l), null);
  assert.equal(await lib.leadWithHistory(ORG, admin, "not-an-id"), null);
  assert.equal((await owner.query(`select count(*)::int as c from lead_notes where lead_id = $1`, [l])).rows[0].c, 0);
});

test("given to another agent: it leaves the first one's list, and the history says who gave it", db, async () => {
  const l = await lead();
  assert.equal(await lib.assignLead(ORG, l, BILAL, byAdmin), true);
  assert.deepEqual(names(await lib.leadBoard(ORG, as(AISHA), ALL)), []);
  const { notes } = await lib.leadWithHistory(ORG, as(BILAL), l);
  assert.deepEqual([notes[0].kind, notes[0].author, notes[0].body], ["given", "The Owner", "Given to Bilal Rana"]);
});

test("the app can add to a lead's history but never change or delete it", db, async () => {
  const l = await lead();
  await lib.commentOnLead(ORG, admin, l, byAdmin, "Keep me");
  for (const sql of [`update lead_notes set body = 'x'`, `delete from lead_notes`]) {
    await assert.rejects(lib.withTenant(ORG, () => lib.getPool().query(sql)), /permission denied/);
  }
  assert.equal((await lib.withTenant(OTHER, () => lib.getPool().query(`select * from lead_notes`))).rowCount, 0, "another business cannot read it");
});

test("people who chat become leads once, with the agent who has them", db, async () => {
  const owned = await chat({ name: "Owned", ownerId: AISHA });
  await chat({ name: "Answered", agent: BILAL, says: [["inbound", "contact", "Hi", 90], ["outbound", "human_agent", "Hello", 80]] });
  await chat({ name: "Nobody's" });
  await chat({ name: "Last month", ownerId: AISHA, says: [["inbound", "contact", "Hi", 60 * 24 * 30]] });
  assert.equal(await lib.leadsFromChats(ORG), 4);
  assert.equal(await lib.leadsFromChats(ORG), 0, "a second look makes none");
  const all = await lib.leadBoard(ORG, admin, ALL);
  const by = Object.fromEntries(all.leads.map((l) => [l.name, l]));
  assert.deepEqual([by.Owned.assignedTo?.name, by.Owned.status, by.Owned.origin, by.Owned.message, by.Owned.past], ["Aisha Khan", "uncontacted", "chat", "Is it still available?", false]);
  assert.deepEqual([by.Answered.assignedTo?.name, by.Answered.status, by.Answered.subStatus], ["Bilal Rana", "contacted", "WhatsApp"]);
  assert.equal(by["Nobody's"].assignedTo, null);
  assert.equal(by["Last month"].past, true, "an old chat is a past lead, not this week's new one");
  assert.deepEqual(names(await lib.leadBoard(ORG, as(BILAL), ALL)), ["Answered"]);
  assert.equal((await lib.leadWithHistory(ORG, as(AISHA), by.Owned.id)).conversationId, null, "a chat nobody put them in is not theirs to open");
  await owner.query(`update conversations set employee_id = $1 where id = $2`, [AISHA, owned.conversation]);
  assert.equal((await lib.leadWithHistory(ORG, as(AISHA), by.Owned.id)).conversationId, owned.conversation);
});

test("these are not made leads: a colleague, a chat from minutes ago, someone marked not a customer, someone never heard from, a lead already", db, async () => {
  await chat({ name: "Colleague", phone: "971500000082" });
  await chat({ name: "Just now", says: [["inbound", "contact", "Hi", 5]] });
  await chat({ name: "Not a customer", notCustomer: true });
  await chat({ name: "Only written to", ownerId: AISHA, says: [["outbound", "human_agent", "New launch!", 60]] });
  const known = await chat({ name: "Already", ownerId: AISHA });
  const l = await lead({ name: "Already" });
  await owner.query(`update captured_leads set contact_id = $1 where id = $2`, [known.contact, l]);
  assert.equal(await lib.leadsFromChats(ORG), 0);
});

test("a Facebook or Instagram customer is a lead too, and never stops the others", db, async () => {
  const fb = await chat({ name: "Fatima on Facebook", ownerId: AISHA });
  await owner.query(`update contacts set wa_id = null, channel = 'facebook', external_id = 'fb-1' where id = $1`, [fb.contact]);
  await owner.query(`update conversations set channel = 'facebook' where id = $1`, [fb.conversation]);
  await chat({ name: "On WhatsApp" });
  assert.equal(await lib.leadsFromChats(ORG), 2);
  const [l] = (await lib.leadBoard(ORG, as(AISHA), ALL)).leads;
  assert.deepEqual([l.name, l.source, l.phone, l.email], ["Fatima on Facebook", "Facebook", null, null]);
  await owner.query(`delete from contacts where id = $1`, [fb.contact]);
});

test("a chat given to someone else takes its open lead along; a lead with a third person and a finished one stay", db, async () => {
  const c = await chat({ name: "Moves", ownerId: AISHA, agent: AISHA });
  await lib.leadsFromChats(ORG);
  const other = await lead({ name: "Other listing", holder: CARA });
  const done = await lead({ name: "Done", status: "sale_closed" });
  await owner.query(`update captured_leads set contact_id = $1 where id = any($2)`, [c.contact, [other, done]]);
  assert.equal(await lib.leadsFollowChat(ORG, c.contact, AISHA, BILAL, byAdmin), 1);
  const by = Object.fromEntries((await lib.leadBoard(ORG, admin, ALL)).leads.map((l) => [l.name, l]));
  assert.deepEqual([by.Moves.assignedTo.name, by["Other listing"].assignedTo.name, by.Done.assignedTo.name], ["Bilal Rana", "Cara Diaz", "Aisha Khan"]);
  assert.match((await lib.leadWithHistory(ORG, admin, by.Moves.id)).notes[0].body, /Given to Bilal Rana with the chat/);
  assert.equal(await lib.leadsFollowChat(ORG, c.contact, BILAL, STRANGER, byAdmin), 0, "never to someone of another business");
});

test("someone takes the chat later: the lead becomes theirs; marked not a customer later: Junk, unless already worked", db, async () => {
  const a = await chat({ name: "Taken" });
  const b = await chat({ name: "Wrong number", ownerId: AISHA });
  const c = await chat({ name: "Worked", ownerId: AISHA });
  await lib.leadsFromChats(ORG);
  await owner.query(`update conversations set employee_id = $1 where id = $2`, [CARA, a.conversation]);
  const worked = (await lib.leadBoard(ORG, admin, { ...ALL, q: "Worked" })).leads[0];
  await lib.setLeadStatus(ORG, as(AISHA), worked.id, { status: "interested", subStatus: null }, { employeeId: AISHA });
  await owner.query(`update contacts set not_a_customer_at = now() where id = any($1)`, [[b.contact, c.contact]]);
  await lib.leadsFromChats(ORG);
  const by = Object.fromEntries((await lib.leadBoard(ORG, admin, ALL)).leads.map((l) => [l.name, l]));
  assert.equal(by.Taken.assignedTo.name, "Cara Diaz");
  assert.equal(by["Wrong number"].status, "junk");
  assert.equal(by.Worked.status, "interested");
});

test("a lead added by hand is the adder's; an admin picks the agent; a colleague's person is refused, one's own is opened", db, async () => {
  const input = { name: "Walk-in Wael", phone: "971528887766", email: null, comment: "Met at the open house", employeeId: BILAL };
  const mine = await lib.addLeadByHand(ORG, as(AISHA), { employeeId: AISHA }, input);
  assert.ok(mine.leadId);
  const { lead: l, notes } = await lib.leadWithHistory(ORG, as(AISHA), mine.leadId);
  assert.deepEqual([l.assignedTo.name, l.origin, l.phone, l.status], ["Aisha Khan", "hand", "971528887766", "uncontacted"], "staff cannot add one in a colleague's name");
  assert.deepEqual([notes[0].kind, notes[0].body], ["added", "Met at the open house"]);
  assert.deepEqual(await lib.addLeadByHand(ORG, as(AISHA), { employeeId: AISHA }, input), { already: mine.leadId });
  const refused = await lib.addLeadByHand(ORG, as(BILAL), { employeeId: BILAL }, input);
  assert.match(refused.refused, /already with someone/);
  assert.ok(!/Aisha/.test(refused.refused), "and it does not say who");
  const given = await lib.addLeadByHand(ORG, admin, byAdmin, { ...input, phone: "971528887755" });
  assert.equal((await lib.leadWithHistory(ORG, as(BILAL), given.leadId)).lead.assignedTo.name, "Bilal Rana");
  const later = await lib.addLeadByHand(ORG, admin, byAdmin, { ...input, phone: "971528887744", employeeId: null });
  assert.equal((await lib.leadWithHistory(ORG, admin, later.leadId)).lead.assignedTo, null);
  assert.ok((await lib.addLeadByHand(ORG, admin, byAdmin, { ...input, phone: "971528887733", employeeId: STRANGER })).refused, "someone of another business is not an agent here");
});

test("a due follow-up reminds its agent once; moving the day reminds again", db, async () => {
  const l = await lead({ status: "follow_up", followUp: "now() - interval '1 minute'" });
  await lead({ name: "Later", status: "follow_up", followUp: "now() + interval '1 day'" });
  await lead({ name: "Closed", status: "sale_closed", followUp: "now() - interval '1 day'" });
  const mine = async () => (await lib.followUpsToRemind()).filter((d) => d.organizationId === ORG);
  assert.deepEqual((await mine()).map((d) => [d.leadId, d.employeeId]), [[l, AISHA]]);
  assert.deepEqual(await mine(), []);
  await lib.setLeadStatus(ORG, as(AISHA), l, { followUpAt: new Date(Date.now() - 1000).toISOString() }, { employeeId: AISHA });
  assert.equal((await mine()).length, 1);
});

test("the simple dashboard: listings, the month, deals and each agent's row; staff see only their own", db, async () => {
  await owner.query(`update property_units set bayut_import_id = 'OL-IMPORT', bayut_import = '{"gone": false, "portals": {"bayut": "active", "dubizzle": "active"}}' where id = $1`, [UNIT]);
  await owner.query(`insert into property_units (organization_id, step, reference, purpose, price_aed, title, agent_employee_id) values ($1, 'S6', 'OL-2', 'rent', 90000, 'Not live', $2)`, [ORG, BILAL]);
  await lead({ name: "A1" });
  await lead({ name: "A2", status: "negotiating", amount: 1000000 });
  await lead({ name: "A3", status: "sale_closed", amount: 2000000 });
  await lead({ name: "B1", holder: BILAL, status: "follow_up", followUp: "now() - interval '2 days'" });
  await lead({ name: "Old", history: true, created: "now() - interval '200 days'", changed: "now() - interval '200 days'" });
  await lead({ name: "Stale", status: "negotiating", amount: 9000000, created: "now() - interval '200 days'", changed: "now() - interval '200 days'" });
  const d = await lib.salesDashboard(ORG, admin);
  assert.equal(d.scope, "business");
  assert.deepEqual(d.listings, { live: 1, sale: 1, rent: 0, bayut: 1, dubizzle: 1, notLive: 1, saleAed: 1400000 });
  assert.deepEqual([d.leads.today, d.leads.month, d.leads.open], [4, 4, 4], "past enquiries nobody opened are not open leads");
  assert.deepEqual([d.deals.closedMonth, d.deals.closedAed], [1, 2000000]);
  assert.deepEqual([d.deals.expected, d.deals.expectedAed], [0.7, 600000], "quiet for 60 days: no longer expected");
  assert.equal(d.today.overdue, 1);
  assert.equal(d.funnel.length, 11);
  assert.equal(d.weeks.length, 12);
  assert.equal(d.weeks.find((w) => w.kind === "now").leads, 4);
  const bilal = d.agents.find((a) => a.name === "Bilal Rana");
  assert.deepEqual([bilal.listings, bilal.openLeads, bilal.monthLeads, bilal.overdue], [0, 1, 1, 1]);
  const mine = await lib.salesDashboard(ORG, as(BILAL));
  assert.equal(mine.scope, "mine");
  assert.equal(mine.firstName, "Bilal");
  assert.deepEqual(mine.agents.map((a) => a.name), ["Bilal Rana"]);
  assert.deepEqual([mine.leads.month, mine.listings.live, mine.listings.notLive, mine.deals.closedAed], [1, 0, 1, 0]);
});
