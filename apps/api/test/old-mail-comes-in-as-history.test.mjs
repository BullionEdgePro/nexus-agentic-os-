/**
 * WHAT A CONNECTED MAILBOX BRINGS IN (24 Dec 2026)
 *
 * The owner: "make sure for all staff connected account then even old chat
 * history on their whatsapp chat will show on nexus also email fb etc."
 *
 * Old mail is history: it is filed under the person with its own time, and asks
 * nothing of anybody. Mail that was missed while a sign-in was broken is work.
 * What somebody answered in the mailbox itself is their answer, not a silence.
 * And a person's own Gmail gives up only mail with customers on file.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL. The mail
 * server is the small one in test/helpers.
 */
import { test, mock, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { ImapFlow } from "imapflow";
import { startMailServer, towards } from "./helpers/small-mail-server.mjs";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

let server;
mock.module("imapflow", { namedExports: { ImapFlow: towards(ImapFlow, () => server.port) } });

const id = (n) => `14230000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, ME] = [id(1), id(2)];
const DESK = "desk@firm.test";
const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();

let owner;
let nx;
let mail;
const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const business = { organizationId: ORG, employeeId: null };
const staff = { organizationId: ORG, employeeId: ME };

const connect = (more = {}) =>
  nx.withTenant(ORG, () =>
    nx.saveConnection({
      organizationId: ORG, employeeId: null, provider: "imap", externalId: DESK, displayName: DESK, avatarUrl: null,
      accessToken: "right", refreshToken: null, expiresAt: null, scopes: [], ...more,
    })
  );
const readDesk = (options) => mail.runImapEmailSync(business, { email: DESK, password: "right" }, options);
/** Everything this business now holds with one address, oldest first. */
const chatWith = async (address) => {
  const [chat] = await rows(
    `select c.id, c.status, c.employee_id, ct.id as contact_id, ct.display_name, ct.last_message_at, ct.email_campaigns_opted_out_at as opted_out,
            (select count(*)::int from conversation_events e where e.conversation_id = c.id) as events,
            (select count(*)::int from lead_assessments l where l.conversation_id = c.id) as scored
       from contacts ct join conversations c on c.contact_id = ct.id and c.channel = 'email'
      where ct.organization_id = $1 and lower(ct.attributes->>'email') = $2`,
    [ORG, address]
  );
  if (!chat) return null;
  const said = await rows(
    `select direction, sender_type, employee_id, body, created_at, coalesce(raw_payload ? 'history_context', false) as old from messages where conversation_id = $1 order by created_at`,
    [chat.id]
  );
  return { ...chat, said, talk: said.map((m) => `${m.direction}: ${m.body.trim()}`) };
};
const contacts = async () => (await rows(`select attributes->>'email' as email from contacts where organization_id = $1 order by 1`, [ORG])).map((r) => r.email);

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  await owner.query(`delete from organizations where id = $1`, [ORG]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone) values ($1, 'old-mail', 'Old Mail', '914230000', '814230000', 'Asia/Dubai')`,
    [ORG]
  );
  await owner.query(`insert into employees (id, organization_id, employee_code, full_name, is_active) values ($1, $2, 'OM1', 'Mail Agent', true)`, [ME, ORG]);
  process.env.DATABASE_URL = APP_URL;
  process.env.NEXUS_TOKEN_KEY ??= "a key for tests only, never one that is used";
  nx = await import("@nexus/db");
  mail = await import("../src/services/email-sync.ts");
});

beforeEach(async () => {
  if (db.skip) return;
  await owner.query(`delete from social_connections where organization_id = $1`, [ORG]);
  await owner.query(`delete from contacts where organization_id = $1`, [ORG]);
  await server?.stop();
});

after(async () => {
  if (db.skip) return;
  await server?.stop();
  await owner.query(`delete from organizations where id = $1`, [ORG]);
  await owner.end();
  await nx.getPool().end();
});

