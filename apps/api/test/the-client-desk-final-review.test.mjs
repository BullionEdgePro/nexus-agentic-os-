// The client desk's final review (1 Dec 2026), the data layer's part:
//
// 1. The AI never relays a draft or an expired quote. A client is told a quote
//    only once the file has reached its lane's quote step, the quote went out,
//    and it is neither paid nor past its days; otherwise "a colleague will
//    confirm". The sending is stamped when the file enters the quote step with
//    an amount, or when the amount is set at or after it, never before.
// 2. Overdue files do not drop out of the desk's counts.
// 6. A gate's field cannot be cleared once the file is past that gate.
//
// `pg` is replaced by a stand-in that records every statement and answers from
// the rows each test sets, so these run without a database (the pattern of
// the-client-desk-refuses-before-writing.test.mjs).
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

const A = "11450000-0000-4000-8000-0000000000a1"; // juris-prime-legal
const FILE = "11450000-0000-4000-8000-0000000000f1";
const CLIENT = "11450000-0000-4000-8000-0000000000d1";
const SLUGS = { [A]: "juris-prime-legal" };

const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY);

let log = [];
/** The one file readFile hands back, as its row. */
let file = {};
/** Every file getDesk reads. */
let deskFiles = [];
/** The rows the status read hands back for business A. */
let statusRows = [];

const fileRow = (o = {}) => ({
  id: FILE, contact_id: CLIENT, contact_name: "Client One", lane: "setup", step: "B1",
  in_step_since: new Date(), service_id: null, service_name: null, documents_required: [],
  assignee_id: null, assignee_name: null, summary: null, quote_aed: null, quote_sent_at: null,
  payment_link: null, paid_aed: null, paid_on: null, documents_in: [], other_party: null,
  conflict_checked_at: null, conflict_checked_by: null, engagement_signed_on: null, poa_issued_on: null,
  due_on: null, notes: null, opened_by: "staff", closed_at: null, closed_reason: null,
  updated_at: new Date(), next_booking_at: null,
  ...o,
});

const statusRow = (o = {}) => ({
  business: "juris-prime-legal", lane: "setup", step: "B1", service_name: null, documents_required: [], documents_in: [],
  quote_aed: null, quote_sent_at: null, payment_link: null, paid_on: null,
  ...o,
});

class FakeClient {
  org = null;
  async query(sql, params = []) {
    log.push({ sql, params });
    const ok = (rows, command = "SELECT") => ({ rows, rowCount: rows.length, command });
    if (/^\s*(begin|commit|rollback)\s*$/i.test(sql)) return ok([], sql.trim().toUpperCase());
    if (sql.includes("set_config('app.current_org'")) {
      this.org = params[0];
      return ok([{}]);
    }
    if (sql.includes("whatsapp_phone_number_id")) return ok([{ shared: true }]);
    if (sql.includes("select slug from organizations where id")) return ok([{ slug: SLUGS[params[0]] }]);
    if (/insert into client_file_moves/.test(sql)) return ok([], "INSERT");
    if (/^\s*update /.test(sql)) return { rows: [], rowCount: 1, command: "UPDATE" };
    if (sql.includes("as week_end")) return ok([{ today: "2026-12-01", week_end: "2026-12-08" }]);
    if (sql.includes("as next_booking_at")) return ok(sql.includes("f.id = $2") ? [fileRow(file)] : deskFiles.map(fileRow));
    if (sql.includes("join organizations o on o.id = f.organization_id")) return ok(this.org === params[0] ? statusRows : []);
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
  file = {};
  deskFiles = [];
  statusRows = [];
});

const aisha = { employeeId: "11450000-0000-4000-8000-000000000011" };
const fileUpdate = () => log.find((q) => /^\s*update client_files/.test(q.sql));
const CONFIRM = "A colleague will confirm the current quote.";
const COLLEAGUE = "A colleague will share the fee and payment details.";
const BACK = "Move the file back before clearing this.";

// ---- 1. A draft or an expired quote is never relayed -----------------------------------------

