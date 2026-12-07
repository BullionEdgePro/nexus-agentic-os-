/**
 * Where a customer came from, remembered on their chat (7 Dec 2026).
 *
 * The owner: "for need attentions only includes for attention important matter
 * in bayut came from customer section, 2nd customer tab remove all unnecessary
 * contact … make only customer from bayut, meta, dubizzle, came for outsource".
 *
 * Migration 117 keeps, once, when the person first wrote and which portal
 * listing (if any) their first message named; a Bayut link is matched to the
 * unit and its agent gets the customer. The message shapes below are SFS's real
 * ones (read-only check on live, 7 Dec), with the numbers changed.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL, apply 117,
 * run with --test-concurrency=1.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "97979797-0000-4000-8000-000000000001";
const OTHER_ORG = "97979797-0000-4000-8000-000000000002";
const AGENT = "97979797-0000-4000-8000-0000000000e1";
const OTHER = "97979797-0000-4000-8000-0000000000e2";
const STAFF_NUMBER = "979011";
const person = (n) => `97979797-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

let owner;
let dbTurn;
let lib;
let n = 0;

async function newChat({ org = ORG, number = null, ownerEmployee = null } = {}) {
  n += 1;
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, channel, display_name, owner_employee_id)
     values ($1, $2, $3, 'whatsapp', $4, $5)`,
    [person(n), org, `9715979000${String(n).padStart(2, "0")}`, `Customer ${n}`, ownerEmployee]
  );
  const id = (
    await owner.query(
      `insert into conversations (organization_id, contact_id, channel, phone_number_id) values ($1, $2, 'whatsapp', $3) returning id`,
      [org, person(n), number]
    )
  ).rows[0].id;
  return { id, contact: person(n), org };
}

async function say(chat, body, { direction = "inbound", sender = "contact", minutesAgo = 0 } = {}) {
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
     values ($1, $2, $3, $4, $5, $6, now() - make_interval(mins => $7))`,
    [chat.org, chat.id, chat.contact, direction, sender, body, minutesAgo]
  );
}

const origin = async (chat) =>
  (
    await owner.query(
      `select first_inbound_at, origin_portal, origin_portal_ref, origin_unit_id, confirmed_customer_at
         from conversations where id = $1`,
      [chat.id]
    )
  ).rows[0];

async function unit(org, reference, bayutId, agent) {
  return (
    await owner.query(
      `insert into property_units (organization_id, step, reference, agent_employee_id, bayut_import_id, bayut_import)
       values ($1, 'S5', $2, $3, $4, jsonb_build_object('bayutId', $4::text)) returning id`,
      [org, reference, agent, bayutId]
    )
  ).rows[0].id;
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, is_number_owner)
     values ($1, 'came-from-org', 'Came From Homes', '979001', '879001', 'Asia/Dubai', true),
            ($2, 'came-from-other', 'Other Homes', '979002', '879002', 'Asia/Dubai', true)`,
    [ORG, OTHER_ORG]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active, whatsapp_phone_number_id)
     values ($1, $3, 'CF1', 'Agent One', true, $4), ($2, $3, 'CF2', 'Other Agent', true, null)`,
    [AGENT, OTHER, ORG, STAFF_NUMBER]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  try {
    for (const org of [ORG, OTHER_ORG]) {
      await owner.query(`delete from messages where organization_id = $1`, [org]);
      await owner.query(`delete from conversations where organization_id = $1`, [org]);
      await owner.query(`delete from property_units where organization_id = $1`, [org]);
      await owner.query(`delete from contacts where organization_id = $1`, [org]);
      await owner.query(`delete from employees where organization_id = $1`, [org]);
      await owner.query(`delete from organizations where id = $1`, [org]);
    }
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

test("portal_in_message reads the three portals' real shapes", db, async () => {
  const read = async (body) => (await owner.query(`select portal, ref from portal_in_message($1)`, [body])).rows;
  assert.deepEqual(await read("https://www.bayut.com/property/details-12345678.html"), [{ portal: "bayut", ref: "12345678" }]);
  assert.deepEqual(await read("See this BAYUT.COM/property/details-7.html thanks"), [{ portal: "bayut", ref: "7" }]);
  assert.deepEqual(
    await read(
      "Hi, I found this home on Property Finder. Please check it out… https://www.propertyfinder.ae/en/plp/buy/villa-for-sale-dubai-the-valley-alana-98765"
    ),
    [{ portal: "property_finder", ref: "98765" }]
  );
  assert.deepEqual(await read("Hi, check out this property I found on Property Finder."), [
    { portal: "property_finder", ref: null },
  ]);
  assert.deepEqual(await read("https://dubizzle.com/s/DaBOTLP"), [{ portal: "dubizzle", ref: "DaBOTLP" }]);
  assert.deepEqual(await read("saw it on bayut"), [{ portal: "bayut", ref: null }]);
  assert.deepEqual(await read("Hello"), []);
  assert.deepEqual(await read(null), []);
});

test("the first inbound message is remembered once", db, async () => {
  const chat = await newChat();
  await say(chat, "Hello", { minutesAgo: 30 });
  await say(chat, "Thanks", { direction: "outbound", sender: "ai_agent", minutesAgo: 29 });
  await say(chat, "https://www.bayut.com/property/details-111.html", { minutesAgo: 10 });
  const first = (
    await owner.query(`select min(created_at) as at from messages where conversation_id = $1 and direction = 'inbound'`, [chat.id])
  ).rows[0].at;
  const row = await origin(chat);
  assert.equal(row.first_inbound_at.getTime(), first.getTime());
  assert.equal(row.origin_portal, null);
});

test("an outbound message alone does not count as them writing", db, async () => {
  const chat = await newChat();
  await say(chat, "Our new offer", { direction: "outbound", sender: "human_agent" });
  assert.equal((await origin(chat)).first_inbound_at, null);
});

test("an earlier message stored second still counts as the first", db, async () => {
  const chat = await newChat();
  await say(chat, "Hello", { minutesAgo: 0 });
  await say(chat, "https://www.bayut.com/property/details-222.html", { minutesAgo: 1 });
  const row = await origin(chat);
  assert.equal(row.origin_portal, "bayut");
  assert.equal(row.origin_portal_ref, "222");
  const earliest = (
    await owner.query(`select min(created_at) as at from messages where conversation_id = $1`, [chat.id])
  ).rows[0].at;
  assert.equal(row.first_inbound_at.getTime(), earliest.getTime());
});

test("a Bayut link names the unit and gives the customer to its agent", db, async () => {
  const listed = await unit(ORG, "SFS-555", "555", AGENT);
  const fresh = await newChat();
  await say(fresh, "https://www.bayut.com/property/details-555.html");
  const row = await origin(fresh);
  assert.equal(row.origin_unit_id, listed);
  assert.equal(row.origin_portal_ref, "555");
  const booked = (await owner.query(`select owner_employee_id from contacts where id = $1`, [fresh.contact])).rows[0];
  assert.equal(booked.owner_employee_id, AGENT);

  const alreadyOwned = await newChat({ ownerEmployee: OTHER });
  await say(alreadyOwned, "https://www.bayut.com/property/details-555.html");
  assert.equal((await origin(alreadyOwned)).origin_unit_id, listed);
  const kept = (await owner.query(`select owner_employee_id from contacts where id = $1`, [alreadyOwned.contact])).rows[0];
  assert.equal(kept.owner_employee_id, OTHER);
});

test("a listing id in another business is not this chat's unit", db, async () => {
  await unit(OTHER_ORG, "OTH-777", "777", null);
  const chat = await newChat();
  await say(chat, "https://www.bayut.com/property/details-777.html");
  const row = await origin(chat);
  assert.equal(row.origin_portal, "bayut");
  assert.equal(row.origin_unit_id, null);
});

test("the backfill fills old chats the same way and confirms chats a person answered", db, async () => {
  const listed = await unit(ORG, "SFS-888", "888", AGENT);
  const answered = await newChat({ number: STAFF_NUMBER });
  await say(answered, "https://www.bayut.com/property/details-888.html", { minutesAgo: 20 });
  await say(answered, "Hi, it is available", { direction: "outbound", sender: "human_agent", minutesAgo: 19 });
  const aiOnly = await newChat({ number: STAFF_NUMBER });
  await say(aiOnly, "Hello", { minutesAgo: 20 });
  await say(aiOnly, "Hi! How can I help?", { direction: "outbound", sender: "ai_agent", minutesAgo: 19 });

  const live = await origin(answered);
  await owner.query(
    `update conversations
        set first_inbound_at = null, origin_portal = null, origin_portal_ref = null, origin_unit_id = null, confirmed_customer_at = null
      where id = any($1)`,
    [[answered.id, aiOnly.id]]
  );
  const filled = (await owner.query(`select fill_first_inbound() as n`)).rows[0].n;
  assert.ok(filled >= 2);

  const back = await origin(answered);
  assert.equal(back.first_inbound_at.getTime(), live.first_inbound_at.getTime());
  assert.equal(back.origin_portal, "bayut");
  assert.equal(back.origin_portal_ref, "888");
  assert.equal(back.origin_unit_id, listed);
  assert.notEqual(back.confirmed_customer_at, null);
  assert.equal((await origin(aiOnly)).confirmed_customer_at, null);
  assert.notEqual((await origin(aiOnly)).first_inbound_at, null);

  assert.equal((await owner.query(`select fill_first_inbound() as n`)).rows[0].n, 0);
});

const inboxSource = async (chat) => {
  const rows = await lib.withTenant(ORG, () => lib.getConversationsForOrganization(ORG, 500, null, null, chat.id));
  return rows.find((row) => row.id === chat.id)?.source;
};

test("the inbox says a chat came from Bayut, with the unit's reference", db, async () => {
  await unit(ORG, "SFS-1023", "1023", AGENT);
  const chat = await newChat();
  await say(chat, "https://www.bayut.com/property/details-1023.html");
  assert.deepEqual(await inboxSource(chat), { kind: "bayut", detail: "SFS-1023" });
});

test("a portal chat with no matched unit says Bayut alone", db, async () => {
  const chat = await newChat();
  await say(chat, "https://www.bayut.com/property/details-424242.html");
  assert.deepEqual(await inboxSource(chat), { kind: "bayut", detail: null });
  const pf = await newChat();
  await say(pf, "Hi, check out this property I found on Property Finder.");
  assert.deepEqual(await inboxSource(pf), { kind: "property_finder", detail: null });
});
