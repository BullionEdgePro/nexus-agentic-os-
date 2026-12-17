/**
 * Workspace's "what ran" log for an admin on "All businesses" (17 Dec 2026
 * QA of the REM side menu): the page asks for the runs without a business,
 * and the server answered 404 "Choose which business this rule belongs to",
 * so every admin saw "could not be read just now". The rules list beside it
 * already reads every business; the run log now does the same.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

const SFS = { id: "org-sfs", slug: "sfs-international", name: "SFS International" };
const asked = [];
const nope = (name) => async () => { throw new Error(`${name} is not part of this test`); };

mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => (slug === SFS.slug ? SFS : null),
    listAutomationRuns: async (organizationId) => (asked.push(organizationId), [{ id: "r1" }]),
    listAutomations: async () => [],
    createAutomation: nope("createAutomation"),
    deleteAutomation: nope("deleteAutomation"),
    setAutomationActive: nope("setAutomationActive"),
    AUTOMATION_TRIGGERS: {},
  },
});

const { automationsRoute } = await import("../src/routes/automations.ts");
const get = (scope, path) => {
  const app = new Hono();
  app.use("*", async (c, next) => (c.set("scope", scope), next()));
  app.route("/", automationsRoute);
  return app.request(path);
};
const ADMIN = { sub: "a", role: "operator" };
const STAFF = { sub: "s", role: "employee", employeeId: "e", organizationId: SFS.id, organizationSlug: SFS.slug };

beforeEach(() => (asked.length = 0));

test("an admin on All businesses reads every business's runs", async () => {
  const r = await get(ADMIN, "/runs");
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { runs: [{ id: "r1" }] });
  assert.deepEqual(asked, [null]);
});

test("an admin who picked a business reads that business's runs; an unknown one is still 404", async () => {
  assert.equal((await get(ADMIN, "/runs?business=sfs-international")).status, 200);
  assert.deepEqual(asked, [SFS.id]);
  assert.equal((await get(ADMIN, "/runs?business=nope")).status, 404);
});

test("staff still cannot read the run log", async () => {
  assert.equal((await get(STAFF, "/runs")).status, 403);
  assert.deepEqual(asked, []);
});
