// Bayut listings come in (5 Dec 2026): with the business's switch on, every
// listing Bayut lists for its account becomes a board card — on Rent units or
// Sale units — kept up to date from Bayut each cycle, marked gone when it leaves
// Bayut, and NEVER written back by the sync (its id stays off unit_portals).
// Its Bayut and dubizzle switches cannot be turned on; the one write is a
// person's "Take off Bayut". Bayut is a scripted stand-in.
//
// Database cases run against the throwaway Postgres (see the-bayut-tables).
// Spec: docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const migration = (name) => readFileSync(join(root, "packages", "db", "migrations", name), "utf8");

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `11150000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(2);
const RIDA = id(11);
const KIRTHI = id(12);
const MADE = id(21); // a unit Nexus made and sent to Bayut: its Bayut id must never be brought in
const TOKEN = "sfs-live-token-0000-aaaa";
const TODAY = "2026-12-05";

function fakeRedis() {
  const kept = new Map();
  return {
    kept,
    async get(k) {
      return kept.get(k)?.value ?? null;
    },
    async set(k, v, mode, ex) {
      kept.set(k, { value: String(v), ex: mode === "EX" ? ex : null });
      return "OK";
    },
    async incrby(k, n) {
      const v = Number(kept.get(k)?.value ?? 0) + n;
      kept.set(k, { value: String(v), ex: kept.get(k)?.ex ?? null });
      return v;
    },
    async decrby(k, n) {
      return this.incrby(k, -n);
    },
    async expire(k, s) {
      const e = kept.get(k);
      if (!e) return 0;
      e.ex = s;
      return 1;
    },
  };
}

/** A listing as Bayut's list gives it. */
const listing = (bayutId, over = {}) => ({
  id: bayutId,
  reference: `SFS-${bayutId}`,
  title: { en: `Listing ${bayutId}` },
  description: { en: "A bright apartment with a balcony, close to the metro and the beach." },
  bedrooms: 2,
  bathrooms: 2,
  area: 1100,
  price: 150000,
  purpose: { en: "To Rent" },
  category: { title: { en: "Apartments" } },
  rental_details: { rent_frequency: "yearly" },
  furnishing_status: "unfurnished",
  permit: { number: `7145${bayutId}`, status: "approved" },
  location: { id: 14550, breadcrumb: { en: ["UAE", "Dubai", "Dubai Marina", "Marina Gate", "Marina Gate 2"] } },
  user_detail: { id: 2886753 },
  images: [{ url: `https://assets.bayut.com/listing-images/${bayutId}.jpg`, is_main: true }],
  portals: [
    { name: "bayut", state: "active" },
    { name: "dubizzle", state: "draft" },
  ],
  updated_at: "2026-12-01T10:00:00Z",
  ...over,
});

/** Bayut, scripted: its list (pages) and every call made. */
const calls = [];
let pages = [[]];
let failPage = null;
const unused = async (what) => {
  calls.push(what);
  return { ok: true, data: null };
};
const client = {
  agencies: () => unused("agencies"),
  users: () => unused("users"),
  locations: () => unused("locations"),
  amenities: async () => {
    calls.push("amenities");
    return { ok: true, data: [] };
  },
  create: () => unused("create"),
  update: () => unused("update"),
  publish: () => unused("publish"),
  remove: async (token, bayutId, portals) => {
    calls.push(`remove ${bayutId} ${portals.join(",")}`);
    return { ok: true, data: null };
  },
  show: () => unused("show"),
  rejected: async () => {
    calls.push("rejected");
    return { ok: true, data: [] };
  },
  list: async (token, agencyId, page) => {
    calls.push(`list ${page}`);
    if (failPage === page) return { ok: false, kind: "unreachable", message: "HTTP 502" };
    const items = (pages[page - 1] ?? []).map((l) => ({
      id: String(l.id),
      portals: l.portals.map((p) => ({ name: p.name, state: p.state })),
      listing: l,
    }));
    return { ok: true, data: { items, next: page < pages.length } };
  },
};

let owner;
let dbTurn;
let lib;
let sync;
let takeOff;
const redis = fakeRedis();
let clock = new Date("2026-12-05T08:00:00Z");
const run = () => sync.runBayutCycle({ client, redis, now: () => clock });
const reset = () => {
  calls.length = 0;
  failPage = null;
  for (const k of [...redis.kept.keys()]) if (k.startsWith("bayut-calls:")) redis.kept.delete(k);
};
const card = async (bayutId) =>
  (await owner.query(`select * from property_units where organization_id = $1 and bayut_import_id = $2`, [SFS, String(bayutId)])).rows[0];
const cards = async () =>
  (await owner.query(`select count(*)::int as n from property_units where organization_id = $1 and bayut_import_id is not null`, [SFS])).rows[0].n;
const writes = () => calls.filter((c) => /^(create|update|publish|remove)/.test(c));

