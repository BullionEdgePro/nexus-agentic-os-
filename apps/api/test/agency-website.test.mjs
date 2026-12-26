/**
 * The agency website (16 Dec 2026, like REM's agency site): a public page per
 * business, off until an admin switches it on, showing only units that pass
 * the same advert checks as Bayut (permit, agent BRN, office ORN) and are not
 * pocket listings, the off-plan projects still selling, a mortgage
 * calculator and an enquiry form that lands in Leads. English only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buyingCosts, mortgageMonthly, parseWebsiteSettings, websiteShows } from "@nexus/shared";

test("settings: on or off, an optional headline and about text, with limits", () => {
  assert.deepEqual(parseWebsiteSettings({ enabled: true, headline: "  Homes in Dubai ", about: "" }).value, { enabled: true, headline: "Homes in Dubai", about: null });
  assert.equal(parseWebsiteSettings({ enabled: "yes" }).ok, false);
  assert.equal(parseWebsiteSettings({ enabled: true, headline: "x".repeat(121) }).ok, false);
  assert.equal(parseWebsiteSettings({ enabled: false, about: "x".repeat(1001) }).ok, false);
});

test("the mortgage: a standard repayment, and zero interest divides evenly", () => {
  // AED 1,000,000 home, 20% down, 4.5% for 25 years: AED 800,000 borrowed.
  assert.equal(Math.round(mortgageMonthly({ priceAed: 1_000_000, downPct: 20, ratePct: 4.5, years: 25 })), 4447);
  assert.equal(mortgageMonthly({ priceAed: 1_200_000, downPct: 0, ratePct: 0, years: 10 }), 10_000);
  assert.equal(mortgageMonthly({ priceAed: 1_000_000, downPct: 100, ratePct: 4.5, years: 25 }), 0);
});

test("the one-off costs a buyer should expect: DLD 4%, mortgage registration, agency 2% + VAT", () => {
  const c = buyingCosts(1_000_000, 800_000);
  assert.equal(c.dldFee, 40_000);
  assert.equal(c.mortgageRegistration, 2_290);
  assert.equal(c.agencyFee, 21_000);
  assert.equal(c.total, 63_290);
  assert.equal(buyingCosts(1_000_000, 0).mortgageRegistration, 0, "no loan, no registration");
});

test("which units the site shows: advert-ready, open, not a pocket listing, with an active agent", () => {
  const ok = { pocket: { on: false }, agent: { id: "a" } };
  assert.equal(websiteShows(ok, []), true);
  assert.equal(websiteShows(ok, ["a permit that has not expired"]), false);
  assert.equal(websiteShows({ ...ok, pocket: { on: true } }, []), false, "pocket listings stay private");
  assert.equal(websiteShows({ ...ok, agent: null }, []), false);
});

// ---- the database half: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (132 applied) -----------

import { before, after } from "node:test";
const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const ORG = "13213213-0000-4000-8000-000000000001";
let owner;
let dbTurn;
let lib;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = $1`, [ORG]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'site-a', 'Site A Realty', '913201', '813201', 'Asia/Dubai')`,
    [ORG]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});
after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id = $1`, [ORG]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

test("the site is off until switched on; on, it shows the business and its off-plan projects still selling", db, async () => {
  assert.deepEqual(await lib.websiteSettings(ORG), { enabled: false, headline: null, about: null, leadFormId: null });
  assert.equal(await lib.publicWebsite("site-a"), null);
  const token = (await import("node:crypto")).randomBytes(32).toString("base64url");
  const form = await owner.query(`insert into lead_forms (organization_id, name, source, mode, token) values ($1, 'Website enquiries', 'Website', 'rotation', $2) returning id`, [ORG, token]);
  await lib.saveWebsiteSettings(ORG, { enabled: true, headline: "Homes in Dubai", about: null }, form.rows[0].id);
  const plan = { booking: 10, construction: 90, handover: 0, postHandover: 0, postHandoverMonths: 0 };
  const base = { developer: null, area: "JVC", handover: "2028-Q1", startingPriceAed: 900000, bedrooms: null, plan, brochureUrl: null, notes: "staff only" };
  await lib.saveOffPlan(ORG, null, { ...base, name: "Open One", status: "selling" });
  await lib.saveOffPlan(ORG, null, { ...base, name: "Gone One", status: "sold_out" });
  await lib.saveOffPlan(ORG, null, { ...base, name: "Hidden One", status: "selling", onWebsite: false });
  const site = await lib.publicWebsite("site-a");
  assert.equal(site.businessName, "Site A Realty");
  assert.equal(site.headline, "Homes in Dubai");
  assert.equal(site.leadToken, token);
  assert.deepEqual(site.listings, []);
  assert.deepEqual(site.offPlan.map((p) => p.name), ["Open One"]);
  assert.equal("notes" in site.offPlan[0], false, "team notes never go public");
  for (const k of ["sourceUrl", "externalRef", "source", "createdAt", "onWebsite"]) assert.equal(k in site.offPlan[0], false, k);
  assert.equal(await lib.websiteProjectName("site-a", site.offPlan[0].id), "Open One");
  const hidden = (await lib.listOffPlan(ORG)).find((p) => p.name === "Hidden One");
  assert.equal(await lib.websiteProjectName("site-a", hidden.id), null, "an enquiry never names one the site does not show");
  assert.equal(await lib.publicWebsite("no-such-site"), null);
  await lib.saveWebsiteSettings(ORG, { enabled: false, headline: null, about: null }, null);
  assert.equal(await lib.publicWebsite("site-a"), null);
  assert.equal((await lib.websiteSettings(ORG)).leadFormId, form.rows[0].id, "switching off keeps the form");
});

test("two admins switching the site on at the same instant make one Website enquiries form (REM polish, 17 Dec 2026)", db, async () => {
  await owner.query(`delete from agency_websites where organization_id = $1`, [ORG]);
  await owner.query(`delete from lead_forms where organization_id = $1`, [ORG]);
  const actor = { adminId: null };
  const ids = await Promise.all([1, 2, 3].map(() => lib.ensureWebsiteLeadForm(ORG, actor)));
  assert.equal(new Set(ids).size, 1, "everyone gets the same form");
  const forms = await owner.query(`select id from lead_forms where organization_id = $1`, [ORG]);
  assert.equal(forms.rowCount, 1);
  assert.equal((await lib.websiteSettings(ORG)).leadFormId, ids[0]);
  assert.equal((await lib.websiteSettings(ORG)).enabled, false, "making the form does not switch the site on by itself");
  assert.equal(await lib.ensureWebsiteLeadForm(ORG, actor), ids[0], "later calls keep the same form");
});
