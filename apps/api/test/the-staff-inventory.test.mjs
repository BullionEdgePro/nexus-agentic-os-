/**
 * Staff Inventory (28 Dec 2026, migration 146), through its real routes against
 * the throwaway Postgres: everyone in the business reads and adds, whoever added
 * something or an admin changes it, another business gets nothing, and a file
 * with its units is saved whole or not at all.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Hono } from "hono";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const id = (n) => `11460000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [SFS, OTHER, RIDA, KIRTHI, ZED, ADMIN_ID] = [1, 2, 11, 12, 13, 21].map(id);

let owner, app, lib;
const who = (employeeId, org = SFS, slug = "inv-sfs", more = {}) => ({ sub: "s", role: "employee", employeeId, organizationId: org, organizationSlug: slug, ...more });
const STAFF = who(RIDA), MATE = who(KIRTHI), BOSS = who(KIRTHI, SFS, "inv-sfs", { businessAdmin: true }), OUT = who(ZED, OTHER, "inv-other"), OPERATOR = { sub: "o", role: "operator", adminId: ADMIN_ID };
const P = "/inv-sfs/staff-inventory";
const call = (scope, method, path = "", body) =>
  app.request(P + path, { method, headers: { "x-scope": JSON.stringify(scope), ...(body && !(body instanceof FormData) ? { "content-type": "application/json" } : {}) }, body: body instanceof FormData ? body : body && JSON.stringify(body) });
const list = async (scope) => (await call(scope, "GET")).json();
const attach = (scope, name, content, rows = [], note = "") => {
  const f = new FormData();
  f.set("note", note);
  f.set("rows", typeof rows === "string" ? rows : JSON.stringify(rows));
  f.set("file", new File([content], name));
  return call(scope, "POST", "/files", f);
};
const unit = (over = {}) => ({ building: "Samana Hills", unitNo: "1204", purpose: "sale", priceAed: 1140000, bedrooms: 1, ...over });

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  // Safe to run twice.
  const sql = readFileSync(new URL("../../../packages/db/migrations/146-staff-inventory.sql", import.meta.url), "utf8");
  await owner.query(sql);
  await owner.query(sql);
  await owner.query(`delete from organizations where id in ($1, $2)`, [SFS, OTHER]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone, is_active)
     values ($1, 'inv-sfs', 'INV SFS', '911461', '811461', 'Asia/Dubai', true), ($2, 'inv-other', 'INV Other', '911462', '811462', 'Asia/Dubai', true)`,
    [SFS, OTHER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, email, whatsapp_number) values
       ($1, $4, 'INV1', 'Rida Komal', 'rida@inv.ae', '971501146111'), ($2, $4, 'INV2', 'Kirthi Girish', 'kirthi@inv.ae', '971501146112'), ($3, $5, 'INV3', 'Zed', 'zed@inv.ae', '971501146113')`,
    [RIDA, KIRTHI, ZED, SFS, OTHER]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  const { staffInventoryRoute } = await import("../src/routes/staff-inventory.ts");
  const { documentUploadGate } = await import("../src/lib/document-upload.ts");
  app = new Hono();
  app.use("*", async (c, next) => (c.set("scope", JSON.parse(c.req.header("x-scope"))), next()));
  app.use("/:slug/*", documentUploadGate);
  app.route("/", staffInventoryRoute);
});
after(async () => {
  if (db.skip) return;
  await owner.query(`delete from organizations where id in ($1, $2)`, [SFS, OTHER]);
  await owner.end();
  await lib.getPool().end();
});

test("a unit listed by hand is there for every colleague, and for nobody else", db, async () => {
  const made = await call(STAFF, "POST", "/units", unit());
  assert.equal(made.status, 201);
  const mate = await list(MATE);
  assert.equal(mate.units.length, 1);
  assert.deepEqual([mate.units[0].addedBy, mate.units[0].priceAed, mate.units[0].canEdit, mate.units[0].mine, mate.canManageAll], ["Rida Komal", 1140000, false, false, false]);
  assert.equal((await list(STAFF)).units[0].canEdit, true);
  assert.deepEqual([(await list(BOSS)).units[0].canEdit, (await list(OPERATOR)).units[0].canEdit], [true, true]);
  assert.equal((await call(OUT, "GET")).status, 403);
  assert.equal((await call(OUT, "POST", "/units", unit({ unitNo: "9" }))).status, 403);
  // Row level security says the same, whatever the route does.
  assert.equal((await lib.listStaffInventory(OTHER, { employeeId: ZED, seesAll: true }, { employeeId: ZED })).units.length, 0);
});

test("the same unit is not listed twice; a colleague cannot change or remove it, an admin can", db, async () => {
  const twice = await call(MATE, "POST", "/units", unit({ building: "samana  HILLS", unitNo: "Unit 1204" }));
  assert.equal(twice.status, 409);
  assert.match((await twice.json()).error, /already on the list, added by Rida Komal/);
  assert.equal((await call(MATE, "POST", "/units", unit({ purpose: "rent", priceAed: 80000 }))).status, 201, "for rent is another listing");
  const theirs = (await list(MATE)).units.find((u) => u.addedBy === "Rida Komal");
  assert.equal((await call(MATE, "PUT", `/units/${theirs.id}`, unit({ priceAed: 1 }))).status, 403);
  assert.equal((await call(MATE, "DELETE", `/units/${theirs.id}`)).status, 403);
  assert.equal((await (await call(BOSS, "PUT", `/units/${theirs.id}`, unit({ priceAed: 1150000, status: "reserved" }))).json()).unit.status, "reserved");
  assert.equal((await call(STAFF, "PUT", "/units/not-an-id", unit())).status, 404);
  assert.match((await (await call(STAFF, "POST", "/units", { building: " " })).json()).error, /Give the building/);
});

test("two people listing one unit at the same moment make one row", db, async () => {
  const both = await Promise.all([STAFF, MATE, STAFF, MATE].map((s) => call(s, "POST", "/units", unit({ unitNo: "777" }))));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409, 409, 409]);
});

const CSV = "Building,Unit no\nElz,1\n";
test("a file is kept as it was, with its units; a newer sheet updates your own and leaves a colleague's", db, async () => {
  const rows = [{ line: 2, building: "Elz", unitNo: "1", purpose: "sale", priceAed: 500000, status: "reserved" }, { line: 3, building: "Elz", unitNo: "1", purpose: "sale" }, { line: 4 }, { line: 5, ...unit(), priceAed: 5 }];
  const res = await attach(MATE, "../my list.csv", CSV, rows, "Ask me first");
  assert.equal(res.status, 201);
  const got = await res.json();
  assert.deepEqual([got.added, got.updated], [1, 0]);
  assert.deepEqual(got.problems.map((p) => p.line), [3, 4, 5]);
  assert.match(got.problems[2].problem, /added by Rida Komal\. It was left as it is/);
  const seen = await list(STAFF);
  assert.deepEqual(seen.files.map((f) => [f.fileName, f.note, f.addedBy, f.units, f.canEdit]), [["my list.csv", "Ask me first", "Kirthi Girish", 1, false]]);

  const down = await call(STAFF, "GET", `/files/${got.fileId}`);
  assert.equal(await down.text(), CSV, "the same bytes come back, to a colleague");
  assert.match(down.headers.get("content-disposition"), /^attachment; filename="my list\.csv"/);
  assert.equal(down.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await call(OUT, "GET", `/files/${got.fileId}`)).status, 403);

  const again = await attach(STAFF, "copy.csv", CSV, rows);
  assert.equal(again.status, 409);
  assert.match((await again.json()).error, /already here: my list\.csv, added by Kirthi Girish/);

  const newer = await (await attach(MATE, "newer.csv", CSV + "x", [{ line: 2, building: "ELZ", unitNo: "1", purpose: "sale", priceAed: 520000 }])).json();
  assert.deepEqual([newer.added, newer.updated], [0, 1]);
  const elz = (await list(MATE)).units.find((u) => u.building === "Elz");
  assert.deepEqual([elz.priceAed, elz.status, elz.fileId], [520000, "reserved", newer.fileId], "an empty cell keeps what was there");

  // The old file goes without the unit that has moved to the newer one.
  assert.equal((await call(STAFF, "DELETE", `/files/${got.fileId}`)).status, 403);
  assert.deepEqual(await (await call(MATE, "DELETE", `/files/${got.fileId}`)).json(), { ok: true, units: 0 });
  assert.equal((await call(STAFF, "GET", `/files/${got.fileId}`)).status, 404);
  assert.deepEqual(await (await call(OPERATOR, "DELETE", `/files/${newer.fileId}`)).json(), { ok: true, units: 1 });
  assert.equal((await list(MATE)).units.some((u) => u.building === "Elz"), false);
  const kept = await owner.query(`select count(*)::int n from staff_inventory_files where organization_id = $1 and removed_at is not null`, [SFS]);
  assert.equal(kept.rows[0].n, 2, "taken out, not destroyed");
  assert.equal((await attach(STAFF, "copy.csv", CSV)).status, 201, "a removed file can be added again");
});

test("a file is what its bytes say; a bad request saves nothing", db, async () => {
  const before = (await list(STAFF)).files.length;
  assert.equal((await attach(STAFF, "page.pdf", "<script>alert(1)</script>")).status, 400);
  assert.equal((await attach(STAFF, "run.exe", "MZ")).status, 400);
  assert.equal((await attach(STAFF, "a.csv", "")).status, 400);
  assert.equal((await attach(STAFF, "a.csv", "a", "{not json")).status, 400);
  assert.equal((await attach(STAFF, "a.csv", "a", Array.from({ length: 2001 }, () => ({ building: "x" })))).status, 400);
  assert.equal((await attach(STAFF, "big.pdf", new Uint8Array(10 * 1024 * 1024 + 1).fill(1))).status, 413);
  assert.equal((await call({ sub: "o", role: "operator" }, "POST", "/units", unit({ unitNo: "5" }))).status, 403, "a change is always somebody's");
  assert.equal((await list(STAFF)).files.length, before);
  assert.equal((await attach(STAFF, "plan.pdf", "%PDF-1.7 x")).status, 201);
});

test("a full sheet of 2,000 units goes in at once and is not slow", db, async () => {
  const rows = Array.from({ length: 2000 }, (_, i) => ({ line: i + 2, building: `Tower ${i}`, unitNo: "1", purpose: "sale", priceAed: 900000 + i, extra: [{ label: "View", value: "Pool" }] }));
  const from = Date.now();
  const got = await (await attach(OPERATOR, "two thousand.csv", "Building\nx", rows)).json();
  assert.equal(got.added, 2000);
  assert.ok(Date.now() - from < 20_000, `${Date.now() - from} ms`);
  assert.equal((await list(MATE)).units.filter((u) => u.building.startsWith("Tower ")).length, 2000);
});