before(async () => {
  if (db.skip) return;
  process.env.NEXUS_TOKEN_KEY = "a-test-only-token-key-of-at-least-32-chars";
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  for (const m of ["110-a-unit-goes-on-the-portals.sql", "111-a-key-for-property-finder.sql", "113-a-unit-goes-on-bayut.sql", "115-bayut-listings-come-in.sql"]) {
    await owner.query(migration(m));
  }
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, is_active)
     values ($1, 'byi-sfs', 'BYI SFS', '911152', '811152', 'Asia/Dubai', true)`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, email, whatsapp_number, brn) values
       ($1, $3, 'BYI1', 'Rida Komal', 'rida@sfs.ae', '971501115511', '45670'),
       ($2, $3, 'BYI2', 'Kirthi Girish', 'kirthi@sfs.ae', '971501115512', '45671')`,
    [RIDA, KIRTHI, SFS]
  );
  // A unit Nexus made, holding Bayut id 500 on its rows, not wanted any more and already off Bayut.
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, purpose) values ($1, $2, 'S6', 'Made in Nexus', 'rent')`,
    [MADE, SFS]
  );
  await owner.query(
    `insert into unit_portals (organization_id, unit_id, portal, wanted, remote_ref, remote_state)
     values ($1, $2, 'bayut', false, '500', 'unpublished'), ($1, $2, 'dubizzle', false, '500', 'unpublished')`,
    [SFS, MADE]
  );
  await owner.query(`insert into portal_settings (organization_id, orn) values ($1, '34502')`, [SFS]);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  sync = await import("../src/services/bayut-sync.ts");
  takeOff = await import("../src/services/bayut-take-off.ts");
  await lib.saveBayutConnection(SFS, { token: TOKEN, checkError: null, agencyId: 3001, agencyName: "Sfs International Real Estate" });
  await lib.linkBayutAgent(SFS, RIDA, { bayutUserId: 2886753, bayutUserName: "Rida Komal" });
  await lib.linkBayutAgent(SFS, KIRTHI, { bayutUserId: 2886751, bayutUserName: "Kirthi" });
});

after(async () => {
  if (db.skip) return;
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  if (dbTurn) {
    await dbTurn.query("select pg_advisory_unlock(20261102)");
    dbTurn.release();
  }
  await owner.end();
  await lib.getPool().end();
});

test("1. with the switch off nothing comes in, and Bayut's list is read only for the listings Nexus made", db, async () => {
  reset();
  pages = [[listing(9001)]];
  await run();
  assert.equal(await cards(), 0);
  assert.deepEqual((await lib.bayutImportSummary(SFS)).on, false);
});

test("2. switched on: each listing becomes a card on Rent units or Sale units; nothing is written to Bayut", db, async () => {
  reset();
  await lib.setBayutImport(SFS, true);
  pages = [
    [
      listing(9001),
      listing(9002, { purpose: "sale", price: 2100000, rental_details: null, user_detail: { id: 999 } }),
      listing(9003, { portals: [{ name: "bayut", state: "inactive" }, { name: "dubizzle", state: "inactive" }] }),
      listing(500), // Nexus's own
    ],
  ];
  await run();
  assert.deepEqual(writes(), [], "the sync wrote nothing to Bayut");
  assert.equal(await cards(), 2, "the inactive one and Nexus's own are left out");
  const rent = await card(9001);
  assert.equal(rent.step, "S6");
  assert.equal(rent.purpose, "rent");
  assert.equal(rent.reference, "Marina Gate 2 · SFS-9001");
  assert.equal(rent.title, "Listing 9001");
  assert.equal(Number(rent.price_aed), 150000);
  assert.equal(rent.permit_number, "71459001");
  assert.equal(rent.agent_employee_id, RIDA, "the Bayut user's linked agent");
  assert.deepEqual(rent.live_on, ["bayut"]);
  assert.equal(rent.bayut_location_id, 14550);
  assert.equal(rent.bayut_import.portals.dubizzle, "draft");
  assert.equal(rent.bayut_import.gone, false);
  assert.deepEqual(rent.bayut_import.photos, ["https://assets.bayut.com/listing-images/9001.jpg"]);
  const sale = await card(9002);
  assert.equal(sale.step, "S7");
  assert.equal(sale.agent_employee_id, null, "an unlinked Bayut user leaves the card without an agent");
  const portals = (await owner.query(`select count(*)::int as n from unit_portals where unit_id = $1`, [rent.id])).rows[0].n;
  assert.equal(portals, 0, "a brought-in card holds no Bayut ref the sync could act on");
  const summary = await lib.bayutImportSummary(SFS);
  assert.equal(summary.on, true);
  assert.equal(summary.cards, 2);
  assert.equal(summary.ranAt, clock.toISOString());
});

test("3. the board shows the box; the next cycle keeps Nexus's own edits while Bayut's listing is unchanged", db, async () => {
  reset();
  const before = await card(9001);
  await owner.query(`update property_units set title = 'Staff title', notes = 'Owner prefers calls', ejari_ready = true where id = $1`, [before.id]);
  pages = [[listing(9001, { portals: [{ name: "bayut", state: "active" }, { name: "dubizzle", state: "active" }] }), listing(9002, { purpose: "sale", rental_details: null, completion_status: "under-construction" })]];
  // A card saved before 26 Dec 2026 has no word on off-plan: the next sync gives it one, though Bayut's listing did not change.
  await owner.query(`update property_units set bayut_import = bayut_import - 'offPlan' - 'completion' where organization_id = $1`, [SFS]);
  await run();
  const live = await lib.withTenant(SFS, () => lib.liveListings(SFS, { employeeId: null, seesAll: true }, { agencyName: null, photoUrl: (p) => p }));
  assert.equal((await card(9002)).bayut_import.completion, "under-construction");
  assert.deepEqual(live.map((l) => [l.reference, l.offPlan]).sort(), [["SFS-9001", false], ["SFS-9002", true]]);
  const after = await card(9001);
  assert.equal(after.title, "Staff title", "Bayut's listing did not change, so its fields were not copied again");
  assert.equal(after.notes, "Owner prefers calls");
  assert.deepEqual(after.live_on, ["bayut", "dubizzle"], "dubizzle went live: its chip is added");
  const b = await lib.getBoard({ organizationId: SFS, timezone: "Asia/Dubai", viewer: { employeeId: null, seesAll: true } });
  const view = b.units.find((u) => u.id === after.id);
  assert.equal(view.bayutImport.bayutId, "9001");
  assert.equal(view.bayutImport.bayutReference, "SFS-9001");
  assert.deepEqual(view.bayutImport.portals, { bayut: "active", dubizzle: "active" });
  assert.equal(view.bayutImport.permitStatus, "approved");
  assert.equal("bayutUserId" in view.bayutImport, false, "the Bayut user stays in the database");
});

test("4. Bayut's own change copies the listing again; stage, notes and documents stay Nexus's", db, async () => {
  reset();
  pages = [[listing(9001, { price: 160000, title: { en: "Renovated" }, updated_at: "2026-12-05T07:00:00Z", user_detail: { id: 2886751 } }), listing(9002, { purpose: "sale", rental_details: null })]];
  await run();
  const after = await card(9001);
  assert.equal(after.title, "Renovated");
  assert.equal(Number(after.price_aed), 160000);
  assert.equal(after.notes, "Owner prefers calls");
  assert.equal(after.ejari_ready, true);
  assert.equal(after.step, "S6");
  assert.equal(after.agent_employee_id, KIRTHI, "Bayut moved it to another user: the card follows");
});

test("5. a part-read list marks nothing gone; the whole list without it marks it gone and closes the card; back on Bayut, it opens again", db, async () => {
  reset();
  pages = [[listing(9001)], [listing(9002, { purpose: "sale", rental_details: null })]];
  failPage = 2;
  await run();
  assert.equal((await card(9002)).bayut_import.gone, false, "page 2 could not be read: nothing is assumed");
  reset();
  pages = [[listing(9001)]];
  await run();
  const gone = await card(9002);
  assert.equal(gone.bayut_import.gone, true);
  assert.deepEqual(gone.live_on, []);
  assert.equal(await cards(), 2, "the card is kept, closed");
  assert.ok(gone.closed_at, "deleted on Bayut: the card leaves the board (10 Dec 2026)");
  assert.equal(gone.closed_reason, "withdrawn");
  assert.match(gone.notes, /Off Bayut and dubizzle/);
  assert.equal(gone.bayut_import.closedByNexus, true);
  reset();
  pages = [[listing(9001), listing(9002, { purpose: "sale", rental_details: null, updated_at: "2026-12-05T07:30:00Z" })]];
  await run();
  const back = await card(9002);
  assert.equal(back.bayut_import.gone, false, "back on Bayut: no longer gone");
  assert.equal(back.closed_at, null, "and back on the board");
  assert.equal(back.closed_reason, null);
  assert.match(back.notes, /Back on Bayut/);
  assert.equal(back.bayut_import.closedByNexus, undefined);
});

test("6. a brought-in card's Bayut and dubizzle switches cannot go on; off is allowed; Property Finder is unaffected by the rule", db, async () => {
  const unit = (await card(9001)).id;
  const admin = { adminId: null };
  const everyone = { employeeId: null, seesAll: true };
  for (const portal of ["bayut", "dubizzle"]) {
    const refused = await lib.setUnitPortal(SFS, unit, portal, true, { employeeId: RIDA }, everyone, TODAY);
    assert.match(refused.refused, /on Bayut already/);
    const off = await lib.setUnitPortal(SFS, unit, portal, false, { employeeId: RIDA }, everyone, TODAY);
    assert.equal(off.refused, undefined);
  }
  void admin;
});

test("7. another Bayut account's run writes nothing; the switch off stops it too", db, async () => {
  const card9001 = await card(9001);
  assert.equal(await lib.saveBayutImports(SFS, 4242, [], { wholeList: true, seenAt: clock }), null, "not the account the business is on");
  await lib.setBayutImport(SFS, false);
  assert.equal(await lib.saveBayutImports(SFS, 3001, [], { wholeList: true, seenAt: clock }), null, "switched off");
  assert.equal((await card(9001)).bayut_import.gone, card9001.bayut_import.gone);
  await lib.setBayutImport(SFS, true);
});

test("8. Take off Bayut: Bayut's soft delete on the portals it is on, recorded on the card", db, async () => {
  reset();
  const unit = (await card(9001)).id;
  const done = await takeOff.takeOffBayut(SFS, unit, { client, redis, now: () => clock });
  assert.deepEqual(done, { ok: true });
  assert.deepEqual(calls, ["remove 9001 bayut,dubizzle"]);
  const after = await card(9001);
  assert.deepEqual(after.bayut_import.portals, { bayut: "inactive", dubizzle: "inactive" });
  assert.equal(after.bayut_import.takenOffAt, clock.toISOString());
  assert.deepEqual(after.live_on, []);
  assert.deepEqual(await takeOff.takeOffBayut(SFS, MADE, { client, redis, now: () => clock }), { refused: "That card was not brought in from Bayut." });
});

test("9. Take off Bayut: Bayut's refusal is shown in its words; a 404 means it is already off", db, async () => {
  reset();
  const unit = (await card(9002)).id;
  const saved = client.remove;
  client.remove = async () => ({ ok: false, kind: "refused", message: "The action is not authorized." });
  assert.deepEqual(await takeOff.takeOffBayut(SFS, unit, { client, redis, now: () => clock }), { refused: "Bayut did not take it off: The action is not authorized." });
  assert.equal((await card(9002)).bayut_import.portals.bayut, "active", "nothing recorded");
  client.remove = async () => ({ ok: false, kind: "refused", message: "Not Found", notFound: true });
  assert.deepEqual(await takeOff.takeOffBayut(SFS, unit, { client, redis, now: () => clock }), { ok: true });
  assert.equal((await card(9002)).bayut_import.portals.bayut, "inactive");
  client.remove = saved;
});

// 6 Dec 2026: what the live cards showed. 89 of 150 had no agent because their
// Bayut user was linked after they came in; and every card brought in before
// descriptions were read as plain text still showed Profolio's HTML.
const AISHA = id(13);

test("10. an agent linked after the card came in is set on the next cycle; an agent a person chose is kept", db, async () => {
  reset();
  pages = [[listing(9001), listing(9002, { purpose: "sale", rental_details: null }), listing(9101, { user_detail: { id: 2999001 } })]];
  await run();
  assert.equal((await card(9101)).agent_employee_id, null, "nobody is linked to that Bayut user yet");
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, email, whatsapp_number, brn)
     values ($1, $2, 'BYI3', 'Aisha Khan', 'aisha@sfs.ae', '971501115513', '45672')`,
    [AISHA, SFS]
  );
  await lib.linkBayutAgent(SFS, AISHA, { bayutUserId: 2999001, bayutUserName: "Aisha" });
  reset();
  await run();
  assert.equal((await card(9101)).agent_employee_id, AISHA, "linked now: the card gets its agent, though Bayut's listing did not change");
  await owner.query(`update property_units set agent_employee_id = $2 where id = $1`, [(await card(9101)).id, RIDA]);
  reset();
  await run();
  assert.equal((await card(9101)).agent_employee_id, RIDA, "an agent already on the card is never replaced while Bayut's user stays the same");
});

