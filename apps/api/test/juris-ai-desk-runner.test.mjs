/**
 * The AI desk manager's runner (23 Dec 2026): one file, end to end. It takes
 * the lock, reads the facts, asks the model, checks the answer in code, acts or
 * hands to a person, and logs it. The model, the reply judge and the send are
 * stubs here: no real model call, no WhatsApp.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (139 applied),
 * run with --test-concurrency=1 and --experimental-test-module-mocks.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */
import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

// What the runner logs, read back by the tests.
const logged = [];
const note = (level) => (obj, msg) => logged.push({ level, obj, msg });
mock.module(new URL("../src/lib/logger.ts", import.meta.url), {
  exports: { logger: { error: note("error"), warn: note("warn"), info: note("info"), debug: note("debug") } },
});
// sendAsAi's own test goes through the real "Tell the client" door; WhatsApp itself is never reached.
const whatsapp = [];
mock.module(new URL("../src/lib/whatsapp-client.ts", import.meta.url), {
  exports: {
    sendWhatsAppText: async (phoneNumberId, to, body) => {
      whatsapp.push({ phoneNumberId, to, body });
      return `wamid.AIR${whatsapp.length}`;
    },
    sendWhatsAppTemplate: async () => null,
  },
});
mock.module(new URL("../src/lib/pubsub.ts", import.meta.url), {
  exports: { publishInboxEvent: async () => {} },
});

const id = (n) => `16000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STAFF_A = id(11);
const STAFF_B = id(12);
const ADMIN = id(14);
const SVC_FIXED = id(21);
const SVC_RANGE = id(22);
const admin = { adminId: ADMIN };
const NUMBER = "916000";
const PHONE = (n) => `9715066600${String(n).padStart(2, "0")}`;

let owner;
let dbTurn;
let lib;
let runner;
let aiSend;
let LEGAL; // juris-prime-legal
let PRIME; // juris-prime
const createdOrgs = [];
const contacts = [];

/**
 * 12:00 in Dubai today: inside the hours the AI may message. Every run below
 * passes this clock (or a time made from it), and every hold or pause is set
 * from it too, so no test turns on the real time of day.
 */
const DAY = () => {
  const d = new Date();
  d.setUTCHours(8, 0, 0, 0);
  return d;
};

async function contact(org, n, name, over = {}) {
  const { rows } = await owner.query(
    `insert into contacts (organization_id, wa_id, display_name, owner_employee_id) values ($1, $2, $3, $4) returning id`,
    [org, PHONE(n), name, over.owner ?? null]
  );
  contacts.push(rows[0].id);
  return rows[0].id;
}

/** A client of `org` with a file on `lane`, then put where the test needs it (by the owner, so no person's hold is set). */
async function opened(org, lane, n, name, set = {}) {
  const contactId = await contact(org, n, name ?? `AIR Client ${n}`, set);
  const made = await lib.openFile(org, admin, { contactId, lane, ...(set.serviceId ? { serviceId: set.serviceId } : {}) });
  const f = made.file;
  await owner.query(
    `update client_files set step = coalesce($2, step), other_party = coalesce($3, other_party),
            assigned_employee_id = coalesce($4, assigned_employee_id), ai_hold_until = null
      where id = $1`,
    [f.id, set.step ?? null, set.otherParty ?? null, set.assignee ?? null]
  );
  return { id: f.id, contactId };
}

/** A WhatsApp chat at `org` whose client wrote an hour ago: the 24 hours are open. */
async function chat(org, contactId, body = "Any news on my file?") {
  const { rows } = await owner.query(
    `insert into conversations (organization_id, contact_id, channel) values ($1, $2, 'whatsapp') returning id`,
    [org, contactId]
  );
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
     values ($1, $2, $3, 'inbound', 'contact', $4, now() - interval '1 hour')`,
    [org, rows[0].id, contactId, body]
  );
  return rows[0].id;
}

const mode = (org, m) => owner.query(`update organizations set ai_desk_manager = $2 where id = $1`, [org, m]);
const file = async (fileId) => (await owner.query(`select * from client_files where id = $1`, [fileId])).rows[0];
const rows = async (fileId) =>
  (
    await owner.query(
      `select action, result, input, reason, confidence, refused_why, model from ai_desk_actions where file_id = $1 order by at, id`,
      [fileId]
    )
  ).rows;
const tasks = async (contactId) => (await owner.query(`select employee_id, title, notes from tasks where contact_id = $1`, [contactId])).rows;

/** Stubs for everything that would leave the building. */
function stubs(over = {}) {
  const calls = { decide: 0, conflictJudge: 0, judged: [], sent: [] };
  const answer = over.answer === undefined ? { action: "wait", reason: "Nothing to do.", confidence: "high" } : over.answer;
  const deps = {
    decide: async (facts) => {
      calls.decide++;
      if (over.decide) return over.decide(facts);
      return answer === null ? null : { decision: answer, model: "claude-test-model" };
    },
    conflictJudge: async () => {
      calls.conflictJudge++;
      return over.judgement ?? null;
    },
    judge: async (input) => {
      calls.judged.push(input);
      return over.flag ? { piiFlagged: true, hallucinationRisk: "low", notes: "PII" } : { piiFlagged: false, hallucinationRisk: "low" };
    },
    send: async (input) => {
      calls.sent.push(input);
      return { sent: true };
    },
  };
  return { calls, deps };
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261201)");
  const { rows: made } = await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'juris-prime-legal', 'AIR Legal', $3, '816000', 'Asia/Dubai'),
            ($2, 'juris-prime', 'AIR Prime', $3, '816000', 'Asia/Dubai')
     on conflict (slug) do nothing returning id`,
    [id(1), id(2), NUMBER]
  );
  createdOrgs.push(...made.map((r) => r.id));
  const orgs = (await owner.query(`select id, slug from organizations where slug in ('juris-prime-legal', 'juris-prime')`)).rows;
  [LEGAL, PRIME] = ["juris-prime-legal", "juris-prime"].map((slug) => orgs.find((r) => r.slug === slug).id);
  await owner.query(`delete from contacts where wa_id like '9715066600%'`);
  await owner.query(`delete from employees where id in ($1, $2)`, [STAFF_A, STAFF_B]);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active) values ($1, $3, 'AIR1', 'Aisha', true), ($2, $3, 'AIR2', 'Badr', true)`,
    [STAFF_A, STAFF_B, LEGAL]
  );
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  await owner.query(`insert into admins (id, email, full_name, password_hash, is_active) values ($1, 'air-admin@localhost.test', 'AIR Admin', 'x', true)`, [ADMIN]);
  await owner.query(`delete from desk_services where id in ($1, $2)`, [SVC_FIXED, SVC_RANGE]);
  await owner.query(
    `insert into desk_services (id, organization_id, lane, name, fee_kind, fee_from_aed, fee_to_aed, documents) values
       ($1, $3, 'visa', 'AIR Family visa', 'fixed', 1500, null, '{Passport,Photo}'),
       ($2, $3, 'setup', 'AIR Mainland setup', 'range', 9000, 15000, '{Passport}')`,
    [SVC_FIXED, SVC_RANGE, LEGAL]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  runner = await import("../src/services/ai-desk-runner.ts");
  aiSend = await import("../src/lib/ai-send.ts");
});

