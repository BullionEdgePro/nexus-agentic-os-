/**
 * The AI desk manager's data layer (23 Dec 2026): the facts it decides on, its
 * log, the hand-off list, undo and the per-file lock. JurisPrime family only.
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

const id = (n) => `14000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STAFF_L = id(11);
const STAFF_P = id(12);
const ADMIN = id(14);
const SVC_VISA = id(21);
const AI = { ai: true };
const jana = { employeeId: STAFF_L };
const admin = { adminId: ADMIN };
const NUMBER = "914000";

let owner;
let dbTurn;
let lib;
let LEGAL; // juris-prime-legal
let PRIME; // juris-prime
let ABR;
let SFS;
const createdOrgs = [];
const contacts = [];

async function contact(org, n, name, over = {}) {
  const { rows } = await owner.query(
    `insert into contacts (organization_id, wa_id, display_name, reengagement_opted_out) values ($1, $2, $3, $4) returning id`,
    [org, `9715074640${String(n).padStart(2, "0")}`, name, over.optedOut ?? false]
  );
  contacts.push(rows[0].id);
  return rows[0].id;
}

/** A client of `org` with a file opened on `lane`. */
async function opened(org, lane, n, name, extra = {}) {
  const contactId = await contact(org, n, name ?? `AID Client ${n}`);
  const made = await lib.openFile(org, admin, { contactId, lane, ...extra });
  return made.file;
}

/** A chat owned by `ownerOrg`, served by `routed`, with inbound then outbound messages. */
async function chat(ownerOrg, contactId, routed, bodies, over = {}) {
  const { rows } = await owner.query(
    `insert into conversations (organization_id, contact_id, routed_organization_id, is_human_handoff) values ($1, $2, $3, $4) returning id`,
    [ownerOrg, contactId, routed, over.handoff ?? false]
  );
  for (const [i, [direction, body]] of bodies.entries()) {
    await owner.query(
      `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, status, created_at)
       values ($1, $2, $3, $4, $5, $6, 'delivered', now() - make_interval(mins => $7))`,
      [ownerOrg, rows[0].id, contactId, direction, direction === "inbound" ? "contact" : "ai_agent", body, bodies.length - i]
    );
  }
  return rows[0].id;
}

const row = async (fileId) => (await owner.query(`select * from client_files where id = $1`, [fileId])).rows[0];
const hoursAhead = (at) => (new Date(at).getTime() - Date.now()) / 3_600_000;
const log = (org, fileId, action, over = {}) =>
  lib.recordAiAction(org, { fileId, action, input: {}, reason: "because", confidence: "high", result: "done", ...over });

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261201)");
  const { rows: made } = await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'juris-prime-legal', 'AID Legal', $5, '814000', 'Asia/Dubai'),
            ($2, 'juris-prime', 'AID Prime', $5, '814000', 'Asia/Dubai'),
            ($3, 'abr', 'AID ABR', '914001', '814001', 'Asia/Dubai'),
            ($4, 'sfs', 'AID SFS', '914002', '814002', 'Asia/Dubai')
     on conflict (slug) do nothing returning id`,
    [id(1), id(2), id(3), id(4), NUMBER]
  );
  createdOrgs.push(...made.map((r) => r.id));
  const orgs = (await owner.query(`select id, slug from organizations where slug in ('juris-prime-legal', 'juris-prime', 'abr', 'sfs')`)).rows;
  const orgId = (slug) => orgs.find((r) => r.slug === slug).id;
  [LEGAL, PRIME, ABR, SFS] = ["juris-prime-legal", "juris-prime", "abr", "sfs"].map(orgId);
  await owner.query(`delete from contacts where wa_id like '9715074640%'`);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name) values ($1, $3, 'AID1', 'Jana'), ($2, $3, 'AID2', 'Peter')`,
    [STAFF_L, STAFF_P, LEGAL]
  );
  await owner.query(`insert into admins (id, email, full_name, password_hash, is_active) values ($1, 'aid-admin@localhost.test', 'AID Admin', 'x', true)`, [ADMIN]);
  await owner.query(
    `insert into desk_services (id, organization_id, lane, name, fee_kind, fee_from_aed, documents)
     values ($1, $2, 'visa', 'AID Family visa', 'fixed', 1500, '{Passport,Photo,"Emirates ID"}')`,
    [SVC_VISA, LEGAL]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  await owner.query(`delete from contacts where id = any($1::uuid[])`, [contacts]);
  await owner.query(`delete from desk_services where id = $1`, [SVC_VISA]);
  await owner.query(`delete from employees where id in ($1, $2)`, [STAFF_L, STAFF_P]);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  if (createdOrgs.length) await owner.query(`delete from organizations where id = any($1::uuid[])`, [createdOrgs]);
  await dbTurn.query("select pg_advisory_unlock(20261201)");
  dbTurn.release();
  await owner.end();
  await lib.getPool().end();
});

