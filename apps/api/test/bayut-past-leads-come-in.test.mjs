/**
 * Past Bayut leads come in (17 Dec 2026). The owner: "make also the staff all
 * previous leads from their bayut account ... came into nexus sfs
 * international". The live read asks only since yesterday; this walks back,
 * one calendar month at a time (created_from / created_to), every channel,
 * every page, a few calls a turn, until twelve months in a row are empty.
 *
 * Each past lead goes to the member of staff who got it on Bayut (by email,
 * then their linked Bayut name, then their own name), else the listing's
 * agent, else nobody — never round-robin. It keeps its Bayut date, is marked
 * from_history, and is never pushed, passed on, or counted as needing someone.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (135 applied),
 * run with --test-concurrency=1.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `13513513-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const AISHA = id(11);
const BILAL = id(12);
const UNIT = id(21);
const AGENCY = 919;
const TOKEN = "past-leads-token-0000-aaaa";
const NOW = new Date("2026-12-16T21:30:00Z"); // 17 Dec 01:30 in Dubai: the live read covers 16 Dec on

let owner;
let dbTurn;
let lib;
let history;

function fakeRedis() {
  const kept = new Map();
  return {
    kept,
    get: async (k) => kept.get(k)?.v ?? null,
    set: async (k, v, ...args) => {
      if (args.includes("NX") && kept.has(k)) return null;
      kept.set(k, { v });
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

const item = (leadId, channel, at, agent, listing, who) => ({
  lead: { id: leadId, channel, date_time: at },
  agent_details: agent,
  listing_details: listing,
  inquirer_details: { enquirer_type: "end_user", ...who },
});

/** Bayut's answers by window and channel: { "2026-12-01..2026-12-15": { email: [items] } }. */
function scripted(byWindow) {
  const calls = [];
  return {
    calls,
    leads: async (token, agencyId, from, channel, page, to) => {
      if (agencyId !== AGENCY) return { ok: true, data: { items: [], next: false } };
      calls.push({ from, to, channel, page });
      const items = byWindow[`${from}..${to}`]?.[channel] ?? [];
      return { ok: true, data: { items: page === 1 ? items : [], next: false } };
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
     values ($1, 'past-leads', 'SFS International', '913513', '813513', 'Asia/Dubai')`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, email, is_active)
     values ($1, $3, 'PL1', 'Aisha Khan', '971500000051', 'aisha@sfs.test', true),
            ($2, $3, 'PL2', 'Bilal Rana', '971500000052', null, true)`,
    [AISHA, BILAL, SFS]
  );
  await owner.query(`insert into bayut_agents (organization_id, employee_id, bayut_user_id, bayut_user_name) values ($1, $2, 4401, 'Bilal R')`, [SFS, BILAL]);
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, community, property_type, bedrooms, purpose, price_aed, agent_employee_id, title)
     values ($1, $2, 'S7', 'SFS-PAST-1', 'Dubai Marina', 'apartment', 2, 'sale', 1450000, $3, 'Marina 2-bed')`,
    [UNIT, SFS, AISHA]
  );
  await owner.query(`insert into unit_portals (organization_id, unit_id, portal, wanted, remote_ref, remote_state) values ($1, $2, 'bayut', true, '7700001', 'live')`, [SFS, UNIT]);
  process.env.DATABASE_URL = APP_URL;
  process.env.NEXUS_TOKEN_KEY = "a-test-only-token-key-of-at-least-32-chars";
  lib = await import("@nexus/db");
  history = await import("../src/services/bayut-history.ts");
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

const leads = async () =>
  (await owner.query(`select external_id, name, assigned_employee_id, unit_id, created_at, from_history, status from captured_leads where organization_id = $1 order by created_at desc`, [SFS])).rows;

test("walks back a month at a time until twelve empty months; each past lead goes to the staff who got it on Bayut", db, async () => {
  const client = scripted({
    "2026-12-01..2026-12-15": {
      email: [item("email|p1", "email", "2026-12-10 08:00:00", { name: "Aisha K.", email: "AISHA@sfs.test" }, { id: 1, reference: "X" }, { name: "Omar", cell: "+971501110001" })],
      whatsapp: [item("whatsapp|p2", "whatsapp", "2026-12-05 08:00:00", { name: "Bilal R" }, { id: 2, reference: "Y" }, { name: "Huda", cell: "+971501110002" })],
    },
    "2026-11-01..2026-11-30": {
      phone: [item("phone|p3", "phone", "2026-11-20 08:00:00", { name: "Someone Else" }, { id: 7700001, reference: "SFS-PAST-1" }, { name: "Rami", cell: "+971501110003" })],
      email: [item("email|p4", "email", "2026-11-02 08:00:00", { name: "Nobody Known" }, { id: 3, reference: "Z" }, { name: "Lina", email: "lina@mail.test" })],
    },
  });
  const redis = fakeRedis();
  const pushes = [];
  let turns = 0;
  while (turns < 20) {
    redis.kept.clear();
    await history.runBayutHistory({ client, budget: unlimited, redis, now: () => NOW, notify: async (...a) => void pushes.push(a) });
    turns += 1;
    if ((await lib.bayutHistoryStatus(SFS))?.doneAt) break;
  }
  // Dec, Nov, then twelve empty months (Oct 2026 .. Nov 2025): fourteen windows, three channels each.
  assert.equal(client.calls.length, 14 * 3);
  assert.deepEqual(client.calls[0], { from: "2026-12-01", to: "2026-12-15", channel: "email", page: 1 });
  assert.deepEqual(client.calls[3], { from: "2026-11-01", to: "2026-11-30", channel: "email", page: 1 });
  assert.deepEqual(client.calls.at(-1), { from: "2025-11-01", to: "2025-11-30", channel: "phone", page: 1 });
  assert.ok(turns >= 3, "a few calls a turn, not all at once");

  const got = Object.fromEntries((await leads()).map((l) => [l.external_id, l]));
  assert.equal(got["email|p1"].assigned_employee_id, AISHA, "by the Bayut agent's email");
  assert.equal(got["whatsapp|p2"].assigned_employee_id, BILAL, "by the linked Bayut name");
  assert.equal(got["phone|p3"].assigned_employee_id, AISHA, "unknown agent: the listing's agent");
  assert.equal(got["phone|p3"].unit_id, UNIT);
  assert.equal(got["email|p4"].assigned_employee_id, null, "nobody matches: left for the admin, not spread round");
  assert.equal(new Date(got["email|p1"].created_at).toISOString(), "2026-12-10T08:00:00.000Z", "keeps its Bayut date");
  assert.ok(Object.values(got).every((l) => l.from_history && l.status === "uncontacted"));
  assert.deepEqual(pushes, [], "nobody is pushed about old leads");

  const status = await lib.bayutHistoryStatus(SFS);
  assert.equal(status.imported, 4);
  assert.ok(status.doneAt);

  // Done: Bayut is not asked again.
  redis.kept.clear();
  await history.runBayutHistory({ client, budget: unlimited, redis, now: () => NOW, notify: async () => {} });
  assert.equal(client.calls.length, 14 * 3);
});

test("past leads are never passed on for being untouched, and do not count as needing someone", db, async () => {
  await owner.query(`update lead_forms set pass_after_minutes = 5 where organization_id = $1 and code = 'bayut'`, [SFS]);
  await owner.query(`update captured_leads set assigned_at = now() - interval '2 days' where organization_id = $1`, [SFS]);
  const before = await leads();
  await lib.passOnUntouchedLeads();
  assert.deepEqual((await leads()).map((l) => l.assigned_employee_id), before.map((l) => l.assigned_employee_id));
  const dash = await lib.remDashboard(SFS, { employeeId: null, seesAll: true }, 30, NOW);
  assert.equal(dash.pending.uncontacted, 0);
});

test("REM's Data Leads: past leads have their own list; Leads and Pool Leads show live ones only", db, async () => {
  const admin = { employeeId: null, seesAll: true };
  await owner.query(
    `insert into captured_leads (organization_id, form_id, source, name, phone, from_history)
     select $1, id, 'Bayut', 'Live Lina', '971500000099', false from lead_forms where organization_id = $1 and code = 'bayut'`,
    [SFS]
  );
  const past = (await leads()).filter((l) => l.from_history);
  assert.ok(past.length >= 2, "the walk above brought past leads in");

  const live = await lib.capturedLeads(SFS, admin);
  assert.deepEqual(live.map((l) => l.name), ["Live Lina"], "Leads: live leads only");
  const data = await lib.capturedLeads(SFS, admin, { view: "data" });
  assert.equal(data.length, past.length, "Data leads: every past lead");
  assert.ok(!data.some((l) => l.name === "Live Lina"));
  assert.deepEqual(data.map((l) => l.createdAt), [...data.map((l) => l.createdAt)].sort().reverse(), "newest first");
  const pool = await lib.capturedLeads(SFS, admin, { view: "pool" });
  assert.deepEqual(pool.map((l) => l.name), ["Live Lina"], "Pool: live leads nobody has yet");

  assert.equal((await lib.capturedLeadTotals(SFS, admin)).all.count, 1, "the tiles count what the list shows");
  assert.equal((await lib.capturedLeadTotals(SFS, admin, { view: "data" })).all.count, past.length);
  assert.equal((await lib.capturedLeadTotals(SFS, admin, { view: "pool" })).all.count, 1);
  await owner.query(`delete from captured_leads where organization_id = $1 and name = 'Live Lina'`, [SFS]);
});

test("a second read of the same enquiry, live or past, is still one lead", db, async () => {
  await owner.query(`delete from bayut_lead_history where organization_id = $1`, [SFS]);
  const client = scripted({ "2026-12-01..2026-12-15": { email: [item("email|p1", "email", "2026-12-10 08:00:00", { email: "aisha@sfs.test" }, { id: 1 }, { name: "Omar", cell: "+971501110001" })] } });
  const redis = fakeRedis();
  for (let i = 0; i < 20; i += 1) {
    redis.kept.clear();
    await history.runBayutHistory({ client, budget: unlimited, redis, now: () => NOW, notify: async () => {} });
    if ((await lib.bayutHistoryStatus(SFS))?.doneAt) break;
  }
  assert.equal((await leads()).filter((l) => l.external_id === "email|p1").length, 1);
});

test("a refused token stops the walk without moving it on; a 429 pauses the business", db, async () => {
  await owner.query(`delete from bayut_lead_history where organization_id = $1`, [SFS]);
  const paused = [];
  const budget = { ...unlimited, pause: async (org, s) => void paused.push(s) };
  const refused = { leads: async () => ({ ok: false, kind: "token-refused", message: "no" }) };
  await history.runBayutHistory({ client: refused, budget, redis: fakeRedis(), now: () => NOW, notify: async () => {} });
  let s = await lib.bayutHistoryStatus(SFS);
  assert.equal(s.nextTo, "2026-12-15");
  assert.equal(s.doneAt, null);
  const limited = { leads: async () => ({ ok: false, kind: "rate-limited", retryAfter: 30, message: "slow" }) };
  await history.runBayutHistory({ client: limited, budget, redis: fakeRedis(), now: () => NOW, notify: async () => {} });
  assert.deepEqual(paused, [30]);
  s = await lib.bayutHistoryStatus(SFS);
  assert.equal(s.nextTo, "2026-12-15");
});
