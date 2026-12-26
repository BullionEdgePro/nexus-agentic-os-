/**
 * Loading many off-plan projects from a spreadsheet (26 Dec 2026, migration
 * 145): the headings people use, the ways they write a price, a handover and a
 * plan, what is left out and said, and saving: by reference, else by name,
 * never twice, never wiping what the sheet left empty.
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { OFFPLAN_SHEET_EXAMPLE, OFFPLAN_SHEET_HEADINGS, parseOffPlan, parseOffPlanRows, parseTabs, readHandover, readOffPlanSheet, readPlan, readPrice, readTypes } from "@nexus/shared";

test("rows copied from Excel: tabs, and a quoted cell with a line break", () => {
  assert.deepEqual(parseTabs('Project\tNotes\r\nA\t"two\nlines ""x"""\r\n\t\r\n'), [["Project", "Notes"], ["A", 'two\nlines "x"']]);
});

test("a price, a handover, a plan and the types as people write them", () => {
  for (const [s, n] of [["AED 1.2M", 1200000], ["1,250,000", 1250000], ["From 850K", 850000], ["1250000.00", 1250000], ["1.2 - 1.8M", 1200000], ["1.5 million", 1500000], ["AED 900,000 - 1,200,000", 900000]]) assert.equal(readPrice(s), n, s);
  assert.equal(readPrice("ask"), undefined);
  assert.equal(readPrice("1.2"), undefined, "1.2 of what");
  for (const [s, q] of [["Q2 2030", "2030-Q2"], ["2030-Q2", "2030-Q2"], ["Q4'28", "2028-Q4"], ["Jun 2030", "2030-Q2"], ["December 2029", "2029-Q4"], ["Dec-28", "2028-Q4"], ["30/06/2030", "2030-Q2"], ["06/2030", "2030-Q2"], ["2030-06-30", "2030-Q2"], ["2030", "2030-Q4"], ["47664", "2030-Q2"], ["H1 2029", "2029-Q2"]]) assert.equal(readHandover(s), q, s);
  assert.equal(readHandover("soon"), undefined);
  assert.deepEqual(readPlan("60/40"), { booking: 0, construction: 60, handover: 40, postHandover: 0, postHandoverMonths: 0 });
  assert.deepEqual(readPlan("10/50/40"), { booking: 10, construction: 50, handover: 40, postHandover: 0, postHandoverMonths: 0 });
  assert.deepEqual(readPlan("60% / 40% post handover over 2 years"), { booking: 0, construction: 60, handover: 0, postHandover: 40, postHandoverMonths: 24 });
  assert.deepEqual(readPlan("10/40/20/30", "36"), { booking: 10, construction: 40, handover: 20, postHandover: 30, postHandoverMonths: 36 });
  assert.equal(readPlan("10/40/20/30"), undefined, "a part after handover needs its months");
  assert.equal(readPlan("60/50"), undefined);
  assert.equal(readPlan("1% monthly"), undefined);
  assert.deepEqual(readTypes("Apartments & Penthouses"), ["apartment", "penthouse"]);
  assert.deepEqual(readTypes("Town house, Villa"), ["townhouse", "villa"]);
});

const grid = [
  ["Project Name", "Developer Name", "Location", "Unit Type", "Bedrooms", "Launch Price", "Completion Date", "Payment Plan", "% Complete", "Image URL", "Commission"],
  ["Azizi Example", "by Azizi", "Dubai > Dubai South > Golf District", "Apartments", "Studio to 3", "AED 1.1M", "Q2 2030", "60/40", "0.35", "https://img.test/a.jpg", "5%"],
  ["Second", "", "Dubai Marina, Dubai", "Villas", "4", "ask us", "TBA", "1% monthly", "45%", "http://img.test/b.jpg", ""],
  ["", "Nobody", "", "", "", "", "", "", "", "", ""],
  ["azizi example", "", "", "", "", "", "", "", "", "", ""],
  ["", "", "", "", "", "", "", "", "", "", ""],
];

test("a sheet: the headings are matched, unreadable cells are left out and said, bad rows say why", () => {
  const sheet = readOffPlanSheet(grid);
  assert.equal(sheet.problem, null);
  assert.deepEqual(sheet.unused, ["Commission"]);
  assert.equal(sheet.rows.length, 4, "an empty line is no project");
  const [a, b, c, d] = sheet.rows;
  assert.deepEqual(a.raw, {
    line: 2, name: "Azizi Example", developer: "Azizi", area: "Golf District", locationText: "Dubai > Dubai South > Golf District", propertyTypes: ["apartment"], bedrooms: "Studio to 3",
    startingPriceAed: 1100000, handover: "2030-Q2", plan: { booking: 0, construction: 60, handover: 40, postHandover: 0, postHandoverMonths: 0 }, percentComplete: 35, coverUrl: "https://img.test/a.jpg",
  });
  assert.deepEqual([a.problem, a.notes], [null, []]);
  assert.equal(b.problem, null, "it still loads");
  assert.equal(b.raw.area, "Dubai Marina");
  assert.equal(b.notes.length, 3, "the price, the plan and the http photo; TBA is simply empty");
  assert.match(b.notes.join(), /Photo left out.*must start with https/);
  assert.match(c.problem, /name/i);
  assert.match(d.problem, /same project name as row 2/i);
});

test("a sheet with no Project column, or too many rows, says so; the blank sheet reads back", () => {
  assert.match(readOffPlanSheet([["Developer"], ["Emaar"]]).problem, /Project column/);
  assert.match(readOffPlanSheet([["Project"], ...Array.from({ length: 1001 }, (_, i) => [`P${i}`])]).problem, /1,000/);
  const blank = readOffPlanSheet([[...OFFPLAN_SHEET_HEADINGS]]);
  assert.deepEqual(blank.used, [...OFFPLAN_SHEET_HEADINGS]);
  assert.deepEqual(blank.unused, []);
  const example = readOffPlanSheet([OFFPLAN_SHEET_EXAMPLE.map((c) => c[0]), OFFPLAN_SHEET_EXAMPLE.map((c) => c[1])]).rows[0];
  assert.deepEqual([example.problem, example.notes], [null, []]);
});

test("a Completion column that holds dates is the handover", () => {
  const [r] = readOffPlanSheet([["Project", "Completion"], ["A", "Q4 2028"]]).rows;
  assert.equal(r.raw.handover, "2028-Q4");
  assert.deepEqual(r.notes, []);
  assert.equal(r.problem, null);
});

test("the server checks each row again, and says nothing about what the sheet did not", () => {
  const { rows, problems } = parseOffPlanRows([{ line: 2, name: "A", externalRef: "R1" }, { line: 3, name: "B", externalRef: "r1" }, { line: 4, name: "C", coverUrl: "javascript:x" }, null]);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].value.status, rows[0].value.onWebsite, rows[0].value.plan], [null, null, null]);
  assert.deepEqual(problems.map((p) => p.line), [3, 4, 5]);
  assert.equal(parseOffPlan({ name: "By hand" }).ok, false, "by hand a plan is still needed");
});

// ---- the database half: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (145 applied) -----------

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const ORG = "14514514-0000-4000-8000-000000000001";
const OTHER = "14514514-0000-4000-8000-000000000002";
let owner;
let dbTurn;
let lib;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = any($1::uuid[])`, [[ORG, OTHER]]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'sheet-a', 'Sheet A', '914501', '814501', 'Asia/Dubai'), ($2, 'sheet-b', 'Sheet B', '914502', '814502', 'Asia/Dubai')`,
    [ORG, OTHER]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});
beforeEach(async () => {
  if (!db.skip) await owner.query(`delete from offplan_projects where organization_id = any($1::uuid[])`, [[ORG, OTHER]]);
});
after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id = any($1::uuid[])`, [[ORG, OTHER]]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const load = (rows, org = ORG) => lib.loadOffPlanRows(org, parseOffPlanRows(rows).rows);
const plan = { booking: 10, construction: 50, handover: 40, postHandover: 0, postHandoverMonths: 0 };

test("new projects are added, and loading the sheet again changes them instead of adding", db, async () => {
  assert.deepEqual(await load([{ name: "Alpha", externalRef: "R1", startingPriceAed: 900000, propertyTypes: ["villa"] }, { name: "Beta" }]), { added: 2, updated: 0, problems: [] });
  const again = await load([{ name: "Alpha Two", externalRef: "r1", startingPriceAed: 950000 }, { name: "BETA", area: "JVC" }]);
  assert.deepEqual(again, { added: 0, updated: 2, problems: [] });
  const list = await lib.listOffPlan(ORG);
  assert.equal(list.length, 2);
  const a = list.find((p) => p.name === "Alpha Two");
  assert.deepEqual([a.startingPriceAed, a.propertyTypes, a.source, a.plan, a.status, a.onWebsite], [950000, ["villa"], "sheet", null, "selling", true]);
  assert.deepEqual(await lib.listOffPlan(OTHER), []);
});

test("an empty cell never wipes what is here, nor puts a sold-out project back on sale", db, async () => {
  const made = await lib.saveOffPlan(ORG, null, { ...parseOffPlan({ name: "By Hand", plan, notes: "keep me", bedrooms: "1-3" }).value, status: "sold_out", onWebsite: false });
  assert.equal(made.source, "own");
  await load([{ name: "by hand", developer: "Emaar" }]);
  const [p] = await lib.listOffPlan(ORG);
  assert.deepEqual([p.id, p.developer, p.notes, p.bedrooms, p.status, p.onWebsite, p.plan, p.source], [made.id, "Emaar", "keep me", "1-3", "sold_out", false, plan, "own"]);
});

test("a row that would take another project's name or reference is left out and said", db, async () => {
  await load([{ name: "One", externalRef: "R1" }, { name: "Two", externalRef: "R2" }]);
  const got = await load([{ line: 2, name: "Two", externalRef: "R1" }, { line: 3, name: "Two", externalRef: "R3" }, { line: 4, name: "Three" }]);
  assert.equal(got.added, 1);
  assert.equal(got.problems.length, 1, "the second Two was already refused as the same name in one sheet");
  assert.equal((await load([{ name: "Two", externalRef: "R9" }])).problems.length, 1);
});

test("a thousand projects are saved in one go", db, async () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ name: `Project ${i}`, externalRef: `P${i}`, plan }));
  const t = performance.now();
  assert.equal((await load(rows)).added, 1000);
  assert.equal((await load(rows)).updated, 1000);
  assert.ok(performance.now() - t < 20_000);
});

test("only a project from a sheet may go without a plan; the website switch is its own change", db, async () => {
  const fields = { ...parseOffPlan({ name: "Own", plan }).value };
  assert.equal(await lib.saveOffPlan(ORG, null, { ...fields, plan: null }), "needs_plan");
  const own = await lib.saveOffPlan(ORG, null, fields);
  assert.equal(await lib.saveOffPlan(ORG, own.id, { ...fields, plan: null }), "needs_plan");
  await load([{ name: "Sheet", externalRef: "S1" }]);
  const sheet = (await lib.listOffPlan(ORG)).find((p) => p.name === "Sheet");
  const saved = await lib.saveOffPlan(ORG, sheet.id, { ...fields, name: "Sheet", plan: null, area: "JVC" });
  assert.deepEqual([saved.plan, saved.area, saved.externalRef, saved.source], [null, "JVC", "S1", "sheet"], "its reference stays, so the next sheet finds it");
  assert.equal((await lib.setOffPlanOnWebsite(ORG, own.id, false)).onWebsite, false);
  assert.equal(await lib.setOffPlanOnWebsite(OTHER, own.id, true), null, "another business changes nothing");
});

test("migration 145 can run twice", db, async () => {
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../../../packages/db/migrations/145-offplan-search.sql", import.meta.url), "utf8");
  await owner.query(sql);
  await owner.query(sql);
});
