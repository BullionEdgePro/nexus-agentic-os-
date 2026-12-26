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
    agentUserId: null,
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

// 26 Dec 2026, live SFS: all 53 WhatsApp enquiries came with empty listing and
// agent details, so every one was handed to a random member of staff. The
// message itself always carries Bayut's link.
const said = (message, over = {}) =>
  readBayutEnquiry({ ...item({ listing: { id: null, reference: null }, inquirer: { message } }), agent_details: undefined, ...over });

test("the listing named only in the message is read from Bayut's link and reference (26 Dec 2026)", () => {
  const pm = said("I'm interested in this property on Bayut: https://www.bayut.com/pm/12345678/0a1b2c3d-0000-4000-8000-000000000001 Ref: 104733-AbC9xY");
  assert.equal(pm.bayutId, "12345678");
  assert.equal(pm.reference, "104733-AbC9xY");
  const page = said("Reference no.: SFS-AB-1021\nLink: https://www.bayut.com/property/details-87654321.html.");
  assert.equal(page.bayutId, "87654321");
  assert.equal(page.reference, "SFS-AB-1021");
  assert.equal(said("https://www.bayut.com/ar/pm/12345678/undefined").bayutId, "12345678", "the Arabic and Russian sites too");
});

test("a message sent from an agent's own Bayut page names that agent", () => {
  const e = said("Hi, I found your profile on Bayut https://www.bayut.com/brokers/aisha-khan-2468101/0a1b2c3d");
  assert.equal(e.agentUserId, "2468101");
  assert.equal(e.bayutId, null);
  assert.equal(said("https://www.bayut.com/brokers/aisha-khan-2468101.html").agentUserId, "2468101");
  assert.equal(said("hello", { agent_details: { url: "https://www.bayut.com/brokers/aisha-khan-2468101.html" } }).agentUserId, "2468101");
});

test("what Bayut says itself comes before the message, and other words are never taken for a listing", () => {
  const e = readBayutEnquiry(item({ inquirer: { message: "https://www.bayut.com/pm/99999999/x Ref: OTHER-1" } }));
  assert.equal(e.bayutId, "7788123");
  assert.equal(e.reference, "SFS-D3197111");
  const plain = said("Please refer me, my number is 0501112233. Preference: sea view. https://evil.example/pm/12345678/x");
  assert.equal(plain.bayutId, null);
  assert.equal(plain.reference, null);
  assert.equal(plain.agentUserId, null);
});
