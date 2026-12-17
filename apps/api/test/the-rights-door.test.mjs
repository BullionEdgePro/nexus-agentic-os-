/**
 * REM's permission sets on the Leads routes (16 Dec 2026): what a member of
 * staff may do is read on each request. "Hand leads to others" opens
 * assigning a lead they can see; "Run lead settings" opens the lead forms,
 * follow-ups and the report email. Without them: 403, as before.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

const SFS = { id: "org-sfs", slug: "sfs-international", name: "SFS International", timezone: "Asia/Dubai" };
const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b2";
const LEAD = "00000000-0000-4000-8000-0000000000d1";
const calls = [];
let rights = { permissions: [], ledTeamMemberIds: [] };
let visible = true;
const nope = (name) => async () => { throw new Error(`${name} is not part of this test`); };

mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => (slug === SFS.slug ? SFS : null),
    staffAccess: async (org, emp) => (calls.push(["staffAccess", emp]), rights),
    leadVisible: async (org, viewer, id) => (calls.push(["leadVisible", viewer.team]), visible),
    assignLead: async (org, id, emp) => (calls.push(["assignLead", id, emp]), true),
    capturedLeads: async (org, viewer, opts) => (calls.push(["capturedLeads", viewer, opts]), []),
    remDashboard: async () => ({}),
    saveLeadGoals: async () => ({}),
    capturedLeadTotals: async (org, viewer, opts) => (calls.push(["capturedLeadTotals", viewer, opts]), { all: { count: 0, amountAed: 0 }, byStatus: {} }),
    listSequences: async () => [],
    leadForms: async () => [],
    reportSchedule: async () => ({ frequency: "off", recipients: [], lastSentAt: null, lastError: null }),
    createLeadForm: nope("createLeadForm"),
    deleteSequence: nope("deleteSequence"),
    leadReport: nope("leadReport"),
    markLeadContacted: nope("markLeadContacted"),
    saveSequence: nope("saveSequence"),
    setLeadStatus: nope("setLeadStatus"),
    setReportSchedule: nope("setReportSchedule"),
    takeLead: nope("takeLead"),
    updateLeadForm: nope("updateLeadForm"),
  },
});
mock.module(new URL("../src/services/lead-report-mail.ts", import.meta.url).href, { exports: { sendLeadReportNow: nope("sendLeadReportNow") } });

const { leadsRoute } = await import("../src/routes/leads.ts");
const STAFF = { sub: "s", role: "employee", employeeId: A, organizationId: SFS.id, organizationSlug: SFS.slug };
const send = (method, path, body) => {
  const app = new Hono();
  app.use("*", async (c, next) => (c.set("scope", STAFF), next()));
  app.route("/", leadsRoute);
  return app.request(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
};

beforeEach(() => {
  calls.length = 0;
  rights = { permissions: [], ledTeamMemberIds: [] };
  visible = true;
});

test("plain staff: no assigning, no lead settings; the list carries what they may do", async () => {
  assert.equal((await send("POST", `/sfs-international/captured-leads/${LEAD}/assign`, { employeeId: B })).status, 403);
  for (const path of ["/sfs-international/lead-sequences", "/sfs-international/lead-forms", "/sfs-international/lead-report-schedule"]) {
    assert.equal((await send("GET", path)).status, 403, path);
  }
  const list = await (await send("GET", "/sfs-international/captured-leads")).json();
  assert.deepEqual(list.rights, { assign: false, settings: false, team: false });
  assert.equal(list.admin, false);
});

test("a team leader's list covers the team", async () => {
  rights = { permissions: [], ledTeamMemberIds: [A, B] };
  const list = await (await send("GET", "/sfs-international/captured-leads")).json();
  assert.equal(list.rights.team, true);
  assert.deepEqual(calls.find((c) => c[0] === "capturedLeads")[1], { employeeId: A, seesAll: false, team: [B] });
});

test("'Hand leads to others' assigns a lead they can see, never one they cannot", async () => {
  rights = { permissions: ["assign_leads"], ledTeamMemberIds: [] };
  assert.equal((await send("POST", `/sfs-international/captured-leads/${LEAD}/assign`, { employeeId: B })).status, 200);
  assert.deepEqual(calls.find((c) => c[0] === "assignLead"), ["assignLead", LEAD, B]);
  visible = false;
  assert.equal((await send("POST", `/sfs-international/captured-leads/${LEAD}/assign`, { employeeId: B })).status, 404);
});

test("'Run lead settings' opens the follow-ups, forms and report email", async () => {
  rights = { permissions: ["manage_lead_settings"], ledTeamMemberIds: [] };
  for (const path of ["/sfs-international/lead-sequences", "/sfs-international/lead-forms", "/sfs-international/lead-report-schedule"]) {
    assert.equal((await send("GET", path)).status, 200, path);
  }
});

test("REM's Pool and Data leads: the list passes ?view= through, and anything else is the live list", async () => {
  rights = { permissions: [], ledTeamMemberIds: [] };
  for (const [asked, view] of [["pool", "pool"], ["data", "data"], ["", "live"], ["everything", "live"]]) {
    calls.length = 0;
    const res = await send("GET", `/sfs-international/captured-leads${asked ? `?view=${asked}` : ""}`);
    assert.equal(res.status, 200);
    assert.deepEqual(calls.find((c) => c[0] === "capturedLeads")[2], { view }, asked);
    assert.deepEqual(calls.find((c) => c[0] === "capturedLeadTotals")[2], { view }, asked);
  }
});
