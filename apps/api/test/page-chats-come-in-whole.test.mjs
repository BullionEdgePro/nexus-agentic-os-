/**
 * Facebook and Instagram chats, whole (24 Dec 2026). The webhook brings only
 * what a customer writes, only from the day of connecting, and only when it is
 * text: old chats, a photo, and every reply typed in Messenger or Instagram
 * itself were missing. The chats are read now, as Meta lists them (its newest 20
 * messages of each).
 *
 * Real database, Meta stood in for: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL.
 */
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
process.env.NEXUS_TOKEN_KEY ??= "a key for tests only, never one that is used";

const ORG = "14250000-0000-4000-8000-000000000001";
const PAGE = "914250001";
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
let owner;
let nx;
let pages;
const rows = async (sql, params) => (await owner.query(sql, params)).rows;

// Meta: its chats, newest first, two to a page.
let chats;
let asked;
let refuse;
const said = (id, from, days, text, extra = {}) => ({ id, created_time: ago(days), from: { id: from }, message: text, ...extra });
const chat = (who, name, messages) => ({
  id: `t_${who}`,
  updated_time: messages[0].created_time,
  participants: { data: [{ id: who, ...name }, { id: PAGE, name: "The Page" }] },
  messages: { data: messages },
});
globalThis.fetch = async (url) => {
  const u = new URL(url);
  asked.push(u.searchParams.get("after") ?? "top");
  if (refuse) return Response.json({ error: refuse }, { status: 400 });
  const start = Number(u.searchParams.get("after") ?? 0);
  const data = [...chats].sort((a, b) => b.updated_time.localeCompare(a.updated_time)).slice(start, start + 2);
  return Response.json({ data, paging: start + 2 < chats.length ? { cursors: { after: String(start + 2) }, next: "more" } : {} });
};

const connect = (provider = "facebook") =>
  nx.withTenant(ORG, () =>
    nx.saveConnection({ organizationId: ORG, employeeId: null, provider, externalId: PAGE, displayName: "The Page", avatarUrl: null, accessToken: "page-key", refreshToken: null, expiresAt: null, scopes: [] })
  );
