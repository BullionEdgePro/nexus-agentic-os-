/**
 * REM's teams and permission sets (16 Dec 2026): only an admin lists, writes
 * or deletes teams and permission sets or gives one to staff; bad input is
 * refused before saving; a clash or another business's staff says why.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

const SFS = { id: "org-sfs", slug: "sfs-international", name: "SFS International" };
const calls = [];
const A = "00000000-0000-4000-8000-0000000000a1";
const T = "00000000-0000-4000-8000-0000000000c1";
let saveTeamResult = { id: T, name: "Marina", leaderId: A, memberIds: [A] };

mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => (slug === SFS.slug ? SFS : null),
    listTeams: async () => (calls.push(["listTeams"]), []),
    saveTeam: async (org, id, fields) => (calls.push(["saveTeam", id, fields.name]), saveTeamResult),
    deleteTeam: async (org, id) => (calls.push(["deleteTeam", id]), id === T),
    listPermissionSets: async () => (calls.push(["listPermissionSets"]), []),
    savePermissionSet: async (org, id, fields) => (calls.push(["savePermissionSet", id, fields.permissions]), { id: T, ...fields, staffIds: [] }),
    deletePermissionSet: async (org, id) => (calls.push(["deletePermissionSet", id]), true),
    setStaffPermissionSet: async (org, emp, set) => (calls.push(["setStaffPermissionSet", emp, set]), emp === A),
  },
});

const { staffAccessRoute } = await import("../src/routes/staff-access.ts");
const STAFF = { sub: "s", role: "employee", employeeId: A, organizationId: SFS.id, organizationSlug: SFS.slug };
const BIZ_ADMIN = { ...STAFF, businessAdmin: true };
const OPERATOR = { sub: "o", role: "operator", adminId: "admin-1" };
const send = (scope, method, path, body) => {
  const app = new Hono();
  app.use("*", async (c, next) => (c.set("scope", scope), next()));
  app.route("/", staffAccessRoute);
  return app.request(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
};
const TEAM = { name: "Marina", leaderId: A, memberIds: [A] };

beforeEach(() => {
  calls.length = 0;
  saveTeamResult = { id: T, ...TEAM };
});

test("staff can neither see nor change teams or permission sets", async () => {
  for (const [method, path, body] of [
    ["GET", "/sfs-international/staff-teams"],
    ["POST", "/sfs-international/staff-teams", TEAM],
    ["DELETE", `/sfs-international/staff-teams/${T}`],
    ["GET", "/sfs-international/permission-sets"],
    ["POST", "/sfs-international/permission-sets", { name: "X", permissions: [] }],
    ["PUT", `/sfs-international/staff/${A}/permission-set`, { setId: null }],
  ]) {
    assert.equal((await send(STAFF, method, path, body)).status, 403, `${method} ${path}`);
  }
  assert.equal(calls.length, 0);
});

test("a business admin and the owner can both manage them", async () => {
  assert.equal((await send(BIZ_ADMIN, "GET", "/sfs-international/staff-teams")).status, 200);
  assert.equal((await send(OPERATOR, "POST", "/sfs-international/staff-teams", TEAM)).status, 201);
  assert.equal((await send(OPERATOR, "PUT", `/sfs-international/staff-teams/${T}`, TEAM)).status, 200);
  assert.equal((await send(OPERATOR, "POST", "/sfs-international/permission-sets", { name: "Manager", permissions: ["see_all_leads"] })).status, 201);
  assert.equal((await send(OPERATOR, "PUT", `/sfs-international/staff/${A}/permission-set`, { setId: T })).status, 200);
});

test("bad input is refused before saving; clashes and strangers say why", async () => {
  assert.equal((await send(OPERATOR, "POST", "/sfs-international/staff-teams", { name: "", memberIds: [] })).status, 400);
  assert.equal((await send(OPERATOR, "POST", "/sfs-international/permission-sets", { name: "X", permissions: ["delete_all"] })).status, 400);
  assert.equal(calls.filter((c) => c[0].startsWith("save")).length, 0);
  saveTeamResult = "taken";
  const taken = await send(OPERATOR, "POST", "/sfs-international/staff-teams", TEAM);
  assert.equal(taken.status, 409);
  assert.match((await taken.json()).error, /already/);
  saveTeamResult = "not-staff";
  assert.equal((await send(OPERATOR, "POST", "/sfs-international/staff-teams", TEAM)).status, 400);
  assert.equal((await send(OPERATOR, "PUT", `/sfs-international/staff/${"00000000-0000-4000-8000-0000000000ff"}/permission-set`, { setId: null })).status, 404);
  assert.equal((await send(OPERATOR, "DELETE", "/sfs-international/staff-teams/not-an-id")).status, 404);
  assert.equal((await send(OPERATOR, "GET", "/nobody/staff-teams")).status, 404);
});
