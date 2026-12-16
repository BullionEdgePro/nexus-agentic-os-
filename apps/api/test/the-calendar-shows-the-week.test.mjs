/**
 * The calendar shows the week (16 Dec 2026): a person's tasks (theirs and the
 * ones they help on) and appointments in a range, an admin sees everyone's;
 * a task's plan is changed by its people or an admin; an appointment is moved,
 * counted as rescheduled, and never onto a slot already taken.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (123 applied),
 * run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-16-calendar-and-tasks-design.md
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `12312312-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const OTHER = id(2);
const AISHA = id(11);
const BILAL = id(12);
const CARL = id(13);
const STRANGER = id(14);
const SARA = id(21);
const admin = { employeeId: null, seesAll: true };
const asAisha = { employeeId: AISHA, seesAll: false };
const asBilal = { employeeId: BILAL, seesAll: false };
const asCarl = { employeeId: CARL, seesAll: false };
const FROM = "2026-12-14T00:00:00Z";
const TO = "2026-12-21T00:00:00Z";

let owner;
let dbTurn;
let lib;

const task = async (over = {}) =>
  (
    await owner.query(
      `insert into tasks (organization_id, contact_id, employee_id, title, due_at, helper_employee_ids)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [SFS, SARA, over.employeeId ?? AISHA, over.title ?? "Send floor plan", over.dueAt ?? "2026-12-16T08:00:00Z", over.helpers ?? []]
    )
  ).rows[0].id;
const booking = async (over = {}) =>
  (
    await owner.query(
      `insert into bookings (organization_id, contact_id, employee_id, starts_at, ends_at, subject, status)
       values ($1, $2, $3, $4, $5, $6, $7) returning id`,
      [SFS, SARA, over.employeeId ?? AISHA, over.startsAt ?? "2026-12-17T06:00:00Z", over.endsAt ?? "2026-12-17T07:00:00Z", over.subject ?? "Viewing JVC", over.status ?? "confirmed"]
    )
  ).rows[0].id;

async function clear() {
  await owner.query(`delete from tasks where organization_id = $1`, [SFS]);
  await owner.query(`delete from bookings where organization_id = $1`, [SFS]);
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = any($1)`, [[SFS, OTHER]]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'cal-sfs', 'SFS International', '912301', '812301', 'Asia/Dubai'),
            ($2, 'cal-other', 'Other', '912302', '812302', 'Asia/Dubai')`,
    [SFS, OTHER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $5, 'CA1', 'Aisha Khan', '971500000011', true), ($2, $5, 'CA2', 'Bilal', '971500000012', true),
            ($3, $5, 'CA3', 'Carl', '971500000013', true), ($4, $6, 'CA4', 'Stranger', '971500000014', true)`,
    [AISHA, BILAL, CARL, STRANGER, SFS, OTHER]
  );
  await owner.query(`insert into contacts (id, organization_id, wa_id, display_name) values ($1, $2, '971509990001', 'Sara Khan')`, [SARA, SFS]);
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
    await owner.query(`delete from contacts where organization_id = $1`, [SFS]);
    await owner.query(`delete from organizations where id = any($1)`, [[SFS, OTHER]]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

test("staff see their own tasks and the ones they help on; an admin sees all", db, async () => {
  await task({ title: "Aisha's" });
  await task({ title: "Bilal's, Aisha helps", employeeId: BILAL, helpers: [AISHA] });
  await task({ title: "Carl's", employeeId: CARL });
  await task({ title: "Next month", dueAt: "2027-01-20T08:00:00Z" });
  const titles = async (viewer) => (await lib.calendarEntries(SFS, viewer, FROM, TO)).entries.filter((e) => e.kind === "task").map((e) => e.title).sort();
  assert.deepEqual(await titles(asAisha), ["Aisha's", "Bilal's, Aisha helps"]);
  assert.deepEqual(await titles(asBilal), ["Bilal's, Aisha helps"]);
  assert.deepEqual(await titles(admin), ["Aisha's", "Bilal's, Aisha helps", "Carl's"]);
  const helped = (await lib.calendarEntries(SFS, asAisha, FROM, TO)).entries.find((e) => e.title.startsWith("Bilal"));
  assert.deepEqual(helped.people, ["Bilal", "Aisha Khan"]);
  assert.equal((await lib.calendarEntries(SFS, admin, FROM, TO)).timezone, "Asia/Dubai");
});

test("appointments in the range, every status, staff only their own", db, async () => {
  await booking();
  await booking({ subject: "Cancelled one", status: "cancelled", startsAt: "2026-12-18T06:00:00Z", endsAt: "2026-12-18T07:00:00Z" });
  await booking({ subject: "Bilal's viewing", employeeId: BILAL, startsAt: "2026-12-18T09:00:00Z", endsAt: "2026-12-18T10:00:00Z" });
  const mine = (await lib.calendarEntries(SFS, asAisha, FROM, TO)).entries.filter((e) => e.kind === "appointment");
  assert.deepEqual(mine.map((e) => [e.title, e.status]).sort(), [["Cancelled one", "cancelled"], ["Viewing JVC", "confirmed"]]);
  assert.equal(mine[0].contactName, "Sara Khan");
  assert.equal((await lib.calendarEntries(SFS, admin, FROM, TO)).entries.filter((e) => e.kind === "appointment").length, 3);
});

test("a task's plan: its people or an admin change it; progress comes from the checklist", db, async () => {
  const t = await task({ helpers: [BILAL] });
  const plan = { priority: "high", label: "green", checklist: [{ text: "Keys", done: true }, { text: "Photos", done: false }], helperIds: [BILAL, CARL] };
  const saved = await lib.setTaskPlan(SFS, asBilal, t, plan);
  assert.equal(saved.priority, "high");
  assert.equal(saved.label, "green");
  assert.equal(saved.progress, 50);
  assert.deepEqual(saved.people, ["Aisha Khan", "Bilal", "Carl"]);
  assert.equal(await lib.setTaskPlan(SFS, asCarl, await task({ employeeId: BILAL }), { priority: "low" }), null);
  assert.ok((await lib.setTaskPlan(SFS, admin, t, { priority: "low" })).priority === "low");
  await assert.rejects(lib.setTaskPlan(SFS, asAisha, t, { helperIds: [STRANGER] }), /does not work/);
});

test("moving an appointment counts as rescheduled; never onto a taken slot or a closed one", db, async () => {
  const b = await booking();
  const moved = await lib.rescheduleBooking(SFS, asAisha, b, { startsAt: "2026-12-19T06:00:00.000Z", endsAt: "2026-12-19T07:00:00.000Z" });
  assert.equal(moved.start, "2026-12-19T06:00:00.000Z");
  assert.equal(moved.rescheduledCount, 1);
  const row = (await owner.query(`select rescheduled_count, rescheduled_at from bookings where id = $1`, [b])).rows[0];
  assert.equal(row.rescheduled_count, 1);
  assert.ok(row.rescheduled_at);

  await booking({ subject: "Other", startsAt: "2026-12-20T06:00:00Z", endsAt: "2026-12-20T07:00:00Z" });
  assert.equal(await lib.rescheduleBooking(SFS, asAisha, b, { startsAt: "2026-12-20T06:30:00.000Z", endsAt: "2026-12-20T07:30:00.000Z" }), "taken");
  assert.equal(await lib.rescheduleBooking(SFS, asBilal, b, { startsAt: "2026-12-21T06:00:00.000Z", endsAt: "2026-12-21T07:00:00.000Z" }), null);
  const closed = await booking({ status: "cancelled", startsAt: "2026-12-18T06:00:00Z", endsAt: "2026-12-18T07:00:00Z" });
  assert.equal(await lib.rescheduleBooking(SFS, admin, closed, { startsAt: "2026-12-22T06:00:00.000Z", endsAt: "2026-12-22T07:00:00.000Z" }), null);
});

test("an appointment's colour label", db, async () => {
  const b = await booking();
  assert.equal((await lib.setBookingLabel(SFS, asAisha, b, "purple")).label, "purple");
  assert.equal((await lib.setBookingLabel(SFS, asAisha, b, null)).label, null);
  assert.equal(await lib.setBookingLabel(SFS, asBilal, b, "red"), null);
});

test("QA S1: a bad id moves, labels or plans nothing, and never errors", db, async () => {
  assert.equal(await lib.rescheduleBooking(SFS, admin, "abc", { startsAt: "2026-12-19T06:00:00.000Z", endsAt: "2026-12-19T07:00:00.000Z" }), null);
  assert.equal(await lib.setBookingLabel(SFS, admin, "abc", null), null);
  assert.equal(await lib.setTaskPlan(SFS, admin, "abc", { priority: "low" }), null);
});
