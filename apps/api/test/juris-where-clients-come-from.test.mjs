/**
 * Where clients come from (22 Dec 2026): for a JurisPrime business, per ad
 * platform — leads, files, paid files, fees, the admin's monthly ad spend, cost
 * per lead and per paying client, how fast a lead was first contacted, quotes
 * left unpaid — plus the lanes and a cross-sell rate. The ad files (Google and
 * Meta offline conversions, customer-match audiences) carry hashes and amounts
 * only: never a matter, a service name or a note, and nobody who opted out or
 * gave no marketing consent (except the exclusion list, which only stops ads).
 *
 * Pure rules always run. Real database: set AUDIT_TEST_OWNER_URL and
 * AUDIT_TEST_APP_URL (138 applied), run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §3
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildWhereClientsComeFrom, growthBucket, growthPeriod, isSpendMonth } from "@nexus/shared";
import {
  AD_FILES,
  adFileName,
  audienceCsv,
  conversionMoment,
  dubaiTime,
  googleConversionsCsv,
  hashEmail,
  hashPhone,
  hashPhoneE164,
  metaConversionsCsv,
} from "../src/lib/ad-files.ts";

const sha = (s) => createHash("sha256").update(s).digest("hex");

// ---------------------------------------------------------------------------
// Pure rules
// ---------------------------------------------------------------------------

test("a platform is one of five buckets; anything else is organic / other", () => {
  assert.equal(growthBucket("google"), "google");
  assert.equal(growthBucket("meta"), "meta");
  assert.equal(growthBucket("tiktok"), "tiktok");
  assert.equal(growthBucket("linkedin"), "linkedin");
  for (const v of ["organic", "referral", "other", null, undefined, "", "bing"]) assert.equal(growthBucket(v), "other", String(v));
  assert.equal(growthPeriod("last_month"), "last_month");
  assert.equal(growthPeriod("90d"), "90d");
  assert.equal(growthPeriod("forever"), "this_month", "an unknown period is this month");
});

test("a spend month is YYYY-MM, a real month", () => {
  assert.equal(isSpendMonth("2026-12"), true);
  assert.equal(isSpendMonth("2026-01"), true);
  for (const v of ["2026-13", "2026-00", "2026-1", "26-12", "2026-12-01", "", null, 202612, "1999-12"]) assert.equal(isSpendMonth(v), false, String(v));
});

const day = (s) => `${s}T08:00:00.000Z`;
const pure = (over = {}) =>
  buildWhereClientsComeFrom({
    period: "this_month",
    from: "2026-11-30T20:00:00.000Z",
    to: "2026-12-22T08:00:00.000Z",
    fromDay: "2026-12-01",
    toDay: "2026-12-22",
    now: new Date("2026-12-22T08:00:00.000Z"),
    months: ["2026-12-01"],
    leads: [],
    files: [],
    spend: [],
    crossSell: { clients: 0, crossSold: 0 },
    ...over,
  });

test("cost per paying client is spend over paid files; no spend or no paid client is null, never 0", () => {
  const paid = { platform: "google", lane: "setup", createdAt: day("2026-12-02"), quoteSentAt: null, paidOn: "2026-12-05", paidAed: 1000, closedAt: null };
  const r = pure({
    leads: [
      { platform: "google", createdAt: day("2026-12-02"), contactedAt: null },
      { platform: "google", createdAt: day("2026-12-03"), contactedAt: null },
    ],
    files: [paid, { ...paid, paidOn: "2026-12-06" }],
    spend: [{ platform: "google", amountAed: 900 }, { platform: "tiktok", amountAed: 300 }],
  });
  const g = r.platforms.find((p) => p.platform === "google");
  assert.equal(g.spendAed, 900);
  assert.equal(g.costPerLeadAed, 450);
  assert.equal(g.costPerClientAed, 450);
  const t = r.platforms.find((p) => p.platform === "tiktok");
  assert.equal(t.spendAed, 300);
  assert.equal(t.costPerLeadAed, null, "spend but no lead");
  assert.equal(t.costPerClientAed, null, "spend but no paid client");
  const o = r.platforms.find((p) => p.platform === "other");
  assert.equal(o.costPerClientAed, null, "no spend");
  assert.deepEqual(r.platforms.map((p) => p.platform), ["google", "meta", "tiktok", "linkedin", "other"]);
  assert.equal(r.total.spendAed, 1200);
  assert.equal(r.total.costPerClientAed, 600);
  assert.equal(r.spendEntered, true);
  assert.equal(pure().spendEntered, false);
});

test("the median first contact of an even count is the middle two's mean; a lead never contacted is left out", () => {
  const lead = (mins) => ({ platform: "meta", createdAt: day("2026-12-02"), contactedAt: mins == null ? null : new Date(Date.parse(day("2026-12-02")) + mins * 60e3).toISOString() });
  const r = pure({ leads: [lead(10), lead(40), lead(null), lead(20), lead(100)] });
  assert.equal(r.platforms.find((p) => p.platform === "meta").medianContactMinutes, 30);
  assert.equal(r.platforms.find((p) => p.platform === "google").medianContactMinutes, null);
});

test("hashes: SHA-256 of the phone's digits and of the trimmed, lower-cased email", () => {
  assert.equal(hashPhone("+971 50-000 0101"), sha("971500000101"));
  assert.equal(hashPhone(null), "");
  assert.equal(hashPhone("n/a"), "");
  // Google Customer Match hashes the phone in E.164, with the plus (22 Dec 2026).
  assert.equal(hashPhoneE164("+971 50-000 0101"), sha("+971500000101"));
  assert.equal(hashPhoneE164("00971500000101"), sha("+971500000101"));
  assert.equal(hashPhoneE164(null), "");
  assert.equal(hashEmail("  Gus@Example.COM "), sha("gus@example.com"));
  assert.equal(hashEmail(""), "");
  assert.equal(hashEmail("not an email"), "");
});

test("a conversion's time is noon in Dubai on the day paid, never before the click and never in the future", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  assert.equal(dubaiTime(conversionMoment("2026-12-10", null, now)), "2026-12-10 12:00:00+0400");
  // Clicked that afternoon: a minute after the click instead.
  assert.equal(dubaiTime(conversionMoment("2026-12-10", "2026-12-10T10:00:00Z", now)), "2026-12-10 14:01:00+0400");
  // Paid today, before noon: now.
  assert.equal(dubaiTime(conversionMoment("2026-12-22", null, new Date("2026-12-22T05:30:00Z"))), "2026-12-22 09:30:00+0400");
});

test("Google's file: its exact columns, Dubai time, the paid amount in AED, and a click id kept as it is", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  const csv = googleConversionsCsv([{ clickId: "-Cj0KCQ_abc", paidOn: "2026-12-10", paidAed: 5000, clickAt: null }], now);
  const lines = csv.split("\r\n");
  assert.equal(lines[0], "Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency", "no BOM, exact header");
  assert.equal(lines[1], "-Cj0KCQ_abc,Paid client,2026-12-10 12:00:00+0400,5000,AED", "a click id starting with '-' is not given a spreadsheet apostrophe");
  assert.equal(lines.length, 3);
  assert.equal(lines[2], "");
});

test("Meta's file: Purchase, unix time, value, hashed phone and email, fbc and ctwa_clid when known", () => {
  const now = new Date("2026-12-22T12:00:00Z");
  const csv = metaConversionsCsv(
    [
      { paidOn: "2026-12-10", paidAed: 3000, clickAt: "2026-12-01T06:00:00.000Z", phone: "971500000103", email: "M@x.ae", fbclid: "IwAR1", ctwaClid: null },
      { paidOn: "2026-12-11", paidAed: 400, clickAt: null, phone: "971500000104", email: null, fbclid: null, ctwaClid: "ctwa-1" },
    ],
    now
  );
  const lines = csv.split("\r\n");
  assert.equal(lines[0], "event_name,event_time,value,currency,phone,email,fbc,ctwa_clid");
  const at = Date.parse("2026-12-10T08:00:00Z") / 1000;
  assert.equal(lines[1], `Purchase,${at},3000,AED,${sha("971500000103")},${sha("m@x.ae")},fb.1.${Date.parse("2026-12-01T06:00:00.000Z")}.IwAR1,`);
  assert.equal(lines[2], `Purchase,${Date.parse("2026-12-11T08:00:00Z") / 1000},400,AED,${sha("971500000104")},,,ctwa-1`);
});

test("an audience file is two hash columns and nothing else, one row per person, none blank, in each platform's own form", () => {
  const rows = [
    { phone: "971500000101", email: null },
    { phone: "+971 500000101", email: null },
    { phone: null, email: null },
    { phone: null, email: "a@b.ae" },
  ];
  // Meta: digits only, its own column names.
  assert.deepEqual(audienceCsv(rows, "meta").split("\r\n"), ["phone,email", `${sha("971500000101")},`, `,${sha("a@b.ae")}`, ""]);
  // Google Customer Match: its template's column names, the phone hashed with its plus.
  assert.deepEqual(audienceCsv(rows, "google").split("\r\n"), ["Email,Phone", `,${sha("+971500000101")}`, `${sha("a@b.ae")},`, ""]);
});

test("file names are generic: what the file is and the date, never a matter or a service", () => {
  const on = new Date("2026-12-22T10:00:00Z");
  assert.equal(adFileName("audience-r4", on), "jp-audience-r4-quoted-2026-12-22.csv");
  assert.equal(adFileName("audience-r4", on, "google"), "jp-audience-r4-quoted-google-2026-12-22.csv");
  assert.equal(adFileName("audience-r4", on, "meta"), "jp-audience-r4-quoted-meta-2026-12-22.csv");
  assert.equal(adFileName("google-conversions", on), "jp-google-conversions-2026-12-22.csv");
  for (const f of Object.keys(AD_FILES)) assert.match(adFileName(f, on), /^jp-[a-z0-9-]+-2026-12-22\.csv$/, f);
  assert.deepEqual(Object.keys(AD_FILES).sort(), [
    "audience-exclusion", "audience-r3", "audience-r4", "audience-r6", "audience-r7", "google-conversions", "meta-conversions",
  ]);
});

// ---------------------------------------------------------------------------
// Real database
// ---------------------------------------------------------------------------

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `12222300-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const OTHER = id(2);
const FORM = id(3);
const OTHER_FORM = id(4);
// Clients
const G1 = id(11); // Google lead (gclid), two paid files: cross-sold
const G2 = id(12); // Google lead (gbraid), quoted 7 days ago, unpaid; has an email
const M1 = id(13); // no lead; first touch Meta; a paid LEGAL file; a new open file
const W1 = id(14); // a click-to-WhatsApp ad chat; paid; OPTED OUT
const T1 = id(15); // TikTok lead, never contacted
const O1 = id(16); // lead with no platform; quoted 20 days ago; NO marketing consent
const Q1 = id(17); // Meta lead; enquiry file quiet for 7 days
const R1 = id(18); // enquiry file 5 days old, but the client wrote after it opened
const X1 = id(19); // another business's client
// Files
const F1 = id(31);
const F2 = id(32);
const F3 = id(33);
const F4 = id(34);
const F5 = id(35);
const F6 = id(36);
const F7 = id(37);
const F8 = id(38);
const F9 = id(39);
const FX = id(40);
const SERVICE = id(51);

const NOW = new Date("2026-12-22T08:00:00.000Z"); // noon in Dubai
let owner;
let dbTurn;
let lib;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261223)");
  await owner.query(`delete from organizations where id in ($1, $2)`, [ORG, OTHER]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'wc-juris', 'Where Clients', '922231', '822231', 'Asia/Dubai'),
            ($2, 'wc-other', 'Other Firm', '922232', '822232', 'Asia/Dubai')`,
    [ORG, OTHER]
  );
  await owner.query(
    `insert into lead_forms (id, organization_id, name, source, mode, token) values
       ($1, $3, 'Ads', 'Website', 'one', repeat('w', 43)), ($2, $4, 'Ads', 'Website', 'one', repeat('x', 43))`,
    [FORM, OTHER_FORM, ORG, OTHER]
  );
  const C = `insert into contacts (id, organization_id, wa_id, display_name, first_touch, consent_marketing_at, reengagement_opted_out)
             values ($1, $2, $3, $4, $5::jsonb, $6::timestamptz, $7)`;
  const consent = "2026-12-01T00:00:00Z";
  await owner.query(C, [G1, ORG, "971500000101", "Gina", JSON.stringify({ platform: "meta" }), consent, false]);
  await owner.query(C, [G2, ORG, "971500000102", "Gus", null, consent, false]);
  await owner.query(C, [M1, ORG, "971500000103", "Mona", JSON.stringify({ platform: "meta" }), consent, false]);
  await owner.query(C, [W1, ORG, "971500000104", "Walid", null, consent, true]);
  await owner.query(C, [T1, ORG, "971500000105", "Tara", null, consent, false]);
  await owner.query(C, [O1, ORG, "971500000106", "Omar", null, null, false]);
  await owner.query(C, [Q1, ORG, "971500000107", "Quinn", null, consent, false]);
  await owner.query(C, [R1, ORG, "971500000108", "Rae", null, consent, false]);
  await owner.query(C, [X1, OTHER, "971500000109", "Xena", null, consent, false]);

  const L = `insert into captured_leads (organization_id, form_id, contact_id, name, phone, email, source, platform, click_id, click_id_kind, created_at, contacted_at)
             values ($1, $2, $3, $4, $5, $6, 'Website', $7, $8, $9, $10::timestamptz, $11::timestamptz)`;
  await owner.query(L, [ORG, FORM, G1, "Gina", "971500000101", null, "google", "-Cj0KCQ_g1", "gclid", "2026-12-05T06:00:00Z", "2026-12-05T06:30:00Z"]);
  await owner.query(L, [ORG, FORM, G2, "Gus", "971500000102", " Gus@Example.com ", "google", "GBr4id", "gbraid", "2026-12-08T06:00:00Z", "2026-12-08T08:00:00Z"]);
  await owner.query(L, [ORG, FORM, T1, "Tara", "971500000105", null, "tiktok", null, null, "2026-12-10T06:00:00Z", null]);
  await owner.query(L, [ORG, FORM, O1, "Omar", "971500000106", null, null, null, null, "2026-12-01T06:00:00Z", "2026-12-01T07:00:00Z"]);
  await owner.query(L, [ORG, FORM, Q1, "Quinn", "971500000107", null, "meta", "IwAR_q1", "fbclid", "2026-12-15T06:00:00Z", null]);
  // A lead from last month and another business's lead count nowhere this month.
  await owner.query(L, [ORG, FORM, T1, "Tara", "971500000105", null, "tiktok", null, null, "2026-11-20T06:00:00Z", null]);
  await owner.query(L, [OTHER, OTHER_FORM, X1, "Xena", "971500000109", null, "google", "Cj0_other", "gclid", "2026-12-05T06:00:00Z", null]);

  // Walid came from a click-to-WhatsApp ad; Mona's chat carries one too.
  const V = `insert into conversations (organization_id, contact_id, channel, ad_referral, opened_at) values ($1, $2, 'whatsapp', $3::jsonb, $4::timestamptz) returning id`;
  await owner.query(V, [ORG, W1, JSON.stringify({ source_type: "ad", headline: "Visa help", ctwa_clid: "ctwa-W1" }), "2026-12-03T06:00:00Z"]);
  await owner.query(V, [ORG, M1, JSON.stringify({ source_type: "ad", headline: "Talk to us", ctwa_clid: "ctwa-M1" }), "2026-11-25T06:00:00Z"]);
  const rae = (await owner.query(V, [ORG, R1, null, "2026-12-17T06:00:00Z"])).rows[0].id;
  await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, body, created_at)
     values ($1, $2, $3, 'inbound', 'contact', 'Any news?', '2026-12-18T06:00:00Z')`,
    [ORG, rae, R1]
  );

  await owner.query(`insert into desk_services (id, organization_id, lane, name, fee_kind) values ($1, $2, 'legal', 'Divorce consultation', 'lawyer_sets')`, [SERVICE, ORG]);
  const F = `insert into client_files (id, organization_id, contact_id, opened_by, lane, step, service_id, created_at, in_step_since,
                                       quote_aed, quote_sent_at, paid_aed, paid_on, closed_at, closed_reason, summary)
             values ($1, $2, $3, 'staff', $4, $5, $6, $7::timestamptz, $7::timestamptz, $8, $9::timestamptz, $10, $11::date, $12::timestamptz, $13, $14)`;
  await owner.query(F, [F1, ORG, G1, "setup", "B6", null, "2026-12-05T07:00:00Z", 5000, "2026-12-06T06:00:00Z", 5000, "2026-12-10", "2026-12-12T06:00:00Z", "completed", null]);
  await owner.query(F, [F6, ORG, G1, "attestation", "A6", null, "2026-12-16T07:00:00Z", 300, "2026-12-16T08:00:00Z", 300, "2026-12-20", "2026-12-21T06:00:00Z", "delivered", null]);
  await owner.query(F, [F2, ORG, G2, "visa", "V3", null, "2026-12-08T09:00:00Z", 2500, "2026-12-15T08:00:00Z", null, null, null, null, null]);
  await owner.query(F, [F3, ORG, M1, "legal", "L6", SERVICE, "2026-12-02T07:00:00Z", 3000, "2026-12-03T06:00:00Z", 3000, "2026-12-12", "2026-12-13T06:00:00Z", "completed", "Divorce: custody of two children"]);
  await owner.query(F, [F4, ORG, W1, "attestation", "A4", null, "2026-12-03T07:00:00Z", 400, "2026-12-04T06:00:00Z", 400, "2026-12-14", null, null, null]);
  await owner.query(F, [F5, ORG, O1, "setup", "B3", null, "2026-12-01T08:00:00Z", 8000, "2026-12-02T08:00:00Z", null, null, null, null, null]);
  await owner.query(F, [F7, ORG, Q1, "setup", "B1", null, "2026-12-15T07:00:00Z", null, null, null, null, null, null, null]);
  await owner.query(F, [F8, ORG, R1, "setup", "B1", null, "2026-12-17T07:00:00Z", null, null, null, null, null, null, null]);
  await owner.query(F, [F9, ORG, M1, "setup", "B1", null, "2026-12-21T07:00:00Z", null, null, null, null, null, null, null]);
  await owner.query(F, [FX, OTHER, X1, "setup", "B6", null, "2026-12-05T07:00:00Z", 9999, "2026-12-05T08:00:00Z", 9999, "2026-12-10", null, null, null]);

  await owner.query(
    `insert into ad_spend (organization_id, month, platform, amount_aed) values
       ($1, '2026-12-01', 'google', 1000), ($1, '2026-12-01', 'meta', 500), ($1, '2026-11-01', 'google', 9999),
       ($2, '2026-12-01', 'google', 77777)`,
    [ORG, OTHER]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id in ($1, $2)`, [ORG, OTHER]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261223)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const row = (r, platform) => r.platforms.find((p) => p.platform === platform);

test("this month, per platform: leads, files, paid files, fees, spend and what each paying client cost", db, async () => {
  const r = await lib.whereClientsComeFrom(ORG, "this_month", NOW);
  assert.equal(r.period, "this_month");
  assert.deepEqual(r.months, ["2026-12-01"]);
  const g = row(r, "google");
  assert.deepEqual(
    { leads: g.leads, filesOpened: g.filesOpened, paidFiles: g.paidFiles, feesAed: g.feesAed, spendAed: g.spendAed, costPerLeadAed: g.costPerLeadAed, costPerClientAed: g.costPerClientAed },
    { leads: 2, filesOpened: 3, paidFiles: 2, feesAed: 5300, spendAed: 1000, costPerLeadAed: 500, costPerClientAed: 500 },
    "Gina's lead is Google though her first touch says Meta: the lead's platform wins"
  );
  const m = row(r, "meta");
  assert.equal(m.leads, 2, "Quinn's lead and Walid's click-to-WhatsApp chat");
  assert.equal(m.filesOpened, 4);
  assert.equal(m.paidFiles, 2, "Mona by her first touch, Walid by his ad chat");
  assert.equal(m.feesAed, 3400);
  assert.equal(m.spendAed, 500);
  assert.equal(m.costPerClientAed, 250);
  const t = row(r, "tiktok");
  assert.equal(t.leads, 1, "last month's TikTok lead is not this month's");
  assert.equal(t.spendAed, 0);
  assert.equal(t.costPerClientAed, null);
  const o = row(r, "other");
  assert.equal(o.leads, 1);
  assert.equal(o.filesOpened, 2);
  assert.equal(r.total.leads, 6);
  assert.equal(r.total.paidFiles, 4);
  assert.equal(r.total.feesAed, 8700, "the other business's 9,999 is not here");
  assert.equal(r.total.spendAed, 1500, "last month's spend and the other business's are not here");
});

test("median time to first contact, and quotes left unpaid after 3 and after 14 days", db, async () => {
  const r = await lib.whereClientsComeFrom(ORG, "this_month", NOW);
  assert.equal(row(r, "google").medianContactMinutes, 75, "30 and 120 minutes");
  assert.equal(row(r, "other").medianContactMinutes, 60);
  assert.equal(row(r, "tiktok").medianContactMinutes, null, "never contacted");
  assert.equal(r.total.medianContactMinutes, 60);
  assert.deepEqual([row(r, "google").unpaid3, row(r, "google").unpaid14], [1, 0], "Gus's quote is 7 days old");
  assert.deepEqual([row(r, "other").unpaid3, row(r, "other").unpaid14], [1, 1], "Omar's is 20 days old");
});

test("by lane, and the cross-sell rate", db, async () => {
  const r = await lib.whereClientsComeFrom(ORG, "this_month", NOW);
  const lane = (id) => r.lanes.find((l) => l.lane === id);
  assert.deepEqual(
    { opened: lane("setup").filesOpened, paid: lane("setup").paidFiles, fees: lane("setup").feesAed, u3: lane("setup").unpaid3, u14: lane("setup").unpaid14 },
    { opened: 5, paid: 1, fees: 5000, u3: 1, u14: 1 }
  );
  assert.equal(lane("legal").paidFiles, 1);
  assert.equal(lane("legal").name, "Legal consultation");
  assert.equal(lane("attestation").feesAed, 700);
  assert.equal(lane("visa").unpaid3, 1);
  assert.deepEqual(r.crossSell, { clients: 3, crossSold: 1, rate: 0.33 }, "Gina paid again within 90 days");
});

test("last month: spend with nobody paying is no cost per client, not 0", db, async () => {
  const r = await lib.whereClientsComeFrom(ORG, "last_month", NOW);
  assert.deepEqual(r.months, ["2026-11-01"]);
  const g = row(r, "google");
  assert.equal(g.spendAed, 9999);
  assert.equal(g.paidFiles, 0);
  assert.equal(g.costPerClientAed, null);
  assert.equal(row(r, "tiktok").leads, 1);
  const ninety = await lib.whereClientsComeFrom(ORG, "90d", NOW);
  assert.deepEqual(ninety.months, ["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"]);
  assert.equal(row(ninety, "google").spendAed, 10999);
});

test("spend counts only the window's days of a month; the month running now counts what was entered so far (review, 22 Dec 2026)", db, async () => {
  await owner.query(`insert into ad_spend (organization_id, month, platform, amount_aed) values ($1, '2026-09-01', 'google', 3000)`, [ORG]);
  try {
    const ninety = await lib.whereClientsComeFrom(ORG, "90d", NOW);
    // 23 Sep to 22 Dec: 8 of September's 30 days (800), all of November (9999), and December so far (1000).
    assert.equal(row(ninety, "google").spendAed, 11799);
    const month = await lib.whereClientsComeFrom(ORG, "this_month", NOW);
    assert.equal(row(month, "google").spendAed, 1000, "this month's figure is what was spent so far");
  } finally {
    await owner.query(`delete from ad_spend where organization_id = $1 and month = '2026-09-01'`, [ORG]);
  }
});

test("the new tables give the app no truncate, references or trigger, as 114's do not (review, 22 Dec 2026)", db, async () => {
  for (const t of ["ad_spend", "desk_followups"]) {
    for (const p of ["TRUNCATE", "REFERENCES", "TRIGGER"]) {
      const { rows } = await owner.query(`select has_table_privilege('nexus_app', $1, $2) as ok`, [t, p]);
      assert.equal(rows[0].ok, false, `${t} ${p}`);
    }
  }
});

test("ad spend: an admin sets, changes and removes a month; bad values are refused", db, async () => {
  await lib.setAdSpend(ORG, null, "2026-10", "linkedin", 250.5);
  await lib.setAdSpend(ORG, null, "2026-10", "linkedin", 300);
  const list = await lib.adSpend(ORG);
  const oct = list.filter((s) => s.month === "2026-10");
  assert.deepEqual(oct.map((s) => [s.platform, s.amountAed]), [["linkedin", 300]]);
  assert.ok(!list.some((s) => s.amountAed === 77777), "another business's spend is not listed");
  assert.equal(await lib.removeAdSpend(ORG, "2026-10", "linkedin"), true);
  assert.equal(await lib.removeAdSpend(ORG, "2026-10", "linkedin"), false);
  await assert.rejects(lib.setAdSpend(ORG, null, "2026-10", "linkedin", -1));
  await assert.rejects(lib.setAdSpend(ORG, null, "2026-10", "bing", 1));
});

test("Google conversions: paid files whose client's lead has a Google click id, this business only", db, async () => {
  const rows = await lib.googleConversionRows(ORG, "this_month", NOW);
  assert.deepEqual(
    rows.map((x) => [x.clickId, x.paidOn, x.paidAed]).sort(),
    [["-Cj0KCQ_g1", "2026-12-10", 5000], ["-Cj0KCQ_g1", "2026-12-20", 300]]
  );
  const csv = googleConversionsCsv(rows, NOW);
  assert.match(csv, /^Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency\r\n/);
  assert.match(csv, /-Cj0KCQ_g1,Paid client,2026-12-10 12:00:00\+0400,5000,AED/);
  assert.doesNotMatch(csv, /Cj0_other|9999/);
});

test("Meta conversions: paid clients with marketing consent who did not opt out, hashed", db, async () => {
  const rows = await lib.metaConversionRows(ORG, "this_month", NOW);
  const csv = metaConversionsCsv(rows, NOW);
  assert.equal(rows.length, 3, "Gina twice and Mona; Walid opted out");
  assert.ok(csv.includes(sha("971500000101")));
  assert.ok(csv.includes(sha("971500000103")));
  assert.ok(!csv.includes(sha("971500000104")), "Walid opted out");
  assert.ok(!csv.includes("971500000103"), "no phone in the clear");
  assert.match(csv, /ctwa-M1/, "Mona's click-to-WhatsApp id");
  assert.doesNotMatch(csv, /Divorce|custody|Legal/i);
});

test("audiences: consent and no opt-out only, the exclusion list all paid clients; hashes and nothing else", db, async () => {
  const hashes = async (list) => audienceCsv(await lib.audienceRows(ORG, list, NOW), "meta");
  const lines = async (list) => (await hashes(list)).split("\r\n").filter(Boolean).slice(1);
  assert.deepEqual(await lines("r3"), [`${sha("971500000107")},`], "Quinn is quiet; Rae wrote; Mona's file is a day old");
  assert.deepEqual(await lines("r4"), [`${sha("971500000102")},${sha("gus@example.com")}`], "Gus; Omar gave no marketing consent");
  assert.deepEqual(await lines("r6"), [`${sha("971500000101")},`], "Gina has no open file; Mona has one; Walid opted out");
  assert.deepEqual((await lines("r7")).sort(), [`${sha("971500000101")},`, `${sha("971500000103")},`].sort());
  assert.deepEqual(
    (await lines("exclusion")).sort(),
    [`${sha("971500000101")},`, `${sha("971500000103")},`].sort(),
    "Walid opted out: no audience file carries him, not even the exclusion list (spec, review 22 Dec 2026)"
  );
  for (const list of ["r3", "r4", "r6", "r7", "exclusion"]) {
    const csv = await hashes(list);
    assert.ok(csv.startsWith("phone,email\r\n"), list);
    assert.doesNotMatch(csv, /Divorce|custody|Legal|Mona|Gina|971500000/i, list);
  }
});
