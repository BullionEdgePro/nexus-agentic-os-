/**
 * SFS staff CRM piece 3 (7 Dec 2026): a unit is added in one sitting with its
 * owner, once; "list on Bayut" takes it to Listing & ads and switches Bayut on,
 * or nothing moves; the Clients tab shows owners; tags live on a person's chats.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (118 applied),
 * run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §3
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "97979797-0000-4000-8000-000000000001";
const ME = "97979797-0000-4000-8000-0000000000e1";
const COLLEAGUE = "97979797-0000-4000-8000-0000000000e2";
const NUMBER = "979001";
const me = { employeeId: ME, seesAll: false };
const colleague = { employeeId: COLLEAGUE, seesAll: false };
const admin = { employeeId: null, seesAll: true };
const asMe = { employeeId: ME };

let owner;
let dbTurn;
let lib;
let n = 0;

async function person({ book = null, name = "Owner" } = {}) {
  n += 1;
  const id = `97979797-0000-4000-8000-1000000000${String(n).padStart(2, "0")}`;
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, channel, display_name, owner_employee_id)
     values ($1, $2, $3, 'whatsapp', $4, $5)`,
    [id, ORG, `97150979${String(n).padStart(4, "0")}`, `${name} ${n}`, book]
  );
  return id;
}

async function chat(contact, { employee = null, tags = [], minutesAgo = 0 } = {}) {
  const id = (
    await owner.query(
      `insert into conversations (organization_id, contact_id, channel, phone_number_id, employee_id, tags, status, opened_at)
       values ($1, $2, 'whatsapp', $3, $4, $5, 'open', now() - make_interval(mins => $6)) returning id`,
      [ORG, contact, NUMBER, employee, tags, minutesAgo]
    )
  ).rows[0].id;
  return id;
}

const unitInput = (ownerContactId, extra = {}) => ({
  reference: "Marina Gate 1204",
  community: "Dubai Marina",
  propertyType: "apartment",
  bedrooms: 2,
  bathrooms: 2,
  sizeSqft: 1200,
  priceAed: 120000,
  title: "Bright two bedroom apartment in Dubai Marina",
  description: "A two bedroom apartment of 1,200 sq ft in Dubai Marina, unfurnished, ready to move in.",
  formASignedOn: "2026-12-01",
  permitNumber: "7123456789",
  permitExpiresOn: "2030-06-01",
  ownerContactId,
  purpose: "rent",
  addKey: `key-${Math.random()}`,
  ...extra,
});

const add = (input, viewer = me, actor = asMe) => lib.addUnitFromForm(ORG, actor, viewer, input);
const switchOn = (viewer) => (unitId) => lib.setUnitPortal(ORG, unitId, "bayut", true, asMe, viewer, "2026-12-07");
const listNow = (unitId, viewer = me) => lib.listUnitNow(ORG, asMe, viewer, unitId, "2026-12-07", switchOn(viewer));

async function photos(unitId, count) {
  for (let i = 0; i < count; i++) {
    await owner.query(
      `insert into unit_photos (organization_id, unit_id, position, width, height, size, bytes) values ($1, $2, $3, 1600, 1200, 3, '\\x010203')`,
      [ORG, unitId, i]
    );
  }
}

async function clear() {
  for (const table of ["workflow_moves", "unit_photos", "unit_portals", "messages", "conversations", "property_units", "contacts", "portal_settings"]) {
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
     values ($1, 'add-unit-org', 'Add Unit Homes', $2, '879001', 'Asia/Dubai', true)`,
    [ORG, NUMBER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active, brn)
     values ($1, $3, 'AU1', 'Me Agent', true, '34623'), ($2, $3, 'AU2', 'Colleague Agent', true, '11111')`,
    [ME, COLLEAGUE, ORG]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

beforeEach(async () => {
  if (db.skip) return;
  await clear();
  await owner.query(`insert into portal_settings (organization_id, orn) values ($1, '12345')`, [ORG]);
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

/* Save ---------------------------------------------------------------- */

test("Save makes one draft on Classify unit, with its owner, purpose and the adder as agent", db, async () => {
  const o = await person({ book: ME });
  const result = await add(unitInput(o, { agentEmployeeId: COLLEAGUE }));
  assert.equal(result.repeated, false);
  const { unit } = result;
  assert.equal(unit.step, "S5");
  assert.equal(unit.purpose, "rent");
  assert.equal(unit.owner.contactId, o);
  assert.equal(unit.agent.id, ME, "staff are always the agent of what they add");
});