test("facts carry the gates, documents and caps", db, async () => {
  const f = await opened(LEGAL, "visa", 1, "AID Sara Khan", { serviceId: SVC_VISA });
  await lib.updateFile(LEGAL, jana, f.id, { quoteAed: 1500, documentsIn: ["passport"], assignedEmployeeId: STAFF_P });
  await lib.moveFile(LEGAL, jana, f.id, { from: "V1", to: "V2" });
  await chat(LEGAL, f.contact.id, LEGAL, [["inbound", "hello"], ["outbound", "hi there"]]);
  await log(LEGAL, f.id, "message_client", { input: { messageKind: "documents" } });
  await log(LEGAL, f.id, "send_quote");
  await log(LEGAL, f.id, "message_client", { input: { messageKind: "conflict" } });
  await log(LEGAL, f.id, "message_client", { result: "watched" });
  await owner.query(
    `insert into bookings (organization_id, contact_id, starts_at, ends_at) values ($1, $2, now() + interval '2 days', now() + interval '2 days 1 hour')`,
    [LEGAL, f.contact.id]
  );

  const facts = await lib.buildFileFacts(LEGAL, f.id, new Date());
  assert.deepEqual(
    [facts.fileId, facts.organizationId, facts.businessSlug, facts.lane, facts.step, facts.closed, facts.daysOnStep],
    [f.id, LEGAL, "juris-prime-legal", "visa", "V2", false, 0]
  );
  assert.deepEqual([facts.quoteAed, facts.paidAed, facts.otherParty, facts.conflictDecision], [1500, null, null, null]);
  assert.deepEqual(facts.documentsIn, ["passport"]);
  assert.deepEqual(facts.documentsMissing, ["Photo", "Emirates ID"]);
  assert.deepEqual(facts.service, { id: SVC_VISA, name: "AID Family visa", feeKind: "fixed", feeAed: 1500 });
  assert.deepEqual([facts.aiMessagesToday, facts.aiMessagesThisStep, facts.aiMessagesBusinessLastHour], [2, 2, 3]);
  assert.deepEqual([facts.assignedEmployeeId, facts.contactName, facts.contactOwnerEmployeeId], [STAFF_P, "AID Sara Khan", null]);
  assert.deepEqual([facts.optedOut, facts.handover, facts.windowOpen, facts.openHandOff], [false, false, true, false]);
  assert.ok(facts.aiHoldUntil, "a person has just moved it");
  assert.equal(facts.aiPausedUntil, null);
  assert.deepEqual(facts.recentMessages.map((m) => [m.from, m.text]), [["client", "hello"], ["business", "hi there"]]);
  // Final review, finding 12: the last message out on the chat, from anyone.
  assert.equal(facts.lastOutboundAt, facts.recentMessages[1].at);
  assert.deepEqual([facts.conflictMatches, facts.reverseMatches], [null, []]);
  const jan = facts.staff.find((s) => s.id === STAFF_L);
  assert.deepEqual(jan, { id: STAFF_L, name: "Jana", openFiles: 0, lanesHandled: ["visa"] });
  assert.equal(facts.staff.find((s) => s.id === STAFF_P).openFiles, 1);
  assert.equal(facts.appointment.cancelled, false);

  // Another step: the step's count starts again, the day's does not.
  await lib.moveFile(LEGAL, jana, f.id, { from: "V2", to: "V3" });
  const next = await lib.buildFileFacts(LEGAL, f.id, new Date());
  assert.deepEqual([next.aiMessagesToday, next.aiMessagesThisStep], [2, 0]);
  assert.equal(await lib.buildFileFacts(PRIME, f.id, new Date()), null, "another business's file");
});

