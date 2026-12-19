/**
 * Zipicka's and ABR's dashboard, REM style (19 Dec 2026): one call reads the
 * chats the business served, messages, appointments, tasks and the agenda; the
 * cards are worked out in @nexus/shared.
 * Spec: docs/superpowers/specs/2026-12-19-chat-dashboard-design.md
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (136 applied).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `19121920-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const OTHER = id(2);
const AISHA = id(11);
const OMAR = id(12);
const SARA = id(21);
const ALI = id(22);
const STRANGER = id(24);
const ROUTED = id(25);
const C_SARA = id(31);
const C_ALI = id(32);
const C_ELSE = id(33);
const C_ROUTED = id(34);
const C_BULK = id(35);
let owner;
let dbTurn;
let lib;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261220)");
  await owner.query(`delete from organizations where id in ($1, $2)`, [ORG, OTHER]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'cd-chats', 'Chat Dashboard', '919201', '819201', 'Asia/Dubai'),
            ($2, 'cd-other', 'Other Chats', '919202', '819202', 'Asia/Dubai')`,
    [ORG, OTHER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $3, 'CD1', 'Aisha Khan', '971500001921', true), ($2, $3, 'CD2', 'Omar Ali', '971500001922', true)`,
    [AISHA, OMAR, ORG]
  );
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, display_name) values
       ($1, $5, '971507019201', 'Sara Khan'), ($2, $5, '971507019202', 'Ali Rana'),
       ($3, $6, '971507019203', 'Stranger'), ($4, $6, '971507019204', 'Routed Ravi')`,
    [SARA, ALI, STRANGER, ROUTED, ORG, OTHER]
  );
  // Sara: Aisha's, wrote 2 days ago, answered by Aisha. Ali: nobody's, wrote yesterday, no reply.
  // Routed Ravi: owned by the other business but routed here, so it is this business's chat.
  // A bulk send nobody answered (no first_inbound_at) is not a chat yet. The stranger's chat is the other business's.
  await owner.query(
    `insert into conversations (id, organization_id, contact_id, status, employee_id, first_inbound_at, opened_at, channel, routed_organization_id)
     values ($1, $6, $2, 'open', $8, now() - interval '2 days', now() - interval '2 days', 'whatsapp', null),
            ($3, $6, $4, 'open', null, now() - interval '1 day', now() - interval '1 day', 'instagram', null),
            ($5, $7, $9, 'open', null, now() - interval '1 day', now() - interval '1 day', 'whatsapp', null),
            ($10, $7, $11, 'open', $12, now() - interval '3 days', now() - interval '3 days', 'whatsapp', $6),
            ($13, $6, $2, 'open', null, null, now() - interval '4 days', 'whatsapp', null)`,
    [C_SARA, SARA, C_ALI, ALI, C_ELSE, ORG, OTHER, AISHA, STRANGER, C_ROUTED, ROUTED, OMAR, C_BULK]
  );
  await owner.query(
    `insert into messages (organization_id, serving_organization_id, conversation_id, contact_id, direction, sender_type, employee_id, body, created_at) values
       ($1, $1, $2, $7, 'inbound', 'contact', null, 'hello', now() - interval '2 days'),
       ($1, $1, $2, $7, 'outbound', 'human_agent', $5, 'hi Sara', now() - interval '2 days' + interval '5 minutes'),
       ($1, $1, $3, $8, 'inbound', 'contact', null, 'any news?', now() - interval '1 day'),
       ($4, $4, $6, $9, 'inbound', 'contact', null, 'not yours', now() - interval '1 day')`,
    [ORG, C_SARA, C_ALI, OTHER, AISHA, C_ELSE, SARA, ALI, STRANGER]
  );
  await owner.query(
    `insert into bookings (organization_id, contact_id, employee_id, conversation_id, starts_at, ends_at, status)
     values ($1, $2, $3, $4, now() + interval '1 hour', now() + interval '2 hours', 'confirmed')`,
    [ORG, SARA, AISHA, C_SARA]
  );
  await owner.query(
    `insert into tasks (organization_id, conversation_id, contact_id, employee_id, title, due_at, status)
     values ($1, $2, $3, $4, 'Send the price list', now() - interval '3 hours', 'open'),
            ($1, $5, $6, $7, 'Call Ali back', now() + interval '2 days', 'open')`,
    [ORG, C_SARA, SARA, AISHA, C_ALI, ALI, OMAR]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id in ($1, $2)`, [ORG, OTHER]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261220)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const fig = (d, key) => d.figures.find((f) => f.key === key);

test("an admin's dashboard counts the chats this business served, routed ones in, bulk sends and the other business's out", db, async () => {
  const d = await lib.chatDashboard(ORG, "zipicka", { employeeId: null, seesAll: true }, 30);
  assert.equal(fig(d, "chats").value, 3, "Sara, Ali and the chat routed here");
  assert.equal(fig(d, "customers").value, 3);
  assert.equal(fig(d, "messages").value, 2, "the other business's message is not here");
  assert.equal(fig(d, "booked").value, 1);
  assert.equal(d.pending.overdueTasks, 1);
  assert.equal(d.pending.unassigned, 1, "Ali's chat is nobody's");
  assert.equal(d.openChats, 3);
  assert.deepEqual(
    d.channels.map((c) => [c.channel, c.chats]),
    [
      ["whatsapp", 2],
      ["instagram", 1],
    ]
  );
  assert.deepEqual(d.funnel.map((f) => f.chats), [3, 1, 1, 0]);
  assert.deepEqual(d.due.map((t) => t.title), ["Send the price list", "Call Ali back"]);
  assert.equal(d.hours.reduce((a, b) => a + b, 0), 2);
  assert.ok(d.activity.some((a) => a.kind === "chat" && a.title === "Routed Ravi"));
  assert.ok(!d.activity.some((a) => a.title === "Stranger"));
});

test("staff see their own chats, appointments and tasks, with their first name and no team list", db, async () => {
  const d = await lib.chatDashboard(ORG, "zipicka", { employeeId: AISHA, seesAll: false }, 7);
  assert.equal(d.firstName, "Aisha");
  assert.equal(fig(d, "chats").value, 1, "Sara's chat only");
  assert.equal(fig(d, "messages").value, 1);
  assert.equal(fig(d, "chats").spark.length, 7);
  assert.equal(d.pending.unassigned, 0);
  assert.deepEqual(d.due.map((t) => t.title), ["Send the price list"]);
  assert.deepEqual(d.team, []);
});

test("a business with no chats at all gets an empty dashboard, not an error", db, async () => {
  const d = await lib.chatDashboard(OTHER, "abr", { employeeId: null, seesAll: true }, 90);
  assert.equal(fig(d, "chats").value, 1, "the stranger's chat; Ravi's was routed away");
  assert.equal(fig(d, "booked").value, 0);
  assert.equal(fig(d, "chats").spark.length, 90);
});

// ---- audit 19 Dec 2026 ------------------------------------------------------------------------------

test("View as staff counts nobody's waiting customers or reply time, not the business's (C7)", db, async () => {
  const admin = await lib.chatDashboard(ORG, "zipicka", { employeeId: null, seesAll: true }, 30);
  assert.ok(fig(admin, "waiting").value >= 1, "the admin sees Ali waiting");
  const preview = await lib.chatDashboard(ORG, "zipicka", { employeeId: null, seesAll: false }, 90);
  assert.equal(fig(preview, "waiting").value, 0);
  assert.equal(fig(preview, "response").value, null);
  assert.equal(preview.pending.waiting, 0);
});

test("the waiting count is every customer waiting, not the attention list's first 200 (C9)", db, async () => {
  const MANY = id(3);
  await owner.query(`delete from organizations where id = $1`, [MANY]);
  try {
    await owner.query(
      `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
       values ($1, 'cd-many', 'Many', '919203', '819203', 'Asia/Dubai')`,
      [MANY]
    );
    await owner.query(
      `with c as (
         insert into contacts (organization_id, wa_id, display_name)
         select $1, '97150' || lpad(g::text, 7, '0'), 'Waiting ' || g from generate_series(1, 205) g
         returning id
       ), v as (
         insert into conversations (organization_id, contact_id, status, first_inbound_at, opened_at, confirmed_customer_at)
         select $1, c.id, 'open', now() - interval '2 hours', now() - interval '2 hours', now() - interval '2 hours' from c
         returning id, contact_id
       )
       insert into messages (organization_id, serving_organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
       select $1, $1, v.id, v.contact_id, 'inbound', 'contact', 'Hello?', now() - interval '2 hours' from v`,
      [MANY]
    );
    const list = await lib.withTenant(MANY, () => lib.listAttention(MANY, null));
    assert.equal(list.items.length, 200);
    assert.equal((list.kinds.waiting ?? 0) + (list.kinds.new_customer ?? 0), 205);
    const d = await lib.chatDashboard(MANY, "cd-many", { employeeId: null, seesAll: true }, 7);
    assert.equal(fig(d, "waiting").value, 205);
  } finally {
    await owner.query(`delete from organizations where id = $1`, [MANY]);
  }
});