test("saving the same sitting twice gives the first unit back, not a second", db, async () => {
  const o = await person({ book: ME });
  const input = unitInput(o);
  const first = await add(input);
  const second = await add(input);
  assert.equal(second.repeated, true);
  assert.equal(second.unit.id, first.unit.id);
  const { rows } = await owner.query(`select count(*)::int as n from property_units where organization_id = $1`, [ORG]);
  assert.equal(rows[0].n, 1);
});

test("an admin may name another agent", db, async () => {
  const o = await person();
  const { unit } = await add(unitInput(o, { agentEmployeeId: COLLEAGUE }), admin, { adminId: null });
  assert.equal(unit.agent.id, COLLEAGUE);
});

test("a unit with no reference is refused and nothing is saved", db, async () => {
  const o = await person({ book: ME });
  const result = await add(unitInput(o, { reference: "  " }));
  assert.deepEqual(result, { refused: "A unit needs a reference." });
});

/* List now ------------------------------------------------------------- */

test("a complete draft goes to Listing & ads with Bayut switched on", db, async () => {
  const o = await person({ book: ME });
  const { unit } = await add(unitInput(o));
  await photos(unit.id, 3);
  const listed = await listNow(unit.id);
  assert.ok(!("refused" in listed), JSON.stringify(listed));
  assert.equal(listed.step, "S9");
  const { rows } = await owner.query(`select portal, wanted from unit_portals where unit_id = $1 order by portal`, [unit.id]);
  assert.ok(rows.some((r) => r.portal === "bayut" && r.wanted));
  const moves = await owner.query(`select kind, from_step, to_step from workflow_moves where unit_id = $1 order by at, kind`, [unit.id]);
  assert.deepEqual(moves.rows.map((m) => `${m.kind}:${m.from_step ?? ""}>${m.to_step}`), ["created:>S5", "moved:S5>S9"]);
});

test("a draft Bayut refuses stays on Classify unit, with nothing switched on", db, async () => {
  const o = await person({ book: ME });
  const { unit } = await add(unitInput(o));
  await photos(unit.id, 1);
  const listed = await listNow(unit.id);
  assert.ok("refused" in listed);
  assert.match(listed.refused, /2 more photos/);
  const { rows } = await owner.query(`select step from property_units where id = $1`, [unit.id]);
  assert.equal(rows[0].step, "S5");
  const portals = await owner.query(`select count(*)::int as n from unit_portals where unit_id = $1 and wanted`, [unit.id]);
  assert.equal(portals.rows[0].n, 0);
});

// Review fix (7 Dec 2026): in production every request already runs in one tenant
// transaction, so the refusal must undo the move inside it, not only on its own.
test("inside a request's transaction, a refused draft still stays on Classify unit", db, async () => {
  const o = await person({ book: ME });
  const { unit } = await add(unitInput(o));
  await photos(unit.id, 1);
  const listed = await lib.withTenant(ORG, () => listNow(unit.id));
  assert.ok("refused" in listed);
  const { rows } = await owner.query(`select step from property_units where id = $1`, [unit.id]);
  assert.equal(rows[0].step, "S5");
  const moves = await owner.query(`select count(*)::int as n from workflow_moves where unit_id = $1 and kind = 'moved'`, [unit.id]);
  assert.equal(moves.rows[0].n, 0);
});

test("a second request with the same sitting, racing the first, gets the first unit", db, async () => {
  const o = await person({ book: ME });
  const input = unitInput(o);
  // The first request has inserted its unit but not yet committed.
  const first = await owner.connect();
  try {
    await first.query("begin");
    const held = (
      await first.query(
        `insert into property_units (organization_id, step, reference, created_by_employee_id, agent_employee_id, add_key)
         values ($1, 'S5', 'Marina Gate 1204', $2, $2, $3) returning id`,
        [ORG, ME, input.addKey]
      )
    ).rows[0].id;
    const second = lib.withTenant(ORG, () => add(input));
    await new Promise((ok) => setTimeout(ok, 300)); // the second insert now waits on the first
    await first.query("commit");
    const result = await second;
    assert.equal(result.unit.id, held);
    assert.equal(result.repeated, true);
  } finally {
    first.release();
  }
  const { rows } = await owner.query(`select count(*)::int as n from property_units where add_key = $1`, [input.addKey]);
  assert.equal(rows[0].n, 1);
});

test("a draft with no rent or sale is told so", db, async () => {
  const o = await person({ book: ME });
  const { unit } = await add(unitInput(o, { purpose: null }));
  assert.deepEqual(await listNow(unit.id), { refused: "Choose rent or sale first." });
});

