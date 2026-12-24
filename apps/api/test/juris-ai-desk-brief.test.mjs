/**
 * The AI desk manager's morning brief (23 Dec 2026), the JurisPrime family
 * only: yesterday (the Dubai day) in figures, emailed at 08:00 Dubai to the
 * business's lead-report addresses, for a business on watch or act.
 *
 * The mailbox is a stand-in: nothing is really sent. No Redis either.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (139 applied),
 * run with --test-concurrency=1 and --experimental-test-module-mocks.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md §5.8
 */
import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sent = [];
let mailbox;
let failTo = null;
mock.module(new URL("../src/services/campaign-mailbox.ts", import.meta.url).href, {
  exports: {
    OWN_REPORT: { "X-Nexus-Mail": "report" },
    resolveCampaignMailbox: async (org, employeeId) => {
      assert.equal(employeeId, null, "the brief leaves from the business mailbox, never a person's");
      return mailbox;
    },
    sendFromMailbox: async (org, box, message) => {
      // Marked as Nexus's own, so the mailbox reader never files it as a customer's chat.
      assert.equal(message.headers?.["X-Nexus-Mail"], "report");
      if (message.to === failTo) throw new Error("550 mailbox unavailable");
      sent.push({ org, ...message });
      return "id-1";
    },
  },
});

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `14900000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = id(14);
const FORM = id(31);
const admin = { adminId: ADMIN };
const WA = "97150746900";
// 08:00 in Dubai on 24 Dec: yesterday is the Dubai day 23 Dec (22T20:00Z to 23T20:00Z).
const NOW = new Date("2026-12-24T04:00:00Z");
const NOON = "2026-12-23T08:00:00Z";

let owner;
let dbTurn;
let lib;
let brief;
let LEGAL;
let PRIME;
let ABR;
let modes = [];
let schedules = [];
const createdOrgs = [];
const contacts = [];
const actions = [];
let seq = 0;

const mode = (org, m) => owner.query(`update organizations set ai_desk_manager = $2 where id = $1`, [org, m]);
const recipients = (org, list) =>
  owner.query(
    `insert into lead_report_schedules (organization_id, frequency, recipients) values ($1, 'daily', $2)
     on conflict (organization_id) do update set recipients = excluded.recipients`,
    [org, list]
  );

async function client(org, name) {
  seq += 1;
  const { rows } = await owner.query(`insert into contacts (organization_id, wa_id, display_name) values ($1, $2, $3) returning id`, [
    org,
    `${WA}${String(seq).padStart(2, "0")}`,
    name ?? `AIB Client ${seq}`,
  ]);
  contacts.push(rows[0].id);
  const made = await lib.openFile(org, admin, { contactId: rows[0].id, lane: org === ABR ? "litigation" : org === PRIME ? "attestation" : "visa" });
  assert.ok(made.file, "a file opened");
  return made.file;
}

async function log(org, fileId, action, over = {}, at = NOON) {
  const made = await lib.recordAiAction(org, { fileId, action, input: {}, reason: "because", confidence: "high", result: "done", ...over });
  assert.ok(made);
  await owner.query(`update ai_desk_actions set at = $2 where id = $1`, [made, at]);
  actions.push(made);
  return made;
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261201)");
  const { rows: made } = await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'juris-prime-legal', 'AIB Legal', '914900', '814900', 'Asia/Dubai'),
            ($2, 'juris-prime', 'AIB Prime', '914900', '814900', 'Asia/Dubai'),
            ($3, 'abr', 'AIB ABR', '914901', '814901', 'Asia/Dubai')
     on conflict (slug) do nothing returning id`,
    [id(1), id(2), id(3)]
  );
  createdOrgs.push(...made.map((r) => r.id));
  const orgs = (await owner.query(`select id, slug, ai_desk_manager from organizations where slug in ('juris-prime-legal', 'juris-prime', 'abr')`)).rows;
  const orgId = (slug) => orgs.find((r) => r.slug === slug).id;
  [LEGAL, PRIME, ABR] = ["juris-prime-legal", "juris-prime", "abr"].map(orgId);
  modes = orgs.map((r) => [r.id, r.ai_desk_manager]);
  schedules = (await owner.query(`select * from lead_report_schedules where organization_id = any($1::uuid[])`, [[LEGAL, PRIME, ABR]])).rows;
  await owner.query(`delete from contacts where wa_id like '${WA}%'`);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  await owner.query(`insert into admins (id, email, full_name, password_hash, is_active) values ($1, 'aib-admin@localhost.test', 'AIB Admin', 'x', true)`, [ADMIN]);
  await owner.query(`delete from lead_forms where id = $1`, [FORM]);
  await owner.query(`insert into lead_forms (id, organization_id, name, token, source) values ($1, $2, 'AIB form', repeat('b', 43), 'Website')`, [FORM, LEGAL]);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  brief = await import("../src/services/ai-desk-brief.ts");
});

