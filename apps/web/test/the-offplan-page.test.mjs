/**
 * The Off-plan page (16 Dec 2026): the business's own off-plan projects as
 * cards - price, handover, the payment plan as a bar - with filters a buyer's
 * question maps to, a WhatsApp button per project, and for an admin Add,
 * Edit and Delete.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NO_OFFPLAN_FILTER, readOffPlanSheet } from "@nexus/shared";
import { OffPlanAreas, OffPlanCards, OffPlanEditor, OurOffPlanUnits } from "@/app/deck/off-plan/offplan-view";
import { OffPlanSearch } from "@/app/deck/off-plan/offplan-search";
import { LoadPreview, gridOf } from "@/app/deck/off-plan/load-projects";

const project = {
  id: "p1", name: "Lagoon Views", developer: "Damac", area: "Damac Lagoons", handover: "2028-Q2", startingPriceAed: 1250000, bedrooms: "1-3",
  status: "selling", plan: { booking: 10, construction: 50, handover: 0, postHandover: 40, postHandoverMonths: 24 }, brochureUrl: "https://example.test/b.pdf", notes: null,
  propertyTypes: ["apartment", "penthouse"], coverUrl: "https://img.test/a.jpg", percentComplete: 35, sizeFromSqft: 650, locationText: null, sourceUrl: null, onWebsite: true,
  source: "own", externalRef: null, createdAt: "2026-12-26T00:00:00.000Z",
};
const cards = (props) => renderToStaticMarkup(createElement(OffPlanCards, { projects: [project], business: "SFS International", canEdit: false, onEdit() {}, onDelete() {}, onWebsite() {}, ...props }));

test("a card: name, developer and area, from-price, handover, the plan as words and as a bar", () => {
  const html = cards({});
  for (const s of ["Lagoon Views", "Damac", "Damac Lagoons", "AED 1,250,000", "Q2 2028", "1-3", "Selling", "10% booking", "40% after handover over 24 months"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  assert.match(html, /class="op-bar"/);
  assert.match(html, /style="width:10%"/);
  assert.match(html, /style="width:40%"/);
  assert.match(html, /href="https:\/\/wa\.me\/\?text=Lagoon%20Views/);
  assert.match(html, /href="https:\/\/example\.test\/b\.pdf"[^>]*rel="noopener noreferrer"/);
  assert.doesNotMatch(html, />Edit</, "staff cannot change it");
});

test("an admin gets Edit and Delete; an empty list says what to do", () => {
  assert.match(cards({ canEdit: true }), />Edit</);
  assert.match(cards({ canEdit: true }), />Delete</);
  const page = readFileSync(new URL("../app/deck/off-plan/page.tsx", import.meta.url), "utf8");
  assert.match(page, /No off-plan projects yet/);
  assert.match(page, /Add the projects you sell/);
});

test("the editor shows the plan's running total and warns until it is 100%", () => {
  const html = renderToStaticMarkup(createElement(OffPlanEditor, { project: null, busy: false, message: "", onSave() {}, onCancel() {} }));
  for (const s of ["Project name", "Developer", "Area", "Handover", "Starting price (AED)", "Bedrooms", "Booking %", "During construction %", "On handover %", "After handover %", "Months after handover", "Brochure link"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  // Nothing typed yet: a calm hint, not a red warning (17 Dec QA).
  assert.match(html, /class="op-total hint"[^>]*>The four parts must add up to 100%/);
  assert.doesNotMatch(html, /Adds up to 0%/);
  const half = renderToStaticMarkup(createElement(OffPlanEditor, { project: { ...project, plan: { booking: 10, construction: 0, handover: 0, postHandover: 0, postHandoverMonths: 0 } }, busy: false, message: "", onSave() {}, onCancel() {} }));
  assert.match(half, /class="op-total"[^>]*>Adds up to 10%\. It must be 100%/);
  const edit = renderToStaticMarkup(createElement(OffPlanEditor, { project, busy: false, message: "", onSave() {}, onCancel() {} }));
  assert.match(edit, /Adds up to 100%/);
  assert.doesNotMatch(edit, /It must be 100%/);
});

test("the page is in the menu, loads the list and filters it", () => {
  const nav = readFileSync(new URL("../lib/nav.tsx", import.meta.url), "utf8");
  assert.match(nav, /href: "\/deck\/off-plan"/);
  // REM's Real estate management section (17 Dec 2026): the list, then its create form.
  assert.match(nav, /"\/deck\/off-plan", "\/deck\/off-plan\?new=1"/);
  const page = readFileSync(new URL("../app/deck/off-plan/page.tsx", import.meta.url), "utf8");
  assert.match(page, /getOffPlanProjects\(slug\)/);
  assert.match(page, /offPlanShown\(/);
  assert.match(page, /Bayut does not offer a Dev Connect link for CRMs yet/, "an honest line on where projects come from");
});

test("a card as Bayut shows it: photo, by developer, 60/40, types, % complete, a map (26 Dec 2026)", () => {
  const html = cards({});
  for (const s of ["by Damac", "From AED 1,250,000", ">60/40<", "Apartments &amp; Penthouses", "35% complete", "650 sq ft"]) assert.ok(html.includes(s), `missing ${s}`);
  assert.match(html, /<img src="https:\/\/img\.test\/a\.jpg" alt="" loading="lazy"[^>]*referrerPolicy="no-referrer"/i);
  assert.match(html, /href="https:\/\/www\.google\.com\/maps\/search\/\?api=1&amp;query=Damac%20Lagoons%2C%20Dubai"/);
  assert.doesNotMatch(html, /On website/, "only an admin has the switch");
  assert.match(cards({ canEdit: true }), /type="checkbox" checked=""[^>]*\/>On website/);
  const bare = cards({ projects: [{ ...project, plan: null, coverUrl: null, startingPriceAed: null, handover: null }] });
  assert.ok(bare.includes("Plan on request") && bare.includes("Price on request") && bare.includes("To be announced"));
  for (const look of ["cards", "list"]) assert.ok(cards({ look }).includes("Send on WhatsApp"));
  assert.ok(renderToStaticMarkup(createElement(OffPlanAreas, { projects: [project], onPick() {} })).includes("1 project · from AED 1,250,000"));
});

const search = (filter) => renderToStaticMarkup(createElement(OffPlanSearch, { projects: [project], filter: { ...NO_OFFPLAN_FILTER, ...filter }, onChange() {}, shown: 1, statuses: ["open", "all"] }));

test("the search: every filter, quick picks, chips that come off, a count (26 Dec 2026)", () => {
  const html = search({});
  for (const s of ["Area", "Developer", "Property type", "Price from (AED)", "Price up to (AED)", "Handover by", "Payment plan", "% complete", "Status", "Bedrooms", "Studio", "5+", "Sort by", "1 project"]) assert.ok(html.includes(s), `missing ${s}`);
  assert.match(html, /aria-pressed="false">60\/40</);
  assert.match(html, /aria-pressed="false">2028</);
  assert.doesNotMatch(html, /Clear all/);
  const on = search({ split: "60/40", beds: [0] });
  assert.match(on, /aria-pressed="true">60\/40</);
  assert.match(on, /aria-label="Remove Studio"/);
  assert.match(on, /Clear all/);
});

test("the sheet: pasted from Excel or a CSV, and the preview says what will not load (26 Dec 2026)", () => {
  assert.deepEqual(gridOf("Project\tArea\nA, B\tJVC"), [["Project", "Area"], ["A, B", "JVC"]]);
  assert.deepEqual(gridOf('Project,Area\n"A, B",JVC'), [["Project", "Area"], ["A, B", "JVC"]]);
  const { rows } = readOffPlanSheet(gridOf("Project\tPayment plan\tStarting price\nGood\t60/40\t1.2M\nHalf\t1% monthly\t\n\t60/40\t"));
  const html = renderToStaticMarkup(createElement(LoadPreview, { rows }));
  for (const s of ["Good", "1,200,000", "Ready", "Payment plan left out", "Will not load."]) assert.ok(html.includes(s), `missing ${s}`);
  assert.ok(html.indexOf("Will not load.") < html.indexOf("Ready"), "what needs a look is first");
});

test("the agency's own off-plan units on Bayut, in their own section (26 Dec 2026)", () => {
  const unit = { unitId: "u1", canOpen: true, title: "Bright 2-bed", priceAed: 1900000, place: "JVC", bedrooms: 2, sizeSqft: 1100, agentName: "Rida", cover: null };
  const draw = (listings, seesAll) => renderToStaticMarkup(createElement(OurOffPlanUnits, { listings, seesAll, cardHref: (id) => `/c/${id}` }));
  const html = draw([unit], true);
  for (const s of ["Our off-plan units on Bayut", "AED 1,900,000", "Listed by Rida", 'href="/c/u1"']) assert.ok(html.includes(s), `missing ${s}`);
  assert.ok(draw([], false).includes("None of your listings"));
});

test("no em dash in the words of these screens", () => {
  for (const f of ["off-plan/page.tsx", "off-plan/offplan-view.tsx", "off-plan/offplan-search.tsx", "off-plan/load-projects.tsx"]) {
    assert.doesNotMatch(readFileSync(new URL(`../app/deck/${f}`, import.meta.url), "utf8"), /\u2014/, f);
  }
});
