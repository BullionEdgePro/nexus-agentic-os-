// Matchmaking, the pure rules (16 Dec 2026): what a buyer or tenant wants,
// matched against SFS's open units and every live listing, best first.
//
// Spec: docs/superpowers/specs/2026-12-16-matchmaking-design.md "Rules"
import { test } from "node:test";
import assert from "node:assert/strict";
import { matchUnits, matchCandidates, hasWants } from "@nexus/shared";

const wants = (over = {}) => ({
  purpose: "rent",
  budgetMinAed: null,
  budgetAed: 150_000,
  wantCommunities: [],
  wantPropertyTypes: [],
  wantBedroomsMin: null,
  wantBedroomsMax: null,
  unitIds: [],
  ...over,
});
const unit = (unitId, over = {}) => ({
  unitId,
  purpose: "rent",
  priceAed: 140_000,
  propertyType: "apartment",
  bedrooms: 2,
  place: "Golf Grand, Dubai Hills Estate",
  title: null,
  cover: null,
  agentName: "Nouman Hassan",
  canOpen: true,
  updatedAt: "2026-12-10T10:00:00.000Z",
  ...over,
});
const ids = (ms) => ms.map((m) => m.candidate.unitId);

test("no wants beyond purpose gives no matches", () => {
  const w = wants({ budgetAed: null });
  assert.equal(hasWants(w), false);
  assert.deepEqual(matchUnits(w, [unit("a")]), []);
  assert.equal(hasWants(wants()), true);
});

test("purpose, offered units and price over 10% of budget are dropped; up to 10% over is a stretch", () => {
  const m = matchUnits(wants({ unitIds: ["offered"] }), [
    unit("fits", { priceAed: 150_000 }),
    unit("stretch", { priceAed: 160_000 }),
    unit("too-dear", { priceAed: 166_000 }),
    unit("sale", { purpose: "sale" }),
    unit("offered"),
  ]);
  assert.deepEqual(ids(m), ["fits", "stretch"]);
  assert.equal(m[0].fit, "fits");
  assert.equal(m[0].overBy, null);
  assert.equal(m[1].fit, "stretch");
  assert.equal(m[1].overBy, 10_000);
});

test("below the budget from is dropped", () => {
  const m = matchUnits(wants({ budgetMinAed: 100_000 }), [unit("cheap", { priceAed: 90_000 }), unit("ok", { priceAed: 120_000 })]);
  assert.deepEqual(ids(m), ["ok"]);
});

test("types, bedrooms and communities drop units that are known not to fit", () => {
  const w = wants({ wantPropertyTypes: ["villa", "townhouse"], wantBedroomsMin: 3, wantBedroomsMax: 4, wantCommunities: ["damac lagoons", "Arabian  Ranches"] });
  const m = matchUnits(w, [
    unit("villa-lagoons", { propertyType: "villa", bedrooms: 4, place: "Malta, DAMAC Lagoons" }),
    unit("apartment", { propertyType: "apartment", bedrooms: 3, place: "DAMAC Lagoons" }),
    unit("two-bed", { propertyType: "villa", bedrooms: 2, place: "DAMAC Lagoons" }),
    unit("hills", { propertyType: "townhouse", bedrooms: 3, place: "Dubai Hills Estate" }),
    unit("ranches", { propertyType: "townhouse", bedrooms: 3, place: "Arabian Ranches 3" }),
  ]);
  assert.deepEqual(ids(m).sort(), ["ranches", "villa-lagoons"]);
});

test("a short community name finds the longer place, and a longer wanted name finds a short place", () => {
  const m1 = matchUnits(wants({ wantCommunities: ["Dubai Hills"] }), [unit("a", { place: "Golf Grand, Dubai Hills Estate" })]);
  assert.deepEqual(ids(m1), ["a"]);
  const m2 = matchUnits(wants({ wantCommunities: ["Dubai Marina, JBR"] }), [unit("b", { place: "Dubai Marina" })]);
  assert.deepEqual(ids(m2), ["b"]);
});

test("a fact the unit does not have keeps it, listed as not known, after the complete ones", () => {
  const m = matchUnits(wants({ wantBedroomsMin: 2 }), [
    unit("no-price", { priceAed: null }),
    unit("complete", { priceAed: 100_000 }),
  ]);
  assert.deepEqual(ids(m), ["complete", "no-price"]);
  assert.deepEqual(m[1].unknown, ["price"]);
  assert.deepEqual(m[0].unknown, []);
});

test("among fits, the price nearest the budget comes first; with no budget, the newest", () => {
  const m = matchUnits(wants(), [unit("far", { priceAed: 80_000 }), unit("near", { priceAed: 145_000 })]);
  assert.deepEqual(ids(m), ["near", "far"]);
  const n = matchUnits(wants({ budgetAed: null, wantBedroomsMin: 1 }), [
    unit("old", { updatedAt: "2026-12-01T00:00:00.000Z" }),
    unit("new", { updatedAt: "2026-12-12T00:00:00.000Z" }),
  ]);
  assert.deepEqual(ids(n), ["new", "old"]);
});

test("reasons say the bedrooms, place and price in words", () => {
  const [m] = matchUnits(wants(), [unit("a", { priceAed: 138_000 })]);
  assert.deepEqual(m.reasons, ["2 bed", "Golf Grand, Dubai Hills Estate", "AED 138,000 · inside budget"]);
  const [s] = matchUnits(wants(), [unit("b", { priceAed: 155_000, bedrooms: 0 })]);
  assert.deepEqual(s.reasons, ["Studio", "Golf Grand, Dubai Hills Estate", "AED 155,000 · AED 5,000 over budget"]);
});

test("candidates: the viewer's board units and every live listing, each unit once", () => {
  const boardUnit = {
    kind: "unit", id: "u1", purpose: "rent", priceAed: 120_000, propertyType: "apartment", bedrooms: 1,
    building: "Tower A", subCommunity: null, community: "JVC", bayutLocation: null, title: "Nice flat",
    photos: [{ id: "p1", width: 10, height: 10 }], agent: { id: "e1", name: "Aqib" }, updatedAt: "2026-12-11T00:00:00.000Z",
  };
  const unclassified = { ...boardUnit, id: "u0", purpose: null };
  const live = (unitId, over = {}) => ({
    unitId, canOpen: false, source: "bayut", title: "Live one", reference: "SFS-1", propertyType: "villa", bedrooms: 4,
    bathrooms: 5, sizeSqft: 3000, purpose: "sale", priceAed: 5_000_000, place: "Malta, DAMAC Lagoons", agentName: "Rinal",
    permitNumber: "1", onBayut: true, onDubizzle: true, cover: "https://img/1.jpg", updatedAt: "2026-12-09T00:00:00.000Z", ...over,
  });
  const c = matchCandidates([boardUnit, unclassified], [live("u1", { canOpen: true }), live("u2")], (unitId, id) => `/photo/${unitId}/${id}`);
  assert.deepEqual(c.map((x) => x.unitId), ["u1", "u2"]);
  assert.deepEqual(c[0], {
    unitId: "u1", purpose: "rent", priceAed: 120_000, propertyType: "apartment", bedrooms: 1, place: "Tower A, JVC",
    title: "Nice flat", cover: "/photo/u1/p1", agentName: "Aqib", canOpen: true, updatedAt: "2026-12-11T00:00:00.000Z",
    fresh: null, // listing plus (16 Dec 2026): new or cheaper this week
  });
  assert.equal(c[1].canOpen, false);
  assert.equal(c[1].cover, "https://img/1.jpg");
  assert.equal(c[1].place, "Malta, DAMAC Lagoons");
});