after(async () => {
  if (db.skip) return;
  await mode(LEGAL, "off");
  await mode(PRIME, "off");
  await owner.query(`delete from tasks where contact_id = any($1::uuid[])`, [contacts]);
  await owner.query(`delete from conversations where contact_id = any($1::uuid[])`, [contacts]);
  // Contacts take their files, and the files their AI log, with them.
  await owner.query(`delete from contacts where id = any($1::uuid[])`, [contacts]);
  await owner.query(`delete from desk_services where id in ($1, $2)`, [SVC_FIXED, SVC_RANGE]);
  await owner.query(`delete from employees where id in ($1, $2)`, [STAFF_A, STAFF_B]);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  if (createdOrgs.length) await owner.query(`delete from organizations where id = any($1::uuid[])`, [createdOrgs]);
  await dbTurn.query("select pg_advisory_unlock(20261201)");
  dbTurn.release();
  await owner.end();
  await lib.getPool().end();
});

beforeEach(async () => {
  logged.length = 0;
  whatsapp.length = 0;
  if (!db.skip) await mode(LEGAL, "act");
});

const move = { action: "move", to: "B2", reason: "Requirements are in.", confidence: "high" };

test("off at run time does nothing", db, async () => {
  const f = await opened(LEGAL, "setup", 1);
  await mode(LEGAL, "off");
  const { calls, deps } = stubs({ answer: move });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "skipped" });
  assert.equal(calls.decide, 0);
  assert.deepEqual(await rows(f.id), []);
  assert.equal((await file(f.id)).step, "B1");
});

test("watch records would-do and changes nothing", db, async () => {
  const f = await opened(LEGAL, "setup", 2);
  await mode(LEGAL, "watch");
  const { calls, deps } = stubs({ answer: move });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "watched", action: "move" });
  assert.equal((await file(f.id)).step, "B1", "nothing moved");
  const [row] = await rows(f.id);
  assert.equal(row.result, "watched");
  assert.equal(row.action, "move");
  assert.deepEqual(row.input.decision, move);
  assert.equal(row.model, "claude-test-model");
  // Every would-do looks again later, so the cron does not ask the model again every 15 minutes.
  assert.equal(row.input.lookAgainAfter, new Date(DAY().getTime() + 4 * 3_600_000).toISOString());
  assert.ok(!(await lib.filesToManage(LEGAL, DAY())).includes(f.id));

  // A watched wait keeps the model's look-again time.
  const w = await opened(LEGAL, "setup", 82);
  const until = new Date(DAY().getTime() + 2 * 86_400_000).toISOString();
  const waiting = stubs({ answer: { action: "wait", reason: "Client away.", confidence: "high", lookAgainAfter: until } });
  assert.deepEqual(await runner.manageFile(LEGAL, w.id, DAY(), waiting.deps), { result: "watched", action: "wait" });
  assert.equal((await rows(w.id))[0].input.lookAgainAfter, until);

  // A message in watch mode is judged by no one and sent to no one.
  const g = await opened(LEGAL, "visa", 3, null, { serviceId: SVC_FIXED });
  await chat(LEGAL, g.contactId);
  const msg = stubs({ answer: { action: "message_client", message: "Please send your passport.", messageKind: "documents", reason: "Docs missing.", confidence: "high" } });
  assert.equal((await runner.manageFile(LEGAL, g.id, DAY(), msg.deps)).result, "watched");
  assert.equal(msg.calls.sent.length, 0);
  assert.equal(msg.calls.judged.length, 0);
});

test("act moves the file and logs done", db, async () => {
  const f = await opened(LEGAL, "setup", 4);
  const { deps } = stubs({ answer: move });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "done", action: "move" });
  const now = await file(f.id);
  assert.equal(now.step, "B2");
  assert.equal(now.updated_by_ai, true);
  assert.equal(now.ai_hold_until, null, "the AI's own move holds nothing off");
  const moves = (await owner.query(`select kind, from_step, to_step, by_ai from client_file_moves where file_id = $1 and kind = 'move'`, [f.id])).rows;
  assert.deepEqual(moves, [{ kind: "move", from_step: "B1", to_step: "B2", by_ai: true }]);
  const [row] = await rows(f.id);
  assert.deepEqual([row.action, row.result, row.model, row.reason], ["move", "done", "claude-test-model", "Requirements are in."]);
  assert.deepEqual(row.input, { from: "B1", to: "B2" });
});

test("stale decision is refused and sends nothing", db, async () => {
  // Moved behind the AI's back between the facts and the act, with no hold: moveFile's own `from` refuses.
  const f = await opened(LEGAL, "setup", 5);
  const { calls, deps } = stubs({
    decide: async () => {
      await owner.query(`update client_files set step = 'B2' where id = $1`, [f.id]);
      return { decision: move, model: "claude-test-model" };
    },
  });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "refused", action: "move" });
  assert.equal(calls.sent.length, 0);
  const [row] = await rows(f.id);
  assert.equal(row.result, "refused");
  assert.match(row.refused_why, /moved since.*B2/);
  assert.equal((await file(f.id)).step, "B2");

  // A person's move sets their hold: the last look before acting stands the AI down (ruling 2).
  const g = await opened(LEGAL, "visa", 6, null, { serviceId: SVC_FIXED });
  await chat(LEGAL, g.contactId);
  const staffMoves = stubs({
    decide: async () => {
      await lib.moveFile(LEGAL, { employeeId: STAFF_A }, g.id, { from: "V1", to: "V2" });
      // The person's 30 minutes, on the run's clock.
      await owner.query(`update client_files set ai_hold_until = $2 where id = $1`, [g.id, new Date(DAY().getTime() + 30 * 60_000)]);
      return { decision: { action: "message_client", message: "We have your enquiry.", messageKind: "step_update", reason: "Update.", confidence: "high" }, model: "m" };
    },
  });
  assert.deepEqual(await runner.manageFile(LEGAL, g.id, DAY(), staffMoves.deps), { result: "refused", action: "message_client" });
  assert.equal(staffMoves.calls.sent.length, 0);
  assert.equal((await rows(g.id))[0].refused_why, "stood down");

  // An undo racing the run pauses the file: stood down too.
  const h = await opened(LEGAL, "setup", 7);
  const undone = stubs({
    decide: async () => {
      await owner.query(`update client_files set ai_paused_until = $2 where id = $1`, [h.id, new Date(DAY().getTime() + 48 * 3_600_000)]);
      return { decision: move, model: "m" };
    },
  });
  assert.equal((await runner.manageFile(LEGAL, h.id, DAY(), undone.deps)).result, "refused");
  assert.equal((await file(h.id)).step, "B1");

  // A person takes the chat while the model decides: stood down, nothing sent.
  const k = await opened(LEGAL, "visa", 86, null, { serviceId: SVC_FIXED });
  const conversation = await chat(LEGAL, k.contactId);
  const takenOver = stubs({
    decide: async () => {
      await owner.query(`update conversations set is_human_handoff = true where id = $1`, [conversation]);
      return { decision: { action: "message_client", message: "Please send your photo.", messageKind: "documents", reason: "Docs.", confidence: "high" }, model: "m" };
    },
  });
  assert.deepEqual(await runner.manageFile(LEGAL, k.id, DAY(), takenOver.deps), { result: "refused", action: "message_client" });
  assert.equal(takenOver.calls.sent.length, 0);
  assert.equal(takenOver.calls.judged.length, 0);
  assert.equal((await rows(k.id))[0].refused_why, "stood down");
});