test("what a saved draft still needs never names the step itself", db, async () => {
  const o = await person({ book: ME });
  const { unit } = await add(unitInput(o));
  await photos(unit.id, 2);
  assert.deepEqual(await lib.unitListingMissing(ORG, me, unit.id, "2026-12-07"), ["1 more photo"]);
});

/* Owners ---------------------------------------------------------------- */

test("the owner search finds my clients by name and anyone by the exact number", db, async () => {
  const mine = await person({ book: ME, name: "Rashid" });
  const theirs = await person({ book: COLLEAGUE, name: "Rashid" });
  const byName = await lib.findOwners(ORG, me, "rash", null);
  assert.deepEqual(byName.map((m) => m.contactId), [mine]);
  const theirWa = (await owner.query(`select wa_id from contacts where id = $1`, [theirs])).rows[0].wa_id;
  const byNumber = await lib.findOwners(ORG, me, "", theirWa);
  assert.deepEqual(byNumber.map((m) => [m.contactId, m.inBook]), [[theirs, false]]);
  assert.deepEqual(await lib.contactByWaId(ORG, theirWa), { contactId: theirs, ownerEmployeeId: COLLEAGUE });
  assert.equal(await lib.ownerInBook(ORG, me, theirs), false);
  assert.equal(await lib.ownerInBook(ORG, me, mine), true);
});

/* Clients tab ------------------------------------------------------------ */

test("Clients: my owners with only the units I can open, and a colleague's owners stay theirs", db, async () => {
  const o = await person({ book: ME, name: "Aisha" });
  const other = await person({ book: COLLEAGUE, name: "Bilal" });
  await chat(o, { tags: ["Hot"] });
  const { unit } = await add(unitInput(o));
  await add(unitInput(o, { reference: "Colleague's unit" }), colleague, { employeeId: COLLEAGUE });
  await add(unitInput(other, { reference: "Bilal's flat" }), colleague, { employeeId: COLLEAGUE });
  const rows = await lib.listClients(ORG, me);
  assert.deepEqual(rows.map((r) => r.contactId), [o]);
  assert.deepEqual(rows[0].units.map((u) => [u.id, u.chip]), [[unit.id, "Draft"]]);
  assert.deepEqual(rows[0].tags, ["Hot"]);
  const all = await lib.listClients(ORG, admin);
  assert.equal(all.length, 2);
  assert.equal(all.find((r) => r.contactId === o).units.length, 2);
});

test("Clients: a listing brought in from Bayut shows as live on Bayut, not as a draft", db, async () => {
  const o = await person({ book: ME, name: "Imported" });
  const { unit } = await add(unitInput(o));
  await owner.query(`update property_units set bayut_import_id = 'b-777', bayut_import = '{}'::jsonb, bayut_imported_at = now() where id = $1`, [unit.id]);
  const rows = await lib.listClients(ORG, me);
  assert.deepEqual(rows.find((r) => r.contactId === o).units.map((u) => u.chip), ["Live on Bayut"]);
});

/* Tags on a person ------------------------------------------------------- */

test("tagging a person adds to their latest chat and removing clears every chat", db, async () => {
  const o = await person({ book: ME });
  const older = await chat(o, { tags: ["Urgent", "Hot"], minutesAgo: 600 });
  const latest = await chat(o, { tags: [], minutesAgo: 5 });
  const union = await lib.setPersonTags(ORG, me, o, ["Hot", "To do"]);
  assert.deepEqual(union, ["Hot", "To do"]);
  const { rows } = await owner.query(`select id, tags from conversations where contact_id = $1`, [o]);
  const tagsOf = (id) => rows.find((r) => r.id === id).tags;
  assert.deepEqual(tagsOf(older), ["Hot"]);
  assert.deepEqual(tagsOf(latest), ["To do"]);
});

test("a colleague's client is not mine to tag", db, async () => {
  const o = await person({ book: COLLEAGUE });
  await chat(o, { employee: COLLEAGUE });
  assert.equal(await lib.setPersonTags(ORG, me, o, ["Urgent"]), null);
});

test("an owner of a unit I list is mine to tag, and with no chat I am told so", db, async () => {
  const o = await person({ book: COLLEAGUE });
  await add(unitInput(o));
  assert.equal(await lib.setPersonTags(ORG, me, o, ["Urgent"]), "no-chat");
});

test("person tags are cleaned like a chat's", () => {
  assert.deepEqual(lib_cleanTags([" Hot ", "hot", "", "To do"]), ["Hot", "To do"]);
  assert.equal(lib_cleanTags("Hot"), null);
  assert.equal(lib_cleanTags(Array.from({ length: 16 }, (_, i) => `t${i}`)), null);
});

import { cleanTags as lib_cleanTags } from "../../../packages/db/src/clients-tab.ts";
