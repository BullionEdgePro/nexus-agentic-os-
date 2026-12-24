/**
 * Who may open a business's AI team page (24 Dec 2026): an admin account and
 * nobody else. The owner: "it only show for admin account". So a business's own
 * admin (migration 119), who is staff, is refused like the rest.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

const JP = { id: "org-jp", slug: "juris-prime", name: "Juris Prime" };
let asked = [];
let counts = null;
mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => (slug === JP.slug ? JP : null),
    aiTeamCounts: async (org) => (asked.push(org), counts),
  },
});
mock.module("@nexus/shared", { exports: { buildAiTeam: (c) => ({ built: c }) } });
const { aiTeamRoute } = await import("../src/routes/ai-team.ts");

const send = (scope, path = "/juris-prime/ai-team") => {
  const app = new Hono();
  app.use("*", async (c, next) => (c.set("scope", scope), next()));
  app.route("/", aiTeamRoute);
  return app.request(path);
};
const admin = { sub: "a", role: "operator" };
const staff = { sub: "s", role: "employee", employeeId: "e1", organizationId: JP.id, organizationSlug: JP.slug };

beforeEach(() => {
  asked = [];
  counts = { slug: "juris-prime" };
});

test("an admin account reads it, fresh every time", async () => {
  const res = await send(admin);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { team: { built: { slug: "juris-prime" } } });
  assert.deepEqual(asked, [JP.id], "only the business in the address is read");
});

test("staff, a business's own admin, and nobody at all are refused before anything is read", async () => {
  for (const scope of [staff, { ...staff, businessAdmin: true }, undefined]) {
    const res = await send(scope);
    assert.equal(res.status, 403);
    assert.match((await res.json()).error, /admin/);
  }
  assert.deepEqual(asked, []);
});

test("an unknown business is 404", async () => {
  assert.equal((await send(admin, "/nope/ai-team")).status, 404);
  counts = null;
  assert.equal((await send(admin)).status, 404);
});
