/**
 * Bayut enquiries are read on the Bayut cycle (16 Dec 2026, listing plus):
 * every ten minutes at most, each channel (email, WhatsApp, phone) since
 * yesterday in the business's own time zone, inside the Bayut call budget.
 * Each new enquiry becomes one lead with the listing's agent, who gets one
 * push. A channel Bayut cannot answer does not stop the others; a refused
 * token stops that business; nothing here ever stops the listing sync.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (125 applied),
 * run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-16-listing-plus-design.md
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `12512513-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const AISHA = id(11);
const UNIT = id(21);
const AGENCY = 909;
const TOKEN = "enq-cycle-token-0000-aaaa";

let owner;
let dbTurn;
let lib;
let enquiries;

function fakeRedis() {
  const kept = new Map();
  return {
    kept,
    get: async (k) => kept.get(k)?.v ?? null,
    set: async (k, v, ...args) => {
      if (args.includes("NX") && kept.has(k)) return null;
      const ex = args[args.indexOf("EX") + 1];
      kept.set(k, { v, ex });
      return "OK";
    },
    incrby: async (k, n) => {
      const v = Number(kept.get(k)?.v ?? 0) + n;
      kept.set(k, { v: String(v) });
      return v;
    },
    decrby: async (k, n) => {
      const v = Number(kept.get(k)?.v ?? 0) - n;
      kept.set(k, { v: String(v) });
      return v;
    },
    expire: async () => 1,
  };
}
const unlimited = { take: async () => true, pause: async () => {}, paused: async () => false };

const item = (leadId, channel, over = {}) => ({
  lead: { id: leadId, channel, date_time: "2026-12-16 09:30:00" },
  listing_details: { id: 7788123, reference: "SFS-D3197111" },
  inquirer_details: { name: "Sara Khan", cell: "+971501112233", email: null, message: "Is it still free?", enquirer_type: "end_user" },
  ...over,
});

function scriptedClient(pages) {
  const calls = [];
  return {
    calls,
    leads: async (token, agencyId, from, channel, page) => {
      calls.push({ token, agencyId, from, channel, page });
      const answer = pages[channel];
      if (typeof answer === "function") return answer(page);
      return answer ?? { ok: true, data: { items: [], next: false } };
    },
  };
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'enq-cycle', 'SFS International', '912513', '812513', 'Asia/Dubai')`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $2, 'EC1', 'Aisha Khan', '971500000031', true)`,
    [AISHA, SFS]
  );
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, community, property_type, bedrooms, purpose, price_aed, agent_employee_id, title)
     values ($1, $2, 'S7', 'SFS-D3197111', 'Dubai Marina', 'apartment', 2, 'sale', 1450000, $3, 'Marina 2-bed')`,
    [UNIT, SFS, AISHA]
  );
  await owner.query(
    `insert into unit_portals (organization_id, unit_id, portal, wanted, remote_ref, remote_state) values ($1, $2, 'bayut', true, '7788123', 'live')`,
    [SFS, UNIT]
  );
  process.env.DATABASE_URL = APP_URL;
  process.env.NEXUS_TOKEN_KEY = "a-test-only-token-key-of-at-least-32-chars";
  lib = await import("@nexus/db");
  enquiries = await import("../src/services/bayut-enquiries.ts");
  await lib.saveBayutConnection(SFS, { token: TOKEN, checkError: null, agencyId: AGENCY, agencyName: "SFS - test" });
});

after(async () => {
  if (db.skip) return;
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  await dbTurn.query("select pg_advisory_unlock(20261102)");
  dbTurn.release();
  await owner.end();
  await (await import("@nexus/db")).closePool?.();
});

const mine = (client) => client.calls.filter((c) => c.agencyId === AGENCY);
const leads = async () => (await owner.query(`select * from captured_leads where organization_id = $1 order by created_at`, [SFS])).rows;

test("each channel since yesterday in Dubai; a new enquiry is one lead with the listing's agent and one push", db, async () => {
  const pushes = [];
  const client = scriptedClient({ whatsapp: { ok: true, data: { items: [item("whatsapp|1", "whatsapp")], next: false } } });
  const redis = fakeRedis();
  const opts = { client, budget: unlimited, redis, now: () => new Date("2026-12-16T21:30:00Z"), notify: async (e, t) => void pushes.push([e, t]) };
  await enquiries.runBayutEnquiries(opts);
  assert.deepEqual(
    mine(client).map((c) => [c.channel, c.from, c.page, c.token]),
    [["email", "2026-12-16", 1, TOKEN], ["whatsapp", "2026-12-16", 1, TOKEN], ["phone", "2026-12-16", 1, TOKEN]]
  );
  const got = await leads();
  assert.equal(got.length, 1);
  assert.equal(got[0].assigned_employee_id, AISHA);
  assert.equal(got[0].unit_id, UNIT);
  assert.equal(got[0].channel, "whatsapp");
  assert.deepEqual(pushes, [[AISHA, "New Bayut lead: Sara Khan — Marina 2-bed (WhatsApp)"]]);

  // Within ten minutes: Bayut is not asked again.
  await enquiries.runBayutEnquiries(opts);
  assert.equal(mine(client).length, 3);

  // Later, the same enquiry read again: still one lead, no second push.
  redis.kept.clear();
  await enquiries.runBayutEnquiries(opts);
  assert.equal(mine(client).length, 6);
  assert.equal((await leads()).length, 1);
  assert.equal(pushes.length, 1);
});

test("a channel Bayut cannot answer does not stop the others; pages are followed, five at most", db, async () => {
  await owner.query(`delete from captured_leads where organization_id = $1`, [SFS]);
  const client = scriptedClient({
    email: { ok: false, kind: "busy", message: "Bayut is having trouble (500)." },
    phone: (page) => ({ ok: true, data: { items: [item(`phone|${page}`, "phone", { inquirer_details: { name: `Caller ${page}`, cell: `+97150111${String(page).padStart(4, "0")}`, enquirer_type: "end_user" } })], next: true } }),
  });
  await enquiries.runBayutEnquiries({ client, budget: unlimited, redis: fakeRedis(), now: () => new Date("2026-12-16T08:00:00Z"), notify: async () => {} });
  assert.deepEqual(mine(client).filter((c) => c.channel === "phone").map((c) => c.page), [1, 2, 3, 4, 5]);
  assert.equal((await leads()).length, 5);
});

test("a refused token stops that business for this run; the listing sync is never touched", db, async () => {
  const client = scriptedClient({ email: { ok: false, kind: "token-refused", message: "Unauthenticated" } });
  await enquiries.runBayutEnquiries({ client, budget: unlimited, redis: fakeRedis(), now: () => new Date("2026-12-16T08:00:00Z"), notify: async () => {} });
  assert.deepEqual(mine(client).map((c) => c.channel), ["email"]);
});

test("a spent call budget asks Bayut nothing", db, async () => {
  const client = scriptedClient({});
  const none = { take: async () => false, pause: async () => {}, paused: async () => false };
  await enquiries.runBayutEnquiries({ client, budget: none, redis: fakeRedis(), now: () => new Date("2026-12-16T08:00:00Z"), notify: async () => {} });
  assert.equal(mine(client).length, 0);
});

test("an enquiry that names nobody goes to no agent: the business's admins are told; later it finds its agent by itself (26 Dec 2026)", db, async () => {
  await owner.query(`delete from captured_leads where organization_id = $1`, [SFS]);
  const BOSS = id(12);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active, is_business_admin)
     values ($1, $2, 'EC2', 'Pooja', '971500000032', true, true) on conflict do nothing`,
    [BOSS, SFS]
  );
  const pushes = [];
  const bare = item("whatsapp|bare", "whatsapp", { listing_details: {}, inquirer_details: { name: "Omar", cell: "+971501119999", message: "https://www.bayut.com/pm/6660001/x", enquirer_type: "end_user" } });
  const client = scriptedClient({ whatsapp: { ok: true, data: { items: [bare], next: false } } });
  const redis = fakeRedis();
  const opts = { client, budget: unlimited, redis, now: () => new Date("2026-12-16T08:00:00Z"), notify: async (e, t) => void pushes.push([e, t]) };
  await enquiries.runBayutEnquiries(opts);
  assert.equal((await leads())[0].assigned_employee_id, null);
  assert.deepEqual(pushes, [[BOSS, "New Bayut lead with no agent: Omar (WhatsApp). Give it to the right person."]]);

  await owner.query(`update unit_portals set remote_ref = '6660001' where unit_id = $1`, [UNIT]);
  redis.kept.clear();
  await enquiries.runBayutEnquiries({ ...opts, client: scriptedClient({}) });
  assert.equal((await leads())[0].assigned_employee_id, AISHA, "with nothing new to read");
  await owner.query(`update unit_portals set remote_ref = '7788123' where unit_id = $1`, [UNIT]);
});

test("migration 143 lets go only the untouched leads the rotation gave out, with the customers they brought", db, async () => {
  const { readFileSync } = await import("node:fs");
  const BILAL = id(13);
  await owner.query(`delete from captured_leads where organization_id = $1`, [SFS]);
  await owner.query(`delete from contacts where organization_id = $1`, [SFS]);
  await owner.query(`insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active) values ($1, $2, 'EC3', 'Bilal', '971500000033', true) on conflict do nothing`, [BILAL, SFS]);
  await owner.query(`update lead_forms set mode = 'rotation' where organization_id = $1 and code = 'bayut'`, [SFS]);
  const add = async (n, over = {}) => {
    const o = { holder: BILAL, isNew: true, contacted: null, status: "uncontacted", unit: null, history: false, tried: [BILAL], sub: null, temp: null, amount: null, ...over };
    const c = await owner.query(`insert into contacts (organization_id, wa_id, display_name, owner_employee_id) values ($1, $2, $3, $4) returning id`, [SFS, `97150222000${n}`, `C${n}`, BILAL]);
    await owner.query(
      `insert into captured_leads (organization_id, form_id, contact_id, source, name, phone, message, assigned_employee_id, tried_employee_ids, contact_is_new, contacted_at, status, unit_id, from_history, sub_status, temperature, amount_aed, amount_set)
       select $1, id, $2, 'Bayut', $3, $4, 'https://www.bayut.com/pm/7788123/x', $5, $6::uuid[], $7, $8, $9, $10, $11, $12, $13, $14::numeric, $14::numeric is not null from lead_forms where organization_id = $1 and code = 'bayut'`,
      [SFS, c.rows[0].id, `C${n}`, `97150222000${n}`, o.holder, o.tried, o.isNew, o.contacted, o.status, o.unit, o.history, o.sub, o.temp, o.amount]
    );
    return c.rows[0].id;
  };
  await add(1);
  await add(2, { contacted: new Date().toISOString(), status: "contacted" });
  await add(3, { unit: UNIT });
  await add(4, { tried: [AISHA, BILAL] });
  await add(5, { history: true });
  await add(6, { isNew: false });
  // Worked on by the one who has them, though never marked contacted: theirs.
  await add(8, { sub: "Tried, no answer" });
  await add(9, { temp: "hot" });
  await add(0, { amount: 900000 });
  const chatting = await add(7);
  await owner.query(`insert into conversations (organization_id, contact_id, employee_id) values ($1, $2, $3)`, [SFS, chatting, BILAL]);

  await owner.query(readFileSync(new URL("../../../packages/db/migrations/143-each-staff-members-own-leads.sql", import.meta.url), "utf8"));
  const state = async () =>
    Object.fromEntries(
      (await owner.query(`select l.name, l.assigned_employee_id as lead, ct.owner_employee_id as customer from captured_leads l join contacts ct on ct.id = l.contact_id where l.organization_id = $1`, [SFS])).rows.map((r) => [r.name, [r.lead, r.customer]])
    );
  assert.deepEqual(await state(), {
    C1: [null, null],
    C2: [BILAL, BILAL],
    C3: [BILAL, BILAL],
    C4: [BILAL, BILAL],
    C5: [BILAL, BILAL],
    C6: [null, BILAL],
    C7: [null, BILAL],
    C8: [BILAL, BILAL],
    C9: [BILAL, BILAL],
    C0: [BILAL, BILAL],
  });
  assert.equal((await owner.query(`select mode from lead_forms where organization_id = $1 and code = 'bayut'`, [SFS])).rows[0].mode, "manual");
  assert.equal(await lib.tieBayutLeads(SFS), 3);
  const after = await state();
  assert.deepEqual([after.C1, after.C6, after.C7], [[AISHA, AISHA], [AISHA, BILAL], [AISHA, BILAL]]);
});
