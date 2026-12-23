import test from "node:test";
import assert from "node:assert/strict";
import {
  checkDecision, strictConflict, normaliseName, isQuietHour, dubaiDay,
  WORK_STEPS, PERSON_ONLY_CLOSES, deskMoveProblem, namedParty, sharedNameWords,
} from "@nexus/shared";

// The AI desk manager's code gate (23 Dec 2026). Pure: no database.

const NOON = new Date("2026-12-23T08:00:00Z"); // 12:00 in Dubai

const facts = (o = {}) => ({
  fileId: "f1", organizationId: "o1", businessSlug: "juris-prime-legal", lane: "setup", step: "B1",
  closed: false, daysOnStep: 1, quoteAed: null, quoteSentAt: null, paidAed: null, paidOn: null,
  otherParty: null, conflictCheckedAt: null, conflictDecision: null, engagementSignedOn: null,
  documentsIn: [], documentsMissing: [], assignedEmployeeId: null, contactName: "Sara Khan",
  contactOwnerEmployeeId: null, optedOut: false, handover: false, aiPausedUntil: null, aiHoldUntil: null,
  windowOpen: true, aiMessagesToday: 0, aiMessagesThisStep: 0, aiMessagesBusinessLastHour: 0,
  openHandOff: false, service: { id: "s1", name: "Licence", feeKind: "fixed", feeAed: 5000 },
  recentMessages: [], conflictMatches: null, reverseMatches: null,
  staff: [{ id: "e1", name: "A", openFiles: 0, lanesHandled: [] }], appointment: null, lastOutboundAt: null,
  ...o,
});
const d = (action, o = {}) => ({ action, reason: "r", confidence: "high", ...o });
const msg = (o = {}) => d("message_client", { message: "Hello", messageKind: "step_update", ...o });
const check = (f, decision, now = NOON) => checkDecision(f, decision, now);
const refused = (f, decision, re, now = NOON) => {
  const r = check(f, decision, now);
  assert.equal(typeof r.refused, "string", `expected a refusal, got ${JSON.stringify(r)}`);
  if (re) assert.match(r.refused, re);
};
const ok = (f, decision, now = NOON) => assert.deepEqual(check(f, decision, now), { ok: true });

test("constants", () => {
  assert.deepEqual(WORK_STEPS, { setup: ["B6", "B7"], visa: ["V6", "V7"], attestation: ["A5", "A6"], legal: ["L7"], litigation: [] });
  assert.deepEqual(PERSON_ONLY_CLOSES, ["completed", "delivered", "refused"]);
});

test("refuses every action but wait on a closed, paused, held, handed-over or handed-off file", () => {
  const later = "2026-12-23T09:00:00Z";
  for (const [o, re] of [
    [{ closed: true }, /closed/i],
    [{ aiPausedUntil: later }, /undone|paused/i],
    [{ aiHoldUntil: later }, /person/i],
    [{ handover: true }, /person/i],
    [{ openHandOff: true }, /hand/i],
  ]) {
    refused(facts(o), msg(), re);
    refused(facts(o), d("assign", { employeeId: "e1" }), re);
    refused(facts(o), d("hand_to_person"), re);
    ok(facts(o), d("wait"));
  }
});

test("allows wait even when paused", () => {
  ok(facts({ aiPausedUntil: "2026-12-25T00:00:00Z" }), d("wait"));
});

test("a pause or hold that has passed no longer refuses", () => {
  const past = "2026-12-23T07:59:00Z";
  ok(facts({ aiPausedUntil: past, aiHoldUntil: past }), msg());
});

test("refuses low confidence", () => {
  refused(facts(), d("move", { to: "B2", confidence: "low" }), /unsure/i);
  ok(facts(), d("move", { to: "B2", confidence: "medium" }));
});

test("refuses a move into a work step", () => {
  const f = facts({ step: "B5", quoteAed: 1, paidAed: 1, paidOn: "2026-12-01" });
  refused(f, d("move", { to: "B6" }), /person/i);
});

test("refuses a move out of a work step", () => {
  refused(facts({ step: "B6", quoteAed: 1, paidAed: 1, paidOn: "d" }), d("move", { to: "B5" }), /person/i);
  refused(facts({ lane: "legal", step: "L7" }), d("move", { to: "L6" }), /person/i);
});

test("refuses a move when the conflict decision is conflict", () => {
  refused(facts({ lane: "legal", step: "L2", conflictDecision: "conflict" }), d("move", { to: "L3" }), /conflict/i);
});