beforeEach(async () => {
  sent.length = 0;
  mailbox = { address: "office@jurisprimelegal.ae", provider: "imap", employeeId: null };
  failTo = null;
  if (db.skip) return;
  for (const org of [LEGAL, PRIME, ABR]) await mode(org, "off");
});

after(async () => {
  if (db.skip) return;
  for (const [org, m] of modes) await mode(org, m);
  await owner.query(`delete from lead_report_schedules where organization_id = any($1::uuid[])`, [[LEGAL, PRIME, ABR]]);
  for (const s of schedules) {
    await owner.query(`insert into lead_report_schedules select * from jsonb_populate_record(null::lead_report_schedules, $1::jsonb)`, [JSON.stringify(s)]);
  }
  await owner.query(`delete from ai_desk_actions where id = any($1::uuid[])`, [actions]);
  await owner.query(`delete from captured_leads where form_id = $1`, [FORM]);
  await owner.query(`delete from lead_forms where id = $1`, [FORM]);
  await owner.query(`delete from contacts where id = any($1::uuid[])`, [contacts]);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  if (createdOrgs.length) await owner.query(`delete from organizations where id = any($1::uuid[])`, [createdOrgs]);
  await dbTurn.query("select pg_advisory_unlock(20261201)");
  dbTurn.release();
  await owner.end();
  await lib.getPool().end();
});

test("brief counts yesterday's AI moves, closes, conflicts and hand-offs", db, async () => {
  await mode(LEGAL, "act");
  const before = await lib.morningBrief(LEGAL, NOW);
  const a = await client(LEGAL);
  const b = await client(LEGAL);

  await log(LEGAL, a.id, "move");
  await log(LEGAL, a.id, "move", { result: "watched" });
  const undone = await log(LEGAL, a.id, "move");
  await owner.query(`update ai_desk_actions set undone_at = now() where id = $1`, [undone]);
  await log(LEGAL, a.id, "close", { input: { closeReason: "conflict", messageKind: "conflict" } });
  await log(LEGAL, a.id, "conflict_decision", { input: { decision: "conflict" } });
  await log(LEGAL, b.id, "conflict_decision", { input: { decision: "clear" } });
  await log(LEGAL, b.id, "message_client", { input: { messageKind: "documents" } });
  await log(LEGAL, b.id, "send_quote", { input: { quoteAed: 100 } });
  await log(LEGAL, b.id, "send_quote", { input: { quoteAed: 100, sent: false } });
  await log(LEGAL, b.id, "hand_to_person", { result: "handed" });
  // Two days before: not yesterday.
  await log(LEGAL, b.id, "move", {}, "2026-12-22T08:00:00Z");

  // Stuck (a week on one step) and owed (quoted, not paid).
  await owner.query(`update client_files set in_step_since = '2026-12-10', quote_aed = 1500, quote_sent_at = '2026-12-20' where id = $1`, [b.id]);
  // Paid yesterday, from an ad.
  const c = await client(LEGAL);
  await owner.query(`update client_files set paid_on = '2026-12-23', paid_aed = 900 where id = $1`, [c.id]);
  const lead = `insert into captured_leads (organization_id, form_id, contact_id, file_id, name, phone, source, platform, utm_campaign, created_at)
                values ($1, $2, $3, $4, 'AIB lead', '971500000000', 'Website', $5, $6, $7::timestamptz)`;
  await owner.query(lead, [LEGAL, FORM, c.contact.id, c.id, "google", "Golden visa search", "2026-12-23T06:00:00Z"]);
  await owner.query(lead, [LEGAL, FORM, b.contact.id, null, "meta", null, "2026-12-23T07:00:00Z"]);
  await owner.query(lead, [LEGAL, FORM, a.contact.id, null, "meta", null, "2026-12-22T07:00:00Z"]);

  const got = await lib.morningBrief(LEGAL, NOW);
  assert.equal(got.date, "2026-12-23");
  assert.deepEqual(
    [got.moved, got.closed, got.conflicts, got.aiMessages],
    [before.moved + 1, before.closed + 1, before.conflicts + 1, before.aiMessages + 3],
    "a close notice, a chase and a sent quote are the three messages"
  );
  assert.equal(got.needsPerson, before.needsPerson + 1);
  assert.equal(got.stuck, before.stuck + 1);
  assert.deepEqual(got.unpaidQuotes, { count: before.unpaidQuotes.count + 1, aed: before.unpaidQuotes.aed + 1500 });
  assert.equal(got.newLeads, before.newLeads + 2);
  const count = (brief, source) => brief.leadsBySource.find((s) => s.source === source)?.count ?? 0;
  assert.equal(count(got, "Google"), count(before, "Google") + 1);
  assert.equal(count(got, "Meta"), count(before, "Meta") + 1);
  assert.deepEqual(got.bestAd, { name: "Golden visa search", paidClients: 1 });
  assert.equal(await lib.morningBrief(ABR, NOW), null, "never ABR");
});

