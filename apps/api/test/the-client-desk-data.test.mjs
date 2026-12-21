// The client desk's records (1 Dec 2026): one open file per client and lane,
// however many people (or the AI) open it at once; a move lands once, on the
// step it set out from, and the rules refuse before anything is written; the
// history is only added to; and what the AI may tell a client about their own
// files never carries the other party, the notes, or a legal fee.
//
// The source checks always run. The database cases run only against the
// throwaway Postgres (schema.sql plus every migration), seeded as the owner
// and acting as `nexus_app` through @nexus/db:
//
//   AUDIT_TEST_OWNER_URL=postgres://nexus:x@localhost:55434/nexus
//   AUDIT_TEST_APP_URL=postgres://nexus_app:x@localhost:55434/nexus
//
// Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md §5.3, §5.5
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const SRC = readFileSync(join(root, "packages", "db", "src", "client-desk.ts"), "utf8");
const INDEX = readFileSync(join(root, "packages", "db", "src", "index.ts"), "utf8");
const MIGRATION = readFileSync(join(root, "packages", "db", "migrations", "114-the-client-desk.sql"), "utf8");

/** The source of one exported function, up to the next export. */
function body(name) {
  const start = SRC.indexOf(`export async function ${name}(`);
  assert.ok(start >= 0, `${name} is not exported`);
  const next = SRC.indexOf("\nexport ", start + 1);
  return SRC.slice(start, next < 0 ? undefined : next);
}

const TENANT = [
  "listServices", "createService", "updateService", "getDesk", "filesForContact", "openFile",
  "updateFile", "moveFile", "closeFile", "reopenFile", "fileHistory", "fileStatusForContact",
];

test("the desk's records are exported from @nexus/db", () => {
  assert.match(INDEX, /export \* from "\.\/client-desk\.js";/);
  for (const name of [...TENANT, "organizationIdsForSlugs"]) body(name);
});

