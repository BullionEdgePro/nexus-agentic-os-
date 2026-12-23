/**
 * The AI desk manager's writes (23 Dec 2026): the desk's own update, move and
 * close take the AI as actor, with its limits in the data layer. It records no
 * payment and no legal fee; the lane's gates hold for it as for anyone; a
 * person's move, close or reassignment holds it off for 30 minutes; staff may
 * reopen only what the AI closed; and its conflict decision stamps the check.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (139 applied),
 * run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `13900000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STAFF_L = id(11);
const STAFF_P = id(12);
const STAFF_A = id(13);
const ADMIN = id(14);
const AI = { ai: true };
const jana = { employeeId: STAFF_L };
const peter = { employeeId: STAFF_P };
const admin = { adminId: ADMIN };

let owner;
let dbTurn;
let lib;
let LEGAL; // juris-prime-legal
let PRIME; // juris-prime
let ABR;
const createdOrgs = [];
const contacts = [];

/** A client of `org` with a file just opened on `lane`. */
async function opened(org, by, lane, n, extra = {}) {
  const { rows } = await owner.query(
    `insert into contacts (organization_id, wa_id, display_name) values ($1, $2, $3) returning id`,
    [org, `9715074639${String(n).padStart(2, "0")}`, `AIW Client ${n}`]
  );
  contacts.push(rows[0].id);
  const made = await lib.openFile(org, by, { contactId: rows[0].id, lane, ...extra });
  return made.file;
}

const row = async (fileId) => (await owner.query(`select * from client_files where id = $1`, [fileId])).rows[0];
const minutesAhead = (at) => (Date.parse(at) - Date.now()) / 60_000;
const heldAbout30 = (at) => assert.ok(minutesAhead(at) > 29 && minutesAhead(at) <= 30.5, `held until ${at}`);

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261201)");
  const { rows: made } = await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'juris-prime-legal', 'AIW Legal', '913900', '813900', 'Asia/Dubai'),
            ($2, 'juris-prime', 'AIW Prime', '913900', '813900', 'Asia/Dubai'),
            ($3, 'abr', 'AIW ABR', '913901', '813901', 'Asia/Dubai')
     on conflict (slug) do nothing returning id`,
    [id(1), id(2), id(3)]
  );
  createdOrgs.push(...made.map((r) => r.id));
  const orgs = (await owner.query(`select id, slug from organizations where slug in ('juris-prime-legal', 'juris-prime', 'abr')`)).rows;
  LEGAL = orgs.find((r) => r.slug === "juris-prime-legal").id;
  PRIME = orgs.find((r) => r.slug === "juris-prime").id;
  ABR = orgs.find((r) => r.slug === "abr").id;
  await owner.query(`delete from contacts where wa_id like '9715074639%'`);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name)
     values ($1, $4, 'AIW1', 'Jana'), ($2, $5, 'AIW2', 'Peter'), ($3, $4, 'AIW3', 'Amal')`,
    [STAFF_L, STAFF_P, STAFF_A, LEGAL, PRIME]
  );
  await owner.query(`insert into admins (id, email, full_name, password_hash, is_active) values ($1, 'aiw-admin@localhost.test', 'AIW Admin', 'x', true)`, [ADMIN]);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  await owner.query(`delete from contacts where id = any($1::uuid[])`, [contacts]);
  await owner.query(`delete from employees where id in ($1, $2, $3)`, [STAFF_L, STAFF_P, STAFF_A]);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  if (createdOrgs.length) await owner.query(`delete from organizations where id = any($1::uuid[])`, [createdOrgs]);
  await dbTurn.query("select pg_advisory_unlock(20261201)");
  dbTurn.release();
  await owner.end();
  await lib.getPool().end();
});