test("a mailbox connected today brings its old correspondence in, as history", db, async () => {
  server = await startMailServer({
    folders: {
      INBOX: [
        { from: '"Ada Client" <ada@client.test>', to: DESK, at: ago(60), text: "Do you have the quote?" },
        { from: "Shop <news@shop.test>", to: DESK, at: ago(50), text: "SALE", headers: { "List-Unsubscribe": "<mailto:u@shop.test>" } },
        { from: "The Boss <boss@firm.test>", to: DESK, at: ago(41), text: "Are you in on Monday?" },
      ],
      Sent: [
        { from: DESK, to: '"Ada Client" <ada@client.test>', at: ago(59), text: "Here it is." },
        { from: DESK, to: "Ben <ben@other.test>", at: ago(45), text: "Following up on our call." },
        { from: DESK, to: "boss@firm.test", at: ago(40), text: "Between us" },
        { from: DESK, to: "no-reply@bank.test", at: ago(39), text: "stop" },
        { from: DESK, to: "owner@else.test", at: ago(38), text: "Your morning report", headers: { "X-Nexus-Mail": "report" } },
        { from: DESK, to: DESK, at: ago(37), text: "note to self" },
      ],
    },
  });
  await connect();
  const result = await readDesk();
  assert.equal(result.newMessages, 3);

  const ada = await chatWith("ada@client.test");
  assert.deepEqual(ada.talk, ["inbound: Do you have the quote?", "outbound: Here it is."]);
  assert.equal(ada.display_name, "Ada Client");
  assert.equal(ada.status, "resolved", "nobody has to do anything about it");
  assert.deepEqual([ada.events, ada.scored], [0, 0], "it was not handed to anybody today, nor is it a new lead");
  assert.ok(ada.said.every((m) => m.old));
  assert.ok(Math.abs(ada.said[0].created_at - Date.parse(ago(60))) < 5000, "with its own time");
  assert.ok(Math.abs(ada.last_message_at - Date.parse(ago(59))) < 5000, "and it does not look like a customer of today");
  assert.deepEqual([ada.said[1].sender_type, ada.said[1].employee_id], ["human_agent", null], "from the business's mailbox: nobody is named");

  assert.deepEqual((await chatWith("ben@other.test")).talk, ["outbound: Following up on our call."]);
  assert.deepEqual(await contacts(), ["ada@client.test", "ben@other.test"], "no newsletter, colleague, no-reply address, report or note to self");
});

test("mail that was missed while the sign-in was broken is work, unless it was answered", db, async () => {
  server = await startMailServer({
    folders: {
      INBOX: [
        { from: "late@client.test", to: DESK, at: ago(9), text: "Is anybody there?" },
        { from: "served@client.test", to: DESK, at: ago(8), text: "Can you call me?" },
        { from: "before@client.test", to: DESK, at: ago(30), text: "Thank you, all good." },
      ],
      Sent: [{ from: DESK, to: "served@client.test", at: ago(7), text: "Just called you." }],
    },
  });
  await connect();
  await owner.query(`update social_connections set connected_at = now() - interval '60 days', last_synced_at = now() - interval '12 days' where organization_id = $1`, [ORG]);
  await readDesk();
  const late = await chatWith("late@client.test");
  assert.deepEqual([late.status, late.said.at(-1).direction, late.said[0].old, late.scored], ["open", "inbound", false, 1], "waiting for an answer, as it is");
  const served = await chatWith("served@client.test");
  assert.deepEqual([served.status, served.talk.at(-1)], ["open", "outbound: Just called you."], "answered in the mailbox itself");
  assert.equal((await chatWith("before@client.test")).status, "resolved");
});

test("a chat that is open stays open, a finished one stays finished, and a second read adds nothing", db, async () => {
  server = await startMailServer({
    folders: { INBOX: [{ from: "ada@client.test", to: DESK, at: ago(20), text: "old" }, { from: "ada@client.test", to: DESK, at: ago(0.1), text: "new question" }] },
  });
  await connect();
  await readDesk();
  assert.deepEqual([(await chatWith("ada@client.test")).status, (await chatWith("ada@client.test")).talk], ["open", ["inbound: old", "inbound: new question"]]);

  await owner.query(`update conversations set status = 'resolved' where organization_id = $1`, [ORG]);
  const fetched = server.log.length;
  assert.equal((await readDesk()).newMessages, 0);
  assert.ok(!server.log.slice(fetched).some((l) => /FETCH/.test(l)), "nothing is fetched a second time");
  assert.equal((await chatWith("ada@client.test")).status, "resolved");
  server.deliver("INBOX", { from: "ada@client.test", to: DESK, at: new Date().toISOString(), text: "one more thing" });
  assert.equal((await readDesk()).newMessages, 1);
  assert.equal((await chatWith("ada@client.test")).status, "open", "a new mail opens it, as ever");
});

test("somebody who asked not to be written to is still not written to", db, async () => {
  server = await startMailServer({ folders: { INBOX: [{ from: "tired@client.test", to: DESK, at: ago(70), subject: "unsubscribe", text: "" }] } });
  await connect();
  await readDesk();
  assert.ok((await chatWith("tired@client.test")).opted_out);
});

