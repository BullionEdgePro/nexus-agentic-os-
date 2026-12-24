/**
 * REM's scheduled email report (16 Dec 2026): the hourly job sends the lead
 * report to each address of every business it is due for, from the business
 * mailbox, and records the send — or why it could not go, so it tries again.
 * The database and the mailbox are stand-ins here: nothing is really sent.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

const sent = [];
const marked = [];
let schedules = [];
let mailbox = { address: "office@sfs.ae", provider: "imap", employeeId: null };
let failFor = null;
const REPORT = { byStatus: [{ status: "uncontacted", leads: 2, amountAed: 2900000, avgHours: 4 }], days: [{ day: "2026-12-16", newLeads: 2, closed: 0 }], agents: [] };

mock.module("@nexus/db", {
  exports: {
    reportSchedulesOn: async () => schedules,
    markReportSent: async (org, error, how) => void marked.push(how ? [org, error, how] : [org, error]),
    leadReport: async (org, viewer, days) => {
      assert.deepEqual(viewer, { employeeId: null, seesAll: true });
      assert.equal(days, 7);
      return REPORT;
    },
    reportSchedule: async () => ({ frequency: "weekly", recipients: ["boss@sfs.ae"], lastSentAt: null, lastError: null }),
  },
});
mock.module(new URL("../src/services/campaign-mailbox.ts", import.meta.url).href, {
  exports: {
    OWN_REPORT: { "X-Nexus-Mail": "report" },
    resolveCampaignMailbox: async (org, employeeId) => {
      assert.equal(employeeId, null, "a business report leaves from the business mailbox, never a person's");
      return mailbox;
    },
    sendFromMailbox: async (org, box, message) => {
      // Marked as Nexus's own, so the mailbox reader never files it as a customer's chat.
      assert.equal(message.headers?.["X-Nexus-Mail"], "report");
      if (failFor === message.to) throw new Error("550 mailbox unavailable");
      sent.push([org, box.address, message.to, message.subject]);
      return "id-1";
    },
  },
});

const { runLeadReportCycle, sendLeadReportNow } = await import("../src/services/lead-report-mail.ts");

const SFS = { organizationId: "org-sfs", slug: "sfs-international", name: "SFS International", timezone: "Asia/Dubai", frequency: "daily", recipients: ["boss@sfs.ae", "ops@sfs.ae"], lastSentAt: null };
const MORNING = new Date("2026-12-16T04:10:00Z"); // 8:10 in Dubai, a Wednesday

beforeEach(() => {
  sent.length = 0;
  marked.length = 0;
  schedules = [];
  mailbox = { address: "office@sfs.ae", provider: "imap", employeeId: null };
  failFor = null;
});

test("at 8:00 business time each address gets the report, once, and the send is recorded", async () => {
  schedules = [SFS, { ...SFS, organizationId: "org-weekly", frequency: "weekly" }];
  await runLeadReportCycle(MORNING);
  assert.deepEqual(sent.map((s) => s[2]), ["boss@sfs.ae", "ops@sfs.ae"]);
  assert.equal(sent[0][1], "office@sfs.ae");
  assert.equal(sent[0][3], "SFS International leads report — last 7 days");
  assert.deepEqual(marked, [["org-sfs", null]]);
});

test("before 8:00, or already sent today, nothing goes", async () => {
  schedules = [SFS, { ...SFS, organizationId: "org-done", lastSentAt: "2026-12-16T04:01:00Z" }];
  await runLeadReportCycle(new Date("2026-12-16T03:30:00Z"));
  await runLeadReportCycle(new Date("2026-12-16T04:30:00Z"));
  assert.deepEqual([...new Set(sent.map((s) => s[0]))], ["org-sfs"]);
});

test("with no business mailbox nothing is sent and the reason is kept", async () => {
  schedules = [SFS];
  mailbox = { error: "This business has no mailbox connected to send from. Connect one in Channels." };
  await runLeadReportCycle(MORNING);
  assert.equal(sent.length, 0);
  assert.deepEqual(marked, [["org-sfs", "This business has no mailbox connected to send from. Connect one in Channels."]]);
});

test("one address refused: the others still get it, and the failure is named", async () => {
  schedules = [SFS];
  failFor = "boss@sfs.ae";
  await runLeadReportCycle(MORNING);
  assert.deepEqual(sent.map((s) => s[2]), ["ops@sfs.ae"]);
  assert.equal(marked[0][1], null, "it counts as sent today, so nobody gets it twice");
  assert.match(marked[1][1], /boss@sfs\.ae: 550 mailbox unavailable/);
});

test("Send now sends the saved schedule's addresses straight away and says to whom", async () => {
  const result = await sendLeadReportNow({ id: "org-sfs", name: "SFS International", slug: "sfs-international" });
  assert.deepEqual(result, { sentTo: ["boss@sfs.ae"] });
  assert.deepEqual(marked, [["org-sfs", null, { manual: true }]], "a manual send is recorded apart from the 8:00 one (REM polish, 17 Dec 2026)");
});

import { readFileSync } from "node:fs";
test("the hourly job is watched like every other: a heartbeat, a stall time, a health row and a worker", async () => {
  const { SCHEDULED_JOBS, JOB_STALE_AFTER_SECONDS } = await import("@nexus/shared");
  assert.ok(SCHEDULED_JOBS.includes("lead-report-email"));
  assert.equal(JOB_STALE_AFTER_SECONDS["lead-report-email"], 3 * 3600);
  const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
  assert.match(read("../src/queue/lead-report-queue.ts"), /pattern: "0 \* \* \* \*"/);
  assert.match(read("../src/queue/lead-report-processor.ts"), /withJobHeartbeat\("lead-report-email"/);
  assert.match(read("../src/queue/queue-health.ts"), /LEAD_REPORT_QUEUE,/);
  const worker = read("../src/worker.ts");
  assert.match(worker, /new Worker\(LEAD_REPORT_QUEUE, processLeadReportJob/);
  assert.match(worker, /scheduleLeadReportEmails\(\)/);
  assert.match(worker, /leadReportWorker\.close\(\)/);
});
