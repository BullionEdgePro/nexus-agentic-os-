/**
 * The AI team page's figures (24 Dec 2026): read for ONE business, from what
 * each agent really recorded. The traps are the shared WhatsApp number (a chat
 * is stored under the number's owner and belongs to the business it was routed
 * to) and the desk manager, whose messages are stored like the chat agent's.
 * Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (139 applied).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildAiTeam } from "@nexus/shared";
import { JUDGE_UNAVAILABLE } from "@nexus/governance";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `14120000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, HOST] = [id(1), id(2)]; // HOST owns the shared number; ORG is served from it
const [SARA, RAVI, OWN_CLIENT] = [id(11), id(12), id(13)];
const [C_ORG, C_HOST] = [id(21), id(22)];
const [BOT, HOST_BOT] = [id(31), id(32)];
const [AISHA] = [id(41)];
const [FILE] = [id(51)];
let owner;
let dbTurn;
let lib;
let t; // the served business
let h; // the number's owner

const cleanUp = async () => {
  // Findings and scores name the served business without a cascade.
  for (const table of ["operator_findings", "lead_assessments", "messages"]) await owner.query(`delete from ${table} where organization_id in ($1, $2)`, [ORG, HOST]);
  await owner.query(`delete from organizations where id in ($1, $2)`, [ORG, HOST]);
};

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261220)");
  await owner.query(readFileSync(new URL("../../../packages/db/migrations/141-ai-helper-uses.sql", import.meta.url), "utf8"));
  await cleanUp();
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, ai_desk_manager, auto_assign)
     values ($1, 'ait-served', 'Served Firm', '914120', '814120', 'watch', false),
            ($2, 'ait-host', 'Number Host', '914121', '814121', 'off', true)`,
    [ORG, HOST]
  );
  await owner.query(`insert into agent_configs (id, organization_id, name, system_prompt, model) values ($1, $2, 'Served bot', 'x', 'claude-sonnet-5'), ($3, $4, 'Host bot', 'x', 'claude-sonnet-5')`, [BOT, ORG, HOST_BOT, HOST]);
  await owner.query(`insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active) values ($1, $2, 'AT1', 'Aisha Khan', '971500001412', true)`, [AISHA, ORG]);
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, display_name) values ($1, $3, '971507014121', 'Sara Secretname'), ($2, $3, '971507014122', 'Ravi Secretname'),
       ($4, $5, '971507014123', 'Own Client Secretname')`,
    [SARA, RAVI, HOST, OWN_CLIENT, ORG]
  );
  // Both chats came in on the host's number; Sara's was routed to the served firm.
  await owner.query(
    `insert into conversations (id, organization_id, contact_id, status, channel, routed_organization_id) values ($1, $3, $4, 'open', 'whatsapp', $5), ($2, $3, $6, 'open', 'whatsapp', null)`,
    [C_ORG, C_HOST, HOST, SARA, ORG, RAVI]
  );
  const say = (serving, conversation, contact, sender, senderId, body, at) =>
    owner.query(
      `insert into messages (organization_id, serving_organization_id, conversation_id, contact_id, direction, sender_type, sender_id, body, created_at)
       values ($1, $2, $3, $4, 'outbound', $5, $6, $7, now() - $8::interval) returning id`,
      [HOST, serving, conversation, contact, sender, senderId, body, at]
    ).then((r) => r.rows[0].id);
  const m1 = await say(ORG, C_ORG, SARA, "ai_agent", BOT, "Dear Sara Secretname, yes we can", "2 hours");
  const m2 = await say(ORG, C_ORG, SARA, "ai_agent", BOT, "old reply", "40 days");
  await say(ORG, C_ORG, SARA, "ai_agent", null, "the desk manager wrote this", "1 hour"); // not the chat agent
  const m4 = await say(ORG, C_ORG, SARA, "system", null, "held for a person", "1 hour");
  await say(ORG, C_ORG, SARA, "human_agent", null, "a person wrote this", "1 hour");
  const m3 = await say(HOST, C_HOST, RAVI, "ai_agent", HOST_BOT, "host reply", "3 hours");
  await owner.query(
    `insert into ai_message_evaluations (organization_id, message_id, hallucination_risk, pii_flagged, evaluated_at)
     values ($1, $2, 'low', false, now() - interval '2 hours'), ($1, $3, 'medium', true, now() - interval '40 days'), ($1, $4, 'high', false, now() - interval '3 hours')`,
    [HOST, m1, m2, m3]
  );
  // The checker's model was away: stored as medium so the reply was held, and nobody read it. A PII note can come first.
  await owner.query(
    `insert into ai_message_evaluations (organization_id, message_id, hallucination_risk, pii_flagged, notes, evaluated_at) values ($1, $2, 'medium', false, $3, now() - interval '1 hour')`,
    [HOST, m4, `PII matches: email(x) | ${JUDGE_UNAVAILABLE} overloaded`]
  );
  await owner.query(
    // The database works out whose score it is from the chat (migration 105).
    `insert into lead_assessments (organization_id, conversation_id, contact_id, score, priority, category, source, created_at) values
       ($1, $2, $3, 80, 'high', 'purchase_intent', 'inbound', now() - interval '2 hours'),
       ($1, $2, $3, 10, 'low', 'inbound_pitch', 'inbound', now() - interval '3 days'),
       ($1, $2, $3, 50, 'normal', 'general_inquiry', 'inbound', now() - interval '50 days'),
       ($1, $4, $5, 20, 'low', 'general_inquiry', 'inbound', now() - interval '1 hour'),
       ($6, null, $7, 90, 'high', 'purchase_intent', 'employee_direct', now() - interval '1 hour')`,
    [HOST, C_ORG, SARA, C_HOST, RAVI, ORG, OWN_CLIENT]
  );
  await owner.query(
    `insert into operator_findings (organization_id, serving_organization_id, operator, fingerprint, severity, title, first_seen_at, last_seen_at, resolved_at, dismissed_at) values
       ($1, $2, 'customer-waiting', 'a', 'urgent', 'Sara Secretname has been waiting 9 hours', now() - interval '9 hours', now(), null, null),
       ($1, $2, 'customer-waiting', 'b', 'warn', 'Sara Secretname is waiting', now() - interval '2 days', now(), null, now()),
       ($1, $2, 'broken-knowledge', 'c', 'warn', 'Cannot index', now() - interval '5 days', now() - interval '1 day', now() - interval '1 day', null),
       ($1, null, 'thin-knowledge', 'd', 'warn', 'The host has too little', now() - interval '1 day', now(), null, null)`,
    [HOST, ORG]
  );
  await owner.query(
    `insert into client_files (id, organization_id, contact_id, opened_by, lane, step) values ($1, $2, $3, 'staff', 'attestation', 'A1')`,
    [FILE, ORG, OWN_CLIENT]
  );
  await owner.query(
    `insert into ai_desk_actions (organization_id, file_id, action, reason, confidence, result, at) values
       ($1, $2, 'send_quote', 'Sara Secretname asked', 'high', 'watched', now() - interval '30 minutes'),
       ($1, $2, 'hand_to_person', 'please check', 'high', 'handed', now() - interval '20 minutes')`,
    [ORG, FILE]
  );
  // A quote put on the file and held back from the client; then the model gave no answer.
  await owner.query(
    `insert into ai_desk_actions (organization_id, file_id, action, reason, confidence, result, input, at) values
       ($1, $2, 'send_quote', 'priced', 'high', 'done', '{"sent": false, "heldWhy": "quiet hours"}', now() - interval '15 minutes'),
       ($1, $2, 'wait', 'no answer', 'low', 'failed', '{"noAnswer": true}', now() - interval '10 minutes')`,
    [ORG, FILE]
  );
  // Two documents the AI filed, one of which staff then swapped for a better scan: the new one is theirs.
  await owner.query(
    `insert into customer_documents (organization_id, contact_id, client_file_id, kind, file_name, mime, size_bytes, bytes, label, uploaded_by_employee_id, removed_at, created_at) values
       ($1, $2, $3, 'other', 'a.pdf', 'application/pdf', 1, 'x', 'degree', null, null, now() - interval '5 hours'),
       ($1, $2, $3, 'other', 'b.pdf', 'application/pdf', 1, 'x', 'passport copy', null, now() - interval '3 hours', now() - interval '4 hours'),
       ($1, $2, $3, 'other', 'c.pdf', 'application/pdf', 1, 'x', 'passport copy', $4, null, now() - interval '3 hours')`,
    [ORG, OWN_CLIENT, FILE, AISHA]
  );
  // Bayut's own enquiries come in under one form of theirs; a form somebody named "Bayut" is not the sync's work.
  await owner.query(
    `insert into lead_forms (id, organization_id, token, name, source, code) values ($1, $3, $4, 'Bayut enquiries', 'Bayut', 'bayut'), ($2, $3, $5, 'Landing page', 'Bayut', null)`,
    [id(71), id(72), ORG, "b".repeat(43).replace(/^b{4}/, "ait1"), "b".repeat(43).replace(/^b{4}/, "ait2")]
  );
  await owner.query(
    `insert into captured_leads (organization_id, form_id, name, phone, source, from_history, created_at) values
       ($1, $2, 'Lead Secretname', '+971500000001', 'Bayut', false, now() - interval '2 hours'),
       ($1, $2, 'Lead Secretname', '+971500000002', 'Bayut', true, now() - interval '2 hours'),
       ($1, $3, 'Lead Secretname', '+971500000003', 'Bayut', false, now() - interval '1 hour')`,
    [ORG, id(71), id(72)]
  );
  await owner.query(`insert into hq_checks (organization_id, kind, ran_at, ok, data) values
       ($1, 'http', now() - interval '6 hours', true, '{"status":200,"ms":415}'), ($1, 'tls', now() - interval '6 hours', true, '{"validTo":"2027-02-06T00:00:00.000Z"}'),
       ($1, 'speed', now() - interval '6 hours', null, '{}'), ($1, 'http', now() - interval '30 hours', false, '{}'),
       ($1, 'seo', now() - interval '6 hours', true, '{"title":"Served","metaDescription":"x","sitemapOk":true,"robotsBlocksAll":false,"noindex":true,"h1Count":1}')`, [ORG]);
  // Eight days ago the certificate had 23 days left: that run passed, whatever the same date means today.
  await owner.query(`insert into hq_checks (organization_id, kind, ran_at, ok, data) values ($1, 'tls', now() - interval '8 days', true, jsonb_build_object('validTo', to_char(now() + interval '15 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))`, [ORG]);
  await owner.query(`insert into knowledge_sources (id, organization_id, kind, title, uri, status, last_checked_at) values
       ($1, $2, 'url', 'Home', 'https://example.test/', 'indexed', now() - interval '1 hour'), ($3, $2, 'url', 'Broken', 'https://example.test/x', 'failed', now() - interval '1 hour')`, [id(61), ORG, id(62)]);
  await owner.query(`insert into knowledge_chunks (source_id, organization_id, chunk_index, content) values ($1, $2, 0, 'a'), ($1, $2, 1, 'b')`, [id(61), ORG]);
  await owner.query(
    `insert into forecasts (organization_id, metric, target_day, horizon_days, predicted, interval_low, interval_high, baseline, method, history_days, made_at, actual, scored_at) values
       ($1, 'conversations', (now() at time zone 'Asia/Dubai')::date + 1, 1, 6.4, 2, 11, 5, 'x', 40, now() - interval '5 hours', null, null),
       ($1, 'conversations', (now() at time zone 'Asia/Dubai')::date - 1, 1, 6.0, 2, 11, 5, 'x', 40, now() - interval '2 days', 7, now()),
       ($1, 'conversations', (now() at time zone 'Asia/Dubai')::date - 2, 1, 6.0, 2, 11, 5, 'x', 40, now() - interval '3 days', 30, now())`,
    [ORG]
  );
  await owner.query(`insert into ai_helper_uses (organization_id, helper, at) values ($1, 'replies', now() - interval '1 hour'), ($1, 'replies', now() - interval '2 days'), ($2, 'replies', now())`, [ORG, HOST]);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  t = await lib.aiTeamCounts(ORG);
  h = await lib.aiTeamCounts(HOST);
});

after(async () => {
  if (db.skip) return;
  try {
    await cleanUp();
  } finally {
    await dbTurn.query("select pg_advisory_unlock(20261220)");
    dbTurn.release();
    await owner.end();
    await lib?.getPool().end();
  }
});

test("a reply counts for the business it was given for, and the desk manager's messages are not chat replies", db, () => {
  assert.deepEqual([t.work.chat.recent, t.work.chat.all], [1, 2]);
  assert.deepEqual([h.work.chat.recent, h.work.chat.all], [1, 1]);
});

test("reply checks follow the reply, not the owner of the number", db, () => {
  assert.deepEqual({ ...t.judged, missed: 0 }, { low: 1, medium: 1, high: 0, personal: 1, missed: 0 });
  assert.deepEqual([t.work.judge.recent, t.work.judge.all], [1, 2]);
  assert.deepEqual(h.judged, { low: 0, medium: 0, high: 1, personal: 0, missed: 0 });
});

test("a reply the safety checker never read is not counted as checked, and is owned up to", db, () => {
  assert.equal(t.judged.missed, 1);
  assert.equal(t.judged.medium, 1, "the one it did read");
  assert.ok(!t.latest.judge.some((m) => Date.parse(m.at) > Date.now() - 90 * 60_000), "and it is not in the feed as a check");
});

test("only messages the scorer marked are its work, not a lead staff typed in", db, () => {
  assert.deepEqual([t.work.scorer.recent, t.work.scorer.all], [2, 3]);
  assert.deepEqual(t.priorities, { urgent: 0, high: 1, normal: 0, low: 1 });
  assert.equal(h.work.scorer.all, 1);
});

test("alerts belong to the business they are about; an accepted one is not open", db, () => {
  assert.deepEqual({ open: t.alerts.open, urgent: t.alerts.urgent, solved: t.alerts.solved }, { open: 1, urgent: 1, solved: 1 });
  assert.deepEqual(t.alerts.kinds, [{ kind: "customer-waiting", n: 1 }]);
  assert.deepEqual(h.alerts.kinds, [{ kind: "thin-knowledge", n: 1 }]);
});

test("the desk manager, its hand-offs and its open files", db, () => {
  assert.equal(t.deskMode, "watch");
  assert.deepEqual([t.openFiles, t.handed], [1, 1]);
  assert.equal(t.work.desk.recent, 3, "the model giving no answer is not a decision");
  assert.deepEqual(t.latest.desk.map((m) => [m.code, m.detail]), [["unreached", "wait"], ["held", "send_quote"], ["handed", "hand_to_person"], ["watched", "send_quote"]]);
  assert.deepEqual([h.openFiles, h.handed, h.deskMode], [0, 0, "off"]);
});

test("the document reader's work is what it filed itself, whatever staff did with it later", db, () => {
  assert.equal(t.work.reader.all, 2);
  const hoursAgo = (at) => Math.round((Date.now() - Date.parse(at)) / 3600e3);
  assert.deepEqual(t.latest.reader.map((m) => [m.detail, hoursAgo(m.at)]), [["passport copy", 4], ["degree", 5]], "not the scan staff put in three hours ago");
});

test("only the sync's own enquiries are its work, not a form somebody named Bayut, nor the past ones", db, () => {
  assert.equal(t.work.bayut.all, 1);
  assert.equal(t.latest.bayut.length, 1);
});

test("the website's newest check of each kind, with a check that could not run left as unknown", db, () => {
  const by = Object.fromEntries(t.checks.map((c) => [c.kind, c]));
  assert.deepEqual([by.http.ok, by.http.ms, by.http.problem], [true, 415, null]);
  assert.match(by.tls.until, /^2027-02-06/);
  assert.equal(by.speed.ok, null);
  assert.equal(h.checks.length, 0);
});

test("a website that tells Google to stay away does not pass, here or in the feed; a check that could not run is not work", db, () => {
  const seo = t.checks.find((c) => c.kind === "seo");
  assert.equal(seo.ok, false);
  assert.match(seo.problem, /not to index/);
  assert.deepEqual(t.latest.guard.map((m) => m.detail), ["2 of 4", "0 of 1", "1 of 1"], "each run by the day it was made");
  assert.equal(t.work.guard.all, 5, "five checks gave an answer; the speed check gave none");
});

test("knowledge, forecast and helpers", db, () => {
  assert.deepEqual([t.knowledge.pages, t.knowledge.passages, t.knowledge.failing], [2, 2, 1]);
  assert.equal(t.forecast.next.predicted, 6.4);
  assert.deepEqual([t.forecast.scored, t.forecast.inRange], [2, 1]);
  assert.deepEqual([t.work.replies.recent, t.work.replies.all], [2, 2]);
  assert.equal(t.work.writer.all, 0, "counted, and nothing yet");
});

test("the daily figures add up to the thirty-day figure", db, () => {
  for (const [key, w] of Object.entries(t.work)) {
    if (!w) continue;
    const agent = buildAiTeam(t).agents.find((a) => a.key === key);
    if (agent?.days) assert.equal(agent.days.reduce((a, b) => a + b, 0), agent.recent, key);
  }
});

test("the thirty-day split starts where the thirty-day figure starts: at a Dubai midnight", db, async () => {
  // 11 pm in Dubai the day before the first of the thirty days, and still within 30 x 24 hours of a midday look.
  const { rows } = await owner.query(
    `insert into lead_assessments (organization_id, conversation_id, contact_id, score, priority, category, source, created_at)
     values ($1, $2, $3, 95, 'urgent', 'purchase_intent', 'inbound', '2026-10-21T19:00:00Z') returning id`,
    [HOST, C_ORG, SARA]
  );
  try {
    const counts = await lib.aiTeamCounts(ORG, new Date("2026-11-20T08:00:00Z"));
    assert.equal(Object.values(counts.priorities).reduce((a, b) => a + b, 0), counts.work.scorer.recent);
    assert.equal(counts.priorities.urgent, 0);
  } finally {
    await owner.query(`delete from lead_assessments where id = $1`, [rows[0].id]);
  }
});

test("the Bayut key's own state, read without the key", db, async () => {
  const state = async (saved, checked, agency, error) => {
    await owner.query(
      `insert into portal_settings (organization_id, bayut_token_sealed, bayut_checked_at, bayut_agency_id, bayut_check_error) values ($1, $2, $3, $4, $5)
       on conflict (organization_id) do update set bayut_token_sealed = $2, bayut_checked_at = $3, bayut_agency_id = $4, bayut_check_error = $5`,
      [ORG, saved ? "sealed-secret" : null, checked ? new Date() : null, agency, error]
    );
    const counts = await lib.aiTeamCounts(ORG);
    assert.ok(!JSON.stringify(counts).includes("sealed-secret") && !JSON.stringify(counts).includes("401"));
    return counts.bayutKey;
  };
  assert.equal(t.bayutKey, "none");
  assert.equal(await state(true, true, 7, null), "working");
  assert.equal(await state(true, true, 7, "Bayut refused the token: 401"), "refused");
  assert.equal(await state(true, true, 7, "Could not reach Bayut: timeout"), "unreachable");
  assert.equal(await state(true, true, 7, "Bayut has switched off the account: Your account is downgraded or no longer exists."), "account-off");
  assert.equal(await state(true, false, null, null), "unchecked");
  assert.equal(await state(false, false, 7, null), "none");
});

test("a line is live only when it is on, and nobody's own", db, async () => {
  assert.equal(t.line, true);
  await owner.query(`update employees set whatsapp_phone_number_id = '914120' where id = $1`, [AISHA]);
  assert.equal((await lib.aiTeamCounts(ORG)).line, false, "a number a person answers never reaches the AI");
  await owner.query(`update employees set whatsapp_phone_number_id = null where id = $1`, [AISHA]);
  await owner.query(`insert into retired_whatsapp_numbers (phone_number_id, reason) values ('914120', 'test')`);
  try {
    assert.equal((await lib.aiTeamCounts(ORG)).line, false, "a number that was switched off");
  } finally {
    await owner.query(`delete from retired_whatsapp_numbers where phone_number_id = '914120'`);
  }
});

test("no customer's name, message, title or reason leaves the read", db, () => {
  const sent = JSON.stringify([t, h, buildAiTeam(t)]);
  for (const secret of ["Secretname", "yes we can", "host reply", "Cannot index", "please check", "Aisha", "quiet hours", "9715000", "a.pdf"]) {
    assert.ok(!sent.includes(secret), `${secret} left the database`);
  }
});

test("inside a request that is already this business's, the same figures, and the view is put back", db, async () => {
  const inside = await lib.withTenant(ORG, async () => {
    const counts = await lib.aiTeamCounts(ORG);
    const { rows } = await lib.getPool().query(`select count(*)::int as n from operator_findings where organization_id = $1`, [HOST]);
    return { counts, hostRows: rows[0].n };
  });
  assert.deepEqual(inside.counts.alerts, t.alerts);
  assert.equal(inside.hostRows, 0, "the wider view must end with the read that needed it");
});

test("before the helpers' table exists the helpers are uncounted, and everything else still reads", db, async () => {
  await owner.query(`alter table ai_helper_uses rename to ai_helper_uses_away`);
  try {
    const counts = await lib.aiTeamCounts(ORG);
    assert.equal(counts.work.replies, null);
    assert.equal(counts.work.scorer.all, 3);
  } finally {
    await owner.query(`alter table ai_helper_uses_away rename to ai_helper_uses`);
  }
});

test("a business that does not exist reads as null", db, async () => {
  assert.equal(await lib.aiTeamCounts(id(999)), null);
});
