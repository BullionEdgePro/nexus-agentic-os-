/**
 * The listing finder (16 Dec 2026): the listings live on Bayut or dubizzle this
 * viewer may see, filtered by rent or sale, type, area, price, bedrooms and size, shown as a
 * list, as photo cards, or grouped by area with a map link.
 * Spec: docs/superpowers/specs/2026-12-16-listing-finder-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { findListings, listingAreas, NO_FILTERS } from "@nexus/shared";
import { LiveListingsSection } from "@/app/deck/bayut/live-listings";

const l = (over) => ({
  unitId: over.unitId ?? "u", canOpen: true, source: "bayut", title: "A home", reference: "SFS-1", propertyType: "apartment",
  bedrooms: 2, bathrooms: 2, sizeSqft: 1100, purpose: "rent", priceAed: 100000, place: "Bloom Towers, JVC", community: "JVC",
  agentName: "Rinal", permitNumber: "1", onBayut: true, onDubizzle: false, cover: null, updatedAt: "2026-12-14T00:00:00Z",
  ...over,
});
const LIST = [
  l({ unitId: "a", purpose: "rent", priceAed: 90000, bedrooms: 1, sizeSqft: 800, community: "JVC" }),
  l({ unitId: "b", purpose: "rent", priceAed: 150000, bedrooms: 3, sizeSqft: 1800, community: "Dubai Marina", propertyType: "apartment" }),
  l({ unitId: "c", purpose: "sale", priceAed: 2500000, bedrooms: 4, sizeSqft: 4000, community: "Arabian Ranches", propertyType: "villa" }),
  l({ unitId: "d", purpose: "rent", priceAed: null, bedrooms: null, sizeSqft: null, community: null, place: null }),
];
const ids = (xs) => xs.map((x) => x.unitId);

test("no filters keeps everything, newest first", () => {
  assert.deepEqual(ids(findListings(LIST, NO_FILTERS)), ["a", "b", "c", "d"]);
});

test("rent or sale, type and area", () => {
  assert.deepEqual(ids(findListings(LIST, { ...NO_FILTERS, purpose: "sale" })), ["c"]);
  assert.deepEqual(ids(findListings(LIST, { ...NO_FILTERS, type: "villa" })), ["c"]);
  assert.deepEqual(ids(findListings(LIST, { ...NO_FILTERS, area: "dubai marina" })), ["b"]);
});

test("price, bedrooms and size ranges leave out what is not known", () => {
  assert.deepEqual(ids(findListings(LIST, { ...NO_FILTERS, priceMin: 100000, priceMax: 200000 })), ["b"]);
  assert.deepEqual(ids(findListings(LIST, { ...NO_FILTERS, bedsMin: 2 })), ["b", "c"]);
  assert.deepEqual(ids(findListings(LIST, { ...NO_FILTERS, bedsMax: 1 })), ["a"]);
  assert.deepEqual(ids(findListings(LIST, { ...NO_FILTERS, sizeMin: 1000, sizeMax: 2000 })), ["b"]);
});

test("sorted by price either way, unknown prices last", () => {
  assert.deepEqual(ids(findListings(LIST, { ...NO_FILTERS, sort: "price-up" })), ["a", "b", "c", "d"]);
  assert.deepEqual(ids(findListings(LIST, { ...NO_FILTERS, sort: "price-down" })), ["c", "b", "a", "d"]);
});

test("areas: each community with its count and price range, a map link, unknown last", () => {
  const areas = listingAreas(LIST.filter((x) => x.purpose === "rent"));
  assert.deepEqual(areas.map((a) => [a.name, a.count, a.priceMin, a.priceMax]), [
    ["Dubai Marina", 1, 150000, 150000],
    ["JVC", 1, 90000, 90000],
    ["Area not given", 1, null, null],
  ]);
  assert.equal(areas[0].mapUrl, "https://www.google.com/maps/search/?api=1&query=Dubai%20Marina%2C%20Dubai");
  assert.equal(areas[2].mapUrl, null);
});

test("the finder shows its filters and the three views", () => {
  const html = renderToStaticMarkup(createElement(LiveListingsSection, { listings: LIST, cardHref: (id) => `/c/${id}` }));
  for (const s of ["Rent", "Sale", "Any type", "Any area", "Price from", "Price up to", "Bedrooms from", "Size from", "List", "Photo cards", "Areas", "Newest first"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
});

test("on the Sale and Rent tabs only those show, and the rent-or-sale choice is gone (26 Dec 2026)", () => {
  const sale = renderToStaticMarkup(createElement(LiveListingsSection, { listings: LIST, cardHref: (id) => `/c/${id}`, purpose: "sale" }));
  assert.deepEqual([...sale.matchAll(/href="\/c\/(\w)"/g)].map((m) => m[1]), ["c"]);
  assert.doesNotMatch(sale, /Rent and sale|For sale</);
  const rent = renderToStaticMarkup(createElement(LiveListingsSection, { listings: LIST, cardHref: (id) => `/c/${id}`, purpose: "rent" }));
  assert.match(rent, /3 listings/);
});