test("refuses a move with no step named", () => {
  refused(facts(), d("move"), /step/i);
});

test("a move through a gate uses the existing gate words", () => {
  const f = facts({ lane: "attestation", step: "A2", quoteAed: 100 });
  const words = deskMoveProblem({ ...f, closedAt: null }, "A3");
  assert.ok(words);
  assert.deepEqual(check(f, d("move", { to: "A3" })), { refused: words });
});

test("refuses a person-only close", () => {
  refused(facts(), d("close", { closeReason: "completed" }), /person/i);
  refused(facts({ lane: "attestation", step: "A1" }), d("close", { closeReason: "delivered" }), /person/i);
  refused(facts({ lane: "visa", step: "V1" }), d("close", { closeReason: "refused" }), /person/i);
});

test("close uses the lane's own reasons", () => {
  ok(facts(), d("close", { closeReason: "lost" }));
  assert.deepEqual(check(facts(), d("close", { closeReason: "not_engaged" })), { refused: "That is not a way to close this lane." });
  refused(facts(), d("close"));
});

test("refuses a quote on a range fee, a missing service, or a legal lane", () => {
  ok(facts(), d("send_quote"));
  refused(facts({ service: { id: "s", name: "x", feeKind: "range", feeAed: null } }), d("send_quote"), /fixed/i);
  refused(facts({ service: null }), d("send_quote"), /fixed/i);
  refused(facts({ lane: "legal", step: "L2" }), d("send_quote"), /lawyer/i);
});

test("refuses a quote that would overwrite a figure or be sent twice", () => {
  refused(facts({ quoteAed: 4000 }), d("send_quote"));
  refused(facts({ quoteAed: 5000, quoteSentAt: "2026-12-20T00:00:00Z" }), d("send_quote"));
  refused(facts({ paidOn: "2026-12-20" }), d("send_quote"));
});

test("a quote obeys the sending rules", () => {
  refused(facts({ optedOut: true }), d("send_quote"));
  refused(facts({ windowOpen: false }), d("send_quote"));
  refused(facts({ aiMessagesThisStep: 4 }), d("send_quote"));
  refused(facts({ aiMessagesBusinessLastHour: 30 }), d("send_quote"));
  refused(facts(), d("send_quote"), /21:00/, new Date("2026-12-23T17:30:00Z"));
});

// Final review, finding 4: a quote is a message like any other under the day's cap, and is made once.
test("a second quote is refused: a person re-quotes", () => {
  for (const quoteAed of [5000, 4000]) {
    const r = check(facts({ quoteAed }), d("send_quote"));
    assert.equal(typeof r.refused, "string", JSON.stringify(r));
    assert.match(r.refused, /quote is already on this file/i);
    assert.equal("later" in r, false, "time never clears it");
  }
});

test("a quote after a chase the same day is held for later", () => {
  assert.deepEqual(check(facts({ aiMessagesToday: 1 }), d("send_quote")), {
    refused: "The client has already had an AI message today.",
    later: true,
  });
});

test("set_facts carries only the four facts", () => {
  ok(facts(), d("set_facts", { facts: { otherParty: "Xavier Holdings", documentsIn: ["Passport"], engagementSignedOn: "2026-12-01", dueOn: "2026-12-30" } }));
});

test("refuses payment keys in set_facts", () => {
  for (const key of ["paidAed", "paidOn", "quoteAed", "conflictChecked"]) {
    refused(facts(), d("set_facts", { facts: { otherParty: "X", [key]: 1 } }), new RegExp(key));
  }
});

test("refuses a set_facts with nothing in it", () => {
  refused(facts(), d("set_facts"));
  refused(facts(), d("set_facts", { facts: {} }));
});

test("assign names one of the business's staff", () => {
  ok(facts(), d("assign", { employeeId: "e1" }));
  refused(facts(), d("assign", { employeeId: "nobody" }), /staff/i);
  refused(facts(), d("assign"), /staff/i);
});

test("a conflict decision is made once, on a lane with a conflict check", () => {
  ok(facts({ lane: "legal", step: "L3" }), d("conflict_decision"));
  refused(facts({ lane: "legal", step: "L3", conflictCheckedAt: "2026-12-01T00:00:00Z" }), d("conflict_decision"), /already/i);
  refused(facts(), d("conflict_decision"), /lane/i);
});