test("two runs on one file act once", db, async () => {
  const f = await opened(LEGAL, "setup", 8);
  // The second run starts while the first is deciding, and is over before the
  // first acts: an overlap by construction. Started side by side with a pause
  // instead, a busy computer ran them one after the other (24 Dec 2026).
  let second;
  const { calls, deps } = stubs({
    decide: async () => {
      second ??= await runner.manageFile(LEGAL, f.id, DAY(), deps);
      return { decision: move, model: "m" };
    },
  });
  const first = await runner.manageFile(LEGAL, f.id, DAY(), deps);
  assert.deepEqual([first.result, second.result], ["done", "skipped"]);
  assert.equal(calls.decide, 1);
  assert.equal((await rows(f.id)).length, 1);
  assert.equal((await file(f.id)).step, "B2");
});

test("a stood-down file is skipped before the model: no row, no call, no hand-off", db, async () => {
  const cases = [
    ["closed", (fid) => owner.query(`update client_files set closed_at = now(), closed_reason = 'lost' where id = $1`, [fid])],
    ["paused", (fid) => owner.query(`update client_files set ai_paused_until = $2 where id = $1`, [fid, new Date(DAY().getTime() + 86_400_000)])],
    ["held", (fid) => owner.query(`update client_files set ai_hold_until = $2 where id = $1`, [fid, new Date(DAY().getTime() + 30 * 60_000)])],
    [
      "handover",
      async (fid, contactId) => {
        const conversation = await chat(LEGAL, contactId);
        await owner.query(`update conversations set is_human_handoff = true where id = $1`, [conversation]);
      },
    ],
    ["hand-off", (fid) => lib.recordAiAction(LEGAL, { fileId: fid, action: "hand_to_person", input: {}, reason: "x", confidence: "low", result: "handed" })],
  ];
  let n = 20;
  for (const [what, standDown] of cases) {
    const f = await opened(LEGAL, "setup", n++);
    await standDown(f.id, f.contactId);
    const before = (await rows(f.id)).length;
    const { calls, deps } = stubs({ answer: move });
    assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "skipped" }, what);
    assert.equal(calls.decide, 0, what);
    assert.equal((await rows(f.id)).length, before, what);
  }
});

test("unsure becomes a hand-off task", db, async () => {
  const f = await opened(LEGAL, "setup", 30, "AIR Unsure Client", { assignee: STAFF_A });
  const { deps } = stubs({ answer: { ...move, confidence: "low", reason: "Not sure the requirements are complete." } });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "handed", action: "hand_to_person" });
  assert.equal((await file(f.id)).step, "B1");
  const [row] = await rows(f.id);
  assert.deepEqual([row.action, row.result, row.refused_why], ["hand_to_person", "handed", "The AI is unsure."]);
  assert.match(row.reason, /Not sure the requirements/);
  assert.equal(row.input.decision.action, "move");
  const [task] = await tasks(f.contactId);
  assert.equal(task.employee_id, STAFF_A);
  assert.match(task.title, /AIR Unsure Client/);
  assert.match(task.notes, /unsure/);
  // It now waits for a person: the next run does not look.
  const again = stubs({ answer: move });
  assert.equal((await runner.manageFile(LEGAL, f.id, DAY(), again.deps)).result, "skipped");
  assert.equal(again.calls.decide, 0);

  // No usable answer: not a hand-off at once (final review, finding 2), a failed row that looks again in an hour.
  const g = await opened(LEGAL, "setup", 31);
  const none = stubs({ answer: null });
  assert.equal((await runner.manageFile(LEGAL, g.id, DAY(), none.deps)).result, "failed");
  const [h] = await rows(g.id);
  assert.deepEqual([h.action, h.result, h.reason, h.model], ["wait", "failed", "The AI could not be reached; it will try again.", null]);
  assert.deepEqual(await tasks(g.contactId), []);

  // The model's own hand-off keeps its reason.
  const k = await opened(LEGAL, "setup", 32);
  const own = stubs({ answer: { action: "hand_to_person", reason: "The client asked for a call.", confidence: "high" } });
  assert.equal((await runner.manageFile(LEGAL, k.id, DAY(), own.deps)).result, "handed");
  const [m] = await rows(k.id);
  assert.deepEqual([m.reason, m.refused_why, m.model], ["The client asked for a call.", null, "claude-test-model"]);
});

test("a judge-flagged message is held and handed", db, async () => {
  const f = await opened(LEGAL, "visa", 33, null, { serviceId: SVC_FIXED });
  await chat(LEGAL, f.contactId);
  const { calls, deps } = stubs({
    flag: true,
    answer: { action: "message_client", message: "Please send your passport and photo.", messageKind: "documents", reason: "Docs missing.", confidence: "high" },
  });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "handed", action: "hand_to_person" });
  assert.equal(calls.judged.length, 1);
  assert.equal(calls.judged[0].draftReply, "Please send your passport and photo.");
  assert.equal(calls.sent.length, 0);
  const [row] = await rows(f.id);
  assert.deepEqual([row.action, row.result, row.refused_why], ["hand_to_person", "handed", "The reply judge held this message."]);

  // Passed, it goes out as the AI and is logged with its kind.
  const g = await opened(LEGAL, "visa", 34, null, { serviceId: SVC_FIXED });
  await chat(LEGAL, g.contactId);
  const ok = stubs({ answer: { action: "message_client", message: "Please send your passport.", messageKind: "documents", reason: "Docs missing.", confidence: "high" } });
  assert.deepEqual(await runner.manageFile(LEGAL, g.id, DAY(), ok.deps), { result: "done", action: "message_client" });
  assert.equal(ok.calls.sent.length, 1);
  assert.deepEqual(ok.calls.sent[0].sender, { id: null, name: "AI", employeeId: null });
  assert.equal(ok.calls.sent[0].senderType, "ai_agent");
  const [done] = await rows(g.id);
  assert.deepEqual(done.input, { messageKind: "documents", message: "Please send your passport." });
});

test("a strict conflict closes the file and sends the conflict wording without naming anyone", db, async () => {
  // The other party is a client of the sister business.
  await contact(PRIME, 40, "AIR Zubair Qasimi");
  const f = await opened(LEGAL, "legal", 41, "AIR Lina Client", { step: "L3", otherParty: "air zubair qasimi" });
  await chat(LEGAL, f.contactId);
  const { calls, deps } = stubs();
  const result = await runner.manageFile(LEGAL, f.id, DAY(), deps);
  assert.equal(result.result, "done");
  assert.equal(calls.decide, 0, "code decides a strict conflict");
  assert.equal(calls.conflictJudge, 0);

  const now = await file(f.id);
  assert.deepEqual([now.conflict_decision, now.conflict_decided_by_ai, now.closed_reason], ["conflict", true, "conflict"]);
  assert.ok(now.conflict_checked_at && now.closed_at);
  const logged = await rows(f.id);
  assert.deepEqual(logged.map((r) => [r.action, r.result]), [["conflict_decision", "done"], ["close", "done"]]);
  assert.deepEqual(logged[0].input, {
    before: { conflictDecision: null, conflictReason: null },
    decision: "conflict",
    reason: "The other party has the same full name as one of our clients.",
  });
  assert.equal(logged[1].input.messageKind, "conflict");
  assert.equal(logged[1].input.closeReason, "conflict");

  assert.equal(calls.sent.length, 1);
  const text = calls.sent[0].text;
  assert.equal(logged[1].input.message, text);
  assert.equal(calls.sent[0].allowClosed, true, "sent after the close");
  assert.match(text, /unable to act for you on this matter/);
  assert.doesNotMatch(text, /zubair|qasimi|lina/i);
  assert.doesNotMatch(text, /conflict/i, "never says why");

  // A person reopens it: the AI leaves it alone, even once its pause is over.
  assert.equal((await lib.reopenFile(LEGAL, admin, f.id)).step, "L3");
  await owner.query(`update client_files set ai_paused_until = null, ai_hold_until = null where id = $1`, [f.id]);
  const reopened = stubs();
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), reopened.deps), { result: "skipped" });
  assert.equal((await file(f.id)).closed_at, null);
  assert.equal(reopened.calls.sent.length + reopened.calls.decide, 0);
});

