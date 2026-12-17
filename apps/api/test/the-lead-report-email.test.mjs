/**
 * REM's scheduled email report (16 Dec 2026): an admin chooses Off, every
 * morning or every Monday and up to five addresses; at 8:00 business time the
 * lead report (statuses with AED, new and closed, agents) goes out from the
 * business mailbox. Pure half here; the database half below.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReportSchedule, reportDue, renderLeadReportEmail } from "@nexus/shared";

test("a schedule is off, daily or weekly, with one to five real addresses", () => {
  assert.deepEqual(parseReportSchedule({ frequency: "weekly", recipients: " Boss@SFS.ae, ops@sfs.ae " }), {
    ok: true,
    value: { frequency: "weekly", recipients: ["boss@sfs.ae", "ops@sfs.ae"] },
  });
  assert.deepEqual(parseReportSchedule({ frequency: "off", recipients: [] }), { ok: true, value: { frequency: "off", recipients: [] } });
  assert.deepEqual(parseReportSchedule({ frequency: "daily", recipients: ["a@b.ae", "a@b.ae"] }).value.recipients, ["a@b.ae"]);
  for (const bad of [
    { frequency: "hourly", recipients: ["a@b.ae"] },
    { frequency: "daily", recipients: [] },
    { frequency: "daily", recipients: ["not an email"] },
    { frequency: "daily", recipients: ["1@a.ae", "2@a.ae", "3@a.ae", "4@a.ae", "5@a.ae", "6@a.ae"] },
    null,
  ]) {
    assert.equal(parseReportSchedule(bad).ok, false, JSON.stringify(bad));
  }
});

// 16 Dec 2026 is a Wednesday; Dubai is UTC+4, so 8:00 there is 04:00 UTC.
const at = (iso) => new Date(iso);
test("daily goes at 8:00 business time, once; weekly only on Monday", () => {
  const daily = { frequency: "daily", lastSentAt: null };
  assert.equal(reportDue(daily, at("2026-12-16T04:10:00Z"), "Asia/Dubai"), true);
  assert.equal(reportDue(daily, at("2026-12-16T03:10:00Z"), "Asia/Dubai"), false);
  assert.equal(reportDue({ ...daily, lastSentAt: "2026-12-16T04:01:00Z" }, at("2026-12-16T04:40:00Z"), "Asia/Dubai"), false);
  assert.equal(reportDue({ ...daily, lastSentAt: "2026-12-15T04:01:00Z" }, at("2026-12-16T04:05:00Z"), "Asia/Dubai"), true);
  const weekly = { frequency: "weekly", lastSentAt: null };
  assert.equal(reportDue(weekly, at("2026-12-16T04:10:00Z"), "Asia/Dubai"), false);
  assert.equal(reportDue(weekly, at("2026-12-21T04:10:00Z"), "Asia/Dubai"), true);
  assert.equal(reportDue({ frequency: "off", lastSentAt: null }, at("2026-12-21T04:10:00Z"), "Asia/Dubai"), false);
});

const REPORT = {
  byStatus: [
    { status: "uncontacted", leads: 2, amountAed: 2900000, avgHours: 5 },
    { status: "negotiating", leads: 1, amountAed: 3100000, avgHours: 30 },
    { status: "sale_closed", leads: 1, amountAed: 1800000, avgHours: 50 },
    { status: "qualified", leads: 0, amountAed: 0, avgHours: null },
  ],
  days: [{ day: "2026-12-15", newLeads: 3, closed: 1 }, { day: "2026-12-16", newLeads: 1, closed: 0 }],
  agents: [{ id: "e1", name: "Aisha <Khan>", received: 4, passedOn: 1, closed: 1 }],
};

test("the email says the business, the period, totals with AED, each status and each agent — escaped", () => {
  const mail = renderLeadReportEmail(REPORT, { business: "SFS International", periodLabel: "last 7 days", leadsUrl: "https://nexus.example/deck/leads" });
  assert.equal(mail.subject, "SFS International leads report — last 7 days");
  assert.match(mail.text, /4 new leads, 1 sale closed/);
  assert.match(mail.text, /Un-contacted: 2 \(2.9M AED\)/);
  assert.doesNotMatch(mail.text, /Qualified/);
  assert.match(mail.html, /7.8M AED/);
  assert.match(mail.html, /Aisha &lt;Khan&gt;/);
  assert.doesNotMatch(mail.html, /<Khan>/);
  assert.match(mail.html, /href="https:\/\/nexus.example\/deck\/leads"/);
  assert.match(mail.html, /#052844/);
  assert.match(mail.html, /background:#C2410C/, "each status keeps its own colour");
});

// ---- the database half: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (128 applied) -----------

import { before, after } from "node:test";
const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const ORG = "12812812-0000-4000-8000-000000000001";
const OTHER = "12812812-0000-4000-8000-000000000002";
let owner;
let dbTurn;
let lib;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = any($1::uuid[])`, [[ORG, OTHER]]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'report-a', 'Report A', '912801', '812801', 'Asia/Dubai'), ($2, 'report-b', 'Report B', '912802', '812802', 'Asia/Dubai')`,
    [ORG, OTHER]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});
after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id = any($1::uuid[])`, [[ORG, OTHER]]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

test("a business with no schedule reads as off; a saved one reads back and is changed in place", db, async () => {
  assert.deepEqual(await lib.reportSchedule(ORG), { frequency: "off", recipients: [], lastSentAt: null, lastError: null });
  await lib.setReportSchedule(ORG, { frequency: "weekly", recipients: ["boss@sfs.ae"] });
  await lib.setReportSchedule(ORG, { frequency: "daily", recipients: ["boss@sfs.ae", "ops@sfs.ae"] });
  const got = await lib.reportSchedule(ORG);
  assert.equal(got.frequency, "daily");
  assert.deepEqual(got.recipients, ["boss@sfs.ae", "ops@sfs.ae"]);
  assert.equal((await lib.reportSchedule(OTHER)).frequency, "off");
});

test("the hourly job sees every business that sends, with its timezone; a send is recorded, a failure kept", db, async () => {
  await lib.setReportSchedule(ORG, { frequency: "daily", recipients: ["boss@sfs.ae"] });
  await lib.setReportSchedule(OTHER, { frequency: "off", recipients: [] });
  const on = (await lib.reportSchedulesOn()).filter((s) => s.organizationId === ORG || s.organizationId === OTHER);
  assert.equal(on.length, 1);
  assert.equal(on[0].timezone, "Asia/Dubai");
  assert.equal(on[0].name, "Report A");
  await lib.markReportSent(ORG, "No mailbox to send from");
  let got = await lib.reportSchedule(ORG);
  assert.equal(got.lastSentAt, null);
  assert.equal(got.lastError, "No mailbox to send from");
  await lib.markReportSent(ORG, null);
  got = await lib.reportSchedule(ORG);
  assert.ok(got.lastSentAt);
  assert.equal(got.lastError, null);
});

test("Send now before 8:00 does not skip the morning report, but the card shows it was sent", db, async () => {
  await lib.setReportSchedule(ORG, { frequency: "daily", recipients: ["boss@sfs.ae"] });
  await owner.query(`update lead_report_schedules set last_sent_at = null, last_manual_at = null where organization_id = $1`, [ORG]);
  await lib.markReportSent(ORG, null, { manual: true });
  const job = (await lib.reportSchedulesOn()).find((s) => s.organizationId === ORG);
  assert.equal(job.lastSentAt, null, "the hourly job still sees today's report as due");
  assert.ok((await lib.reportSchedule(ORG)).lastSentAt, "the admin's card says when it last went");
});

test("a switched-off business gets no report email", db, async () => {
  await lib.setReportSchedule(ORG, { frequency: "daily", recipients: ["boss@sfs.ae"] });
  await owner.query(`update organizations set is_active = false where id = $1`, [ORG]);
  try {
    assert.equal((await lib.reportSchedulesOn()).filter((s) => s.organizationId === ORG).length, 0);
  } finally {
    await owner.query(`update organizations set is_active = true where id = $1`, [ORG]);
  }
});