test("a client is told a quote only at or after the quote step, sent, unpaid and in date (final review 1)", async () => {
  const cases = [
    // [row, quote, note, paid]
    [{ step: "B2", quote_aed: "5000", quote_sent_at: ago(1), payment_link: "https://pay.example/a" }, null, CONFIRM, false],
    [{ step: "B2", quote_aed: "5000" }, null, CONFIRM, false],
    [{ step: "B3", quote_aed: "5000", quote_sent_at: ago(2), payment_link: "https://pay.example/a" }, { amountAed: 5000, link: "https://pay.example/a" }, null, false],
    [{ step: "B3", quote_aed: "5000", quote_sent_at: ago(60), payment_link: "https://pay.example/a" }, null, CONFIRM, false],
    [{ step: "B4", quote_aed: "5000", quote_sent_at: ago(3), paid_on: "2026-11-30" }, null, null, true],
    [{ step: "B1" }, null, null, false],
    [{ lane: "attestation", step: "A2", quote_aed: "350", quote_sent_at: ago(1) }, { amountAed: 350, link: null }, null, false],
    [{ lane: "legal", step: "L5", quote_aed: "3000", quote_sent_at: ago(1), payment_link: "https://pay.example/l" }, null, COLLEAGUE, false],
  ];
  for (const [row, quote, note, paid] of cases) {
    statusRows = [statusRow(row)];
    const [status] = await lib.fileStatusForContact([A], CLIENT);
    const what = JSON.stringify(row).slice(0, 80);
    assert.deepEqual(status.quote, quote, what);
    assert.equal(status.note, note, what);
    assert.equal(status.paid, paid, what);
  }
});

test("an amount typed before the quote step is not stamped as sent (final review 1)", async () => {
  file = { step: "B2" };
  await lib.updateFile(A, aisha, FILE, { quoteAed: 5000 });
  assert.doesNotMatch(fileUpdate().sql, /quote_sent_at/);
});

test("an amount set at or after the quote step is stamped as sent; the same amount again is not (final review 1)", async () => {
  file = { step: "B3", quote_aed: "5000" }; // reached B3 with no stamp
  await lib.updateFile(A, aisha, FILE, { quoteAed: 5000 });
  assert.match(fileUpdate().sql, /quote_sent_at = now\(\)/);

  log = [];
  file = { step: "B3", quote_aed: "5000", quote_sent_at: ago(2) };
  await lib.updateFile(A, aisha, FILE, { quoteAed: 5000 });
  assert.doesNotMatch(fileUpdate().sql, /quote_sent_at/);

  log = [];
  await lib.updateFile(A, aisha, FILE, { quoteAed: 5500 }); // a new figure is a new quote
  assert.match(fileUpdate().sql, /quote_sent_at = now\(\)/);

  log = [];
  file = { lane: "attestation", step: "A4", quote_aed: null, paid_aed: "1", paid_on: "2026-11-30" };
  await lib.updateFile(A, aisha, FILE, { quoteAed: 350 });
  assert.match(fileUpdate().sql, /quote_sent_at = now\(\)/);
});

test("a legal file's first amount is stamped at any step, so its colleague note still shows (final review 1)", async () => {
  file = { lane: "legal", step: "L1" };
  await lib.updateFile(A, aisha, FILE, { quoteAed: 3000 });
  assert.match(fileUpdate().sql, /quote_sent_at = now\(\)/);
});

test("taking the quote off before the quote step clears its sending", async () => {
  file = { step: "B2", quote_aed: "5000", quote_sent_at: ago(1) };
  await lib.updateFile(A, aisha, FILE, { quoteAed: null });
  assert.match(fileUpdate().sql, /quote_sent_at = null/);
});

test("entering the quote step with an amount stamps the quote as sent; other moves do not (final review 1)", async () => {
  const moves = [
    [{ step: "B2", quote_aed: "5000" }, "B2", "B3", true],
    [{ lane: "attestation", step: "A1", quote_aed: "350" }, "A1", "A2", true],
    [{ lane: "visa", step: "V1", quote_aed: "900" }, "V1", "V3", true],
    [{ step: "B3", quote_aed: "5000", quote_sent_at: ago(2), paid_aed: "5000", paid_on: "2026-11-30" }, "B3", "B4", false],
    [{ step: "B4", quote_aed: "5000", quote_sent_at: ago(2), paid_aed: "5000", paid_on: "2026-11-30" }, "B4", "B3", false],
    [{ step: "B1", quote_aed: "5000" }, "B1", "B2", false],
    [{ lane: "legal", step: "L1", quote_aed: "3000" }, "L1", "L2", false],
  ];
  for (const [row, from, to, stamps] of moves) {
    log = [];
    file = row;
    const result = await lib.moveFile(A, aisha, FILE, { from, to });
    assert.ok("ok" in result, `${from} to ${to}: ${JSON.stringify(result)}`);
    assert.equal(/quote_sent_at = now\(\)/.test(fileUpdate().sql), stamps, `${from} to ${to}`);
  }
});