test("11. a card brought in before plain text is copied again once, so Profolio's HTML becomes plain text", db, async () => {
  reset();
  const html = "<p>This 2-bedroom apartment&nbsp;has a <strong>balcony</strong>.</p><ul><li>Pool &amp; gym</li></ul>";
  pages = [[listing(9001), listing(9002, { purpose: "sale", rental_details: null }), listing(9201, { description: { en: html } })]];
  await run();
  const fresh = await card(9201);
  assert.equal(fresh.description, "This 2-bedroom apartment has a balcony.\n\n• Pool & gym");
  // As it was saved before 6 Dec: the raw HTML, and a box without the version.
  const { v, ...oldBox } = fresh.bayut_import;
  assert.ok(v >= 2, "a card brought in now carries the version");
  await owner.query(`update property_units set description = $2, bayut_import = $3 where id = $1`, [fresh.id, html, JSON.stringify(oldBox)]);
  reset();
  await run();
  const again = await card(9201);
  assert.equal(again.description, "This 2-bedroom apartment has a balcony.\n\n• Pool & gym", "copied again once, as plain text");
  assert.equal(again.bayut_import.v, v);
  await owner.query(`update property_units set description = 'Staff wrote this' where id = $1`, [again.id]);
  reset();
  await run();
  assert.equal((await card(9201)).description, "Staff wrote this", "only once: Bayut's listing did not change after that");
});