test("AI moves a file and history says AI", db, async () => {
  const f = await opened(PRIME, AI, "attestation", 1);
  await lib.updateFile(PRIME, peter, f.id, { quoteAed: 700 });
  const moved = await lib.moveFile(PRIME, AI, f.id, { from: "A1", to: "A2" });
  assert.equal(moved.ok.step, "A2");
  assert.equal(moved.ok.aiHoldUntil, null, "the AI's own writes hold nothing");
  const stored = await row(f.id);
  assert.deepEqual([stored.updated_by_ai, stored.updated_by_employee_id, stored.updated_by_admin_id], [true, null, null]);
  const history = await lib.fileHistory(PRIME, f.id);
  assert.equal(history.at(-1).by, "AI");

  // The AI's update and close are stamped as its own too.
  const noted = await lib.updateFile(PRIME, AI, f.id, { summary: "Degree", assignedEmployeeId: STAFF_P });
  assert.equal(noted.aiHoldUntil, null);
  await lib.updateFile(PRIME, peter, f.id, { summary: "Degree certificate" });
  assert.equal((await row(f.id)).updated_by_ai, false);
  assert.deepEqual(await lib.closeFile(PRIME, AI, f.id, { reason: "no_response" }), { ok: true });
  const closed = await row(f.id);
  assert.deepEqual([closed.updated_by_ai, closed.updated_by_employee_id, closed.ai_hold_until], [true, null, null]);
});

test("AI may not record a payment", db, async () => {
  const f = await opened(PRIME, AI, "attestation", 2);
  const before_ = await row(f.id);
  for (const fields of [
    { paidAed: 500, paidOn: "2026-12-23" },
    { paidOn: null },
    { summary: "slipped in", paidAed: 500 },
  ]) {
    assert.deepEqual(await lib.updateFile(PRIME, AI, f.id, fields), { refused: "The AI does not record payments." }, JSON.stringify(fields));
  }
  assert.deepEqual(await lib.updateFile(PRIME, AI, f.id, { paymentLink: "https://pay.example/ai" }), {
    refused: "The AI does not set payment links.",
  });
  assert.deepEqual(await row(f.id), before_);
});

test("AI may not set a legal fee", db, async () => {
  const f = await opened(LEGAL, AI, "legal", 3);
  assert.deepEqual(await lib.updateFile(LEGAL, AI, f.id, { quoteAed: 900 }), { refused: "A lawyer sets legal fees, not the AI." });
  assert.equal((await row(f.id)).quote_aed, null);
  // A fixed fee on another lane is the AI's to set.
  const visa = await opened(LEGAL, AI, "visa", 4);
  assert.equal((await lib.updateFile(LEGAL, AI, visa.id, { quoteAed: 900 })).quoteAed, 900);
});

test("a person's move holds the AI for 30 minutes", db, async () => {
  const f = await opened(PRIME, AI, "attestation", 5);
  assert.equal(f.aiHoldUntil, null);
  await lib.updateFile(PRIME, AI, f.id, { quoteAed: 700 });
  const moved = await lib.moveFile(PRIME, peter, f.id, { from: "A1", to: "A2" });
  heldAbout30(moved.ok.aiHoldUntil);

  const closing = await opened(PRIME, AI, "attestation", 6);
  await lib.closeFile(PRIME, admin, closing.id, { reason: "lost" });
  heldAbout30((await row(closing.id)).ai_hold_until.toISOString());

  const given = await opened(PRIME, AI, "attestation", 7);
  assert.equal((await lib.updateFile(PRIME, admin, given.id, { summary: "no hold" })).aiHoldUntil, null);
  assert.equal((await lib.updateFile(PRIME, admin, given.id, { assignedEmployeeId: null })).aiHoldUntil, null, "nobody changed");
  heldAbout30((await lib.updateFile(PRIME, admin, given.id, { assignedEmployeeId: STAFF_P })).aiHoldUntil);
  await owner.query(`update client_files set ai_hold_until = null where id = $1`, [given.id]);
  assert.equal((await lib.updateFile(PRIME, peter, given.id, { assignedEmployeeId: STAFF_P })).aiHoldUntil, null, "same holder");
  heldAbout30((await lib.updateFile(PRIME, peter, given.id, { assignedEmployeeId: null })).aiHoldUntil);
});