test("a conflict whose close did not land is closed on the next run, and the notice is never sent twice", db, async () => {
  const f = await opened(LEGAL, "legal", 67, null, { step: "L3", otherParty: "AIR Someone Else" });
  await chat(LEGAL, f.contactId);
  // The decision landed; the close did not.
  await lib.setConflictDecision(LEGAL, { ai: true }, f.id, { decision: "conflict", reason: "Same person." });
  const { calls, deps } = stubs();
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "done", action: "close" });
  assert.equal(calls.decide, 0);
  assert.equal((await file(f.id)).closed_reason, "conflict");
  assert.equal(calls.sent.length, 1);

  // Told already (an earlier notice on the file): closed, nothing sent again.
  const g = await opened(LEGAL, "legal", 68, null, { step: "L3", otherParty: "AIR Someone Else" });
  await chat(LEGAL, g.contactId);
  await lib.recordAiAction(LEGAL, { fileId: g.id, action: "message_client", input: { messageKind: "conflict", message: "x" }, reason: "x", confidence: "high", result: "done" });
  await lib.setConflictDecision(LEGAL, { ai: true }, g.id, { decision: "conflict", reason: "Same person." });
  const told = stubs();
  assert.equal((await runner.manageFile(LEGAL, g.id, DAY(), told.deps)).result, "done");
  assert.equal((await file(g.id)).closed_reason, "conflict");
  assert.equal(told.calls.sent.length, 0, "the notice is not sent twice");
  assert.deepEqual((await rows(g.id)).at(-1).input, { closeReason: "conflict" });

  // A person's own conflict decision is theirs: the AI does not close the file.
  const h = await opened(LEGAL, "legal", 69, null, { step: "L3", otherParty: "AIR Someone Else" });
  await lib.setConflictDecision(LEGAL, admin, h.id, { decision: "conflict", reason: "Checked by hand." });
  const person = stubs();
  assert.deepEqual(await runner.manageFile(LEGAL, h.id, DAY(), person.deps), { result: "skipped" });
  assert.equal((await file(h.id)).closed_at, null);
});

test("conflict step: no matches is clear; the model settles only what it is sure of", db, async () => {
  // Nobody in the family has this name: clear, one row, and the next run moves on normally.
  const f = await opened(LEGAL, "legal", 42, "AIR Hana Client", { step: "L3", otherParty: "Xqv Nobody Holdings" });
  const { calls, deps } = stubs();
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "done", action: "conflict_decision" });
  assert.equal(calls.conflictJudge, 0);
  assert.equal((await file(f.id)).conflict_decision, "clear");
  assert.equal((await file(f.id)).closed_at, null);
  const [row] = await rows(f.id);
  assert.deepEqual(row.input, { before: { conflictDecision: null, conflictReason: null }, decision: "clear", reason: "No matches in the family's files" });

  // A near match (not the same full name): the model's judgement.
  await contact(PRIME, 43, "AIR Rashid Bakr");
  const near = async (n, judgement) => {
    const g = await opened(LEGAL, "legal", n, `AIR Near ${n}`, { step: "L3", otherParty: "AIR Rashid Bakr Trading" });
    await chat(LEGAL, g.contactId);
    const s = stubs({ judgement });
    const out = await runner.manageFile(LEGAL, g.id, DAY(), s.deps);
    assert.equal(s.calls.conflictJudge, 1);
    return { out, file: await file(g.id), rows: await rows(g.id), sent: s.calls.sent };
  };
  const conflict = await near(44, { conflict: true, reason: "Same company.", confidence: "medium" });
  assert.deepEqual([conflict.file.conflict_decision, conflict.file.closed_reason], ["conflict", "conflict"]);
  assert.deepEqual(conflict.rows.map((r) => r.action), ["conflict_decision", "close"]);
  const clear = await near(45, { conflict: false, reason: "Different people.", confidence: "high" });
  assert.deepEqual([clear.file.conflict_decision, clear.file.closed_at], ["clear", null]);
  for (const [n, judgement] of [
    [46, { conflict: false, reason: "Probably different.", confidence: "medium" }],
    [47, { conflict: true, reason: "Maybe.", confidence: "low" }],
  ]) {
    const unsure = await near(n, judgement);
    assert.equal(unsure.out.result, "handed", JSON.stringify(judgement));
    assert.equal(unsure.file.conflict_checked_at, null, "nothing recorded");
    assert.deepEqual(unsure.rows.map((r) => [r.action, r.result]), [["hand_to_person", "handed"]]);
    assert.equal(unsure.sent.length, 0);
  }
  // No answer at all is not a judgement: it backs off and asks again (final review, finding 2).
  const silent = await near(48, null);
  assert.equal(silent.out.result, "failed");
  assert.equal(silent.file.conflict_checked_at, null, "nothing recorded");
  assert.deepEqual(silent.rows.map((r) => [r.action, r.result]), [["conflict_decision", "failed"]]);
  assert.equal(silent.sent.length, 0);
});

test("passed to ABR: closed, the client told once that a partner firm will call, and a person asked to introduce them", db, async () => {
  const f = await opened(LEGAL, "legal", 64, "AIR Court Client", { step: "L2" });
  await chat(LEGAL, f.contactId);
  const { calls, deps } = stubs({ answer: { action: "close", closeReason: "passed_to_abr", reason: "The matter is litigation.", confidence: "high" } });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "done", action: "close" });
  assert.equal((await file(f.id)).closed_reason, "passed_to_abr");
  assert.equal(calls.sent.length, 1);
  assert.match(calls.sent[0].text, /partner litigation firm will contact you/);
  const logged = await rows(f.id);
  assert.deepEqual(logged.map((r) => [r.action, r.result]), [["close", "done"], ["hand_to_person", "handed"]]);
  assert.deepEqual(logged[0].input, { closeReason: "passed_to_abr", messageKind: "abr", message: calls.sent[0].text });
  assert.match(logged[1].reason, /introduce the client/);

  // The model may not close a file as a conflict: only the check does.
  const g = await opened(LEGAL, "legal", 65, null, { step: "L2" });
  const own = stubs({ answer: { action: "close", closeReason: "conflict", reason: "Looks like a conflict.", confidence: "high" } });
  assert.equal((await runner.manageFile(LEGAL, g.id, DAY(), own.deps)).result, "handed");
  assert.equal((await file(g.id)).closed_at, null);
  assert.equal((await rows(g.id))[0].refused_why, "Only the conflict check closes a file as a conflict.");

  // A conflict check asked for on a lane that has none: a person, with no model asked.
  const h = await opened(LEGAL, "setup", 66);
  const lane = stubs({ answer: { action: "conflict_decision", reason: "Check it.", confidence: "high" } });
  assert.equal((await runner.manageFile(LEGAL, h.id, DAY(), lane.deps)).result, "handed");
  assert.equal(lane.calls.conflictJudge, 0);
  assert.equal((await rows(h.id))[0].refused_why, "This lane has no conflict check.");
});

