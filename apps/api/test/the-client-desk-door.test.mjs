// The client desk's door (1 Dec 2026): /api/organizations/:slug/desk, behind the
// tenant guard. Admins edit services, staff work files, "View as staff" looks only.
// Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Hono } from "hono";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const INDEX = readFileSync(join(root, "apps", "api", "src", "index.ts"), "utf8");

const JPL = { id: "org-jpl", slug: "juris-prime-legal", name: "JurisPrime Legal", timezone: "Asia/Dubai" };
const SFS = { id: "org-sfs", slug: "sfs-international", name: "SFS International", timezone: "Asia/Dubai" };
const ABR = { id: "org-abr", slug: "abr", name: "ABR Advocates", timezone: "Asia/Dubai" };

const calls = [];
let answers = {};
const stub = (name) => async (...args) => {
  calls.push([name, args]);
  const a = answers[name];
  if (a instanceof Error) throw a;
  return a;
};

mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => ({ [JPL.slug]: JPL, [SFS.slug]: SFS, [ABR.slug]: ABR })[slug] ?? null,
    getDesk: stub("getDesk"),
    listServices: stub("listServices"),
    createService: stub("createService"),
    updateService: stub("updateService"),
    filesForContact: stub("filesForContact"),
    openFile: stub("openFile"),
    updateFile: stub("updateFile"),
    moveFile: stub("moveFile"),
    closeFile: stub("closeFile"),
    reopenFile: stub("reopenFile"),
    fileHistory: stub("fileHistory"),
    deskDashboard: stub("deskDashboard"),
    deskConflicts: stub("deskConflicts"),
    // Who pressed Tell the client (lib/actor.ts).
    findEmployeeById: async () => ({ fullName: "Staff One" }),
    findAdminById: async () => ({ fullName: "Admin One" }),
    isolated: (fn) => fn(),
  },
});

// Tell the client (22 Dec 2026): the send itself is tested against the database.
mock.module(new URL("../src/lib/tell-client.ts", import.meta.url), {
  exports: { tellClient: stub("tellClient") },
});

// The AI desk manager's run after a person's edit (23 Dec 2026): tested against the database
// in juris-ai-desk-queue.test.mjs.
mock.module(new URL("../src/services/ai-desk-triggers.ts", import.meta.url), {
  exports: { aiDeskAfterStaffEdit: async () => {} },
});

const { clientDeskRoute } = await import("../src/routes/client-desk.ts");

const STAFF = { sub: "s", role: "employee", employeeId: "emp-1", organizationId: JPL.id, organizationSlug: JPL.slug };
const ADMIN = { sub: "o", role: "operator", adminId: "admin-1" };
const PREVIEW = { sub: "o", role: "employee", organizationId: JPL.id, organizationSlug: JPL.slug };

function as(scope) {
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("scope", scope);
    await next();
  });
  app.route("/", clientDeskRoute);
  return app;
}
const send = (scope, method, path, body) =>
  as(scope).request(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const D = "/juris-prime-legal/desk";

beforeEach(() => {
  calls.length = 0;
  answers = {};
});

test("the door sits behind the tenant guard, under /api/organizations/:slug", () => {
  assert.match(INDEX, /app\.route\("\/api\/organizations", clientDeskRoute\)/);
  assert.ok(INDEX.indexOf('app.use("/api/organizations/:slug/*", requireTenantScope)') < INDEX.indexOf("clientDeskRoute)"));
});

test("a business without a desk has none", async () => {
  const res = await send(STAFF, "GET", "/sfs-international/desk");
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "This business has no desk." });
  assert.equal(calls.length, 0);
});

test("staff and admins read the desk", async () => {
  answers.getDesk = { lanes: [] };
  assert.equal((await send(STAFF, "GET", D)).status, 200);
  assert.deepEqual(calls[0][1][0], { organizationId: "org-jpl", slug: "juris-prime-legal", timezone: "Asia/Dubai" });
  assert.equal((await send(PREVIEW, "GET", D)).status, 200);
  answers.listServices = [];
  assert.equal((await send(ADMIN, "GET", `${D}/services`)).status, 200);
});