test("facts for a sister-business file read under its own tenant", db, async () => {
  // The client wrote to the shared number (owned by the legal firm) and was routed to Juris Prime.
  const contactId = await contact(LEGAL, 2, "AID Omar Said", { optedOut: false });
  await owner.query(`update contacts set served_organization_ids = array[$2, $3]::uuid[] where id = $1`, [contactId, LEGAL, PRIME]);
  await chat(LEGAL, contactId, PRIME, [["inbound", "my degree"]], { handoff: true });
  await chat(LEGAL, contactId, LEGAL, [["inbound", "a private legal matter"]]);
  const { file } = await lib.openFile(PRIME, AI, { contactId, lane: "attestation" });
  await lib.updateFile(PRIME, admin, file.id, { otherParty: "AID Nobody Atall" });
  // Asked from inside the number owner's transaction, as the message pipeline would.
  const facts = await lib.withTenant(LEGAL, () => lib.buildFileFacts(PRIME, file.id, new Date()));
  assert.deepEqual([facts.organizationId, facts.businessSlug, facts.contactName], [PRIME, "juris-prime", "AID Omar Said"]);
  assert.deepEqual(facts.recentMessages.map((m) => m.text), ["my degree"]);
  assert.deepEqual([facts.handover, facts.windowOpen], [true, true]);
  assert.deepEqual(facts.staff, [], "Juris Prime has no staff yet");
  assert.deepEqual(facts.conflictMatches, [], "the other party was searched for");
  assert.equal(await lib.buildFileFacts(LEGAL, file.id, new Date()), null);
  assert.equal(await log(LEGAL, file.id, "wait"), null, "no row for a file that is not this business's");
  const logged = await log(PRIME, file.id, "wait");
  const stored = (await owner.query(`select organization_id from ai_desk_actions where id = $1`, [logged])).rows[0];
  assert.equal(stored.organization_id, PRIME);
});

test("opted out on any business, a paused chat and no chat are read", db, async () => {
  const f = await opened(LEGAL, "visa", 3);
  let facts = await lib.buildFileFacts(LEGAL, f.id, new Date());
  assert.deepEqual([facts.optedOut, facts.handover, facts.windowOpen, facts.appointment, facts.service], [false, false, false, null, null]);
  assert.equal(facts.lastOutboundAt, null, "no chat, nothing out");
  await owner.query(`update contacts set ai_paused_until = now() + interval '1 hour' where id = $1`, [f.contact.id]);
  await contact(ABR, 3, "AID Twin", { optedOut: true });
  facts = await lib.buildFileFacts(LEGAL, f.id, new Date());
  assert.deepEqual([facts.optedOut, facts.handover], [true, true]);
});

test("the business's AI number paused, the desk manager stands down on every file", db, async () => {
  const f = await opened(LEGAL, "visa", 4);
  assert.equal((await lib.buildFileFacts(LEGAL, f.id, new Date())).handover, false);
  await owner.query(`update organizations set ai_paused = true where id = $1`, [LEGAL]);
  try {
    assert.equal((await lib.buildFileFacts(LEGAL, f.id, new Date())).handover, true);
  } finally {
    await owner.query(`update organizations set ai_paused = false where id = $1`, [LEGAL]);
  }
});

