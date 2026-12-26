// A Bayut listing becomes a board card (5 Dec 2026): what each field turns into,
// and the listings that are left out. Pure; no database.
// Spec: docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md §4
import { test } from "node:test";
import assert from "node:assert/strict";
import { fromBayutListing, bayutImportPortals, BAYUT_IMPORT_PHOTOS } from "@nexus/shared";

/** A rent listing as Bayut's GET /v1/properties gives it (the docs' shapes). */
const listing = (over = {}) => ({
  id: 9123,
  reference: "SFS-R-1023",
  title: { en: "Furnished 1BR with Marina view", ar: null },
  description: { en: "A bright furnished one-bedroom apartment in Marina Gate 2, with a balcony.", ar: null },
  bedrooms: 1,
  bathrooms: 2,
  area: 812.5,
  area_unit: "sqft",
  price: 120000,
  purpose: { en: "To Rent", ar: null },
  category: { id: 4, title: { en: "Apartments" }, parent_title: "Residential" },
  rental_details: { rent_frequency: "yearly" },
  furnishing_status: "furnished",
  permit: { number: "71450012", status: "approved", comment: null },
  location: {
    id: 14550,
    title: { en: "Marina Gate 2" },
    breadcrumb: { en: ["UAE", "Dubai", "Dubai Marina", "Marina Gate", "Marina Gate 2"] },
  },
  user_detail: { id: 2886753, name: { en: "Rida Komal" } },
  images: [
    { url: "https://assets.bayut.com/listing-images/b.jpg", is_main: false },
    { url: "https://assets.bayut.com/listing-images/a.jpg", is_main: true },
  ],
  portals: [
    { id: 1, name: "bayut", state: "active" },
    { id: 2, name: "dubizzle", state: "draft" },
  ],
  updated_at: "2026-12-04T09:00:00.000000Z",
  ...over,
});

test("a rent listing: every field the card takes", () => {
  const card = fromBayutListing(listing());
  assert.deepEqual(card.fields, {
    reference: "Marina Gate 2 · SFS-R-1023",
    purpose: "rent",
    priceAed: 120000,
    title: "Furnished 1BR with Marina view",
    description: "A bright furnished one-bedroom apartment in Marina Gate 2, with a balcony.",
    bedrooms: 1,
    bathrooms: 2,
    sizeSqft: 812.5,
    furnishing: "furnished",
    propertyType: "apartment",
    permitNumber: "71450012",
    city: "Dubai",
    community: "Dubai Marina",
    subCommunity: "Marina Gate",
    building: "Marina Gate 2",
    bayutLocationId: 14550,
    bayutLocationName: "UAE › Dubai › Dubai Marina › Marina Gate › Marina Gate 2",
  });
  assert.equal(card.bayutId, "9123");
  assert.equal(card.bayutUserId, 2886753);
  assert.deepEqual(card.box, {
    bayutId: "9123",
    bayutReference: "SFS-R-1023",
    portals: { bayut: "active", dubizzle: "draft" },
    permitStatus: "approved",
    photos: ["https://assets.bayut.com/listing-images/a.jpg", "https://assets.bayut.com/listing-images/b.jpg"],
    updatedAt: "2026-12-04T09:00:00.000Z",
    completion: null,
    offPlan: false,
    v: 2,
  });
});

test("rent is kept as a year's rent; sale prices stay as they are", () => {
  const per = (rent_frequency) => fromBayutListing(listing({ price: 10000, rental_details: { rent_frequency } })).fields.priceAed;
  assert.equal(per("monthly"), 120000);
  assert.equal(per("weekly"), 520000);
  assert.equal(per("daily"), 3650000);
  assert.equal(per("yearly"), 10000);
  const sale = fromBayutListing(listing({ purpose: "sale", price: 2100000, rental_details: null }));
  assert.equal(sale.fields.purpose, "sale");
  assert.equal(sale.fields.priceAed, 2100000);
  assert.equal(fromBayutListing(listing({ purpose: { en: "For Sale" } })).fields.purpose, "sale");
});

