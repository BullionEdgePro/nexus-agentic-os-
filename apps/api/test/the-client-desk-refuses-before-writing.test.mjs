// The client desk asks migration 114's checks itself, before it writes (fix
// round 1, 1 Dec 2026): a check violation would abort the whole transaction —
// on the AI's path, the conversation's own — and answer 500. Staff edits are
// refused in plain words; what the AI opens is cut to fit instead, because a
// refusal there would lose the file. And a client's status is read from each
// JurisPrime business in that business's own scope, even when asked from inside
// another business's transaction.
//
// `pg` is replaced by a stand-in that records every statement and plays the
// part of row-level security for the status read (rows only for the business
// the connection is set to), so these run without a database.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

const A = "11430000-0000-4000-8000-0000000000a1"; // juris-prime-legal
const B = "11430000-0000-4000-8000-0000000000b1"; // juris-prime
const OWNER = "11430000-0000-4000-8000-0000000000c1"; // the shared number's owner
const FILE = "11430000-0000-4000-8000-0000000000f1";
const SERVICE = "11430000-0000-4000-8000-0000000000e1";
const CLIENT = "11430000-0000-4000-8000-0000000000d1";
const SLUGS = { [A]: "juris-prime-legal", [B]: "juris-prime", [OWNER]: "zipicka" };

let log = [];

const fileRow = () => ({
  id: FILE, contact_id: CLIENT, contact_name: "Client One", lane: "setup", step: "B1",
  in_step_since: new Date(), service_id: null, service_name: null, documents_required: [],
  assignee_id: null, assignee_name: null, summary: null, quote_aed: null, quote_sent_at: null,
  payment_link: null, paid_aed: null, paid_on: null, documents_in: [], other_party: null,
  conflict_checked_at: null, conflict_checked_by: null, engagement_signed_on: null, poa_issued_on: null,
  due_on: null, notes: null, opened_by: "staff", closed_at: null, closed_reason: null,
  updated_at: new Date(), next_booking_at: null,
});

const serviceRow = () => ({
  id: SERVICE, lane: "setup", name: "Free zone company formation", fee_kind: "staff_confirms",
  fee_from_aed: null, fee_to_aed: null, documents: [], turnaround_days: null, next_service_id: null, active: true, sort: 1,
});

const statusRow = (org) => ({
  business: SLUGS[org], lane: org === A ? "setup" : "attestation", step: org === A ? "B2" : "A1",
  service_name: null, documents_required: [], documents_in: [], quote_aed: null, quote_sent_at: null,
  payment_link: null, paid_on: null,
});

class FakeClient {
  org = null;
  async query(sql, params = []) {
    log.push({ sql, params });
    const ok = (rows, command = "SELECT") => ({ rows, rowCount: rows.length, command });
    if (/^\s*begin\s*$/i.test(sql)) return ok([], "BEGIN");
    if (/^\s*commit\s*$/i.test(sql)) return ok([], "COMMIT");
    if (/^\s*rollback\s*$/i.test(sql)) return ok([], "ROLLBACK");
    if (sql.includes("set_config('app.current_org'")) {
      this.org = params[0];
      return ok([{}]);
    }
    if (sql.includes("whatsapp_phone_number_id")) return ok([{ shared: true }]); // withServingTenant's check
    if (sql.includes("select slug from organizations where id")) return ok([{ slug: SLUGS[params[0]] }]);
    if (sql.includes("from contacts ct where ct.id")) return ok([{}]);
    if (/insert into client_files /.test(sql)) return ok([{ id: FILE }], "INSERT");
    if (/insert into client_file_moves/.test(sql)) return ok([], "INSERT");
    if (/insert into desk_services/.test(sql)) return ok([{ id: SERVICE }], "INSERT");
    if (/^\s*update /.test(sql)) return { rows: [], rowCount: 1, command: "UPDATE" };
    if (sql.includes("as next_booking_at")) return ok([fileRow()]);
    if (sql.includes("join organizations o on o.id = f.organization_id")) {
      // Row-level security: a business's files only while the connection is set to it.
      return ok(this.org === params[0] ? [statusRow(params[0])] : []);
    }
    if (sql.includes("from desk_services")) return ok([serviceRow()]);
    return ok([]);
  }
  release() {}
}

class FakePool {
  async connect() {
    return new FakeClient();
  }
  async query(sql, params) {
    return new FakeClient().query(sql, params);
  }
  async end() {}
}

mock.module("pg", { exports: { Pool: FakePool, default: { Pool: FakePool } } });
process.env.DATABASE_URL = "postgres://stand-in/none";
const lib = await import("@nexus/db");

beforeEach(() => {
  log = [];
});

const wrote = (pattern) => log.some((q) => pattern.test(q.sql));
const aisha = { employeeId: "11430000-0000-4000-8000-000000000011" };
const admin = { adminId: "11430000-0000-4000-8000-000000000013" };
const x = (n, ch = "x") => ch.repeat(n);