test("reverse conflict finds our client named as an opponent", db, async () => {
  const theirs = await opened(PRIME, "attestation", 4, "AID Someone Else");
  await lib.updateFile(PRIME, admin, theirs.id, { otherParty: "Al-Noor  Trading L.L.C." });
  const mine = await opened(LEGAL, "legal", 5, "al noor trading llc");
  assert.deepEqual(await lib.reverseConflicts(LEGAL, mine.id), [{ name: "Al-Noor  Trading L.L.C.", fileId: theirs.id, open: true }]);
  const facts = await lib.buildFileFacts(LEGAL, mine.id, new Date());
  assert.equal(facts.reverseMatches.length, 1);
  assert.equal(await lib.reverseConflicts(ABR, mine.id), null);
  // And the other way round: the file's other party among the family's clients.
  await lib.updateFile(LEGAL, admin, mine.id, { otherParty: "AID Someone Else" });
  const named = await lib.buildFileFacts(LEGAL, mine.id, new Date());
  assert.ok(named.conflictMatches.some((m) => m.how === "client"));
});

test("undo a move goes back and pauses the AI 48 hours", db, async () => {
  const f = await opened(LEGAL, "visa", 6);
  await lib.moveFile(LEGAL, AI, f.id, { from: "V1", to: "V2" });
  const action = await log(LEGAL, f.id, "move", { input: { to: "V2" } });
  await log(LEGAL, f.id, "wait");
  assert.deepEqual(await lib.undoAiAction(LEGAL, action, jana), { undone: true });
  const after_ = await row(f.id);
  assert.equal(after_.step, "V1");
  assert.equal(after_.updated_by_employee_id, STAFF_L);
  assert.ok(hoursAhead(after_.ai_paused_until) > 47.9 && hoursAhead(after_.ai_paused_until) <= 48.01);
  const stamped = (await owner.query(`select undone_at, undone_by_employee_id from ai_desk_actions where id = $1`, [action])).rows[0];
  assert.ok(stamped.undone_at);
  assert.equal(stamped.undone_by_employee_id, STAFF_L);
  assert.ok((await lib.undoAiAction(LEGAL, action, jana)).refused, "not twice");
  assert.equal(await lib.undoAiAction(PRIME, action, admin), null);
});

test("undo of a wait says there is nothing to undo", db, async () => {
  const f = await opened(LEGAL, "visa", 40);
  const wait = await log(LEGAL, f.id, "wait");
  assert.deepEqual(await lib.undoAiAction(LEGAL, wait, jana), { refused: "Nothing to undo." });
  assert.equal((await row(f.id)).ai_paused_until, null);
});

test("undo refuses an older action", db, async () => {
  const f = await opened(LEGAL, "visa", 7);
  await lib.updateFile(LEGAL, AI, f.id, { assignedEmployeeId: STAFF_L });
  const older = await log(LEGAL, f.id, "assign", { input: { employeeId: STAFF_L, before: { assignedEmployeeId: null } } });
  await lib.moveFile(LEGAL, AI, f.id, { from: "V1", to: "V2" });
  const newer = await log(LEGAL, f.id, "move", { input: { to: "V2" } });
  assert.match((await lib.undoAiAction(LEGAL, older, admin)).refused, /latest/);
  assert.equal((await row(f.id)).ai_paused_until, null);
  // A person has moved it since: nothing is undone.
  await lib.moveFile(LEGAL, admin, f.id, { from: "V2", to: "V1" });
  assert.match((await lib.undoAiAction(LEGAL, newer, admin)).refused, /since/);
});

