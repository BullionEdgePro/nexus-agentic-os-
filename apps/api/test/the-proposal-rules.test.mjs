/**
 * The proposal rules (16 Dec 2026): a price in AED or USD at the fixed peg,
 * the WhatsApp message that carries the link, and what the send form may ask.
 * Spec: docs/superpowers/specs/2026-12-16-proposals-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { proposalPrice, proposalMessage, parseProposalOptions, AED_PER_USD } from "@nexus/shared";

test("a USD price is the dirham figure at the peg, rounded to whole dollars", () => {
  assert.equal(AED_PER_USD, 3.6725);
  assert.equal(proposalPrice(1000000, "AED"), "AED 1,000,000");
  assert.equal(proposalPrice(1000000, "USD"), "USD 272,294");
  assert.equal(proposalPrice(3672.5, "USD"), "USD 1,000");
});

test("the message greets the client, counts the units and carries the link", () => {
  const m = proposalMessage({ firstName: "Sara", count: 3, url: "https://x/proposal/abc", agentFirstName: "Aisha", businessName: "SFS", language: "en" });
  assert.equal(m, "Hi Sara, here are 3 properties I picked for you: https://x/proposal/abc — Aisha, SFS");
  const one = proposalMessage({ firstName: null, count: 1, url: "u", agentFirstName: null, businessName: "SFS", language: "en" });
  assert.equal(one, "Hi, here is a property I picked for you: u — SFS");
  const ar = proposalMessage({ firstName: "سارة", count: 2, url: "u", agentFirstName: "Aisha", businessName: "SFS", language: "ar" });
  assert.match(ar, /^مرحباً سارة، /);
  assert.match(ar, /u — Aisha, SFS$/);
});

test("the send form: defaults, choices and refusals", () => {
  assert.deepEqual(parseProposalOptions({}), { options: { currency: "AED", language: "en", showPrice: true } });
  const id = "12412412-0000-4000-8000-000000000101";
  assert.deepEqual(parseProposalOptions({ currency: "USD", language: "ar", showPrice: false, unitIds: [id] }), {
    options: { currency: "USD", language: "ar", showPrice: false, unitIds: [id] },
  });
  assert.ok("error" in parseProposalOptions({ currency: "EUR" }));
  assert.ok("error" in parseProposalOptions({ language: "fr" }));
  assert.ok("error" in parseProposalOptions({ showPrice: "yes" }));
  assert.ok("error" in parseProposalOptions({ unitIds: [] }));
  assert.ok("error" in parseProposalOptions({ unitIds: ["not-an-id"] }));
  assert.ok("error" in parseProposalOptions({ unitIds: Array.from({ length: 21 }, (_, i) => id.slice(0, -3) + String(i).padStart(3, "0")) }));
});
