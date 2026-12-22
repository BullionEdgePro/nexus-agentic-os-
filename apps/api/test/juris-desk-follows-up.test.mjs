/**
 * Juris desk follows up (22 Dec 2026): an hourly job makes a task, once per
 * file and kind, for a JurisPrime enquiry that went quiet, a quote left unpaid,
 * and a delivered file whose service has a next one (marketing consent only).
 * It never messages a client, and a legal file's task says "legal enquiry",
 * never the matter. The conflict search finds a legal file's other party among
 * the JurisPrime family's clients and other files, without their notes. "Tell
 * the client" sends a step's sentence through the inbox's own door, only inside
 * WhatsApp's 24 hours, and the move remembers it was told. ABR (a desk of its
 * own, not in the family) gets none of it.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (138 applied),
 * run with --test-concurrency=1 and --experimental-test-module-mocks.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §2
 */
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { conflictWords, namesMatch, dueFollowUps, followUpTask } from "@nexus/shared";

// WhatsApp itself is never reached: the send is recorded here, as the processor tests do.
const sent = [];
mock.module(new URL("../src/lib/whatsapp-client.ts", import.meta.url), {
  exports: {
    sendWhatsAppText: async (phoneNumberId, to, body) => {
      sent.push({ phoneNumberId, to, body });
      return `wamid.TELL${sent.length}`;
    },
    sendWhatsAppTemplate: async () => null,
  },
});
mock.module(new URL("../src/lib/pubsub.ts", import.meta.url), {
  exports: { publishInboxEvent: async () => {} },
});

// ---------------------------------------------------------------------------
// Pure rules
// ---------------------------------------------------------------------------

test("a company's name is matched on its words, without LLC, FZE, Ltd and the like", () => {
  assert.deepEqual(conflictWords("Al Noor Trading L.L.C."), ["al", "noor"]);
  assert.deepEqual(conflictWords("ACME FZCO"), ["acme"]);
  assert.deepEqual(conflictWords("Smith & Co. Ltd"), ["smith"]);
  assert.deepEqual(conflictWords("  "), []);
  assert.equal(namesMatch("Al Noor Trading LLC", "al noor trading"), true);
  assert.equal(namesMatch("AL-NOOR TRADING EST", "Al Noor"), true);
  assert.equal(namesMatch("Al Noor", "Mohammed Al Noor Hassan"), true, "every word of the shorter is in the longer");
  assert.equal(namesMatch("Al Noor Trading LLC", "Blue Sky FZE"), false);
  assert.equal(namesMatch("Al Noor", "Al Noori"), false, "whole words, not parts of words");
  assert.equal(namesMatch("LLC", "Al Noor LLC"), false, "a name that is only a suffix matches nothing");
});

const NOW = Date.parse("2026-12-22T12:00:00Z");
const hoursAgo = (h) => new Date(NOW - h * 3_600_000).toISOString();
const facts = (over = {}) => ({
  lane: "setup", step: "B1", createdAt: hoursAgo(25), quoteAed: null, quoteSentAt: null, paidOn: null,
  closedAt: null, closedReason: null, clientName: "Sara Khan", serviceName: "Mainland setup",
  nextServiceName: null, nextServiceLane: null, optedOut: false, marketingConsent: false, fired: [], ...over,
});

