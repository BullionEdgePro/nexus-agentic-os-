/**
 * Needs attention for staff (7 Dec 2026, piece 2).
 *
 * The owner: "for need attentions only includes for attention impoteant matter
 * in bayut came from customer section".
 *
 * A staff member's list is computed live, about their own customers and units
 * only, most urgent first: new customers nobody has answered, customers waiting
 * on them, follow-ups due, viewings soon, unit problems, people tagged Urgent
 * or To do. Admin Needs attention is unchanged.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (117 applied),
 * run with --test-concurrency=1.
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "98989898-0000-4000-8000-000000000001";
const OTHER_ORG = "98989898-0000-4000-8000-000000000002";
const ME = "98989898-0000-4000-8000-0000000000e1";
const COLLEAGUE = "98989898-0000-4000-8000-0000000000e2";
const MAIN_NUMBER = "989001";
const MY_LINE = "989011";
const COLLEAGUE_WA = "971559890099";

let owner;
let dbTurn;
let lib;
let n = 0;

const person = (k) => `98989898-0000-4000-8000-1000000000${String(k).padStart(2, "0")}`;

async function newChat({
  org = ORG,
  routedTo = null,
  employee = ME,
  collaborators = null,
  ownerEmployee = null,
  number = MAIN_NUMBER,
  waId,
  name,
  externalId = null,
  channel = "whatsapp",
  status = "open",
} = {}) {
  n += 1;
  const contact = person(n);
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, channel, display_name, external_id, owner_employee_id)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      contact,
      org,
      waId === undefined ? `9715989000${String(n).padStart(2, "0")}` : waId,
      channel,
      name === undefined ? `Customer ${n}` : name,
      externalId,
      ownerEmployee,
    ]
  );
  const id = (
    await owner.query(
      `insert into conversations (organization_id, routed_organization_id, contact_id, channel, phone_number_id,
                                  employee_id, collaborator_ids, status)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [org, routedTo, contact, channel, number, employee, collaborators ?? [], status]
    )
  ).rows[0].id;
  return { id, contact, org };
}

async function say(chat, body, { direction = "inbound", sender = "contact", minutesAgo = 0 } = {}) {
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
     values ($1, $2, $3, $4, $5, $6, now() - make_interval(mins => $7))`,
    [chat.org, chat.id, chat.contact, direction, sender, body, minutesAgo]
  );
}

const reply = (chat, minutesAgo, sender = "human_agent") =>
  say(chat, "Thanks, sending details", { direction: "outbound", sender, minutesAgo });

const list = (org = ORG, viewer = ME) => lib.withTenant(org, () => lib.listAttention(org, viewer));
const kinds = async (org, viewer) => (await list(org, viewer)).items.map((item) => item.kind);

async function clear() {
  const orgs = [ORG, OTHER_ORG];
  for (const table of [
    "lead_assessments",
    "tasks",
    "bookings",
    "unit_portals",
    "messages",
    "conversations",
    "property_units",
    "contacts",
  ]) {
    await owner.query(`delete from ${table} where organization_id = any($1)`, [orgs]);
  }
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, is_number_owner)
     values ($1, 'attention-org', 'Attention Homes', $3, '889001', 'Asia/Dubai', true),
            ($2, 'attention-other', 'Other Attention Homes', '989002', '889002', 'Asia/Dubai', true)`,
    [ORG, OTHER_ORG, MAIN_NUMBER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active, whatsapp_phone_number_id, whatsapp_number)
     values ($1, $3, 'AT1', 'Me Agent', true, $4, null),
            ($2, $3, 'AT2', 'Colleague Agent', true, null, $5)`,
    [ME, COLLEAGUE, ORG, MY_LINE, `+${COLLEAGUE_WA}`]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

beforeEach(async () => {
  if (db.skip) return;
  await clear();
});

after(async () => {
  if (db.skip) return;
  try {
    await clear();
    await owner.query(`delete from employees where organization_id = any($1)`, [[ORG, OTHER_ORG]]);
    await owner.query(`delete from organizations where id = any($1)`, [[ORG, OTHER_ORG]]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

/* ------------------------------------------------------------------ */
/* 1–2. New customers and customers waiting                            */
/* ------------------------------------------------------------------ */