test("a staff edit that would break a check is refused in plain words, and nothing is written", async () => {
  const cases = [
    [{ paymentLink: "http://pay.example/q" }, "A payment link must start with https:// and be at most 500 characters."],
    [{ paymentLink: "javascript:alert(1)" }, "A payment link must start with https:// and be at most 500 characters."],
    [{ paymentLink: "https://" + x(493) }, "A payment link must start with https:// and be at most 500 characters."],
    [{ summary: x(501) }, "A summary is at most 500 characters."],
    [{ otherParty: x(201) }, "The other party's name is at most 200 characters."],
    [{ notes: x(4001) }, "Notes are at most 4,000 characters."],
    [{ quoteAed: -1 }, "The quote amount cannot be negative."],
    [{ quoteAed: Number.NaN }, "The quote amount cannot be negative."],
    [{ quoteAed: 1e10 }, "The quote amount is too large."],
    [{ paidAed: -0.01 }, "The paid amount cannot be negative."],
  ];
  for (const [fields, refused] of cases) {
    log = [];
    assert.deepEqual(await lib.updateFile(A, aisha, FILE, fields), { refused }, JSON.stringify(fields).slice(0, 60));
    assert.ok(!wrote(/update client_files/), `${refused} was written`);
  }
  // At the limits, and with an emoji counted once as Postgres counts it, it is written.
  log = [];
  const saved = await lib.updateFile(A, aisha, FILE, {
    paymentLink: "https://" + x(492), summary: x(499) + "🙂", otherParty: x(200), notes: x(4000), quoteAed: 0, paidAed: 9_999_999_999.99,
  });
  assert.ok(!("refused" in saved));
  assert.ok(wrote(/update client_files/));
});

test("a service that would break a check is refused before the insert or the update", async () => {
  const create = [
    [{ lane: "setup", name: x(161) }, "A service name is at most 160 characters."],
    [{ lane: "setup", name: "Range", feeKind: "range", feeFromAed: -5, feeToAed: 10 }, "A fee cannot be negative."],
    [{ lane: "setup", name: "Fixed", feeKind: "fixed", feeFromAed: 1e10 }, "A fee is too large."],
    [{ lane: "setup", name: "Slow", turnaroundDays: 366 }, "Turnaround is a whole number of days from 0 to 365."],
    [{ lane: "setup", name: "Half", turnaroundDays: 1.5 }, "Turnaround is a whole number of days from 0 to 365."],
  ];
  for (const [fields, refused] of create) {
    log = [];
    assert.deepEqual(await lib.createService(A, admin, fields), { refused });
    assert.ok(!wrote(/insert into desk_services/), refused);
  }
  const update = [
    [{ name: x(161) }, "A service name is at most 160 characters."],
    [{ feeKind: "range", feeFromAed: -1, feeToAed: 5 }, "A fee cannot be negative."],
    [{ turnaroundDays: -1 }, "Turnaround is a whole number of days from 0 to 365."],
  ];
  for (const [fields, refused] of update) {
    log = [];
    assert.deepEqual(await lib.updateService(A, admin, SERVICE, fields), { refused });
    assert.ok(!wrote(/update desk_services/), refused);
  }
  log = [];
  assert.ok(!("refused" in (await lib.createService(A, admin, { lane: "setup", name: x(160), turnaroundDays: 365 }))));
  assert.ok(wrote(/insert into desk_services/));
});

test("what the AI opens is cut to fit, never refused, and never split mid-character", async () => {
  const result = await lib.openFile(A, { ai: true }, {
    contactId: CLIENT, lane: "setup", summary: "  " + x(499) + "🙂🙂🙂", otherParty: x(250, "é"),
  });
  assert.equal(result.existing, false);
  const insert = log.find((q) => /insert into client_files /.test(q.sql));
  const [summary, otherParty] = [insert.params[6], insert.params[7]];
  assert.equal([...summary].length, 500);
  assert.equal(summary, x(499) + "🙂");
  assert.equal([...otherParty].length, 200);
  assert.equal(otherParty, x(200, "é"));
});

test("a client's status is read in each business's own scope, even from inside another business's transaction", async () => {
  // Outside any transaction: one ordinary scope per business.
  const alone = await lib.fileStatusForContact([A, B], CLIENT);
  assert.deepEqual(alone.map((s) => [s.business, s.lane]), [["juris-prime-legal", "setup"], ["juris-prime", "attestation"]]);
  // Inside the conversation's transaction, scoped to the number's owner: still both.
  const nested = await lib.withTenant(OWNER, () => lib.fileStatusForContact([A, B], CLIENT));
  assert.deepEqual(nested.map((s) => [s.business, s.lane]), [["juris-prime-legal", "setup"], ["juris-prime", "attestation"]]);
  // And the connection is put back to the conversation's business afterwards.
  const switches = log.filter((q) => q.sql.includes("set_config('app.current_org'")).map((q) => q.params[0]);
  assert.equal(switches.at(-1), OWNER);
  // Inside one of the two businesses, the sister business is still read.
  const fromLegal = await lib.withTenant(A, () => lib.fileStatusForContact([A, B], CLIENT));
  assert.deepEqual(fromLegal.map((s) => s.business), ["juris-prime-legal", "juris-prime"]);
});