test("each follow-up is due once, the latest one only", () => {
  const now = new Date(NOW);
  assert.deepEqual(dueFollowUps(facts(), now), ["enquiry_d1"]);
  assert.deepEqual(dueFollowUps(facts({ fired: ["enquiry_d1"] }), now), []);
  assert.deepEqual(dueFollowUps(facts({ createdAt: hoursAgo(73), fired: ["enquiry_d1"] }), now), ["enquiry_d3"]);
  assert.deepEqual(dueFollowUps(facts({ createdAt: hoursAgo(73) }), now), ["enquiry_d3"], "a late start skips to the latest");
  assert.deepEqual(dueFollowUps(facts({ createdAt: hoursAgo(73), fired: ["enquiry_d7"] }), now), []);
  assert.deepEqual(dueFollowUps(facts({ createdAt: hoursAgo(12) }), now), []);
  assert.deepEqual(dueFollowUps(facts({ createdAt: hoursAgo(15 * 24) }), now), [], "an old enquiry is not chased");
  assert.deepEqual(dueFollowUps(facts({ step: "B2" }), now), [], "only at the lane's first step");
  assert.deepEqual(dueFollowUps(facts({ optedOut: true }), now), []);
  const quote = facts({ step: "B3", quoteAed: 5000, quoteSentAt: hoursAgo(73) });
  assert.deepEqual(dueFollowUps(quote, now), ["quote_d3"]);
  assert.deepEqual(dueFollowUps({ ...quote, quoteSentAt: hoursAgo(10 * 24 + 1), fired: ["quote_d3"] }, now), ["quote_d10"]);
  assert.deepEqual(dueFollowUps({ ...quote, paidOn: "2026-12-21" }, now), []);
  assert.deepEqual(dueFollowUps({ ...quote, optedOut: true }, now), ["quote_d3"], "a quote they asked for is service, not marketing");
});

test("a task's words: the amount for a quote, never the matter on a legal file", () => {
  const quote = followUpTask("quote_d3", facts({ step: "B3", quoteAed: 5000, quoteSentAt: hoursAgo(73) }));
  assert.equal(quote.priority, "high");
  assert.match(quote.title, /AED 5,000/);
  assert.match(quote.title, /Sara Khan/);
  assert.match(quote.notes, /24 hours/);
  for (const kind of ["enquiry_d1", "enquiry_d3", "enquiry_d7"]) {
    const legal = followUpTask(kind, facts({ lane: "legal", step: "L1", serviceName: "Divorce consultation" }));
    assert.doesNotMatch(legal.title + legal.notes, /divorce/i, kind);
    assert.match(legal.title + legal.notes, /legal enquiry/, kind);
  }
  const offer = followUpTask("cross_sell", facts({ nextServiceName: "Golden visa", nextServiceLane: "visa" }));
  assert.match(offer.title, /Offer Golden visa to Sara Khan/);
  const legalOffer = followUpTask("cross_sell", facts({ nextServiceName: "Will drafting", nextServiceLane: "legal" }));
  assert.doesNotMatch(legalOffer.title + legalOffer.notes, /will drafting/i);
});

test("the follow-up plan runs hourly from the worker, watched by its heartbeat", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const queue = read("src/queue/desk-followup-queue.ts");
  assert.match(queue, /repeat: \{ pattern: "15 \* \* \* \*" \}/);
  assert.match(read("src/queue/desk-followup-processor.ts"), /withJobHeartbeat\("desk-followups", \(\) => runDeskFollowUps\(new Date\(\)\)\)/);
  const worker = read("src/worker.ts");
  assert.match(worker, /new Worker\(DESK_FOLLOWUP_QUEUE, processDeskFollowUpJob, \{ connection: getRedisConnection\(\), concurrency: 1 \}\)/);
  assert.match(worker, /^scheduleDeskFollowUps\(\)$/m);
  assert.match(worker, /deskFollowUpWorker\.close\(\)/);
  // JurisPrime only, and never a message to a client.
  const db = read("../../packages/db/src/desk-growth.ts");
  const run = db.slice(db.indexOf("export async function runDeskFollowUps"), db.indexOf("// The conflict search"));
  assert.match(run, /jurisPrimeBusinesses\(\)/);
  assert.doesNotMatch(db, /sendWhatsApp|sendReplyOnChannel|insertOutboundMessage/);
});