// 10 Dec 2026, the owner: "when they deleted on bayut its not been deleted on
// nexus" and "deleting propery in bayut profolio and nexus its not working".
// A listing Bayut shows off every portal (deleted or unpublished in Profolio)
// leaves the board; a card a person closes in Nexus comes off Bayut.

test("12. unpublished on every portal is off Bayut: the card closes; a new one that is off everywhere is not brought in", db, async () => {
  reset();
  pages = [[listing(9001), listing(9301)]];
  await run();
  assert.equal((await card(9301)).closed_at, null);
  reset();
  const off = [{ name: "bayut", state: "unpublished" }, { name: "dubizzle", state: "unpublished" }];
  pages = [[listing(9001), listing(9301, { portals: off, updated_at: "2026-12-10T06:00:00Z" }), listing(9302, { portals: off })]];
  await run();
  const closed = await card(9301);
  assert.ok(closed.closed_at, "deleted in Profolio: closed in Nexus");
  assert.equal(closed.closed_reason, "withdrawn");
  assert.deepEqual(closed.live_on, []);
  assert.equal(await card(9302), undefined, "never live: not brought in");
  assert.deepEqual(writes(), [], "nothing written to Bayut for it");
  const move = (await owner.query(`select kind, closed_reason, by_employee_id, by_admin_id from workflow_moves where unit_id = $1 and kind = 'closed'`, [closed.id])).rows;
  assert.deepEqual(move, [{ kind: "closed", closed_reason: "withdrawn", by_employee_id: null, by_admin_id: null }], "history: closed, by nobody (Nexus)");
});

