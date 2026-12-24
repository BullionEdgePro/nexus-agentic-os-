/**
 * "Check the synchronization is working, make sure for all staff connected
 * account" (the owner, 24 Dec 2026): one board says it for every account, and
 * only the admin account can read it, or anything else of Staff activity.
 * Spec: docs/superpowers/specs/2026-12-24-staff-activity-design.md
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL.
 */
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
process.env.META_ACCESS_TOKEN = "platform-key";
process.env.NEXUS_TOKEN_KEY ??= Buffer.alloc(32, 7).toString("base64");

const id = (n) => `14270000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, PIA, NED, LEFT] = [1, 11, 12, 13].map(id);
const [LINE, OLD_LINE] = ["914270001", "914270002"];
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();

const queue = await import("../src/queue/queue.ts");
mock.module(new URL("../src/queue/queue.ts", import.meta.url).href, {
  namedExports: { ...queue, getRedisConnection: () => ({ get: async () => null }) },
});
let health = { can_send_message: "AVAILABLE", entities: [] };
globalThis.fetch = async () => Response.json({ health_status: health });

let owner;
let nx;
let ask;
before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  await owner.query(`delete from organizations where id = $1`, [ORG]);
  await owner.query(`insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone) values ($1, 'one-board', 'One Board', '914270000', '814270000', 'Asia/Dubai')`, [ORG]);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active, whatsapp_phone_number_id, whatsapp_number) values
      ($1, $4, 'OB1', 'Pia', true, $5, '+971 50 111 1111'), ($2, $4, 'OB2', 'Ned', true, null, null), ($3, $4, 'OB3', 'Lee', false, $6, null)`,
    [PIA, NED, LEFT, ORG, LINE, OLD_LINE]
  );
  process.env.DATABASE_URL = APP_URL;
  nx = await import("@nexus/db");
  const connect = (employeeId, provider, externalId, displayName) =>
    nx.withTenant(ORG, () => nx.saveConnection({ organizationId: ORG, employeeId, provider, externalId, displayName, avatarUrl: null, accessToken: "k", refreshToken: null, expiresAt: null, scopes: [] }));
  await connect(PIA, "whatsapp", LINE, "Pia's line");
  await connect(LEFT, "whatsapp", OLD_LINE, "Lee's line");
  await connect(null, "imap", "info@one.test", "info@one.test");
  await owner.query(`update social_connections set last_error = 'The mailbox no longer takes the saved password.', history = '{"brought": {"messages": 7, "oldest": "2026-08-01T00:00:00.000Z"}, "done": true}' where provider = 'imap' and organization_id = $1`, [ORG]);
  const chat = (n, channel, line) =>
    owner.query(`insert into contacts (id, organization_id, channel, wa_id, external_id) values ($1, $2, $3, $4, $5)`, [id(n), ORG, channel, channel === "whatsapp" ? `9715000${n}` : null, channel === "whatsapp" ? null : `x${n}`])
      .then(() => owner.query(`insert into conversations (id, organization_id, contact_id, channel, status, phone_number_id, employee_id) values ($1, $2, $1, $3, 'open', $4, $5)`, [id(n), ORG, channel, line, channel === "whatsapp" ? PIA : null]));
  await chat(101, "whatsapp", LINE);
  await chat(102, "email", null);
  const say = (chatN, direction, at, old = false) =>
    owner.query(
      `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, employee_id, message_type, body, status, created_at, raw_payload) values ($1, $2, $2, $3, $4, $5, 'text', 'x', 'sent', $6, $7)`,
      [ORG, id(chatN), direction, direction === "inbound" ? "contact" : "human_agent", direction === "inbound" ? null : PIA, at, old ? '{"history_context": {}}' : null]
    );
  await say(101, "inbound", ago(120), true);
  await say(101, "outbound", ago(119), true);
  await say(101, "inbound", ago(2));
  await say(101, "inbound", ago(1));
  await say(102, "inbound", ago(30));

  const { Hono } = await import("hono");
  const { activityRoute } = await import("../src/routes/activity.ts");
  ask = async (scope, path) => {
    const app = new Hono();
    app.use("*", async (c, next) => (scope && c.set("scope", scope), next()));
    app.route("/api/activity", activityRoute);
    const response = await app.request(`/api/activity${path}`);
    return { status: response.status, body: await response.json() };
  };
});
after(async () => {
  if (db.skip) return;
  await owner.query(`delete from organizations where id = $1`, [ORG]);
  await owner.end();
  await nx.getPool().end();
});
const ADMIN = { role: "operator" };

test("each account says whether it works, what went through it, and how far back its chats go", db, async () => {
  const { status, body } = await ask(ADMIN, "/accounts?business=one-board");
  assert.equal(status, 200);
  assert.deepEqual(body.accounts.map((a) => [a.provider, a.person?.name ?? null]), [["whatsapp", "Pia"], ["imap", null]], "and none of somebody who has left");
  const [line, box] = body.accounts;
  assert.deepEqual([line.name, line.problem, line.cannotStart, line.inWeek, line.outWeek], ["+971 50 111 1111", null, null, 2, 0]);
  assert.deepEqual([line.past.state, line.past.imported, line.past.chats, line.past.oldest.slice(0, 10)], ["done", 2, 1, ago(120).slice(0, 10)]);
  assert.deepEqual([line.oldestAt.slice(0, 10), line.lastInAt.slice(0, 10), line.lastOutAt.slice(0, 10)], [ago(120), ago(1), ago(119)].map((d) => d.slice(0, 10)));
  assert.deepEqual([box.problem, box.broughtIn, box.lastInAt.slice(0, 10)], ["The mailbox no longer takes the saved password.", { messages: 7, oldest: "2026-08-01T00:00:00.000Z", done: true }, ago(30).slice(0, 10)]);
  assert.deepEqual(body.without, [{ id: NED, name: "Ned", businessSlug: "one-board" }]);
  assert.doesNotMatch(JSON.stringify(body), /access_token|page-key|"k"/);
});

test("a line WhatsApp will not bill says what still works and what does not", db, async () => {
  health = { can_send_message: "BLOCKED", entities: [{ entity_type: "WABA", can_send_message: "BLOCKED", errors: [{ error_code: 141006, error_description: "There is an error with the payment method." }] }] };
  const { body } = await ask(ADMIN, "/accounts?business=one-board");
  assert.match(body.accounts[0].cannotStart, /no working card.*Replies still go/);
});

test("only the admin account gets any of it", db, async () => {
  const paths = ["/pulse", "/now", "/acts", "/accounts"];
  for (const path of paths) {
    for (const scope of [null, { role: "employee", employeeId: NED }, { role: "employee", employeeId: PIA, businessAdmin: true }]) {
      assert.equal((await ask(scope, `${path}?business=one-board`)).status, 403, `${path} ${JSON.stringify(scope)}`);
    }
    assert.equal((await ask(ADMIN, `${path}?business=one-board`)).status, 200, path);
    assert.equal((await ask(ADMIN, `${path}?business=nobody`)).status, 404, path);
  }
  const index = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  assert.match(index, /app\.use\("\/api\/activity\/\*", operatorOnly\)/);
});

test("a question it cannot answer is refused in words, not with an error page", db, async () => {
  for (const path of ["/pulse?range=year", "/acts?group=all", "/acts?before=yesterday"]) assert.equal((await ask(ADMIN, path)).status, 400, path);
  assert.equal((await ask(ADMIN, "/acts?person=somebody")).status, 404);
  const { body } = await ask(ADMIN, "/acts?business=one-board&group=whatsapp");
  assert.equal(body.acts.length, 1);
});