test("undo puts back an assignee, facts, a conflict decision, a close and only marks a message", db, async () => {
  const a = await opened(LEGAL, "visa", 8);
  await lib.updateFile(LEGAL, AI, a.id, { assignedEmployeeId: STAFF_P });
  const assign = await log(LEGAL, a.id, "assign", { input: { employeeId: STAFF_P, before: { assignedEmployeeId: null } } });
  assert.deepEqual(await lib.undoAiAction(LEGAL, assign, admin), { undone: true });
  assert.equal((await row(a.id)).assigned_employee_id, null);

  await lib.updateFile(LEGAL, AI, a.id, { documentsIn: ["Passport"] });
  const facts = await log(LEGAL, a.id, "set_facts", { input: { facts: { documentsIn: ["Passport"] }, before: { documentsIn: [] } } });
  assert.deepEqual(await lib.undoAiAction(LEGAL, facts, jana), { undone: true });
  assert.deepEqual((await row(a.id)).documents_in, []);

  const message = await log(LEGAL, a.id, "message_client");
  assert.deepEqual(await lib.undoAiAction(LEGAL, message, jana), { undone: true });

  await lib.closeFile(LEGAL, AI, a.id, { reason: "no_response" });
  const close = await log(LEGAL, a.id, "close", { input: { closeReason: "no_response" } });
  assert.deepEqual(await lib.undoAiAction(LEGAL, close, jana), { undone: true });
  assert.equal((await row(a.id)).closed_at, null);

  const c = await opened(LEGAL, "legal", 9);
  await lib.setConflictDecision(LEGAL, AI, c.id, { decision: "conflict", reason: "same name" });
  await lib.closeFile(LEGAL, AI, c.id, { reason: "conflict" });
  const decided = await log(LEGAL, c.id, "conflict_decision", { input: { before: { conflictDecision: null, conflictReason: null }, decision: "conflict", reason: "same name" } });
  assert.deepEqual(await lib.undoAiAction(LEGAL, decided, jana), { undone: true });
  const cleared = await row(c.id);
  assert.deepEqual([cleared.closed_at, cleared.conflict_decision, cleared.conflict_checked_at], [null, null, null]);
});

const SINCE = "The file has changed since; undo it by hand.";

test("undo does not wipe facts a person has edited since", db, async () => {
  const f = await opened(LEGAL, "visa", 16);
  const facts = { documentsIn: ["Passport"], dueOn: "2027-01-10" };
  await lib.updateFile(LEGAL, AI, f.id, facts);
  const action = await log(LEGAL, f.id, "set_facts", { input: { before: { documentsIn: [], dueOn: null }, facts } });
  await lib.updateFile(LEGAL, jana, f.id, { dueOn: "2027-02-01" });
  assert.deepEqual(await lib.undoAiAction(LEGAL, action, jana), { refused: SINCE });
  let stored = await row(f.id);
  assert.deepEqual([stored.documents_in, stored.ai_paused_until], [["Passport"], null]);
  await lib.updateFile(LEGAL, jana, f.id, { dueOn: "2027-01-10", documentsIn: ["Passport", "Photo"] });
  assert.deepEqual(await lib.undoAiAction(LEGAL, action, jana), { refused: SINCE });
  // As the AI left it again: the undo goes through, dates and all.
  await lib.updateFile(LEGAL, jana, f.id, { documentsIn: ["Passport"] });
  assert.deepEqual(await lib.undoAiAction(LEGAL, action, jana), { undone: true });
  stored = await row(f.id);
  assert.deepEqual([stored.documents_in, stored.due_on], [[], null]);
});

test("undo does not wipe a conflict decision a person has recorded since", db, async () => {
  const f = await opened(LEGAL, "legal", 17);
  await lib.setConflictDecision(LEGAL, AI, f.id, { decision: "clear", reason: "no match" });
  const input = { before: { conflictDecision: null, conflictReason: null }, decision: "clear", reason: "no match" };
  const action = await log(LEGAL, f.id, "conflict_decision", { input });
  // The same answer, but now it is the person's.
  await lib.setConflictDecision(LEGAL, jana, f.id, { decision: "clear", reason: "I checked the register" });
  assert.deepEqual(await lib.undoAiAction(LEGAL, action, jana), { refused: SINCE });
  await lib.setConflictDecision(LEGAL, jana, f.id, { decision: "conflict", reason: "found one" });
  assert.deepEqual(await lib.undoAiAction(LEGAL, action, jana), { refused: SINCE });
  const stored = await row(f.id);
  assert.deepEqual([stored.conflict_decision, stored.conflict_reason], ["conflict", "found one"]);
});