const EVERYONE = { employeeId: null, seesAll: true };
const LIVE = [{ name: "bayut", state: "active" }, { name: "dubizzle", state: "active" }];
const later = (minutes) => (clock = new Date(clock.getTime() + minutes * 60_000));

test("13. closing a card that is live on Bayut takes it off Bayut and dubizzle by itself, once", db, async () => {
  // 28 Dec 2026, the owner: "if we delete the listing on nexus on bayut still showing it".
  reset();
  pages = [[listing(9001), listing(9401, { portals: LIVE }), listing(9402, { portals: LIVE })]];
  await run();
  const open = await card(9401);
  assert.deepEqual(await lib.closeUnit(SFS, { employeeId: RIDA }, EVERYONE, open.id, "withdrawn", null), { ok: true });
  reset();
  await sync.runBayutUnit(SFS, open.id, { client, redis, now: () => clock });
  assert.deepEqual(writes(), ["remove 9401 bayut,dubizzle"], "the unit's own job, soon after the close; the open card is not touched");
  const off = await card(9401);
  assert.deepEqual(off.bayut_import.portals, { bayut: "inactive", dubizzle: "inactive" });
  assert.deepEqual(off.live_on, []);
  assert.ok(off.closed_at);
  // Bayut's list still shows it live for a while: not asked again at once.
  reset();
  later(2);
  await run();
  assert.deepEqual(writes(), []);
  assert.equal((await card(9401)).bayut_import.closeTakesOff, true, "still watched until Bayut shows it off");
  // Half an hour later it is still there: asked again.
  reset();
  later(31);
  await run();
  assert.deepEqual(writes(), ["remove 9401 bayut,dubizzle"]);
  // Off on Bayut: finished with. Made live again in Profolio later, it is left alone.
  pages = [[listing(9001), listing(9402, { portals: LIVE })]];
  reset();
  later(2);
  await run();
  assert.equal((await card(9401)).bayut_import.closeTakesOff, undefined);
  pages = [[listing(9001), listing(9401, { portals: LIVE }), listing(9402, { portals: LIVE })]];
  reset();
  later(60);
  await run();
  await run();
  assert.deepEqual(writes(), []);
});

test("13b. a card closed before 28 Dec 2026 has no mark, and its listing is never touched", db, async () => {
  reset();
  const unit = (await card(9402)).id;
  await owner.query(`update property_units set closed_at = now(), closed_reason = 'withdrawn' where id = $1`, [unit]);
  later(60);
  await run();
  await sync.runBayutUnit(SFS, unit, { client, redis, now: () => clock });
  assert.deepEqual(writes(), []);
});

test("13c. a take-off Bayut refuses is said on the card, waited on, and asked again; one it never got is asked next cycle", db, async () => {
  reset();
  pages = [[listing(9001), listing(9403, { portals: LIVE }), listing(9404, { portals: LIVE })]];
  await run();
  const unit = (await card(9403)).id;
  await lib.closeUnit(SFS, { employeeId: RIDA }, EVERYONE, unit, "let", null);
  const saved = client.remove;
  let answer = { ok: false, kind: "unreachable", message: "HTTP 502" };
  client.remove = async (token, bayutId) => {
    calls.push(`remove ${bayutId}`);
    return answer;
  };
  reset();
  await run();
  assert.equal((await card(9403)).bayut_import.takeOffProblem, undefined, "no answer is not a refusal");
  answer = { ok: false, kind: "refused", message: "Not allowed." };
  reset();
  later(2);
  await run();
  assert.deepEqual(writes(), ["remove 9403"]);
  assert.equal((await card(9403)).bayut_import.takeOffProblem.message, "Not allowed.");
  const view = (await lib.bayutImportCard(SFS, EVERYONE, unit))?.bayutImport;
  if (view) assert.equal(view.takeOffProblem.message, "Not allowed.", "the card can show it");
  reset();
  later(2);
  await run();
  assert.deepEqual(writes(), [], "waits half an hour");
  client.remove = saved;
  reset();
  later(31);
  await run();
  assert.deepEqual(writes(), ["remove 9403 bayut,dubizzle"]);
  assert.equal((await card(9403)).bayut_import.takeOffProblem, undefined, "taken off: the refusal is forgotten");
});

