/**
 * REM-style off-plan projects (16 Dec 2026, migration 131). The business keeps
 * its own list of off-plan projects - name, developer, area, handover, a
 * starting price and the payment plan - and staff filter it by what a buyer
 * asks for ("post-handover plan", "10% booking", "handover by 2028") and send
 * one to a customer. No outside project database: SFS types its own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { OFFPLAN_STATUSES, offPlanShown, offPlanShareText, parseOffPlan, planLabel } from "@nexus/shared";

const good = {
  name: " Lagoon Views ",
  developer: "Damac",
  area: "Damac Lagoons",
  handover: "2028-Q2",
  startingPriceAed: 1250000,
  bedrooms: "1-3",
  status: "selling",
  plan: { booking: 10, construction: 50, handover: 0, postHandover: 40, postHandoverMonths: 24 },
  brochureUrl: "https://example.test/lagoon.pdf",
  notes: "",
};

test("a project needs a name and a payment plan that adds up to 100%", () => {
  const ok = parseOffPlan(good);
  assert.equal(ok.ok, true);
  assert.equal(ok.value.name, "Lagoon Views");
  assert.equal(ok.value.notes, null);
  assert.equal(parseOffPlan({ ...good, name: " " }).ok, false);
  const off = parseOffPlan({ ...good, plan: { ...good.plan, booking: 20 } });
  assert.equal(off.ok, false);
  assert.match(off.error, /100%/);
  assert.match(off.error, /110%/, "says what it adds up to now");
});

test("handover is a year and quarter, prices are AED, a brochure link is https only", () => {
  assert.equal(parseOffPlan({ ...good, handover: "2028" }).ok, false);
  assert.equal(parseOffPlan({ ...good, handover: "2028-Q5" }).ok, false);
  assert.equal(parseOffPlan({ ...good, handover: null }).value.handover, null);
  assert.equal(parseOffPlan({ ...good, startingPriceAed: -5 }).ok, false);
  assert.equal(parseOffPlan({ ...good, startingPriceAed: "1,250,000" }).value.startingPriceAed, 1250000);
  assert.equal(parseOffPlan({ ...good, brochureUrl: "javascript:alert(1)" }).ok, false);
  assert.equal(parseOffPlan({ ...good, brochureUrl: "http://x.test/a.pdf" }).ok, false);
  assert.equal(parseOffPlan({ ...good, brochureUrl: "" }).value.brochureUrl, null);
  assert.equal(parseOffPlan({ ...good, status: "gone" }).ok, false);
  assert.deepEqual(OFFPLAN_STATUSES.map((s) => s.key), ["launching", "selling", "sold_out", "completed"]);
  assert.equal(parseOffPlan({ ...good, plan: { ...good.plan, postHandover: 40, postHandoverMonths: 0 } }).ok, false, "a post-handover share needs its months");
});

test("the plan reads the way agents say it", () => {
  assert.equal(planLabel(good.plan), "10% booking · 50% during construction · 40% after handover over 24 months");
  assert.equal(planLabel({ booking: 20, construction: 40, handover: 40, postHandover: 0, postHandoverMonths: 0 }), "20% booking · 40% during construction · 40% on handover");
});

const projects = [
  { ...parseOffPlan(good).value, id: "p1" },
  { ...parseOffPlan({ ...good, name: "Creek Tower", developer: "Emaar", area: "Dubai Creek Harbour", handover: "2027-Q4", startingPriceAed: 2100000, plan: { booking: 20, construction: 60, handover: 20, postHandover: 0, postHandoverMonths: 0 } }).value, id: "p2" },
  { ...parseOffPlan({ ...good, name: "JVC Gardens", developer: "Binghatti", area: "JVC", handover: "2029-Q1", startingPriceAed: 750000, status: "sold_out", plan: { booking: 5, construction: 45, handover: 50, postHandover: 0, postHandoverMonths: 0 } }).value, id: "p3" },
];
const all = { q: "", area: "all", plan: "any", handoverBy: null, maxPriceAed: null, hideSoldOut: false };
const names = (f) => offPlanShown(projects, { ...all, ...f }).map((p) => p.name);

test("the filters: payment plan, area, handover by, budget, search, sold out", () => {
  assert.deepEqual(names({}), ["Lagoon Views", "Creek Tower", "JVC Gardens"]);
  assert.deepEqual(names({ plan: "post_handover" }), ["Lagoon Views"]);
  assert.deepEqual(names({ plan: "booking_10" }), ["Lagoon Views", "JVC Gardens"]);
  assert.deepEqual(names({ area: "JVC" }), ["JVC Gardens"]);
  assert.deepEqual(names({ handoverBy: 2027 }), ["Creek Tower"]);
  assert.deepEqual(names({ handoverBy: 2028 }), ["Lagoon Views", "Creek Tower"]);
  assert.deepEqual(names({ maxPriceAed: 1300000 }), ["Lagoon Views", "JVC Gardens"]);
  assert.deepEqual(names({ q: "emaar" }), ["Creek Tower"]);
  assert.deepEqual(names({ hideSoldOut: true }), ["Lagoon Views", "Creek Tower"]);
});

test("the WhatsApp text: the project, the plan, the price, the brochure", () => {
  const text = offPlanShareText(projects[0], "SFS International");
  for (const s of ["Lagoon Views", "Damac", "Damac Lagoons", "AED 1,250,000", "Q2 2028", "10% booking", "https://example.test/lagoon.pdf", "SFS International"]) {
    assert.ok(text.includes(s), `missing ${s}`);
  }
});

// ---- the database half: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (131 applied) -----------

import { before, after } from "node:test";
const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const ORG = "13113113-0000-4000-8000-000000000001";
const OTHER = "13113113-0000-4000-8000-000000000002";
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
     values ($1, 'offplan-a', 'Off-plan A', '913101', '813101', 'Asia/Dubai'), ($2, 'offplan-b', 'Off-plan B', '913102', '813102', 'Asia/Dubai')`,
    [ORG, OTHER]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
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

test("a business keeps its own projects: add, change, list, delete, and one name once", db, async () => {
  const fields = parseOffPlan(good).value;
  const made = await lib.saveOffPlan(ORG, null, fields);
  assert.equal(made.name, "Lagoon Views");
  assert.deepEqual(made.plan, good.plan);
  assert.equal(await lib.saveOffPlan(ORG, null, fields), "taken");
  const changed = await lib.saveOffPlan(ORG, made.id, { ...fields, status: "sold_out" });
  assert.equal(changed.status, "sold_out");
  assert.deepEqual((await lib.listOffPlan(ORG)).map((p) => p.name), ["Lagoon Views"]);
  assert.deepEqual(await lib.listOffPlan(OTHER), [], "another business sees none of it");
  assert.equal(await lib.saveOffPlan(OTHER, made.id, fields), null, "nor changes it");
  assert.equal(await lib.deleteOffPlan(OTHER, made.id), false);
  assert.equal(await lib.deleteOffPlan(ORG, made.id), true);
  assert.deepEqual(await lib.listOffPlan(ORG), []);
});
