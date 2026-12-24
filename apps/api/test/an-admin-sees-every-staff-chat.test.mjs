// An admin sees every staff member's chats, and where each one came from.
//
// FOUND 5 DEC 2026 (the owner: "lets the admin can monitor all the employees
// chat to their client"). The admin inbox loads a business's newest 200 chats,
// and every customer added to a business gets an empty chat. That day 2,284
// Damac owners were added to SFS for Bulk: 198 of the 200 slots went to empty
// chats, and 295 staff chats with real messages could not be seen at all. The
// staff filter, built from the loaded list, offered only two people.
//
// And the owner: "add the tab also where we can find out where is that came
// from facebook, email, whatsapp etc be smart on it". Each chat now carries
// where it came from, worked out from what Nexus already records: a Facebook
// or Instagram ad (kept from now on), a staff member's referral link, a reply
// to a campaign, a staff member's own number, or the channel itself.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "95959595-0000-4000-8000-000000000001";
const BUSINESS_NUMBER = "959001";
const ATIF = "95959595-0000-4000-8000-0000000000e1";
const POOJA = "95959595-0000-4000-8000-0000000000e2";
const ATIF_NUMBER = "959011";
const person = (n) => `95959595-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

let owner;
let dbTurn;
let lib;
const chat = {};

/** A customer and their chat; `messages` 0 leaves it empty, as an import does. */
async function customer(key, n, { channel = "whatsapp", employee = null, number = null, messages = 1, minutesAgo = 30 } = {}) {
  await owner.query(`insert into contacts (id, organization_id, wa_id, channel, display_name) values ($1, $2, $3, $4, $5)`, [
    person(n),
    ORG,
    `9715959000${String(n).padStart(2, "0")}`,
    channel,
    `Customer ${n}`,
  ]);
  const id = (
    await owner.query(
      `insert into conversations (organization_id, contact_id, channel, employee_id, phone_number_id)
       values ($1, $2, $3, $4, $5) returning id`,
      [ORG, person(n), channel, employee, number]
    )
  ).rows[0].id;
  for (let m = 0; m < messages; m++) {
    await owner.query(
      `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
       values ($1, $2, $3, 'inbound', 'contact', 'Hello', now() - make_interval(mins => $4))`,
      [ORG, id, person(n), minutesAgo - m]
    );
  }
  chat[key] = id;
  return id;
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, is_number_owner)
     values ($1, 'monitor-org', 'Monitor Homes', $2, '859001', 'Asia/Dubai', true)`,
    [ORG, BUSINESS_NUMBER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active, whatsapp_phone_number_id)
     values ($1, $3, 'MON1', 'Atif Ali', true, $4), ($2, $3, 'MON2', 'Pooja', true, null)`,
    [ATIF, POOJA, ORG, ATIF_NUMBER]
  );

  await customer("atifs", 1, { employee: ATIF, number: ATIF_NUMBER, minutesAgo: 300 });
  await customer("poojas", 2, { employee: POOJA, minutesAgo: 200 });
  for (let n = 3; n <= 6; n++) await customer(`empty${n}`, n, { messages: 0 }); // the import: newest, empty
  await customer("facebook", 7, { channel: "facebook", minutesAgo: 100 });
  await customer("plain", 8, { minutesAgo: 90 });
  await customer("linked", 9, { employee: POOJA, minutesAgo: 80 });
  await owner.query(`update conversations set referred_by_employee_id = $1, referred_at = now() where id = $2`, [POOJA, chat.linked]);
  await customer("ad", 10, { minutesAgo: 70 });
  await owner.query(
    `update conversations set ad_referral = '{"source_type":"ad","headline":"Damac Lagoons from AED 1.5M","source_url":"https://fb.me/abc"}'::jsonb
      where id = $1`,
    [chat.ad]
  );

  // A campaign sent an hour ago: customer 11 replied after it, customer 12 had
  // written first (the campaign did not bring them).
  const template = (
    await owner.query(
      `insert into message_templates (organization_id, meta_template_name, language, status, is_approved, body_param_count)
       values ($1, 'damac_lagoons_launch', 'en', 'APPROVED', true, 0) returning id`,
      [ORG]
    )
  ).rows[0].id;
  const campaign = (
    await owner.query(
      `insert into broadcasts (organization_id, template_id, status, from_phone_number_id, audience_filter)
       values ($1, $2, 'completed', $3, '{"scope":"admin-bulk"}') returning id`,
      [ORG, template, ATIF_NUMBER]
    )
  ).rows[0].id;
  await customer("replied", 11, { number: ATIF_NUMBER, minutesAgo: 20 });
  await customer("wroteFirst", 12, { minutesAgo: 600 });
  for (const n of [11, 12]) {
    await owner.query(
      `insert into broadcast_recipients (broadcast_id, contact_id, status, sent_at) values ($1, $2, 'sent', now() - interval '1 hour')`,
      [campaign, person(n)]
    );
  }

  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from broadcast_recipients where contact_id in (select id from contacts where organization_id = $1)`, [ORG]);
    await owner.query(`delete from broadcasts where organization_id = $1`, [ORG]);
    await owner.query(`delete from message_templates where organization_id = $1`, [ORG]);
    await owner.query(`delete from messages where organization_id = $1`, [ORG]);
    await owner.query(`delete from conversations where organization_id = $1`, [ORG]);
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

