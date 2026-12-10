/**
 * The listing helper's check (10 Dec 2026). The owner: "put ai helper in all sfs
 * international realestate specially on listing to help employee everything be
 * reliable". Before a unit goes to Bayut, the helper reads what the staff member
 * entered and says, in plain words, what Bayut would refuse — the refusals SFS
 * actually met: a title or description saying another property type than the
 * unit's (Bayut: "mismatch in property type between the tag and the title /
 * description"), other bedrooms, the other purpose, contact details, lengths,
 * and the DLD permit (missing, or not the shape SFS's permits have), with the
 * reminder that Bayut checks size, bedrooms, price and building against it.
 * Each finding names the field and what to do; "stop" ones Bayut refuses.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { listingCheck } from "@/lib/workflow/listing-check";
import { ListingCheckList } from "@/app/deck/workflow/board/listing-helper";

const good = {
  purpose: "rent", propertyType: "apartment", bedrooms: 2, city: "Dubai", permitNumber: "71458203394",
  title: "Unfurnished 2 Bed Apartment in Dubai Marina",
  description: "A bright two bedroom apartment in Dubai Marina with a balcony, two bathrooms and a fitted kitchen, ready to move in.",
};
const stops = (over) => listingCheck({ ...good, ...over }).filter((f) => f.level === "stop");
const fields = (over) => stops(over).map((f) => f.field);

test("a listing that agrees with itself has nothing Bayut would refuse, and keeps the permit reminder", () => {
  const all = listingCheck(good);
  assert.deepEqual(all.filter((f) => f.level === "stop"), []);
  assert.ok(all.some((f) => f.level === "tip" && /size, bedrooms, price and building .*exactly as the permit/i.test(f.text)));
});

test("a title or description saying another type than the unit's is the refusal SFS met", () => {
  const t = stops({ title: "Spacious 4 Bed Townhouse in Damac Lagoons" , bedrooms: 4});
  assert.equal(t.length, 1);
  assert.equal(t[0].field, "title");
  assert.match(t[0].text, /says townhouse.*the unit is an apartment/i);
  assert.deepEqual(fields({ description: good.description.replace("apartment", "villa") }), ["description"]);
  assert.deepEqual(fields({ propertyType: "villa", title: "Modern 2 Bed Villa in Al Barari", description: "A villa with a garden and a pool, two bedrooms and a maid's room, close to schools and shops." }), []);
  assert.deepEqual(
    fields({ description: `${good.description} The community also has villas and townhouses nearby.` }),
    [],
    "the description may name other types while it says the unit's own"
  );
});

test("other bedrooms, the other purpose, contact details and lengths are each named", () => {
  assert.deepEqual(fields({ title: "Unfurnished 3 Bed Apartment in Dubai Marina" }), ["bedrooms"]);
  assert.deepEqual(fields({ title: "Studio Apartment in Dubai Marina" }), ["bedrooms"]);
  assert.deepEqual(fields({ title: "2 Bed Apartment for Sale in Dubai Marina" }), ["purpose"]);
  assert.deepEqual(fields({ description: `${good.description} Call 050 123 4567 or visit www.sfs.ae` }), ["description"]);
  assert.match(stops({ description: `${good.description} Call 050 123 4567` })[0].text, /phone/i);
  assert.deepEqual(fields({ title: "2BR" }), ["title"]);
  assert.deepEqual(fields({ description: "Nice flat." }), ["description"]);
});

test("the DLD permit: missing in Dubai stops; another shape is a warning to check it", () => {
  assert.deepEqual(fields({ permitNumber: "" }), ["permit"]);
  const odd = listingCheck({ ...good, permitNumber: "PERMIT-12" }).find((f) => f.field === "permit");
  assert.equal(odd.level, "warn");
  assert.match(odd.text, /11 digits/);
  assert.equal(listingCheck({ ...good, city: "Sharjah", permitNumber: "" }).some((f) => f.field === "permit" && f.level === "stop"), false);
});

test("nothing typed yet says nothing", () => {
  assert.deepEqual(listingCheck({ purpose: null, propertyType: null, bedrooms: null, city: "Dubai", permitNumber: "", title: "", description: "" }).filter((f) => f.level !== "tip"), []);
});

test("the helper shows what Bayut would refuse first, and an all-clear when nothing would be", () => {
  const html = renderToStaticMarkup(createElement(ListingCheckList, { findings: listingCheck({ ...good, title: "4 Bed Townhouse for Sale", bedrooms: 2 }) }));
  assert.match(html, /Bayut would refuse this/);
  assert.match(html, /townhouse/);
  const clear = renderToStaticMarkup(createElement(ListingCheckList, { findings: listingCheck(good) }));
  assert.match(clear, /Nothing Bayut would refuse/);
});

// Review, 10 Dec 2026: an 11-digit permit or a big price in the text was called a phone number.
test("a phone number is a stop; a permit, a price or a size in the text is not", () => {
  for (const phone of ["Call 050 123 4567", "WhatsApp +971 50 123 4567", "00971501234567", "Office 04 123 4567", "971 55 765 4321"]) {
    assert.match(stops({ description: `${good.description} ${phone}` })[0]?.text ?? "", /phone/i, phone);
  }
  for (const fine of ["Permit 71963209337.", "Price AED 12 000 000 or 25000000 a year.", "Plot of 10 500 sq ft, DLD 7127294160."]) {
    assert.deepEqual(fields({ description: `${good.description} ${fine}` }), [], fine);
  }
});
