/**
 * The off-plan search (26 Dec 2026), shared by the CRM and the agency website:
 * place, developer, type, bedrooms, price, handover, payment plan and how much
 * is built, as Bayut's project search has. Pure; no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NO_OFFPLAN_FILTER, bedroomsOf, offPlanAreas, offPlanChips, offPlanChoices, offPlanMapUrl, offPlanOnWebsite, offPlanShareText, offPlanShown,
  parseOffPlan, planLabel, planSplit, publicOffPlan, typesLabel,
} from "@nexus/shared";

const plan = (booking, construction, handover, postHandover = 0) => ({ booking, construction, handover, postHandover, postHandoverMonths: postHandover ? 24 : 0 });
const project = (over) => ({ ...parseOffPlan({ name: "X", plan: plan(10, 50, 40) }).value, id: over.name, source: "own", externalRef: null, createdAt: "2026-12-01T00:00:00.000Z", ...over });
const projects = [
  project({ name: "Lagoon Views", developer: "Damac", area: "Damac Lagoons", handover: "2028-Q2", startingPriceAed: 1250000, bedrooms: "Studio to 3", propertyTypes: ["apartment", "penthouse"], plan: plan(10, 50, 0, 40), percentComplete: 20, createdAt: "2026-12-03T00:00:00.000Z" }),
  project({ name: "Creek Tower", developer: "Emaar", area: "Dubai Creek Harbour", handover: "2027-Q4", startingPriceAed: 2100000, bedrooms: "2-4", propertyTypes: ["apartment"], plan: plan(20, 60, 20), percentComplete: 50, createdAt: "2026-12-05T00:00:00.000Z" }),
  project({ name: "Palm Villas", developer: "emaar", area: "Dubai South", locationText: "Golf District, Dubai South, Dubai", handover: "2030-Q1", startingPriceAed: 5200000, bedrooms: "5, 6", propertyTypes: ["villa"], status: "launching", percentComplete: 0, createdAt: "2026-12-04T00:00:00.000Z" }),
  project({ name: "Sheet One", developer: null, area: null, handover: null, startingPriceAed: null, bedrooms: null, plan: null, createdAt: "2026-12-02T00:00:00.000Z" }),
  project({ name: "Gone Gardens", developer: "Binghatti", area: "JVC", handover: "2029-Q1", startingPriceAed: 750000, bedrooms: "1", propertyTypes: ["apartment"], status: "sold_out", plan: plan(5, 45, 50), percentComplete: 80 }),
];
const found = (f) => offPlanShown(projects, { ...NO_OFFPLAN_FILTER, ...f }).map((p) => p.name);

test("bedrooms are read the way people write them", () => {
  assert.deepEqual(bedroomsOf("Studio to 3"), [0, 1, 2, 3]);
  assert.deepEqual(bedroomsOf("1, 2, 3"), [1, 2, 3]);
  assert.deepEqual(bedroomsOf("2-4"), [2, 3, 4]);
  assert.deepEqual(bedroomsOf("1 bed to 3 bedrooms"), [1, 2, 3]);
  assert.deepEqual(bedroomsOf("1BR – 2BR"), [1, 2]);
  assert.deepEqual(bedroomsOf("Studio & 1 BHK"), [0, 1]);
  assert.ok(bedroomsOf("4+").includes(7));
  assert.deepEqual(bedroomsOf("On request"), []);
  assert.deepEqual(bedroomsOf(null), []);
});

test("with nothing picked: what is selling or launching, newest first", () => {
  assert.deepEqual(found({}), ["Creek Tower", "Palm Villas", "Lagoon Views", "Sheet One"]);
  assert.deepEqual(found({ status: "selling" }), ["Creek Tower", "Lagoon Views", "Sheet One"]);
  assert.deepEqual(found({ status: "launching" }), ["Palm Villas"]);
  assert.equal(found({ status: "all" }).length, 5);
});

test("words: every one must match, in the project, developer, area or full location", () => {
  assert.deepEqual(found({ q: "emaar villas" }), ["Palm Villas"]);
  assert.deepEqual(found({ q: "  EMAAR " }), ["Creek Tower", "Palm Villas"]);
  assert.deepEqual(found({ q: "golf district" }), ["Palm Villas"]);
  assert.deepEqual(found({ q: "emaar lagoons" }), []);
});

test("area, developer, type, bedrooms and price", () => {
  assert.deepEqual(found({ area: "damac lagoons" }), ["Lagoon Views"]);
  assert.deepEqual(found({ developer: "Emaar" }), ["Creek Tower", "Palm Villas"], "however it is capitalised");
  assert.deepEqual(found({ type: "penthouse" }), ["Lagoon Views"]);
  assert.deepEqual(found({ beds: [0] }), ["Lagoon Views"]);
  assert.deepEqual(found({ beds: [1, 4] }), ["Creek Tower", "Lagoon Views"]);
  assert.deepEqual(found({ beds: [5] }), ["Palm Villas"], "5 is five or more");
  assert.deepEqual(found({ priceMin: 1300000 }), ["Creek Tower", "Palm Villas"]);
  assert.deepEqual(found({ priceMin: 1000000, priceMax: 2100000 }), ["Creek Tower", "Lagoon Views"], "a price on request is left out of a price search");
});

test("handover by, the payment plan and how much is built", () => {
  assert.deepEqual(found({ handoverBy: 2028 }), ["Creek Tower", "Lagoon Views"]);
  assert.deepEqual(found({ plan: "post_handover" }), ["Lagoon Views"]);
  assert.deepEqual(found({ plan: "booking_10" }), ["Palm Villas", "Lagoon Views"]);
  assert.deepEqual(found({ split: "60/40" }), ["Palm Villas", "Lagoon Views"], "booking and construction / handover and after");
  assert.deepEqual(found({ split: "80/20" }), ["Creek Tower"]);
  assert.deepEqual(found({ built: "under_25" }), ["Palm Villas", "Lagoon Views"]);
  assert.deepEqual(found({ built: "25_50" }), ["Creek Tower"]);
  assert.deepEqual(found({ built: "50_75" }), ["Creek Tower"]);
  assert.deepEqual(found({ built: "over_75", status: "all" }), ["Gone Gardens"]);
});

test("a plan read from 60/40 alone does not pass for a small booking", () => {
  const p = project({ name: "Sheet Two", plan: plan(0, 60, 40) });
  assert.deepEqual(offPlanShown([p], { ...NO_OFFPLAN_FILTER, plan: "booking_10" }), []);
});

test("the order: handover soonest, price up or down, unknown ones last", () => {
  assert.deepEqual(found({ sort: "handover" }), ["Creek Tower", "Lagoon Views", "Palm Villas", "Sheet One"]);
  assert.deepEqual(found({ sort: "price-up" }), ["Lagoon Views", "Creek Tower", "Palm Villas", "Sheet One"]);
  assert.deepEqual(found({ sort: "price-down" }), ["Palm Villas", "Creek Tower", "Lagoon Views", "Sheet One"]);
  assert.equal(projects[0].name, "Lagoon Views", "the list it was given is left as it was");
  assert.deepEqual(offPlanShown(projects.map(publicOffPlan), NO_OFFPLAN_FILTER).map((p) => p.name), ["Lagoon Views", "Creek Tower", "Palm Villas", "Sheet One"], "with no dates, the order it came in");
});

test("each filter is a chip that takes itself off", () => {
  const f = { ...NO_OFFPLAN_FILTER, q: "creek", area: "JVC", beds: [1, 0], priceMax: 2000000, split: "60/40", built: "over_75", status: "all", sort: "handover" };
  const chips = offPlanChips(f);
  assert.deepEqual(chips.map((c) => c.label), ['"creek"', "JVC", "Studio", "1 bed", "Up to AED 2,000,000", "60/40 plan", "Over 75% complete", "All, with sold out"]);
  assert.deepEqual(chips.find((c) => c.label === "Studio").clear, { beds: [1] });
  const cleared = chips.reduce((x, c) => ({ ...x, ...offPlanChips(x).find((y) => y.key === c.key).clear }), f);
  assert.deepEqual(cleared, { ...NO_OFFPLAN_FILTER, sort: "handover" });
  assert.deepEqual(offPlanChips(NO_OFFPLAN_FILTER), []);
});

test("the pickers offer what the projects have", () => {
  const c = offPlanChoices(projects);
  assert.deepEqual(c.areas, ["Damac Lagoons", "Dubai Creek Harbour", "Dubai South", "JVC"]);
  assert.deepEqual(c.developers, ["Binghatti", "Damac", "Emaar"]);
  assert.deepEqual(c.types.map((t) => t.key), ["apartment", "villa", "penthouse"]);
  assert.deepEqual(c.splits, ["50/50", "60/40", "80/20"]);
  assert.deepEqual(c.years, [2027, 2028, 2029, 2030]);
});

test("the areas: a count, the lowest price and a map, no area last", () => {
  const areas = offPlanAreas(projects);
  assert.deepEqual(areas.map((a) => [a.name, a.count, a.priceFrom]), [["Damac Lagoons", 1, 1250000], ["Dubai Creek Harbour", 1, 2100000], ["Dubai South", 1, 5200000], ["JVC", 1, 750000], ["Area not given", 1, null]]);
  assert.match(areas[3].mapUrl, /^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=JVC%2C%20Dubai$/);
  assert.equal(offPlanMapUrl({ name: "A", area: "B", locationText: "Al Reem Island, Abu Dhabi" }), "https://www.google.com/maps/search/?api=1&query=Al%20Reem%20Island%2C%20Abu%20Dhabi");
});

test("the short words: the split, the types, and no plan is said as Plan on request", () => {
  assert.equal(planSplit(plan(10, 50, 0, 40)), "60/40");
  assert.equal(planSplit(null), null);
  assert.equal(planLabel(null), "Plan on request");
  assert.equal(typesLabel(["penthouse", "apartment"]), "Apartments & Penthouses");
  assert.match(offPlanShareText(projects[3], "SFS"), /Payment plan: Plan on request|Payment plan: on request/i);
});

test("the website gets the public fields only, of projects switched on and still to be sold", () => {
  const p = project({ name: "Secret", notes: "staff only", sourceUrl: "https://internal.test/x", externalRef: "R1" });
  const out = publicOffPlan(p);
  for (const k of ["notes", "sourceUrl", "externalRef", "source", "onWebsite", "createdAt"]) assert.equal(k in out, false, k);
  assert.equal(offPlanOnWebsite(p), true);
  assert.equal(offPlanOnWebsite({ ...p, onWebsite: false }), false);
  assert.equal(offPlanOnWebsite({ ...p, status: "sold_out" }), false);
});

test("a thousand projects are searched in a blink", () => {
  const many = Array.from({ length: 1000 }, (_, i) => ({ ...projects[i % 5], id: String(i) }));
  const t = performance.now();
  for (let i = 0; i < 10; i++) offPlanShown(many, { ...NO_OFFPLAN_FILTER, q: "emaar", beds: [2], split: "80/20", sort: "price-up" });
  assert.ok((performance.now() - t) / 10 < 50);
});