// ---------------------------------------------------------------------------
// The database
// ---------------------------------------------------------------------------

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `12222200-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STAFF_L = id(11);
const STAFF_P = id(12);
const STAFF_A = id(13);
const SVC_SETUP = id(21);
const SVC_VISA = id(22);
const SVC_DIVORCE = id(23);
const SVC_DEGREE = id(24);
const SVC_TRUE_COPY = id(25);
const SVC_LITIGATION = id(26);
const PHONE = (n) => `9715074622${String(n).padStart(2, "0")}`;
const WINDOW_CLOSED = "The 24-hour window is closed — call them, or they will hear it when they next write.";

let owner;
let dbTurn;
let lib;
let tell;
let LEGAL; // juris-prime-legal
let PRIME; // juris-prime
let ABR;
const createdOrgs = [];
const contacts = [];
let followupsBefore = [];

async function contact(org, n, name, over = {}) {
  const { rows } = await owner.query(
    `insert into contacts (organization_id, wa_id, display_name, reengagement_opted_out, consent_marketing_at)
     values ($1, $2, $3, $4, $5) returning id`,
    [org, PHONE(n), name, over.optedOut ?? false, over.marketing ? new Date().toISOString() : null]
  );
  contacts.push(rows[0].id);
  return rows[0].id;
}

/** A file written as it would stand after the desk's own steps; ages in hours. */
async function file(org, contactId, f) {
  const { rows } = await owner.query(
    `insert into client_files (organization_id, contact_id, lane, step, opened_by, service_id, assigned_employee_id,
                               created_at, in_step_since, quote_aed, quote_sent_at, paid_aed, paid_on, closed_at, closed_reason,
                               other_party, notes, summary)
     values ($1, $2, $3, $4, 'staff', $5, $6,
             now() - make_interval(hours => $7), now() - make_interval(hours => $7), $8,
             case when $9::int is null then null else now() - make_interval(hours => $9::int) end, $10, $11,
             case when $12::int is null then null else now() - make_interval(hours => $12::int) end, $13, $14, $15, $16)
     returning id`,
    [org, contactId, f.lane, f.step, f.service ?? null, f.assignee ?? null, f.ageHours ?? 1, f.quoteAed ?? null, f.quoteHours ?? null,
      f.paidAed ?? null, f.paidOn ?? null, f.closedHours ?? null, f.closedReason ?? null, f.otherParty ?? null, f.notes ?? null, f.summary ?? null]
  );
  return rows[0].id;
}

const followups = async (fileId) =>
  (await owner.query(`select d.kind, t.title, t.notes, t.priority, t.employee_id, t.contact_id, t.organization_id
                        from desk_followups d left join tasks t on t.id = d.task_id where d.file_id = $1 order by d.created_at`, [fileId])).rows;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261222)");
  const { rows: made } = await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'juris-prime-legal', 'JDF Legal', '912260', '812260', 'Asia/Dubai'),
            ($2, 'juris-prime', 'JDF Prime', '912260', '812260', 'Asia/Dubai'),
            ($3, 'abr', 'JDF ABR', '912261', '812261', 'Asia/Dubai')
     on conflict (slug) do nothing returning id`,
    [id(1), id(2), id(3)]
  );
  createdOrgs.push(...made.map((r) => r.id));
  const orgs = (await owner.query(`select id, slug from organizations where slug in ('juris-prime-legal', 'juris-prime', 'abr')`)).rows;
  LEGAL = orgs.find((r) => r.slug === "juris-prime-legal").id;
  PRIME = orgs.find((r) => r.slug === "juris-prime").id;
  ABR = orgs.find((r) => r.slug === "abr").id;
  await owner.query(`delete from contacts where wa_id like '9715074622%'`);
  await owner.query(`delete from employees where id in ($1, $2, $3)`, [STAFF_L, STAFF_P, STAFF_A]);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active)
     values ($1, $4, 'JDF1', 'Jana', true), ($2, $5, 'JDF2', 'Peter', true), ($3, $6, 'JDF3', 'Amal', true)`,
    [STAFF_L, STAFF_P, STAFF_A, LEGAL, PRIME, ABR]
  );
  await owner.query(`delete from desk_services where id = any($1::uuid[])`, [[SVC_SETUP, SVC_VISA, SVC_DIVORCE, SVC_DEGREE, SVC_TRUE_COPY, SVC_LITIGATION]]);
  await owner.query(
    `insert into desk_services (id, organization_id, lane, name, fee_kind, active, next_service_id) values
       ($2, $1, 'visa', 'JDF Golden visa', 'staff_confirms', true, null),
       ($3, $1, 'setup', 'JDF Mainland setup', 'staff_confirms', true, $2),
       ($4, $1, 'legal', 'JDF Divorce consultation', 'lawyer_sets', true, null),
       ($6, $5, 'attestation', 'JDF True copy', 'staff_confirms', true, null),
       ($7, $5, 'attestation', 'JDF Degree attestation', 'staff_confirms', true, $6),
       ($9, $8, 'litigation', 'JDF Rental dispute', 'lawyer_sets', true, null)`,
    [LEGAL, SVC_VISA, SVC_SETUP, SVC_DIVORCE, PRIME, SVC_TRUE_COPY, SVC_DEGREE, ABR, SVC_LITIGATION]
  );
  followupsBefore = (await owner.query(`select id from desk_followups`)).rows.map((r) => r.id);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  tell = await import("../src/lib/tell-client.ts");
});

after(async () => {
  if (db.skip) return;
  // The job also chased the database's own files; whatever it made here is undone.
  const { rows: made } = await owner.query(`select id, task_id from desk_followups where not (id = any($1::uuid[]))`, [followupsBefore]);
  await owner.query(`delete from desk_followups where id = any($1::uuid[])`, [made.map((r) => r.id)]);
  await owner.query(`delete from tasks where id = any($1::uuid[])`, [made.map((r) => r.task_id).filter(Boolean)]);
  await owner.query(`delete from conversations where contact_id = any($1::uuid[])`, [contacts]);
  // Contacts take their files, moves and follow-ups with them.
  await owner.query(`delete from contacts where id = any($1::uuid[])`, [contacts]);
  await owner.query(`delete from desk_services where id = any($1::uuid[])`, [[SVC_SETUP, SVC_VISA, SVC_DIVORCE, SVC_DEGREE, SVC_TRUE_COPY, SVC_LITIGATION]]);
  await owner.query(`delete from employees where id in ($1, $2, $3)`, [STAFF_L, STAFF_P, STAFF_A]);
  if (createdOrgs.length) await owner.query(`delete from organizations where id = any($1::uuid[])`, [createdOrgs]);
  if (dbTurn) {
    await dbTurn.query("select pg_advisory_unlock(20261222)");
    dbTurn.release();
  }
  await owner.end();
  await lib?.getPool().end();
});

test("an enquiry that went quiet: day 1, once; then day 3; never for someone who opted out", { skip: db.skip }, async () => {
  const sara = await contact(LEGAL, 1, "Sara Khan");
  const enquiry = await file(LEGAL, sara, { lane: "setup", step: "B1", service: SVC_SETUP, assignee: STAFF_L, ageHours: 25 });
  await lib.runDeskFollowUps(new Date());
  let rows = await followups(enquiry);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, "enquiry_d1");
  assert.equal(rows[0].employee_id, STAFF_L, "the file's own staff member");
  assert.equal(rows[0].contact_id, sara);
  assert.equal(rows[0].organization_id, LEGAL);
  assert.match(rows[0].title, /Sara Khan/);
  assert.match(rows[0].notes, /24 hours/);

  await lib.runDeskFollowUps(new Date());
  assert.equal((await followups(enquiry)).length, 1, "running again makes no second task");
  assert.equal((await owner.query(`select count(*)::int as n from tasks where contact_id = $1`, [sara])).rows[0].n, 1);

  await owner.query(`update client_files set created_at = now() - interval '73 hours' where id = $1`, [enquiry]);
  await lib.runDeskFollowUps(new Date());
  rows = await followups(enquiry);
  assert.deepEqual(rows.map((r) => r.kind), ["enquiry_d1", "enquiry_d3"]);

  const quiet = await contact(LEGAL, 2, "Omar Opted", { optedOut: true });
  const optedOut = await file(LEGAL, quiet, { lane: "visa", step: "V1", ageHours: 25 });
  await lib.runDeskFollowUps(new Date());
  assert.deepEqual(await followups(optedOut), []);
});

test("a legal enquiry's task never names the matter; an unassigned file's task waits for anyone", { skip: db.skip }, async () => {
  const layla = await contact(LEGAL, 3, "Layla Haddad");
  const legal = await file(LEGAL, layla, { lane: "legal", step: "L1", service: SVC_DIVORCE, ageHours: 25, summary: "Divorce, two children", notes: "Husband in Sharjah" });
  await lib.runDeskFollowUps(new Date());
  const [row] = await followups(legal);
  assert.equal(row.kind, "enquiry_d1");
  assert.equal(row.employee_id, null);
  assert.doesNotMatch(row.title + row.notes, /divorce|children|sharjah/i);
  assert.match(row.title, /legal enquiry/);
});

test("a quote sent three days ago and unpaid: a high-priority call with the amount; paid, nothing", { skip: db.skip }, async () => {
  const mira = await contact(PRIME, 4, "Mira Patel");
  const unpaid = await file(PRIME, mira, { lane: "attestation", step: "A2", service: SVC_DEGREE, assignee: STAFF_P, ageHours: 100, quoteAed: 1250, quoteHours: 73 });
  const ravi = await contact(PRIME, 5, "Ravi Paid");
  const paid = await file(PRIME, ravi, { lane: "attestation", step: "A3", ageHours: 100, quoteAed: 900, quoteHours: 73, paidAed: 900, paidOn: "2026-12-21" });
  await lib.runDeskFollowUps(new Date());
  const [row] = await followups(unpaid);
  assert.equal(row.kind, "quote_d3");
  assert.equal(row.priority, "high");
  assert.match(row.title, /AED 1,250/);
  assert.match(row.title, /Mira Patel/);
  assert.equal(row.employee_id, STAFF_P);
  assert.deepEqual(await followups(paid), []);
});

test("delivered a week ago with a next service: an offer, only with marketing consent", { skip: db.skip }, async () => {
  const yes = await contact(PRIME, 6, "Hana Yes", { marketing: true });
  const offered = await file(PRIME, yes, { lane: "attestation", step: "A6", service: SVC_DEGREE, ageHours: 400, closedHours: 7 * 24 + 2, closedReason: "delivered" });
  const no = await contact(PRIME, 7, "Nadia No");
  const notOffered = await file(PRIME, no, { lane: "attestation", step: "A6", service: SVC_DEGREE, ageHours: 400, closedHours: 7 * 24 + 2, closedReason: "delivered" });
  const lost = await contact(PRIME, 8, "Lina Lost", { marketing: true });
  const notDelivered = await file(PRIME, lost, { lane: "attestation", step: "A2", service: SVC_DEGREE, ageHours: 400, closedHours: 7 * 24 + 2, closedReason: "lost" });
  await lib.runDeskFollowUps(new Date());
  const [row] = await followups(offered);
  assert.equal(row.kind, "cross_sell");
  assert.match(row.title, /Offer JDF True copy to Hana Yes/);
  assert.deepEqual(await followups(notOffered), []);
  assert.deepEqual(await followups(notDelivered), []);
});

test("ABR's own desk is left exactly as before: no follow-ups, no conflict search, no Tell the client", { skip: db.skip }, async () => {
  const client = await contact(ABR, 9, "Abdul Client", { marketing: true });
  const litigation = await file(ABR, client, { lane: "litigation", step: "C1", service: SVC_LITIGATION, assignee: STAFF_A, ageHours: 80, otherParty: "Al Noor Trading" });
  await lib.runDeskFollowUps(new Date());
  assert.deepEqual(await followups(litigation), []);
  assert.equal((await owner.query(`select count(*)::int as n from tasks where organization_id = $1 and contact_id = $2`, [ABR, client])).rows[0].n, 0);
  assert.equal(await lib.deskConflicts(ABR, litigation), null);
  assert.equal(await tell.tellClient({ organizationId: ABR, fileId: litigation, text: "Hello", sender: { id: STAFF_A, name: "Amal", employeeId: STAFF_A } }), null);
});

test("the conflict search finds the other party among the family's clients and files, and never their notes", { skip: db.skip }, async () => {
  const client = await contact(LEGAL, 10, "Fatima Client");
  const mine = await file(LEGAL, client, { lane: "legal", step: "L2", ageHours: 5, otherParty: "al noor trading" });
  // A client of the sister business with that company's name.
  const noor = await contact(PRIME, 11, "Al Noor Trading LLC");
  await file(PRIME, noor, { lane: "attestation", step: "A4", ageHours: 50, notes: "SECRET NOTE", summary: "SECRET SUMMARY" });
  // Another legal file at JurisPrime Legal against the same company.
  const other = await contact(LEGAL, 12, "Karim Other");
  await file(LEGAL, other, { lane: "legal", step: "L3", ageHours: 30, otherParty: "AL-NOOR TRADING L.L.C.", notes: "SECRET NOTE 2" });
  await contact(LEGAL, 13, "Blue Sky Est");

  const found = await lib.deskConflicts(LEGAL, mine);
  assert.equal(found.otherParty, "al noor trading");
  const names = found.matches.map((m) => `${m.how}:${m.name}`).sort();
  assert.deepEqual(names, ["client:Al Noor Trading LLC", "other_party:AL-NOOR TRADING L.L.C."]);
  const sister = found.matches.find((m) => m.how === "client");
  assert.equal(sister.business, (await owner.query(`select name from organizations where id = $1`, [PRIME])).rows[0].name);
  // The sister business's own work stays its own (review, 22 Dec 2026): that a client is there, not what for.
  assert.equal(sister.lane, null);
  assert.equal(sister.laneName, null);
  assert.equal(sister.step, null);
  assert.equal(sister.openedOn, null);
  // This business's own file against the same company keeps its lane and step.
  const ours = found.matches.find((m) => m.how === "other_party");
  assert.equal(ours.lane, "legal");
  assert.match(ours.openedOn, /^\d{4}-\d{2}-\d{2}$/);
  assert.doesNotMatch(JSON.stringify(found), /SECRET|Fatima/);

  // A name typed but not saved yet can be checked too; nothing for a stranger.
  assert.deepEqual((await lib.deskConflicts(LEGAL, mine, "Zenith Unknown Partners")).matches, []);
  assert.equal(await lib.deskConflicts(LEGAL, id(999)), null);
  // Asked from inside the business's request, as the route asks.
  const scoped = await lib.withTenant(LEGAL, () => lib.deskConflicts(LEGAL, mine));
  assert.equal(scoped.matches.length, 2);

  // Six hundred clients sharing only the word "al", and six hundred more (and "Khalid", which holds the letters "al") do not crowd out
  // the real match: whole words are matched, and names sharing the most words are read first (review, 22 Dec 2026).
  const crowd = await owner.query(
    `insert into contacts (organization_id, wa_id, display_name)
     select $1, '97155' || lpad(g::text, 7, '0'), case when g % 2 = 0 then 'Al Rashid ' || g else 'Khalid Salman ' || g end
       from generate_series(1, 1200) g returning id`,
    [LEGAL]
  );
  contacts.push(...crowd.rows.map((r) => r.id));
  const crowded = await lib.deskConflicts(LEGAL, mine);
  assert.deepEqual(crowded.matches.map((m) => `${m.how}:${m.name}`).sort(), ["client:Al Noor Trading LLC", "other_party:AL-NOOR TRADING L.L.C."]);
});

/** A WhatsApp chat at this business whose client last wrote `hours` ago. */
async function chat(org, contactId, hours) {
  const { rows } = await owner.query(`insert into conversations (organization_id, contact_id, channel) values ($1, $2, 'whatsapp') returning id`, [org, contactId]);
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
     values ($1, $2, $3, 'inbound', 'contact', 'Any news?', now() - make_interval(hours => $4))`,
    [org, rows[0].id, contactId, hours]
  );
  return rows[0].id;
}

