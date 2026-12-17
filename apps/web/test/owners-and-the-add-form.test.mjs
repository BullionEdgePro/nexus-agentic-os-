/**
 * SFS staff CRM pieces 3-4 (7 Dec 2026): the two-step Add unit form, the
 * Clients tab (property owners) and tags on a person.
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §3-4
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

import { listingGap } from "@/app/deck/workflow/board/listing-helper";
import { TagEditor } from "@/app/deck/clients/tag-editor";
import { NAV, NAV_GROUPS } from "@/lib/nav";
import { listingFactsFromDraft } from "@/app/deck/workflow/board/card-detail";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const facts = { purpose: "rent", propertyType: "apartment", bedrooms: 2, bathrooms: 2, sizeSqft: 1200, furnishing: null, community: "Dubai Marina", building: null, priceAed: 120000 };

test("Write it for me waits for type, purpose, rooms and community", () => {
  assert.equal(listingGap(facts), null);
  assert.equal(listingGap({ ...facts, community: null }), "Fill type, rooms and community first.");
  assert.equal(listingGap({ ...facts, bedrooms: null }), "Fill type, rooms and community first.");
  assert.equal(listingGap({ ...facts, propertyType: "office", bedrooms: null }), null, "an office has no bedrooms");
  assert.equal(listingGap({ ...facts, bedrooms: 0 }), null, "a studio counts as rooms");
});

test("Clients sits next to Customers, only for businesses with the workflow board", () => {
  const clients = NAV.find((n) => n.href === "/deck/clients");
  assert.ok(clients, "a Clients door");
  assert.equal(clients.label, "Clients");
  assert.equal(clients.needsWorkflow, true);
  // REM's Clients management section since 17 Dec 2026.
  const people = NAV_GROUPS.find((g) => g.title === "Clients management").hrefs;
  assert.equal(people.indexOf("/deck/clients"), people.indexOf("/deck/customers") + 1);
});

test("a person's tags offer the quick tags first and show which are on", () => {
  const html = renderToStaticMarkup(createElement(TagEditor, { tags: ["Urgent", "Golf view"], onSave: async (t) => t }));
  for (const t of ["Urgent", "To do", "Call back", "Viewing booked", "Hot", "Not interested", "Golf view"]) assert.match(html, new RegExp(`>${t}<`));
  assert.match(html, /aria-pressed="true"[^>]*>Urgent</);
  assert.match(html, /aria-pressed="false"[^>]*>To do</);
});

test("adding a unit opens the two-step form; deals keep the old one", () => {
  const panel = read("app/deck/workflow/board/board-panel.tsx");
  assert.match(panel, /adding\.kind === "unit" \? \(\s*<AddUnitForm/);
  assert.match(panel, /listUnitOnBayut\(slug, card\.id\)/, "List on Bayut is one server call");
});

test("Save says plainly whether it lists or keeps a draft", () => {
  const form = read("app/deck/workflow/board/add-unit-form.tsx");
  assert.match(form, /Save and list on Bayut/);
  assert.match(form, /Save as draft/);
  assert.match(form, /Still missing for Bayut/);
});

test("the unit window's Write it for me uses what is typed in the window now (7 Dec 2026)", () => {
  const card = { kind: "unit", purpose: "sale" };
  const draft = { propertyType: "villa", bedrooms: "4", bathrooms: "", sizeSqft: "3,200", furnishing: "furnished", community: " Arabian Ranches ", building: "", priceAed: "4,500,000", title: "", description: "" };
  assert.deepEqual(listingFactsFromDraft(card, draft), {
    purpose: "sale", propertyType: "villa", bedrooms: 4, bathrooms: null, sizeSqft: 3200, furnishing: "furnished",
    community: "Arabian Ranches", building: null, priceAed: 4500000,
  });
  assert.equal(listingFactsFromDraft(card, { ...draft, bedrooms: "two" }).bedrooms, null, "not a number is left out, never guessed");
  const detail = read("app/deck/workflow/board/card-detail.tsx");
  assert.match(detail, /<ListingHelper/);
});

test("listing plus: Arabic title and description, right to left, in the add form and the unit window; Write it for me fills them", () => {
  const form = read("app/deck/workflow/board/add-unit-form.tsx");
  assert.match(form, /Arabic title/);
  assert.match(form, /Arabic description/);
  assert.match(form, /dir="rtl"/);
  assert.match(form, /titleAr: titleAr\.trim\(\) \|\| null/);
  assert.match(form, /setTitleAr\(/);
  const detail = read("app/deck/workflow/board/card-detail.tsx");
  assert.match(detail, /key: "titleAr", label: "Arabic title/);
  assert.match(detail, /key: "descriptionAr", label: "Arabic description/);
  const helper = read("app/deck/workflow/board/listing-helper.tsx");
  assert.match(helper, /onWritten\(out\.title, out\.description, \{ titleAr: out\.titleAr \?\? null, descriptionAr: out\.descriptionAr \?\? null \}\)/);
});