test("notices once per file: a chase marked as a notice still meets the caps", db, async () => {
  const f = await opened(LEGAL, "visa", 50, null, { serviceId: SVC_FIXED });
  await chat(LEGAL, f.contactId);
  // Already chased today.
  await lib.recordAiAction(LEGAL, { fileId: f.id, action: "message_client", input: { messageKind: "documents" }, reason: "x", confidence: "high", result: "done" });
  await owner.query(`update ai_desk_actions set at = $2 where file_id = $1`, [f.id, new Date(DAY().getTime() - 3_600_000)]);
  const { calls, deps } = stubs({ answer: { action: "message_client", message: "Reminder: please send your passport.", messageKind: "conflict", reason: "Chase.", confidence: "high" } });
  // Held by the day's cap: a wait until tomorrow, not a notice sent past the cap.
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "done", action: "wait" });
  assert.equal(calls.sent.length, 0);
  // Found by action: the seeded chase is stamped on the run's clock, which may be ahead of the database's.
  const last = (await rows(f.id)).find((r) => r.action === "wait");
  assert.deepEqual([last.action, last.reason], ["wait", "The client has already had an AI message today."]);
  assert.equal(last.input.decision.messageKind, undefined, "the notice kind was taken off");
});

test("a send refused only for now becomes a wait with a look-again time, not a hand-off", db, async () => {
  const chase = { action: "message_client", message: "Please send your photo.", messageKind: "documents", reason: "Docs.", confidence: "high" };
  const onlyWait = async (f) => {
    const all = await rows(f.id);
    assert.deepEqual(all.map((r) => [r.action, r.result]), [["wait", "done"]], "one wait row, no hand-off");
    return all[0];
  };
  const today = DAY(); // 08:00Z, 12:00 in Dubai
  // Quiet hours (22:00 Dubai): the next 09:00 Dubai.
  const night = new Date(today.getTime() + 10 * 3_600_000);
  const a = await opened(LEGAL, "visa", 70, null, { serviceId: SVC_FIXED });
  await chat(LEGAL, a.contactId);
  const quiet = stubs({ answer: chase });
  assert.deepEqual(await runner.manageFile(LEGAL, a.id, night, quiet.deps), { result: "done", action: "wait" });
  assert.equal(quiet.calls.sent.length, 0);
  let row = await onlyWait(a);
  assert.equal(row.reason, "No messages between 21:00 and 09:00 Dubai time.");
  assert.equal(row.input.lookAgainAfter, new Date(today.getTime() + 21 * 3_600_000).toISOString(), "05:00Z next day = 09:00 Dubai");
  assert.deepEqual(row.input.decision, chase);

  // Already chased today: the next 00:00 Dubai.
  const b = await opened(LEGAL, "visa", 71, null, { serviceId: SVC_FIXED });
  await chat(LEGAL, b.contactId);
  await lib.recordAiAction(LEGAL, { fileId: b.id, action: "message_client", input: { messageKind: "documents" }, reason: "x", confidence: "high", result: "done" });
  await owner.query(`update ai_desk_actions set at = $2 where file_id = $1`, [b.id, new Date(today.getTime() - 3_600_000)]);
  assert.equal((await runner.manageFile(LEGAL, b.id, today, stubs({ answer: chase }).deps)).action, "wait");
  const bRows = await rows(b.id);
  const bWait = bRows.find((r) => r.action === "wait");
  assert.deepEqual([bWait.action, bWait.result, bWait.reason], ["wait", "done", "The client has already had an AI message today."]);
  assert.equal(bWait.input.lookAgainAfter, new Date(today.getTime() + 12 * 3_600_000).toISOString(), "20:00Z = 00:00 Dubai");
  assert.ok(!bRows.some((r) => r.action === "hand_to_person"));

  // The window closed: six hours on.
  const c = await opened(LEGAL, "visa", 73, null, { serviceId: SVC_FIXED });
  assert.equal((await runner.manageFile(LEGAL, c.id, today, stubs({ answer: chase }).deps)).action, "wait");
  row = await onlyWait(c);
  assert.equal(row.reason, "The 24-hour WhatsApp window is closed.");
  assert.equal(row.input.lookAgainAfter, new Date(today.getTime() + 6 * 3_600_000).toISOString());
});

test("a wait always carries a look-again time: the model's within a week, else four hours", db, async () => {
  const now = DAY();
  const run = async (n, lookAgainAfter) => {
    const f = await opened(LEGAL, "setup", n);
    const answer = { action: "wait", reason: "Waiting for the client.", confidence: "high", ...(lookAgainAfter ? { lookAgainAfter } : {}) };
    assert.deepEqual(await runner.manageFile(LEGAL, f.id, now, stubs({ answer }).deps), { result: "done", action: "wait" });
    return { f, at: (await rows(f.id))[0].input.lookAgainAfter };
  };
  const inTwoDays = new Date(now.getTime() + 2 * 86_400_000).toISOString();
  assert.equal((await run(74, inTwoDays)).at, inTwoDays);
  const fourHours = new Date(now.getTime() + 4 * 3_600_000).toISOString();
  assert.equal((await run(75)).at, fourHours, "none given");
  assert.equal((await run(76, new Date(now.getTime() - 86_400_000).toISOString())).at, fourHours, "in the past");
  assert.equal((await run(77, new Date(now.getTime() + 9 * 86_400_000).toISOString())).at, fourHours, "more than a week out");
  const { f } = await run(78, inTwoDays);
  assert.ok(!(await lib.filesToManage(LEGAL, now)).includes(f.id), "the cron leaves it until then");
  // An event still runs it at once.
  assert.equal((await runner.manageFile(LEGAL, f.id, now, stubs({ answer: move }).deps)).result, "done");
});

test("a closing notice that fails is flagged to a person", db, async () => {
  const conflicted = async (n) => {
    const f = await opened(LEGAL, "legal", n, null, { step: "L3", otherParty: "AIR Someone Else" });
    await chat(LEGAL, f.contactId);
    await lib.setConflictDecision(LEGAL, { ai: true }, f.id, { decision: "conflict", reason: "Same person." });
    return f;
  };
  // The send throws.
  const f = await conflicted(79);
  const boom = stubs();
  boom.deps.send = async () => {
    throw new Error("WhatsApp down");
  };
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), boom.deps), { result: "done", action: "close" });
  assert.equal((await file(f.id)).closed_reason, "conflict");
  let logged = await rows(f.id);
  assert.deepEqual(logged.map((r) => [r.action, r.result]), [["close", "done"], ["hand_to_person", "handed"]]);
  assert.equal(logged[1].reason, "File closed but the client was not told: The message could not be sent.");

  // The judge holds it.
  const g = await conflicted(80);
  assert.equal((await runner.manageFile(LEGAL, g.id, DAY(), stubs({ flag: true }).deps)).result, "done");
  logged = await rows(g.id);
  assert.deepEqual(logged.map((r) => [r.action, r.result]), [["close", "done"], ["hand_to_person", "handed"]]);
  assert.equal(logged[1].reason, "File closed but the client was not told: The reply judge held this message.");

  // Passed to ABR with the 24-hour window closed (no chat): closed, flagged as not told, and the introduction too.
  const h = await opened(LEGAL, "legal", 81, null, { step: "L2" });
  const abr = stubs({ answer: { action: "close", closeReason: "passed_to_abr", reason: "Litigation.", confidence: "high" } });
  assert.equal((await runner.manageFile(LEGAL, h.id, DAY(), abr.deps)).result, "done");
  assert.equal((await file(h.id)).closed_reason, "passed_to_abr");
  assert.equal(abr.calls.sent.length, 0);
  logged = await rows(h.id);
  assert.deepEqual(logged.map((r) => r.action), ["close", "hand_to_person", "hand_to_person"]);
  assert.equal(logged[1].reason, "File closed but the client was not told: The 24-hour WhatsApp window is closed.");
});

