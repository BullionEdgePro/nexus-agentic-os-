/**
 * The rules behind the two-step "Add unit" form (SFS staff CRM piece 3, 7 Dec 2026):
 * an owner's mobile written the way a UAE agent types it, what a unit still needs
 * before it can go on Bayut (the board's own rules, as if the card were on S9),
 * and the status a unit shows on the Clients tab.
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §3
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ownerWaId, listingMissing, unitStatusChip, QUICK_TAGS, personTagsAfter } from "../../../packages/shared/src/workflows/add-unit.ts";

test("a UAE mobile typed locally becomes the full number", () => {
  assert.equal(ownerWaId("050 123 4567"), "971501234567");
  assert.equal(ownerWaId("0501234567"), "971501234567");
  assert.equal(ownerWaId("501234567"), "971501234567");
  assert.equal(ownerWaId("+971 50 123 4567"), "971501234567");
  assert.equal(ownerWaId("+971 050 123 4567"), "971501234567", "the local 0 typed after +971 (review fix)");
  assert.equal(ownerWaId("00971 0501234567"), "971501234567");
  assert.equal(ownerWaId("00971501234567"), "971501234567");
});

test("a foreign number keeps its country code", () => {
  assert.equal(ownerWaId("+44 7700 900123"), "447700900123");
});

test("something that is not a mobile is refused", () => {
  assert.equal(ownerWaId(""), null);
  assert.equal(ownerWaId("12345"), null);
  assert.equal(ownerWaId("abc"), null);
  assert.equal(ownerWaId("1234567890123456789"), null);
});

const complete = {
  purpose: "rent",
  priceAed: 120000,
  propertyType: "apartment",
  bedrooms: 2,
  bathrooms: 2,
  sizeSqft: 1200,
  title: "Bright two bedroom apartment in Dubai Marina",
  description: "A two bedroom apartment of 1,200 sq ft in Dubai Marina, unfurnished, ready to move in.",
  community: "Dubai Marina",
  formASignedOn: "2026-12-01",
  permitNumber: "7123456789",
  permitExpiresOn: "2027-06-01",
  agent: { id: "e1", name: "Aqib" },
};
const ctx = { today: "2026-12-07", orn: "12345", agentBrn: "34623", agentActive: true, photoCount: 3 };
const bayut = { tokenSaved: true, locationId: 5001, userId: 77 };

test("a complete unit misses nothing, even though a draft sits on S5", () => {
  assert.deepEqual(listingMissing(complete, ctx, bayut), []);
});

test("a draft never lists 'the card on Listing & ads' as missing", () => {
  const missing = listingMissing({ ...complete, title: null }, ctx, bayut);
  assert.ok(!missing.some((m) => m.includes("Listing & ads")));
  assert.ok(missing.includes("a title of 10 to 120 characters"));
});

test("photos, permit and Bayut location are named when missing", () => {
  const missing = listingMissing({ ...complete, permitExpiresOn: null }, { ...ctx, photoCount: 1 }, { ...bayut, locationId: null });
  assert.ok(missing.includes("a permit that has not expired"));
  assert.ok(missing.includes("2 more photos"));
  assert.ok(missing.includes("the Bayut location"));
});

test("a title Bayut finds too long is named", () => {
  const missing = listingMissing({ ...complete, title: "x".repeat(110) }, ctx, bayut);
  assert.deepEqual(missing, ["a title of at most 100 characters"]);
});

test("a unit's status chip on the Clients tab", () => {
  assert.equal(unitStatusChip({ closedReason: "let", bayutWanted: true, bayutState: "live" }), "Let");
  assert.equal(unitStatusChip({ closedReason: "sold", bayutWanted: false, bayutState: null }), "Sold");
  assert.equal(unitStatusChip({ closedReason: "withdrawn", bayutWanted: false, bayutState: null }), "Withdrawn");
  assert.equal(unitStatusChip({ closedReason: null, bayutWanted: true, bayutState: "live" }), "Live on Bayut");
  assert.equal(unitStatusChip({ closedReason: null, bayutWanted: true, bayutState: "refused" }), "Refused");
  assert.equal(unitStatusChip({ closedReason: null, bayutWanted: true, bayutState: null }), "Sending to Bayut");
  assert.equal(unitStatusChip({ closedReason: null, bayutWanted: false, bayutState: null }), "Draft");
});

test("quick tags start with the two that feed Needs attention", () => {
  assert.deepEqual(QUICK_TAGS.slice(0, 2), ["Urgent", "To do"]);
  assert.equal(QUICK_TAGS.length, 6);
});

test("person tags: added ones go on the latest chat, removed ones leave every chat", () => {
  const plan = personTagsAfter(
    [
      { id: "c-old", tags: ["Hot", "urgent"] },
      { id: "c-new", tags: ["To do"] },
    ],
    "c-new",
    ["Urgent", "Call back"]
  );
  assert.deepEqual(plan, [
    { id: "c-old", tags: ["urgent"] },
    { id: "c-new", tags: ["Call back"] },
  ]);
});

test("person tags: a tag already on an older chat is not copied to the latest", () => {
  const plan = personTagsAfter([{ id: "a", tags: ["Hot"] }, { id: "b", tags: [] }], "b", ["Hot"]);
  assert.deepEqual(plan, [
    { id: "a", tags: ["Hot"] },
    { id: "b", tags: [] },
  ]);
});
