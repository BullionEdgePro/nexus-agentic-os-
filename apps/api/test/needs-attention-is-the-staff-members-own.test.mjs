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
  // Only the admin can open a chat that belongs to nobody (conversationVisibleTo),
  // so the item carries the person, not the chat: no Reply that answers "not found".
  const [item] = (await list()).items;
  assert.equal(item.conversationId, null);
  assert.equal(item.contactId, chat.contact);
});

test("a chat that is yours carries the chat and the person", db, async () => {
  const chat = await newChat({ ownerEmployee: ME });
  await say(chat, "Hello", { minutesAgo: 30 });
  const [item] = (await list()).items;
  assert.equal(item.conversationId, chat.id);
  assert.equal(item.contactId, chat.contact);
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
/* 3. Not on the list: follow-ups, viewings, tags (8 Dec 2026)        */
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

test("follow-ups, viewings and Urgent/To do tags are not on the list: only customers and Bayut/dubizzle", db, async () => {
  // The owner, 8 Dec 2026: "need attension if all came from customer only and bayut,dubdrizzle no morethn that".
  await task(ME, new Date(Date.now() - 2 * 24 * HOUR), { title: "Send the contract" });
  await booking(ME, new Date(Date.now() + 2 * HOUR));
  const tagged = await newChat();
  await say(tagged, "Hi, I saw it on bayut.com", { minutesAgo: 90 });
  await reply(tagged, 80);
  await owner.query(`update conversations set tags = $2 where id = $1`, [tagged.id, ["Urgent", "To do"]]);
  assert.deepEqual(await kinds(), []);
  assert.deepEqual(await kinds(ORG, null), []);
});

/* ------------------------------------------------------------------ */
/* 4. Bayut/dubizzle problems on units; the admin's whole list        */
/* ------------------------------------------------------------------ */

let units = 0;
async function newUnit({ agent = ME, ownerContact = null, permitEnds = null, closed = false, permit = null } = {}) {
  units += 1;
  return (
    await owner.query(
      `insert into property_units (organization_id, step, reference, agent_employee_id, owner_contact_id, permit_expires_on,
                                   closed_at, closed_reason, permit_number)
       values ($1, 'S5', $2, $3, $4, $5, $6, $7, $8) returning id`,
      [ORG, `ATT-${units}`, agent, ownerContact, permitEnds, closed ? new Date() : null, closed ? "withdrawn" : null, permit]
    )
  ).rows[0].id;
}

async function portal(unitId, { portal = "bayut", wanted = true, state, message = null } = {}) {
  await owner.query(
    `insert into unit_portals (organization_id, unit_id, portal, wanted, remote_state, remote_message, synced_at)
     values ($1, $2, $3, $4, $5, $6, now())`,
    [ORG, unitId, portal, wanted, state, message]
  );
}

const dubaiDate = (days) => {
  const at = dubai(days, 12);
  return at.toISOString().slice(0, 10);
};

test("a unit Bayut refused shows Bayut's reason", db, async () => {
  const unit = await newUnit();
  await portal(unit, { state: "refused", message: "Permit number does not match" });
  const { items } = await list();
  assert.equal(items.length, 1);
  assert.deepEqual(
    { kind: items[0].kind, id: items[0].id, problem: items[0].problem, reason: items[0].reason, name: items[0].name },
    { kind: "unit", id: unit, problem: "refused", reason: "Permit number does not match", name: `ATT-${units}` }
  );
});

test("a live unit whose last change Bayut refused is listed", db, async () => {
  const unit = await newUnit();
  await portal(unit, { state: "live", message: "Price change refused" });
  const { items } = await list();
  assert.deepEqual(
    items.map((item) => [item.kind, item.problem, item.reason]),
    [["unit", "refused", "Price change refused"]]
  );
  const quiet = await newUnit();
  await portal(quiet, { state: "live", message: null });
  assert.equal((await list()).items.length, 1);
});

// 11 Dec 2026: a change Bayut refused while the listing waits for Bayut was not shown anywhere.
test("a pending unit whose last change Bayut refused is listed", db, async () => {
  const unit = await newUnit();
  await portal(unit, { state: "pending", message: "The category id field is not allowed to change." });
  await portal(await newUnit(), { state: "pending", message: null });
  assert.deepEqual(
    (await list()).items.map((item) => [item.id, item.problem, item.reason]),
    [[unit, "refused", "The category id field is not allowed to change."]]
  );
});

// 11 Dec 2026: five SFS permits were each on Bayut twice, listed before Nexus stopped new duplicates.
test("two listings on Bayut with one permit are each listed as a duplicate, naming the other", db, async () => {
  const mine = await newUnit({ permit: "71458 203394" });
  await portal(mine, { state: "live" });
  const theirs = await newUnit({ agent: COLLEAGUE, permit: "71458203394" });
  await portal(theirs, { state: "pending" });
  const theirsName = `ATT-${units}`;
  // Not on Bayut, closed and off Bayut, or another permit: no duplicate.
  await portal(await newUnit({ permit: "71458203394" }), { state: "unpublished" });
  await portal(await newUnit({ permit: "71458203394", closed: true }), { state: "unpublished" });
  await portal(await newUnit({ permit: "71458203395" }), { state: "live" });
  assert.deepEqual(
    (await list()).items.map((item) => [item.id, item.problem, item.reason]),
    [[mine, "duplicate", theirsName]]
  );
  const admin = (await list(ORG, null)).items.filter((item) => item.problem === "duplicate");
  assert.deepEqual(admin.map((item) => item.id).sort(), [mine, theirs].sort());
});

test("a closed card brought in from Bayut that is still live there counts as a duplicate", db, async () => {
  const mine = await newUnit({ permit: "71237895454" });
  await portal(mine, { state: "live" });
  const old = await newUnit({ permit: "71237895454", closed: true });
  await owner.query(
    `update property_units set bayut_import_id = 99112233, bayut_import = '{"portals":{"bayut":"active","dubizzle":"active"}}' where id = $1`,
    [old]
  );
  assert.deepEqual(
    (await list()).items.map((item) => [item.id, item.problem]),
    [[mine, "duplicate"]],
    "the closed card itself is not listed: only open units are"
  );
});

test("a failed send, an unwanted portal, a colleague's unit and a closed unit are not listed", db, async () => {
  await portal(await newUnit(), { state: "failed", message: "Bayut could not be reached" });
  await portal(await newUnit(), { wanted: false, state: "refused", message: "Old refusal" });
  await portal(await newUnit({ agent: COLLEAGUE }), { state: "refused", message: "Theirs" });
  await portal(await newUnit({ closed: true }), { state: "refused", message: "Closed" });
  assert.deepEqual(await kinds(), []);
});

test("a permit ending within 14 days or already ended is listed; one ending in 20 days is not", db, async () => {
  const soon = await newUnit({ permitEnds: dubaiDate(10) });
  const ended = await newUnit({ permitEnds: dubaiDate(-3) });
  await newUnit({ permitEnds: dubaiDate(20) });
  await newUnit({ permitEnds: dubaiDate(5), closed: true });
  const { items } = await list();
  assert.deepEqual(
    items.map((item) => [item.kind, item.problem, item.id]),
    [
      ["unit", "permit", ended],
      ["unit", "permit", soon],
    ]
  );
  assert.equal(items[1].at, dubai(10, 0).toISOString());
});

test("an admin (viewer null) sees every customer's chat and every unit's problem in the business", db, async () => {
  const mine = await newChat({ employee: ME });
  await say(mine, "Hi from bayut.com", { minutesAgo: 30 });
  const theirs = await newChat({ employee: COLLEAGUE });
  await say(theirs, "Hi from dubizzle.com", { minutesAgo: 30 });
  const nobodys = await newChat({ employee: null });
  await say(nobodys, "Hello?", { minutesAgo: 30 });
  const colleaguesUnit = await newUnit({ agent: COLLEAGUE });
  await portal(colleaguesUnit, { state: "refused", message: "Permit number does not match" });

  const { items } = await list(ORG, null);
  assert.deepEqual(
    items.map((item) => `${item.kind}:${item.id}`).sort(),
    [`new_customer:${mine.id}`, `new_customer:${nobodys.id}`, `new_customer:${theirs.id}`, `unit:${colleaguesUnit}`].sort()
  );
  // An admin can open every chat, a nobody's chat included.
  for (const item of items.filter((i) => i.kind === "new_customer")) assert.equal(item.conversationId, item.id);
  // A staff member still sees only their own.
  assert.deepEqual(
    (await list()).items.map((item) => item.id),
    [mine.id]
  );
});

test("an admin's list leaves out closed chats and colleagues' own numbers like a staff member's", db, async () => {
  const colleague = await newChat({ employee: COLLEAGUE, waId: COLLEAGUE_WA });
  await say(colleague, "Hi team", { minutesAgo: 30 });
  const closed = await newChat({ employee: ME, status: "closed" });
  await say(closed, "Hello", { minutesAgo: 30 });
  assert.deepEqual(await kinds(ORG, null), []);
});

test("the order is new, waiting, unit", db, async () => {
  await portal(await newUnit(), { state: "refused", message: "Missing photos" });
  const waiting = await newChat();
  await say(waiting, "Hello", { minutesAgo: 400 });
  await reply(waiting, 300);
  await say(waiting, "Any news?", { minutesAgo: 180 });
  const fresh = await newChat();
  await say(fresh, "Hi from dubizzle.com", { minutesAgo: 5 });
  assert.deepEqual(await kinds(), ["new_customer", "waiting", "unit"]);
});

test("listAttention is fast enough for SFS's size", db, async () => {
  // About SFS's size on 7 Dec: ~2,600 contacts, each with a chat and messages.
  await owner.query(
    `with people as (
       insert into contacts (id, organization_id, wa_id, channel, display_name, owner_employee_id)
       select ('98989898-0000-4000-8000-2' || lpad(g::text, 11, '0'))::uuid, $1, '97150' || lpad(g::text, 7, '0'),
              'whatsapp', 'Bulk ' || g, case when g % 3 = 0 then $2::uuid end
         from generate_series(1, 2600) g
       returning id, owner_employee_id
     )
     insert into conversations (organization_id, contact_id, channel, phone_number_id, employee_id, collaborator_ids, status)
     select $1, p.id, 'whatsapp', $3, case when random() < 0.5 then $2::uuid else $4::uuid end, '{}', 'open'
       from people p`,
    [ORG, ME, MAIN_NUMBER, COLLEAGUE]
  );
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
     select c.organization_id, c.id, c.contact_id, 'inbound', 'contact', 'Hello, is it available?',
            now() - make_interval(hours => (random() * 400)::int)
       from conversations c
      where c.organization_id = $1
     union all
     select c.organization_id, c.id, c.contact_id, 'outbound', 'human_agent', 'Yes',
            now() - make_interval(mins => (random() * 100)::int)
       from conversations c
      where c.organization_id = $1 and random() < 0.6`,
    [ORG]
  );
  await owner.query(`analyze contacts; analyze conversations; analyze messages`);
  // The best of three warm runs: one cold run right after a bulk insert measures the laptop.
  await list();
  let took = Infinity;
  let total = 0;
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now();
    total = (await list()).total;
    took = Math.min(took, performance.now() - started);
  }
  assert.ok(total > 0);
  assert.ok(took < 500, `listAttention took ${Math.round(took)} ms`);
  console.log(`listAttention over 2,600 people: ${Math.round(took)} ms, ${total} items`);
});

/* ------------------------------------------------------------------ */
/* The route: the signed-in staff member's own list                    */
/* ------------------------------------------------------------------ */

/** The real route behind the real tenant middleware, signed in as `scope`. */
async function ask(scope, slug = "attention-org") {
  const { Hono } = await import("hono");
  const { attentionRoute } = await import("../src/routes/attention.ts");
  const { requireTenantScope } = await import("../src/middleware/require-tenant-scope.ts");
  const { tenantContext } = await import("../src/middleware/tenant-context.ts");
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("scope", scope);
    await next();
  });
  app.use("/api/organizations/:slug/*", requireTenantScope);
  app.use("/api/organizations/:slug/*", tenantContext);
  app.route("/api/organizations", attentionRoute);
  return app.request(`/api/organizations/${slug}/attention`);
}

const staff = (employeeId) => ({
  sub: employeeId,
  role: "employee",
  employeeId,
  organizationId: ORG,
  organizationSlug: "attention-org",
});

test("the route lists the signed-in staff member's own items", db, async () => {
  const mine = await newChat({ employee: ME });
  await say(mine, "Hi from bayut.com", { minutesAgo: 30 });
  const theirs = await newChat({ employee: COLLEAGUE });
  await say(theirs, "Hi from dubizzle.com", { minutesAgo: 30 });

  const asMe = await ask(staff(ME));
  assert.equal(asMe.status, 200);
  const body = await asMe.json();
  assert.deepEqual(
    body.items.map((item) => item.id),
    [mine.id]
  );
  assert.equal(body.total, 1);
  assert.ok(Date.parse(body.checkedAt));

  const asColleague = await (await ask(staff(COLLEAGUE))).json();
  assert.deepEqual(
    asColleague.items.map((item) => item.id),
    [theirs.id]
  );
});

test("an admin gets the whole business's list", db, async () => {
  const theirs = await newChat({ employee: COLLEAGUE });
  await say(theirs, "Hi from dubizzle.com", { minutesAgo: 30 });
  const res = await ask({ sub: "admin", role: "operator" });
  assert.equal(res.status, 200);
  assert.deepEqual(
    (await res.json()).items.map((item) => item.id),
    [theirs.id]
  );
});

test("a staff session without a staff record is refused", db, async () => {
  const res = await ask({ sub: "x", role: "employee", organizationId: ORG, organizationSlug: "attention-org" });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "Needs attention is a staff member's own list." });
});

test("another business's list is refused", db, async () => {
  const res = await ask(staff(ME), "attention-other");
  assert.equal(res.status, 403);
});

test("the route answers no-store", db, async () => {
  const res = await ask(staff(ME));
  assert.equal(res.headers.get("cache-control"), "no-store");
});
