/**
 * Match alerts (16 Dec 2026, listing plus): a listing that went on Bayut or
 * dubizzle in the last day, or whose price dropped in the last day, and fits
 * an open deal's wants, tells that deal's agent — once for each deal, listing
 * and kind (a second drop to a new price tells again). A listing not on a
 * portal, a closed deal, a deal with no wants or no agent, and a unit already
 * offered to the deal tell nobody. Since 26 Dec 2026 nor does a colleague's
 * listing: an agent sees only their own, so the listings here are Aisha's own.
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

const id = (n) => `12512514-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const AISHA = id(11); // the buyer's agent
const BILAL = id(12); // another agent
const SARA = id(31);
const OMAR = id(32);
const LINA = id(33);
const DEAL = id(41); // Sara: sale, 2 bed, Dubai Marina, up to 1.5M
const CLOSED = id(42); // Omar: same wants, closed
const NOWANTS = id(43); // Lina: no wants
const FITS = id(51); // live on Bayut, new, fits
const OFFLINE = id(52); // fits but on no portal
const DEARER = id(53); // live, new, 2.0M: too dear
const OLD = id(54); // live, a week old, 1.6M (a stretch)
const TZ = "Asia/Dubai";

let owner;
let dbTurn;
let lib;

const live = async (unit) =>
  owner.query(`insert into unit_portals (organization_id, unit_id, portal, wanted, remote_ref, remote_state) values ($1, $2, 'bayut', true, $3, 'live')`, [
    SFS,
    unit,
    `ref-${unit.slice(-4)}`,
  ]);

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'match-alerts', 'SFS International', '912514', '812514', 'Asia/Dubai')`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $3, 'MA1', 'Aisha Khan', '971500000041', true), ($2, $3, 'MA2', 'Bilal', '971500000042', true)`,
    [AISHA, BILAL, SFS]
  );
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, display_name) values ($1, $4, '971501114001', 'Sara Khan'), ($2, $4, '971501114002', 'Omar Ali'), ($3, $4, '971501114003', 'Lina')`,
    [SARA, OMAR, LINA, SFS]
  );
  const unit = (uid, ref, price, building, age = "0 hours") =>
    owner.query(
      `insert into property_units (id, organization_id, step, reference, community, building, property_type, bedrooms, purpose, price_aed, agent_employee_id, title, created_at)
       values ($1, $2, 'S7', $3, 'Dubai Marina', $4, 'apartment', 2, 'sale', $5, $6, $7, now() - $8::interval)`,
      [uid, SFS, ref, building, price, AISHA, `2 bed in ${building}`, age]
    );
  await unit(FITS, "MA-1", 1400000, "Marina Gate 1");
  await unit(OFFLINE, "MA-2", 1400000, "Marina Gate 2");
  await unit(DEARER, "MA-3", 2000000, "Marina Gate 3");
  await unit(OLD, "MA-4", 1700000, "Marina Gate 4", "7 days");
  for (const u of [FITS, DEARER, OLD]) await live(u);
  const deal = (did, contact, wants, closed = false) =>
    owner.query(
      `insert into property_deals (id, organization_id, contact_id, step, purpose, agent_employee_id, budget_aed, want_communities, want_bedrooms_min, want_bedrooms_max, closed_at, closed_reason)
       values ($1, $2, $3, 'D3', 'sale', $4, $5, $6, $7, $8, $9, $10)`,
      [did, SFS, contact, AISHA, wants ? 1500000 : null, wants ? ["Dubai Marina"] : "{}", wants ? 2 : null, wants ? 2 : null, closed ? new Date() : null, closed ? "lost" : null]
    );
  await deal(DEAL, SARA, true);
  await deal(CLOSED, OMAR, true, true);
  await deal(NOWANTS, LINA, false);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  await dbTurn.query("select pg_advisory_unlock(20261102)");
  dbTurn.release();
  await owner.end();
});

test("a new listing on a portal that fits an open deal tells that deal's agent, once", db, async () => {
  const due = await lib.takeMatchAlerts(SFS, TZ);
  assert.deepEqual(
    due.map((a) => [a.employeeId, a.dealId, a.unitId, a.kind]),
    [[AISHA, DEAL, FITS, "new"]]
  );
  assert.match(due[0].text, /^New listing for Sara Khan: 2 bed in Marina Gate 1/);
  assert.match(due[0].text, /AED 1,400,000/);
  assert.deepEqual(await lib.takeMatchAlerts(SFS, TZ), [], "told once");
});

test("a price drop that brings a listing into the budget tells again, with the old and new price", db, async () => {
  await owner.query(`update property_units set price_aed = 1450000 where id = $1`, [OLD]);
  const due = await lib.takeMatchAlerts(SFS, TZ);
  assert.deepEqual(due.map((a) => [a.dealId, a.unitId, a.kind]), [[DEAL, OLD, "price_drop"]]);
  assert.match(due[0].text, /^Price dropped for Sara Khan: 2 bed in Marina Gate 4 is now AED 1,450,000 \(was AED 1,700,000\)/);
  assert.deepEqual(await lib.takeMatchAlerts(SFS, TZ), []);
  await owner.query(`update property_units set price_aed = 1400000 where id = $1`, [OLD]);
  assert.equal((await lib.takeMatchAlerts(SFS, TZ)).length, 1, "a second drop, to a new price, tells again");
  await owner.query(`update property_units set price_aed = 1500000 where id = $1`, [OLD]);
  assert.deepEqual(await lib.takeMatchAlerts(SFS, TZ), [], "a rise tells nobody");
});

test("a colleague's listing tells nobody, unless the deal's agent is the business's admin (26 Dec 2026)", db, async () => {
  const THEIRS = id(55);
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, community, building, property_type, bedrooms, purpose, price_aed, agent_employee_id, title)
     values ($1, $2, 'S7', 'MA-5', 'Dubai Marina', 'Marina Gate 5', 'apartment', 2, 'sale', 1400000, $3, '2 bed in Marina Gate 5')`,
    [THEIRS, SFS, BILAL]
  );
  await live(THEIRS);
  assert.deepEqual(await lib.takeMatchAlerts(SFS, TZ), []);
  await owner.query(`update employees set is_business_admin = true where id = $1`, [AISHA]);
  assert.deepEqual((await lib.takeMatchAlerts(SFS, TZ)).map((a) => a.unitId), [THEIRS]);
  await owner.query(`update employees set is_business_admin = false where id = $1`, [AISHA]);
});

test("a unit already offered to the deal is never sent as a match", db, async () => {
  await owner.query(`update property_units set price_aed = 1300000 where id = $1`, [FITS]);
  await owner.query(`insert into property_deal_units (organization_id, deal_id, unit_id) values ($1, $2, $3)`, [SFS, DEAL, FITS]);
  assert.deepEqual(await lib.takeMatchAlerts(SFS, TZ), []);
});
