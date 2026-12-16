/**
 * SFS staff CRM piece 4 (7 Dec 2026): "Write it for me" in the add form, and
 * the price check against SFS's own listings. The writer is tested without the
 * model: what it is told, and what is kept of its answer.
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §4
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { listingFactsGap, listingRequest, listingSystemPrompt, readListing } from "../src/lib/listing-writer.ts";
import { priceCheckLine } from "../../../packages/shared/src/workflows/add-unit.ts";

const facts = {
  purpose: "rent",
  propertyType: "apartment",
  bedrooms: 2,
  bathrooms: 2,
  sizeSqft: 1200,
  furnishing: "unfurnished",
  community: "Dubai Marina",
  building: "Marina Gate 1",
  priceAed: 120000,
};

test("the helper waits for type, purpose, rooms and community", () => {
  assert.equal(listingFactsGap(facts), null);
  assert.equal(listingFactsGap({ ...facts, community: null }), "Fill type, rooms and community first.");
  assert.equal(listingFactsGap({ ...facts, bedrooms: null }), "Fill type, rooms and community first.");
  assert.equal(listingFactsGap({ ...facts, purpose: null }), "Fill type, rooms and community first.");
  assert.equal(listingFactsGap({ ...facts, propertyType: "office", bedrooms: null }), null, "an office has no bedrooms");
});

test("the writer is given only the facts entered, and the rules", () => {
  const request = listingRequest(facts);
  assert.match(request, /Dubai Marina/);
  assert.match(request, /Marina Gate 1/);
  assert.match(request, /2 bedrooms/);
  assert.match(request, /1,200 sq ft/);
  assert.match(request, /AED 120,000 a year/);
  assert.doesNotMatch(request, /undefined|null/);
  const studio = listingRequest({ ...facts, bedrooms: 0 });
  assert.match(studio, /studio/i);
  const system = listingSystemPrompt();
  for (const rule of [/only the facts/i, /phone/i, /link/i, /emoji/i, /capital/i, /100 characters/i, /JSON/]) assert.match(system, rule);
  // 10 Dec 2026: Bayut refused SFS listings for "a mismatch in property type between the tag and the title / description".
  assert.match(system, /never name another property type/i);
  assert.match(system, /bedrooms exactly as given/i);
});

test("a good answer is kept as title and description", () => {
  const reply = JSON.stringify({
    title: "Unfurnished 2 Bed Apartment in Marina Gate 1",
    description:
      "A two bedroom, two bathroom unfurnished apartment of 1,200 sq ft in Marina Gate 1, Dubai Marina. Available for yearly rent at AED 120,000.",
  });
  const out = readListing(`Here it is:\n${reply}`);
  assert.equal(out.title, "Unfurnished 2 Bed Apartment in Marina Gate 1");
  assert.ok(out.description.startsWith("A two bedroom"));
});

test("phone numbers, links, emails and emoji are taken out of the answer", () => {
  const out = readListing(
    JSON.stringify({
      title: "Lovely 2 Bed in Marina 🌊 call 0501234567",
      description:
        "Spacious two bedroom apartment in Dubai Marina. Visit https://example.com or email agent@example.com or call +971 50 123 4567 today ✨. Unfurnished and ready.",
    })
  );
  assert.doesNotMatch(out.title, /0501234567|🌊/);
  assert.doesNotMatch(out.description, /https?:|example\.com|@|123 4567|✨/);
  assert.match(out.description, /Unfurnished and ready\./);
});

test("a word after a full stop with no space is not taken for a link (review fix)", () => {
  const out = readListing(JSON.stringify({ title: "Two Bed Apartment in Dubai Marina", description: "A bright two bedroom apartment.Comfortable living in Dubai Marina, close to the water." }));
  assert.match(out.description, /apartment\.Comfortable living/);
});

test("an answer too short, or not JSON, is not used", () => {
  assert.equal(readListing("I cannot help with that."), null);
  assert.equal(readListing(JSON.stringify({ title: "Flat", description: "Nice flat." })), null);
});

test("a title longer than Bayut takes is cut at a word, within 100 characters", () => {
  const out = readListing(JSON.stringify({ title: "Spacious ".repeat(15).trim(), description: "x ".repeat(40) + "A real description of the apartment." }));
  assert.ok(out.title.length <= 100);
  assert.ok(!out.title.endsWith(" "));
});

test("price check: SFS's own listings like this, never a suggested price", () => {
  assert.equal(priceCheckLine([100000, 120000], 110000), "Not enough SFS listings like this to compare.");
  assert.equal(
    priceCheckLine([85000, 140000, 110000, 100000, 120000], 130000),
    "5 SFS listings like this: AED 85k – 140k, middle 110k · yours is above the middle"
  );
  assert.equal(priceCheckLine([1000000, 1500000, 2250000], 1500000), "3 SFS listings like this: AED 1M – 2.25M, middle 1.5M · yours is near the middle");
  assert.equal(priceCheckLine([90000, 100000, 110000], null), "3 SFS listings like this: AED 90k – 110k, middle 100k");
  assert.match(priceCheckLine([90000, 100000, 110000, 120000], 80000), /below the middle$/);
});

// Listing plus (16 Dec 2026): Bayut takes an Arabic title and description too (title.ar ≤ 100, description.ar ≤ 8000).
const EN = {
  title: "Unfurnished 2 Bed Apartment in Marina Gate 1",
  description: "A two bedroom, two bathroom unfurnished apartment of 1,200 sq ft in Marina Gate 1, Dubai Marina. Available for yearly rent.",
};

test("listing plus: the writer is asked for the same listing in Arabic, the same facts only", () => {
  const system = listingSystemPrompt();
  assert.match(system, /Arabic/);
  assert.match(system, /"titleAr"/);
  assert.match(system, /"descriptionAr"/);
});

test("listing plus: a good Arabic answer is kept beside the English, cleaned the same way", () => {
  const out = readListing(
    JSON.stringify({
      ...EN,
      titleAr: "شقة غير مفروشة من غرفتين في مارينا جيت 1",
      descriptionAr: "شقة غير مفروشة من غرفتي نوم وحمامين بمساحة 1,200 قدم مربع في مارينا جيت 1، دبي مارينا. للإيجار السنوي. اتصل 0501234567",
    })
  );
  assert.equal(out.title, EN.title);
  assert.equal(out.titleAr, "شقة غير مفروشة من غرفتين في مارينا جيت 1");
  assert.ok(out.descriptionAr.startsWith("شقة غير مفروشة"));
  assert.doesNotMatch(out.descriptionAr, /0501234567/, "no phone number in Arabic either");
});

test("listing plus: Arabic that is missing, not Arabic, or too short leaves the English alone", () => {
  assert.deepEqual(readListing(JSON.stringify(EN)), { ...EN, titleAr: null, descriptionAr: null });
  const english = readListing(JSON.stringify({ ...EN, titleAr: "Two bed apartment in the Marina", descriptionAr: EN.description }));
  assert.equal(english.titleAr, null);
  assert.equal(english.descriptionAr, null);
  const short = readListing(JSON.stringify({ ...EN, titleAr: "شقة", descriptionAr: "شقة جميلة" }));
  assert.equal(short.titleAr, null);
  assert.equal(short.descriptionAr, null);
  assert.equal(short.title, EN.title);
});

test("listing plus: an Arabic title longer than Bayut takes is cut at a word, within 100 characters", () => {
  const out = readListing(JSON.stringify({ ...EN, titleAr: "شقة فاخرة واسعة ".repeat(10).trim(), descriptionAr: "شقة واسعة ومشرقة في دبي مارينا مع إطلالة على المرسى. ".repeat(3) }));
  assert.ok(out.titleAr.length <= 100);
  assert.ok(out.titleAr.length >= 10);
});
