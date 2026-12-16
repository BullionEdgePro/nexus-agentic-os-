/**
 * The rules for documents and agreements (16 Dec 2026): a file is what its
 * first bytes say; Form A, B and F exist and cannot be sent until the terms are
 * pasted; the form builder; fields filled from the card and checked by type;
 * one signer per role; a signature needs a name, a drawing and agreement.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUILT_IN_TEMPLATES,
  cleanFileName,
  fillFields,
  isKindFor,
  missingRequired,
  parseFieldValues,
  parseSignature,
  parseSigners,
  parseTemplate,
  sniffDocument,
  termsReady,
} from "@nexus/shared";

const bytes = (...xs) => new Uint8Array([...xs, ...new Array(16).fill(0)]);

test("a file is what its first bytes say, not its name", () => {
  assert.equal(sniffDocument(bytes(0x25, 0x50, 0x44, 0x46)), "application/pdf");
  assert.equal(sniffDocument(bytes(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg");
  assert.equal(sniffDocument(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), "image/png");
  assert.equal(sniffDocument(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50)), "image/webp");
  assert.equal(sniffDocument(bytes(0x4d, 0x5a)), null, "a Windows program is refused");
  assert.equal(cleanFileName("C:\\Users\\x\\Emirates ID.jpeg", "image/jpeg"), "Emirates ID.jpg");
  assert.equal(cleanFileName('../../"evil"<>.pdf', "application/pdf"), "evil.pdf");
  assert.equal(cleanFileName("", "image/png"), "document.png");
  assert.ok(isKindFor("contact", "passport"));
  assert.ok(!isKindFor("unit", "passport"));
  assert.ok(isKindFor("unit", "floor_plan"));
});

test("Form A, B and F are there, and the terms must be pasted before signing", () => {
  assert.deepEqual(BUILT_IN_TEMPLATES.map((t) => t.code), ["A", "B", "F"]);
  assert.deepEqual(BUILT_IN_TEMPLATES[2].signerRoles, ["Seller", "Buyer", "Agent"]);
  assert.ok(BUILT_IN_TEMPLATES.every((t) => !termsReady(t.terms)));
  assert.ok(termsReady("1. The seller appoints the agent to market the property described above."));
});

test("the form builder: a name, typed fields with unique keys, signers, terms", () => {
  const got = parseTemplate({ name: " Rental form ", fields: [{ label: "Tenant", type: "text", required: true }, { label: "Tenant", type: "money" }], signerRoles: ["Tenant", "Landlord", "Tenant"], terms: "x" });
  assert.equal(got.template.name, "Rental form");
  assert.deepEqual(got.template.fields.map((f) => f.key), ["tenant", "tenant_2"]);
  assert.deepEqual(got.template.signerRoles, ["Tenant", "Landlord"]);
  assert.match(parseTemplate({ name: "x", fields: [{ label: "A", type: "colour" }], signerRoles: ["A"] }).error, /type/);
  assert.match(parseTemplate({ name: "x", fields: [], signerRoles: ["A"] }).error, /at least one field/);
  assert.match(parseTemplate({ name: "x", fields: [{ label: "A", type: "text" }], signerRoles: [] }).error, /who signs/);
});

test("fields fill from the card, are checked by type, and required ones are named when empty", () => {
  const filled = fillFields(BUILT_IN_TEMPLATES[1].fields, { client_name: "Sara Khan", agency_name: "SFS", budget_aed: 1500000 });
  assert.equal(filled.find((f) => f.key === "client_name").value, "Sara Khan");
  assert.equal(filled.find((f) => f.key === "budget_aed").value, "1500000");
  assert.ok(missingRequired(filled).includes("Commission (%)"));
  const ok = parseFieldValues(filled, { budget_aed: "1,600,000", contract_start: "2026-12-20" });
  assert.equal(ok.fields.find((f) => f.key === "budget_aed").value, "1600000");
  assert.match(parseFieldValues(filled, { budget_aed: "a lot" }).error, /number/);
  assert.match(parseFieldValues(filled, { contract_start: "20/12/2026" }).error, /date/);
  assert.equal(parseFieldValues(filled, { not_a_field: "x" }).fields.length, filled.length);
});

test("one signer per role, with a name; a UAE mobile is written in full", () => {
  const got = parseSigners([{ role: "Buyer", name: "Sara", phone: "050 111 2233" }, { role: "Agent", name: "Aisha", email: "A@SFS.AE" }], ["Buyer", "Agent"]);
  assert.deepEqual(got.signers, [
    { role: "Buyer", name: "Sara", phone: "971501112233", email: null },
    { role: "Agent", name: "Aisha", phone: null, email: "a@sfs.ae" },
  ]);
  assert.match(parseSigners([{ role: "Buyer", name: "Sara" }], ["Buyer", "Agent"]).error, /Agent's name/);
  assert.match(parseSigners([{ role: "Buyer", name: "Sara", email: "nope" }], ["Buyer"]).error, /email/);
});

test("a signature needs agreement, a typed name and a drawn PNG", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  assert.equal(parseSignature({ agree: true, typedName: " Sara  Khan ", signature: png }).typedName, "Sara Khan");
  assert.match(parseSignature({ agree: false, typedName: "Sara", signature: png }).error, /agree/);
  assert.match(parseSignature({ agree: true, typedName: "S", signature: png }).error, /name/);
  assert.match(parseSignature({ agree: true, typedName: "Sara", signature: "data:image/svg+xml;base64,PHN2Zz4=" }).error, /Draw/);
  assert.match(parseSignature({ agree: true, typedName: "Sara", signature: `data:image/png;base64,iVBORw0KGgo${"A".repeat(420000)}` }).error, /too large/);
});
