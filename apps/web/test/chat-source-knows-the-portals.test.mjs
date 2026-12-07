/**
 * The came-from names know Bayut, dubizzle and Property Finder, and group every
 * source into the Customers tab's chips (7 Dec 2026).
 *
 * The owner: "customer tab … make only customer from bayut, meta, dubizzle,
 * came for outsource". One file names a source for both the inbox and the
 * Customers tab, so the two can never disagree.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CUSTOMER_CHIPS, SOURCE_KINDS, chipFor, sourceLabel, sourceTag } from "@/lib/chat-source";

test("a portal comes first and is named plainly", () => {
  assert.deepEqual(SOURCE_KINDS.slice(0, 3), ["bayut", "dubizzle", "property_finder"]);
  assert.equal(sourceLabel("bayut"), "Bayut");
  assert.equal(sourceLabel("dubizzle"), "dubizzle");
  assert.equal(sourceLabel("property_finder"), "Property Finder");
});

test("a portal chat's tag carries the unit's reference when it is known", () => {
  assert.equal(sourceTag({ kind: "bayut", detail: "SFS-1023" }), "Bayut · SFS-1023");
  assert.equal(sourceTag({ kind: "bayut", detail: null }), "Bayut");
  assert.equal(sourceTag({ kind: "property_finder", detail: null }), "Property Finder");
  assert.equal(sourceTag({ kind: "dubizzle", detail: " " }), "dubizzle");
});

test("every source falls into one Customers chip", () => {
  assert.deepEqual(
    CUSTOMER_CHIPS.map((chip) => chip.label),
    ["Bayut", "dubizzle", "Property Finder", "Meta ads", "Campaign", "Staff link", "Direct"]
  );
  assert.equal(chipFor("ad"), "ad");
  assert.equal(chipFor("bayut"), "bayut");
  assert.equal(chipFor("campaign"), "campaign");
  assert.equal(chipFor("staff_link"), "staff_link");
  for (const direct of ["staff_number", "whatsapp", "facebook", "instagram", "email"]) assert.equal(chipFor(direct), "direct");
});