const inNexus = async (who) => {
  const [c] = await rows(
    `select c.id, c.status, c.channel, ct.display_name, ct.last_message_at from conversations c join contacts ct on ct.id = c.contact_id
      where c.organization_id = $1 and ct.external_id = $2`,
    [ORG, who]
  );
  if (!c) return null;
  const messages = await rows(
    `select direction, sender_type, employee_id, body, created_at, coalesce(raw_payload ? 'history_context', false) as old from messages where conversation_id = $1 order by created_at`,
    [c.id]
  );
  return { ...c, messages, talk: messages.map((m) => `${m.direction}: ${m.body}`) };
};
const connection = async () => (await rows(`select last_error, last_synced_at, history from social_connections where organization_id = $1`, [ORG]))[0];

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  await owner.query(`delete from organizations where id = $1`, [ORG]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone) values ($1, 'page-chats', 'Page Chats', '914250000', '814250000', 'Asia/Dubai')`,
    [ORG]
  );
  process.env.DATABASE_URL = APP_URL;
  nx = await import("@nexus/db");
  pages = await import("../src/services/page-chats.ts");
});
beforeEach(async () => {
  if (db.skip) return;
  [chats, asked, refuse] = [[], [], null];
  await owner.query(`delete from social_connections where organization_id = $1`, [ORG]);
  await owner.query(`delete from contacts where organization_id = $1`, [ORG]);
});
after(async () => {
  if (db.skip) return;
  await owner.query(`delete from organizations where id = $1`, [ORG]);
  await owner.end();
  await nx.getPool().end();
});

test("old chats come in finished, both sides, with their own time and the customer's name", db, async () => {
  chats = [
    chat("cust-1", { name: "Ada Client" }, [said("m2", PAGE, 100, "Yes, 3 left."), said("m1", "cust-1", 101, "Is it in stock?")]),
    chat("cust-2", { name: "Ben" }, [said("m3", "cust-2", 150, "Hi")]),
    chat("cust-3", { name: "Cy" }, [said("m4", "cust-3", 170, "Hello")]),
  ];
  await connect();
  assert.equal((await pages.syncPageChats()).newMessages, 4);
  const ada = await inNexus("cust-1");
  assert.deepEqual(ada.talk, ["inbound: Is it in stock?", "outbound: Yes, 3 left."]);
  assert.deepEqual([ada.status, ada.channel, ada.display_name], ["resolved", "facebook", "Ada Client"]);
  assert.ok(ada.messages.every((m) => m.old));
  assert.deepEqual([ada.messages[1].sender_type, ada.messages[1].employee_id], ["human_agent", null], "typed in Messenger: Meta does not say by whom");
  assert.ok(Math.abs(ada.last_message_at - Date.parse(ago(100))) < 5000, "not a customer of today");
  assert.ok(await inNexus("cust-3"), "the second page of chats too");
  const c = await connection();
  assert.equal(c.last_error, null);
  assert.deepEqual([c.history.done, c.history.brought.messages, c.history.brought.oldest.slice(0, 10)], [true, 4, ago(170).slice(0, 10)]);
});

test("after that, only what changed: a missed message is work, a reply typed in the app answers it, a photo is not nothing", db, async () => {
  chats = [1, 2, 3, 4, 5].map((n) => chat(`old-${n}`, { name: `Old ${n}` }, [said(`o${n}`, `old-${n}`, 20 + n, "old")]));
  await connect();
  await pages.syncPageChats();
  asked.length = 0;
  chats.push(
    chat("new-1", { name: "New" }, [said("n1", "new-1", 0.02, "", { attachments: { data: [{ mime_type: "image/jpeg", image_data: { url: "x" } }] } })]),
    chat("old-1", { name: "Old 1" }, [said("n3", PAGE, 0.01, "Call me on this number"), said("n2", "old-1", 0.03, "Still there?"), said("o1", "old-1", 21, "old")])
  );
  chats = chats.filter((c, i) => !(c.id === "t_old-1" && i === 0));
  assert.equal((await pages.syncPageChats()).newMessages, 3);
  assert.deepEqual(asked, ["top", "2"], "stops at the first chat that has not changed");
  const fresh = await inNexus("new-1");
  assert.deepEqual([fresh.status, fresh.messages[0].old], ["open", false]);
  assert.match(fresh.messages[0].body, /Photo/);
  const back = await inNexus("old-1");
  assert.deepEqual([back.status, back.talk.at(-1)], ["open", "outbound: Call me on this number"]);
  asked.length = 0;
  assert.equal((await pages.syncPageChats()).newMessages, 0);
  assert.deepEqual(asked, ["top"]);
});

test("what the webhook and Nexus already stored is not stored twice; a name on file stays", db, async () => {
  await connect("instagram");
  const { contactId } = await nx.findOrCreateContactByExternalId({ organizationId: ORG, channel: "instagram", externalId: "ig-1", displayName: "Typed By Staff" });
  await nx.withTenant(ORG, async () => {
    const conversationId = await nx.findOrCreateSocialConversation(ORG, contactId, "instagram");
    await nx.insertSocialMessage({ organizationId: ORG, conversationId, contactId, body: "Hi", socialMessageId: "i1", receivedAtMs: Date.now() - 60_000 });
    await nx.insertOutboundMessage({ organizationId: ORG, conversationId, contactId, senderType: "human_agent", body: "Hello", socialMessageId: "i2" });
  });
  chats = [chat("ig-1", { username: "ada.ig" }, [said("i2", PAGE, 0, "Hello"), said("i1", "ig-1", 0.001, "Hi")])];
  assert.equal((await pages.syncPageChats()).newMessages, 0);
  const c = await inNexus("ig-1");
  assert.deepEqual([c.talk.length, c.display_name, c.channel], [2, "Typed By Staff", "instagram"]);
});

test("a reply sent from Nexus that the reading saw first stays one message, and is that person's", db, async () => {
  chats = [chat("cust-9", { name: "Nine" }, [said("r1", PAGE, 0, "On our way"), said("r0", "cust-9", 0.01, "Where are you?")])];
  await connect();
  await pages.syncPageChats();
  const c = await inNexus("cust-9");
  const [{ contact_id }] = await rows(`select contact_id from conversations where id = $1`, [c.id]);
  await nx.withTenant(ORG, () =>
    nx.insertOutboundMessage({ organizationId: ORG, conversationId: c.id, contactId: contact_id, senderType: "human_agent", senderId: "somebody", body: "On our way", socialMessageId: "r1" })
  );
  assert.equal((await inNexus("cust-9")).talk.length, 2);
  assert.equal((await rows(`select sender_id from messages where social_message_id = 'r1'`))[0].sender_id, "somebody");
});

test("a first reading that was cut short goes on, and starts again when Meta lost the place", db, async () => {
  chats = [1, 2, 3, 4].map((n) => chat(`c-${n}`, { name: `C${n}` }, [said(`c${n}`, `c-${n}`, 20 + n, "old")]));
  await connect();
  const cut = (history) => owner.query(`update social_connections set history = $2 where organization_id = $1`, [ORG, JSON.stringify(history)]);
  const top = { liveSince: ago(3), readTo: chats[0].updated_time, done: false };
  await cut({ ...top, resume: "2" });
  await pages.syncPageChats();
  assert.deepEqual([asked, Boolean(await inNexus("c-4")), Boolean(await inNexus("c-2")), (await connection()).history.done], [["top", "2"], true, false, true]);
  await cut({ ...top, resume: "2" });
  const real = globalThis.fetch;
  globalThis.fetch = (url) => (String(url).includes("after=") ? Promise.resolve(Response.json({ error: { code: 100, message: "Invalid cursor" } }, { status: 400 })) : real(url));
  assert.equal((await pages.syncPageChats()).failed, 1);
  globalThis.fetch = real;
  await pages.syncPageChats();
  assert.ok(await inNexus("c-2"));
  assert.equal((await connection()).history.done, true);
});

test("Meta refusing is said in words on the connection, and nothing is marked as read", db, async () => {
  await connect();
  refuse = { code: 190, message: "Error validating access token" };
  assert.equal((await pages.syncPageChats()).failed, 1);
  assert.match((await connection()).last_error, /Facebook no longer accepts.*Connect it again/);
  refuse = { code: 200, message: "Requires pages_messaging" };
  await pages.syncPageChats();
  assert.match((await connection()).last_error, /does not let Nexus read/);
  assert.deepEqual([(await connection()).history, (await connection()).last_synced_at], [null, null]);
  refuse = null;
  await pages.syncPageChats();
  assert.equal((await connection()).last_error, null);
});