test("undo of a quote puts the amount back, unless a person has changed it", db, async () => {
  const f = await opened(LEGAL, "visa", 18);
  await lib.updateFile(LEGAL, AI, f.id, { quoteAed: 1500 });
  const input = { before: { quoteAed: null }, quoteAed: 1500 };
  const action = await log(LEGAL, f.id, "send_quote", { input });
  await lib.updateFile(LEGAL, jana, f.id, { quoteAed: 1800 });
  assert.deepEqual(await lib.undoAiAction(LEGAL, action, jana), { refused: SINCE });
  assert.equal(Number((await row(f.id)).quote_aed), 1800);
  await lib.updateFile(LEGAL, jana, f.id, { quoteAed: 1500 });
  assert.deepEqual(await lib.undoAiAction(LEGAL, action, jana), { undone: true });
  const stored = await row(f.id);
  assert.deepEqual([stored.quote_aed, stored.quote_sent_at, stored.updated_by_employee_id], [null, null, STAFF_L]);
});

test("needs-person lists unresolved hand-offs only", db, async () => {
  await owner.query(`delete from ai_desk_actions where organization_id = $1`, [LEGAL]);
  const f = await opened(LEGAL, "visa", 10, "AID Hand Off");
  const handed = await log(LEGAL, f.id, "hand_to_person", { result: "handed", refusedWhy: "unsure" });
  await log(LEGAL, f.id, "move", { result: "refused" });
  const list = await lib.aiNeedsPerson(LEGAL);
  assert.deepEqual(
    list.map((r) => [r.id, r.fileId, r.action, r.result, r.refusedWhy, r.clientName, r.lane]),
    [[handed, f.id, "hand_to_person", "handed", "unsure", "AID Hand Off", "visa"]]
  );
  assert.equal((await lib.buildFileFacts(LEGAL, f.id, new Date())).openHandOff, true);
  assert.ok(!(await lib.filesToManage(LEGAL, new Date())).includes(f.id), "an open hand-off pauses it");
  assert.deepEqual(await lib.aiNeedsPerson(ABR), []);
  assert.equal(await lib.resolveHandOff(PRIME, handed, admin), false);
  assert.equal(await lib.resolveHandOff(LEGAL, handed, jana), true);
  assert.deepEqual(await lib.aiNeedsPerson(LEGAL), []);
  assert.equal((await lib.buildFileFacts(LEGAL, f.id, new Date())).openHandOff, false);
  assert.ok((await lib.filesToManage(LEGAL, new Date())).includes(f.id));

  const actions = await lib.aiActions(LEGAL, { since: new Date(Date.now() - 60_000), limit: 10 });
  assert.equal(actions.length, 2);
  assert.ok(actions[0].at >= actions[1].at, "newest first");
  assert.equal((await lib.aiActions(LEGAL, { since: new Date(Date.now() - 60_000), limit: 1 })).length, 1);
});

test("files to manage: open, not paused or held, the longest unseen first", db, async () => {
  const seen = await opened(PRIME, "attestation", 11);
  const unseen = await opened(PRIME, "attestation", 12);
  const held = await opened(PRIME, "attestation", 13);
  const paused = await opened(PRIME, "attestation", 14);
  const closed = await opened(PRIME, "attestation", 15);
  await log(PRIME, seen.id, "wait");
  await owner.query(`update client_files set ai_hold_until = now() + interval '10 minutes' where id = $1`, [held.id]);
  await owner.query(`update client_files set ai_paused_until = now() + interval '10 minutes' where id = $1`, [paused.id]);
  await lib.closeFile(PRIME, AI, closed.id, { reason: "lost" });
  const mine = [seen.id, unseen.id, held.id, paused.id, closed.id];
  const order = (await lib.filesToManage(PRIME, new Date())).filter((x) => mine.includes(x));
  assert.deepEqual(order, [unseen.id, seen.id]);
  assert.deepEqual(await lib.filesToManage(ABR, new Date()), []);
});