test("a studio, odd counts, and the other furnishing words", () => {
  const f = fromBayutListing(listing({ bedrooms: -1, bathrooms: 99, furnishing_status: "semi-furnished" })).fields;
  assert.equal(f.bedrooms, 0);
  assert.equal(f.bathrooms, 50);
  assert.equal(f.furnishing, "semi_furnished");
  assert.equal(fromBayutListing(listing({ furnishing_status: "unfurnished" })).fields.furnishing, "unfurnished");
  assert.equal(fromBayutListing(listing({ furnishing_status: null })).fields.furnishing, null);
});

test("categories map to the board's types, by slug or by title", () => {
  const type = (category) => fromBayutListing(listing({ category })).fields.propertyType;
  assert.equal(type("villas"), "villa");
  assert.equal(type({ title: { en: "Townhouses" } }), "townhouse");
  assert.equal(type({ slug: "hotel-apartments" }), "apartment");
  assert.equal(type("penthouse"), "penthouse");
  assert.equal(type("offices"), "office");
  assert.equal(type("showrooms"), "shop");
  assert.equal(type("factories"), "warehouse");
  assert.equal(type("residential-plots"), "land");
  assert.equal(type("labour-camps"), "other");
  assert.equal(type(null), null);
});

test("a short breadcrumb: no sub-community or building; the reference falls back", () => {
  const card = fromBayutListing(
    listing({ location: { id: 77, breadcrumb: { en: ["UAE", "Dubai", "Jumeirah Village Circle"] } }, reference: "" })
  );
  assert.equal(card.fields.city, "Dubai");
  assert.equal(card.fields.community, "Jumeirah Village Circle");
  assert.equal(card.fields.subCommunity, null);
  assert.equal(card.fields.building, null);
  assert.equal(card.fields.reference, "Jumeirah Village Circle · Bayut 9123");
  assert.equal(card.box.bayutReference, null);
  const deep = fromBayutListing(
    listing({ location: { id: 78, breadcrumb: { en: ["UAE", "Dubai", "Downtown", "The Lofts", "The Lofts East", "Tower B"] } } })
  );
  assert.equal(deep.fields.building, "Tower B");
  assert.equal(deep.fields.subCommunity, "The Lofts");
});

test("plain strings are read as well as {en} objects", () => {
  const card = fromBayutListing(listing({ title: "Sea view", description: "Long enough words here.", permit: null, permit_number: "555" }));
  assert.equal(card.fields.title, "Sea view");
  assert.equal(card.fields.description, "Long enough words here.");
  assert.equal(card.fields.permitNumber, "555");
  assert.equal(card.box.permitStatus, null);
});

test("left out: no id, no purpose, or inactive on every portal", () => {
  assert.equal(fromBayutListing(listing({ id: null })), null);
  assert.equal(fromBayutListing(listing({ purpose: null })), null);
  assert.equal(fromBayutListing(listing({ purpose: { en: "Something else" } })), null);
  assert.equal(
    fromBayutListing(listing({ portals: [{ name: "bayut", state: "inactive" }, { name: "dubizzle", state: "inactive" }] })),
    null,
    "a listing taken down everywhere is not brought in"
  );
  assert.equal(fromBayutListing(listing({ portals: [] })), null, "nowhere at all");
  assert.equal(
    fromBayutListing(listing({ portals: [{ name: "bayut", state: "unpublished" }, { name: "dubizzle", state: "deleted" }] })),
    null,
    "deleted or unpublished in Profolio is off Bayut too (10 Dec 2026)"
  );
  assert.notEqual(fromBayutListing(listing({ portals: [{ name: "bayut", state: "pending" }] })), null, "waiting on the permit is on its way");
  assert.equal(fromBayutListing("nonsense"), null);
});

test("photos: the main one first, at most 30, only https URLs", () => {
  const images = Array.from({ length: 40 }, (_, i) => ({ url: `https://assets.bayut.com/i/${i}.jpg`, is_main: i === 5 }));
  images.push({ url: "javascript:alert(1)", is_main: false });
  const { photos } = fromBayutListing(listing({ images })).box;
  assert.equal(BAYUT_IMPORT_PHOTOS, 30);
  assert.equal(photos.length, 30);
  assert.equal(photos[0], "https://assets.bayut.com/i/5.jpg");
  assert.ok(photos.every((p) => p.startsWith("https://")));
});