// ---- 2. Overdue files stay in the counts ------------------------------------------------------

test("the desk counts overdue files apart from those due this week (final review 2)", async () => {
  deskFiles = [
    { id: "f1", due_on: "2026-11-20" }, // overdue
    { id: "f2", due_on: "2026-11-30" }, // overdue
    { id: "f3", due_on: "2026-12-01" }, // today: due this week
    { id: "f4", due_on: "2026-12-08" }, // the week's last day
    { id: "f5", due_on: "2026-12-09" }, // later
    { id: "f6", due_on: "2026-11-01", closed_at: ago(2), closed_reason: "lost" }, // closed: not overdue
    { id: "f7" },
  ];
  const desk = await lib.getDesk({ organizationId: A, slug: "juris-prime-legal", timezone: "Asia/Dubai" });
  assert.deepEqual(Object.keys(desk.counts).sort(), ["dueThisWeek", "overdue", "stuck", "unpaidQuotes"]);
  assert.equal(desk.counts.overdue, 2);
  assert.equal(desk.counts.dueThisWeek, 2);
});

// ---- 6. A gate's field is not cleared past its gate -------------------------------------------

test("a gate's field cannot be cleared once the file is past that gate, and nothing is written (final review 6)", async () => {
  const paid = { quote_aed: "5000", quote_sent_at: ago(2), paid_aed: "5000", paid_on: "2026-11-30" };
  const legalChecked = { lane: "legal", other_party: "Acme LLC", conflict_checked_at: ago(3) };
  const legalEngaged = { ...legalChecked, engagement_signed_on: "2026-11-29", paid_aed: "3000", paid_on: "2026-11-29" };
  const refused = [
    [{ step: "B3", quote_aed: "5000", quote_sent_at: ago(1) }, { quoteAed: null }],
    [{ step: "B5", ...paid }, { quoteAed: null }],
    [{ step: "B4", ...paid }, { paidAed: null }],
    [{ step: "B6", ...paid }, { paidOn: null }],
    [{ lane: "visa", step: "V3", quote_aed: "900", quote_sent_at: ago(1) }, { quoteAed: null }],
    [{ lane: "attestation", step: "A3", ...paid }, { paidAed: null }],
    [{ ...legalChecked, step: "L4" }, { otherParty: null }],
    [{ ...legalChecked, step: "L4" }, { otherParty: "   " }],
    [{ ...legalChecked, step: "L5" }, { conflictChecked: false }],
    [{ ...legalEngaged, step: "L6" }, { paidAed: null }],
    [{ ...legalEngaged, step: "L7" }, { paidOn: null }],
    [{ ...legalEngaged, step: "L6" }, { engagementSignedOn: null }],
  ];
  for (const [row, fields] of refused) {
    log = [];
    file = row;
    assert.deepEqual(await lib.updateFile(A, aisha, FILE, fields), { refused: BACK }, `${row.step} ${JSON.stringify(fields)}`);
    assert.equal(fileUpdate(), undefined, `${row.step} ${JSON.stringify(fields)} was written`);
  }
  // Before its gate, a field clears as before.
  const allowed = [
    [{ step: "B2", quote_aed: "5000" }, { quoteAed: null }],
    [{ step: "B3", quote_aed: "5000", quote_sent_at: ago(1), paid_aed: "10", paid_on: "2026-11-30" }, { paidAed: null, paidOn: null }],
    [{ ...legalChecked, step: "L3" }, { otherParty: null, conflictChecked: false }],
    [{ ...legalEngaged, step: "L5" }, { paidAed: null, paidOn: null, engagementSignedOn: null }],
    [{ ...legalEngaged, step: "L6" }, { otherParty: "Acme Holdings LLC", paidAed: 3500, summary: null }],
  ];
  for (const [row, fields] of allowed) {
    log = [];
    file = row;
    const saved = await lib.updateFile(A, aisha, FILE, fields);
    assert.ok(!("refused" in saved), `${row.step} ${JSON.stringify(fields)}: ${saved.refused}`);
    assert.ok(fileUpdate(), `${row.step} ${JSON.stringify(fields)} was not written`);
  }
});