const list = (opts = {}) =>
  lib.withTenant(ORG, () =>
    lib.getConversationsForOrganization(ORG, opts.limit ?? 500, null, opts.viewer ?? null, opts.include ?? null)
  );

test("an admin sees every staff member's chats; empty chats from an import do not crowd them out", db, async () => {
  const ids = (await list({ limit: 4 })).map((c) => c.id);
  // The four newest by date are the empty imported chats; they are left out,
  // so the four newest chats with something in them are what fill the page.
  for (const n of [3, 4, 5, 6]) assert.ok(!ids.includes(chat[`empty${n}`]), `empty chat ${n} left out`);
  assert.equal(ids.length, 4);
  const all = (await list()).map((c) => c.id);
  assert.ok(all.includes(chat.atifs) && all.includes(chat.poojas), "both staff members' chats are there");
});

test("an empty chat asked for by id is still there, so a link to a new customer's chat opens", db, async () => {
  const ids = (await list({ include: chat.empty3 })).map((c) => c.id);
  assert.ok(ids.includes(chat.empty3));
  assert.ok(!ids.includes(chat.empty4));
});

test("a staff member still sees only their own chats", db, async () => {
  const ids = (await list({ viewer: POOJA, include: chat.atifs })).map((c) => c.id);
  assert.deepEqual(new Set(ids), new Set([chat.poojas, chat.linked]));
});

test("each chat says where it came from", db, async () => {
  const by = Object.fromEntries((await list()).map((c) => [c.id, c.source]));
  assert.deepEqual(by[chat.ad], { kind: "ad", detail: "Damac Lagoons from AED 1.5M" });
  assert.deepEqual(by[chat.linked], { kind: "staff_link", detail: "Pooja" });
  assert.deepEqual(by[chat.replied], { kind: "campaign", detail: "damac_lagoons_launch" });
  assert.deepEqual(by[chat.atifs], { kind: "staff_number", detail: "Atif Ali" });
  assert.deepEqual(by[chat.facebook], { kind: "facebook", detail: null });
  assert.deepEqual(by[chat.plain], { kind: "whatsapp", detail: null });
  assert.deepEqual(by[chat.wroteFirst], { kind: "whatsapp", detail: null }, "a campaign sent after they wrote did not bring them");
});

test("an ad is remembered once: the first ad that brought them, never overwritten", db, async () => {
  await lib.withTenant(ORG, () =>
    lib.recordAdReferral(chat.plain, { source_type: "ad", headline: "First ad", source_url: "https://fb.me/1", body: "x".repeat(5000) })
  );
  await lib.withTenant(ORG, () => lib.recordAdReferral(chat.plain, { source_type: "ad", headline: "Second ad" }));
  const row = (await owner.query(`select ad_referral from conversations where id = $1`, [chat.plain])).rows[0].ad_referral;
  assert.equal(row.headline, "First ad");
  assert.equal(row.body, undefined, "only the fields the inbox shows are kept");
  const by = Object.fromEntries((await list()).map((c) => [c.id, c.source]));
  assert.deepEqual(by[chat.plain], { kind: "ad", detail: "First ad" });
});

test("the inbox route passes the chat a link asks for, and loads 500", () => {
  const orgs = readFileSync(new URL("../src/routes/organizations.ts", import.meta.url), "utf8");
  const handler = orgs.slice(orgs.indexOf('organizationsRoute.get("/:slug/conversations"'));
  const body = handler.slice(0, handler.indexOf("\n});"));
  assert.match(body, /c\.req\.query\("with"\)/);
  // 500 unless the page asks for more (24 Dec 2026); one extra row says whether there are others.
  assert.match(body, /getConversationsForOrganization\(organization\.id, limit \+ 1, reader, viewer, include\)/);
  assert.match(body, /Math\.min\(Math\.max\(wanted, 50\), 5000\) : 500;/);
});

