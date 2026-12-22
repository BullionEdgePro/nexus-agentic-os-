/**
 * Juris leads show their ad (22 Dec 2026): a JurisPrime form page asks the
 * blueprint's four things — name, WhatsApp number, service, a consent tick —
 * plus an optional marketing tick, and passes the page's UTM and click-id
 * words on with the lead. The Leads page shows a JurisPrime lead's platform,
 * campaign, ad, consent and the file it opened. Other businesses see neither.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §1
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { LeadFormPage } from "@/app/lead/[token]/lead-form";
import { LeadTable, LeadPanel } from "@/app/deck/leads/leads-table";

const services = [
  { id: "s1", name: "Golden visa", lane: "visa" },
  { id: "s2", name: "Mainland company setup", lane: "setup" },
];

test("a JurisPrime form: name, WhatsApp number, service and a required consent tick, plus a marketing tick", () => {
  const html = renderToStaticMarkup(
    createElement(LeadFormPage, { token: "T".repeat(43), apiUrl: "http://api", businessName: "Juris Prime Legal", formName: "Visa ads", desk: { services } })
  );
  for (const s of ["Juris Prime Legal", "Visa ads", "Your name", "WhatsApp number", "Which service?", "Golden visa", "Mainland company setup", "Something else",
    "You may contact me about my enquiry", "Send"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  assert.match(html, /<input[^>]*name="consent"[^>]*required|<input[^>]*required[^>]*name="consent"/);
  assert.match(html, /name="marketing_consent"/);
  assert.match(html, /<select[^>]*name="service"/);
  assert.match(html, /name="website"/, "the bot trap stays");
  assert.doesNotMatch(html, /What are you looking for\?/);
  assert.doesNotMatch(html, /name="email"/);
});

test("any other business's form is exactly as before", () => {
  const html = renderToStaticMarkup(createElement(LeadFormPage, { token: "T".repeat(43), apiUrl: "http://api", businessName: "SFS International", formName: "Open house" }));
  for (const s of ["consent", "marketing_consent", "Which service?", "WhatsApp number"]) assert.ok(!html.includes(s), `should not show ${s}`);
  assert.ok(html.includes("What are you looking for?"));
});

test("the form passes the page's UTM words and click ids on with the lead", () => {
  const src = readFileSync(new URL("../app/lead/[token]/lead-form.tsx", import.meta.url), "utf8");
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "gclid", "gbraid", "wbraid", "fbclid", "ttclid", "li_fat_id"]) {
    assert.ok(src.includes(`"${k}"`), `does not pass ${k}`);
  }
  assert.match(src, /window\.location\.search/);
  const page = readFileSync(new URL("../app/lead/[token]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /desk=\{/);
});

const lead = (over) => ({
  id: "l1", formName: "Visa ads", source: "Google Ads", name: "Sara Khan", phone: "971501112233", email: null, message: "Golden visa",
  contactId: "c1", returningCustomer: false, mode: "manual", assignedTo: null, assignedAt: null, contactedAt: null,
  createdAt: "2026-12-22T08:00:00Z", canTake: false, status: "uncontacted", subStatus: null, temperature: null, amountAed: null,
  statusChangedAt: "2026-12-22T08:00:00Z", unit: null, channel: null, ...over,
});
const ad = {
  platform: "google", campaign: "golden-visa-dec", adId: "5544", consentContact: true, consentMarketing: false, b2b: false,
  service: "Golden visa", file: { id: "f1", lane: "Visa services", step: "Enquiry", closed: false },
};

test("a JurisPrime lead shows its platform, campaign, ad, consent and the file it opened", () => {
  const html = renderToStaticMarkup(createElement(LeadTable, { leads: [lead({ ad })], selectedId: null, onOpen() {}, slug: "juris-prime-legal" }));
  for (const s of ["Google", "golden-visa-dec", "5544", "Consent ✓", "Golden visa", "Enquiry"]) assert.ok(html.includes(s), `missing ${s}`);
  assert.match(html, /href="\/deck\/desk\?f=f1&amp;business=juris-prime-legal"/);
  const panel = renderToStaticMarkup(
    createElement(LeadPanel, { lead: lead({ ad: { ...ad, consentMarketing: true, b2b: true } }), slug: "juris-prime-legal", viewerId: null, admin: true, team: [], onTake() {}, onContacted() {}, onAssign() {}, onClose() {} })
  );
  for (const s of ["Where it came from", "Google", "golden-visa-dec", "Consent ✓", "Offers ✓", "Business", "Open the file"]) assert.ok(panel.includes(s), `panel missing ${s}`);
});

test("a lead with no consent says so; a lead from another business shows nothing new", () => {
  const none = renderToStaticMarkup(createElement(LeadTable, { leads: [lead({ ad: { ...ad, consentContact: false, file: null } })], selectedId: null, onOpen() {} }));
  assert.ok(none.includes("No consent"));
  assert.doesNotMatch(none, /\/deck\/desk/);
  const other = renderToStaticMarkup(createElement(LeadTable, { leads: [lead({ source: "Website" })], selectedId: null, onOpen() {} }));
  for (const s of ["Consent", "ld-ad", "/deck/desk"]) assert.ok(!other.includes(s), `should not show ${s}`);
  const panel = renderToStaticMarkup(createElement(LeadPanel, { lead: lead({}), viewerId: null, admin: true, team: [], onTake() {}, onContacted() {}, onAssign() {}, onClose() {} }));
  assert.ok(!panel.includes("Where it came from"));
});

test("the Leads page passes its business to the table and the panel", () => {
  const page = readFileSync(new URL("../app/deck/leads/page.tsx", import.meta.url), "utf8");
  assert.match(page, /<LeadTable[^>]*slug=\{slug\}/);
  assert.match(page, /<LeadPanel[\s\S]{0,200}slug=\{slug\}/);
});