test("a new customer nobody has answered is first, with where they came from", db, async () => {
  const chat = await newChat();
  await say(chat, "Hi, I saw it on bayut.com", { minutesAgo: 30 });
  await reply(chat, 29, "ai_agent");
  const { items, total } = await list();
  assert.equal(total, 1);
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.kind, "new_customer");
  assert.equal(item.id, chat.id);
  assert.equal(item.conversationId, chat.id);
  assert.equal(item.chip, "bayut");
  assert.equal(item.problem, null);
  assert.equal(item.isClient, false);
  const first = (await owner.query(`select first_inbound_at from conversations where id = $1`, [chat.id])).rows[0];
  assert.equal(item.at, first.first_inbound_at.toISOString());
});

test("a person's reply ends 'new'", db, async () => {
  const chat = await newChat();
  await say(chat, "Hi, I saw it on bayut.com", { minutesAgo: 30 });
  await reply(chat, 20);
  assert.deepEqual(await kinds(), []);
});

test("a customer who wrote last and waited 2 hours is waiting on you", db, async () => {
  const chat = await newChat();
  await say(chat, "Is it still available?", { minutesAgo: 400 });
  await reply(chat, 300);
  await say(chat, "Can I see it Friday?", { minutesAgo: 180 });
  const { items } = await list();
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "waiting");
  const last = (
    await owner.query(
      `select max(created_at) as at from messages where conversation_id = $1 and direction = 'inbound'`,
      [chat.id]
    )
  ).rows[0];
  assert.equal(items[0].at, last.at.toISOString());

  const recent = await newChat();
  await say(recent, "Hello", { minutesAgo: 400 });
  await reply(recent, 300);
  await say(recent, "One more question", { minutesAgo: 60 });
  assert.deepEqual(await kinds(), ["waiting"]);
});

test("an old chat nobody answered is waiting, not new", db, async () => {
  const chat = await newChat();
  await say(chat, "Hello, price?", { minutesAgo: 20 * 24 * 60 });
  await reply(chat, 20 * 24 * 60 - 1, "ai_agent");
  await say(chat, "Still there?", { minutesAgo: 600 });
  assert.deepEqual(await kinds(), ["waiting"]);
});

test("a colleague's chat with your customer is not yours", db, async () => {
  const chat = await newChat({ employee: COLLEAGUE, ownerEmployee: ME });
  await say(chat, "Hello", { minutesAgo: 30 });
  assert.deepEqual(await kinds(), []);
  await owner.query(`update conversations set collaborator_ids = $2 where id = $1`, [chat.id, [ME]]);
  assert.deepEqual(await kinds(), ["new_customer"]);
});

test("an unassigned chat of a person in your book is yours", db, async () => {
  const chat = await newChat({ employee: null, ownerEmployee: ME });
  await say(chat, "Hello", { minutesAgo: 30 });
  assert.deepEqual(await kinds(), ["new_customer"]);
  assert.deepEqual(await kinds(ORG, COLLEAGUE), []);
});

test("a chat routed to this business counts here, not under the number's owner", db, async () => {
  const chat = await newChat({ org: OTHER_ORG, routedTo: ORG, number: "989002" });
  await say(chat, "Hello, saw your villa", { minutesAgo: 30 });
  assert.deepEqual(await kinds(ORG, ME), ["new_customer"]);
  assert.deepEqual(await kinds(OTHER_ORG, ME), []);
});

test("colleagues, 'not a customer' and people waiting to be confirmed are left out", db, async () => {
  const colleague = await newChat({ waId: COLLEAGUE_WA });
  await say(colleague, "Are you in the office?", { minutesAgo: 30 });
  const notCustomer = await newChat();
  await say(notCustomer, "We sell CRM software", { minutesAgo: 30 });
  await owner.query(`update contacts set not_a_customer_at = now() where id = $1`, [notCustomer.contact]);
  const onMyLine = await newChat({ number: MY_LINE });
  await say(onMyLine, "Hey bro", { minutesAgo: 30 });
  assert.deepEqual(await kinds(), []);
});

test("a snoozed chat waits until the customer writes again", db, async () => {
  const chat = await newChat();
  await say(chat, "Hello", { minutesAgo: 30 });
  await owner.query(
    `update conversations set snoozed_until = now() + interval '1 day', snoozed_at = now() - interval '1 minute' where id = $1`,
    [chat.id]
  );
  assert.deepEqual(await kinds(), []);
  await say(chat, "Hello again", { minutesAgo: 0 });
  assert.deepEqual(await kinds(), ["new_customer"]);
});

