/**
 * Bayut enquiries (16 Dec 2026): what Nexus reads from one item of Bayut's
 * GET /v1/leads (docs/reference/bayut-profolio-api.md §7) — the enquirer, how
 * they asked, and which listing they asked about.
 * Spec: docs/superpowers/specs/2026-12-16-listing-plus-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readBayutEnquiry, bayutEnquiriesFrom } from "@nexus/shared";

const item = (over = {}) => ({
  lead: { id: "email|5b0c1d2e-0000-4000-8000-000000000001", source: "bayut", target: "listing", channel: "email", date_time: "2026-12-16 09:30:00", ...over.lead },
  agent_details: { name: "Aisha Khan", email: "aisha@sfs.ae" },
  listing_details: { id: 7788123, reference: "SFS-D3197111", category: "Apartments", ...over.listing },
  inquirer_details: { name: "Sara Khan", cell: "+971 50 111 2233", email: "Sara@Mail.com", message: "Is it still free?", enquirer_type: "End-User", ...over.inquirer },
});

test("an enquiry carries who asked, how, when, and the Bayut listing", () => {
  assert.deepEqual(readBayutEnquiry(item()), {
    externalId: "email|5b0c1d2e-0000-4000-8000-000000000001",
    channel: "email",
    at: "2026-12-16T09:30:00.000Z",
    name: "Sara Khan",
    phone: "971501112233",
    email: "sara@mail.com",
    message: "Is it still free?",
    bayutId: "7788123",
    reference: "SFS-D3197111",
    agentName: "Aisha Khan",
    agentEmail: "aisha@sfs.ae",
  });
});

test("WhatsApp and phone enquiries keep their channel; a local 05 number gets 971", () => {
  const wa = readBayutEnquiry(item({ lead: { id: "whatsapp|1", channel: "whatsapp" }, inquirer: { cell: "0502223344", email: null } }));
  assert.equal(wa.channel, "whatsapp");
  assert.equal(wa.phone, "971502223344");
  assert.equal(wa.email, null);
  assert.equal(readBayutEnquiry(item({ lead: { id: "phone|2", channel: "phone" } })).channel, "phone");
});

test("no way to reach them, no id, or another agent asking: not a lead", () => {
  assert.equal(readBayutEnquiry(item({ inquirer: { cell: null, email: null } })), null);
  assert.equal(readBayutEnquiry(item({ lead: { id: null } })), null);
  assert.equal(readBayutEnquiry(item({ inquirer: { enquirer_type: "Agent" } })), null);
  assert.equal(readBayutEnquiry(null), null);
  assert.equal(readBayutEnquiry("x"), null);
});

test("a missing name is said plainly; a bad email is dropped, not the enquiry; long text is cut", () => {
  const e = readBayutEnquiry(item({ inquirer: { name: "  ", email: "not-an-email", message: "x".repeat(3000) } }));
  assert.equal(e.name, "Bayut enquirer");
  assert.equal(e.email, null);
  assert.equal(e.phone, "971501112233");
  assert.equal(e.message.length, 2000);
  assert.equal(readBayutEnquiry(item({ listing: { id: null, reference: null } })).bayutId, null);
});

test("Nexus asks Bayut for the last two days of the business's own calendar", () => {
  assert.equal(bayutEnquiriesFrom(new Date("2026-12-16T21:30:00Z"), "Asia/Dubai"), "2026-12-16", "already 17 Dec in Dubai");
  assert.equal(bayutEnquiriesFrom(new Date("2026-12-16T10:00:00Z"), "Asia/Dubai"), "2026-12-15");
});

test("the Bayut agent who got the enquiry is kept, so past leads go back to them (17 Dec 2026)", () => {
  const e = readBayutEnquiry({ ...item(), agent_details: { name: "  Bilal  Rana ", email: "Bilal@SFS.ae " } });
  assert.equal(e.agentName, "Bilal Rana");
  assert.equal(e.agentEmail, "bilal@sfs.ae");
  const none = readBayutEnquiry({ ...item(), agent_details: undefined });
  assert.equal(none.agentName, null);
  assert.equal(none.agentEmail, null);
});
