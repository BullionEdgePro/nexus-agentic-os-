/**
 * The deal window says what the buyer wants and shows what fits (matchmaking,
 * 16 Dec 2026): budget from–to, bedrooms from–to, communities and types are
 * filled in like every other field and saved only when changed; Matches lists
 * the units and live listings that fit, best first, with an Offer button.
 * Spec: docs/superpowers/specs/2026-12-16-matchmaking-design.md "Screen"
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { REAL_ESTATE_WORKFLOW } from "@nexus/shared";
import { CardDetail, draftOf, unsavedChanges } from "@/app/deck/workflow/board/card-detail";

const render = (props) => renderToStaticMarkup(createElement(CardDetail, props));
const NOW = Date.parse("2026-12-16T08:00:00Z");
const AISHA = { id: "e1", name: "Aisha Khan" };

const unit = (over) => ({
  kind: "unit", id: "u0", step: "S9", inStepSince: "2026-12-10T00:00:00Z", reference: "Unit", community: "JVC", propertyType: "apartment",
  bedrooms: 2, purpose: "rent", priceAed: 95000, cheques: null, ejariReady: false, titleDeed: false, ownerDocs: false,
  formASignedOn: null, permitNumber: null, permitExpiresOn: null, liveOn: [], owner: null, agent: AISHA, notes: null, dealIds: [],
  updatedAt: "2026-12-12T00:00:00Z", title: null, description: null, sizeSqft: null, bathrooms: null, furnishing: null, city: "Dubai",
  subCommunity: null, building: null, parking: null, amenities: [], availableFrom: null, photos: [], bayutLocation: null,
  portals: { bayut: { wanted: false }, dubizzle: { wanted: false }, property_finder: { wanted: false } },
  ...over,
});
const deal = (over) => ({
  kind: "deal", id: "d1", step: "D4", inStepSince: "2026-12-15T00:00:00Z", contact: { id: "c1", name: "Omar" }, purpose: "rent",
  budgetAed: null, offerAed: null, ejariNumber: null, kycDone: false, formFSignedOn: null, dldTransferOn: null,
  dealValueAed: null, commissionAed: null, agent: AISHA, notes: null, unitIds: [], nextViewingAt: null,
  budgetMinAed: null, wantCommunities: [], wantPropertyTypes: [], wantBedroomsMin: null, wantBedroomsMax: null,
  ...over,
});
const live = (over) => ({
  unitId: "L1", canOpen: false, source: "bayut", title: "Bright 2-bed in JVC", reference: "SFS-1", propertyType: "apartment",
  bedrooms: 2, bathrooms: 2, sizeSqft: 1100, purpose: "rent", priceAed: 98000, place: "Bloom Towers, JVC", agentName: "Rinal",
  permitNumber: "1", onBayut: true, onDubizzle: false, cover: "https://img.example/1.jpg", updatedAt: "2026-12-14T00:00:00Z",
  ...over,
});
const board = (units = []) => ({
  units, deals: [], hidden: {}, hotWaiting: [], closed30: { let: 0, sold: 0, won: 0, commissionAed: 0 }, today: "2026-12-16",
  portalFeed: null, ornSet: false, agentBrns: {},
});
const props = (card, over = {}) => ({
  workflow: REAL_ESTATE_WORKFLOW, card, board: board(), history: [], now: NOW, timezone: "Asia/Dubai", origin: null, message: "",
  onSave: async () => true, onMove() {}, onCloseCard() {}, onLink() {}, onUnlink() {}, onDismiss() {},
  ...over,
});

test("the deal window has a What they want group with budget and bedrooms from–to, communities and types", () => {
  const html = render(props(deal({ budgetMinAed: 80000, budgetAed: 100000, wantCommunities: ["JVC", "Dubai Hills"], wantPropertyTypes: ["villa"] })));
  assert.match(html, /<h3>What they want<\/h3>/);
  for (const label of ["Budget from, AED", "Budget up to, AED", "Bedrooms from", "Bedrooms to", "Communities"]) assert.match(html, new RegExp(label));
  assert.match(html, /value="JVC, Dubai Hills"/);
  assert.match(html, /<input type="checkbox" checked="" value="villa"\/> Villa/);
  assert.doesNotMatch(html, /<h3>Money<\/h3>[\s\S]*Budget, AED/, "the budget moved to What they want");
});

test("a save sends communities and types as lists, only when they changed", () => {
  const card = deal({ wantCommunities: ["JVC"], wantPropertyTypes: [] });
  const draft = { ...draftOf(card), wantCommunities: " JVC ,  Dubai Hills,, ", wantPropertyTypes: "villa,townhouse", wantBedroomsMin: "2" };
  assert.deepEqual(unsavedChanges(card, draft, [], new Set(["wantCommunities", "wantPropertyTypes", "wantBedroomsMin"])), {
    changes: { wantCommunities: ["JVC", "Dubai Hills"], wantPropertyTypes: ["villa", "townhouse"], wantBedroomsMin: 2 },
  });
  const same = { ...draftOf(card), wantCommunities: "JVC" };
  assert.deepEqual(unsavedChanges(card, same, [], new Set(["wantCommunities"])), { changes: {} });
  assert.deepEqual(unsavedChanges(card, { ...draftOf(card), wantBedroomsMax: "2.5" }, [], new Set(["wantBedroomsMax"])), {
    problem: "Bedrooms to: a whole number, please.",
  });
});

test("Matches lists what fits, a colleague's live listing too, with reasons and an Offer button", () => {
  const card = deal({ budgetAed: 100000, wantBedroomsMin: 2, wantCommunities: ["JVC"] });
  const html = render(props(card, { board: board([unit({ id: "u1", title: "My JVC flat" })]), liveListings: [live()] }));
  assert.match(html, /<h3>Matches<\/h3>/);
  assert.match(html, /My JVC flat/);
  assert.match(html, /Bright 2-bed in JVC/);
  assert.match(html, /AED 95,000 · inside budget/);
  assert.match(html, /Listed by Rinal/);
  assert.equal((html.match(/>Offer<\/button>/g) ?? []).length, 2);
  assert.match(html, /src="https:\/\/img.example\/1.jpg"/);
});

test("a stretch says how far over; what does not fit is left out; nothing wanted says how to start", () => {
  const card = deal({ budgetAed: 100000 });
  const html = render(props(card, { liveListings: [live({ priceAed: 105000 }), live({ unitId: "L2", title: "Too dear", priceAed: 150000 })] }));
  assert.match(html, /AED 5,000 over budget/);
  assert.doesNotMatch(html, /Too dear/);

  const empty = render(props(deal({}), { liveListings: [live()] }));
  assert.match(empty, /Fill in What they want and Save to see units that fit\./);
  const none = render(props(deal({ budgetAed: 10 }), { liveListings: [live()] }));
  assert.match(none, /Nothing fits yet\./);
});

test("an offered live listing shows by name under Units offered, not as another agent's unit", () => {
  const html = render(props(deal({ unitIds: ["L1"], budgetAed: 100000 }), { liveListings: [live()] }));
  assert.match(html, /<h3>Units offered<\/h3>[\s\S]*Bright 2-bed in JVC[\s\S]*<h3>Matches/);
  assert.doesNotMatch(html, /listed by another agent/);
});

test("View as staff shows the matches without Offer buttons; at most six until Show all", () => {
  const many = Array.from({ length: 8 }, (_, i) => live({ unitId: `L${i}`, title: `Listing ${i}` }));
  const html = render(props(deal({ budgetAed: 100000 }), { liveListings: many, canEdit: false }));
  assert.doesNotMatch(html, />Offer<\/button>/);
  assert.equal((html.match(/class="wf-match"/g) ?? []).length, 6);
  assert.match(html, /Show all 8/);
});

test("listing plus: a match new this week or cheaper this week says so; photos are asked for without a referrer", () => {
  const card = deal({ budgetAed: 100000, wantBedroomsMin: 2, wantCommunities: ["JVC"] });
  const html = render(
    props(card, {
      board: board([unit({ id: "u1", title: "My JVC flat", fresh: "new" })]),
      liveListings: [live({ fresh: "price_drop" }), live({ unitId: "L2", title: "Quiet 2-bed in JVC" })],
    })
  );
  assert.match(html, /My JVC flat<span class="wf-match-fresh new">New<\/span>/);
  assert.match(html, /Bright 2-bed in JVC<span class="wf-match-fresh drop">Price dropped<\/span>/);
  assert.doesNotMatch(html, /Quiet 2-bed in JVC<span class="wf-match-fresh/);
  assert.match(html, /referrerPolicy="no-referrer"|referrerpolicy="no-referrer"/);
});
