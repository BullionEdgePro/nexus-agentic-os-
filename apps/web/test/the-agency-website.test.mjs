/**
 * The agency website (16 Dec 2026, like REM's agency site): a public page per
 * business with its advert-ready listings, its off-plan projects still
 * selling, a mortgage calculator and an enquiry form; and the console's
 * Website page where an admin switches it on. English only.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SiteListings, SiteOffPlanSection, MortgageCalculator, siteListingsShown } from "@/app/site/[slug]/site-view";
import { WebsiteSettingsCard } from "@/app/deck/website/website-card";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const unit = (over = {}) => ({
  id: "u1", title: "2BR with marina view", description: "Bright corner unit.", purpose: "sale", priceAed: 2150000, propertyType: "apartment",
  bedrooms: 2, bathrooms: 3, sizeSqft: 1280, furnishing: "furnished", community: "Dubai Marina", subCommunity: "Marina Gate 1",
  amenities: ["Pool"], photoIds: ["p1"], agent: { name: "Aisha Khan", brn: "45678", whatsapp: "971501112233" }, permitNumber: "7112345678", ...over,
});

test("a listing card: photo, price, beds, baths, size, area, the permit and the agent's BRN, WhatsApp and Enquire", () => {
  const html = renderToStaticMarkup(createElement(SiteListings, { listings: [unit()], slug: "sfs-international", apiUrl: "http://api.test", onEnquire() {} }));
  for (const s of ["Apartment", "2BR with marina view", "AED 2,150,000", "2 beds", "3 baths", "1,280 sq ft", "Marina Gate 1, Dubai Marina", "Permit 7112345678", "Aisha Khan", "BRN 45678", "Enquire"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  assert.ok(html.includes("http://api.test/site/sfs-international/photos/u1/p1.jpg"));
  assert.ok(html.includes("https://wa.me/971501112233?text="), "WhatsApp the agent");
  assert.ok(renderToStaticMarkup(createElement(SiteListings, { listings: [unit({ purpose: "rent", priceAed: 120000 })], slug: "s", apiUrl: "", onEnquire() {} })).includes("AED 120,000 / year"));
});

test("the filters: buy or rent, bedrooms, budget and words", () => {
  const all = [unit(), unit({ id: "u2", purpose: "rent", bedrooms: 1, priceAed: 90000, community: "JVC", title: "Studio-plus in JVC" }), unit({ id: "u3", bedrooms: null, propertyType: "Villa", priceAed: 6000000 })];
  const ids = (f) => siteListingsShown(all, { purpose: "any", minBeds: 0, maxPriceAed: null, q: "", ...f }).map((u) => u.id);
  assert.deepEqual(ids({}), ["u1", "u2", "u3"]);
  assert.deepEqual(ids({ purpose: "rent" }), ["u2"]);
  assert.deepEqual(ids({ minBeds: 2 }), ["u1"]);
  assert.deepEqual(ids({ maxPriceAed: 2500000 }), ["u1", "u2"]);
  assert.deepEqual(ids({ q: "jvc" }), ["u2"]);
});

test("the mortgage calculator shows the monthly payment and the one-off costs", () => {
  const html = renderToStaticMarkup(createElement(MortgageCalculator, { initialPrice: 1000000 }));
  for (const s of ["Mortgage calculator", "AED 4,447", "per month", "DLD fee (4%)", "AED 40,000", "estimate"]) assert.ok(html.includes(s), `missing ${s}`);
});

test("the public page reads the API, posts enquiries there, and is English only", () => {
  const page = read("../app/site/[slug]/page.tsx");
  assert.match(page, /\/site\/\$\{encodeURIComponent\(slug\)\}/);
  assert.match(page, /generateMetadata/);
  const view = read("../app/site/[slug]/site-view.tsx");
  assert.match(view, /\/enquiry`/);
  assert.match(view, /name="website"/, "a hidden field catches bots");
  assert.doesNotMatch(view + page, /[؀-ۿ]/, "no Arabic");
});

test("the Website page: an admin switches it on, sets a headline, and sees the link; staff see the link only", () => {
  const admin = renderToStaticMarkup(
    createElement(WebsiteSettingsCard, { settings: { enabled: true, headline: "Homes in Dubai", about: null, leadFormId: "f" }, link: "https://nexus.test/site/sfs-international", canEdit: true, busy: false, message: "", onSave() {} })
  );
  for (const s of ["The website is on", "https://nexus.test/site/sfs-international", "Headline", "About us", "Save"]) assert.ok(admin.includes(s), `missing ${s}`);
  const staff = renderToStaticMarkup(
    createElement(WebsiteSettingsCard, { settings: { enabled: false, headline: null, about: null, leadFormId: null }, link: "https://nexus.test/site/sfs-international", canEdit: false, busy: false, message: "", onSave() {} })
  );
  assert.ok(staff.includes("The website is off"));
  assert.ok(!staff.includes(">Save<"));
  const nav = read("../lib/nav.tsx");
  assert.match(nav, /href: "\/deck\/website"/);
});

test("an agency with nothing listed yet says so, never \"0 of 0\"", () => {
  const view = read("../app/site/[slug]/site-view.tsx");
  assert.match(view, /site\.listings\.length === 0 \?/);
  assert.match(view, /New properties are coming soon/);
});

test("off-plan projects on the website: the same search and cards, 24 at a time, an Enquire button (26 Dec 2026)", () => {
  const project = (i) => ({
    id: `p${i}`, name: `Project ${i}`, developer: "Emaar", area: "Dubai South", locationText: null, handover: null, startingPriceAed: 900000, bedrooms: "1-3", status: "selling",
    plan: null, brochureUrl: null, propertyTypes: ["apartment"], coverUrl: null, percentComplete: null, sizeFromSqft: null,
  });
  const draw = (over) => renderToStaticMarkup(createElement(SiteOffPlanSection, { first: Array.from({ length: 24 }, (_, i) => project(i)), total: 24, slug: "s", apiUrl: "", onEnquire() {}, ...over }));
  const html = draw({});
  for (const s of ["Off-plan projects", "Project 0", "by Emaar", "To be announced", "Plan on request", ">Enquire<", "24 projects"]) assert.ok(html.includes(s), `missing ${s}`);
  assert.doesNotMatch(html, /with sold out/, "the website never has sold-out ones to pick");
  assert.match(draw({ total: 300 }), /Loading all 300 projects/);
  assert.doesNotMatch(draw({ onEnquire: null }), />Enquire</);
  const more = draw({ first: Array.from({ length: 30 }, (_, i) => project(i)), total: 30 });
  assert.ok(more.includes("Show 6 more") && !more.includes("Project 24<"));
  const view = read("../app/site/[slug]/site-view.tsx");
  assert.match(view, /projectId: about\?\.projectId/);
});

test("the agency's own off-plan units have their own tab and tag (26 Dec 2026)", () => {
  const all = [unit(), unit({ id: "u2", offPlan: true })];
  assert.deepEqual(siteListingsShown(all, { purpose: "off-plan", minBeds: 0, maxPriceAed: null, q: "" }).map((u) => u.id), ["u2"]);
  assert.ok(renderToStaticMarkup(createElement(SiteListings, { listings: [all[1]], slug: "s", apiUrl: "", onEnquire() {} })).includes(">Off-plan<"));
});
