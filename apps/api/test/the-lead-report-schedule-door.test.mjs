/**
 * REM's scheduled email report (16 Dec 2026): only an admin reads or changes
 * the schedule or presses Send now; a bad schedule is refused before anything
 * is saved; Send now that cannot send says why (409), never a silent 200.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

const SFS = { id: "org-sfs", slug: "sfs-international", name: "SFS International", timezone: "Asia/Dubai" };
const calls = [];
let sendResult = { sentTo: ["boss@sfs.ae"] };
const nope = (name) => async () => { throw new Error(`${name} is not part of this test`); };

mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => (slug === SFS.slug ? SFS : null),
    reportSchedule: async (org) => (calls.push(["reportSchedule", org]), { frequency: "weekly", recipients: ["boss@sfs.ae"], lastSentAt: null, lastError: null }),
    setReportSchedule: async (...args) => void calls.push(["setReportSchedule", ...args]),
    assignLead: nope("assignLead"),
    capturedLeads: nope("capturedLeads"),
    remDashboard: async () => ({}),
    saveLeadGoals: async () => ({}),
    capturedLeadTotals: nope("capturedLeadTotals"),
    createLeadForm: nope("createLeadForm"),
    leadForms: nope("leadForms"),
    leadReport: nope("leadReport"),
    markLeadContacted: nope("markLeadContacted"),
    setLeadStatus: nope("setLeadStatus"),
    takeLead: nope("takeLead"),
    updateLeadForm: nope("updateLeadForm"),
    staffAccess: async () => ({ permissions: [], ledTeamMemberIds: [] }),
    leadVisible: nope("leadVisible"),
    deleteSequence: nope("deleteSequence"),
    listSequences: nope("listSequences"),
    saveSequence: nope("saveSequence"),
  },
});
mock.module(new URL("../src/services/lead-report-mail.ts", import.meta.url).href, {
  exports: { sendLeadReportNow: async (org) => (calls.push(["sendLeadReportNow", org.id]), sendResult) },
});

const { leadsRoute } = await import("../src/routes/leads.ts");
const STAFF = { sub: "s", role: "employee", employeeId: "emp-aisha", organizationId: SFS.id, organizationSlug: SFS.slug };
const OPERATOR = { sub: "o", role: "operator", adminId: "admin-1" };
const send = (scope, method, path, body) => {
  const app = new Hono();
  app.use("*", async (c, next) => (c.set("scope", scope), next()));
  app.route("/", leadsRoute);
  return app.request(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
};
const PATH = "/sfs-international/lead-report-schedule";

beforeEach(() => {
  calls.length = 0;
  sendResult = { sentTo: ["boss@sfs.ae"] };
});

test("staff can neither read, change nor send the report", async () => {
  for (const [method, path, body] of [["GET", PATH], ["PUT", PATH, { frequency: "daily", recipients: ["a@b.ae"] }], ["POST", `${PATH}/send-now`]]) {
    assert.equal((await send(STAFF, method, path, body)).status, 403, `${method} ${path}`);
  }
  assert.equal(calls.length, 0);
});

test("an admin saves a checked schedule and reads it back", async () => {
  const res = await send(OPERATOR, "PUT", PATH, { frequency: "weekly", recipients: "Boss@SFS.ae" });
  assert.equal(res.status, 200);
  assert.deepEqual(calls[0], ["setReportSchedule", SFS.id, { frequency: "weekly", recipients: ["boss@sfs.ae"] }]);
  assert.equal((await res.json()).schedule.frequency, "weekly");
});

test("a bad schedule is refused before anything is saved", async () => {
  for (const body of [{ frequency: "hourly", recipients: ["a@b.ae"] }, { frequency: "daily", recipients: [] }, { frequency: "daily", recipients: ["nope"] }]) {
    assert.equal((await send(OPERATOR, "PUT", PATH, body)).status, 400, JSON.stringify(body));
  }
  assert.equal(calls.some(([n]) => n === "setReportSchedule"), false);
});

test("Send now answers who got it, or 409 with the reason", async () => {
  let res = await send(OPERATOR, "POST", `${PATH}/send-now`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { sentTo: ["boss@sfs.ae"] });
  sendResult = { error: "This business has no mailbox connected to send from. Connect one in Channels." };
  res = await send(OPERATOR, "POST", `${PATH}/send-now`);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /no mailbox/);
});
