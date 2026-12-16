/**
 * REM's pipeline columns (16 Dec 2026): every board column shows its card
 * count and an AED total (asking prices of listings, budgets of buyers), and an
 * admin can set a stage limit: a column holding more than its limit turns red.
 *
 * Real database half: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (127 applied).
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { REAL_ESTATE_WORKFLOW, boardColumns, columnAed, overLimit, parseStageLimit } from "@nexus/shared";

const STEP = boardColumns(REAL_ESTATE_WORKFLOW, "demand")[0].id;

test("a column's AED: listings by asking price, buyers by budget, blanks count nothing", () => {
  assert.equal(
    columnAed([
      { kind: "unit", priceAed: 1400000 },
      { kind: "unit", priceAed: null },
      { kind: "deal", budgetAed: 900000 },
    ]),
    2300000
  );
  assert.equal(columnAed([]), 0);
});

test("over its limit only when it holds more than the limit; no limit, never over", () => {
  assert.equal(overLimit(6, 5), true);
  assert.equal(overLimit(5, 5), false);
  assert.equal(overLimit(50, null), false);
  assert.equal(overLimit(50, undefined), false);
});

test("a limit is a whole number 1 to 500 on a step that takes cards; empty clears it", () => {
  assert.deepEqual(parseStageLimit({ step: STEP, limit: 5 }, REAL_ESTATE_WORKFLOW), { ok: true, value: { step: STEP, limit: 5 } });
  assert.deepEqual(parseStageLimit({ step: STEP, limit: "12" }, REAL_ESTATE_WORKFLOW), { ok: true, value: { step: STEP, limit: 12 } });
  assert.deepEqual(parseStageLimit({ step: STEP, limit: null }, REAL_ESTATE_WORKFLOW), { ok: true, value: { step: STEP, limit: null } });
  assert.deepEqual(parseStageLimit({ step: STEP, limit: "" }, REAL_ESTATE_WORKFLOW), { ok: true, value: { step: STEP, limit: null } });
  for (const bad of [{ step: "Z9", limit: 3 }, { step: STEP, limit: 0 }, { step: STEP, limit: 501 }, { step: STEP, limit: 2.5 }, { step: STEP, limit: "lots" }, {}]) {
    assert.equal(parseStageLimit(bad, REAL_ESTATE_WORKFLOW).ok, false, JSON.stringify(bad));
  }
});

// ---- the database half -------------------------------------------------------------------

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const ORG = "12712712-0000-4000-8000-000000000001";
const OTHER = "12712712-0000-4000-8000-000000000002";
let owner;
let dbTurn;
let lib;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = any($1::uuid[])`, [[ORG, OTHER]]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'limits-a', 'Limits A', '912701', '812701', 'Asia/Dubai'), ($2, 'limits-b', 'Limits B', '912702', '812702', 'Asia/Dubai')`,
    [ORG, OTHER]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});
beforeEach(async () => {
  if (db.skip) return;
  await owner.query(`delete from board_stage_limits where organization_id = any($1::uuid[])`, [[ORG, OTHER]]);
});
after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id = any($1::uuid[])`, [[ORG, OTHER]]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

test("a limit is kept per business, changed in place, and cleared", db, async () => {
  await lib.setStageLimit(ORG, STEP, 5);
  await lib.setStageLimit(ORG, STEP, 8);
  await lib.setStageLimit(OTHER, STEP, 2);
  assert.deepEqual(await lib.stageLimits(ORG), { [STEP]: 8 });
  assert.deepEqual(await lib.stageLimits(OTHER), { [STEP]: 2 });
  await lib.setStageLimit(ORG, STEP, null);
  assert.deepEqual(await lib.stageLimits(ORG), {});
});

test("the board carries the business's limits", db, async () => {
  await lib.setStageLimit(ORG, STEP, 4);
  const board = await lib.getBoard({ organizationId: ORG, timezone: "Asia/Dubai", viewer: { employeeId: null, seesAll: true } });
  assert.deepEqual(board.stageLimits, { [STEP]: 4 });
});