test("only an admin edits services", async () => {
  for (const [m, p] of [["POST", `${D}/services`], ["PATCH", `${D}/services/s1`], ["POST", `${D}/files/f1/reopen`]]) {
    const res = await send(STAFF, m, p, { lane: "legal", name: "X" });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: "Only an admin can do this." });
  }
  assert.equal(calls.length, 0);
});

test("a service: 201 on create, 422 on refusal, 400 on a bad body", async () => {
  answers.createService = { id: "s1" };
  const ok = await send(ADMIN, "POST", `${D}/services`, { lane: "setup", name: "Free zone", feeKind: "fixed", feeFromAed: 5000 });
  assert.equal(ok.status, 201);
  assert.deepEqual(calls[0][1][2], { lane: "setup", name: "Free zone", feeKind: "fixed", feeFromAed: 5000 });
  answers.createService = { refused: "A lawyer sets legal fees." };
  const refused = await send(ADMIN, "POST", `${D}/services`, { lane: "legal", name: "X", feeKind: "fixed", feeFromAed: 1 });
  assert.equal(refused.status, 422);
  assert.deepEqual(await refused.json(), { error: "A lawyer sets legal fees." });
  assert.equal((await send(ADMIN, "POST", `${D}/services`, { lane: "bogus", name: "X" })).status, 400);
  assert.equal((await send(ADMIN, "POST", `${D}/services`, { lane: "legal" })).status, 400);
  assert.equal((await send(ADMIN, "POST", `${D}/services`, { lane: "legal", name: "X", feeFromAed: -1 })).status, 400);
  assert.equal((await send(ADMIN, "POST", `${D}/services`, { lane: "legal", name: "X", documents: ["a".repeat(121)] })).status, 400);
  answers.updateService = null;
  assert.equal((await send(ADMIN, "PATCH", `${D}/services/s1`, { active: false })).status, 404);
});

test("view-as writes are look-only", async () => {
  for (const [m, p, b] of [
    ["POST", `${D}/files`, { contactId: "c", lane: "legal" }],
    ["PATCH", `${D}/files/f1`, { summary: "x" }],
    ["POST", `${D}/files/f1/move`, { from: "L1", to: "L2" }],
    ["POST", `${D}/files/f1/close`, { reason: "completed" }],
  ]) {
    const res = await send(PREVIEW, m, p, b);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: "Viewing as staff is look-only here." });
  }
  assert.equal(calls.length, 0);
});

test("a payment link must be https", async () => {
  for (const paymentLink of ["javascript:alert(1)", "http://x", "https://" + "a".repeat(500)]) {
    assert.equal((await send(STAFF, "PATCH", `${D}/files/x`, { paymentLink })).status, 400);
  }
  answers.updateFile = { id: "x" };
  assert.equal((await send(STAFF, "PATCH", `${D}/files/x`, { paymentLink: "https://pay.example/1", quoteAed: 100 })).status, 200);
  assert.deepEqual(calls[0][1][3], { paymentLink: "https://pay.example/1", quoteAed: 100 });
});

test("file fields are checked and answers mapped", async () => {
  assert.equal((await send(STAFF, "PATCH", `${D}/files/x`, { quoteAed: 10_000_001 })).status, 400);
  assert.equal((await send(STAFF, "PATCH", `${D}/files/x`, { dueOn: "2026-02-30" })).status, 400);
  assert.equal((await send(STAFF, "PATCH", `${D}/files/x`, { conflictChecked: "yes" })).status, 400);
  answers.updateFile = { closed: true };
  const closed = await send(STAFF, "PATCH", `${D}/files/x`, { summary: "s" });
  assert.equal(closed.status, 409);
  assert.deepEqual(await closed.json(), { error: "This file is closed." });
  answers.updateFile = { refused: "nope" };
  assert.equal((await send(STAFF, "PATCH", `${D}/files/x`, { summary: "s" })).status, 422);
  answers.updateFile = null;
  assert.equal((await send(STAFF, "PATCH", `${D}/files/x`, { summary: "s" })).status, 404);
});