test("brief uses the Dubai day", db, async () => {
  await mode(PRIME, "act");
  const before23 = await lib.morningBrief(PRIME, NOW);
  const before22 = await lib.morningBrief(PRIME, new Date("2026-12-23T04:00:00Z"));
  const f = await client(PRIME);
  await log(PRIME, f.id, "move", {}, "2026-12-22T21:00:00Z");
  assert.equal((await lib.morningBrief(PRIME, NOW)).moved, before23.moved + 1, "01:00 on 23 Dec in Dubai");
  const the22nd = await lib.morningBrief(PRIME, new Date("2026-12-23T04:00:00Z"));
  assert.deepEqual([the22nd.date, the22nd.moved], ["2026-12-22", before22.moved]);
});

test("a business that is off, or outside the family, gets no email", db, async () => {
  for (const org of [LEGAL, ABR]) await recipients(org, ["boss@jurisprimelegal.ae"]);
  await mode(ABR, "act");
  await brief.sendMorningBrief(LEGAL, NOW);
  await brief.sendMorningBrief(ABR, NOW);
  assert.equal(sent.length, 0);
});

test("watch and act send it to each address, with no client named in the subject", db, async () => {
  const f = await client(LEGAL, "AIB Zainab <Secret>");
  await log(LEGAL, f.id, "hand_to_person", { result: "handed", reason: "Check the <fee>." });
  await owner.query(`update client_files set paid_on = '2026-12-23', paid_aed = 100 where id = $1`, [f.id]);
  await owner.query(
    `insert into captured_leads (organization_id, form_id, contact_id, file_id, name, phone, source, platform, utm_campaign)
     values ($1, $2, $3, $4, 'AIB lead', '971500000000', 'Website', 'google', 'AIB <Ad>')`,
    [LEGAL, FORM, f.contact.id, f.id]
  );
  await recipients(LEGAL, ["boss@jurisprimelegal.ae", "ops@jurisprimelegal.ae"]);
  for (const m of ["watch", "act"]) {
    sent.length = 0;
    await mode(LEGAL, m);
    const done = await brief.sendMorningBrief(LEGAL, NOW);
    assert.deepEqual(done, { sentTo: ["boss@jurisprimelegal.ae", "ops@jurisprimelegal.ae"], error: null });
    assert.deepEqual(sent.map((s) => s.to), done.sentTo);
    const mail = sent[0];
    assert.match(mail.subject, /morning brief.*23 December 2026/);
    assert.doesNotMatch(mail.subject, /Zainab/);
    assert.match(mail.text, /Needs a person/);
    assert.match(mail.text, /AIB Zainab <Secret>: Check the <fee>\./);
    assert.match(mail.text, /Best ad: AIB <Ad>/);
    assert.match(mail.text, /Stuck files \(7 days or more on one step\)/);
    assert.match(mail.html, /Check the &lt;fee&gt;\./);
    assert.match(mail.html, /Best ad: AIB &lt;Ad&gt;/);
    assert.doesNotMatch(mail.html, /<fee>|<Ad>/);
    assert.match(mail.html, /AIB Zainab &lt;Secret&gt;/);
    assert.doesNotMatch(mail.html, /<Secret>/);
    assert.equal(/changes nothing and sends nothing/.test(mail.text), m === "watch");
  }
});

