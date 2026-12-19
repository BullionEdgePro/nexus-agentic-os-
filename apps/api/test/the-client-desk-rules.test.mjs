import test from "node:test";
import assert from "node:assert/strict";
import {
  LANES, deskFor, deskFamily, businessForLane, BUSINESSES_WITH_DESK,
  deskMoveProblem as moveProblem, deskCloseProblem as closeProblem, quoteStatus, isStuck, missingDocuments,
  formatFee, serviceProblem, STUCK_DAYS, QUOTE_EXPIRES_DAYS, quoteIsLive, atOrAfterStep,
} from "@nexus/shared";

const DAY = 86_400_000;
const now = new Date("2026-12-01T12:00:00Z");
const ago = (d) => new Date(now.getTime() - d * DAY).toISOString();

test("the registry gives each JurisPrime business its lanes", () => {
  assert.deepEqual(deskFor("juris-prime-legal").lanes.map((l) => l.id), ["legal", "setup", "visa"]);
  assert.deepEqual(deskFor("juris-prime").lanes.map((l) => l.id), ["attestation"]);
  assert.equal(deskFor("sfs-international"), null);
  // ABR Advocates joined 20 Dec 2026, with its own litigation lane (abr-has-a-client-desk.test.mjs).
  assert.deepEqual([...BUSINESSES_WITH_DESK].sort(), ["abr", "juris-prime", "juris-prime-legal"]);
  assert.equal(STUCK_DAYS, 7);
  assert.equal(QUOTE_EXPIRES_DAYS, 14);
});

test("family and lane lookups", () => {
  assert.equal(businessForLane("juris-prime", "visa"), "juris-prime-legal");
  assert.equal(businessForLane("juris-prime-legal", "attestation"), "juris-prime");
  assert.equal(businessForLane("sfs-international", "visa"), null);
  assert.deepEqual(deskFamily("zipicka"), []);
  assert.deepEqual(deskFamily("juris-prime"), ["juris-prime-legal", "juris-prime"]);
  assert.deepEqual(deskFamily("juris-prime-legal"), ["juris-prime-legal", "juris-prime"]);
});

test("lane steps match the plan", () => {
  const ids = (l) => LANES[l].steps.map((s) => s.id);
  assert.deepEqual(ids("legal"), ["L1", "L2", "L3", "L4", "L5", "L6", "L7"]);
  assert.deepEqual(ids("setup"), ["B1", "B2", "B3", "B4", "B5", "B6", "B7"]);
  assert.deepEqual(ids("visa"), ["V1", "V2", "V3", "V4", "V5", "V6", "V7"]);
  assert.deepEqual(ids("attestation"), ["A1", "A2", "A3", "A4", "A5", "A6"]);
  assert.equal(LANES.legal.steps[3].plain, "Your consultation is booked.");
  assert.equal(LANES.legal.quoteStep, null);
  assert.equal(LANES.setup.quoteStep, "B3");
  assert.equal(LANES.visa.paidStep, "V4");
  assert.deepEqual(LANES.legal.closes.map((c) => c.id), ["completed", "passed_to_abr", "not_engaged", "conflict", "no_response"]);
  assert.deepEqual(LANES.attestation.closes.map((c) => c.id), ["delivered", "lost", "no_response"]);
});

const f = (o) => ({ lane: "setup", step: "B1", quoteAed: null, paidAed: null, paidOn: null, otherParty: null, conflictCheckedAt: null, engagementSignedOn: null, closedAt: null, ...o });

test("moveProblem", () => {
  assert.equal(moveProblem(f({ lane: "legal", step: "L3" }), "L4"), "Record the conflict check first: the other party and who checked.");
  assert.equal(moveProblem(f({ lane: "legal", step: "L3", otherParty: "X", conflictCheckedAt: "2026-12-01" }), "L4"), null);
  assert.equal(moveProblem(f({ lane: "legal", step: "L5", otherParty: "X", conflictCheckedAt: "2026-12-01" }), "L6"), "Record the signed engagement and the payment first.");
  assert.equal(moveProblem(f({ lane: "legal", step: "L5", otherParty: "X", conflictCheckedAt: "2026-12-01", engagementSignedOn: "d", paidAed: 5, paidOn: "d" }), "L6"), null);
  assert.equal(moveProblem(f({ step: "B2" }), "B3"), "Add the quote amount first.");
  assert.equal(moveProblem(f({ step: "B3", quoteAed: 100 }), "B4"), "Record the payment first.");
  assert.equal(moveProblem(f({ step: "B4", quoteAed: 100, paidAed: 100, paidOn: "d" }), "B2"), null);
  assert.equal(moveProblem(f({ step: "B4" }), "B2"), null);
  assert.equal(moveProblem(f({ closedAt: "2026-12-01" }), "B2"), "This file is closed.");
  assert.equal(moveProblem(f({ step: "B2" }), "V3"), "That step is not on this lane.");
  assert.equal(moveProblem(f({ step: "B2" }), "B2"), "The file is already on that step.");
});

