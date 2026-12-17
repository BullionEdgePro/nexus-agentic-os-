/**
 * REM's dashboard door (17 Dec 2026): everyone signed in to the business gets
 * their own dashboard, scoped like Leads; the period is 7, 30 or 90 days; only
 * those who run lead settings may change the monthly goals.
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
    capturedLeads: async (org, viewer) => (calls.push(["capturedLeads", viewer]), []),
    remDashboard: async (org, viewer, days) => (calls.push(["remDashboard", viewer, days]), { days, scope: "mine" }),
    leadGoals: async () => ({ newLeads: null, closedLeads: null, dealValueAed: null }),
    saveLeadGoals: async (org, goals) => (calls.push(["saveLeadGoals", goals]), goals),
    capturedLeadTotals: async () => ({ all: { count: 0, amountAed: 0 }, byStatus: {} }),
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
});

test("staff get their own dashboard; the period is 7, 30 or 90 days, else 30", async () => {
  const r = await send("GET", "/sfs-international/dashboard?days=7");
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.deepEqual(body.dashboard, { days: 7, scope: "mine" });
  assert.equal(body.canSetGoals, false, "plain staff cannot change the goals");
  assert.deepEqual(calls.find((c) => c[0] === "remDashboard"), ["remDashboard", { employeeId: A, seesAll: false, team: [] }, 7]);
  calls.length = 0;
  await send("GET", "/sfs-international/dashboard?days=365");
  assert.equal(calls.find((c) => c[0] === "remDashboard")[2], 30);
});

test("a team leader's dashboard covers the team", async () => {
  rights = { permissions: [], ledTeamMemberIds: [A, B] };
  await send("GET", "/sfs-international/dashboard");
  assert.deepEqual(calls.find((c) => c[0] === "remDashboard")[1], { employeeId: A, seesAll: false, team: [B] });
});

test("goals: plain staff are refused; 'Run lead settings' saves checked goals", async () => {
  assert.equal((await send("PUT", "/sfs-international/lead-goals", { newLeads: 10 })).status, 403);
  rights = { permissions: ["manage_lead_settings"], ledTeamMemberIds: [] };
  assert.equal((await (await send("GET", "/sfs-international/dashboard")).json()).canSetGoals, true);
  assert.equal((await send("PUT", "/sfs-international/lead-goals", { newLeads: -3 })).status, 400);
  const ok = await send("PUT", "/sfs-international/lead-goals", { newLeads: "40", closedLeads: 3, dealValueAed: "" });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).goals, { newLeads: 40, closedLeads: 3, dealValueAed: null });
});

test("an unknown business is 404", async () => {
  assert.equal((await send("GET", "/nope/dashboard")).status, 404);
});
