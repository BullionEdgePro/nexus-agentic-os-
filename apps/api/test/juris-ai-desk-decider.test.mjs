/**
 * The AI desk manager's decider (23 Dec 2026): one model call, one decision from
 * a fixed menu, or null. No test here calls the real API.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { conflictJudgement, decideNextAction } from "@nexus/agents";

const facts = (over = {}) => ({
  fileId: "f1",
  organizationId: "o1",
  businessSlug: "juris-prime-legal",
  lane: "setup",
  step: "B1",
  closed: false,
  daysOnStep: 2,
  quoteAed: null,
  quoteSentAt: null,
  paidAed: null,
  paidOn: null,
  otherParty: null,
  conflictCheckedAt: null,
  conflictDecision: null,
  engagementSignedOn: null,
  documentsIn: [],
  documentsMissing: ["Passport copy"],
  assignedEmployeeId: null,
  contactName: "Sara Khan",
  contactOwnerEmployeeId: null,
  optedOut: false,
  handover: false,
  aiPausedUntil: null,
  aiHoldUntil: null,
  windowOpen: true,
  aiMessagesToday: 0,
  aiMessagesThisStep: 0,
  aiMessagesBusinessLastHour: 0,
  openHandOff: false,
  service: { id: "s1", name: "Mainland company", feeKind: "fixed", feeAed: 9000 },
  recentMessages: [{ from: "client", text: "I want to open a company", at: "2026-12-23T06:00:00Z" }],
  conflictMatches: null,
  reverseMatches: null,
  staff: [{ id: "e1", name: "Noor", openFiles: 3, lanesHandled: ["setup"] }],
  appointment: null,
  lastOutboundAt: null,
  ...over,
});

const match = (name, how = "client") => ({
  name,
  how,
  business: "Juris Prime Legal",
  lane: "legal",
  laneName: "Legal consultation",
  step: "Engaged",
  openedOn: "2026-10-01",
  closed: false,
});

/** A stand-in for completeText that keeps what it was asked. */
function stub(reply) {
  const calls = [];
  const complete = async (input) => {
    calls.push(input);
    return reply;
  };
  return { calls, complete };
}

const move = { action: "move", reason: "Requirements are known.", confidence: "high", to: "B2" };

test("parses a move decision", async () => {
  const { calls, complete } = stub(JSON.stringify(move));
  const result = await decideNextAction(facts(), { complete });
  assert.deepEqual(result, { decision: move, model: "claude-sonnet-5" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].maxTokens, 700);
  assert.equal(calls[0].timeoutMs, 25000);
  assert.equal(calls[0].model, "claude-sonnet-5");
  // Thinking counts against max_tokens, so it is kept short.
  assert.equal(calls[0].effort, "low");
});

test("takes the model from the option, then the environment", async () => {
  process.env.NEXUS_DESK_MANAGER_MODEL = "claude-haiku-4-5";
  try {
    const env = stub(JSON.stringify(move));
    assert.equal((await decideNextAction(facts(), { complete: env.complete })).model, "claude-haiku-4-5");
    // Haiku 4.5 refuses an effort setting.
    assert.equal("effort" in env.calls[0], false);
    const opt = stub(JSON.stringify(move));
    assert.equal((await decideNextAction(facts(), { complete: opt.complete, model: "claude-opus-5" })).model, "claude-opus-5");
  } finally {
    delete process.env.NEXUS_DESK_MANAGER_MODEL;
  }
});

test("accepts a fenced object, or prose around one object", async () => {
  const json = JSON.stringify(move);
  for (const reply of ["```json\n" + json + "\n```", `Here is my decision:\n${json}\nThank you.`]) {
    const result = await decideNextAction(facts(), { complete: stub(reply).complete });
    assert.deepEqual(result?.decision, move);
  }
});

