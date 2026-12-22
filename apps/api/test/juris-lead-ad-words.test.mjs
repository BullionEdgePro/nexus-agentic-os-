/**
 * A lead keeps the ad it came from (22 Dec 2026): the lead-form door reads
 * UTM words, click ids, consent and the service asked for, and understands
 * Google Ads' lead-form webhook and Meta's field_data as Zapier/Make pass
 * them. A plain lead still parses exactly as before.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §1
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseLeadInput, matchDeskService, platformFromSource } from "@nexus/shared";

const base = { name: "Sara Khan", phone: "0501112233" };

test("a plain lead parses exactly as before, with no ad words added", () => {
  assert.deepEqual(parseLeadInput({ ...base, message: "Golden visa" }), {
    lead: { name: "Sara Khan", phone: "971501112233", email: null, message: "Golden visa" },
  });
  assert.deepEqual(parseLeadInput({ name: "Omar", email: "omar@x.ae" }), { lead: { name: "Omar", phone: null, email: "omar@x.ae", message: null } });
});

test("UTM words and a Google click id: platform google, kind gclid", () => {
  const { lead } = parseLeadInput({
    ...base,
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "golden-visa-dec",
    utm_content: "ad-a",
    utm_term: "golden visa dubai",
    gclid: "Cj0KCQ-abc",
  });
  assert.equal(lead.platform, "google");
  assert.equal(lead.clickId, "Cj0KCQ-abc");
  assert.equal(lead.clickIdKind, "gclid");
  assert.equal(lead.utmSource, "google");
  assert.equal(lead.utmMedium, "cpc");
  assert.equal(lead.utmCampaign, "golden-visa-dec");
  assert.equal(lead.utmContent, "ad-a");
  assert.equal(lead.utmTerm, "golden visa dubai");
});

test("each click id names its platform", () => {
  const kind = (body) => {
    const { lead } = parseLeadInput({ ...base, ...body });
    return [lead.platform, lead.clickIdKind];
  };
  assert.deepEqual(kind({ gbraid: "g1" }), ["google", "gbraid"]);
  assert.deepEqual(kind({ wbraid: "w1" }), ["google", "wbraid"]);
  assert.deepEqual(kind({ fbclid: "IwAR1" }), ["meta", "fbclid"]);
  assert.deepEqual(kind({ ttclid: "E.C.P" }), ["tiktok", "ttclid"]);
  assert.deepEqual(kind({ li_fat_id: "abc-123" }), ["linkedin", "li_fat_id"]);
  // A click id wins over a utm_source that says something else.
  assert.deepEqual(kind({ utm_source: "newsletter", fbclid: "IwAR2" }), ["meta", "fbclid"]);
});

test("without a click id, utm_source names the platform; an unknown one names none", () => {
  const platform = (s) => parseLeadInput({ ...base, utm_source: s }).lead.platform;
  assert.equal(platform("facebook"), "meta");
  assert.equal(platform("ig"), "meta");
  assert.equal(platform("Instagram"), "meta");
  assert.equal(platform("tiktok"), "tiktok");
  assert.equal(platform("linkedin"), "linkedin");
  assert.equal(platform("google"), "google");
  assert.equal(platform("newsletter"), undefined);
});

test("long words are cut to fit what the database keeps", () => {
  const { lead } = parseLeadInput({ ...base, utm_campaign: "c".repeat(400), gclid: "g".repeat(900), campaign_id: "9".repeat(200) });
  assert.equal(lead.utmCampaign.length, 200);
  assert.equal(lead.clickId.length, 500);
  assert.equal(lead.adCampaignId.length, 80);
});

test("consent: true, 'true', 'yes', 'on' and '1' count; anything else does not", () => {
  for (const v of [true, "true", "yes", "on", "1", 1, "YES"]) {
    const { lead } = parseLeadInput({ ...base, consent: v, marketing_consent: v });
    assert.equal(lead.consentContact, true, String(v));
    assert.equal(lead.consentMarketing, true, String(v));
  }
  for (const v of [false, "false", "no", "0", "", "off"]) {
    const { lead } = parseLeadInput({ ...base, consent: v, marketing_consent: v });
    assert.equal(lead.consentContact, undefined, String(v));
    assert.equal(lead.consentMarketing, undefined, String(v));
  }
});

test("the service asked for is kept as written", () => {
  assert.equal(parseLeadInput({ ...base, service: "  Golden visa " }).lead.service, "Golden visa");
});

test("Google Ads' lead-form webhook body", () => {
  const got = parseLeadInput({
    lead_id: "TeSter-123-ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    user_column_data: [
      { column_id: "FIRST_NAME", string_value: "Lina" },
      { column_id: "LAST_NAME", string_value: "Haddad" },
      { column_id: "PHONE_NUMBER", string_value: "+971 50 222 3344" },
      { column_id: "EMAIL", string_value: "Lina@Example.com" },
      { column_name: "Which service?", column_id: "SERVICE", string_value: "Company setup" },
      { column_name: "When do you need it?", column_id: "QUESTION_1", string_value: "This month" },
    ],
    api_version: "1.0",
    form_id: 1234,
    campaign_id: 2233445566,
    adgroup_id: 99887766,
    creative_id: 55443322,
    gcl_id: "Cj0KCQ-google",
    google_key: "secret",
    is_test: false,
  });
  const { lead } = got;
  assert.equal(lead.name, "Lina Haddad");
  assert.equal(lead.phone, "971502223344");
  assert.equal(lead.email, "lina@example.com");
  assert.equal(lead.platform, "google");
  assert.equal(lead.clickId, "Cj0KCQ-google");
  assert.equal(lead.clickIdKind, "gclid");
  assert.equal(lead.adCampaignId, "2233445566");
  assert.equal(lead.adGroupId, "99887766");
  assert.equal(lead.adId, "55443322");
  assert.equal(lead.externalId, "google:TeSter-123-ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  assert.equal(lead.service, "Company setup");
  assert.equal(lead.message, "When do you need it?: This month");
  assert.equal(lead.isTest, undefined);
  // Pressing submit on the platform's own form is asking to be contacted.
  assert.equal(lead.consentContact, true);
  assert.equal(lead.consentMarketing, undefined);
  assert.doesNotMatch(JSON.stringify(lead), /secret/, "the webhook key is never kept");
  const full = parseLeadInput({ user_column_data: [{ column_id: "FULL_NAME", string_value: "Omar Ali" }, { column_id: "EMAIL", string_value: "o@x.ae" }] });
  assert.equal(full.lead.name, "Omar Ali");
});

test("a Google test lead says so", () => {
  const { lead } = parseLeadInput({ lead_id: "t1", is_test: true, user_column_data: [{ column_id: "FULL_NAME", string_value: "Test" }, { column_id: "EMAIL", string_value: "t@x.ae" }] });
  assert.equal(lead.isTest, true);
});

test("Meta's field_data as Zapier/Make pass it", () => {
  const { lead } = parseLeadInput({
    leadgen_id: "1029384756",
    ad_id: "120200",
    adset_id: "120201",
    campaign_id: "120202",
    field_data: [
      { name: "full_name", values: ["Ahmed Saleh"] },
      { name: "phone_number", values: ["+971503334455"] },
      { name: "email", values: ["ahmed@x.ae"] },
      { name: "service", values: ["Golden visa"] },
      { name: "what_is_your_budget?", values: ["AED 10,000"] },
    ],
  });
  assert.equal(lead.name, "Ahmed Saleh");
  assert.equal(lead.phone, "971503334455");
  assert.equal(lead.email, "ahmed@x.ae");
  assert.equal(lead.platform, "meta");
  assert.equal(lead.adId, "120200");
  assert.equal(lead.adGroupId, "120201");
  assert.equal(lead.adCampaignId, "120202");
  assert.equal(lead.externalId, "meta:1029384756");
  assert.equal(lead.service, "Golden visa");
  assert.equal(lead.message, "what is your budget?: AED 10,000");
  assert.equal(lead.consentContact, true);
});

test("a Meta form's marketing question is marketing consent, never the consent to be contacted (review, 22 Dec 2026)", () => {
  const meta = (answer) =>
    parseLeadInput({
      leadgen_id: "55",
      field_data: [
        { name: "full_name", values: ["Sara Ali"] },
        { name: "phone_number", values: ["+971503334466"] },
        { name: "marketing_consent", values: [answer] },
      ],
    }).lead;
  assert.equal(meta("No").consentContact, true, "a no to offers is still a yes to being contacted");
  assert.equal(meta("No").consentMarketing, undefined);
  assert.equal(meta("Yes").consentMarketing, true);
  const offers = parseLeadInput({
    leadgen_id: "56",
    field_data: [
      { name: "full_name", values: ["Sara Ali"] },
      { name: "phone_number", values: ["+971503334466"] },
      { name: "i_agree_to_receive_offers", values: ["Yes"] },
    ],
  }).lead;
  assert.equal(offers.consentMarketing, true);
  assert.equal(offers.consentContact, true);
});

test("a click id is letters, digits, - _ and . starting with a letter or digit; anything else is not kept (review, 22 Dec 2026)", () => {
  for (const bad of ["=HYPERLINK(\"http://x\")", "-1+1", "+cmd", "@SUM(A1)", "abc def", "abc;rm"]) {
    const { lead } = parseLeadInput({ ...base, gclid: bad });
    assert.equal(lead.clickId, undefined, bad);
    assert.equal(lead.clickIdKind, undefined, bad);
  }
  assert.equal(parseLeadInput({ ...base, gclid: "Cj0KCQ-abc_9" }).lead.clickId, "Cj0KCQ-abc_9");
  assert.equal(parseLeadInput({ ...base, ttclid: "E.C.P.v3_x" }).lead.clickId, "E.C.P.v3_x");
});

test("a desk service is matched by its id or by the words of its name", () => {
  const services = [
    { id: "aaaaaaaa-0000-4000-8000-000000000001", name: "Golden Visa (10 years)" },
    { id: "aaaaaaaa-0000-4000-8000-000000000002", name: "Mainland company setup" },
    { id: "aaaaaaaa-0000-4000-8000-000000000003", name: "Free zone company setup" },
  ];
  assert.equal(matchDeskService(services, "aaaaaaaa-0000-4000-8000-000000000002"), services[1].id);
  assert.equal(matchDeskService(services, "golden visa"), services[0].id);
  assert.equal(matchDeskService(services, "Golden Visa (10 years)"), services[0].id);
  assert.equal(matchDeskService(services, "free zone"), services[2].id);
  assert.equal(matchDeskService(services, "mainland"), services[1].id);
  assert.equal(matchDeskService(services, "company setup"), null, "two services fit equally: none is guessed");
  assert.equal(matchDeskService(services, "divorce"), null);
  assert.equal(matchDeskService(services, ""), null);
  assert.equal(matchDeskService([], "golden visa"), null);
});

test("a form's own source names a platform when the lead carries none", () => {
  assert.equal(platformFromSource("Google Ads"), "google");
  assert.equal(platformFromSource("Facebook lead ad"), "meta");
  assert.equal(platformFromSource("Instagram"), "meta");
  assert.equal(platformFromSource("TikTok"), "tiktok");
  assert.equal(platformFromSource("LinkedIn"), "linkedin");
  assert.equal(platformFromSource("Referral"), "referral");
  assert.equal(platformFromSource("Website"), "organic");
  assert.equal(platformFromSource("Open house QR"), "other");
});