test("a chat stored as a sales pitch is left out", db, async () => {
  const chat = await newChat();
  await say(chat, "We offer SEO services", { minutesAgo: 30 });
  await owner.query(
    `insert into lead_assessments (organization_id, contact_id, conversation_id, score, priority, category)
     values ($1, $2, $3, 0, 'low', 'inbound_pitch')`,
    [ORG, chat.contact, chat.id]
  );
  assert.deepEqual(await kinds(), []);
});

test("a closed chat is left out", db, async () => {
  const chat = await newChat({ status: "closed" });
  await say(chat, "Hello", { minutesAgo: 30 });
  assert.deepEqual(await kinds(), []);
});

test("a person without a name or number is named by their address", db, async () => {
  const chat = await newChat({ waId: null, name: null, externalId: "buyer@example.com", channel: "email", number: null });
  await say(chat, "Interested in the Lagoons villa", { minutesAgo: 30 });
  const { items } = await list();
  assert.equal(items.length, 1);
  assert.equal(items[0].name, "buyer@example.com");
});

/* ------------------------------------------------------------------ */
/* 3–4. Follow-ups due and viewings soon                               */
/* ------------------------------------------------------------------ */

/** A moment on Dubai's clock (UTC+4, no daylight saving), `day` days from Dubai's today. */
function dubai(day, hour, minute = 0) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(new Date());
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + day, hour - 4, minute));
}

async function task(employee, dueAt, { status = "open", title = "Call back about the villa" } = {}) {
  return (
    await owner.query(
      `insert into tasks (organization_id, employee_id, title, due_at, status) values ($1, $2, $3, $4, $5) returning id`,
      [ORG, employee, title, dueAt, status]
    )
  ).rows[0].id;
}

async function booking(employee, startsAt, { status = "confirmed", minutes = 30, subject = "Viewing" } = {}) {
  const chat = await newChat();
  return (
    await owner.query(
      `insert into bookings (organization_id, contact_id, employee_id, starts_at, ends_at, status, subject)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [ORG, chat.contact, employee, startsAt, new Date(startsAt.getTime() + minutes * 60_000), status, subject]
    )
  ).rows[0].id;
}

const HOUR = 3_600_000;

test("your follow-ups due today or late are listed, a colleague's are not", db, async () => {
  const late = await task(ME, new Date(Date.now() - 2 * 24 * HOUR), { title: "Send the contract" });
  const laterToday = await task(ME, new Date(Math.min(Date.now() + 60_000, dubai(1, 0).getTime() - 60_000)));
  await task(ME, new Date(Date.now() + 3 * 24 * HOUR));
  await task(COLLEAGUE, new Date(Date.now() - 24 * HOUR));
  await task(ME, new Date(Date.now() - 24 * HOUR), { status: "done" });
  const { items } = await list();
  assert.deepEqual(
    items.map((item) => [item.kind, item.id]),
    [
      ["follow_up", late],
      ["follow_up", laterToday],
    ]
  );
  assert.equal(items[0].name, "Send the contract");
  assert.equal(items[0].conversationId, null);
});

test("today and tomorrow are Dubai's", db, async () => {
  const tonight = await task(ME, dubai(0, 23, 30));
  await task(ME, dubai(1, 0, 30));
  const tomorrowLate = await booking(ME, dubai(1, 23, 0), { minutes: 30 });
  await booking(ME, dubai(2, 9, 0));
  const { items } = await list();
  assert.deepEqual(
    items.map((item) => [item.kind, item.id]),
    [
      ["follow_up", tonight],
      ["viewing", tomorrowLate],
    ]
  );
});

test("a viewing that has ended, was cancelled or is a colleague's is not listed", db, async () => {
  await booking(ME, new Date(Date.now() - 3 * HOUR), { minutes: 60 });
  await booking(ME, new Date(Date.now() + 2 * HOUR), { status: "cancelled" });
  await booking(COLLEAGUE, new Date(Date.now() + 2 * HOUR));
  assert.deepEqual(await kinds(), []);
});

test("viewings come after follow-ups, soonest first", db, async () => {
  const soon = await booking(ME, new Date(Date.now() + 10 * 60_000), { subject: "Lagoons villa viewing" });
  const tomorrow = await booking(ME, dubai(1, 11, 0));
  const late = await task(ME, new Date(Date.now() - HOUR));
  const { items } = await list();
  assert.deepEqual(
    items.map((item) => [item.kind, item.id]),
    [
      ["follow_up", late],
      ["viewing", soon],
      ["viewing", tomorrow],
    ]
  );
  assert.equal(items[1].reason, "Lagoons villa viewing");
  assert.match(items[1].name, /^Customer \d+$/);
});