test("what the AI would have done in watch mode is counted by file and said in one line", db, async () => {
  await mode(LEGAL, "watch");
  await recipients(LEGAL, ["boss@jurisprimelegal.ae"]);
  const then = new Date("2026-11-11T04:00:00Z");
  const at = "2026-11-10T08:00:00Z";
  const would = (fileId, action, input = {}) => log(LEGAL, fileId, action, { result: "watched", input }, at);
  const a = await client(LEGAL);
  const b = await client(LEGAL);

  await brief.sendMorningBrief(LEGAL, then);
  assert.doesNotMatch(sent[0].text, /would have/, "nothing watched, no line");

  // The same suggestion twice for one file is one.
  await would(a.id, "move", { decision: { action: "move", to: "V2" } });
  await would(a.id, "move", { decision: { action: "move", to: "V2" } });
  await would(a.id, "message_client", { decision: { action: "message_client" } });
  await would(a.id, "send_quote", { decision: { action: "send_quote" } });
  await would(b.id, "close", { decision: { action: "close", closeReason: "passed_to_abr" } });
  await would(b.id, "close", { decision: { action: "close", closeReason: "completed" } });
  await would(a.id, "conflict_decision", { decision: "conflict" });
  await would(a.id, "conflict_decision", { decision: "conflict" });
  await would(b.id, "conflict_decision", { decision: "clear" });
  await would(b.id, "hand_to_person", { decision: { action: "hand_to_person" } });

  const got = await lib.morningBrief(LEGAL, then);
  assert.deepEqual(got.would, { moved: 1, closed: 1, conflicts: 1, messages: 2, handOffs: 1 });
  assert.deepEqual([got.moved, got.closed, got.conflicts, got.aiMessages], [0, 0, 0, 0]);
  // Said from the rows, whatever the switch says now.
  await mode(LEGAL, "act");
  sent.length = 0;
  await brief.sendMorningBrief(LEGAL, then);
  const line = "In watch mode the AI would have: moved 1 file, closed 1, sent 2 messages, found 1 conflict, passed 1 to a person.";
  assert.ok(sent[0].text.split("\n").includes(line), sent[0].text);
  assert.ok(sent[0].html.includes(line));
});

test("the heading's count and the list are one read", db, async () => {
  await mode(LEGAL, "act");
  const got = await lib.morningBrief(LEGAL, NOW);
  assert.equal(got.waiting.length, got.needsPerson);
  assert.doesNotMatch(readFileSync(new URL("../src/services/ai-desk-brief.ts", import.meta.url), "utf8"), /aiNeedsPerson/);
});

test("send without recipients does not throw", db, async () => {
  await mode(LEGAL, "act");
  await recipients(LEGAL, []);
  assert.deepEqual(await brief.sendMorningBrief(LEGAL, NOW), { sentTo: [], error: null });
  assert.equal(sent.length, 0);
});

test("no mailbox, or a send that fails, is reported and not thrown", db, async () => {
  await mode(LEGAL, "act");
  await recipients(LEGAL, ["boss@jurisprimelegal.ae", "ops@jurisprimelegal.ae"]);
  mailbox = { error: "No mailbox connected." };
  assert.deepEqual(await brief.sendMorningBrief(LEGAL, NOW), { sentTo: [], error: "No mailbox connected." });
  assert.equal(sent.length, 0);
  mailbox = { address: "office@jurisprimelegal.ae", provider: "imap", employeeId: null };
  failTo = "boss@jurisprimelegal.ae";
  const done = await brief.sendMorningBrief(LEGAL, NOW);
  assert.deepEqual(done.sentTo, ["ops@jurisprimelegal.ae"]);
  assert.match(done.error, /boss@jurisprimelegal\.ae: 550 mailbox unavailable/);
  assert.match((await brief.sendMorningBrief("not-a-uuid", NOW)).error, /./, "a broken read is returned, not thrown");
});

test("one business failing does not stop the others, and the job records it", db, async () => {
  const { runJurisAiDeskJob } = await import("../src/queue/juris-ai-desk-processor.ts");
  const asked = [];
  const job = runJurisAiDeskJob(
    { name: "brief", data: {} },
    {
      businesses: async () => ["one", "two"],
      sendMorningBrief: async (org) => {
        asked.push(org);
        return { sentTo: [], error: org === "one" ? "no mailbox" : null };
      },
    }
  );
  await assert.rejects(job, /1 business failed.*no mailbox/);
  assert.deepEqual(asked, ["one", "two"]);
  const beat = await owner.query(`select last_error from job_heartbeats where job = 'juris-ai-desk-brief'`);
  assert.match(beat.rows[0].last_error, /no mailbox/);
});

test("the brief is scheduled for 08:00 Dubai", async () => {
  const { scheduleJurisAiDeskBrief } = await import("../src/queue/juris-ai-desk-queue.ts");
  const adds = [];
  await scheduleJurisAiDeskBrief({ add: async (name, data, opts) => void adds.push({ name, opts }) });
  assert.deepEqual(adds, [{ name: "brief", opts: { jobId: "juris-ai-desk-brief", repeat: { pattern: "0 4 * * *", tz: "UTC" } } }]);
  assert.match(readFileSync(new URL("../src/worker.ts", import.meta.url), "utf8"), /^scheduleJurisAiDeskBrief\(\)\r?$/m);
});