async function movedFile(org, contactId) {
  const f = await file(org, contactId, { lane: "setup", step: "B2", ageHours: 30 });
  await owner.query(
    `insert into client_file_moves (organization_id, file_id, kind, from_step, to_step, by_employee_id, at) values
       ($1, $2, 'open', null, 'B1', $3, now() - interval '30 hours'),
       ($1, $2, 'move', 'B1', 'B2', $3, now() - interval '1 hour')`,
    [org, f, STAFF_L]
  );
  return f;
}
// The file is stamped, never a move: a file's history stays append-only.
const told = async (fileId) =>
  (await owner.query(`select client_told_step, client_told_at from client_files where id = $1`, [fileId])).rows[0];

test("Tell the client: inside the 24 hours it goes out in their chat and the move remembers", { skip: db.skip }, async () => {
  const zara = await contact(LEGAL, 14, "Zara Told");
  const conversation = await chat(LEGAL, zara, 2);
  const f = await movedFile(LEGAL, zara);
  sent.length = 0;
  const text = "Hi Zara, an update on your file: We are working out your company setup requirements.";
  const result = await lib.withTenant(LEGAL, () =>
    tell.tellClient({ organizationId: LEGAL, fileId: f, text, sender: { id: STAFF_L, name: "Jana", employeeId: STAFF_L } })
  );
  assert.equal(result.sent, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, PHONE(14));
  assert.equal(sent[0].body, text);
  const out = (await owner.query(`select body, sender_type, wa_message_id from messages where conversation_id = $1 and direction = 'outbound'`, [conversation])).rows;
  assert.deepEqual(out, [{ body: text, sender_type: "human_agent", wa_message_id: "wamid.TELL1" }]);
  const stamp = await told(f);
  assert.equal(stamp.client_told_step, "B2");
  assert.ok(stamp.client_told_at);
  // The history says so, on the latest move only.
  const history = await lib.fileHistory(LEGAL, f);
  assert.ok(history.at(-1).toldAt);
  assert.equal(history[0].toldAt, null, "only the latest move");
});