test("keeps the fields of the decision and nothing else; null means not given", async () => {
  const full = {
    action: "message_client",
    reason: "A document is missing.",
    confidence: "medium",
    message: "Hello, please send your passport copy. Juris Prime Legal",
    messageKind: "documents",
    lookAgainAfter: "2026-12-25",
  };
  const reply = JSON.stringify({ ...full, to: null, employeeId: null, paidAed: 500 });
  const result = await decideNextAction(facts(), { complete: stub(reply).complete });
  assert.deepEqual(result?.decision, full);
  const set = { action: "set_facts", reason: "Told us.", confidence: "high", facts: { documentsIn: ["Passport copy"], dueOn: "2027-01-05" } };
  assert.deepEqual((await decideNextAction(facts(), { complete: stub(JSON.stringify(set)).complete }))?.decision, set);
});

test("returns null on prose, unknown action, or missing reason", async () => {
  const bad = [
    "I would move it to B2.",
    "",
    "[" + JSON.stringify(move) + "]",
    JSON.stringify(move) + " " + JSON.stringify(move),
    '"move"',
    JSON.stringify({ ...move, action: "record_payment" }),
    JSON.stringify({ ...move, reason: undefined }),
    JSON.stringify({ ...move, reason: "  " }),
    JSON.stringify({ ...move, confidence: "certain" }),
    JSON.stringify({ ...move, confidence: undefined }),
    JSON.stringify({ ...move, to: 2 }),
    JSON.stringify({ ...move, messageKind: "greeting" }),
    JSON.stringify({ ...move, lookAgainAfter: "next week" }),
    JSON.stringify({ ...move, facts: "none" }),
    JSON.stringify({ ...move, facts: { paidOn: "2026-12-23" } }),
    JSON.stringify({ ...move, facts: { documentsIn: "Passport copy" } }),
    JSON.stringify({ ...move, facts: { documentsIn: [1] } }),
    JSON.stringify({ ...move, facts: { dueOn: "tomorrow" } }),
  ];
  for (const reply of bad) {
    assert.equal(await decideNextAction(facts(), { complete: stub(reply).complete }), null, reply);
  }
});

test("returns null when the model fails", async () => {
  assert.equal(await decideNextAction(facts(), { complete: stub(null).complete }), null);
  const throws = async () => {
    throw new Error("down");
  };
  assert.equal(await decideNextAction(facts(), { complete: throws }), null);
  assert.equal(await conflictJudgement(facts(), { complete: throws }), null);
});

test("the prompt names the never-rules", async () => {
  const { calls, complete } = stub(JSON.stringify(move));
  await decideNextAction(facts(), { complete, now: new Date("2026-12-23T08:00:00Z") });
  const { system, prompt } = calls[0];
  for (const phrase of [
    "Never record a payment",
    "Never give legal advice",
    "Never name or quote a fee on the legal lane",
    "Never move a file into or out of a work step",
    "B6, B7",
    "V6, V7",
    "A5, A6",
    "L7",
    "Never close a file as completed, delivered or refused",
    "Never name another client",
    "hand_to_person",
    "Juris Prime Legal",
    "WhatsApp",
  ]) {
    assert.ok(system.includes(phrase), phrase);
  }
  // The menu and this lane's steps in plain words.
  for (const word of ["assign", "conflict_decision", "send_quote", "wait", "We are working out your company setup requirements.", "no_response"]) {
    assert.ok(system.includes(word), word);
  }
  // When it may not message: without these a refused pick becomes a hand-off.
  for (const rule of [
    "choose wait (with lookAgainAfter where sensible) instead of message_client or send_quote",
    "optedOut is true",
    "windowOpen is false",
    "aiMessagesToday is 1 or more",
    "aiMessagesThisStep is 4 or more",
    "aiMessagesBusinessLastHour is 30 or more",
    "between 21:00 and 09:00 Dubai time",
    'A notice (messageKind "conflict" or "abr") is not held by aiMessagesToday or aiMessagesThisStep',
  ]) {
    assert.ok(system.includes(rule), rule);
  }
  assert.ok(prompt.includes("2026-12-23"));
  // 08:00 UTC is 12:00 in Dubai.
  assert.ok(prompt.includes("12:00"));
  assert.equal(JSON.parse(prompt.slice(prompt.indexOf("{"))).aiMessagesBusinessLastHour, 0);
  assert.ok(prompt.includes("I want to open a company"));
});

