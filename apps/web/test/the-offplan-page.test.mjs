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
import { OffPlanCards, OffPlanEditor } from "@/app/deck/off-plan/offplan-view";

const project = {
  id: "p1", name: "Lagoon Views", developer: "Damac", area: "Damac Lagoons", handover: "2028-Q2", startingPriceAed: 1250000, bedrooms: "1-3",
  status: "selling", plan: { booking: 10, construction: 50, handover: 0, postHandover: 40, postHandoverMonths: 24 }, brochureUrl: "https://example.test/b.pdf", notes: null,
};
const cards = (props) => renderToStaticMarkup(createElement(OffPlanCards, { projects: [project], business: "SFS International", canEdit: false, onEdit() {}, onDelete() {}, ...props }));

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
  assert.match(cards({ projects: [] }), /No off-plan projects yet/);
  assert.match(cards({ projects: [], canEdit: true }), /Add the projects you sell/);
});

test("the editor shows the plan's running total and warns until it is 100%", () => {
  const html = renderToStaticMarkup(createElement(OffPlanEditor, { project: null, busy: false, message: "", onSave() {}, onCancel() {} }));
  for (const s of ["Project name", "Developer", "Area", "Handover", "Starting price (AED)", "Bedrooms", "Booking %", "During construction %", "On handover %", "After handover %", "Months after handover", "Brochure link"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  // Nothing typed yet: a calm hint, not a red warning (17 Dec QA).
  assert.match(html, /class="op-total hint"[^>]*>The four parts must add up to 100%/);
  assert.doesNotMatch(html, /Adds up to 0%/);
  const half = renderToStaticMarkup(createElement(OffPlanEditor, { project: { ...project, plan: { booking: 10, construction: 0, handover: 0, postHandover: 0 }, postHandoverMonths: 0 }, busy: false, message: "", onSave() {}, onCancel() {} }));
  assert.match(half, /class="op-total"[^>]*>Adds up to 10% — it must be 100%/);
  const edit = renderToStaticMarkup(createElement(OffPlanEditor, { project, busy: false, message: "", onSave() {}, onCancel() {} }));
  assert.match(edit, /Adds up to 100%/);
  assert.doesNotMatch(edit, /it must be 100%/);
});

test("the page is in the menu, loads the list and filters it", () => {
  const nav = readFileSync(new URL("../lib/nav.tsx", import.meta.url), "utf8");
  assert.match(nav, /href: "\/deck\/off-plan"/);
  // REM's Real estate management section (17 Dec 2026): the list, then its create form.
  assert.match(nav, /"\/deck\/off-plan", "\/deck\/off-plan\?new=1"/);
  const page = readFileSync(new URL("../app/deck/off-plan/page.tsx", import.meta.url), "utf8");
  assert.match(page, /getOffPlanProjects\(slug\)/);
  assert.match(page, /offPlanShown\(/);
  assert.match(page, /aria-label="Payment plan"/);
});
