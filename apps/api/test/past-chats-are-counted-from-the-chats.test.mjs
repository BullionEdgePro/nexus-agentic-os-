/**
 * "Your past chats are in: 173 chats" was not true (24 Dec 2026). WhatsApp sends
 * one chat in several pieces and the running total counted it once for each; 93
 * were really there. And the note of it lasts 60 days, after which the card said
 * nothing had been imported, above an inbox full of it. The chats themselves are
 * counted now.
 *
 * The same day one person's number had stood for six days with a key WhatsApp no
 * longer took, and no screen said so. Every line is asked about once an hour,
 * and what WhatsApp answers is on that person's own connection.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL.
 */
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
process.env.META_ACCESS_TOKEN = "platform-key";
process.env.NEXUS_TOKEN_KEY ??= Buffer.alloc(32, 7).toString("base64");

const id = (n) => `14240000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, ME, GONE] = [id(1), id(2), id(3)];
const [LINE, OTHER_LINE] = ["914240001", "914240002"];

// The note of how an import went is kept in Redis, which a test has not got.
let kept = null;
const queue = await import("../src/queue/queue.ts");
mock.module(new URL("../src/queue/queue.ts", import.meta.url).href, {
  namedExports: { ...queue, getRedisConnection: () => ({ get: async () => (kept ? JSON.stringify(kept) : null) }) },
});

let owner;
let nx;
let lib;
let checks;
let ask;
const rows = async (sql, params) => (await owner.query(sql, params)).rows;
const connection = async (line) =>
  (await rows(`select last_error, last_synced_at from social_connections where provider = 'whatsapp' and external_id = $1`, [line]))[0];

// Meta: which keys it takes. Nothing leaves this computer.
const keys = { "own-key": true, "platform-key": true, "gone-key": true };
const asked = [];
globalThis.fetch = async (url, init) => {
  const key = init.headers.Authorization.replace("Bearer ", "");
  asked.push(`${key} ${String(url).match(/v[\d.]+\/([^?]+)/)[1]}`);
  if (!keys[key]) return Response.json({ error: { code: 190, message: "Error validating access token: Session has expired" } }, { status: 401 });
  return Response.json({ health_status: { can_send_message: "AVAILABLE", entities: [] } });
};

const cleanUp = () => owner.query(`delete from organizations where id = $1`, [ORG]);
before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  await cleanUp();
  await owner.query(`insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone) values ($1, 'past-chats', 'Past Chats', '914240000', '814240000', 'Asia/Dubai')`, [ORG]);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active, whatsapp_phone_number_id) values
      ($1, $3, 'PC1', 'Me Agent', true, $4), ($2, $3, 'PC2', 'Gone Agent', false, $5)`,
    [ME, GONE, ORG, LINE, OTHER_LINE]
  );
  process.env.DATABASE_URL = APP_URL;
  nx = await import("@nexus/db");
  lib = await import("../src/lib/whatsapp-history.ts");
  checks = await import("../src/services/line-checks.ts");
  const { Hono } = await import("hono");
  const { connectionsRoute } = await import("../src/routes/connections.ts");
  const { employeesRoute } = await import("../src/routes/employees.ts");
  ask = async (scope, path) => {
    const app = new Hono();
    app.use("*", async (c, next) => (c.set("scope", scope), next()));
    app.route("/connections", connectionsRoute);
    app.route("/organizations", employeesRoute);
    const answer = await app.request(path);
    return { status: answer.status, body: await answer.json() };
  };
  for (const [employeeId, externalId, accessToken] of [[ME, LINE, "own-key"], [GONE, OTHER_LINE, "gone-key"]]) {
    await nx.withTenant(ORG, () =>
      nx.saveConnection({ organizationId: ORG, employeeId, provider: "whatsapp", externalId, displayName: externalId, avatarUrl: null, accessToken, refreshToken: null, expiresAt: null, scopes: [] })
    );
  }
});
after(async () => {
  if (db.skip) return;
  await cleanUp();
  await owner.end();
  await nx.getPool().end();
});

const thread = async (waId, at, onNumber = LINE) => {
  const { conversationId } = await nx.importHistoryThread({
    organizationId: ORG, contactWaId: waId, contactName: null, onNumber, employeeId: ME,
    messages: at.map((time) => ({ waMessageId: `wamid.${waId}-${time}`, direction: "inbound", messageType: "text", body: "old", at: time, status: "read", rawPayload: null })),
  });
  await nx.withTenant(ORG, () => nx.setConversationPhoneNumber(conversationId, onNumber));
  return conversationId;
};

