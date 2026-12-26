/**
 * A buyer or tenant says what they want (matchmaking, 16 Dec 2026).
 *
 * A deal keeps budget from–to, communities, property types and bedrooms
 * from–to, and the board gives them back. A range saved the wrong way round
 * across two saves is refused in words, never a crash. Staff may offer a
 * colleague's listing that is live on Bayut or dubizzle (everyone sees those
 * since 8 Dec), but not one that is not live.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (120 applied),
 * run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-16-matchmaking-design.md "Data", "API"
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "12012012-0000-4000-8000-000000000001";
const ME = "12012012-0000-4000-8000-0000000000e1";
const COLLEAGUE = "12012012-0000-4000-8000-0000000000e2";
const STAFF = { employeeId: ME, seesAll: false };
const ACTOR = { employeeId: ME };

let owner;
let dbTurn;
let lib;
let n = 0;

async function contact() {
  n += 1;
  return (
    await owner.query(
      `insert into contacts (organization_id, wa_id, display_name, owner_employee_id) values ($1, $2, $3, $4) returning id`,
      [ORG, `97150000${String(n).padStart(4, "0")}`, `Buyer ${n}`, ME]
    )
  ).rows[0].id;
}

async function unit({ agent = COLLEAGUE, purpose = "rent" } = {}) {
  n += 1;
  return (
    await owner.query(
      `insert into property_units (organization_id, step, reference, agent_employee_id, purpose, price_aed, bedrooms, property_type, community)
       values ($1, 'S6', $2, $3, $4, 140000, 2, 'apartment', 'Dubai Hills Estate') returning id`,
      [ORG, `Tower ${n}`, agent, purpose]
    )
  ).rows[0].id;
}

const inTenant = (fn) => lib.withTenant(ORG, fn);

async function clear() {
  for (const table of ["property_deal_units", "workflow_moves", "property_deals", "unit_portals", "property_units", "contacts"]) {
    await owner.query(`delete from ${table} where organization_id = $1`, [ORG]);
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
     values ($1, 'wants-org', 'Wants Homes', '120001', '820001', 'Asia/Dubai', true)`,
    [ORG]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active)
     values ($1, $3, 'WA1', 'Nouman Hassan', true), ($2, $3, 'WA2', 'Rinal', true)`,
    [ME, COLLEAGUE, ORG]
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
    await owner.query(`delete from employees where organization_id = $1`, [ORG]);
    await owner.query(`delete from organizations where id = $1`, [ORG]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

test("a deal keeps what they want, and the board gives it back", db, async () => {
  const deal = await lib.createDeal(ORG, ACTOR, STAFF, {
    contactId: await contact(),
    purpose: "rent",
    budgetMinAed: 100000,
    budgetAed: 150000,
    wantCommunities: ["Dubai Hills", "JVC"],
    wantPropertyTypes: ["apartment"],
    wantBedroomsMin: 1,
    wantBedroomsMax: 2,
  });
  assert.equal(deal.budgetMinAed, 100000);
  assert.deepEqual(deal.wantCommunities, ["Dubai Hills", "JVC"]);
  assert.deepEqual(deal.wantPropertyTypes, ["apartment"]);
  assert.equal(deal.wantBedroomsMin, 1);
  assert.equal(deal.wantBedroomsMax, 2);

  const board = await lib.getBoard({ organizationId: ORG, timezone: "Asia/Dubai", viewer: STAFF });
  const onBoard = board.deals.find((d) => d.id === deal.id);
  assert.deepEqual(onBoard.wantCommunities, ["Dubai Hills", "JVC"]);
});

test("a deal that wants nothing says so with empty lists, not nulls", db, async () => {
  const deal = await lib.createDeal(ORG, ACTOR, STAFF, { contactId: await contact(), purpose: "sale" });
  assert.deepEqual([deal.wantCommunities, deal.wantPropertyTypes, deal.budgetMinAed, deal.wantBedroomsMin], [[], [], null, null]);
});

test("a range turned the wrong way round across two saves is refused in words", db, async () => {
  const deal = await lib.createDeal(ORG, ACTOR, STAFF, { contactId: await contact(), purpose: "rent", wantBedroomsMax: 2, budgetAed: 100000 });
  assert.deepEqual(await lib.updateDeal(ORG, ACTOR, STAFF, deal.id, { wantBedroomsMin: 3 }), { refused: "Bedrooms from is more than bedrooms to." });
  assert.deepEqual(await lib.updateDeal(ORG, ACTOR, STAFF, deal.id, { budgetMinAed: 120000 }), { refused: "Budget from is more than budget to." });
  const ok = await lib.updateDeal(ORG, ACTOR, STAFF, deal.id, { wantBedroomsMin: 3, wantBedroomsMax: 4 });
  assert.equal(ok.wantBedroomsMin, 3);
});

// Until 26 Dec 2026 anyone could offer a colleague's live listing, since everyone saw those. The owner:
// an agent sees only their own property, so they are offered, and offer, only their own.
test("staff may offer their own listings only, not a colleague's even when it is live; an admin any", db, async () => {
  const deal = await lib.createDeal(ORG, ACTOR, STAFF, { contactId: await contact(), purpose: "rent", budgetAed: 150000 });
  const liveOne = await unit();
  await owner.query(`insert into unit_portals (organization_id, unit_id, portal, wanted, remote_state, synced_at) values ($1, $2, 'dubizzle', true, 'live', now())`, [ORG, liveOne]);
  const draftOne = await unit();
  await owner.query(`insert into unit_portals (organization_id, unit_id, portal, wanted, remote_state, synced_at) values ($1, $2, 'bayut', true, 'unpublished', now())`, [ORG, draftOne]);
  const fromBayut = await unit();
  await owner.query(
    `update property_units set bayut_import_id = '9001', bayut_import = $2 where id = $1`,
    [fromBayut, { bayutId: "9001", bayutReference: "SFS-1", portals: { bayut: "active", dubizzle: null }, gone: false }]
  );

  for (const theirs of [liveOne, fromBayut, draftOne]) assert.equal(await lib.linkUnit(ORG, ACTOR, STAFF, deal.id, theirs), null);
  const mine = await unit({ agent: ME });
  assert.deepEqual((await lib.linkUnit(ORG, ACTOR, STAFF, deal.id, mine)).unitIds, [mine]);
  const admin = { employeeId: null, seesAll: true };
  assert.deepEqual((await lib.linkUnit(ORG, ACTOR, admin, deal.id, liveOne)).unitIds, [mine, liveOne]);
  // A team leader: their team's live ones too, never a draft of theirs.
  const leader = { ...STAFF, team: [COLLEAGUE] };
  assert.deepEqual((await lib.linkUnit(ORG, ACTOR, leader, deal.id, fromBayut)).unitIds, [mine, liveOne, fromBayut]);
  assert.equal(await lib.linkUnit(ORG, ACTOR, leader, deal.id, draftOne), null);
});

test("a made-up unit id is not found, never a server error", db, async () => {
  const deal = await lib.createDeal(ORG, ACTOR, STAFF, { contactId: await contact(), purpose: "rent" });
  assert.equal(await lib.linkUnit(ORG, ACTOR, STAFF, deal.id, "not-a-unit"), null);
});

test("a deal created with a range the wrong way round is refused in words", db, async () => {
  assert.deepEqual(await lib.createDeal(ORG, ACTOR, STAFF, { contactId: await contact(), purpose: "rent", wantBedroomsMin: 4, wantBedroomsMax: 2 }), {
    refused: "Bedrooms from is more than bedrooms to.",
  });
});
