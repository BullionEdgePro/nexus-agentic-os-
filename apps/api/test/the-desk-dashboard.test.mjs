/**
 * Juris Prime's dashboard, REM style (19 Dec 2026): one call reads the desk's
 * files and moves, the team and the agenda; the cards are worked out in
 * @nexus/shared. Spec: docs/superpowers/specs/2026-12-19-juris-prime-dashboard-design.md
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (136 applied).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `19121912-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const OTHER = id(2);
const AISHA = id(11);
const OMAR = id(12);
const SARA = id(21);
const ALI = id(22);
const NOOR = id(23);
const STRANGER = id(24);
const OPEN = id(31);
const DONE = id(32);
const ELSEWHERE = id(33);
let owner;
let dbTurn;
let lib;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261219)");
  await owner.query(`delete from organizations where id in ($1, $2)`, [ORG, OTHER]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'dd-desk', 'Desk Dashboard', '919121', '819121', 'Asia/Dubai'),
            ($2, 'dd-other', 'Other Desk', '919122', '819122', 'Asia/Dubai')`,
    [ORG, OTHER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $3, 'DD1', 'Aisha Khan', '971500001911', true), ($2, $3, 'DD2', 'Omar Ali', '971500001912', true)`,
    [AISHA, OMAR, ORG]
  );
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, display_name) values
       ($1, $5, '971507019121', 'Sara Khan'), ($2, $5, '971507019122', 'Ali Rana'),
       ($3, $5, '971507019123', 'Noor'), ($4, $6, '971507019124', 'Stranger')`,
    [SARA, ALI, NOOR, STRANGER, ORG, OTHER]
  );
  // Sara: open, quoted and unpaid, due yesterday. Ali: paid and delivered this week.
  await owner.query(
    `insert into client_files (id, organization_id, contact_id, opened_by, lane, step, quote_aed, quote_sent_at, due_on, created_at, in_step_since)
     values ($1, $2, $3, 'staff', 'attestation', 'A2', 750, now() - interval '2 days',
             ((now() at time zone 'Asia/Dubai')::date - 1), now() - interval '3 days', now() - interval '2 days')`,
    [OPEN, ORG, SARA]
  );
  await owner.query(
    `insert into client_files (id, organization_id, contact_id, opened_by, lane, step, quote_aed, quote_sent_at, paid_aed, paid_on, closed_at, closed_reason, created_at)
     values ($1, $2, $3, 'staff', 'attestation', 'A6', 400, now() - interval '5 days', 400,
             ((now() at time zone 'Asia/Dubai')::date - 4), now() - interval '1 day', 'delivered', now() - interval '6 days')`,
    [DONE, ORG, ALI]
  );
  // Another business's file never shows here.
  await owner.query(
    `insert into client_files (id, organization_id, contact_id, opened_by, lane, step, paid_aed, paid_on)
     values ($1, $2, $3, 'staff', 'attestation', 'A3', 9999, (now() at time zone 'Asia/Dubai')::date)`,
    [ELSEWHERE, OTHER, STRANGER]
  );
  await owner.query(
    `insert into client_file_moves (organization_id, file_id, kind, from_step, to_step, closed_reason, by_employee_id, at) values
       ($1, $2, 'open', null, 'A1', null, $4, now() - interval '3 days'),
       ($1, $2, 'move', 'A1', 'A2', null, $4, now() - interval '2 days'),
       ($1, $3, 'close', 'A6', null, 'delivered', $4, now() - interval '1 day')`,
    [ORG, OPEN, DONE, AISHA]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id in ($1, $2)`, [ORG, OTHER]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261219)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const fig = (d, key) => d.figures.find((f) => f.key === key);

test("an admin's dashboard counts this business's files only", db, async () => {
  const d = await lib.deskDashboard(ORG, "juris-prime", { employeeId: null, seesAll: true }, 30);
  assert.equal(fig(d, "open").value, 1);
  assert.equal(fig(d, "new").value, 2);
  assert.equal(fig(d, "completed").value, 1);
  assert.equal(fig(d, "collected").value, 400, "the other business's 9,999 is not here");
  assert.equal(fig(d, "outstanding").value, 750);
  assert.equal(d.pending.unpaidQuotes, 1);
  assert.equal(d.pending.overdue, 1);
  assert.equal(d.due[0].client, "Sara Khan");
  assert.equal(d.pipeline[0].steps.find((s) => s.step === "A2").files, 1);
  assert.deepEqual(d.people.map((p) => p.name), ["Aisha Khan", "Omar Ali"]);
  assert.equal(d.people[0].moved, 3);
  assert.equal(d.people[0].completed, 1);
  assert.equal(d.activity.length, 3);
  assert.equal(d.activity[0].title, "Ali Rana");
  assert.equal(d.activity[0].who, "Aisha Khan");
  assert.deepEqual(d.funnel.map((f) => f.files), [2, 2, 1, 1]);
});

test("staff see the whole desk too, with their own first name and no team list", db, async () => {
  const d = await lib.deskDashboard(ORG, "juris-prime", { employeeId: OMAR, seesAll: false }, 7);
  assert.equal(d.firstName, "Omar");
  assert.equal(fig(d, "open").value, 1);
  assert.equal(fig(d, "open").spark.length, 7);
  assert.deepEqual(d.people, []);
});