test("a chat that comes in two pieces is one chat; today's messages are not old ones", db, async () => {
  const first = await thread("971500000001", ["2026-08-02T08:00:00Z", "2026-08-02T09:00:00Z"]);
  assert.equal(await thread("971500000001", ["2026-07-30T08:00:00Z"]), first);
  await thread("971500000002", ["2026-09-01T08:00:00Z"]);
  await thread("971500000003", ["2026-10-01T08:00:00Z"], OTHER_LINE);
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, raw_payload)
     select organization_id, id, contact_id, 'inbound', 'contact', 'today', '{"id":"live"}' from conversations where id = $1`,
    [first]
  );
  const held = await nx.withTenant(ORG, () => nx.pastChatsByNumber(ORG));
  assert.deepEqual(held.get(LINE), { messages: 4, chats: 2, oldest: "2026-07-30T08:00:00.000Z" });
  assert.deepEqual(held.get(OTHER_LINE), { messages: 1, chats: 1, oldest: "2026-10-01T08:00:00.000Z" });
});

const NOW = new Date("2026-12-24T12:00:00Z");
const note = (over) => ({ state: "done", requestedAt: "2026-12-01T00:00:00Z", progress: 100, imported: 900, chats: 173, error: null, updatedAt: "2026-12-01T00:10:00Z", ...over });

test("the note says how the import went, the chats say how many", () => {
  const held = { messages: 4, chats: 2, oldest: "2026-07-30T08:00:00.000Z" };
  assert.deepEqual(lib.pastChats(note(), held, NOW), { ...note(), imported: 4, chats: 2, oldest: held.oldest, stalled: false });
  const nothing = lib.pastChats(note({ state: "refused", error: "135000: Generic user error" }), undefined, NOW);
  assert.deepEqual([nothing.state, nothing.imported, nothing.chats, nothing.oldest], ["refused", 0, 0, null]);
});

test("the chats outlive the note of them", () => {
  const known = lib.pastChats(null, { messages: 4, chats: 2, oldest: "2026-07-30T08:00:00.000Z" }, NOW);
  assert.deepEqual([known.state, known.imported, known.chats], ["done", 4, 2]);
  assert.equal(lib.pastChats(null, undefined, NOW), null, "and nothing is nothing");
});

test("an import that went quiet for a day is not still on its way", () => {
  const state = (over) => lib.pastChats(note(over), undefined, NOW).stalled;
  assert.equal(state({ state: "requested", updatedAt: "2026-12-24T11:00:00Z" }), false);
  assert.equal(state({ state: "requested", updatedAt: "2026-12-23T11:00:00Z" }), true);
  assert.equal(state({ state: "importing", progress: 60, updatedAt: "2026-12-23T11:00:00Z" }), true);
  assert.equal(state({ state: "done", updatedAt: "2026-12-01T11:00:00Z" }), false);
});

test("a key WhatsApp no longer takes is on that person's connection, and gone when it works again", db, async () => {
  keys["own-key"] = false;
  await checks.checkLines();
  assert.match((await connection(LINE)).last_error, /connect.*again/i);
  assert.equal((await connection(LINE)).last_synced_at, null, "it has not worked, so nothing says it has");
  keys["own-key"] = true;
  await checks.checkLines();
  const after = await connection(LINE);
  assert.equal(after.last_error, null);
  assert.ok(Date.now() - after.last_synced_at < 60_000);
});

test("a line that answered is left alone for an hour; one that did not is asked again; somebody who left is not asked about", db, async () => {
  asked.length = 0;
  await checks.checkLines();
  assert.deepEqual(asked, []);
  await owner.query(`update social_connections set last_synced_at = now() - interval '61 minutes' where external_id = $1`, [LINE]);
  await checks.checkLines();
  assert.deepEqual(asked, [`own-key ${LINE}`]);
  asked.length = 0;
  await owner.query(`update social_connections set last_error = 'x' where external_id = $1`, [LINE]);
  await checks.checkLines();
  assert.deepEqual(asked, [`own-key ${LINE}`]);
});

test("WhatsApp not answering says nothing about the key", db, async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("fetch failed"); };
  await owner.query(`update social_connections set last_synced_at = null, last_error = null where external_id = $1`, [LINE]);
  await checks.checkLines();
  globalThis.fetch = real;
  assert.deepEqual(await connection(LINE), { last_error: null, last_synced_at: null });
});

test("a send that meets a dead key says so there and then", db, async () => {
  const { sendWhatsAppText } = await import("../src/lib/whatsapp-client.ts");
  keys["own-key"] = false;
  await sendWhatsAppText(LINE, "971500000001", "Hello");
  assert.match((await connection(LINE)).last_error, /connect.*again/i);
  keys["own-key"] = true;
});

const STAFF = { sub: "s", role: "employee", employeeId: ME, organizationId: ORG, organizationSlug: "past-chats" };

test("the person's own card: the chats that are here, with the note and without it", db, async () => {
  kept = note({ imported: 900 });
  assert.deepEqual((({ state, imported, chats }) => [state, imported, chats])((await ask(STAFF, "/connections/whatsapp/history")).body.status), ["done", 4, 2]);
  kept = null;
  const status = (await ask(STAFF, "/connections/whatsapp/history")).body.status;
  assert.deepEqual([status.state, status.imported, status.chats, status.oldest], ["done", 4, 2, "2026-07-30T08:00:00.000Z"]);
});

test("the admin's list of everybody's WhatsApp: the same chats, and a key that has gone", db, async () => {
  keys["own-key"] = false;
  const { status, body } = await ask({ sub: "a", role: "operator" }, "/organizations/past-chats/whatsapp-setup");
  keys["own-key"] = true;
  assert.equal(status, 200);
  assert.equal(body.people.length, 1);
  assert.deepEqual([body.people[0].history.imported, body.people[0].history.chats], [4, 2]);
  assert.match(body.people[0].lineProblem, /connect.*again/i);
  assert.equal(body.people[0].canSend, "AVAILABLE", "the platform's key answered for it");
  assert.equal((await ask(STAFF, "/organizations/past-chats/whatsapp-setup")).status, 403);
});
