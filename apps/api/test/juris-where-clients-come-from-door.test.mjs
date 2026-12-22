// Where clients come from, the door (22 Dec 2026): /api/organizations/:slug/desk/
// growth, ad-spend and ad-files, behind the tenant guard. A JurisPrime business's
// admin only: every other business (SFS, and ABR with a desk of its own) is a
// 404, staff and "View as staff" a 403, and nothing is read for them. Each ad
// file downloaded is logged. Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §3
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { Hono } from "hono";

const here = dirname(fileURLToPath(import.meta.url));
const INDEX = readFileSync(join(here, "..", "src", "index.ts"), "utf8");

const JP = { id: "org-jp", slug: "juris-prime", name: "JurisPrime", timezone: "Asia/Dubai" };
const JPL = { id: "org-jpl", slug: "juris-prime-legal", name: "JurisPrime Legal", timezone: "Asia/Dubai" };
const SFS = { id: "org-sfs", slug: "sfs-international", name: "SFS International", timezone: "Asia/Dubai" };
const ABR = { id: "org-abr", slug: "abr", name: "ABR Advocates", timezone: "Asia/Dubai" };

const calls = [];
let answers = {};
const stub = (name) => async (...args) => {
  calls.push([name, args]);
  return answers[name];
};
const logs = [];

mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => ({ [JP.slug]: JP, [JPL.slug]: JPL, [SFS.slug]: SFS, [ABR.slug]: ABR })[slug] ?? null,
    whereClientsComeFrom: stub("whereClientsComeFrom"),
    adSpend: stub("adSpend"),
    setAdSpend: stub("setAdSpend"),
    removeAdSpend: stub("removeAdSpend"),
    googleConversionRows: stub("googleConversionRows"),
    metaConversionRows: stub("metaConversionRows"),
    audienceRows: stub("audienceRows"),
  },
});
mock.module(new URL("../src/lib/logger.ts", import.meta.url).href, {
  exports: { logger: { info: (o, msg) => logs.push([o, msg]), warn() {}, error() {}, debug() {} } },
});

const { jurisGrowthRoute } = await import("../src/routes/juris-growth.ts");

const STAFF = { sub: "s", role: "employee", employeeId: "emp-1", organizationId: JP.id, organizationSlug: JP.slug };
const BIZ_ADMIN = { ...STAFF, businessAdmin: true };
const ADMIN = { sub: "owner@x", role: "operator", adminId: "admin-1" };
const PREVIEW = { sub: "o", role: "employee", organizationId: JP.id, organizationSlug: JP.slug };

function as(scope) {
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("scope", scope);
    await next();
  });
  app.route("/", jurisGrowthRoute);
  return app;
}
const send = (scope, method, path, body) =>
  as(scope).request(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const ROUTES = (slug) => [
  ["GET", `/${slug}/desk/growth`],
  ["GET", `/${slug}/desk/ad-spend`],
  ["PUT", `/${slug}/desk/ad-spend`, { month: "2026-12", platform: "google", amountAed: 100 }],
  ["DELETE", `/${slug}/desk/ad-spend/2026-12/google`],
  ["GET", `/${slug}/desk/ad-files/google-conversions`],
  ["GET", `/${slug}/desk/ad-files/audience-exclusion`],
];

beforeEach(() => {
  calls.length = 0;
  logs.length = 0;
  answers = {};
});

test("the door sits behind the tenant guard, under /api/organizations/:slug", () => {
  assert.match(INDEX, /app\.route\("\/api\/organizations", jurisGrowthRoute\)/);
  assert.ok(INDEX.indexOf('app.use("/api/organizations/:slug/*", requireTenantScope)') < INDEX.indexOf("jurisGrowthRoute)"));
});

test("any business outside the JurisPrime family is a 404 on every route, and nothing is read", async () => {
  for (const slug of [SFS.slug, ABR.slug, "nobody"]) {
    for (const [method, path, body] of ROUTES(slug)) {
      const res = await send(ADMIN, method, path, body);
      assert.equal(res.status, 404, `${method} ${path}`);
    }
  }
  assert.equal(calls.length, 0);
});

test("staff, a business admin's staff seat and 'View as staff' are refused: these are the owner's", async () => {
  for (const scope of [STAFF, BIZ_ADMIN, PREVIEW]) {
    for (const [method, path, body] of ROUTES(JP.slug)) {
      const res = await send(scope, method, path, body);
      assert.equal(res.status, 403, `${method} ${path}`);
    }
  }
  assert.equal(calls.length, 0);
});

test("the admin reads the figures for a period; an unknown period is this month", async () => {
  answers.whereClientsComeFrom = { period: "last_month", platforms: [] };
  const res = await send(ADMIN, "GET", "/juris-prime-legal/desk/growth?period=last_month");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { growth: { period: "last_month", platforms: [] } });
  assert.deepEqual(calls[0][1].slice(0, 2), [JPL.id, "last_month"]);
  await send(ADMIN, "GET", "/juris-prime/desk/growth?period=forever");
  assert.equal(calls[1][1][1], "this_month");
});