test("a notice the clock will soon allow defers the close, not the notice", db, async () => {
  // A strict conflict at 22:00 Dubai: the decision is stored, the file stays open, one wait until 09:00.
  await contact(PRIME, 83, "AIR Night Opponent");
  const f = await opened(LEGAL, "legal", 84, null, { step: "L3", otherParty: "air night opponent" });
  await chat(LEGAL, f.contactId);
  const night = new Date(DAY().getTime() + 10 * 3_600_000);
  const first = stubs();
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, night, first.deps), { result: "done", action: "wait" });
  assert.equal(first.calls.sent.length, 0);
  let now = await file(f.id);
  assert.deepEqual([now.conflict_decision, now.closed_at], ["conflict", null]);
  let logged = await rows(f.id);
  assert.deepEqual(logged.map((r) => [r.action, r.result]), [["conflict_decision", "done"], ["wait", "done"]]);
  const nineAm = new Date(DAY().getTime() + 21 * 3_600_000);
  assert.equal(logged[1].input.lookAgainAfter, nineAm.toISOString());
  assert.equal(logged[1].reason, "No messages between 21:00 and 09:00 Dubai time.");
  assert.deepEqual(logged[1].input.decision.closeReason, "conflict");
  assert.ok(!(await lib.filesToManage(LEGAL, night)).includes(f.id), "the cron waits for 09:00");

  // 09:30 Dubai: closed, and the notice goes out once.
  const morning = new Date(nineAm.getTime() + 30 * 60_000);
  assert.ok((await lib.filesToManage(LEGAL, morning)).includes(f.id));
  const second = stubs();
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, morning, second.deps), { result: "done", action: "close" });
  assert.equal(second.calls.decide, 0);
  assert.equal(second.calls.sent.length, 1);
  assert.match(second.calls.sent[0].text, /unable to act for you on this matter/);
  now = await file(f.id);
  assert.equal(now.closed_reason, "conflict");
  logged = await rows(f.id);
  assert.deepEqual(logged.map((r) => r.action), ["conflict_decision", "wait", "close"]);
  assert.equal(logged.filter((r) => r.input.messageKind === "conflict").length, 1);
});

test("a file at its four-message cap goes to a person, not a wait", db, async () => {
  const f = await opened(LEGAL, "visa", 85, null, { serviceId: SVC_FIXED });
  await chat(LEGAL, f.contactId);
  for (let i = 0; i < 4; i++) {
    await lib.recordAiAction(LEGAL, { fileId: f.id, action: "message_client", input: { messageKind: "documents" }, reason: "x", confidence: "high", result: "done" });
  }
  // Before today in Dubai, so the day's cap does not answer first; still on this step.
  await owner.query(`update client_files set in_step_since = $2 where id = $1`, [f.id, new Date(DAY().getTime() - 3 * 86_400_000)]);
  await owner.query(`update ai_desk_actions set at = $2 where file_id = $1`, [f.id, new Date(DAY().getTime() - 86_400_000)]);
  const { calls, deps } = stubs({ answer: { action: "message_client", message: "Please send your photo.", messageKind: "documents", reason: "Docs.", confidence: "high" } });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "handed", action: "hand_to_person" });
  assert.equal(calls.sent.length, 0);
  assert.equal((await rows(f.id)).at(-1).refused_why, "The client has had four AI messages on this step.");
});

test("no legal fee in a message on a lawyer's file", db, async () => {
  for (const [n, message] of [
    [51, "The consultation is AED 1,000."],
    [52, "It costs 750 dirhams."],
    [53, "Fee: Dhs. 500 payable now."],
  ]) {
    const f = await opened(LEGAL, "legal", n, null, { step: "L2" });
    await chat(LEGAL, f.contactId);
    const { calls, deps } = stubs({ answer: { action: "message_client", message, messageKind: "payment", reason: "Fee.", confidence: "high" } });
    assert.equal((await runner.manageFile(LEGAL, f.id, DAY(), deps)).result, "handed", message);
    assert.equal(calls.sent.length, 0);
    assert.match((await rows(f.id))[0].refused_why, /lawyer sets legal fees/);
  }
});

test("a range fee is handed, not quoted", db, async () => {
  const f = await opened(LEGAL, "setup", 54, null, { step: "B2", serviceId: SVC_RANGE });
  await chat(LEGAL, f.contactId);
  const { calls, deps } = stubs({ answer: { action: "send_quote", reason: "Requirements are clear.", confidence: "high" } });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "handed", action: "hand_to_person" });
  assert.equal(calls.sent.length, 0);
  assert.equal((await file(f.id)).quote_aed, null);
  assert.equal((await rows(f.id))[0].refused_why, "Only a fixed fee is quoted by the AI.");
});

test("a fixed fee is quoted from the services list and sent", db, async () => {
  const f = await opened(LEGAL, "visa", 55, null, { step: "V2", serviceId: SVC_FIXED });
  await chat(LEGAL, f.contactId);
  const { calls, deps } = stubs({ answer: { action: "send_quote", message: "Your fee is AED 99.", reason: "Ready for a quote.", confidence: "high" } });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "done", action: "send_quote" });
  assert.equal(Number((await file(f.id)).quote_aed), 1500);
  assert.equal(calls.sent.length, 1);
  assert.match(calls.sent[0].text, /AIR Family visa is AED 1,500/, "the services list's figure, not the model's");
  assert.match(calls.judged[0].ragContext, /fixed fee of AED 1,500/, "the judge sees where the figure came from");
  const [row] = await rows(f.id);
  assert.deepEqual(row.input, { before: { quoteAed: null }, quoteAed: 1500, messageKind: "quote_followup" });
});

test("assigning: the contact's owner first, then the least busy; no staff is a hand-off", db, async () => {
  const pick = { action: "assign", reason: "Unassigned.", confidence: "high" };
  const owned = await opened(LEGAL, "setup", 56, null, { owner: STAFF_B });
  assert.equal((await runner.manageFile(LEGAL, owned.id, DAY(), stubs({ answer: { ...pick, employeeId: STAFF_A } }).deps)).result, "done");
  assert.equal((await file(owned.id)).assigned_employee_id, STAFF_B);
  const [row] = await rows(owned.id);
  assert.deepEqual(row.input, { before: { assignedEmployeeId: null }, employeeId: STAFF_B });

  // Badr now has an open file; Aisha has none.
  const free = await opened(LEGAL, "setup", 57);
  assert.equal((await runner.manageFile(LEGAL, free.id, DAY(), stubs({ answer: pick }).deps)).result, "done");
  assert.equal((await file(free.id)).assigned_employee_id, STAFF_A);

  // A business with no staff.
  await mode(PRIME, "act");
  const lonely = await opened(PRIME, "attestation", 58);
  assert.equal((await runner.manageFile(PRIME, lonely.id, DAY(), stubs({ answer: pick }).deps)).result, "handed");
  assert.equal((await rows(lonely.id))[0].refused_why, "No staff to assign yet");
  await mode(PRIME, "off");
});