test("a move that lost the race names the step", async () => {
  answers.moveFile = { moved: "B3" };
  const res = await send(STAFF, "POST", `${D}/files/f1/move`, { from: "B2", to: "B4" });
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: "Someone moved this file — it is now on Quote sent.", step: "B3" });
  assert.deepEqual(calls[0][1].slice(1, 2), [{ employeeId: "emp-1" }]);
  assert.equal((await send(STAFF, "POST", `${D}/files/f1/move`, { from: "B2" })).status, 400);
  answers.moveFile = { closed: true };
  assert.equal((await send(STAFF, "POST", `${D}/files/f1/move`, { from: "B2", to: "B3" })).status, 409);
  answers.moveFile = { refused: "no" };
  assert.equal((await send(STAFF, "POST", `${D}/files/f1/move`, { from: "B2", to: "B3" })).status, 422);
  answers.moveFile = null;
  assert.equal((await send(STAFF, "POST", `${D}/files/f1/move`, { from: "B2", to: "B3" })).status, 404);
  answers.moveFile = { ok: { id: "f1" } };
  const ok = await send(STAFF, "POST", `${D}/files/f1/move`, { from: "B2", to: "B3" });
  assert.deepEqual(await ok.json(), { id: "f1" });
});

test("close needs a reason", async () => {
  assert.equal((await send(STAFF, "POST", `${D}/files/f1/close`, {})).status, 400);
  answers.closeFile = { ok: true };
  assert.deepEqual(await (await send(ADMIN, "POST", `${D}/files/f1/close`, { reason: "completed" })).json(), { ok: true });
  answers.closeFile = { closed: true };
  assert.equal((await send(STAFF, "POST", `${D}/files/f1/close`, { reason: "completed" })).status, 409);
});

test("opening a file: 201 new, 200 existing, 400 for a bad lane", async () => {
  answers.openFile = { file: { id: "f1" }, existing: false };
  const made = await send(STAFF, "POST", `${D}/files`, { contactId: "c1", lane: "legal", summary: "hi" });
  assert.equal(made.status, 201);
  assert.deepEqual(calls[0][1][1], { employeeId: "emp-1" });
  assert.deepEqual(calls[0][1][2], { contactId: "c1", lane: "legal", summary: "hi" });
  answers.openFile = { file: { id: "f1" }, existing: true };
  assert.equal((await send(STAFF, "POST", `${D}/files`, { contactId: "c1", lane: "legal" })).status, 200);
  assert.equal((await send(STAFF, "POST", `${D}/files`, { contactId: "c1", lane: "constructor" })).status, 400);
  assert.equal((await send(STAFF, "POST", `${D}/files`, { lane: "legal" })).status, 400);
  answers.openFile = { refused: "That lane is not on this business's desk." };
  assert.equal((await send(STAFF, "POST", `${D}/files`, { contactId: "c1", lane: "attestation" })).status, 422);
});

test("reopen: admin only, a lost race is 409, not 500", async () => {
  answers.reopenFile = { id: "f1" };
  assert.equal((await send(ADMIN, "POST", `${D}/files/f1/reopen`)).status, 200);
  assert.deepEqual(calls[0][1][1], { adminId: "admin-1" });
  answers.reopenFile = Object.assign(new Error("duplicate key"), { code: "23505" });
  const race = await send(ADMIN, "POST", `${D}/files/f1/reopen`);
  assert.equal(race.status, 409);
  assert.deepEqual(await race.json(), { error: "This client already has an open file on this lane." });
  answers.reopenFile = { refused: "This file is already open." };
  assert.equal((await send(ADMIN, "POST", `${D}/files/f1/reopen`)).status, 422);
  answers.reopenFile = null;
  assert.equal((await send(ADMIN, "POST", `${D}/files/f1/reopen`)).status, 404);
  answers.reopenFile = new Error("boom");
  assert.equal((await send(ADMIN, "POST", `${D}/files/f1/reopen`)).status, 500);
});

test("a client's files and a file's history", async () => {
  answers.filesForContact = [];
  assert.equal((await send(STAFF, "GET", `${D}/contacts/c1/files`)).status, 200);
  answers.fileHistory = [{ kind: "open" }];
  assert.deepEqual(await (await send(STAFF, "GET", `${D}/files/f1/history`)).json(), [{ kind: "open" }]);
  answers.fileHistory = null;
  assert.equal((await send(STAFF, "GET", `${D}/files/f1/history`)).status, 404);
});