test("long words are cut to what the card holds", () => {
  const card = fromBayutListing(
    listing({ reference: "R".repeat(400), title: { en: "T".repeat(500) }, location: { id: 1, breadcrumb: { en: ["UAE", "Dubai", "X".repeat(400)] } } })
  );
  assert.ok(card.fields.reference.length <= 120);
  assert.ok(card.fields.title.length <= 200);
  assert.ok(card.fields.bayutLocationName.length <= 300);
});

test("bayutImportPortals: where it is live, for the live_on chips", () => {
  assert.deepEqual(bayutImportPortals({ bayut: "active", dubizzle: "draft" }), ["bayut"]);
  assert.deepEqual(bayutImportPortals({ bayut: "active", dubizzle: "active" }), ["bayut", "dubizzle"]);
  assert.deepEqual(bayutImportPortals({ bayut: "gone", dubizzle: null }), []);
});

// 6 Dec 2026: Profolio keeps descriptions as HTML, and Bayut's permit status is
// a code word ("partially_invalid"). Staff read neither well.
import { bayutPermitWords, BAYUT_IMPORT_VERSION } from "@nexus/shared";

test("an HTML description becomes plain text: paragraphs, line breaks, bullets, entities", () => {
  const html =
    "<p>This 2-bedroom apartment&nbsp;is <strong>bright</strong> &amp; airy.</p>" +
    "<ul><li>Balcony</li><li>Pool &amp; gym</li></ul><p>Call us<br/>today &#8211; 7 days</p>";
  assert.equal(
    fromBayutListing(listing({ description: { en: html } })).fields.description,
    "This 2-bedroom apartment is bright & airy.\n\n• Balcony\n• Pool & gym\n\nCall us\ntoday – 7 days"
  );
});

test("a plain description is kept as written, its own line breaks too", () => {
  const plain = "Sea view, high floor.\nChiller free. 3 < 4 and 5 > 2.";
  assert.equal(fromBayutListing(listing({ description: { en: plain } })).fields.description, plain);
});

test("a description that is only tags is no description", () => {
  assert.equal(fromBayutListing(listing({ description: { en: "<p> </p><br>" } })).fields.description, null);
});

test("bayutPermitWords: Bayut's permit status in plain words", () => {
  assert.equal(bayutPermitWords("partially_invalid"), "Permit partly invalid");
  assert.equal(bayutPermitWords("valid"), "Permit valid");
  assert.equal(bayutPermitWords("approved"), "Permit approved");
  assert.equal(bayutPermitWords("invalid"), "Permit invalid");
  assert.equal(bayutPermitWords("PENDING_VERIFICATION"), "Permit pending verification");
  assert.equal(bayutPermitWords(null), null);
  assert.equal(bayutPermitWords("  "), null);
});

test("the import version is 2 or more: cards saved before it are copied again once", () => {
  assert.ok(BAYUT_IMPORT_VERSION >= 2);
  assert.equal(fromBayutListing(listing()).box.v, BAYUT_IMPORT_VERSION);
});

test("off-plan is what Bayut marks as not completed (26 Dec 2026)", () => {
  const box = (over) => fromBayutListing(listing(over)).box;
  assert.equal(box({ completion_status: "completed" }).offPlan, false);
  assert.deepEqual([box({ completion_status: "under-construction" }).offPlan, box({ completion_status: "under-construction" }).completion], [true, "under-construction"]);
  assert.equal(box({ completion_status: "Under Construction" }).offPlan, true);
  assert.equal(box({ completion_status: null, offplan_details: { sale_type: "resale" } }).offPlan, true);
  assert.equal(box({ completion_status: "completed", offplan_details: { sale_type: "new" } }).offPlan, false, "the status is asked first");
  assert.equal(box({ offplan_details: { sale_type: null } }).offPlan, false);
});