test("an inbound WhatsApp message's ad referral is kept on its chat, on a business line and a staff member's own", () => {
  const processor = readFileSync(new URL("../src/queue/processor.ts", import.meta.url), "utf8");
  assert.match(processor, /recordAdReferral\(conversationId, message\.referral/);
  // Review fix: a staff member's own line (SFS's main number is one) returns
  // before the business path, so the ad was never kept there.
  const staff = processor.slice(processor.indexOf("async function handleStaffNumberMessage("));
  const body = staff.slice(0, staff.indexOf("\n}\n"));
  assert.match(body, /withTenant\(employee\.organizationId, \(\) => isolated\(\(\) => recordAdReferral\(result\.conversationId, message\.referral\)\)\)/);
});

test("a malformed link id is ignored rather than breaking the list", () => {
  const orgs = readFileSync(new URL("../src/routes/organizations.ts", import.meta.url), "utf8");
  assert.ok(
    orgs.includes("/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i"),
    "the strict 8-4-4-4-12 shape, so 36 dashes never reach ::uuid"
  );
});

test("migration 116 waits at most 5 seconds for its lock, and brings in past ads", () => {
  const sql = readFileSync(new URL("../../../packages/db/migrations/116-where-a-chat-came-from.sql", import.meta.url), "utf8");
  assert.match(sql, /begin;[\s\S]*set local lock_timeout = '5s';[\s\S]*alter table conversations add column if not exists ad_referral jsonb;[\s\S]*commit;/);
  assert.match(sql, /raw_payload -> 'referral'/, "past ad chats are filled from the messages Nexus kept");
});

test("a staff member's customer who has not written yet is still listed, after every real chat; an unassigned import is not", db, async () => {
  await customer("pendingMine", 21, { employee: POOJA, messages: 0 });
  await customer("pendingNobody", 22, { messages: 0 });
  try {
    const rows = await list({ viewer: POOJA });
    const ids = rows.map((c) => c.id);
    assert.ok(ids.includes(chat.pendingMine), "her customer is there, so she can send the first message");
    assert.equal(ids.at(-1), chat.pendingMine, "after every chat with something in it");
    const admin = (await list()).map((c) => c.id);
    assert.ok(admin.includes(chat.pendingMine));
    assert.ok(!admin.includes(chat.pendingNobody), "an unassigned empty chat (an import) stays out");
  } finally {
    await owner.query(`delete from conversations where id in ($1, $2)`, [chat.pendingMine, chat.pendingNobody]);
    await owner.query(`delete from contacts where id in ($1, $2)`, [person(21), person(22)]);
  }
});

test("a campaign claims a chat only on its own channel and within 30 days before they wrote", db, async () => {
  // Customer 23 was sent the WhatsApp campaign 40 days before writing: too old.
  await customer("stale", 23, { minutesAgo: 10 });
  const campaign = (await owner.query(`select id from broadcasts where organization_id = $1 limit 1`, [ORG])).rows[0].id;
  await owner.query(
    `insert into broadcast_recipients (broadcast_id, contact_id, status, sent_at) values ($1, $2, 'sent', now() - interval '40 days')`,
    [campaign, person(23)]
  );
  // Customer 11 (who replied an hour after the WhatsApp campaign) writes by email too.
  const email = (
    await owner.query(
      `insert into conversations (organization_id, contact_id, channel) values ($1, $2, 'email') returning id`,
      [ORG, person(11)]
    )
  ).rows[0].id;
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body)
     values ($1, $2, $3, 'inbound', 'contact', 'About the launch')`,
    [ORG, email, person(11)]
  );
  try {
    const by = Object.fromEntries((await list()).map((c) => [c.id, c.source]));
    assert.equal(by[chat.stale].kind, "whatsapp", "a campaign from 40 days before does not claim them");
    assert.equal(by[email].kind, "email", "a WhatsApp campaign does not claim their email chat");
    assert.equal(by[chat.replied].kind, "campaign", "the reply on WhatsApp still counts");
  } finally {
    await owner.query(`delete from messages where conversation_id = $1`, [email]);
    await owner.query(`delete from conversations where id = $1`, [email]);
  }
});