test("a plain message passes", () => ok(facts(), msg()));
test("refuses a message to an opted-out contact", () => refused(facts({ optedOut: true }), msg(), /opted out/i));
test("refuses when the window is closed", () => refused(facts({ windowOpen: false }), msg(), /24/));
test("refuses a second chase on the same Dubai day", () => refused(facts({ aiMessagesToday: 1 }), msg(), /today/i));
test("refuses a fifth message on one step", () => {
  ok(facts({ aiMessagesThisStep: 3 }), msg());
  refused(facts({ aiMessagesThisStep: 4 }), msg(), /step/i);
});
test("refuses at 30 business messages this hour", () => {
  ok(facts({ aiMessagesBusinessLastHour: 29 }), msg());
  refused(facts({ aiMessagesBusinessLastHour: 30 }), msg(), /hour/i);
});
test("refuses an empty message", () => {
  refused(facts(), msg({ message: "   " }), /empty/i);
  refused(facts(), d("message_client"), /empty/i);
});

test("refuses at 21:30 Dubai and allows at 09:00", () => {
  const late = new Date("2026-12-23T17:30:00Z");
  const morning = new Date("2026-12-24T05:00:00Z");
  assert.equal(isQuietHour(late), true);
  assert.equal(isQuietHour(morning), false);
  refused(facts(), msg(), /21:00/, late);
  ok(facts(), msg(), morning);
});

test("quiet hours and the Dubai day turn on the minute", () => {
  assert.equal(isQuietHour(new Date("2026-12-23T16:59:00Z")), false); // 20:59
  assert.equal(isQuietHour(new Date("2026-12-23T17:00:00Z")), true); // 21:00
  assert.equal(isQuietHour(new Date("2026-12-24T04:59:00Z")), true); // 08:59
  assert.equal(dubaiDay(new Date("2026-12-23T19:59:00Z")), "2026-12-23");
  assert.equal(dubaiDay(new Date("2026-12-23T20:00:00Z")), "2026-12-24");
});

test("normaliseName", () => {
  assert.equal(normaliseName("  Ahmed  Al-Rashid. "), "ahmed al rashid");
  assert.equal(normaliseName("O'Brien"), "obrien");
  assert.equal(normaliseName("..."), "");
});

const match = (o) => ({ name: "Ahmed  Al-Rashid", how: "client", business: "Juris", lane: null, laneName: null, step: null, openedOn: null, closed: false, ...o });

test("strictConflict flags opponent who is our client", () => {
  const r = strictConflict(facts({ otherParty: "ahmed al rashid", conflictMatches: [match()] }));
  assert.equal(r.conflict, true);
  assert.match(r.why, /client/i);
});

test("strictConflict flags our client named as an opponent on an open file", () => {
  const r = strictConflict(facts({ contactName: "Sara Khan", reverseMatches: [{ name: "SARA  KHAN", fileId: "f2", open: true }] }));
  assert.equal(r.conflict, true);
  assert.match(r.why, /other party/i);
});

test("strictConflict ignores an other_party-only match", () => {
  assert.equal(strictConflict(facts({ otherParty: "ahmed al rashid", conflictMatches: [match({ how: "other_party" })] })), null);
});

test("strictConflict ignores a closed file, a part name and empty names", () => {
  assert.equal(strictConflict(facts({ reverseMatches: [{ name: "Sara Khan", fileId: "f2", open: false }] })), null);
  assert.equal(strictConflict(facts({ otherParty: "Ahmed", conflictMatches: [match()] })), null);
  assert.equal(strictConflict(facts({ contactName: null, reverseMatches: [{ name: "", fileId: "f2", open: true }] })), null);
  assert.equal(strictConflict(facts({ otherParty: "-", conflictMatches: [match({ name: "." })] })), null);
  assert.equal(strictConflict(facts()), null);
});

test("set_facts refuses blank or empty values", () => {
  for (const bad of [
    { otherParty: "" }, { otherParty: "   " }, { otherParty: undefined }, { otherParty: null },
    { documentsIn: [] }, { documentsIn: [" "] }, { documentsIn: "Passport" },
    { engagementSignedOn: "" }, { dueOn: " " },
  ]) {
    refused(facts(), d("set_facts", { facts: bad }), /empty/i);
  }
});

test("the other party does not change once the conflict check is recorded", () => {
  const change = d("set_facts", { facts: { otherParty: "Yusuf Trading" } });
  ok(facts({ lane: "legal", step: "L2", otherParty: "Xavier Holdings" }), change);
  for (const o of [{ conflictCheckedAt: "2026-12-01T00:00:00Z" }, { conflictDecision: "conflict" }, { conflictDecision: "clear" }]) {
    const f = facts({ lane: "legal", step: "L3", otherParty: "Xavier Holdings", ...o });
    refused(f, change, /conflict check/i);
    ok(f, d("set_facts", { facts: { otherParty: "Xavier Holdings", dueOn: "2026-12-30" } }));
    ok(f, d("set_facts", { facts: { dueOn: "2026-12-30" } }));
  }
});