test("files to manage skip a file the AI is waiting on until its look-again time", db, async () => {
  const waiting = await opened(PRIME, "attestation", 16);
  const due = await opened(PRIME, "attestation", 17);
  const moved = await opened(PRIME, "attestation", 18);
  const ahead = new Date(Date.now() + 3_600_000).toISOString();
  await log(PRIME, waiting.id, "wait", { input: { lookAgainAfter: ahead } });
  await log(PRIME, due.id, "wait", { input: { lookAgainAfter: new Date(Date.now() - 60_000).toISOString() } });
  // Only the latest row counts: a wait followed by another action is not waiting.
  await log(PRIME, moved.id, "wait", { input: { lookAgainAfter: ahead } });
  await log(PRIME, moved.id, "move");
  const list = await lib.filesToManage(PRIME, new Date());
  assert.ok(!list.includes(waiting.id), "waiting until later");
  assert.ok(list.includes(due.id), "its time has come");
  assert.ok(list.includes(moved.id), "the latest row is not a wait");
  // At the look-again time it is back.
  assert.ok((await lib.filesToManage(PRIME, new Date(Date.now() + 7_200_000))).includes(waiting.id));

  // Watch mode: a would-do of any action with a look-again time is left alone until then too.
  await owner.query(`update organizations set ai_desk_manager = 'watch' where id = $1`, [PRIME]);
  try {
    const watched = await opened(PRIME, "attestation", 19);
    await log(PRIME, watched.id, "move", { result: "watched", input: { lookAgainAfter: ahead } });
    assert.ok(!(await lib.filesToManage(PRIME, new Date())).includes(watched.id));
    assert.ok((await lib.filesToManage(PRIME, new Date(Date.now() + 7_200_000))).includes(watched.id));
  } finally {
    await owner.query(`update organizations set ai_desk_manager = 'off' where id = $1`, [PRIME]);
  }
});

test("a watched file is looked at again as soon as the business switches to act", db, async () => {
  const ahead = new Date(Date.now() + 3_600_000).toISOString();
  await owner.query(`update organizations set ai_desk_manager = 'watch' where id = $1`, [PRIME]);
  try {
    const watched = await opened(PRIME, "attestation", 20);
    const waitedInWatch = await opened(PRIME, "attestation", 21);
    const waiting = await opened(PRIME, "attestation", 22);
    await log(PRIME, watched.id, "move", { result: "watched", input: { lookAgainAfter: ahead } });
    await log(PRIME, waitedInWatch.id, "wait", { result: "watched", input: { lookAgainAfter: ahead } });
    await log(PRIME, waiting.id, "wait", { input: { lookAgainAfter: ahead } });
    let list = await lib.filesToManage(PRIME, new Date());
    assert.ok(!list.includes(watched.id) && !list.includes(waitedInWatch.id), "watch mode waits for the look-again time");

    await owner.query(`update organizations set ai_desk_manager = 'act' where id = $1`, [PRIME]);
    list = await lib.filesToManage(PRIME, new Date());
    assert.ok(list.includes(watched.id), "a would-do in watch is no reason to wait once acting");
    assert.ok(list.includes(waitedInWatch.id), "nor a would-wait");
    assert.ok(!list.includes(waiting.id), "a real wait still waits");
  } finally {
    await owner.query(`update organizations set ai_desk_manager = 'off' where id = $1`, [PRIME]);
  }
});

test("setAiDeskMode refuses SFS", db, async () => {
  assert.equal(await lib.setAiDeskMode(SFS, "act", admin), false);
  assert.equal(await lib.getAiDeskMode(SFS), "off");
  assert.equal((await owner.query(`select ai_desk_manager from organizations where id = $1`, [SFS])).rows[0].ai_desk_manager, "off");
  assert.equal(await lib.getAiDeskMode(PRIME), "off");
  assert.equal(await lib.setAiDeskMode(PRIME, "watch", admin), true);
  assert.equal(await lib.getAiDeskMode(PRIME), "watch");
  await lib.setAiDeskMode(PRIME, "off", admin);
});