test("staff can reopen an AI close but not a person's close", db, async () => {
  const f = await opened(LEGAL, AI, "setup", 8);
  await lib.closeFile(LEGAL, AI, f.id, { reason: "no_response" });
  const back = await lib.reopenFile(LEGAL, jana, f.id);
  assert.equal(back.closedAt, null);
  assert.equal((await row(f.id)).updated_by_employee_id, STAFF_L);
  assert.equal((await row(f.id)).updated_by_ai, false);
  assert.equal((await lib.fileHistory(LEGAL, f.id)).at(-1).by, "Jana");

  // Closed again, by a person this time: only an admin reopens it.
  await owner.query(`update client_file_moves set at = at - interval '1 minute' where file_id = $1`, [f.id]);
  await lib.closeFile(LEGAL, jana, f.id, { reason: "lost" });
  assert.deepEqual(await lib.reopenFile(LEGAL, jana, f.id), { refused: "Only an admin can reopen a file a person closed." });
  assert.ok((await row(f.id)).closed_at);
  assert.equal((await lib.reopenFile(LEGAL, admin, f.id)).closedAt, null);
});

test("setConflictDecision records clear and stamps the check", db, async () => {
  const f = await opened(LEGAL, AI, "legal", 9, { otherParty: "Acme LLC" });
  assert.deepEqual([f.conflictDecision, f.conflictReason, f.conflictDecidedByAi, f.aiPausedUntil], [null, null, false, null]);
  const done = await lib.setConflictDecision(LEGAL, AI, f.id, { decision: "clear", reason: "No match in the family's files." });
  assert.equal(done.conflictDecision, "clear");
  assert.equal(done.conflictReason, "No match in the family's files.");
  assert.equal(done.conflictDecidedByAi, true);
  assert.ok(done.conflictCheckedAt);
  assert.equal(done.conflictCheckedBy, null);
  assert.equal((await row(f.id)).updated_by_ai, true);

  const byPerson = await lib.setConflictDecision(LEGAL, jana, f.id, { decision: "conflict", reason: "r".repeat(3000) });
  assert.deepEqual([byPerson.conflictDecision, byPerson.conflictDecidedByAi, byPerson.conflictCheckedBy], ["conflict", false, "Jana"]);
  assert.equal(byPerson.conflictReason.length, 2000);

  // Unticking the check takes the decision with it.
  const unticked = await lib.updateFile(LEGAL, jana, f.id, { conflictChecked: false });
  assert.deepEqual([unticked.conflictDecision, unticked.conflictReason, unticked.conflictDecidedByAi], [null, null, false]);

  assert.ok("refused" in (await lib.setConflictDecision(LEGAL, AI, f.id, { decision: "maybe", reason: "x" })));
  assert.equal(await lib.setConflictDecision(PRIME, AI, f.id, { decision: "clear", reason: "x" }), null, "not this business's file");
  await lib.closeFile(LEGAL, jana, f.id, { reason: "no_response" });
  assert.deepEqual(await lib.setConflictDecision(LEGAL, AI, f.id, { decision: "clear", reason: "x" }), { refused: "This file is closed." });
});

test("the gates still apply to the AI", db, async () => {
  const f = await opened(PRIME, AI, "attestation", 10);
  await lib.updateFile(PRIME, AI, f.id, { quoteAed: 700 });
  assert.deepEqual(await lib.moveFile(PRIME, AI, f.id, { from: "A1", to: "A3" }), { refused: "Record the payment first." });
  assert.equal((await row(f.id)).step, "A1");
});

