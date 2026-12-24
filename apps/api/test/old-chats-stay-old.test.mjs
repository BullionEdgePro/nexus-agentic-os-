/**
 * Old chats brought in from a person's phone, mailbox or Page are history, not
 * work (24 Dec 2026). On live, 70 months-old WhatsApp chats stood open because
 * the rule that reopens a finished chat fired for each old message; and a chat
 * showed its newest 50 messages with no way further back, which hid 3,813 of
 * the 8,675 stored.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `14220000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, ME] = [id(1), id(2)];
const LINE = "914220001";
const SQL = readFileSync(new URL("../../../packages/db/migrations/142-old-history-stays-history.sql", import.meta.url), "utf8");

let owner;
let nx;
const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const chat = async (conversationId) =>
  (
    await rows(
      `select status, (select count(*)::int from conversation_events e where e.conversation_id = c.id and e.kind = 'reopened') as reopened
         from conversations c where c.id = $1`,
      [conversationId]
    )
  )[0];
const old = (key, direction, at, extra = {}) => ({
  waMessageId: `wamid.old-${key}`,
  direction,
  messageType: "text",
  body: `old ${key}`,
  at,
  status: "read",
  rawPayload: { id: key, history_context: { status: "READ" } },
  ...extra,
});
const thread = (waId, messages) => nx.importHistoryThread({ organizationId: ORG, contactWaId: waId, contactName: null, onNumber: LINE, employeeId: ME, messages });

const cleanUp = () => owner.query(`delete from organizations where id = $1`, [ORG]);

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  await owner.query(SQL);
  await owner.query(SQL); // safe to re-run
  await cleanUp();
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone) values ($1, 'old-chats', 'Old Chats', '914220000', '814220000', 'Asia/Dubai')`,
    [ORG]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active, whatsapp_phone_number_id) values ($1, $2, 'OC1', 'Me Agent', true, $3)`,
    [ME, ORG, LINE]
  );
  process.env.DATABASE_URL = APP_URL;
  nx = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  await cleanUp();
  await owner.end();
  await nx.getPool().end();
});

test("a chat brought in from the phone stays finished, whoever spoke last", db, async () => {
  const { conversationId, inserted } = await thread("971500000001", [
    old("a1", "outbound", "2026-08-01T08:00:00Z"),
    old("a2", "inbound", "2026-08-01T09:00:00Z"),
  ]);
  assert.equal(inserted, 2);
  assert.deepEqual(await chat(conversationId), { status: "resolved", reopened: 0 });
});

test("Meta leaving its own marker out does not reopen it either", db, async () => {
  const { conversationId } = await thread("971500000002", [old("b1", "inbound", "2026-08-02T09:00:00Z", { rawPayload: { id: "b1" } })]);
  assert.equal((await chat(conversationId)).status, "resolved");
});

test("a new message from that customer opens it", db, async () => {
  const { conversationId, contactId } = await thread("971500000003", [old("c1", "inbound", "2026-08-03T09:00:00Z")]);
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, raw_payload) values ($1, $2, $3, 'inbound', 'contact', 'Is it still free?', '{"id":"live"}')`,
    [ORG, conversationId, contactId]
  );
  assert.deepEqual(await chat(conversationId), { status: "open", reopened: 1 });
});

test("the old chats left open on live are put right, and nothing anybody worked on is touched", db, async () => {
  const make = async (n, extra) => {
    const { conversationId, contactId } = await thread(`97150000010${n}`, [old(`d${n}`, "inbound", "2026-08-04T09:00:00Z")]);
    await owner.query(`update conversations set status = 'open' where id = $1`, [conversationId]);
    if (extra) await owner.query(extra, [ORG, conversationId, contactId].slice(0, (extra.match(/\$\d/g) ?? []).length));
    return conversationId;
  };
  const untouched = await make(1);
  const written = await make(2, `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body) values ($1, $2, $3, 'outbound', 'human_agent', 'Hello')`);
  const noted = await make(3, `insert into conversation_notes (organization_id, conversation_id, body) values ($1, $2, 'Call them')`);
  const tasked = await make(4, `insert into tasks (organization_id, conversation_id, title) values ($1, $2, 'Call them')`);
  const handed = await make(5, `insert into conversation_events (organization_id, conversation_id, kind, actor, actor_name) values ($1, $2, 'assigned', '${ME}', 'Me Agent')`);
  const claimed = await make(6, `insert into conversation_events (organization_id, conversation_id, kind, actor, actor_name) values ($1, $2, 'assigned', 'auto-assign', 'Auto-assign')`);
  await owner.query(SQL);
  assert.equal((await chat(untouched)).status, "resolved");
  assert.equal((await chat(claimed)).status, "resolved", "filed on its owner automatically is not somebody working on it");
  for (const [name, one] of Object.entries({ written, noted, tasked, handed })) assert.equal((await chat(one)).status, "open", name);
});

test("a long chat opens page by page, all the way back, missing nothing", db, async () => {
  // Twenty share one second, as an import does, so the page edge falls inside a tie.
  const messages = Array.from({ length: 130 }, (_, i) =>
    old(`e${i}`, i % 3 ? "inbound" : "outbound", new Date(Date.UTC(2026, 6, 1, 8, 0, Math.floor(i / 20))).toISOString())
  );
  const { conversationId } = await thread("971500000005", messages);
  const seen = [];
  let before = null;
  for (let page = 0; page < 10; page++) {
    const got = await nx.withTenant(ORG, () => nx.getMessagesForConversation(conversationId, 50, before));
    if (got.length === 0) break;
    const times = got.map((m) => new Date(m.createdAt).getTime());
    assert.deepEqual(times, [...times].sort((a, b) => a - b), "each page reads oldest first");
    seen.unshift(...got.map((m) => m.id));
    before = got[0].id;
  }
  assert.equal(seen.length, 130);
  assert.equal(new Set(seen).size, 130, "no message twice, none skipped");
  const [{ ids }] = await rows(`select array_agg(id) as ids from messages where conversation_id = $1`, [conversationId]);
  assert.deepEqual([...seen].sort(), [...ids].sort());
});

test("the routes say whether there is more, and a link opens a chat older than the list", db, async () => {
  const { Hono } = await import("hono");
  const { conversationsRoute } = await import("../src/routes/conversations.ts");
  const { organizationsRoute } = await import("../src/routes/organizations.ts");
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("scope", { role: "operator", adminId: null });
    await nx.withTenant(ORG, next);
  });
  app.route("/api/conversations", conversationsRoute);
  app.route("/api/organizations", organizationsRoute);
  const get = async (path) => {
    const res = await app.request(path);
    return { status: res.status, ...(await res.json()) };
  };

  const { conversationId } = await thread("971500000008", Array.from({ length: 151 }, (_, i) => old(`h${i}`, "inbound", new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString())));
  const first = await get(`/api/conversations/${conversationId}/messages`);
  assert.deepEqual([first.messages.length, first.older, Array.isArray(first.timeline)], [50, true, true]);
  const second = await get(`/api/conversations/${conversationId}/messages?before=${first.messages[0].id}`);
  assert.deepEqual([second.messages.length, second.older, second.timeline], [100, true, undefined]);
  const third = await get(`/api/conversations/${conversationId}/messages?before=${second.messages[0].id}`);
  assert.deepEqual([third.messages.length, third.older, third.messages[0].body], [1, false, "old h0"]);
  assert.equal((await get(`/api/conversations/${conversationId}/messages?before=everything`)).status, 400);

  for (let i = 0; i < 60; i++) await thread(`9715200000${String(i).padStart(2, "0")}`, [old(`i${i}`, "inbound", "2026-09-01T09:00:00Z")]);
  const listed = await get(`/api/organizations/old-chats/conversations?limit=50`);
  assert.deepEqual([listed.conversations.length, listed.more], [50, true]);
  assert.ok(!listed.conversations.some((chat) => chat.id === conversationId), "January's chat is older than these fifty");
  const linked = await get(`/api/organizations/old-chats/conversations?limit=50&with=${conversationId}`);
  assert.deepEqual([linked.conversations.at(-1).id, linked.more], [conversationId, true]);
  const all = await get(`/api/organizations/old-chats/conversations`);
  assert.equal(all.more, false);
});

test("a page asked for from another chat's message gives nothing, not everything", db, async () => {
  const one = await thread("971500000006", [old("f1", "inbound", "2026-08-06T09:00:00Z")]);
  const two = await thread("971500000007", [old("g1", "inbound", "2026-08-07T09:00:00Z")]);
  const [theirs] = await nx.withTenant(ORG, () => nx.getMessagesForConversation(two.conversationId, 50));
  assert.deepEqual(await nx.withTenant(ORG, () => nx.getMessagesForConversation(one.conversationId, 50, theirs.id)), []);
});