test("the dashboard (19 Dec 2026): the whole desk for admins, a staff member's own replies, 7 to 90 days", async () => {
  answers.deskDashboard = { figures: [] };
  const staff = await send(STAFF, "GET", `${D}/dashboard?days=7`);
  assert.equal(staff.status, 200);
  assert.deepEqual(await staff.json(), { dashboard: { figures: [] } });
  assert.deepEqual(calls.at(-1)[1], [JPL.id, JPL.slug, { employeeId: "emp-1", seesAll: false }, 7]);

  await send(ADMIN, "GET", `${D}/dashboard?days=999`);
  assert.deepEqual(calls.at(-1)[1], [JPL.id, JPL.slug, { employeeId: null, seesAll: true }, 30], "an unknown period reads as 30 days");

  await send({ ...STAFF, businessAdmin: true }, "GET", `${D}/dashboard`);
  assert.equal(calls.at(-1)[1][2].seesAll, true, "a business admin sees the whole business");

  calls.length = 0;
  const none = await send(STAFF, "GET", "/sfs-international/desk/dashboard");
  assert.equal(none.status, 404);
  assert.equal(calls.length, 0);
});

// Juris Prime growth (22 Dec 2026): the conflict search and Tell the client,
// for the two JurisPrime businesses alone. Spec: 2026-12-22-juris-growth-design.md §2
test("the conflict search: a file's matches, a typed name, 404 for a file not here", async () => {
  answers.deskConflicts = { otherParty: "Al Noor", matches: [] };
  const res = await send(STAFF, "GET", `${D}/files/f1/conflicts`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { otherParty: "Al Noor", matches: [] });
  assert.deepEqual(calls[0][1], ["org-jpl", "f1", null]);
  await send(PREVIEW, "GET", `${D}/files/f1/conflicts?name=${encodeURIComponent("Blue Sky LLC")}`);
  assert.deepEqual(calls[1][1], ["org-jpl", "f1", "Blue Sky LLC"]);
  assert.equal((await send(STAFF, "GET", `${D}/files/f1/conflicts?name=${"x".repeat(201)}`)).status, 400);
  // A typed name needs two words of a name: one common word would list the sister firm's clients (review, 22 Dec 2026).
  const one = await send(STAFF, "GET", `${D}/files/f1/conflicts?name=Mohammed`);
  assert.equal(one.status, 400);
  assert.match((await one.json()).error, /two words/);
  assert.equal(calls.length, 2, "a one-word name is never searched");
  answers.deskConflicts = null;
  assert.equal((await send(STAFF, "GET", `${D}/files/f9/conflicts`)).status, 404);
});

test("Tell the client: sent, the window's words, look-only, and a file not here", async () => {
  answers.tellClient = { sent: true };
  const ok = await send(STAFF, "POST", `${D}/files/f1/tell-client`, { text: "  Your quote has been sent.  " });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { sent: true });
  assert.deepEqual(calls[0][1][0], { organizationId: "org-jpl", fileId: "f1", text: "Your quote has been sent.", sender: { id: "emp-1", name: "Staff One", employeeId: "emp-1" } });
  answers.tellClient = { error: "The 24-hour window is closed — call them, or they will hear it when they next write.", status: 409 };
  const shut = await send(STAFF, "POST", `${D}/files/f1/tell-client`, { text: "Hello" });
  assert.equal(shut.status, 409);
  assert.deepEqual(await shut.json(), { error: "The 24-hour window is closed — call them, or they will hear it when they next write." });
  answers.tellClient = null;
  assert.equal((await send(STAFF, "POST", `${D}/files/f9/tell-client`, { text: "Hello" })).status, 404);
  calls.length = 0;
  assert.equal((await send(STAFF, "POST", `${D}/files/f1/tell-client`, { text: "   " })).status, 400);
  assert.equal((await send(STAFF, "POST", `${D}/files/f1/tell-client`, { text: "x".repeat(4097) })).status, 400);
  assert.equal((await send(PREVIEW, "POST", `${D}/files/f1/tell-client`, { text: "Hello" })).status, 403);
  assert.equal(calls.length, 0);
});

test("ABR's desk and other businesses do not get the JurisPrime growth tools", async () => {
  for (const slug of ["abr", "sfs-international"]) {
    assert.equal((await send(STAFF, "GET", `/${slug}/desk/files/f1/conflicts`)).status, 404);
    assert.equal((await send(STAFF, "POST", `/${slug}/desk/files/f1/tell-client`, { text: "Hello" })).status, 404);
  }
  assert.equal(calls.length, 0);
});