test("the AI writes nothing outside the JurisPrime family", db, async () => {
  const f = await opened(ABR, admin, "litigation", 11);
  const before_ = await row(f.id);
  assert.equal(await lib.updateFile(ABR, AI, f.id, { summary: "no" }), null);
  assert.equal(await lib.moveFile(ABR, AI, f.id, { from: f.step, to: "C2" }), null);
  assert.equal(await lib.closeFile(ABR, AI, f.id, { reason: "lost" }), null);
  assert.equal(await lib.setConflictDecision(ABR, AI, f.id, { decision: "clear", reason: "x" }), null);
  assert.deepEqual(await row(f.id), before_);
});

// ---------------------------------------------------------------------------
// Final review fixes (23 Dec 2026)
// ---------------------------------------------------------------------------

test("finding 8: the AI never records over a conflict check already made", db, async () => {
  const f = await opened(LEGAL, AI, "legal", 20, { otherParty: "Acme Trading LLC" });
  await owner.query(`update client_files set step = 'L3' where id = $1`, [f.id]);
  const ticked = await lib.updateFile(LEGAL, jana, f.id, { conflictChecked: true });
  assert.ok(ticked.conflictCheckedAt);
  const before_ = await row(f.id);
  assert.deepEqual(await lib.setConflictDecision(LEGAL, AI, f.id, { decision: "clear", reason: "No match." }), {
    refused: "The conflict check is already recorded.",
  });
  const after_ = await row(f.id);
  assert.deepEqual(
    [after_.conflict_checked_at, after_.conflict_checked_by_employee_id, after_.conflict_decision, after_.conflict_decided_by_ai],
    [before_.conflict_checked_at, STAFF_L, null, false]
  );
  // A person's own decision is no different.
  const g = await opened(LEGAL, AI, "legal", 21, { otherParty: "Acme Trading LLC" });
  await lib.setConflictDecision(LEGAL, jana, g.id, { decision: "conflict", reason: "Found one." });
  assert.deepEqual(await lib.setConflictDecision(LEGAL, AI, g.id, { decision: "clear", reason: "x" }), { refused: "The conflict check is already recorded." });
  assert.deepEqual([(await row(g.id)).conflict_decision, (await row(g.id)).conflict_reason], ["conflict", "Found one."]);
  // A person may still change it.
  assert.equal((await lib.setConflictDecision(LEGAL, jana, g.id, { decision: "clear", reason: "Not the same." })).conflictDecision, "clear");
});

test("finding 10: the data layer keeps the AI off work steps and person-only closes", db, async () => {
  const f = await opened(LEGAL, AI, "legal", 22, { otherParty: "Acme Trading LLC" });
  await owner.query(`update client_files set step = 'L7' where id = $1`, [f.id]);
  assert.deepEqual(await lib.moveFile(LEGAL, AI, f.id, { from: "L7", to: "L6" }), { refused: "Only a person moves a file into or out of a work step." });
  assert.deepEqual(await lib.closeFile(LEGAL, AI, f.id, { reason: "conflict" }), { refused: "Only a person closes a file that is on a work step." });
  const stored = await row(f.id);
  assert.deepEqual([stored.step, stored.closed_at], ["L7", null]);
  const v = await opened(PRIME, AI, "attestation", 23);
  await owner.query(`update client_files set step = 'A4', quote_aed = 500, paid_aed = 500, paid_on = current_date where id = $1`, [v.id]);
  assert.deepEqual(await lib.moveFile(PRIME, AI, v.id, { from: "A4", to: "A5" }), { refused: "Only a person moves a file into or out of a work step." });
  assert.deepEqual(await lib.closeFile(PRIME, AI, v.id, { reason: "delivered" }), { refused: "Only a person closes a file that way." });
  assert.equal((await row(v.id)).step, "A4");
  // A person is not held by either.
  assert.ok("ok" in (await lib.moveFile(PRIME, admin, v.id, { from: "A4", to: "A5" })));
  assert.deepEqual(await lib.closeFile(PRIME, admin, v.id, { reason: "delivered" }), { ok: true });
});