test("closeProblem", () => {
  assert.equal(closeProblem("legal", "passed_to_abr"), null);
  assert.equal(typeof closeProblem("setup", "passed_to_abr"), "string");
});

test("quoteStatus", () => {
  assert.equal(quoteStatus({ quoteAed: null, quoteSentAt: null, paidOn: null }, now), "none");
  assert.equal(quoteStatus({ quoteAed: 100, quoteSentAt: ago(13), paidOn: null }, now), "sent");
  assert.equal(quoteStatus({ quoteAed: 100, quoteSentAt: ago(15), paidOn: null }, now), "expired");
  assert.equal(quoteStatus({ quoteAed: 100, quoteSentAt: ago(15), paidOn: "2026-11-30" }, now), "paid");
});

test("atOrAfterStep", () => {
  assert.equal(atOrAfterStep("setup", "B2", "B3"), false);
  assert.equal(atOrAfterStep("setup", "B3", "B3"), true);
  assert.equal(atOrAfterStep("setup", "B5", "B3"), true);
  assert.equal(atOrAfterStep("legal", "L4", "L4"), true);
  assert.equal(atOrAfterStep("legal", "L3", "L4"), false);
  assert.equal(atOrAfterStep("setup", "B5", "V3"), false); // not a step of this lane
});

test("quoteIsLive: a client is told a quote only once it is sent at the quote step, unpaid and not expired (final review 1)", () => {
  const q = (o) => ({ lane: "setup", step: "B3", quoteAed: 1200, quoteSentAt: ago(2), paidOn: null, ...o });
  assert.equal(quoteIsLive(q(), now), true);
  assert.equal(quoteIsLive(q({ step: "B5" }), now), true);
  // A draft figure before the quote step, even if stamped, is not told.
  assert.equal(quoteIsLive(q({ step: "B2" }), now), false);
  assert.equal(quoteIsLive(q({ quoteSentAt: null }), now), false);
  assert.equal(quoteIsLive(q({ quoteAed: null }), now), false);
  assert.equal(quoteIsLive(q({ quoteSentAt: ago(QUOTE_EXPIRES_DAYS + 1) }), now), false);
  assert.equal(quoteIsLive(q({ quoteSentAt: ago(QUOTE_EXPIRES_DAYS - 1) }), now), true);
  assert.equal(quoteIsLive(q({ step: "B4", paidOn: "2026-11-30" }), now), false);
  assert.equal(quoteIsLive(q({ lane: "attestation", step: "A2" }), now), true);
  assert.equal(quoteIsLive(q({ lane: "attestation", step: "A1" }), now), false);
  // A legal fee is never told.
  assert.equal(quoteIsLive(q({ lane: "legal", step: "L7" }), now), false);
});

test("isStuck", () => {
  assert.equal(isStuck({ inStepSince: ago(7), closedAt: null }, now), true);
  assert.equal(isStuck({ inStepSince: ago(6), closedAt: null }, now), false);
  assert.equal(isStuck({ inStepSince: ago(30), closedAt: ago(1) }, now), false);
});

test("missingDocuments", () => {
  assert.deepEqual(missingDocuments(["Passport", "EID"], ["EID"]), ["Passport"]);
});

test("formatFee", () => {
  assert.equal(formatFee({ feeKind: "fixed", feeFromAed: 1200, feeToAed: null }), "AED 1,200");
  assert.equal(formatFee({ feeKind: "range", feeFromAed: 1500, feeToAed: 2500 }), "AED 1,500 to AED 2,500");
  assert.equal(formatFee({ feeKind: "lawyer_sets", feeFromAed: null, feeToAed: null }), null);
  assert.equal(formatFee({ feeKind: "staff_confirms", feeFromAed: null, feeToAed: null }), null);
});

test("serviceProblem", () => {
  const s = (o) => ({ lane: "setup", feeKind: "fixed", feeFromAed: 100, feeToAed: null, ...o });
  assert.equal(serviceProblem(s({ lane: "legal", feeKind: "fixed" })), "A lawyer sets legal fees; legal services take no fee.");
  assert.equal(serviceProblem(s({ lane: "legal", feeKind: "lawyer_sets", feeFromAed: null })), null);
  assert.equal(serviceProblem(s({ feeFromAed: null })), "A fixed fee needs one amount.");
  assert.equal(serviceProblem(s({ feeToAed: 200 })), "A fixed fee needs one amount.");
  assert.equal(serviceProblem(s()), null);
  assert.equal(serviceProblem(s({ feeKind: "range", feeToAed: null })), "A range needs a from and a to amount, from the lower.");
  assert.equal(serviceProblem(s({ feeKind: "range", feeFromAed: 300, feeToAed: 200 })), "A range needs a from and a to amount, from the lower.");
  assert.equal(serviceProblem(s({ feeKind: "range", feeFromAed: 100, feeToAed: 200 })), null);
  assert.equal(serviceProblem(s({ feeKind: "staff_confirms" })), "This fee kind takes no amount.");
  assert.equal(serviceProblem(s({ feeKind: "staff_confirms", feeFromAed: null })), null);
});