test("the prompt leaves out the conflict reason and notes", async () => {
  const { calls, complete } = stub(JSON.stringify(move));
  await decideNextAction(
    facts({
      conflictReason: "SECRET-REASON",
      notes: "SECRET-NOTE",
      conflictMatches: [match("Omar Haddad"), match("Lina Aziz", "other_party")],
      reverseMatches: [{ name: "Yusuf Rahman", fileId: "other-file-9", open: true }],
    }),
    { complete }
  );
  const sent = calls[0].system + calls[0].prompt;
  for (const secret of ["SECRET-REASON", "SECRET-NOTE", "Omar Haddad", "Lina Aziz", "Yusuf Rahman", "other-file-9"]) {
    assert.ok(!sent.includes(secret), secret);
  }
  const given = JSON.parse(calls[0].prompt.slice(calls[0].prompt.indexOf("{")));
  assert.equal(given.conflictMatches, 2);
  assert.equal(given.reverseMatches, 1);
});

test("the prompt carries no fee on a lawyer's lane", async () => {
  const { calls, complete } = stub(JSON.stringify(move));
  await decideNextAction(
    facts({ lane: "legal", step: "L5", quoteAed: 7777, service: { id: "s2", name: "Consultation", feeKind: "quoted", feeAed: 8888 } }),
    { complete }
  );
  assert.ok(!calls[0].prompt.includes("7777"));
  assert.ok(!calls[0].prompt.includes("8888"));
});

test("conflictJudgement parses a clear judgement", async () => {
  const answer = { conflict: false, reason: "Different people.", confidence: "high" };
  const { calls, complete } = stub("```json\n" + JSON.stringify(answer) + "\n```");
  const result = await conflictJudgement(
    facts({ lane: "legal", step: "L3", otherParty: "Omar H", conflictMatches: [match("Omar Haddad")] }),
    { complete }
  );
  assert.deepEqual(result, answer);
  // The one call that sees the names.
  assert.ok(calls[0].prompt.includes("Omar Haddad"));
  assert.ok(calls[0].prompt.includes("Sara Khan"));
});

test("conflictJudgement returns null on a bad answer", async () => {
  const bad = [
    null,
    "No conflict.",
    JSON.stringify({ conflict: "no", reason: "x", confidence: "high" }),
    JSON.stringify({ conflict: false, confidence: "high" }),
    JSON.stringify({ conflict: false, reason: "x" }),
  ];
  for (const reply of bad) {
    assert.equal(await conflictJudgement(facts(), { complete: stub(reply).complete }), null, String(reply));
  }
});

// Final review, finding 11: a date that does not exist is no date.
test("a date that does not exist is refused, not rolled over", async () => {
  for (const bad of [
    JSON.stringify({ ...move, lookAgainAfter: "2026-02-31" }),
    JSON.stringify({ ...move, lookAgainAfter: "2026-13-01" }),
    JSON.stringify({ ...move, facts: { dueOn: "2026-02-30" } }),
    JSON.stringify({ ...move, facts: { engagementSignedOn: "2026-04-31" } }),
  ]) {
    assert.equal(await decideNextAction(facts(), { complete: stub(bad).complete }), null, bad);
  }
  const fine = { ...move, lookAgainAfter: "2028-02-29", facts: { dueOn: "2026-12-31T10:00:00Z" } };
  assert.deepEqual((await decideNextAction(facts(), { complete: stub(JSON.stringify(fine)).complete })).decision, fine);
});

// Final review, finding 5: the model is told the consultation steps turn on the booking.
test("the prompt says L4 needs a booked consultation and L5 one that has taken place", async () => {
  const { calls, complete } = stub(JSON.stringify(move));
  await decideNextAction(facts({ lane: "legal", step: "L3" }), { complete });
  assert.ok(
    calls[0].system.includes("On the legal lane, move to L4 only when a consultation is booked and not cancelled, and to L5 only once that consultation's time has passed."),
    calls[0].system
  );
});