test("14. Put back on Bayut: a listing taken off from Nexus is published again and its card opens", db, async () => {
  reset();
  pages = [[listing(9001), listing(9501, { portals: [{ name: "bayut", state: "active" }, { name: "dubizzle", state: "active" }] })]];
  await run();
  const unit = (await card(9501)).id;
  await lib.closeUnit(SFS, { employeeId: RIDA }, { employeeId: null, seesAll: true }, unit, "withdrawn", null);
  assert.deepEqual(await takeOff.takeOffBayut(SFS, unit, { client, redis, now: () => clock }), { ok: true });
  assert.deepEqual(await takeOff.putBackOnBayut(SFS, (await card(9001)).id, { client, redis, now: () => clock }), {
    refused: "It is already on Bayut.",
  });
  const saved = client.publish;
  const asked = [];
  // Exposure-based plan (7 Dec 2026): both portals at once is refused; Bayut alone carries dubizzle.
  client.publish = async (token, bayutId, portals) => {
    asked.push(`publish ${bayutId} ${portals.join(",")}`);
    return portals.length > 1
      ? { ok: false, kind: "refused", message: "Your agency is on an Exposure-based plan." }
      : { ok: true, data: null };
  };
  reset();
  assert.deepEqual(await takeOff.putBackOnBayut(SFS, unit, { client, redis, now: () => clock }), { ok: true });
  client.publish = saved;
  assert.deepEqual(asked, ["publish 9501 bayut,dubizzle", "publish 9501 bayut"]);
  const after = await card(9501);
  assert.equal(after.closed_at, null, "back on the board");
  assert.equal(after.bayut_import.takenOffAt, undefined);
  assert.deepEqual(after.bayut_import.portals, { bayut: "pending", dubizzle: "pending" });
  assert.match(after.notes, /Put back on Bayut/);
  client.publish = async () => ({ ok: false, kind: "refused", message: "Permit is not valid." });
  await takeOff.takeOffBayut(SFS, unit, { client, redis, now: () => clock });
  assert.deepEqual(await takeOff.putBackOnBayut(SFS, unit, { client, redis, now: () => clock }), {
    refused: "Bayut did not put it back: Permit is not valid.",
  });
  client.publish = saved;
});

// 10 Dec 2026, live: staff re-listed taken-off listings as new units on the same permits.
test("15. Put back is refused while another open unit's listing on the same permit is on Bayut", db, async () => {
  reset();
  const ACTIVE = [{ name: "bayut", state: "active" }, { name: "dubizzle", state: "active" }];
  pages = [[listing(9001), listing(9601, { portals: ACTIVE }), listing(9602, { portals: ACTIVE, permit: { number: "71459601", status: "approved" } })]];
  await run();
  const unit = (await card(9601)).id;
  assert.deepEqual(await takeOff.takeOffBayut(SFS, unit, { client, redis, now: () => clock }), { ok: true });
  reset();
  const answer = await takeOff.putBackOnBayut(SFS, unit, { client, redis, now: () => clock });
  assert.match(answer.refused, /^Permit 71459601 is already on Bayut for /);
  assert.deepEqual(writes(), [], "Bayut is not asked");
});

// Review, 10 Dec 2026: a card a person closed (let, sold) stays closed when its listing is live again.
test("16. only a card Nexus closed opens again by itself; one a person closed stays closed", db, async () => {
  reset();
  const ACTIVE = [{ name: "bayut", state: "active" }, { name: "dubizzle", state: "active" }];
  const OFF = [{ name: "bayut", state: "inactive" }, { name: "dubizzle", state: "inactive" }];
  pages = [[listing(9001), listing(9701, { portals: ACTIVE }), listing(9702, { portals: ACTIVE })]];
  await run();
  await lib.closeUnit(SFS, { employeeId: RIDA }, { employeeId: null, seesAll: true }, (await card(9701)).id, "let", null);
  pages = [[listing(9001), listing(9701, { portals: OFF }), listing(9702, { portals: OFF })]];
  await run();
  assert.equal((await card(9702)).closed_reason, "withdrawn", "Nexus closed the one that left Bayut");
  pages = [[listing(9001), listing(9701, { portals: ACTIVE }), listing(9702, { portals: ACTIVE })]];
  await run();
  assert.equal((await card(9702)).closed_at, null, "Nexus opens what Nexus closed");
  const let_ = await card(9701);
  assert.ok(let_.closed_at, "the let card stays closed");
  assert.equal(let_.closed_reason, "let");
});

// Review, 10 Dec 2026: Bayut may take a while to show a listing put back; the next cycle must not close it again.
test("17. a card just put back is not closed again while Bayut has not shown it yet", db, async () => {
  reset();
  const ACTIVE = [{ name: "bayut", state: "active" }, { name: "dubizzle", state: "active" }];
  const OFF = [{ name: "bayut", state: "inactive" }, { name: "dubizzle", state: "inactive" }];
  pages = [[listing(9001), listing(9801, { portals: ACTIVE })]];
  await run();
  const unit = (await card(9801)).id;
  await takeOff.takeOffBayut(SFS, unit, { client, redis, now: () => clock });
  pages = [[listing(9001), listing(9801, { portals: OFF })]];
  await run();
  const saved = client.publish;
  client.publish = async () => ({ ok: true, data: null });
  reset();
  assert.deepEqual(await takeOff.putBackOnBayut(SFS, unit, { client, redis, now: () => clock }), { ok: true });
  client.publish = saved;
  await run();
  assert.equal((await card(9801)).closed_at, null, "still open: Bayut is checking it");
  clock = new Date(clock.getTime() + 31 * 60_000);
  await run();
  assert.ok((await card(9801)).closed_at, "after 30 minutes off Bayut, it is closed as before");
});

