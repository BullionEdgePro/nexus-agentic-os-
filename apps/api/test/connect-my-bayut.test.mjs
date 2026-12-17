/**
 * "Connect my Bayut" (17 Dec 2026). The owner: "add a connector in connection
 * where every staff can connect their bayut account". Bayut gives an agency
 * one company token, not a login per agent, so a member of staff connects by
 * naming their own Bayut profile under it: at once when the profile's email is
 * theirs, else by an admin's yes. Once linked, the past Bayut leads nobody
 * could be matched to that were theirs on Bayut move to them.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (135 applied),
 * run with --test-concurrency=1.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `13513514-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const AISHA = id(11);
const BILAL = id(12);

let owner;
let dbTurn;
let lib;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'my-bayut', 'SFS International', '913514', '813514', 'Asia/Dubai')`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, email, is_active)
     values ($1, $3, 'MB1', 'Aisha Khan', '971500000061', 'aisha@sfs.test', true),
            ($2, $3, 'MB2', 'Bilal Rana', '971500000062', 'bilal@sfs.test', true)`,
    [AISHA, BILAL, SFS]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  // Two past Bayut leads nobody could be matched to: one Bilal's on Bayut, one somebody else's.
  await lib.captureBayutEnquiries(
    SFS,
    [
      { externalId: "email|mb1", channel: "email", at: "2026-10-01T08:00:00Z", name: "Omar", phone: "971501110011", email: null, message: null, bayutId: null, reference: null, agentName: "Bilal R", agentEmail: null },
      { externalId: "email|mb2", channel: "email", at: "2026-10-02T08:00:00Z", name: "Huda", phone: "971501110012", email: null, message: null, bayutId: null, reference: null, agentName: "Someone Else", agentEmail: null },
    ],
    { history: true }
  );
});

after(async () => {
  if (db.skip) return;
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  await dbTurn.query("select pg_advisory_unlock(20261102)");
  dbTurn.release();
  await owner.end();
  await (await import("@nexus/db")).closePool?.();
});

const owners = async () =>
  Object.fromEntries((await owner.query(`select external_id, assigned_employee_id from captured_leads where organization_id = $1`, [SFS])).rows.map((r) => [r.external_id, r.assigned_employee_id]));

test("nothing linked: my Bayut says so, with my email and no request", db, async () => {
  const mine = await lib.myBayut(SFS, BILAL);
  assert.deepEqual(mine, { email: "bilal@sfs.test", link: null, request: null, takenUserIds: [], leads: { bayut: 0, past: 0 } });
  assert.equal((await owners())["email|mb1"], null);
});

test("a request waits for an admin; the admin sees it; cancelling takes it back", db, async () => {
  await lib.requestBayutLink(SFS, BILAL, { bayutUserId: 4402, bayutUserName: "Bilal R" });
  assert.equal((await lib.myBayut(SFS, BILAL)).request.bayutUserId, 4402);
  assert.deepEqual((await lib.bayutLinkRequests(SFS)).map((r) => [r.employeeId, r.bayutUserId, r.bayutUserName]), [[BILAL, 4402, "Bilal R"]]);
  await lib.cancelBayutLinkRequest(SFS, BILAL);
  assert.equal((await lib.myBayut(SFS, BILAL)).request, null);
});

test("linking clears the request and brings that agent's unmatched past leads to them, not anyone else's", db, async () => {
  await lib.requestBayutLink(SFS, BILAL, { bayutUserId: 4402, bayutUserName: "Bilal R" });
  assert.equal(await lib.linkBayutAgent(SFS, BILAL, { bayutUserId: 4402, bayutUserName: "Bilal R" }), true);
  const moved = await lib.claimBayutLeads(SFS, BILAL);
  assert.equal(moved, 1);
  const o = await owners();
  assert.equal(o["email|mb1"], BILAL);
  assert.equal(o["email|mb2"], null);
  const mine = await lib.myBayut(SFS, BILAL);
  assert.deepEqual(mine.link, { bayutUserId: 4402, bayutUserName: "Bilal R" });
  assert.equal(mine.request, null);
  assert.deepEqual(mine.leads, { bayut: 1, past: 1 });
  // Aisha sees 4402 as a colleague's.
  assert.deepEqual((await lib.myBayut(SFS, AISHA)).takenUserIds, [4402]);
  // Claiming again moves nothing.
  assert.equal(await lib.claimBayutLeads(SFS, BILAL), 0);
});

test("a lead Bayut gave by email goes to whoever owns that email when they link", db, async () => {
  await lib.captureBayutEnquiries(
    SFS,
    [{ externalId: "email|mb3", channel: "email", at: "2026-09-01T08:00:00Z", name: "Rami", phone: "971501110013", email: null, message: null, bayutId: null, reference: null, agentName: "A. Khan", agentEmail: "aisha@sfs.test" }],
    { history: true }
  );
  // Aisha's email already matched her at import: hers from the start.
  assert.equal((await owners())["email|mb3"], AISHA);
});
