/**
 * Audit 19 Dec 2026, tasks, appointments and "View as staff":
 *
 *  - A staff member's Tasks and Appointments headings count their own, like the
 *    list under them (they counted the whole business).
 *  - The owner's "View as staff" preview has no staff member behind it: it sees
 *    no one's tasks or appointments (it saw every one), and /api/me answers who
 *    it is, a staff member of the previewed business (it answered 403, so every
 *    page fell back to another business).
 *  - "Today" on Appointments is the business's day, not the database's (UTC).
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `19121930-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const AISHA = id(11);
const OMAR = id(12);
const ADMIN = id(13);
const SARA = id(21);
let owner;
let dbTurn;
let lib;
let app;
let tokens;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261230)");
  await owner.query(`delete from organizations where id = $1`, [ORG]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'vs-staff', 'View As Staff', '919301', '819301', 'Asia/Dubai')`,
    [ORG]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $3, 'VS1', 'Aisha Khan', '971500001931', true), ($2, $3, 'VS2', 'Omar Ali', '971500001932', true)`,
    [AISHA, OMAR, ORG]
  );
  await owner.query(`insert into contacts (id, organization_id, wa_id, display_name) values ($1, $2, '971507019301', 'Sara Khan')`, [SARA, ORG]);
  // Aisha: one task not due yet. Omar: two overdue. One nobody's, overdue.
  await owner.query(
    `insert into tasks (organization_id, contact_id, employee_id, title, due_at, status) values
       ($1, $2, $3, 'Aisha''s', now() + interval '2 days', 'open'),
       ($1, $2, $4, 'Omar''s 1', now() - interval '2 days', 'open'),
       ($1, $2, $4, 'Omar''s 2', now() - interval '1 day', 'open'),
       ($1, $2, null, 'Nobody''s', now() - interval '1 day', 'open')`,
    [ORG, SARA, AISHA, OMAR]
  );
  // Appointments: Aisha one today (Dubai), Omar one at 01:30 Dubai today, which is yesterday in UTC.
  await owner.query(
    `with d as (select date_trunc('day', now() at time zone 'Asia/Dubai') as day)
     insert into bookings (organization_id, contact_id, employee_id, starts_at, ends_at, status)
     select $1::uuid, $2::uuid, $3::uuid, (d.day + interval '23 hours') at time zone 'Asia/Dubai', (d.day + interval '23 hours 30 minutes') at time zone 'Asia/Dubai', 'confirmed' from d
     union all
     select $1::uuid, $2::uuid, $4::uuid, (d.day + interval '1 hour 30 minutes') at time zone 'Asia/Dubai', (d.day + interval '2 hours') at time zone 'Asia/Dubai', 'confirmed' from d`,
    [ORG, SARA, AISHA, OMAR]
  );
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  await owner.query(`insert into admins (id, email, full_name, password_hash, is_active) values ($1, 'vs-admin@localhost.test', 'VS Admin', 'x', true)`, [ADMIN]);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  const { signSession } = await import("../../web/lib/auth.ts");
  tokens = {
    aisha: await signSession("aisha@localhost.test", { role: "employee", employeeId: AISHA, organizationId: ORG, organizationSlug: "vs-staff" }),
    admin: await signSession("vs-admin@localhost.test", { role: "operator", adminId: ADMIN }),
  };
  const { Hono } = await import("hono");
  const { requireAuth } = await import("../src/middleware/require-auth.ts");
  const { tenantContext } = await import("../src/middleware/tenant-context.ts");
  const { tasksRoute } = await import("../src/routes/tasks.ts");
  const { bookingsRoute } = await import("../src/routes/bookings.ts");
  const { meRoute } = await import("../src/routes/me.ts");
  app = new Hono();
  app.use("/api/*", requireAuth);
  app.use("/api/*", tenantContext);
  app.route("/api/tasks", tasksRoute);
  app.route("/api/bookings", bookingsRoute);
  app.route("/api/me", meRoute);
});

after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id = $1`, [ORG]);
    await owner.query(`delete from admins where id = $1`, [ADMIN]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261230)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const get = async (who, path, viewAs) => {
  const headers = { cookie: `nexus_session=${tokens[who]}` };
  if (viewAs) headers["x-nexus-view-as"] = viewAs;
  const response = await app.request(path, { headers });
  return { status: response.status, body: await response.json() };
};

test("a staff member's Tasks heading counts their own tasks, like the list under it", db, async () => {
  const r = await get("aisha", "/api/tasks");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.tasks.map((t) => t.title), ["Aisha's"]);
  assert.deepEqual(r.body.counts, { open: 1, overdue: 0, unassigned: 0 });
});

test("an admin's Tasks heading still counts the whole business", db, async () => {
  const r = await get("admin", `/api/tasks?business=vs-staff`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.counts, { open: 4, overdue: 3, unassigned: 1 });
});

test("a staff member's Appointments heading counts their own, and today is the business's day", db, async () => {
  const r = await get("aisha", "/api/bookings");
  assert.equal(r.status, 200);
  assert.equal(r.body.bookings.length, 1);
  assert.equal(r.body.counts.today, 1);
  const all = await get("admin", `/api/bookings?business=vs-staff`);
  assert.equal(all.body.counts.today, 2, "01:30 Dubai is today, though it is yesterday in UTC");
});

test("View as staff sees no one's tasks or appointments: there is no staff member behind it", db, async () => {
  const t = await get("admin", "/api/tasks", "vs-staff");
  assert.equal(t.status, 200);
  assert.deepEqual(t.body.tasks, []);
  assert.deepEqual(t.body.counts, { open: 0, overdue: 0, unassigned: 0 });
  const b = await get("admin", "/api/bookings", "vs-staff");
  assert.equal(b.status, 200);
  assert.deepEqual(b.body.bookings, []);
  assert.equal(b.body.counts.today, 0);
});

test("View as staff: /api/me answers a staff member of the previewed business, with no staff record", db, async () => {
  const r = await get("admin", "/api/me", "vs-staff");
  assert.equal(r.status, 200);
  assert.equal(r.body.role, "employee");
  assert.equal(r.body.businessSlug, "vs-staff");
  assert.equal(r.body.businessName, "View As Staff");
  assert.equal(r.body.employeeId, null);
  assert.equal(r.body.preview, true);
  assert.equal(r.body.businessAdmin, false);
  assert.equal(r.body.editable, false);
});