test("Tell the client: outside the 24 hours nothing is sent and the window is named; another business's file is not found", { skip: db.skip }, async () => {
  const yusuf = await contact(LEGAL, 15, "Yusuf Late");
  await chat(LEGAL, yusuf, 30);
  const f = await movedFile(LEGAL, yusuf);
  sent.length = 0;
  const result = await lib.withTenant(LEGAL, () =>
    tell.tellClient({ organizationId: LEGAL, fileId: f, text: "Hello", sender: { id: STAFF_L, name: "Jana", employeeId: STAFF_L } })
  );
  assert.deepEqual(result, { error: WINDOW_CLOSED, status: 409 });
  assert.equal(sent.length, 0);
  assert.equal((await told(f)).client_told_at, null);

  // A JurisPrime file, asked for from the sister business: not this business's.
  assert.equal(await tell.tellClient({ organizationId: PRIME, fileId: f, text: "Hello", sender: { id: STAFF_P, name: "Peter", employeeId: STAFF_P } }), null);

  // No chat at all: said in words, nothing sent.
  const nobody = await contact(LEGAL, 16, "No Chat");
  const lonely = await movedFile(LEGAL, nobody);
  const none = await tell.tellClient({ organizationId: LEGAL, fileId: lonely, text: "Hello", sender: { id: STAFF_L, name: "Jana", employeeId: STAFF_L } });
  assert.equal(none.status, 409);
  assert.match(none.error, /no chat/i);
  assert.equal(sent.length, 0);
});