// 28 Dec 2026, the owner: whatever staff do in Nexus goes to Bayut and dubizzle too.
/** A listing with all Bayut's answer can hold, as its live answers do. */
const full = (bayutId, over = {}) =>
  listing(bayutId, {
    title: { en: `Listing ${bayutId}`, ar: "شقة" },
    description: { en: "<p>Bright <strong>flat</strong></p><p>Near the metro</p>", ar: "<p>شقة</p>" },
    category: { id: 3, title: { en: "Villa" }, parent_title: "Residential" },
    bedrooms: -1, area: 412.47, area_unit: "sqft", maids_rooms: null, completion_status: "under-construction", completion_date: null, offplan_details: { sale_type: "new" },
    purpose: { en: "For Sale" }, rental_details: undefined, sale_details: { financing_available: "yes", financing_institute: null }, furnishing_status: "furnished",
    amenities: [{ id: 99, title: { en: "Serviced" }, value: "true" }, { id: 7, title: { en: "Sauna" }, value: "1" }],
    images: [{ url: "https://assets.bayut.com/listing-images/a", is_main: false }, { url: "https://assets.bayut.com/listing-images/b", is_main: true }],
    verification_state: "truchecked", videos: [], comment: null, portals: LIVE, ...over,
  });
/** Bayut as it stores: an update replaces the whole listing with what was sent. */
const stored = new Map();
let updateAnswer = null;
let forgets = [];
const sentBodies = [];
client.property = async (token, bayutId) => (calls.push(`property ${bayutId}`), { ok: true, data: structuredClone(stored.get(String(bayutId))) });
const plainUpdate = async (token, bayutId, b) => {
  calls.push(`update ${bayutId}`);
  sentBodies.push(b);
  if (updateAnswer) return updateAnswer;
  // As Bayut answered on 28 Dec 2026.
  if (b.offplan_details || b.sale_details?.sale_type) return { ok: false, kind: "refused", message: "Off-plan sale type cannot be set for Dubai properties." };
  if (b.rental_details?.vacating_notice_period === 0) return { ok: false, kind: "refused", message: "Vacating notice period must be at least 1 month." };
  const old = stored.get(String(bayutId));
  const next = {
    ...old, title: b.title, description: b.description, price: b.price, area: b.area, bedrooms: b.bedrooms ?? null, bathrooms: b.bathrooms ?? null, furnishing_status: b.furnishing_status ?? null,
    completion_status: b.construction_status, sale_details: b.sale_details, rental_details: b.rental_details, user_detail: { id: b.user_id },
    location: { ...old.location, id: b.location_id }, permit: { ...old.permit, number: b.permit_number }, amenities: b.amenities, images: b.images.map((i) => ({ url: i.path, is_main: i.is_main })),
    updated_at: new Date(clock.getTime()).toISOString(),
  };
  for (const k of forgets) next[k] = [];
  stored.set(String(bayutId), next);
  return { ok: true, data: null };
};
const edit = async (unit, fields) => lib.updateUnit(SFS, { employeeId: RIDA }, EVERYONE, unit, fields);
const bringIn = async (...ls) => {
  client.update = plainUpdate;
  updateAnswer = null;
  forgets = [];
  sentBodies.length = 0;
  for (const l of ls) stored.set(String(l.id), l);
  pages = [[listing(9001), ...ls]];
  reset();
  later(2);
  await run();
  reset();
  return (await card(ls[0].id)).id;
};
const relist = () => (pages = [[listing(9001), ...[...stored.values()].filter((l) => pages[0].some((p) => p.id === l.id))]]);

test("20. a price changed in Nexus reaches Bayut, with everything else of the listing sent back as it was", db, async () => {
  const unit = await bringIn(full(9901));
  const was = structuredClone(stored.get("9901"));
  await edit(unit, { priceAed: 175000, notes: "ask the owner", title: "Listing 9901" });
  assert.deepEqual((await card(9901)).bayut_import.edits.fields, ["priceAed"], "a note is Nexus's own, and an unchanged title is no change");
  await sync.runBayutUnit(SFS, unit, { client, redis, now: () => clock });
  assert.deepEqual(calls.filter((c) => /property|update|publish|create/.test(c)), ["property 9901", "update 9901", "property 9901"], "nothing is published: no credits");
  assert.deepEqual(sentBodies[0], {
    reference: "SFS-9901", user_id: 2886753, title: was.title, description: was.description, purpose: "sale", category: "villas", location_id: 14550, price: 175000, area: 412.47, bedrooms: -1, bathrooms: 2,
    furnishing_status: "furnished", construction_status: "under-construction", permit_number: "71459901", sale_details: { financing_available: "yes" },
    amenities: [{ id: "99", value: "true" }, { id: "7", value: "1" }],
    images: [{ path: "https://assets.bayut.com/listing-images/a", is_main: false }, { path: "https://assets.bayut.com/listing-images/b", is_main: true }],
  });
  const after = await card(9901);
  assert.equal(after.bayut_import.edits, undefined);
  assert.equal(after.bayut_import.beforeEdit.price, 150000, "Bayut's copy from before is kept");
  relist();
  reset();
  later(2);
  await run();
  assert.deepEqual(writes(), [], "sent once");
  assert.equal(Number((await card(9901)).price_aed), 175000);
  assert.equal((await card(9901)).notes, "ask the owner");
});