test("ad spend: a bad month, platform or amount is refused before anything is written", async () => {
  for (const body of [
    { month: "2026-13", platform: "google", amountAed: 1 },
    { month: "2026-12-01", platform: "google", amountAed: 1 },
    { month: "2026-12", platform: "bing", amountAed: 1 },
    { month: "2026-12", platform: "organic", amountAed: 1 },
    { month: "2026-12", platform: "google", amountAed: -5 },
    { month: "2026-12", platform: "google", amountAed: "abc" },
    { month: "2026-12", platform: "google", amountAed: 10_000_001 },
    { month: "2026-12", platform: "google" },
  ]) {
    const res = await send(ADMIN, "PUT", "/juris-prime/desk/ad-spend", body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match((await res.json()).error, /month|platform|amount/i);
  }
  assert.equal(calls.length, 0);

  answers.setAdSpend = { month: "2026-12", platform: "google", amountAed: 1200.5, updatedAt: "x" };
  const ok = await send(ADMIN, "PUT", "/juris-prime/desk/ad-spend", { month: "2026-12", platform: "google", amountAed: "1200.50" });
  assert.equal(ok.status, 200);
  assert.deepEqual(calls[0], ["setAdSpend", [JP.id, { adminId: "admin-1" }, "2026-12", "google", 1200.5]]);
});

test("ad spend: listed, and a wrong month removed (404 when there was none)", async () => {
  answers.adSpend = [{ month: "2026-12", platform: "meta", amountAed: 500, updatedAt: "x" }];
  assert.deepEqual(await (await send(ADMIN, "GET", "/juris-prime/desk/ad-spend")).json(), { spend: answers.adSpend });
  answers.removeAdSpend = false;
  assert.equal((await send(ADMIN, "DELETE", "/juris-prime/desk/ad-spend/2026-12/meta")).status, 404);
  answers.removeAdSpend = true;
  assert.equal((await send(ADMIN, "DELETE", "/juris-prime/desk/ad-spend/2026-12/meta")).status, 200);
  assert.deepEqual(calls.at(-1), ["removeAdSpend", [JP.id, "2026-12", "meta"]]);
});

test("an ad file downloads as CSV with a generic dated name, and the export is logged", async () => {
  answers.googleConversionRows = [{ clickId: "Cj0_a", paidOn: "2026-12-10", paidAed: 5000, clickAt: null }];
  const res = await send(ADMIN, "GET", "/juris-prime/desk/ad-files/google-conversions?period=90d");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /^text\/csv/);
  assert.match(res.headers.get("content-disposition"), /^attachment; filename="jp-google-conversions-\d{4}-\d{2}-\d{2}\.csv"$/);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const text = await res.text();
  assert.ok(text.startsWith("Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency\r\n"));
  assert.match(text, /Cj0_a,Paid client,2026-12-10 12:00:00\+0400,5000,AED/);
  assert.equal(calls[0][1][1], "90d");
  assert.equal(logs.length, 1);
  assert.deepEqual(
    { ...logs[0][0] },
    { organizationId: JP.id, business: "juris-prime", file: "google-conversions", rows: 1, by: "admin-1" }
  );
  assert.match(logs[0][1], /ad file/i);
});

test("an audience file is hashes only, from the list asked for, in the platform's own form; an unknown file is a 404", async () => {
  answers.audienceRows = [{ phone: "971500000101", email: "A@B.ae" }];
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  const res = await send(ADMIN, "GET", "/juris-prime-legal/desk/ad-files/audience-r4?for=meta");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition"), /jp-audience-r4-quoted-meta-/);
  assert.equal(await res.text(), `phone,email\r\n${sha("971500000101")},${sha("a@b.ae")}\r\n`);
  const google = await send(ADMIN, "GET", "/juris-prime-legal/desk/ad-files/audience-r4?for=google");
  assert.match(google.headers.get("content-disposition"), /jp-audience-r4-quoted-google-/);
  assert.equal(await google.text(), `Email,Phone\r\n${sha("a@b.ae")},${sha("+971500000101")}\r\n`);
  // An audience needs its platform: the two hash the phone differently.
  const unsaid = await send(ADMIN, "GET", "/juris-prime-legal/desk/ad-files/audience-r4");
  assert.equal(unsaid.status, 400);
  assert.match((await unsaid.json()).error, /Google or Meta/);
  assert.deepEqual(calls[0][1].slice(0, 2), [JPL.id, "r4"]);
  assert.equal((await send(ADMIN, "GET", "/juris-prime/desk/ad-files/everyone")).status, 404);
});