test("set_facts keeps what was there before, for undo", db, async () => {
  const f = await opened(LEGAL, "visa", 59, null, { serviceId: SVC_FIXED });
  await owner.query(`update client_files set documents_in = '{Passport}' where id = $1`, [f.id]);
  const { deps } = stubs({ answer: { action: "set_facts", facts: { documentsIn: ["Photo"], dueOn: "2027-01-10" }, reason: "Photo received.", confidence: "high" } });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "done", action: "set_facts" });
  const now = await file(f.id);
  assert.deepEqual(now.documents_in, ["Passport", "Photo"]);
  const [row] = await rows(f.id);
  assert.deepEqual(row.input, { before: { documentsIn: ["Passport"], dueOn: null }, facts: { documentsIn: ["Passport", "Photo"], dueOn: "2027-01-10" } });
  // And the undo puts it back.
  const actionId = (await owner.query(`select id from ai_desk_actions where file_id = $1`, [f.id])).rows[0].id;
  assert.deepEqual(await lib.undoAiAction(LEGAL, actionId, admin), { undone: true });
  assert.deepEqual((await file(f.id)).documents_in, ["Passport"]);
});

test("a thrown error is logged failed and does not throw", db, async () => {
  const f = await opened(LEGAL, "setup", 60);
  const { deps } = stubs({
    decide: async () => {
      throw new Error("model exploded");
    },
  });
  const result = await runner.manageFile(LEGAL, f.id, DAY(), deps);
  assert.equal(result.result, "failed");
  const [row] = await rows(f.id);
  assert.equal(row.result, "failed");
  assert.match(row.reason, /model exploded/);
  assert.ok(logged.some((l) => l.level === "error" && /run failed/.test(l.msg)));

  // Thrown by the send, after the decision: still failed, still no throw.
  const g = await opened(LEGAL, "visa", 61, null, { serviceId: SVC_FIXED });
  await chat(LEGAL, g.contactId);
  const boom = stubs({ answer: { action: "message_client", message: "Please send your photo.", messageKind: "documents", reason: "Docs.", confidence: "high" } });
  boom.deps.send = async () => {
    throw new Error("WhatsApp down");
  };
  assert.deepEqual(await runner.manageFile(LEGAL, g.id, DAY(), boom.deps), { result: "failed", action: "message_client" });
  assert.equal((await rows(g.id))[0].result, "failed");
});

test("sendAsAi: the judge first, then out through Tell the client as the AI; a step update marks the client told", db, async () => {
  const f = await opened(LEGAL, "visa", 62, null, { serviceId: SVC_FIXED, step: "V2" });
  const conversation = await chat(LEGAL, f.contactId);
  const judged = [];
  const judge = async (input) => {
    judged.push(input);
    return { piiFlagged: false, hallucinationRisk: "low" };
  };
  const text = "An update on your file: your requirements are being worked out.";
  const { tellClient } = await import("../src/lib/tell-client.ts");
  assert.deepEqual(await aiSend.sendAsAi(LEGAL, f.id, text, { kind: "step_update" }, { judge, send: tellClient }), { sent: true });
  assert.equal(judged.length, 1);
  assert.equal(whatsapp.length, 1);
  assert.equal(whatsapp[0].body, text);
  const out = (await owner.query(`select body, sender_type, sender_id, employee_id from messages where conversation_id = $1 and direction = 'outbound'`, [conversation])).rows;
  assert.deepEqual(out, [{ body: text, sender_type: "ai_agent", sender_id: null, employee_id: null }]);
  assert.equal((await file(f.id)).client_told_step, "V2");

  // A documents chase does not stamp the step as told.
  const g = await opened(LEGAL, "visa", 63, null, { serviceId: SVC_FIXED, step: "V2" });
  await chat(LEGAL, g.contactId);
  assert.deepEqual(await aiSend.sendAsAi(LEGAL, g.id, "Please send your photo.", { kind: "documents" }, { judge, send: tellClient }), { sent: true });
  assert.equal((await file(g.id)).client_told_step, null);

  // A notice goes with the AI's own close, so it is sent to a closed file; anything else is not.
  assert.deepEqual(await lib.closeFile(LEGAL, admin, g.id, { reason: "no_response" }), { ok: true });
  assert.deepEqual(await aiSend.sendAsAi(LEGAL, g.id, "We are unable to act for you on this matter.", { kind: "conflict", notice: true }, { judge, send: tellClient }), { sent: true });
  assert.deepEqual(await aiSend.sendAsAi(LEGAL, g.id, "Please send your photo.", { kind: "documents" }, { judge, send: tellClient }), { held: "This file is closed." });

  // WhatsApp's own error words never reach the file: they are logged.
  const h = await opened(LEGAL, "visa", 89, null, { serviceId: SVC_FIXED, step: "V2" });
  const refused = async () => ({ error: "(#131000) secret-api-detail", status: 502 });
  assert.deepEqual(await aiSend.sendAsAi(LEGAL, h.id, "Please send your photo.", {}, { judge, send: refused }), { held: "The message could not be sent." });

  // Flagged: nothing sent.
  whatsapp.length = 0;
  const flag = async () => ({ piiFlagged: true, hallucinationRisk: "low" });
  assert.deepEqual(await aiSend.sendAsAi(LEGAL, g.id, "Call 050 123 4567", {}, { judge: flag, send: tellClient }), { held: "The reply judge held this message." });
  assert.equal(whatsapp.length, 0);
});

// ---------------------------------------------------------------------------
// Final review fixes (23 Dec 2026)
// ---------------------------------------------------------------------------

const HOUR = 3_600_000;
const NO_REACH = "The AI could not be reached; it will try again.";

test("finding 2: no answer from the model backs off an hour, with no hand-off and no task", db, async () => {
  const f = await opened(LEGAL, "setup", 9, "AIR Outage Client", { assignee: STAFF_A });
  const none = stubs({ answer: null });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), none.deps), { result: "failed", action: "wait" });
  const [row, ...more] = await rows(f.id);
  assert.equal(more.length, 0);
  assert.deepEqual([row.action, row.result, row.reason], ["wait", "failed", NO_REACH]);
  assert.equal(row.input.lookAgainAfter, new Date(DAY().getTime() + HOUR).toISOString());
  assert.deepEqual(await tasks(f.contactId), [], "no task");
  assert.deepEqual(await lib.aiNeedsPerson(LEGAL).then((l) => l.filter((a) => a.fileId === f.id)), []);
  assert.ok(!(await lib.filesToManage(LEGAL, DAY())).includes(f.id), "the sweep leaves it for the hour");
  assert.ok((await lib.filesToManage(LEGAL, new Date(DAY().getTime() + 2 * HOUR))).includes(f.id));
});