test("every read and write of a business's files runs inside that business's tenant scope", () => {
  for (const name of TENANT.filter((n) => n !== "fileStatusForContact")) assert.match(body(name), /withTenant\(/, name);
  // The status read switches scope per business (fix round 1): a nested withTenant
  // would keep the conversation's scope and read the sister business as empty.
  assert.match(body("fileStatusForContact"), /withServingTenant\(businessId,/);
  assert.doesNotMatch(body("fileStatusForContact"), /withTenant\(/);
  // The one exception reads only the tenant registry, which every business reads.
  const lookup = body("organizationIdsForSlugs");
  assert.match(lookup, /from organizations/);
  assert.doesNotMatch(lookup, /client_files|desk_services|client_file_moves|contacts/);
});

test("what the AI may tell a client is read without the other party or the notes", () => {
  const status = body("fileStatusForContact");
  assert.doesNotMatch(status, /other_party/);
  assert.doesNotMatch(status, /notes/);
  assert.doesNotMatch(status, /select \*|\w\.\*/);
  // One business at a time, each named in its own query.
  assert.match(status, /withServingTenant\(\w+,/);
  assert.match(status, /f\.organization_id = \$1/);
  assert.match(status, /f\.closed_at is null/);
});

test("opening a file makes one, however many open it at once", () => {
  const open = body("openFile");
  // client_files_one_open is a partial unique index, so it is named by its columns and predicate.
  assert.match(SRC, /client_files_one_open/);
  assert.match(open, /on conflict \(organization_id, contact_id, lane\) where closed_at is null do nothing/);
  // Only on a lane of this business's own desk, read from its slug.
  assert.match(open, /deskOf\(organizationId\)/);
  assert.match(SRC, /async function deskOf[\s\S]*?select slug from organizations where id = \$1[\s\S]*?deskFor\(/);
});

test("a move lands only on the step it set out from, and never on a closed file", () => {
  assert.match(body("moveFile"), /and step = \$\d+ and closed_at is null/);
  assert.match(body("moveFile"), /deskMoveProblem\(/);
  assert.match(body("closeFile"), /deskCloseProblem\(/);
});

test("every open, move, close and reopen writes its history line; nothing is ever deleted", () => {
  for (const name of ["openFile", "moveFile", "closeFile", "reopenFile"]) assert.match(body(name), /logMove\(/, name);
  assert.match(SRC, /insert into client_file_moves/);
  assert.doesNotMatch(SRC, /\bdelete from\b/i);
  assert.doesNotMatch(SRC, /update client_file_moves/i);
});

/** Where `needle` first appears in a function's source; fails when it is missing. */
function at(name, needle) {
  const i = body(name).indexOf(needle);
  assert.ok(i >= 0, `${name} has no ${needle}`);
  return i;
}

test("migration 114's checks are asked in plain words before the write, never left to abort the transaction", () => {
  for (const words of [
    "A payment link must start with https:// and be at most 500 characters.",
    "A summary is at most 500 characters.",
    "The other party's name is at most 200 characters.",
    "Notes are at most 4,000 characters.",
    "A service name is at most 160 characters.",
    "Turnaround is a whole number of days from 0 to 365.",
  ]) {
    assert.ok(SRC.includes(`"${words}"`), words);
  }
  assert.match(SRC, /cannot be negative\./);
  assert.match(SRC, /is too large\./);
  for (const limit of ["SUMMARY_MAX = 500", "OTHER_PARTY_MAX = 200", "NOTES_MAX = 4000", "LINK_MAX = 500", "SERVICE_NAME_MAX = 160"]) {
    assert.ok(SRC.includes(`const ${limit};`), limit);
  }
  assert.ok(SRC.includes("/^https:\\/\\//.test(f.paymentLink)"));
  // Each refusal is reached before its statement.
  assert.ok(at("updateFile", "fileFieldsProblem(fields)") < at("updateFile", "update client_files"));
  assert.ok(at("createService", "serviceFieldsProblem(") < at("createService", "insert into desk_services"));
  assert.ok(at("updateService", "serviceFieldsProblem(") < at("updateService", "update desk_services"));
});

test("what the AI opens is cut to fit rather than refused", () => {
  assert.ok(at("openFile", "cut(clean(input.summary), SUMMARY_MAX)") < at("openFile", "insert into client_files"));
  assert.ok(at("openFile", "cut(clean(input.otherParty), OTHER_PARTY_MAX)") < at("openFile", "insert into client_files"));
  assert.match(body("openFile"), /openedBy, input\.serviceId \?\? null, summary, otherParty,/);
});

test("dates come back as the day written, never as a time in someone's zone", () => {
  for (const col of ["paid_on", "engagement_signed_on", "poa_issued_on", "due_on"]) {
    assert.match(SRC, new RegExp(`\\bf\\.${col}::text`), col);
  }
});

// ---------------------------------------------------------------------------
// Against a real Postgres
// ---------------------------------------------------------------------------

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `11430000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NUMBER_OWNER = id(3); // owns the shared WhatsApp number, and so the contact rows
const STRANGER_ORG = id(4);
const STAFF_A = id(11); // Aisha, JurisPrime Legal
const STAFF_B = id(12); // Bilal, JurisPrime
const ADMIN = id(13);
const CLIENT = id(21); // served by both JurisPrime businesses on the shared number
const OTHER = id(22); // served by JurisPrime Legal only
const STRANGER = id(23); // never served by either
const TZ = "Asia/Dubai";
const COLLEAGUE = "A colleague will share the fee and payment details.";

const aisha = { employeeId: STAFF_A };
const bilal = { employeeId: STAFF_B };
const admin = { adminId: ADMIN };

let owner;
let dbTurn;
let lib;
let LEGAL; // juris-prime-legal's id
let PRIME; // juris-prime's id
const created = [];

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261201)");
  await owner.query(MIGRATION);
  // The desk is keyed by slug; use the two businesses if the database already has them.
  // The two JurisPrime businesses answer on the owner's number, as they do live.
  const { rows: made } = await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'juris-prime-legal', 'Desk Records Legal', '911433', '811433', 'Asia/Dubai'),
            ($2, 'juris-prime', 'Desk Records Prime', '911433', '811433', 'Asia/Dubai'),
            ($3, 'cdr-number-owner', 'Desk Records Owner', '911433', '811433', 'Asia/Dubai'),
            ($4, 'cdr-stranger', 'Desk Records Stranger', '911434', '811434', 'Asia/Dubai')
     on conflict (slug) do nothing returning id`,
    [id(1), id(2), NUMBER_OWNER, STRANGER_ORG]
  );
  created.push(...made.map((r) => r.id));
  const { rows } = await owner.query(`select id, slug from organizations where slug in ('juris-prime-legal', 'juris-prime')`);
  LEGAL = rows.find((r) => r.slug === "juris-prime-legal").id;
  PRIME = rows.find((r) => r.slug === "juris-prime").id;
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name) values ($1, $3, 'CDR1', 'Aisha'), ($2, $4, 'CDR2', 'Bilal')`,
    [STAFF_A, STAFF_B, LEGAL, PRIME]
  );
  await owner.query(`insert into admins (id, email, full_name, password_hash, is_active) values ($1, 'desk-admin@localhost.test', 'Desk Admin', 'x', true)`, [ADMIN]);
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, display_name) values
       ($1, $4, '971507430001', 'Client One'),
       ($2, $4, '971507430002', 'Client Two'),
       ($3, $5, '971507430003', 'Stranger')`,
    [CLIENT, OTHER, STRANGER, NUMBER_OWNER, STRANGER_ORG]
  );
  await owner.query(`update contacts set served_organization_ids = array[$1::uuid, $2::uuid, $3::uuid] where id = $4`, [NUMBER_OWNER, LEGAL, PRIME, CLIENT]);
  await owner.query(`update contacts set served_organization_ids = array[$1::uuid, $2::uuid] where id = $3`, [NUMBER_OWNER, LEGAL, OTHER]);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  // Contacts take their files and their history with them.
  await owner.query(`delete from contacts where id in ($1, $2, $3)`, [CLIENT, OTHER, STRANGER]);
  await owner.query(`delete from desk_services where name like 'CDR %'`);
  await owner.query(`delete from employees where id in ($1, $2)`, [STAFF_A, STAFF_B]);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  if (created.length) await owner.query(`delete from organizations where id = any($1::uuid[])`, [created]);
  if (dbTurn) {
    await dbTurn.query("select pg_advisory_unlock(20261201)");
    dbTurn.release();
  }
  await owner.end();
  await lib.getPool().end();
});

const movesOf = async (fileId) =>
  (await owner.query(`select kind, from_step, to_step, closed_reason, by_employee_id, by_admin_id, by_ai from client_file_moves where file_id = $1 order by at, kind`, [fileId])).rows;
const openCount = async (org, contact, lane) =>
  (await owner.query(`select count(*)::int as n from client_files where organization_id = $1 and contact_id = $2 and lane = $3 and closed_at is null`, [org, contact, lane])).rows[0].n;

let setup; // Client One's business-setup file at JurisPrime Legal

test("(a) two people opening the same client's file at once make one file", db, async () => {
  const [one, two] = await Promise.all([
    lib.openFile(LEGAL, aisha, { contactId: CLIENT, lane: "setup", summary: "Free zone company" }),
    lib.openFile(LEGAL, { ai: true }, { contactId: CLIENT, lane: "setup", summary: "Company formation" }),
  ]);
  assert.deepEqual([one.existing, two.existing].sort(), [false, true]);
  assert.equal(one.file.id, two.file.id);
  assert.equal(one.file.step, "B1");
  assert.equal(one.file.contact.name, "Client One");
  assert.equal(await openCount(LEGAL, CLIENT, "setup"), 1);
  setup = one.file;
  const moves = await movesOf(setup.id);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].kind, "open");
  assert.equal(moves[0].to_step, "B1");
  // Opened again later: the same file, and no second history line.
  const again = await lib.openFile(LEGAL, aisha, { contactId: CLIENT, lane: "setup" });
  assert.deepEqual([again.existing, again.file.id], [true, setup.id]);
  assert.equal((await movesOf(setup.id)).length, 1);
});

test("a file opens only on a lane of this desk, for a client this business serves, at the first step", db, async () => {
  assert.deepEqual(await lib.openFile(LEGAL, aisha, { contactId: CLIENT, lane: "attestation" }), {
    refused: "That lane is not on this business's desk.",
  });
  assert.deepEqual(await lib.openFile(LEGAL, aisha, { contactId: CLIENT, lane: "nonsense" }), {
    refused: "That lane is not on this business's desk.",
  });
  const stranger = await lib.openFile(LEGAL, aisha, { contactId: STRANGER, lane: "visa" });
  assert.ok("refused" in stranger);
  assert.equal(await openCount(LEGAL, STRANGER, "visa"), 0);
  const ai = await lib.openFile(LEGAL, { ai: true }, { contactId: OTHER, lane: "visa", summary: "Family visa" });
  assert.equal(ai.file.step, "V1");
  assert.equal(ai.file.openedBy, "ai");
  assert.deepEqual((await movesOf(ai.file.id)).map((m) => [m.kind, m.to_step, m.by_ai]), [["open", "V1", true]]);
});

test("(f) a quote amount typed before the quote step is a draft, not sent (final review 1)", db, async () => {
  const filled = await lib.updateFile(LEGAL, aisha, setup.id, { quoteAed: 12500, paymentLink: "https://pay.example/q1" });
  assert.equal(filled.quoteAed, 12500);
  assert.equal(filled.quoteSentAt, null);
  const { rows } = await owner.query(`select quote_sent_at from client_files where id = $1`, [setup.id]);
  assert.equal(rows[0].quote_sent_at, null);
  const changed = await lib.updateFile(LEGAL, aisha, setup.id, { quoteAed: 12000 });
  assert.equal(changed.quoteSentAt, null);
});

test("(c) a file cannot reach the quote step without a quote", db, async () => {
  const bare = await lib.openFile(LEGAL, aisha, { contactId: OTHER, lane: "setup" });
  assert.deepEqual((await lib.moveFile(LEGAL, aisha, bare.file.id, { from: "B1", to: "B2" })).ok.step, "B2");
  assert.deepEqual(await lib.moveFile(LEGAL, aisha, bare.file.id, { from: "B2", to: "B3" }), { refused: "Add the quote amount first." });
  assert.deepEqual((await movesOf(bare.file.id)).map((m) => m.kind), ["open", "move"]);
  // The amount typed at B2 is a draft; entering B3 with it sends the quote (final review 1).
  assert.equal((await lib.updateFile(LEGAL, aisha, bare.file.id, { quoteAed: 800 })).quoteSentAt, null);
  const draft = (await lib.fileStatusForContact([LEGAL], OTHER)).find((s) => s.lane === "setup");
  assert.deepEqual([draft.quote, draft.note], [null, "A colleague will confirm the current quote."]);
  const sent = (await lib.moveFile(LEGAL, aisha, bare.file.id, { from: "B2", to: "B3" })).ok;
  assert.ok(Date.now() - Date.parse(sent.quoteSentAt) < 60_000);
  const live = (await lib.fileStatusForContact([LEGAL], OTHER)).find((s) => s.lane === "setup");
  assert.deepEqual([live.quote, live.note], [{ amountAed: 800, link: null }, null]);
  // Past its gate, the quote is not cleared (final review 6).
  assert.deepEqual(await lib.updateFile(LEGAL, aisha, bare.file.id, { quoteAed: null }), { refused: "Move the file back before clearing this." });
});

test("(b) a move from a step the file has left lands nowhere and writes nothing", db, async () => {
  const moved = await lib.moveFile(LEGAL, aisha, setup.id, { from: "B1", to: "B2" });
  assert.equal(moved.ok.step, "B2");
  assert.ok(Date.now() - Date.parse(moved.ok.inStepSince) < 60_000);
  assert.deepEqual(await lib.moveFile(LEGAL, aisha, setup.id, { from: "B1", to: "B3" }), { moved: "B2" });
  assert.deepEqual((await movesOf(setup.id)).map((m) => [m.kind, m.from_step, m.to_step]), [
    ["open", null, "B1"],
    ["move", "B1", "B2"],
  ]);
});

test("conflict checked stamps who and when; unchecked clears all three", db, async () => {
  const legal = await lib.openFile(LEGAL, aisha, { contactId: CLIENT, lane: "legal", otherParty: "Acme LLC" });
  const checked = await lib.updateFile(LEGAL, aisha, legal.file.id, { conflictChecked: true });
  assert.ok(checked.conflictCheckedAt);
  assert.equal(checked.conflictCheckedBy, "Aisha");
  let { rows } = await owner.query(`select conflict_checked_by_employee_id, conflict_checked_by_admin_id from client_files where id = $1`, [legal.file.id]);
  assert.deepEqual([rows[0].conflict_checked_by_employee_id, rows[0].conflict_checked_by_admin_id], [STAFF_A, null]);
  const cleared = await lib.updateFile(LEGAL, aisha, legal.file.id, { conflictChecked: false });
  assert.equal(cleared.conflictCheckedAt, null);
  assert.equal(cleared.conflictCheckedBy, null);
  ({ rows } = await owner.query(`select conflict_checked_by_employee_id, conflict_checked_by_admin_id from client_files where id = $1`, [legal.file.id]));
  assert.deepEqual([rows[0].conflict_checked_by_employee_id, rows[0].conflict_checked_by_admin_id], [null, null]);
  // Somebody on another business's staff cannot be assigned.
  assert.ok("refused" in (await lib.updateFile(LEGAL, aisha, legal.file.id, { assignedEmployeeId: STAFF_B })));
});

test("(d) a client's status reads only the businesses asked for, and never a legal fee", db, async () => {
  const legal = (await lib.filesForContact(LEGAL, CLIENT)).find((f) => f.lane === "legal");
  await lib.updateFile(LEGAL, admin, legal.id, { quoteAed: 3000, paymentLink: "https://pay.example/legal", notes: "Private note" });
  const attest = await lib.openFile(PRIME, bilal, { contactId: CLIENT, lane: "attestation", summary: "Degree" });
  assert.equal(attest.existing, false);

  const one = await lib.fileStatusForContact([LEGAL], CLIENT);
  assert.ok(one.length >= 2);
  assert.ok(one.every((s) => s.business === "juris-prime-legal"));
  assert.ok(!one.some((s) => s.lane === "attestation"));

  const both = await lib.fileStatusForContact([LEGAL, PRIME], CLIENT);
  assert.deepEqual(both.find((s) => s.lane === "attestation")?.business, "juris-prime");
  assert.deepEqual(both.find((s) => s.lane === "setup")?.business, "juris-prime-legal");

  const legalStatus = both.find((s) => s.lane === "legal");
  assert.equal(legalStatus.quote, null);
  assert.equal(legalStatus.note, COLLEAGUE);
  // Still at B2, the setup file's amount is a draft: not told (final review 1).
  const setupStatus = both.find((s) => s.lane === "setup");
  assert.equal(setupStatus.quote, null);
  assert.equal(setupStatus.note, "A colleague will confirm the current quote.");
  assert.equal(setupStatus.stepPlain, "We are working out your company setup requirements.");
  for (const s of both) {
    assert.ok(!("otherParty" in s) && !("notes" in s));
    assert.doesNotMatch(JSON.stringify(s), /Acme|Private note/);
  }

  // Asked from inside a conversation's transaction (the AI's path), scoped to the
  // number's owner or to one of the two businesses: still the true answer for both.
  const key = (list) => list.map((s) => `${s.business}/${s.lane}`).sort();
  const fromOwner = await lib.withTenant(NUMBER_OWNER, () => lib.fileStatusForContact([LEGAL, PRIME], CLIENT));
  assert.deepEqual(key(fromOwner), key(both));
  const fromLegal = await lib.withTenant(LEGAL, () => lib.fileStatusForContact([LEGAL, PRIME], CLIENT));
  assert.deepEqual(key(fromLegal), key(both));
  const fromPrime = await lib.withTenant(PRIME, async () => {
    const statuses = await lib.fileStatusForContact([LEGAL, PRIME], CLIENT);
    // The transaction is still the conversation's own business afterwards.
    const { rows } = await lib.getPool().query(`select current_setting('app.current_org', true) as org`);
    assert.equal(rows[0].org, PRIME);
    return statuses;
  });
  assert.deepEqual(key(fromPrime), key(both));
});

test("a check is refused in words before the write; what the AI opens is cut to fit", db, async () => {
  const legal = (await lib.filesForContact(LEGAL, CLIENT)).find((f) => f.lane === "legal" && !f.closedAt);
  assert.deepEqual(await lib.updateFile(LEGAL, aisha, legal.id, { paymentLink: "http://pay.example/x" }), {
    refused: "A payment link must start with https:// and be at most 500 characters.",
  });
  assert.deepEqual(await lib.updateFile(LEGAL, aisha, legal.id, { quoteAed: -1 }), { refused: "The quote amount cannot be negative." });
  assert.deepEqual(await lib.updateFile(LEGAL, aisha, legal.id, { notes: "x".repeat(4001) }), { refused: "Notes are at most 4,000 characters." });
  assert.deepEqual(await lib.createService(LEGAL, admin, { lane: "setup", name: "CDR " + "x".repeat(160) }), {
    refused: "A service name is at most 160 characters.",
  });
  // The AI's long summary and other party are kept, cut to the column's size.
  const opened = await lib.openFile(PRIME, { ai: true }, { contactId: CLIENT, lane: "attestation" });
  assert.equal(opened.existing, true); // (d) opened it; an existing file is handed back untouched
  const fresh = await lib.openFile(LEGAL, { ai: true }, {
    contactId: OTHER, lane: "legal", summary: "s".repeat(700), otherParty: "p".repeat(300),
  });
  assert.equal(fresh.existing, false);
  assert.equal(fresh.file.summary.length, 500);
  assert.equal(fresh.file.otherParty.length, 200);
});

test("(e) a closed file does not move, and reopens only while no other file is open", db, async () => {
  assert.deepEqual(await lib.closeFile(LEGAL, aisha, setup.id, { reason: "delivered" }), { refused: "That is not a way to close this lane." });
  assert.deepEqual(await lib.closeFile(LEGAL, aisha, setup.id, { reason: "lost" }), { ok: true });
  assert.deepEqual(await lib.closeFile(LEGAL, aisha, setup.id, { reason: "lost" }), { closed: true });
  assert.deepEqual(await lib.moveFile(LEGAL, aisha, setup.id, { from: "B2", to: "B3" }), { closed: true });
  assert.deepEqual(await lib.updateFile(LEGAL, aisha, setup.id, { summary: "late" }), { closed: true });
  // Closed in the last 30 days, it is still on the desk.
  const desk = await lib.getDesk({ organizationId: LEGAL, slug: "juris-prime-legal", timezone: TZ });
  assert.deepEqual(desk.lanes, ["legal", "setup", "visa"]);
  assert.deepEqual(Object.keys(desk.counts).sort(), ["dueThisWeek", "overdue", "stuck", "unpaidQuotes"]);
  assert.ok(desk.files.some((f) => f.id === setup.id && f.closedReason === "lost"));

  const fresh = await lib.openFile(LEGAL, aisha, { contactId: CLIENT, lane: "setup" });
  assert.equal(fresh.existing, false);
  assert.deepEqual(await lib.reopenFile(LEGAL, admin, setup.id), { refused: "This client already has an open file on this lane." });
  await lib.closeFile(LEGAL, aisha, fresh.file.id, { reason: "no_response" });
  const reopened = await lib.reopenFile(LEGAL, admin, setup.id);
  assert.equal(reopened.closedAt, null);
  assert.equal(reopened.step, "B2");
  assert.equal(await openCount(LEGAL, CLIENT, "setup"), 1);

  const history = await lib.fileHistory(LEGAL, setup.id);
  assert.deepEqual(
    history.map((m) => [m.kind, m.from, m.to, m.reason]),
    [
      ["open", null, "B1", null],
      ["move", "B1", "B2", null],
      ["close", "B2", null, "lost"],
      ["reopen", null, "B2", null],
    ]
  );
  // Whichever of (a)'s two openings won the race opened it: Aisha, or the AI.
  assert.ok(["Aisha", "AI"].includes(history[0].by));
  assert.deepEqual(history.slice(1).map((m) => m.by), ["Aisha", "Aisha", "Desk Admin"]);
  // Another business cannot read it.
  assert.equal(await lib.fileHistory(PRIME, setup.id), null);
  assert.equal(await lib.moveFile(PRIME, bilal, setup.id, { from: "B2", to: "B1" }), null);
});

test("the services list is kept per lane, and a legal fee is only ever set by a lawyer", db, async () => {
  assert.deepEqual(await lib.createService(LEGAL, admin, { lane: "legal", name: "CDR Opinion", feeKind: "fixed", feeFromAed: 500 }), {
    refused: "A lawyer sets legal fees; legal services take no fee.",
  });
  const legal = await lib.createService(LEGAL, admin, { lane: "legal", name: "CDR Opinion" });
  assert.equal(legal.feeKind, "lawyer_sets");
  const visa = await lib.createService(LEGAL, admin, { lane: "visa", name: "CDR Visa", feeKind: "fixed", feeFromAed: 750, documents: ["Passport"] });
  assert.equal(visa.feeFromAed, 750);
  assert.deepEqual(await lib.updateService(LEGAL, admin, visa.id, { lane: "setup" }), { refused: "A service's lane cannot change." });
  assert.deepEqual(await lib.updateService(LEGAL, admin, visa.id, { feeKind: "range" }), {
    refused: "A range needs a from and a to amount, from the lower.",
  });
  const ranged = await lib.updateService(LEGAL, admin, visa.id, { feeKind: "range", feeToAed: 900 });
  assert.deepEqual([ranged.feeFromAed, ranged.feeToAed], [750, 900]);
  await lib.updateService(LEGAL, admin, legal.id, { active: false });
  const active = await lib.listServices(LEGAL, { activeOnly: true });
  assert.ok(!active.some((s) => s.id === legal.id));
  assert.ok((await lib.listServices(LEGAL)).some((s) => s.id === legal.id));
  assert.deepEqual(await lib.listServices(PRIME).then((l) => l.filter((s) => s.id === visa.id)), []);

  // A file on that service carries its documents, and the status names what is missing.
  const file = await lib.openFile(LEGAL, aisha, { contactId: OTHER, lane: "visa" });
  const withService = await lib.updateFile(LEGAL, aisha, file.file.id, { serviceId: visa.id });
  assert.deepEqual(withService.documentsRequired, ["Passport"]);
  assert.ok("refused" in (await lib.updateFile(LEGAL, aisha, file.file.id, { serviceId: legal.id })));
  const status = (await lib.fileStatusForContact([LEGAL], OTHER)).find((s) => s.lane === "visa");
  assert.deepEqual(status.missingDocuments, ["Passport"]);
});

test("the two JurisPrime businesses are found by slug", db, async () => {
  const found = await lib.organizationIdsForSlugs(["juris-prime-legal", "juris-prime", "no-such-business"]);
  assert.deepEqual(
    found.map((o) => [o.slug, o.id]).sort(),
    [["juris-prime", PRIME], ["juris-prime-legal", LEGAL]]
  );
});

// 21 Dec 2026: a file a staff member opened showed "Unassigned", so it was not
// under their Mine. The opener now holds it; the admin and the AI open files
// nobody holds yet, for someone to take.
test("a file a staff member opens is theirs; one the admin or the AI opens waits for someone", db, async () => {
  const FRESH = id(24);
  await owner.query(`insert into contacts (id, organization_id, wa_id, display_name) values ($1, $2, '971507430004', 'Client Four')`, [FRESH, NUMBER_OWNER]);
  await owner.query(`update contacts set served_organization_ids = array[$1::uuid, $2::uuid] where id = $3`, [NUMBER_OWNER, LEGAL, FRESH]);
  try {
    const holder = async (fileId) =>
      (await owner.query(`select assigned_employee_id from client_files where id = $1`, [fileId])).rows[0].assigned_employee_id;
    const mine = await lib.openFile(LEGAL, aisha, { contactId: FRESH, lane: "legal" });
    assert.equal(await holder(mine.file.id), STAFF_A);
    assert.equal(mine.file.assignee?.id, STAFF_A);
    const theAdmins = await lib.openFile(LEGAL, admin, { contactId: FRESH, lane: "setup" });
    assert.equal(await holder(theAdmins.file.id), null);
    const theAIs = await lib.openFile(LEGAL, { ai: true }, { contactId: FRESH, lane: "visa" });
    assert.equal(await holder(theAIs.file.id), null);
    // Opening one that is already open changes nobody's file.
    const again = await lib.openFile(LEGAL, aisha, { contactId: FRESH, lane: "setup" });
    assert.equal(again.existing, true);
    assert.equal(await holder(theAdmins.file.id), null);
  } finally {
    await owner.query(`delete from contacts where id = $1`, [FRESH]);
  }
});
