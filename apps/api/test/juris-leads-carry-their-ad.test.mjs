/**
 * Juris leads carry their ad (22 Dec 2026): a lead through a JurisPrime form
 * keeps the ad it came from and the client's consent, names a service that
 * opens (or links to) a desk file, and is refused without contact consent. A
 * contact keeps its first touch and earliest consent. Any other business's
 * form keeps the ad words but opens no file and asks for no consent.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (138 applied),
 * run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §1
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `12222122-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const STAFF_JP = id(11);
const STAFF_SFS = id(12);
const VISA = id(21);
const SETUP = id(22);
const HIDDEN = id(23);
const PHONES = ["971507451001", "971507451002", "971507451003", "971507451004", "971507451005", "971507451006"];

let owner;
let dbTurn;
let lib;
let JP; // juris-prime-legal's id (the database's own when it has one)
const createdOrgs = [];
const formIds = [];

const jpForm = async (over = {}) => {
  const f = await lib.createLeadForm(JP, { employeeId: STAFF_JP }, { name: "Visa ads", source: "Google Ads", mode: "manual", agentIds: [], passAfterMinutes: null, active: true, ...over });
  formIds.push(f.id);
  return f;
};
const sfsForm = async () => {
  const f = await lib.createLeadForm(SFS, { employeeId: STAFF_SFS }, { name: "Website", source: "Website", mode: "manual", agentIds: [], passAfterMinutes: null, active: true });
  formIds.push(f.id);
  return f;
};
const ad = {
  platform: "google",
  utmSource: "google",
  utmCampaign: "zephyr-visa-dec",
  clickId: "Cj0KCQ-test",
  clickIdKind: "gclid",
  adCampaignId: "2233",
  adId: "5544",
};
const lead = (token, over = {}) =>
  lib.captureLead(token, { name: "Sara Khan", phone: PHONES[0], email: null, message: "I need a visa", consentContact: true, service: "zephyr visa", ...ad, ...over });
const leadRow = async (leadId) => (await owner.query(`select * from captured_leads where id = $1`, [leadId])).rows[0];
const contactOf = async (wa) => (await owner.query(`select * from contacts where wa_id = $1 and organization_id in ($2, $3)`, [wa, JP, SFS])).rows[0];
const openFiles = async (wa) =>
  (
    await owner.query(
      `select f.* from client_files f join contacts ct on ct.id = f.contact_id where ct.wa_id = $1 and f.closed_at is null`,
      [wa]
    )
  ).rows;

async function clear() {
  if (formIds.length) {
    await owner.query(`delete from captured_leads where form_id = any($1::uuid[])`, [formIds]);
    await owner.query(`delete from lead_forms where id = any($1::uuid[])`, [formIds]);
    formIds.length = 0;
  }
  // Contacts take their files and their history with them.
  await owner.query(`delete from conversations where contact_id in (select id from contacts where wa_id = any($1::text[]))`, [PHONES]);
  await owner.query(`delete from contacts where wa_id = any($1::text[])`, [PHONES]);
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261222)");
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'jla-sfs', 'SFS Like', '912221', '812221', 'Asia/Dubai')`,
    [SFS]
  );
  createdOrgs.push(SFS);
  const { rows: made } = await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'juris-prime-legal', 'JLA Legal', '912222', '812222', 'Asia/Dubai')
     on conflict (slug) do nothing returning id`,
    [id(2)]
  );
  createdOrgs.push(...made.map((r) => r.id));
  JP = (await owner.query(`select id from organizations where slug = 'juris-prime-legal'`)).rows[0].id;
  await owner.query(`delete from employees where id in ($1, $2)`, [STAFF_JP, STAFF_SFS]);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active)
     values ($1, $3, 'JLA1', 'Jana', '971500004511', true), ($2, $4, 'JLA2', 'Sam', '971500004512', true)`,
    [STAFF_JP, STAFF_SFS, JP, SFS]
  );
  await owner.query(`delete from desk_services where id in ($1, $2, $3)`, [VISA, SETUP, HIDDEN]);
  await owner.query(
    `insert into desk_services (id, organization_id, lane, name, fee_kind, active) values
       ($1, $4, 'visa', 'JLA Zephyr visa', 'staff_confirms', true),
       ($2, $4, 'setup', 'JLA Quokka company setup', 'staff_confirms', true),
       ($3, $4, 'setup', 'JLA Hidden service', 'staff_confirms', false)`,
    [VISA, SETUP, HIDDEN, JP]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

beforeEach(async () => {
  if (db.skip) return;
  await clear();
});

after(async () => {
  if (db.skip) return;
  try {
    await clear();
    await owner.query(`delete from desk_services where id in ($1, $2, $3)`, [VISA, SETUP, HIDDEN]);
    await owner.query(`delete from employees where id in ($1, $2)`, [STAFF_JP, STAFF_SFS]);
    await owner.query(`delete from organizations where id = any($1::uuid[])`, [createdOrgs]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261222)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

test("a JurisPrime lead with consent and a service opens an Enquiry file and links it", db, async () => {
  const f = await jpForm();
  const got = await lead(f.token);
  assert.ok(got.leadId, JSON.stringify(got));
  const row = await leadRow(got.leadId);
  assert.equal(row.platform, "google");
  assert.equal(row.utm_campaign, "zephyr-visa-dec");
  assert.equal(row.click_id, "Cj0KCQ-test");
  assert.equal(row.click_id_kind, "gclid");
  assert.equal(row.ad_campaign_id, "2233");
  assert.equal(row.ad_id, "5544");
  assert.ok(row.consent_contact_at);
  assert.equal(row.consent_marketing_at, null);
  assert.equal(row.service_id, VISA);
  assert.equal(row.is_b2b, false);
  const files = await openFiles(PHONES[0]);
  assert.equal(files.length, 1);
  assert.equal(row.file_id, files[0].id);
  assert.equal(files[0].lane, "visa");
  assert.equal(files[0].step, "V1");
  assert.equal(files[0].opened_by, "ai");
  assert.equal(files[0].service_id, VISA);
  assert.equal(files[0].summary, "From Visa ads: I need a visa");
  const c = await contactOf(PHONES[0]);
  assert.ok(c.consent_contact_at);
  assert.equal(c.first_touch.platform, "google");
  assert.equal(c.first_touch.form, "Visa ads");
  assert.equal(c.first_touch.utmCampaign, "zephyr-visa-dec");
});

test("a second lead from the same phone on the same lane links the open file, never a second", db, async () => {
  const f = await jpForm();
  const one = await lead(f.token);
  const two = await lead(f.token, { message: "Following up", service: "JLA Zephyr visa" });
  assert.equal((await openFiles(PHONES[0])).length, 1);
  assert.equal((await leadRow(two.leadId)).file_id, (await leadRow(one.leadId)).file_id);
  // Another lane is another file.
  const three = await lead(f.token, { service: "quokka" });
  const files = await openFiles(PHONES[0]);
  assert.equal(files.length, 2);
  assert.equal((await leadRow(three.leadId)).service_id, SETUP);
});

test("a JurisPrime form refuses a lead without contact consent, and keeps nothing", db, async () => {
  const f = await jpForm();
  const got = await lead(f.token, { consentContact: undefined, phone: PHONES[1] });
  assert.deepEqual(got, { refused: "Please tick that we may contact you." });
  assert.equal((await owner.query(`select count(*)::int as n from captured_leads where form_id = $1`, [f.id])).rows[0].n, 0);
  assert.equal(await contactOf(PHONES[1]), undefined);
});

test("the first touch is kept once; each consent keeps its earliest time", db, async () => {
  const f = await jpForm();
  await lead(f.token, { platform: "meta", clickId: "IwAR1", clickIdKind: "fbclid", utmSource: "facebook", utmCampaign: "first", service: undefined });
  const before = await contactOf(PHONES[0]);
  assert.equal(before.first_touch.platform, "meta");
  assert.equal(before.consent_marketing_at, null);
  await owner.query(`update contacts set consent_contact_at = now() - interval '3 days' where id = $1`, [before.id]);
  await lead(f.token, { consentMarketing: true });
  const mid = await contactOf(PHONES[0]);
  assert.equal(mid.first_touch.platform, "meta", "a later lead never overwrites the first touch");
  assert.equal(mid.first_touch.utmCampaign, "first");
  assert.ok(Date.now() - new Date(mid.consent_contact_at).getTime() > 2 * 86400000, "the earliest contact consent stays");
  assert.ok(mid.consent_marketing_at, "marketing consent arrives with the lead that gave it");
  await owner.query(`update contacts set consent_marketing_at = now() - interval '2 days' where id = $1`, [before.id]);
  await lead(f.token, { consentMarketing: true });
  const last = await contactOf(PHONES[0]);
  assert.ok(Date.now() - new Date(last.consent_marketing_at).getTime() > 86400000, "the earliest marketing consent stays");
});

test("a LinkedIn lead is marked as a business; a Google test lead is answered and not kept; a resent lead is kept once", db, async () => {
  const f = await jpForm();
  const li = await lead(f.token, { phone: PHONES[2], platform: "linkedin", clickId: "li-1", clickIdKind: "li_fat_id", service: undefined });
  assert.equal((await leadRow(li.leadId)).is_b2b, true);
  assert.deepEqual(await lead(f.token, { phone: PHONES[3], isTest: true }), { test: true });
  assert.equal(await contactOf(PHONES[3]), undefined);
  const first = await lead(f.token, { phone: PHONES[4], externalId: "google:abc" });
  assert.ok(first.leadId);
  assert.deepEqual(await lead(f.token, { phone: PHONES[4], externalId: "google:abc" }), { already: true });
  assert.equal((await owner.query(`select count(*)::int as n from captured_leads where form_id = $1 and external_id = 'google:abc'`, [f.id])).rows[0].n, 1);
});

test("a lead with no ad words takes its platform from the form's source", db, async () => {
  const f = await jpForm({ source: "Referral" });
  const got = await lib.captureLead(f.token, { name: "Rami", phone: PHONES[5], email: null, message: null, consentContact: true });
  assert.equal((await leadRow(got.leadId)).platform, "referral");
});

test("a non-JurisPrime form keeps the ad words but opens no file and asks for no consent", db, async () => {
  const f = await sfsForm();
  const got = await lead(f.token, { consentContact: undefined, platform: "linkedin", clickIdKind: "li_fat_id" });
  assert.ok(got.leadId, JSON.stringify(got));
  const row = await leadRow(got.leadId);
  assert.equal(row.platform, "linkedin");
  assert.equal(row.click_id, "Cj0KCQ-test");
  assert.equal(row.service_id, null);
  assert.equal(row.file_id, null);
  assert.equal(row.is_b2b, false);
  assert.equal(row.consent_contact_at, null);
  assert.equal((await openFiles(PHONES[0])).length, 0);
  // Its leads list and its form page are as before.
  const [listed] = await lib.capturedLeads(SFS, { employeeId: null, seesAll: true });
  assert.equal("ad" in listed, false);
  assert.deepEqual(await lib.leadFormPage(f.token), { businessName: "SFS Like", formName: "Website" });
});

test("a JurisPrime form page lists the active desk services; its leads say where they came from", db, async () => {
  const f = await jpForm();
  const page = await lib.leadFormPage(f.token);
  assert.equal(page.desk, true);
  const mine = page.services.filter((s) => [VISA, SETUP, HIDDEN].includes(s.id));
  assert.deepEqual(
    mine.map((s) => [s.id, s.name, s.lane]).sort(),
    [
      [VISA, "JLA Zephyr visa", "visa"],
      [SETUP, "JLA Quokka company setup", "setup"],
    ]
  );
  const got = await lead(f.token, { consentMarketing: true });
  const listed = (await lib.capturedLeads(JP, { employeeId: null, seesAll: true })).find((l) => l.id === got.leadId);
  assert.equal(listed.ad.platform, "google");
  assert.equal(listed.ad.campaign, "zephyr-visa-dec");
  assert.equal(listed.ad.adId, "5544");
  assert.equal(listed.ad.consentContact, true);
  assert.equal(listed.ad.consentMarketing, true);
  assert.equal(listed.ad.service, "JLA Zephyr visa");
  assert.equal(listed.ad.file.id, (await leadRow(got.leadId)).file_id);
  assert.equal(listed.ad.file.step, "Enquiry");
});

test("a click-to-WhatsApp ad keeps Meta's click id", db, async () => {
  const { rows } = await owner.query(`insert into contacts (organization_id, wa_id, display_name) values ($1, $2, 'Ad Chat') returning id`, [SFS, PHONES[5]]);
  const conv = (await owner.query(`insert into conversations (organization_id, contact_id, channel) values ($1, $2, 'whatsapp') returning id`, [SFS, rows[0].id])).rows[0].id;
  await lib.withTenant(SFS, () => lib.recordAdReferral(conv, { source_type: "ad", headline: "Visa in 5 days", ctwa_clid: "ARAk".padEnd(700, "x") }));
  const kept = (await owner.query(`select ad_referral from conversations where id = $1`, [conv])).rows[0].ad_referral;
  assert.equal(kept.headline, "Visa in 5 days");
  assert.equal(kept.ctwa_clid.length, 500);
  assert.ok(kept.ctwa_clid.startsWith("ARAk"));
});

test("the door refuses a JurisPrime lead without consent in plain words, and thanks a test lead", () => {
  const door = readFileSync(new URL("../src/routes/lead-forms-public.ts", import.meta.url), "utf8");
  assert.match(door, /"refused" in got\) return c\.json\(\{ error: got\.refused \}, 400\)/);
  assert.match(door, /"test" in got \|\| "already" in got\) return c\.json\(\{ ok: true \}/);
  assert.match(door, /leadFormPage\(token\)/);
});
