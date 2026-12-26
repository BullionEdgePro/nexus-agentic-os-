/**
 * Off-plan projects' routes (16 Dec 2026): everyone in the business reads the
 * list; only the owner or a business admin adds, changes or deletes.
 * Staff of another business get nothing.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

const SFS = { id: "org-sfs", slug: "sfs-international", name: "SFS International" };
const P = "00000000-0000-4000-8000-0000000000f1";
const calls = [];
const project = { id: P, name: "Lagoon Views" };

mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => (slug === SFS.slug ? SFS : null),
    listOffPlan: async () => (calls.push(["list"]), [project]),
    saveOffPlan: async (org, id, fields) => (calls.push(["save", id, fields.name]), fields.name === "Taken" ? "taken" : !fields.plan ? "needs_plan" : { ...project, ...fields, id: id ?? P }),
    loadOffPlanRows: async (org, rows) => (calls.push(["load", rows.map((r) => r.value.name)]), { added: rows.length, updated: 0, problems: [] }),
    setOffPlanOnWebsite: async (org, id, on) => (calls.push(["website", id, on]), { ...project, onWebsite: on }),
    deleteOffPlan: async (org, id) => (calls.push(["delete", id]), true),
  },
});
const { offPlanRoute } = await import("../src/routes/offplan.ts");

const STAFF = { sub: "s", role: "employee", employeeId: "e1", organizationId: SFS.id, organizationSlug: SFS.slug };
const ADMIN = { ...STAFF, businessAdmin: true };
const ELSEWHERE = { ...STAFF, organizationId: "org-other", organizationSlug: "zipicka" };
const OWNER = { sub: "o", role: "operator" };
const send = (scope, method, path, body) => {
  const app = new Hono();
  app.use("*", async (c, next) => (c.set("scope", scope), next()));
  app.route("/", offPlanRoute);
  return app.request(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
};
const plan = { booking: 10, construction: 50, handover: 0, postHandover: 40, postHandoverMonths: 24 };
const fields = { name: "Lagoon Views", developer: "Damac", area: "Damac Lagoons", handover: "2028-Q2", startingPriceAed: 1250000, bedrooms: "1-3", status: "selling", plan, brochureUrl: null, notes: null };

beforeEach(() => (calls.length = 0));

test("staff read their own business's projects, with whether they may change them", async () => {
  const res = await send(STAFF, "GET", "/sfs-international/offplan-projects");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { projects: [project], canEdit: false });
  assert.equal((await send(ELSEWHERE, "GET", "/sfs-international/offplan-projects")).status, 403);
  assert.equal((await send(OWNER, "GET", "/nope/offplan-projects")).status, 404);
  assert.equal((await (await send(ADMIN, "GET", "/sfs-international/offplan-projects")).json()).canEdit, true);
});

test("only an admin adds, changes or deletes; bad input is a 400 that says why", async () => {
  assert.equal((await send(STAFF, "POST", "/sfs-international/offplan-projects", fields)).status, 403);
  assert.equal((await send(STAFF, "DELETE", `/sfs-international/offplan-projects/${P}`)).status, 403);
  assert.equal((await send(ADMIN, "POST", "/sfs-international/offplan-projects", fields)).status, 201);
  assert.equal((await send(OWNER, "PUT", `/sfs-international/offplan-projects/${P}`, fields)).status, 200);
  const bad = await send(ADMIN, "POST", "/sfs-international/offplan-projects", { ...fields, plan: { ...plan, booking: 30 } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /100%/);
  assert.equal((await send(ADMIN, "POST", "/sfs-international/offplan-projects", { ...fields, name: "Taken" })).status, 409);
  assert.equal((await send(ADMIN, "PUT", "/sfs-international/offplan-projects/not-an-id", fields)).status, 404);
  assert.equal((await send(ADMIN, "DELETE", `/sfs-international/offplan-projects/${P}`)).status, 200);
  assert.deepEqual(calls.filter((c) => c[0] !== "list").map((c) => c[0]), ["save", "save", "save", "delete"]);
});

test("deleting with an id that is not one is a 404, and never reaches the database (audit 19 Dec 2026)", async () => {
  const res = await send(ADMIN, "DELETE", "/sfs-international/offplan-projects/not-an-id");
  assert.equal(res.status, 404);
  assert.deepEqual(calls.filter((c) => c[0] === "delete"), []);
});

test("many projects at once: an admin only, up to 1,000, and each row left out says why (26 Dec 2026)", async () => {
  const path = "/sfs-international/offplan-projects/import";
  assert.equal((await send(STAFF, "POST", path, { rows: [{ name: "A" }] })).status, 403);
  assert.equal((await send(ADMIN, "POST", path, { rows: [] })).status, 400);
  assert.equal((await send(ADMIN, "POST", path, {})).status, 400);
  assert.equal((await send(ADMIN, "POST", path, { rows: Array.from({ length: 1001 }, (_, i) => ({ name: `P${i}` })) })).status, 400);
  assert.deepEqual(calls, []);
  const res = await send(ADMIN, "POST", path, { rows: [{ line: 2, name: "A" }, { line: 3, name: "" }, { line: 4, name: "a" }] });
  assert.equal(res.status, 200);
  const got = await res.json();
  assert.deepEqual([got.added, got.updated, got.skipped], [1, 0, 2]);
  assert.deepEqual(got.problems.map((p) => p.line), [3, 4]);
  assert.deepEqual(calls, [["load", ["A"]]]);
});

test("the website switch: an admin only, on or off (26 Dec 2026)", async () => {
  const path = `/sfs-international/offplan-projects/${P}/website`;
  assert.equal((await send(STAFF, "PUT", path, { on: false })).status, 403);
  assert.equal((await send(ADMIN, "PUT", path, { on: "no" })).status, 400);
  assert.equal((await send(ADMIN, "PUT", "/sfs-international/offplan-projects/not-an-id/website", { on: true })).status, 404);
  assert.equal((await send(ADMIN, "PUT", path, { on: false })).status, 200);
  assert.deepEqual(calls, [["website", P, false]]);
});

test("a project added by hand needs its payment plan (26 Dec 2026)", async () => {
  const { plan: _plan, ...bare } = fields;
  assert.equal((await send(ADMIN, "POST", "/sfs-international/offplan-projects", bare)).status, 400);
  const changed = await send(ADMIN, "PUT", `/sfs-international/offplan-projects/${P}`, { ...fields, plan: null });
  assert.equal(changed.status, 400);
  assert.match((await changed.json()).error, /payment plan/);
});