test("how far back it has got is kept with the mailbox, and shown", db, async () => {
  server = await startMailServer({ folders: { INBOX: Array.from({ length: 30 }, (_, i) => ({ from: `c${i}@client.test`, to: DESK, at: ago(30 - i + 5), text: `mail ${i}` })) } });
  await connect();
  await readDesk({ oldMailMs: 0, batch: 10 });
  const seen = async () => (await nx.withTenant(ORG, () => nx.listConnections(ORG, null)))[0].broughtIn;
  const part = await seen();
  assert.deepEqual([part.messages, part.done], [10, false]);
  await readDesk({ batch: 10 });
  const whole = await seen();
  assert.deepEqual([whole.messages, whole.done], [30, true]);
  assert.ok(Math.abs(Date.parse(whole.oldest) - Date.parse(ago(35))) < 5000);
});

test("another mailbox in the same place starts from its own beginning; the same one again carries on", db, async () => {
  server = await startMailServer({ folders: { INBOX: [{ from: "ada@client.test", to: DESK, at: ago(20), text: "old" }] } });
  await connect();
  await readDesk();
  await nx.withTenant(ORG, () => nx.recordSync(ORG, null, "imap", null));
  await connect(); // the same address, a new password
  const [same] = await rows(`select last_synced_at, history from social_connections where organization_id = $1`, [ORG]);
  assert.ok(same.last_synced_at && same.history.inbox.done);
  await connect({ externalId: "sales@firm.test" });
  const [other] = await rows(`select last_synced_at, history from social_connections where organization_id = $1`, [ORG]);
  assert.deepEqual([other.last_synced_at, other.history], [null, null]);
});

test("a person's own Gmail: old and sent mail only with customers on file, and in their name", db, async () => {
  await owner.query(`insert into contacts (organization_id, channel, external_id, display_name, attributes) values ($1, 'email', 'known@client.test', 'Known', '{"email":"known@client.test"}')`, [ORG]);
  const messages = [
    { id: "g1", box: "inbox", at: ago(40), from: "Known <known@client.test>", to: "me@gmail.com", text: "About the villa" },
    { id: "g2", box: "inbox", at: ago(41), from: "Dr Private <clinic@health.test>", to: "me@gmail.com", text: "Your results" },
    { id: "g3", box: "sent", at: ago(39), from: "me@gmail.com", to: "Known <known@client.test>", text: "Sent you photos" },
    { id: "g4", box: "sent", at: ago(1), from: "me@gmail.com", to: "Mum <mum@home.test>", text: "See you Friday" },
  ];
  const read = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (address) => {
    const url = new URL(String(address));
    if (url.pathname.endsWith("/profile")) return Response.json({ emailAddress: "me@gmail.com" });
    if (url.pathname.endsWith("/messages")) {
      const box = url.searchParams.get("q").startsWith("in:sent") ? "sent" : "inbox";
      return Response.json({ messages: messages.filter((m) => m.box === box).map((m) => ({ id: m.id })) });
    }
    const m = messages.find((x) => url.pathname.endsWith(x.id));
    const full = url.searchParams.get("format") === "full";
    if (full) read.push(m.id);
    return Response.json({
      id: m.id, threadId: "t", internalDate: String(Date.parse(m.at)),
      payload: { mimeType: "text/plain", headers: [{ name: "From", value: m.from }, { name: "To", value: m.to }], ...(full ? { body: { data: Buffer.from(m.text).toString("base64url") } } : {}) },
    });
  };
  try {
    await connect({ employeeId: ME, provider: "gmail", externalId: "me@gmail.com" });
    await mail.runEmailSync(staff, "key");
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(read.sort(), ["g1", "g3"], "the text of the private ones never left Gmail");
  const known = await chatWith("known@client.test");
  assert.deepEqual(known.talk, ["inbound: About the villa", "outbound: Sent you photos"]);
  assert.equal(known.said[1].employee_id, ME, "their answer, in their name");
  assert.deepEqual(await contacts(), ["known@client.test"]);
});

test("a mailbox that refuses the password says so in words, on its own row", db, async () => {
  server = await startMailServer({ folders: { INBOX: [] } });
  await connect({ accessToken: "wrong" });
  await mail.syncAllMailboxes();
  const [row] = await rows(`select last_error, last_synced_at from social_connections where organization_id = $1`, [ORG]);
  assert.match(row.last_error, /no longer accepts the saved password/);
  assert.equal(row.last_synced_at, null, "a read that failed is not a read");
});