test("21. words keep their paragraphs and Arabic stays; an unlinked agent, no price, or a detail Nexus cannot send back changes nothing", db, async () => {
  const unit = await bringIn(full(9902));
  await edit(unit, { description: "One <b> & two\n\nThree\nFour" });
  await run();
  assert.deepEqual(sentBodies[0].description, { en: "<p>One &lt;b&gt; &amp; two</p><p>Three<br>Four</p>", ar: "<p>شقة</p>" });
  relist();
  later(2);
  await run();
  assert.equal((await card(9902)).description, "One <b> & two\n\nThree\nFour", "read back as it was typed");
  const says = async (fields, words) => {
    sentBodies.length = 0;
    await edit(unit, fields);
    reset();
    later(2);
    await run();
    assert.equal(sentBodies.length, 0);
    assert.match((await card(9902)).bayut_import.editProblem.message, words);
    reset();
    later(2);
    await run();
    assert.ok(!calls.includes("property 9902"), "waits for the next edit");
  };
  await says({ priceAed: null }, /needs a price/);
  stored.set("9902", { ...stored.get("9902"), completion_date: "2028-11-30" });
  await says({ priceAed: 160000 }, /cannot send back \(completion date\)/);
  const view = await lib.bayutImportCard(SFS, EVERYONE, unit);
  assert.match(view.bayutImport.editProblem.message, /completion date/);
  assert.equal(view.bayutImport.beforeEdit, undefined, "the kept copy stays in the database");
});

test("22. Bayut's own change does not undo an edit still on its way; a refusal is said; no answer is asked again", db, async () => {
  const unit = await bringIn(full(9903));
  updateAnswer = { ok: false, kind: "unreachable", message: "HTTP 502" };
  await edit(unit, { priceAed: 199000 });
  stored.set("9903", { ...stored.get("9903"), bathrooms: 4, price: 151000, updated_at: "2026-12-20T10:00:00Z" });
  relist();
  await run();
  let c = await card(9903);
  assert.deepEqual([Number(c.price_aed), c.bathrooms, c.bayut_import.edits.fields], [199000, 4, ["priceAed"]]);
  updateAnswer = { ok: false, kind: "refused", message: "The price is not valid." };
  reset();
  later(2);
  await run();
  assert.equal((await card(9903)).bayut_import.editProblem.message, "The price is not valid.");
  updateAnswer = null;
  reset();
  await edit(unit, { priceAed: 198000, propertyType: "townhouse" });
  await run();
  c = await card(9903);
  assert.equal(stored.get("9903").price, 198000);
  assert.equal(stored.get("9903").bathrooms, 4, "Bayut's newer change is kept");
  assert.match(c.bayut_import.editProblem.message, /property type cannot be changed on Bayut\. Everything else was updated/);
});

test("23. when Bayut loses something of an edited listing it is said, and nothing more is sent", db, async () => {
  const unit = await bringIn(full(9904));
  forgets = ["amenities"];
  await edit(unit, { priceAed: 180000 });
  await run();
  const c = await card(9904);
  assert.match(c.bayut_import.editProblem.message, /did not keep: amenities/);
  assert.equal(c.bayut_import.beforeEdit.amenities.length, 2);
  reset();
  later(60);
  await run();
  assert.deepEqual(writes(), []);
});

test("24. a rental keeps its terms, and a closed card's edit is never sent", db, async () => {
  const rent = full(9905, {
    purpose: { en: "For Rent" }, sale_details: undefined, offplan_details: { sale_type: null }, completion_status: "completed",
    rental_details: { rent_frequency: "yearly", occupancy_status: "vacant", minimum_contract_period: "12", vacating_notice_period: 0, number_of_cheques: null },
  });
  const unit = await bringIn(rent);
  await edit(unit, { priceAed: 90000 });
  await run();
  assert.deepEqual(sentBodies[0].rental_details, { rent_frequency: "yearly", occupancy_status: "vacant", minimum_contract_period: 12 });
  assert.equal(sentBodies[0].offplan_details, undefined);
  assert.equal((await card(9905)).bayut_import.editProblem, undefined);
  await edit(unit, { priceAed: 91000 });
  await lib.closeUnit(SFS, { employeeId: RIDA }, EVERYONE, unit, "let", null);
  sentBodies.length = 0;
  reset();
  await sync.runBayutUnit(SFS, unit, { client, redis, now: () => clock });
  assert.deepEqual([sentBodies.length, writes()], [0, ["remove 9905 bayut,dubizzle"]]);
});