test("strict rules read dotted and spaced company forms as one name", () => {
  for (const [a, b] of [["Al Noor L.L.C.", "Al Noor LLC"], ["Al Noor L L C", "al noor llc"], ["Al Noor L.L.C", "AL NOOR LLC."], ["Gulf F.Z.E.", "Gulf FZE"]]) {
    assert.equal(normaliseName(a), normaliseName(b), `${a} / ${b}`);
    for (const [x, y] of [[a, b], [b, a]]) {
      assert.ok(strictConflict(facts({ otherParty: x, conflictMatches: [match({ name: y })] })), `client: ${x} / ${y}`);
      assert.ok(strictConflict(facts({ contactName: x, reverseMatches: [{ name: y, fileId: "f2", open: true }] })), `reverse: ${x} / ${y}`);
    }
  }
  assert.equal(normaliseName("Ahmed A. Khan"), "ahmed a khan");
});

test("refuses any close while the file is on a work step", () => {
  for (const [lane, step, closeReason] of [
    ["setup", "B6", "lost"], ["setup", "B7", "no_response"], ["visa", "V6", "lost"], ["visa", "V7", "no_response"],
    ["attestation", "A5", "lost"], ["attestation", "A6", "no_response"], ["legal", "L7", "passed_to_abr"],
  ]) {
    refused(facts({ lane, step }), d("close", { closeReason }), /work step/i);
  }
});

test("a conflict or ABR notice is not held by the chase caps", () => {
  const capped = { aiMessagesToday: 1, aiMessagesThisStep: 4 };
  for (const messageKind of ["conflict", "abr"]) {
    const notice = msg({ messageKind });
    ok(facts(capped), notice);
    refused(facts({ ...capped, optedOut: true }), notice, /opted out/i);
    refused(facts({ ...capped, windowOpen: false }), notice, /24/);
    refused(facts({ ...capped, handover: true }), notice, /person/i);
    refused(facts({ ...capped, aiMessagesBusinessLastHour: 30 }), notice, /hour/i);
    refused(facts(capped), notice, /21:00/, new Date("2026-12-23T17:30:00Z"));
    refused(facts(capped), msg({ messageKind, message: " " }), /empty/i);
  }
  refused(facts(capped), msg({ messageKind: "payment" }));
});

test("a conflicted file gets the conflict notice and nothing else", () => {
  const f = facts({ lane: "legal", step: "L3", conflictDecision: "conflict" });
  ok(f, msg({ messageKind: "conflict" }));
  for (const messageKind of ["step_update", "documents", "payment", "quote_followup", "abr", undefined]) {
    refused(f, msg({ messageKind }), /conflict/i);
  }
  refused(facts({ conflictDecision: "conflict" }), d("send_quote"), /conflict/i);
});

test("a send refused only for a reason time will pass is marked later", () => {
  const late = new Date("2026-12-23T17:30:00Z"); // 21:30 in Dubai
  const later = (f, decision, refused, now = NOON) => assert.deepEqual(check(f, decision, now), { refused, later: true });
  for (const decision of [msg(), d("send_quote")]) {
    later(facts(), decision, "No messages between 21:00 and 09:00 Dubai time.", late);
    later(facts({ windowOpen: false }), decision, "The 24-hour WhatsApp window is closed.");
    later(facts({ aiMessagesBusinessLastHour: 30 }), decision, "The business has sent 30 AI messages in the last hour.");
  }
  later(facts({ aiMessagesToday: 1 }), msg(), "The client has already had an AI message today.");
});

test("every other refusal has no later", () => {
  const plain = (f, decision, now = NOON) => {
    const r = check(f, decision, now);
    assert.equal(typeof r.refused, "string", JSON.stringify(r));
    assert.equal("later" in r, false, `${r.refused} is not a wait`);
  };
  plain(facts({ optedOut: true }), msg());
  plain(facts({ optedOut: true, windowOpen: false }), msg());
  plain(facts(), msg({ message: " " }));
  plain(facts({ conflictDecision: "conflict" }), msg());
  plain(facts({ service: { id: "s", name: "x", feeKind: "range", feeAed: null } }), d("send_quote"));
  plain(facts({ lane: "legal", step: "L2" }), d("send_quote"));
  plain(facts({ handover: true }), msg());
  plain(facts(), msg({ confidence: "low" }));
  plain(facts(), d("move", { to: "B6" }));
  // Time never clears the per-step cap: a file at it goes to a person.
  plain(facts({ aiMessagesThisStep: 4 }), msg());
  plain(facts({ aiMessagesThisStep: 4 }), d("send_quote"));
});

