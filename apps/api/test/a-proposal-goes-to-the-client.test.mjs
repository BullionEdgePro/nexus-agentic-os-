/**
 * A proposal goes to the client (16 Dec 2026): the units offered to a deal, in
 * one private link. Only units ready to advertise go in (the same rule as the
 * portals, or already live on Bayut or dubizzle); the rest are named with the
 * reason. The page never shows the owner, the notes or the card's reference;
 * a unit that closes drops out; a revoked link shows nothing; interest is kept
 * per unit.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (121 applied),
 * run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-16-proposals-design.md
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `12412412-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const AISHA = id(11);
const RINAL = id(12);
const SARA = id(31);
const OMAR = id(32);
const TODAY = "2026-12-16";
const aisha = { employeeId: AISHA };
const asAisha = { employeeId: AISHA, seesAll: false };
const asRinal = { employeeId: RINAL, seesAll: false };

let owner;
let dbTurn;
let lib;
let n = 0;

async function unit({ agent = AISHA, ready = true, step = "S9", price = 1000000, title = "Palm villa with beach access" } = {}) {
  n += 1;
  const unitId = id(100 + n);
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, community, property_type, bedrooms, purpose, price_aed,
                                 form_a_signed_on, permit_number, permit_expires_on, agent_employee_id, title, description,
                                 size_sqft, bathrooms, furnishing, sub_community, building, amenities, notes)
     values ($1, $2, $3, $4, 'Palm Jumeirah', 'villa', 4, 'sale', $5,
             '2026-10-28', '71450', $6, $7, $8,
             'A four-bedroom villa on the Palm with its own stretch of beach and a private pool.',
             5200, 5, 'furnished', 'Frond K', 'Signature Villas', array['private_pool'], 'Owner wants discretion')`,
    [unitId, SFS, step, `Signature Villas · unit ${n}`, price, ready ? "2099-10-27" : "2020-01-01", agent, title]
  );
  for (let i = 0; i < 3; i++) {
    await owner.query(
      `insert into unit_photos (organization_id, unit_id, position, bytes, width, height, size) values ($1, $2, $3, '\\xffd8ff', 2048, 1536, 3)`,
      [SFS, unitId, i]
    );
  }
  return unitId;
}

async function deal(contact = SARA) {
  n += 1;
  return (
    await owner.query(`insert into property_deals (organization_id, contact_id, step, purpose, budget_aed) values ($1, $2, 'D5', 'sale', 1100000) returning id`, [
      SFS,
      contact,
    ])
  ).rows[0].id;
}

const offer = (dealId, unitId) =>
  owner.query(`insert into property_deal_units (organization_id, deal_id, unit_id) values ($1, $2, $3)`, [SFS, dealId, unitId]);

const make = (dealId, opts = {}, viewer = asAisha) =>
  lib.createProposal(SFS, aisha, viewer, dealId, { currency: "AED", language: "en", showPrice: true, ...opts }, TODAY);

async function clear() {
  for (const table of ["deal_proposals", "property_deal_units", "property_deals", "unit_photos", "unit_portals", "property_units"]) {
    await owner.query(`delete from ${table} where organization_id = $1`, [SFS]);
  }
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
     values ($1, 'prop-sfs', 'SFS International', '912401', '812401', 'Asia/Dubai')`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, brn)
     values ($1, $3, 'PR1', 'Aisha Khan', '971500000001', '45678'), ($2, $3, 'PR2', 'Rinal', '971500000002', '34623')`,
    [AISHA, RINAL, SFS]
  );
  await owner.query(`insert into portal_settings (organization_id, orn) values ($1, '12345')`, [SFS]);
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, display_name, owner_employee_id)
     values ($1, $3, '971501112233', 'Sara Khan', $4), ($2, $3, '971501112244', 'Omar', $5)`,
    [SARA, OMAR, SFS, AISHA, RINAL]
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
    await owner.query(`delete from organizations where id = $1`, [SFS]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

test("the offered units that are ready go in; the others are named with the reason", db, async () => {
  const d = await deal();
  const ready = await unit();
  const expired = await unit({ ready: false, title: "Palm villa, permit lapsed" });
  await offer(d, ready);
  await offer(d, expired);
  const made = await make(d);
  assert.deepEqual(made.proposal.unitIds, [ready]);
  assert.match(made.token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(made.leftOut, [{ unitId: expired, title: "Palm villa, permit lapsed", reason: "a permit that has not expired" }]);
});

// Until 26 Dec 2026 a colleague's live listing went into any agent's proposal. The owner: an agent sees only
// their own property, so an agent sends their own; an admin sends any.
test("a colleague's listing live on Bayut goes in only for an admin, as Bayut shows it", db, async () => {
  const d = await deal();
  const theirs = await unit({ agent: RINAL, step: "S5", title: "Rinal's live villa" });
  await owner.query(`update property_units set bayut_import_id = '9001', bayut_import = $2 where id = $1`, [
    theirs,
    { bayutId: "9001", bayutReference: "SFS-1", portals: { bayut: "active", dubizzle: null }, photos: ["https://assets.bayut.com/1.jpg"], gone: false },
  ]);
  await offer(d, theirs);
  assert.deepEqual(await make(d), { refused: "The units on this deal are listed by another agent. Offer one of your own first." });
  const mine = await unit();
  await offer(d, mine);
  const own = await make(d);
  assert.deepEqual(own.proposal.unitIds, [mine]);
  assert.deepEqual(own.leftOut, [{ unitId: theirs, title: "another agent's unit", reason: "its own agent, or an admin, to send it" }], "never its name");
  assert.deepEqual((await make(d, {}, { ...asAisha, team: [RINAL] })).proposal.unitIds.sort(), [theirs, mine].sort(), "a team leader sends their team's");
  const made = await make(d, { unitIds: [theirs] }, { employeeId: null, seesAll: true });
  assert.deepEqual(made.proposal.unitIds, [theirs]);
  const { view } = await lib.proposalView(made.token);
  assert.equal(view.units[0].title, "Rinal's live villa");
  assert.deepEqual(view.units[0].photos, ["https://assets.bayut.com/1.jpg"]);
  assert.equal(view.units[0].agent.name, "Rinal");
  assert.equal(view.units[0].agent.brn, "34623");
});

test("nothing ready is refused in words; a deal outside the viewer's book is not found", db, async () => {
  const d = await deal();
  await offer(d, await unit({ ready: false }));
  assert.deepEqual(await make(d), { refused: "None of the offered units can be sent yet: a permit that has not expired." });
  const omars = await deal(OMAR);
  assert.equal(await make(omars), null);
});

test("the page shows what the portals show — never the owner, notes or the unit's own reference", db, async () => {
  const d = await deal();
  const u = await unit();
  await offer(d, u);
  const { token } = await make(d, { currency: "USD", language: "ar" });
  const { view } = await lib.proposalView(token);
  assert.equal(view.businessName, "SFS International");
  assert.equal(view.recipientFirstName, "Sara");
  assert.equal(view.currency, "USD");
  assert.equal(view.language, "ar");
  assert.equal(view.orn, "12345");
  assert.equal(view.contact.firstName, "Aisha");
  const [one] = view.units;
  assert.equal(one.unitId, u);
  assert.equal(one.priceAed, 1000000);
  assert.equal(one.permitNumber, "71450");
  assert.equal(one.photos.length, 3);
  assert.match(one.photos[0], new RegExp(`^${u}/[0-9a-f-]{36}$`));
  assert.doesNotMatch(JSON.stringify(view), /discretion|unit \d|Signature Villas/);
});

test("price hidden means no price on the page", db, async () => {
  const d = await deal();
  await offer(d, await unit());
  const { token } = await make(d, { showPrice: false });
  assert.equal((await lib.proposalView(token)).view.units[0].priceAed, null);
});

test("a unit that closes drops out; a revoked link shows nothing", db, async () => {
  const d = await deal();
  const a = await unit();
  const b = await unit();
  await offer(d, a);
  await offer(d, b);
  const made = await make(d);
  await owner.query(`update property_units set closed_at = now(), closed_reason = 'sold' where id = $1`, [a]);
  assert.deepEqual((await lib.proposalView(made.token)).view.units.map((x) => x.unitId), [b]);
  assert.equal(await lib.revokeProposal(SFS, asAisha, d, made.proposal.id), true);
  assert.equal(await lib.proposalView(made.token), null);
});

test("interest is kept per unit, once, and only for the proposal's units; the deal lists its proposals", db, async () => {
  const d = await deal();
  const a = await unit();
  await offer(d, a);
  const made = await make(d);
  const first = await lib.recordProposalInterest(made.token, a);
  assert.equal(first.first, true);
  assert.equal((await lib.recordProposalInterest(made.token, a)).first, false);
  assert.equal(await lib.recordProposalInterest(made.token, id(999)), null);
  const found = await lib.proposalView(made.token);
  await lib.noteProposalView(found.organizationId, found.proposalId);
  const [listed] = await lib.dealProposals(SFS, asAisha, d);
  assert.deepEqual(listed.interestedUnitIds, [a]);
  assert.equal(listed.viewCount, 1);
  assert.equal(listed.active, true);
  assert.equal(await lib.dealProposals(SFS, asRinal, d), null, "Rinal cannot see Sara's deal");
});

test("a photo comes only through a proposal that holds its unit", db, async () => {
  const d = await deal();
  const a = await unit();
  const other = await unit();
  await offer(d, a);
  const { token } = await make(d);
  const photoA = (await owner.query(`select id from unit_photos where unit_id = $1 order by position limit 1`, [a])).rows[0].id;
  const photoOther = (await owner.query(`select id from unit_photos where unit_id = $1 order by position limit 1`, [other])).rows[0].id;
  assert.ok(await lib.proposalPhoto(token, a, photoA));
  assert.equal(await lib.proposalPhoto(token, other, photoOther), null);
  assert.equal(await lib.proposalPhoto(token, a, photoOther), null);
});
