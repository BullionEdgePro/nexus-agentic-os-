/**
 * Lead routing rules (16 Dec 2026): who gets the next lead in a fair
 * rotation, what a lead must carry, and what a lead form may set.
 * Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextAgent, parseLeadInput, parseLeadForm } from "@nexus/shared";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "aaaaaaaa-0000-4000-8000-000000000002";
const C = "aaaaaaaa-0000-4000-8000-000000000003";
const pool = [
  { id: A, name: "Aisha", waiting: 2, lastGivenAt: "2026-12-16T08:00:00Z" },
  { id: B, name: "Bilal", waiting: 1, lastGivenAt: "2026-12-16T09:00:00Z" },
  { id: C, name: "Chen", waiting: 1, lastGivenAt: null },
];

test("fewest waiting leads first, then whoever got one longest ago (never first), then name", () => {
  assert.equal(nextAgent(pool, []), C);
  assert.equal(nextAgent(pool.map((p) => (p.id === C ? { ...p, waiting: 3 } : p)), []), B);
  assert.equal(nextAgent([], []), null);
});

test("passing on skips who already had it; once all have, round again without the one holding it", () => {
  assert.equal(nextAgent(pool, [C]), B);
  assert.equal(nextAgent(pool, [C, B, A], A), C);
  assert.equal(nextAgent([pool[0]], [A], A), null, "nobody else to pass it to");
});

test("a lead needs a name and a phone or an email; the hidden field catches bots", () => {
  assert.deepEqual(parseLeadInput({ name: "  Sara  Khan ", phone: "+971 50 111 2233", message: "2 bed in JVC" }), {
    lead: { name: "Sara Khan", phone: "971501112233", email: null, message: "2 bed in JVC" },
  });
  assert.deepEqual(parseLeadInput({ name: "Omar", email: "Omar@Example.com" }), {
    lead: { name: "Omar", phone: null, email: "omar@example.com", message: null },
  });
  assert.equal(parseLeadInput({ name: "Omar" }).error, "Give a phone number or an email.");
  assert.equal(parseLeadInput({ phone: "0501112233" }).error, "Give your name.");
  assert.equal(parseLeadInput({ name: "x", phone: "12" }).error, "That phone number looks too short.");
  assert.equal(parseLeadInput({ name: "x", email: "not-an-email" }).error, "That email does not look right.");
  assert.deepEqual(parseLeadInput({ name: "Bot", phone: "0501112233", website: "http://spam" }), { spam: true });
  assert.ok(parseLeadInput({ name: "x".repeat(101), phone: "0501112233" }).error);
});

test("Zapier and Google Ads send other field names; they are read too", () => {
  assert.deepEqual(parseLeadInput({ full_name: "Lina", phone_number: "971502223344" }).lead.name, "Lina");
  assert.equal(parseLeadInput({ full_name: "Lina", phone_number: "971502223344" }).lead.phone, "971502223344");
  assert.equal(parseLeadInput({ first_name: "Lina", last_name: "Haddad", email: "l@x.ae" }).lead.name, "Lina Haddad");
});

test("a form: name, source, mode, agents and the pass-on time", () => {
  assert.deepEqual(parseLeadForm({ name: "Website", source: "Website" }), {
    form: { name: "Website", source: "Website", mode: "rotation", agentIds: [], passAfterMinutes: null, active: true },
  });
  assert.deepEqual(parseLeadForm({ name: "QR", source: "Open house", mode: "one", agentIds: [A], passAfterMinutes: 30, active: false }).form.agentIds, [A]);
  assert.ok(parseLeadForm({ name: "", source: "x" }).error);
  assert.ok(parseLeadForm({ name: "x", source: "x", mode: "lottery" }).error);
  assert.equal(parseLeadForm({ name: "x", source: "x", mode: "one" }).error, "One agent: pick the agent.");
  assert.ok(parseLeadForm({ name: "x", source: "x", passAfterMinutes: 2 }).error);
  assert.ok(parseLeadForm({ name: "x", source: "x", agentIds: ["nope"] }).error);
});