test("two locks on one file: second gets \"locked\"", db, async () => {
  const fileId = id(99);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  let inside;
  const entered = new Promise((resolve) => (inside = resolve));
  const first = lib.withFileLock(fileId, async () => {
    inside();
    await held;
    // The work's own queries do not wait on the lock's connection.
    return lib.withTenant(LEGAL, async () => (await lib.getPool().query("select 1 as one")).rows[0].one);
  });
  await entered;
  assert.equal(await lib.withFileLock(fileId, async () => "ran"), "locked");
  release();
  assert.equal(await first, 1);
  assert.equal(await lib.withFileLock(fileId, async () => "ran"), "ran");
});

// ---------------------------------------------------------------------------
// Final review fixes (23 Dec 2026)
// ---------------------------------------------------------------------------

test("finding 1: undo the close, then the conflict decision, in turn; both land and the decision is cleared", db, async () => {
  const c = await opened(LEGAL, "legal", 50);
  await owner.query(`update client_files set step = 'L3', other_party = 'AID Opponent Holdings' where id = $1`, [c.id]);
  await lib.setConflictDecision(LEGAL, AI, c.id, { decision: "conflict", reason: "same name" });
  const decided = await log(LEGAL, c.id, "conflict_decision", {
    input: { before: { conflictDecision: null, conflictReason: null }, decision: "conflict", reason: "same name" },
  });
  await lib.closeFile(LEGAL, AI, c.id, { reason: "conflict" });
  const close = await log(LEGAL, c.id, "close", { input: { closeReason: "conflict" } });
  assert.deepEqual(await lib.undoAiAction(LEGAL, close, jana), { undone: true });
  assert.equal((await row(c.id)).closed_at, null);
  assert.deepEqual(await lib.undoAiAction(LEGAL, decided, jana), { undone: true });
  const cleared = await row(c.id);
  assert.deepEqual([cleared.closed_at, cleared.conflict_decision, cleared.conflict_decided_by_ai, cleared.conflict_checked_at], [null, null, false, null]);
});

test("finding 15: a shared particle is no shared name in the reverse check", db, async () => {
  const theirs = await opened(PRIME, "attestation", 51, "AID Third Party");
  await lib.updateFile(PRIME, admin, theirs.id, { otherParty: "Sara Al Mansoori Trading" });
  const mine = await opened(LEGAL, "legal", 52, "Ahmed Al Mansoori");
  assert.deepEqual(await lib.reverseConflicts(LEGAL, mine.id), [], "only mansoori is shared");
  await lib.updateFile(PRIME, admin, theirs.id, { otherParty: "Ahmed bin Mansoori LLC" });
  assert.deepEqual(await lib.reverseConflicts(LEGAL, mine.id), [{ name: "Ahmed bin Mansoori LLC", fileId: theirs.id, open: true }]);
});

test("findings 2 and 11: the sweep honours a look-again time on a failed or refused row", db, async () => {
  const ahead = new Date(Date.now() + 3_600_000).toISOString();
  const failed = await opened(PRIME, "attestation", 53);
  const refused = await opened(PRIME, "attestation", 54);
  const due = await opened(PRIME, "attestation", 55);
  await log(PRIME, failed.id, "wait", { result: "failed", input: { noAnswer: true, lookAgainAfter: ahead } });
  await log(PRIME, refused.id, "move", { result: "refused", refusedWhy: "The file has moved since; it is now on A2.", input: { lookAgainAfter: ahead } });
  await log(PRIME, due.id, "move", { result: "refused", input: { lookAgainAfter: new Date(Date.now() - 60_000).toISOString() } });
  const list = await lib.filesToManage(PRIME, new Date());
  assert.ok(!list.includes(failed.id), "a failed run looks again later");
  assert.ok(!list.includes(refused.id), "a refused write looks again later");
  assert.ok(list.includes(due.id), "its time has come");
  const later = await lib.filesToManage(PRIME, new Date(Date.now() + 7_200_000));
  assert.ok(later.includes(failed.id) && later.includes(refused.id));
});
