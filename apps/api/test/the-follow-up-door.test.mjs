/**
 * REM's email follow-up sequences (16 Dec 2026): only an admin lists, writes or
 * deletes a business's sequences; a bad one is refused before anything is
 * saved; an unknown one is a 404.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

const SFS = { id: "org-sfs", slug: "sfs-international", name: "SFS International", timezone: "Asia/Dubai" };
const calls = [];
const nope = (name) => async () => { throw new Error(`${name} is not part of this test`); };
const ID = "00000000-0000-4000-8000-0000000000a1";
const MISSING = "00000000-0000-4000-8000-0000000000ff";
const LOCKED = "00000000-0000-4000-8000-0000000000ee";
const SEQ = { id: ID, name: "Welcome", source: "all", active: true, steps: [{ delayDays: 0, subject: "Hi", body: "Thanks" }], activeSince: "2026-12-16T00:00:00Z", sent: 0, failed: 0 };

mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => (slug === SFS.slug ? SFS : null),
    listSequences: async (org) => (calls.push(["listSequences", org]), [SEQ]),
    saveSequence: async (org, id, fields) => (calls.push(["saveSequence", org, id, fields.name]), id === MISSING ? null : id === LOCKED ? "steps_locked" : { ...SEQ, ...fields, id: id ?? "seq-new" }),
    deleteSequence: async (org, id) => (calls.push(["deleteSequence", org, id]), id !== MISSING),
    reportSchedule: nope("reportSchedule"),
    setReportSchedule: nope("setReportSchedule"),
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
  },
});
mock.module(new URL("../src/services/lead-report-mail.ts", import.meta.url).href, {
  exports: { sendLeadReportNow: nope("sendLeadReportNow") },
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
const PATH = "/sfs-international/lead-sequences";
const GOOD = { name: "Welcome", source: "bayut", active: true, steps: [{ delayDays: 0, subject: "Hi {name}", body: "Thanks" }] };

beforeEach(() => {
  calls.length = 0;
});

test("staff can neither list, write nor delete follow-ups", async () => {
  for (const [method, path, body] of [["GET", PATH], ["POST", PATH, GOOD], ["PUT", `${PATH}/${ID}`, GOOD], ["DELETE", `${PATH}/${ID}`]]) {
    assert.equal((await send(STAFF, method, path, body)).status, 403, `${method} ${path}`);
  }
  assert.equal(calls.length, 0);
});

test("an admin lists, adds and changes a checked sequence", async () => {
  assert.deepEqual((await (await send(OPERATOR, "GET", PATH)).json()).sequences, [SEQ]);
  const added = await send(OPERATOR, "POST", PATH, GOOD);
  assert.equal(added.status, 201);
  assert.equal((await added.json()).sequence.id, "seq-new");
  assert.equal((await send(OPERATOR, "PUT", `${PATH}/${ID}`, { ...GOOD, name: "Renamed" })).status, 200);
  assert.deepEqual(calls.filter((c) => c[0] === "saveSequence"), [["saveSequence", SFS.id, null, "Welcome"], ["saveSequence", SFS.id, ID, "Renamed"]]);
});

test("a bad sequence is refused before saving; an unknown one is a 404", async () => {
  const bad = await send(OPERATOR, "POST", PATH, { ...GOOD, steps: [] });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /1 to 5 emails/);
  assert.equal((await send(OPERATOR, "PUT", `${PATH}/${MISSING}`, GOOD)).status, 404);
  assert.equal((await send(OPERATOR, "DELETE", `${PATH}/${MISSING}`)).status, 404);
  assert.equal((await send(OPERATOR, "DELETE", `${PATH}/${ID}`)).status, 200);
  assert.equal((await send(OPERATOR, "PUT", `${PATH}/not-an-id`, GOOD)).status, 404);
  assert.equal(calls.filter((c) => c[0] === "saveSequence").length, 1, "only the well-formed unknown id reached the database");
});

test("a sequence that has sent cannot gain or lose emails: the admin is told why, nothing breaks", async () => {
  const res = await send(OPERATOR, "PUT", `${PATH}/${LOCKED}`, GOOD);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /already sent/);
});
