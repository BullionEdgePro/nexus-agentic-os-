/**
 * REM's email follow-up sequences (16 Dec 2026): an admin writes 1–5 steps
 * (a delay in days, a subject, a message); each new lead with an email gets
 * them in turn from their agent's mailbox, until the lead is finished or
 * unsubscribes. Pure half here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LEAD_FINISHED, nextSequenceStep, parseSequence, renderSequenceEmail, stepTooLate } from "@nexus/shared";

const STEPS = [
  { delayDays: 0, subject: "Thanks, {name}", body: "Hi {name},\nThanks for asking about {listing}." },
  { delayDays: 2, subject: "Still looking?", body: "Hi {name}, {agent} here." },
  { delayDays: 7, subject: "New listings", body: "Hello again." },
];

test("a sequence has a name, a source, on/off and one to five steps with sane delays", () => {
  const ok = parseSequence({ name: " New lead welcome ", source: "bayut", active: true, steps: STEPS });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.name, "New lead welcome");
  assert.equal(ok.value.steps.length, 3);
  assert.equal(ok.value.stopWhenContacted, true, "follow-ups stop once an agent is on it, unless told otherwise");
  assert.equal(parseSequence({ name: "X", source: "all", active: true, stopWhenContacted: false, steps: STEPS }).value.stopWhenContacted, false);
  for (const bad of [
    { name: "", source: "all", active: true, steps: STEPS },
    { name: "X", source: "tiktok", active: true, steps: STEPS },
    { name: "X", source: "all", active: true, steps: [] },
    { name: "X", source: "all", active: true, steps: Array(6).fill(STEPS[0]) },
    { name: "X", source: "all", active: true, steps: [{ delayDays: 61, subject: "a", body: "b" }] },
    { name: "X", source: "all", active: true, steps: [{ delayDays: 1, subject: "", body: "b" }] },
    { name: "X", source: "all", active: true, steps: [STEPS[1], STEPS[0]] },
  ]) {
    assert.equal(parseSequence(bad).ok, false, JSON.stringify(bad).slice(0, 80));
  }
});

const DAY = 86_400_000;
test("the next step is the first unsent one whose day has come — one at a time, in order", () => {
  const created = new Date("2026-12-10T08:00:00Z");
  assert.equal(nextSequenceStep(STEPS, [], created, new Date(created.getTime() + 60_000)), 0);
  assert.equal(nextSequenceStep(STEPS, [0], created, new Date(created.getTime() + DAY)), null);
  assert.equal(nextSequenceStep(STEPS, [0], created, new Date(created.getTime() + 2 * DAY)), 1);
  assert.equal(nextSequenceStep(STEPS, [], created, new Date(created.getTime() + 8 * DAY)), 0, "a missed step still goes first");
  assert.equal(nextSequenceStep(STEPS, [0, 1, 2], created, new Date(created.getTime() + 30 * DAY)), null);
});

test("a step more than 3 days past its day is too late: it is skipped, never sent late", () => {
  const created = new Date("2026-12-10T08:00:00Z");
  assert.equal(stepTooLate(STEPS[1], created, new Date(created.getTime() + 5 * DAY - 60_000)), false);
  assert.equal(stepTooLate(STEPS[1], created, new Date(created.getTime() + 5 * DAY + 60_000)), true);
});

// Never answer, Agent and Junk joined on 26 Dec 2026 with the real-estate funnel.
test("closed, lost, never answering, another agent and junk are finished: no more follow-ups", () => {
  assert.deepEqual([...LEAD_FINISHED].sort(), ["agent", "booked_elsewhere", "junk", "never_answer", "not_interested", "sale_closed"]);
});

test("the email fills in the lead's name, listing and agent, escapes them, and ends with an unsubscribe link", () => {
  const mail = renderSequenceEmail(STEPS[0], {
    name: "Ali <b>",
    listing: "2 bed in Marina Gate",
    agent: "Aisha Khan",
    business: "SFS International",
    unsubscribeUrl: "https://api.example/unsubscribe?t=abc",
  });
  assert.equal(mail.subject, "Thanks, Ali <b>");
  assert.match(mail.text, /Thanks for asking about 2 bed in Marina Gate\./);
  assert.match(mail.text, /Unsubscribe: https:\/\/api\.example\/unsubscribe\?t=abc/);
  assert.match(mail.html, /Ali &lt;b&gt;/);
  assert.doesNotMatch(mail.html, /<b>/);
  assert.match(mail.html, /href="https:\/\/api\.example\/unsubscribe\?t=abc"/);
  assert.equal(mail.headers["List-Unsubscribe"], "<https://api.example/unsubscribe?t=abc>");
  assert.equal(mail.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  const bare = renderSequenceEmail(STEPS[0], { name: null, listing: null, agent: null, business: "SFS International", unsubscribeUrl: "u" });
  assert.equal(bare.subject, "Thanks, there");
  assert.match(bare.text, /about your enquiry\./);
});

// ---- the database half: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (129 applied) -----------

import { before, after, beforeEach } from "node:test";
const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const ORG = "12912912-0000-4000-8000-000000000001";
const AISHA = "12912912-0000-4000-8000-0000000000a1";
let owner;
let dbTurn;
let lib;
let form;

const lead = async (name, email, source, extra = {}) => {
  const { rows } = await owner.query(
    `insert into captured_leads (organization_id, form_id, name, email, phone, source, assigned_employee_id, status, created_at)
     values ($1, $2, $3, $4, '971501234567', $5, $6, $7, coalesce($8::timestamptz, now())) returning id, unsubscribe_token`,
    [ORG, extra.form ?? form, name, email, source, AISHA, extra.status ?? "uncontacted", extra.created ?? null]
  );
  return rows[0];
};

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = $1`, [ORG]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'seq-a', 'Seq A', '912901', '812901', 'Asia/Dubai')`,
    [ORG]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active) values ($1, $2, 'SQ1', 'Aisha Khan', '971500000091', true)`,
    [AISHA, ORG]
  );
  const f = await owner.query(`insert into lead_forms (organization_id, name, source, mode, token) values ($1, 'Website', 'Website', 'one', repeat('Q', 43)) returning id`, [ORG]);
  form = f.rows[0].id;
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});
beforeEach(async () => {
  if (db.skip) return;
  await owner.query(`delete from lead_email_sequences where organization_id = $1`, [ORG]);
  await owner.query(`delete from captured_leads where organization_id = $1`, [ORG]);
});
after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id = $1`, [ORG]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const since = (seq, days) => owner.query(`update lead_email_sequences set active_since = now() - make_interval(days => $2) where id = $1`, [seq.id, days]);
const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const mine = async () => (await lib.sequenceWork()).filter((w) => w.organizationId === ORG);

test("switched on, a sequence takes only leads from then on — with an email, not finished, from its source", db, async () => {
  await lead("Before", "before@x.ae", "Website", { created: "2026-01-01T00:00:00Z" });
  const seq = await lib.saveSequence(ORG, null, { name: "Welcome", source: "bayut", active: true, steps: STEPS });
  assert.ok(seq.activeSince);
  await lead("Bayut buyer", "buyer@x.ae", "Bayut");
  await lead("Form buyer", "form@x.ae", "Website");
  await lead("No email", null, "Bayut");
  await lead("Closed", "closed@x.ae", "dubizzle", { status: "sale_closed" });
  const work = await mine();
  assert.deepEqual(work.map((w) => w.leadName), ["Bayut buyer"]);
  assert.equal(work[0].agentName, "Aisha Khan");
  assert.deepEqual(work[0].sentSteps, []);
});

test("someone added by hand, or who only chatted, never asked for emails: no sequence starts for them", db, async () => {
  await lib.saveSequence(ORG, null, { name: "Everyone", source: "all", active: true, stopWhenContacted: false, steps: STEPS });
  for (const code of ["hand", "chats"]) {
    const { rows } = await owner.query(`insert into lead_forms (organization_id, token, name, source, mode, code) values ($1, $2, $3, $3, 'manual', $3) returning id`, [ORG, code.repeat(20).slice(0, 43).padEnd(43, "x"), code]);
    await lead(code, `${code}@x.ae`, "Email", { form: rows[0].id });
  }
  await lead("Asked", "asked@x.ae", "Website");
  assert.deepEqual((await mine()).map((w) => w.leadName), ["Asked"]);
});

test("a step is claimed once: a second claim is refused, and once every step is done the lead drops out", db, async () => {
  const seq = await lib.saveSequence(ORG, null, { name: "Two", source: "all", active: true, steps: STEPS.slice(0, 2) });
  const l = await lead("Rahul", "rahul@x.ae", "Website");
  assert.equal(await lib.claimSequenceStep(ORG, seq.id, l.id, 0), true);
  assert.equal(await lib.claimSequenceStep(ORG, seq.id, l.id, 0), false);
  await lib.finishSequenceStep(ORG, seq.id, l.id, 0, null);
  assert.equal((await mine()).length, 0, "step 2 is two days off: not due yet");
  await since(seq, 10);
  await owner.query(`update captured_leads set created_at = now() - interval '3 days' where id = $1`, [l.id]);
  assert.deepEqual((await mine())[0].sentSteps, [0]);
  await lib.claimSequenceStep(ORG, seq.id, l.id, 1);
  await lib.finishSequenceStep(ORG, seq.id, l.id, 1, "550 no such user");
  assert.equal((await mine()).length, 0);
  const [listed] = await lib.listSequences(ORG);
  assert.equal(listed.sent, 1);
  assert.equal(listed.failed, 1);
});

test("the unsubscribe link at a follow-up's foot stops that lead's emails", db, async () => {
  await lib.saveSequence(ORG, null, { name: "Welcome", source: "all", active: true, steps: STEPS });
  const l = await lead("Noura", "noura@x.ae", "Website");
  assert.equal((await mine()).length, 1);
  assert.equal(await lib.unsubscribeByToken(l.unsubscribe_token), true);
  assert.equal((await mine()).length, 0);
});

test("switched off, nothing goes; switched on again, the clock restarts so the old book is never mailed", db, async () => {
  const seq = await lib.saveSequence(ORG, null, { name: "Welcome", source: "all", active: true, steps: STEPS });
  await lead("Old", "old@x.ae", "Website");
  await lib.saveSequence(ORG, seq.id, { name: "Welcome", source: "all", active: false, steps: STEPS });
  assert.equal((await mine()).length, 0);
  const again = await lib.saveSequence(ORG, seq.id, { name: "Welcome", source: "all", active: true, steps: STEPS });
  assert.ok(Date.parse(again.activeSince) > Date.parse(seq.activeSince));
  assert.equal((await mine()).length, 0);
  assert.equal(await lib.deleteSequence(ORG, seq.id), true);
});

test("only leads with a step due now come back, the longest-waiting first", db, async () => {
  const seq = await lib.saveSequence(ORG, null, { name: "Two", source: "all", active: true, steps: STEPS.slice(0, 2) });
  await since(seq, 10);
  const done = await lead("Step one sent", "one@x.ae", "Website", { created: ago(1) });
  await lib.claimSequenceStep(ORG, seq.id, done.id, 0);
  await lib.finishSequenceStep(ORG, seq.id, done.id, 0, null);
  await lead("New today", "new@x.ae", "Website");
  await lead("Waiting since Monday", "monday@x.ae", "Website", { created: ago(2) });
  assert.deepEqual((await mine()).map((w) => w.leadName), ["Waiting since Monday", "New today"]);
});

test("once an agent has contacted the lead, follow-ups stop - unless the sequence is set to carry on", db, async () => {
  const seq = await lib.saveSequence(ORG, null, { name: "Welcome", source: "all", active: true, stopWhenContacted: true, steps: STEPS });
  assert.equal(seq.stopWhenContacted, true);
  await lead("Working on it", "work@x.ae", "Website", { status: "negotiating" });
  await lead("Not yet called", "fresh@x.ae", "Website");
  assert.deepEqual((await mine()).map((w) => w.leadName), ["Not yet called"]);
  await lib.saveSequence(ORG, seq.id, { name: "Welcome", source: "all", active: true, stopWhenContacted: false, steps: STEPS });
  assert.equal((await mine()).length, 2);
});

test("one person gets one follow-up track: not twice for two enquiries, not twice for two matching sequences", db, async () => {
  const all = await lib.saveSequence(ORG, null, { name: "Everyone", source: "all", active: true, steps: STEPS });
  const bayut = await lib.saveSequence(ORG, null, { name: "Bayut", source: "bayut", active: true, steps: STEPS });
  const first = await lead("Omar", "omar@x.ae", "Bayut");
  await lead("Omar again", "OMAR@x.ae", "Bayut");
  const work = await mine();
  assert.equal(work.length, 1);
  assert.equal(work[0].leadName, "Omar");
  assert.equal(work[0].sequenceId, bayut.id, "the sequence for its source wins over the one for everyone");
  await lib.claimSequenceStep(ORG, bayut.id, first.id, 0);
  await lib.finishSequenceStep(ORG, bayut.id, first.id, 0, null);
  assert.equal((await mine()).length, 0, "the second enquiry never starts its own track");
  assert.ok(all.id);
});

test("unsubscribing stops every follow-up to that address from the business", db, async () => {
  await lib.saveSequence(ORG, null, { name: "Welcome", source: "all", active: true, steps: STEPS });
  const a = await lead("Lina", "lina@x.ae", "Website");
  await lead("Lina later", "Lina@x.ae", "Bayut");
  assert.equal(await lib.unsubscribeByToken(a.unsubscribe_token), true);
  assert.equal((await mine()).length, 0);
});

test("once a sequence has sent, its emails cannot be added or removed - only reworded or re-timed", db, async () => {
  const seq = await lib.saveSequence(ORG, null, { name: "Welcome", source: "all", active: true, steps: STEPS });
  const l = await lead("Rahul", "rahul2@x.ae", "Website");
  await lib.claimSequenceStep(ORG, seq.id, l.id, 0);
  assert.equal(await lib.saveSequence(ORG, seq.id, { name: "Welcome", source: "all", active: true, steps: STEPS.slice(0, 2) }), "steps_locked");
  const reworded = STEPS.map((x, i) => (i === 1 ? { ...x, subject: "Any questions?", delayDays: 3 } : x));
  const saved = await lib.saveSequence(ORG, seq.id, { name: "Welcome", source: "all", active: true, steps: reworded });
  assert.equal(saved.steps[1].subject, "Any questions?");
});

test("an address that left the business's campaign emails, or bounced, gets no follow-ups either (REM polish, 17 Dec 2026)", db, async () => {
  await lib.saveSequence(ORG, null, { name: "Welcome", source: "all", active: true, steps: STEPS });
  await lead("Omar", "omar@x.ae", "Website");
  await lead("Huda", "huda@x.ae", "Website");
  await lead("Rami", "rami@x.ae", "Website");
  await owner.query(`delete from contacts where organization_id = $1`, [ORG]);
  await owner.query(
    `insert into contacts (organization_id, wa_id, display_name, attributes, email_campaigns_opted_out_at, email_bounced_at)
     values ($1, '971500000201', 'Omar', '{"email":" OMAR@x.ae "}', now(), null),
            ($1, '971500000202', 'Huda', '{"email":"huda@x.ae"}', null, now()),
            ($1, '971500000203', 'Rami', '{"email":"rami@x.ae"}', null, null)`,
    [ORG]
  );
  try {
    assert.deepEqual((await mine()).map((w) => w.leadName), ["Rami"]);
  } finally {
    await owner.query(`delete from contacts where organization_id = $1`, [ORG]);
  }
});
