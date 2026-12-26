/**
 * The live listings, each agent their own (8 Dec 2026; changed 26 Dec 2026).
 *
 * On 8 Dec the owner had every staff member see every live listing, and this
 * file asserted that. On 26 Dec the owner changed it: "same individual agent
 * should only see their own property and all agents listings can be in admin or
 * main crm". So an agent gets the ones they list or made, a team leader their
 * team's too, an admin every one. liveListings is every such open listing of the
 * business that is live on Bayut or dubizzle — brought in from Bayut or made in Nexus — with what the
 * portals show anyway (title, price, place, agent, Bayut reference, permit,
 * cover photo). Never the owner, the notes or the card's own reference; a card
 * opens only for the one who lists it (an admin: every one).
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (118 applied),
 * run with --test-concurrency=1.
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "97979797-0000-4000-8000-000000000001";
const OTHER_ORG = "97979797-0000-4000-8000-000000000002";
const ME = "97979797-0000-4000-8000-0000000000e1";
const COLLEAGUE = "97979797-0000-4000-8000-0000000000e2";
const AGENCY = "Sfs International Real Estate";
const photoUrl = (id) => `https://api.example/portal-photos/${id}.jpg`;
const STAFF = { employeeId: ME, seesAll: false };
const ADMIN = { employeeId: null, seesAll: true };

let owner;
let dbTurn;
let lib;
let n = 0;

async function newUnit({ org = ORG, agent = ME, createdBy = null, closed = false, ownerContact = null, ...fields } = {}) {
  n += 1;
  return (
    await owner.query(
      `insert into property_units (organization_id, step, reference, agent_employee_id, created_by_employee_id, owner_contact_id,
                                   notes, title, purpose, price_aed, bedrooms, bathrooms, size_sqft, property_type, community,
                                   sub_community, building, permit_number, closed_at, closed_reason, updated_at)
       values ($1, 'S6', $2, $3, $4, $5, 'Owner wants 4 cheques', $6, $7, $8, 2, 2, 1200, 'apartment', $9, $10, $11, $12, $13, $14,
               now() - make_interval(mins => $15))
       returning id`,
      [
        org, fields.reference ?? `Tower 1 · unit 140${n}`, agent, createdBy, ownerContact, fields.title ?? `Listing ${n}`,
        fields.purpose ?? "rent", fields.price ?? 150000, fields.community ?? "Dubai Hills Estate", fields.subCommunity ?? null,
        fields.building ?? "Park Heights", fields.permit ?? `7145${n}`, closed ? new Date() : null, closed ? "let" : null, fields.minutesAgo ?? n,
      ]
    )
  ).rows[0].id;
}

async function portal(unitId, { portal = "bayut", wanted = true, state, org = ORG } = {}) {
  await owner.query(
    `insert into unit_portals (organization_id, unit_id, portal, wanted, remote_state, synced_at) values ($1, $2, $3, $4, $5, now())`,
    [org, unitId, portal, wanted, state]
  );
}

async function photo(unitId, position = 0) {
  return (
    await owner.query(
      `insert into unit_photos (organization_id, unit_id, position, bytes, width, height, size)
       values ($1, $2, $3, '\\xffd8'::bytea, 2048, 1536, 2) returning id`,
      [ORG, unitId, position]
    )
  ).rows[0].id;
}

async function fromBayut(unitId, { bayut = "active", dubizzle = null, gone = false, ref = "SFS-1023" } = {}) {
  n += 1;
  const box = {
    bayutId: String(9000 + n), bayutReference: ref, portals: { bayut, dubizzle }, permitStatus: "approved",
    photos: ["https://assets.bayut.com/listing-images/1.jpg", "https://assets.bayut.com/listing-images/2.jpg"],
    updatedAt: "2026-12-01T10:00:00.000Z", seenAt: "2026-12-08T07:00:00.000Z", gone,
  };
  await owner.query(`update property_units set bayut_import_id = $2, bayut_import = $3 where id = $1`, [unitId, box.bayutId, box]);
}

const live = (viewer = STAFF, org = ORG) => lib.withTenant(org, () => lib.liveListings(org, viewer, { agencyName: AGENCY, photoUrl }));

async function clear() {
  for (const table of ["unit_photos", "unit_portals", "property_units", "contacts"]) {
    await owner.query(`delete from ${table} where organization_id = any($1)`, [[ORG, OTHER_ORG]]);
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
     values ($1, 'live-org', 'Live Homes', '979001', '879001', 'Asia/Dubai', true),
            ($2, 'live-other', 'Other Live Homes', '979002', '879002', 'Asia/Dubai', true)`,
    [ORG, OTHER_ORG]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active)
     values ($1, $3, 'LV1', 'Nouman Hassan', true), ($2, $3, 'LV2', 'Rinal', true)`,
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

test("a staff member sees only the live listings they list or made, never a colleague's (26 Dec 2026)", db, async () => {
  const mine = await newUnit({ agent: ME, title: "My 2-bed" });
  await portal(mine, { state: "live" });
  const theirs = await newUnit({ agent: COLLEAGUE, title: "Rinal's villa" });
  await portal(theirs, { portal: "dubizzle", state: "live" });
  const madeByMe = await newUnit({ agent: COLLEAGUE, createdBy: ME, title: "Made by me" });
  await portal(madeByMe, { state: "live" });

  const rows = await live();
  assert.deepEqual(rows.map((r) => [r.title, r.canOpen]).sort(), [["Made by me", true], ["My 2-bed", true]]);
  const all = await live(ADMIN);
  assert.equal(all.length, 3, "an admin sees everyone's");
  const villa = all.find((r) => r.unitId === theirs);
  assert.equal(villa.onBayut, false);
  assert.equal(villa.onDubizzle, true);
  assert.equal(villa.agentName, "Rinal");
  assert.equal(villa.source, "nexus");
});

test("a team leader sees their team's live listings too; a team member's card does not open for them", db, async () => {
  await portal(await newUnit({ agent: ME, title: "Mine" }), { state: "live" });
  await portal(await newUnit({ agent: COLLEAGUE, title: "My team's" }), { state: "live" });
  const rows = await live({ ...STAFF, team: [COLLEAGUE] });
  assert.deepEqual(rows.map((r) => [r.title, r.canOpen]).sort(), [["Mine", true], ["My team's", false]]);
});

test("draft, waiting, refused, off and closed listings and another business's are left out", db, async () => {
  for (const state of ["draft", "pending", "refused", "failed", "unpublished"]) await portal(await newUnit(), { state });
  await portal(await newUnit({ closed: true }), { state: "live" });
  await portal(await newUnit({ org: OTHER_ORG, agent: null }), { state: "live", org: OTHER_ORG });
  await fromBayut(await newUnit(), { bayut: "draft" });
  await fromBayut(await newUnit(), { bayut: "active", gone: true });
  await newUnit();
  assert.deepEqual(await live(), []);
});

test("it gives what the portals show, never the owner, the notes or the card's own reference", db, async () => {
  const unit = await newUnit({ agent: ME, title: "Bright 2-bed", price: 165000, subCommunity: "Park Heights 2", permit: "71450" });
  await portal(unit, { state: "live" });
  await portal(unit, { portal: "dubizzle", state: "live" });
  const [row] = await live();
  assert.deepEqual(Object.keys(row).sort(), [
    "agentName", "bathrooms", "bedrooms", "canOpen", "community", "cover", "fresh", "offPlan", "onBayut", "onDubizzle", "permitNumber", "place", "priceAed",
    "propertyType", "purpose", "reference", "sizeSqft", "source", "title", "unitId", "updatedAt",
  ]);
  assert.equal(row.title, "Bright 2-bed");
  assert.equal(row.priceAed, 165000);
  assert.equal(row.purpose, "rent");
  assert.equal(row.bedrooms, 2);
  assert.equal(row.sizeSqft, 1200);
  assert.equal(row.place, "Park Heights, Park Heights 2, Dubai Hills Estate");
  assert.equal(row.permitNumber, "71450");
  assert.match(row.reference, /^SFS-[0-9A-F]{8}$/, "the reference Bayut shows, not the card's");
  assert.doesNotMatch(JSON.stringify(row), /unit 14|cheques/);
});

test("a listing brought in from Bayut uses Bayut's reference and photo", db, async () => {
  const unit = await newUnit({ agent: ME });
  await fromBayut(unit, { bayut: "active", dubizzle: "active", ref: "SFS-1023" });
  const [row] = await live();
  assert.equal(row.source, "bayut");
  assert.equal(row.reference, "SFS-1023");
  assert.equal(row.cover, "https://assets.bayut.com/listing-images/1.jpg");
  assert.equal(row.onBayut, true);
  assert.equal(row.onDubizzle, true);
});

test("a Nexus listing's cover is its first photo's public address, only while it is wanted on a portal", db, async () => {
  const unit = await newUnit();
  await photo(unit, 1);
  const first = await photo(unit, 0);
  await portal(unit, { state: "live" });
  assert.equal((await live())[0].cover, photoUrl(first));

  const comingOff = await newUnit({ minutesAgo: 0 });
  await photo(comingOff, 0);
  await portal(comingOff, { state: "live", wanted: false });
  const row = (await live()).find((r) => r.unitId === comingOff);
  assert.equal(row.cover, null, "its photos are not public once nobody wants it on a portal");
});

test("an admin sees every agent's, and every card opens for them; newest change first", db, async () => {
  const older = await newUnit({ agent: COLLEAGUE, minutesAgo: 60 });
  await portal(older, { state: "live" });
  const newer = await newUnit({ agent: ME, minutesAgo: 5 });
  await portal(newer, { state: "live" });
  const rows = await live(ADMIN);
  assert.deepEqual(rows.map((r) => r.unitId), [newer, older]);
  assert.ok(rows.every((r) => r.canOpen));
  assert.deepEqual((await live()).map((r) => r.unitId), [newer], "the agent: theirs alone");
});

test("a preview that names nobody sees none, as on the board (26 Dec 2026)", db, async () => {
  await portal(await newUnit({ agent: ME }), { state: "live" });
  assert.deepEqual(await live({ employeeId: null, seesAll: false }), []);
});