// Final review, finding 5: the consultation steps of the legal lane turn on the booking.
test("legal: L4 needs a consultation booked, L5 one that has taken place", () => {
  const legal = (o) => facts({ lane: "legal", step: "L3", otherParty: "Al Futtaim Real Estate LLC", conflictCheckedAt: "2026-12-01T00:00:00Z", ...o });
  const past = "2026-12-22T08:00:00Z";
  const ahead = "2026-12-24T08:00:00Z";
  refused(legal({ appointment: null }), d("move", { to: "L4" }), /^No consultation is booked\.$/);
  refused(legal({ appointment: { at: ahead, cancelled: true } }), d("move", { to: "L4" }), /^No consultation is booked\.$/);
  ok(legal({ appointment: { at: ahead, cancelled: false } }), d("move", { to: "L4" }));

  refused(legal({ step: "L4", appointment: { at: ahead, cancelled: false } }), d("move", { to: "L5" }), /^The consultation has not taken place yet\.$/);
  refused(legal({ step: "L4", appointment: { at: past, cancelled: true } }), d("move", { to: "L5" }), /^No consultation is booked\.$/);
  refused(legal({ step: "L4", appointment: null }), d("move", { to: "L5" }), /^No consultation is booked\.$/);
  ok(legal({ step: "L4", appointment: { at: past, cancelled: false } }), d("move", { to: "L5" }));
  // A jump past both is held by both; moving back needs neither.
  refused(legal({ appointment: null }), d("move", { to: "L5" }), /^No consultation is booked\.$/);
  ok(legal({ step: "L5", appointment: null }), d("move", { to: "L4" }));
  // Other lanes are not touched.
  ok(facts({ appointment: null }), d("move", { to: "B2" }));
});

// Final review, finding 6: a role or a placeholder is not a name, so it is never checked for conflicts.
test("an other party that is a role or a placeholder is not named", () => {
  for (const bad of ["my landlord", "N/A", "-", "the company", "My Company", "landlord", "Tenant", "unknown", "TBC", "not sure", "the employer", "my wife", "x", "  ", "Other party", "na"]) {
    assert.equal(namedParty(bad), false, bad);
    refused(facts({ lane: "legal", step: "L2" }), d("set_facts", { facts: { otherParty: bad } }), bad.trim() ? /^The other party is not named\.$/ : /empty/i);
  }
  for (const good of ["Al Futtaim Real Estate LLC", "Emaar Properties", "Sara Khan", "Landlord Holdings FZE"]) {
    assert.equal(namedParty(good), true, good);
    ok(facts({ lane: "legal", step: "L2" }), d("set_facts", { facts: { otherParty: good } }));
  }
  assert.equal(namedParty(null), false);
  // The check itself is never made on an unnamed party.
  refused(facts({ lane: "legal", step: "L3", otherParty: "my landlord" }), d("conflict_decision"), /^The other party is not named\.$/);
  ok(facts({ lane: "legal", step: "L3", otherParty: "Al Futtaim Real Estate LLC" }), d("conflict_decision"));
});

// Final review, finding 12: the chat agent and the desk manager do not message back to back.
test("a message or quote within 10 minutes of the last one out is held for later", () => {
  const ago = (min) => new Date(NOON.getTime() - min * 60_000).toISOString();
  const recent = "A message went to this client less than 10 minutes ago.";
  for (const decision of [msg(), d("send_quote")]) {
    assert.deepEqual(check(facts({ lastOutboundAt: ago(5) }), decision), { refused: recent, later: true });
    ok(facts({ lastOutboundAt: ago(15) }), decision);
  }
  // The runner's own closing notice is not held by it.
  ok(facts({ lastOutboundAt: ago(5) }), msg({ messageKind: "conflict" }));
});

// Final review, finding 15: particles and company words are not a shared name.
test("shared name words ignore particles and company words", () => {
  assert.equal(sharedNameWords("Ahmed Al Mansoori", "Sara Al Mansoori Trading"), 1);
  assert.equal(sharedNameWords("Ahmed Al Mansoori", "Ahmed bin Mansoori LLC"), 2);
  assert.equal(sharedNameWords("The Gulf Company LLC", "Gulf Company of Dubai FZE"), 1);
});