test("finding 2: the third no-answer in a row hands off; an answer in between starts the count again", db, async () => {
  const f = await opened(LEGAL, "setup", 10, "AIR Third Time", { assignee: STAFF_A });
  const none = stubs({ answer: null });
  assert.equal((await runner.manageFile(LEGAL, f.id, DAY(), none.deps)).result, "failed");
  assert.equal((await runner.manageFile(LEGAL, f.id, DAY(), none.deps)).result, "failed");
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), none.deps), { result: "handed", action: "hand_to_person" });
  const all = await rows(f.id);
  assert.deepEqual(all.map((r) => [r.action, r.result]), [["wait", "failed"], ["wait", "failed"], ["hand_to_person", "handed"]]);
  assert.match(all[2].reason, /could not be reached three times/i);
  assert.equal((await tasks(f.contactId)).length, 1);

  const g = await opened(LEGAL, "setup", 11);
  await runner.manageFile(LEGAL, g.id, DAY(), none.deps);
  await runner.manageFile(LEGAL, g.id, DAY(), none.deps);
  assert.equal((await runner.manageFile(LEGAL, g.id, DAY(), stubs().deps)).result, "done", "an answer: a wait");
  assert.equal((await runner.manageFile(LEGAL, g.id, DAY(), none.deps)).result, "failed", "the count starts again");
  assert.ok(!(await rows(g.id)).some((r) => r.action === "hand_to_person"));

  // The conflict judge's silence is the same: backed off, not handed.
  await contact(PRIME, 12, "AIR Khalid Mansour");
  const k = await opened(LEGAL, "legal", 13, "AIR Judge Client", { step: "L3", otherParty: "AIR Khalid Mansour Trading" });
  const quiet = stubs({ judgement: null });
  assert.deepEqual(await runner.manageFile(LEGAL, k.id, DAY(), quiet.deps), { result: "failed", action: "conflict_decision" });
  assert.equal(quiet.calls.conflictJudge, 1);
  const [j] = await rows(k.id);
  assert.deepEqual([j.result, j.reason, j.input.lookAgainAfter], ["failed", NO_REACH, new Date(DAY().getTime() + HOUR).toISOString()]);
  assert.equal((await file(k.id)).conflict_checked_at, null);
});

test("finding 6: the conflict check never runs on an other party that is not named", db, async () => {
  let n = 14;
  for (const placeholder of ["my landlord", "N/A", "-"]) {
    const f = await opened(LEGAL, "legal", n++, null, { step: "L3", otherParty: placeholder });
    const { calls, deps } = stubs({ judgement: { conflict: false, reason: "No match.", confidence: "high" } });
    assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "handed", action: "hand_to_person" }, placeholder);
    assert.equal(calls.conflictJudge + calls.decide, 0, placeholder);
    assert.equal((await rows(f.id))[0].refused_why, "The other party is not named.", placeholder);
    const stored = await file(f.id);
    assert.deepEqual([stored.conflict_checked_at, stored.conflict_decision], [null, null], placeholder);
  }
  // A real name is checked as before.
  const named = await opened(LEGAL, "legal", n++, null, { step: "L3", otherParty: "Al Futtaim Real Estate LLC" });
  assert.equal((await runner.manageFile(LEGAL, named.id, DAY(), stubs().deps)).action, "conflict_decision");
  assert.equal((await file(named.id)).conflict_decision, "clear");
});

test("finding 9: an opt-out or a switch change while the model decides stands the run down", db, async () => {
  const chase = { action: "message_client", message: "Please send your photo.", messageKind: "documents", reason: "Docs.", confidence: "high" };
  const f = await opened(LEGAL, "visa", 90, null, { serviceId: SVC_FIXED });
  await chat(LEGAL, f.contactId);
  const stops = stubs({
    decide: async () => {
      await owner.query(`update contacts set reengagement_opted_out = true where id = $1`, [f.contactId]);
      return { decision: chase, model: "m" };
    },
  });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), stops.deps), { result: "refused", action: "message_client" });
  assert.equal(stops.calls.sent.length, 0);
  assert.equal(stops.calls.judged.length, 0);
  assert.equal((await rows(f.id))[0].refused_why, "stood down");

  for (const [n, to] of [[91, "off"], [92, "watch"]]) {
    const g = await opened(LEGAL, "visa", n, null, { serviceId: SVC_FIXED });
    await chat(LEGAL, g.contactId);
    const switched = stubs({
      decide: async () => {
        await mode(LEGAL, to);
        return { decision: chase, model: "m" };
      },
    });
    assert.deepEqual(await runner.manageFile(LEGAL, g.id, DAY(), switched.deps), { result: "refused", action: "message_client" }, to);
    assert.equal(switched.calls.sent.length, 0, to);
    assert.equal((await rows(g.id))[0].refused_why, "stood down", to);
    await mode(LEGAL, "act");
  }
});

test("finding 10: a conflict close never lands on a work step, and nothing is sent", db, async () => {
  const f = await opened(LEGAL, "legal", 93, null, { step: "L3", otherParty: "AIR Someone Else" });
  await chat(LEGAL, f.contactId);
  await lib.setConflictDecision(LEGAL, { ai: true }, f.id, { decision: "conflict", reason: "Same person." });
  // A person moved it on to the work step (no hold left by the time of the run).
  await owner.query(`update client_files set step = 'L7' where id = $1`, [f.id]);
  const { calls, deps } = stubs();
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "refused", action: "close" });
  assert.equal(calls.sent.length, 0);
  const stored = await file(f.id);
  assert.deepEqual([stored.step, stored.closed_at], ["L7", null]);
  assert.equal((await rows(f.id)).at(-1).refused_why, "Only a person closes a file that is on a work step.");
});

test("finding 11: a refused write and a failed run look again in an hour", db, async () => {
  const f = await opened(LEGAL, "setup", 25);
  const stale = stubs({
    decide: async () => {
      await owner.query(`update client_files set step = 'B2' where id = $1`, [f.id]);
      return { decision: move, model: "m" };
    },
  });
  assert.equal((await runner.manageFile(LEGAL, f.id, DAY(), stale.deps)).result, "refused");
  const [row] = await rows(f.id);
  assert.match(row.refused_why, /moved since/);
  assert.equal(row.input.lookAgainAfter, new Date(DAY().getTime() + HOUR).toISOString());
  assert.ok(!(await lib.filesToManage(LEGAL, DAY())).includes(f.id), "the sweep skips it until its time");
  assert.ok((await lib.filesToManage(LEGAL, new Date(DAY().getTime() + 2 * HOUR))).includes(f.id));

  const g = await opened(LEGAL, "setup", 26);
  const boom = stubs({
    decide: async () => {
      throw new Error("model exploded");
    },
  });
  assert.equal((await runner.manageFile(LEGAL, g.id, DAY(), boom.deps)).result, "failed");
  assert.equal((await rows(g.id))[0].input.lookAgainAfter, new Date(DAY().getTime() + HOUR).toISOString());
  assert.ok(!(await lib.filesToManage(LEGAL, DAY())).includes(g.id));
});

test("finding 12: a message within 10 minutes of the last one out waits 10 minutes", db, async () => {
  const chase = { action: "message_client", message: "Please send your photo.", messageKind: "documents", reason: "Docs.", confidence: "high" };
  const f = await opened(LEGAL, "visa", 27, null, { serviceId: SVC_FIXED });
  const conversation = await chat(LEGAL, f.contactId);
  // The chat agent answered five minutes before the run.
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
     values ($1, $2, $3, 'outbound', 'ai_agent', 'Thanks, we have your message.', $4)`,
    [LEGAL, conversation, f.contactId, new Date(DAY().getTime() - 5 * 60_000)]
  );
  const { calls, deps } = stubs({ answer: chase });
  assert.deepEqual(await runner.manageFile(LEGAL, f.id, DAY(), deps), { result: "done", action: "wait" });
  assert.equal(calls.sent.length, 0);
  const [row] = await rows(f.id);
  assert.equal(row.reason, "A message went to this client less than 10 minutes ago.");
  assert.equal(row.input.lookAgainAfter, new Date(DAY().getTime() + 10 * 60_000).toISOString());
  // Fifteen minutes on, it goes.
  const later = stubs({ answer: chase });
  assert.equal((await runner.manageFile(LEGAL, f.id, new Date(DAY().getTime() + 10 * 60_000), later.deps)).result, "done");
  assert.equal(later.calls.sent.length, 1);
});
