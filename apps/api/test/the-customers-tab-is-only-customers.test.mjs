/**
 * The Customers tab lists only real outside customers (7 Dec 2026).
 *
 * The owner: "customer tab remove all unnecessary contact their make only
 * customer from bayut, meta, dubizle, came for outsource not the staff or
 * someone contact be smart to do that". Asked who counts: "Anyone from outside".
 *
 * A customer wrote to the business themselves (an import never did), is not
 * marked "not a customer", is not a colleague, and is not only a unit's owner.
 * A chat on a staff member's own number that nothing explains waits for them to
 * say "Customer". Staff see their own book and their own chats; admins see all.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL, apply 117,
 * run with --test-concurrency=1.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "98989898-0000-4000-8000-000000000001";
const ORG_NUMBER = "989001";
const POOJA_LINE = "989012";
const ATIF = "98989898-0000-4000-8000-0000000000e1";
const POOJA = "98989898-0000-4000-8000-0000000000e2";
const RIDA = "98989898-0000-4000-8000-0000000000e3";
const RIDA_WHATSAPP = "971598980099";
const person = (n) => `98989898-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const waOf = (n) => `9715989000${String(n).padStart(2, "0")}`;

let owner;
let dbTurn;
let lib;
const who = {};
const chat = {};

async function customer(key, n, { number = ORG_NUMBER, assigned = null, body = "Hello", messages = 1, wa = waOf(n), minutesAgo = 20 } = {}) {
  await owner.query(`insert into contacts (id, organization_id, wa_id, channel, display_name) values ($1, $2, $3, 'whatsapp', $4)`, [
    person(n),
    ORG,
    wa,
    `Customer ${key}`,
  ]);
  const id = (
    await owner.query(
      `insert into conversations (organization_id, contact_id, channel, employee_id, phone_number_id) values ($1, $2, 'whatsapp', $3, $4) returning id`,
      [ORG, person(n), assigned, number]
    )
  ).rows[0].id;
  for (let m = 0; m < messages; m++) {
    await owner.query(
      `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
       values ($1, $2, $3, 'inbound', 'contact', $4, now() - make_interval(mins => $5))`,
      [ORG, id, person(n), body, minutesAgo]
    );
    await owner.query(`update contacts set last_message_at = now() - make_interval(mins => $2) where id = $1`, [person(n), minutesAgo]);
  }
  who[key] = person(n);
  chat[key] = id;
}

/** A customer's message on their chat (the trigger keeps the first one). */
async function write(key, body, minutesAgo) {
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
     values ($1, $2, $3, 'inbound', 'contact', $4, now() - make_interval(mins => $5))`,
    [ORG, chat[key], who[key], body, minutesAgo]
  );
  await owner.query(`update contacts set last_message_at = now() - make_interval(mins => $2) where id = $1`, [who[key], minutesAgo]);
}

async function unit(reference, { bayutId = null, agent = null, ownerContact = null } = {}) {
  await owner.query(
    `insert into property_units (organization_id, step, reference, agent_employee_id, owner_contact_id, bayut_import_id, bayut_import)
     values ($1, 'S5', $2, $3, $4, $5, case when $5::text is null then null else jsonb_build_object('bayutId', $5::text) end)`,
    [ORG, reference, agent, ownerContact, bayutId]
  );
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, is_number_owner)
     values ($1, 'customers-org', 'Customers Homes', $2, '889001', 'Asia/Dubai', true)`,
    [ORG, ORG_NUMBER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active, whatsapp_phone_number_id, whatsapp_number)
     values ($1, $4, 'CU1', 'Atif Ali', true, $5, null),
            ($2, $4, 'CU2', 'Pooja', true, $6, null),
            ($3, $4, 'CU3', 'Rida Komal', true, null, $7)`,
    [ATIF, POOJA, RIDA, ORG, ORG_NUMBER, POOJA_LINE, RIDA_WHATSAPP]
  );

  await unit("SFS-9001", { bayutId: "9001", agent: POOJA });
  await customer("bayutLead", 1, { assigned: POOJA, body: "https://www.bayut.com/property/details-9001.html" });

  await customer("adLead", 2);
  await owner.query(`update conversations set ad_referral = '{"source_type":"ad","headline":"Damac Lagoons"}'::jsonb where id = $1`, [chat.adLead]);

  const template = (
    await owner.query(
      `insert into message_templates (organization_id, meta_template_name, language, status, is_approved, body_param_count)
       values ($1, 'lagoons_launch', 'en', 'APPROVED', true, 0) returning id`,
      [ORG]
    )
  ).rows[0].id;
  const campaign = (
    await owner.query(
      `insert into broadcasts (organization_id, template_id, status, from_phone_number_id, audience_filter)
       values ($1, $2, 'completed', $3, '{"scope":"admin-bulk"}') returning id`,
      [ORG, template, ORG_NUMBER]
    )
  ).rows[0].id;
  await customer("campaignLead", 3, { messages: 0 });
  await owner.query(`insert into broadcast_recipients (broadcast_id, contact_id, status, sent_at) values ($1, $2, 'sent', now() - interval '1 hour')`, [
    campaign,
    person(3),
  ]);
  await write("campaignLead", "Interested", 20);

  await customer("linkLead", 4, { assigned: RIDA });
  await owner.query(`update conversations set referred_by_employee_id = $1, referred_at = now() where id = $2`, [RIDA, chat.linkLead]);

  await customer("mainDirect", 5, { minutesAgo: 5 });
  await owner.query(`update conversations set tags = array['Urgent'] where id = $1`, [chat.mainDirect]);
  await owner.query(
    `insert into tasks (organization_id, conversation_id, contact_id, title, due_at) values ($1, $2, $3, 'Call back', now() + interval '1 day')`,
    [ORG, chat.mainDirect, person(5)]
  );

  await customer("poojaFriend", 6, { number: POOJA_LINE, assigned: POOJA });
  await customer("imported", 7, { messages: 0 });
  await customer("notCustomer", 8);
  await owner.query(`update contacts set not_a_customer_at = now() where id = $1`, [person(8)]);
  await customer("colleague", 9, { wa: RIDA_WHATSAPP });
  await customer("ownerOnly", 10);
  await unit("SFS-OWN", { ownerContact: person(10) });
  await customer("ownerFromBayut", 11, { messages: 0 });
  await unit("SFS-9003", { bayutId: "9003", agent: ATIF, ownerContact: person(11) });
  await write("ownerFromBayut", "https://www.bayut.com/property/details-9003.html", 20);

  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from tasks where organization_id = $1`, [ORG]);
    await owner.query(`delete from broadcast_recipients where contact_id in (select id from contacts where organization_id = $1)`, [ORG]);
    await owner.query(`delete from broadcasts where organization_id = $1`, [ORG]);
    await owner.query(`delete from message_templates where organization_id = $1`, [ORG]);
    await owner.query(`delete from messages where organization_id = $1`, [ORG]);
    await owner.query(`delete from conversations where organization_id = $1`, [ORG]);
    await owner.query(`delete from property_units where organization_id = $1`, [ORG]);
    await owner.query(`delete from contacts where organization_id = $1`, [ORG]);
    await owner.query(`delete from employees where organization_id = $1`, [ORG]);
    await owner.query(`delete from organizations where id = $1`, [ORG]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const list = (viewer, opts = {}) => lib.withTenant(ORG, () => lib.listCustomers(ORG, { viewer, ...opts }));
const ids = (result) => new Set(result.rows.map((row) => row.contactId));
const named = (...keys) => new Set(keys.map((key) => who[key]));

test("admin sees only real customers", db, async () => {
  const result = await list(null);
  assert.deepEqual(ids(result), named("bayutLead", "adLead", "campaignLead", "linkLead", "mainDirect", "ownerFromBayut"));
  assert.deepEqual(result.counts, { all: 6, bayut: 2, dubizzle: 0, property_finder: 0, ad: 1, campaign: 1, staff_link: 1, direct: 1 });
  assert.equal(result.total, 6);
  assert.equal(result.toConfirm, 1);
  assert.equal(result.nobodys, 3);

  const bayut = result.rows.find((row) => row.contactId === who.bayutLead);
  assert.equal(bayut.chip, "bayut");
  assert.deepEqual(bayut.source, { kind: "bayut", detail: "SFS-9001" });
  assert.equal(bayut.unit.reference, "SFS-9001");
  assert.equal(bayut.conversationId, chat.bayutLead);

  const main = result.rows.find((row) => row.contactId === who.mainDirect);
  assert.equal(main.chip, "direct");
  assert.deepEqual(main.tags, ["Urgent"]);
  assert.notEqual(main.nextFollowUpAt, null);
  assert.equal(result.rows[0].contactId, who.mainDirect, "newest message first");
});

test("a staff member sees their own book and their chats, nobody else's", db, async () => {
  const pooja = await list(POOJA);
  assert.deepEqual(ids(pooja), named("bayutLead"));
  assert.equal(pooja.counts.all, 1);
  assert.equal(pooja.counts.ad, 0);
  assert.equal(pooja.nobodys, null);
  assert.deepEqual(ids(await list(RIDA)), named("linkLead"));
  assert.deepEqual(ids(await list(ATIF)), named("ownerFromBayut"));
  assert.deepEqual(ids(await list(POOJA, { filter: "nobodys" })), new Set());
});

test("a chip shows only its own customers", db, async () => {
  assert.deepEqual(ids(await list(null, { filter: "bayut" })), named("bayutLead", "ownerFromBayut"));
  assert.deepEqual(ids(await list(null, { filter: "nobodys" })), named("adLead", "campaignLead", "mainDirect"));
  const ad = await list(null, { filter: "ad" });
  assert.equal(ad.total, 1);
  assert.equal(ad.counts.all, 6, "counts ignore the chip");
});

test("a chat on the business's main number counts at once", db, async () => {
  assert.ok(ids(await list(null)).has(who.mainDirect));
});

test("a staff member cannot confirm someone else's chat", db, async () => {
  assert.equal(await lib.withTenant(ORG, () => lib.confirmCustomer(ORG, who.poojaFriend, RIDA)), 0);
  assert.equal((await list(POOJA)).toConfirm, 1);
});

test("a chat on a staff member's own number waits to be confirmed", db, async () => {
  const waiting = await list(POOJA, { filter: "to_confirm" });
  assert.deepEqual(ids(waiting), named("poojaFriend"));
  assert.equal(waiting.toConfirm, 1);
  assert.ok(!ids(await list(POOJA)).has(who.poojaFriend));

  assert.equal(await lib.withTenant(ORG, () => lib.confirmCustomer(ORG, who.poojaFriend, POOJA)), 1);
  const after = await list(POOJA);
  assert.ok(ids(after).has(who.poojaFriend));
  assert.equal(after.rows.find((row) => row.contactId === who.poojaFriend).chip, "direct");
  assert.equal(after.toConfirm, 0);
});

test("who may see a customer", db, async () => {
  const visible = (contact, viewer) => lib.withTenant(ORG, () => lib.customerVisibleTo(ORG, contact, viewer));
  assert.equal(await visible(who.bayutLead, POOJA), true);
  assert.equal(await visible(who.bayutLead, RIDA), false);
  assert.equal(await visible(who.adLead, null), true);
});

test("search finds a local 05 number", db, async () => {
  const local = "0" + waOf(5).slice(3);
  assert.deepEqual(ids(await list(null, { search: local })), named("mainDirect"));
  assert.deepEqual(ids(await list(null, { search: "Customer adLead" })), named("adLead"));
});

test("the chip and the inbox agree", db, async () => {
  const inbox = await lib.withTenant(ORG, () => lib.getConversationsForOrganization(ORG, 500));
  for (const row of (await list(null)).rows) {
    const listed = inbox.find((conversation) => conversation.id === row.conversationId);
    assert.equal(row.source.kind, listed.source.kind, row.contactId);
  }
});

test("the list pages and says how many there are", db, async () => {
  const before = (await list(null)).total;
  for (const n of [20, 21, 22]) await customer(`extra${n}`, n, { minutesAgo: 60 + n });
  const page = await list(null, { limit: 2 });
  assert.equal(page.rows.length, 2);
  assert.equal(page.total, before + 3);
  const last = await list(null, { limit: 2, offset: before + 2 });
  assert.equal(last.rows.length, 1);
});

test("a staff member can open a customer they see through a chat, and no one else's", db, async () => {
  const open = (contact, viewer) => lib.withTenant(ORG, () => lib.getContact(ORG, contact, viewer));
  assert.notEqual(await open(who.linkLead, RIDA), null, "assigned to Rida, not in her book");
  assert.equal(await open(who.adLead, RIDA), null);
  assert.notEqual(await open(who.adLead, null), null);
});
