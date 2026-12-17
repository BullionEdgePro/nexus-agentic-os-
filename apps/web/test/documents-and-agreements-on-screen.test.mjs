/**
 * Documents and agreements on screen (16 Dec 2026): a customer's or a unit's
 * papers in its window; an agreement made from a deal, corrected while a
 * draft, sent as one link per signer, then signed on a page with no sign-in;
 * the signed copy; the admin's form editor.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { DocumentsSection } from "@/app/deck/workflow/board/documents-section";
import { AgreementsSection } from "@/app/deck/workflow/board/agreements-section";
import { SigningPage, SignedCopy, AgreementGone } from "@/app/sign/agreement-view";
import { TemplateEditor } from "@/app/deck/agreements/template-editor";

const doc = (over) => ({
  id: "d1", kind: "passport", fileName: "Sara passport.pdf", mime: "application/pdf", sizeBytes: 245760,
  uploadedBy: "Aisha Khan", createdAt: "2026-12-16T06:00:00.000Z", canRemove: true, ...over,
});
const fields = [
  { key: "client_name", label: "Buyer's name", type: "text", required: true, value: "Sara Khan" },
  { key: "deposit_aed", label: "Deposit (AED)", type: "money", required: true, value: "" },
  { key: "conditions", label: "Special conditions", type: "longtext", required: false, value: "" },
];
const signer = (over) => ({ id: "s1", role: "Buyer", name: "Sara Khan", phone: "971501110001", email: null, signedAt: null, openedAt: null, url: null, ...over });
const agreement = (over) => ({
  id: "a1", title: "Form F — sale contract", status: "draft", fields, terms: "1. The buyer and the seller agree to the sale of the property.",
  signers: [signer({}), signer({ id: "s2", role: "Agent", name: "Aisha Khan", phone: "971500000021" })],
  createdAt: "2026-12-16T06:00:00.000Z", sentAt: null, signedAt: null, viewUrl: "/agreement/VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV", canChange: true, ...over,
});
const template = (over) => ({ id: "t1", code: "F", name: "Form F — sale contract", fields, signerRoles: ["Seller", "Buyer", "Agent"], terms: "x".repeat(60), active: true, termsReady: true, ...over });

test("a customer's documents: kind, name, size, who added it; Remove only where allowed; an add form", () => {
  const html = renderToStaticMarkup(
    createElement(DocumentsSection, {
      slug: "sfs", owner: "contact", ownerId: "c1", canAdd: true,
      initial: [doc({}), doc({ id: "d2", kind: "emirates_id", fileName: "EID front.jpg", mime: "image/jpeg", sizeBytes: 900, canRemove: false })],
    })
  );
  for (const s of ["Documents", "Passport", "Sara passport.pdf", "240 KB", "Aisha Khan", "Emirates ID", "EID front.jpg", "900 B", "Add a document", "Title deed", "PDF, JPEG, PNG or WebP · up to 10 MB"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  assert.equal((html.match(/>Remove</g) ?? []).length, 1, "only the one this person may remove");
  assert.ok(!html.includes("Floor plan"), "a customer's kinds, not a unit's");
});

test("Replace sits beside Remove on the documents this person may change, and takes the same files as Add", () => {
  const html = renderToStaticMarkup(
    createElement(DocumentsSection, {
      slug: "sfs", owner: "contact", ownerId: "c1", canAdd: false,
      initial: [doc({}), doc({ id: "d2", fileName: "EID front.jpg", canRemove: false })],
    })
  );
  assert.equal((html.match(/>Replace</g) ?? []).length, 1, "only on the one this person may change");
  assert.match(html, /aria-label="Replace Sara passport.pdf with a new file"/);
  assert.ok(!html.includes("Replace EID front.jpg"));
  assert.equal((html.match(/accept="application\/pdf,image\/jpeg,image\/png,image\/webp"/g) ?? []).length, 1, "a file picker on the replaceable one");
  assert.match(html, /class="doc-actions"/);
});

test("a unit's documents offer a unit's kinds, and an empty list says so", () => {
  const html = renderToStaticMarkup(createElement(DocumentsSection, { slug: "sfs", owner: "unit", ownerId: "u1", canAdd: true, initial: [] }));
  assert.ok(html.includes("No documents yet."));
  assert.ok(html.includes("Floor plan") && html.includes("Brochure"));
  assert.ok(!html.includes("Emirates ID"));
});

test("a draft agreement: its fields to fill, who signs, Send for signing; a form whose terms are missing says so", () => {
  const html = renderToStaticMarkup(
    createElement(AgreementsSection, {
      slug: "sfs", dealId: "deal1", canEdit: true,
      initial: { agreements: [agreement({})], templates: [template({}), template({ id: "t2", code: "A", name: "Form A — listing", termsReady: false })] },
    })
  );
  for (const s of ["Agreements", "Form F — sale contract", "Draft", "Buyer&#x27;s name", "Sara Khan", "Deposit (AED)", "Special conditions", "Who signs", "Buyer", "Agent", "Send for signing", "Void", "Start an agreement", "Form A — listing (terms not filled in yet)"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
});

test("a sent agreement: each signer's state, a link to copy or send on WhatsApp; a signed one opens its copy", () => {
  const sent = agreement({
    id: "a2", status: "sent", sentAt: "2026-12-16T07:00:00.000Z",
    signers: [signer({ url: "/sign/TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT", openedAt: "2026-12-16T08:00:00.000Z" }), signer({ id: "s2", role: "Agent", name: "Aisha Khan", signedAt: "2026-12-16T07:05:00.000Z" })],
  });
  const signed = agreement({ id: "a3", status: "signed", signedAt: "2026-12-16T09:00:00.000Z", signers: [signer({ signedAt: "2026-12-16T09:00:00.000Z" })] });
  const html = renderToStaticMarkup(
    createElement(AgreementsSection, { slug: "sfs", dealId: "deal1", canEdit: true, initial: { agreements: [sent, signed], templates: [template({})] } })
  );
  for (const s of ["Sent for signing", "Opened — the link is with them", "Signed 16 Dec", "Copy link", "Send on WhatsApp", "wa.me/971501110001", "Signed by everyone", "Open the signed copy", "/agreement/VVV"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  assert.ok(!html.includes("Send for signing<"), "nothing left to send");
});

test("the signing page: what is signed, the terms, typed name, a pad to draw on, the agreement box", () => {
  const view = {
    businessName: "SFS International", title: "Form F — sale contract", fields: [{ ...fields[0] }, { ...fields[1], value: "145000" }], terms: "1. The buyer and the seller agree.",
    status: "sent", contentHash: "ab".repeat(32), me: { role: "Buyer", name: "Sara Khan", signedAt: null },
    signers: [{ id: "s1", role: "Buyer", name: "Sara Khan", signedAt: null, typedName: null, hasSignature: false }, { id: "s2", role: "Agent", name: "Aisha Khan", signedAt: "2026-12-16T07:05:00.000Z", typedName: "Aisha Khan", hasSignature: true }],
  };
  const html = renderToStaticMarkup(createElement(SigningPage, { view, token: "T".repeat(43), apiUrl: "https://api.example" }));
  for (const s of ["SFS International", "Form F — sale contract", "Buyer&#x27;s name", "145,000", "1. The buyer and the seller agree.", "You sign as Buyer", "Type your full name", "Draw your signature", "Clear", "I agree to sign this agreement electronically", "Sign", "Aisha Khan", "Signed"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  const done = renderToStaticMarkup(createElement(SigningPage, { view: { ...view, me: { ...view.me, signedAt: "2026-12-16T09:00:00.000Z" } }, token: "T".repeat(43), apiUrl: "" }));
  assert.ok(done.includes("You signed this on 16 Dec"));
  assert.ok(!done.includes("Draw your signature"));
  assert.ok(renderToStaticMarkup(createElement(AgreementGone)).includes("This link does not work any more"));
});

test("the signed copy: each signature as a picture, the typed name, a Print button", () => {
  const view = {
    businessName: "SFS International", title: "Form F — sale contract", fields: [{ ...fields[0] }], terms: "1. Terms.", status: "signed", contentHash: "cd".repeat(32), me: null,
    signers: [{ id: "11111111-1111-4111-8111-111111111111", role: "Buyer", name: "Sara Khan", signedAt: "2026-12-16T09:00:00.000Z", typedName: "Sara K", hasSignature: true }],
  };
  const html = renderToStaticMarkup(createElement(SignedCopy, { view, token: "V".repeat(43), apiUrl: "https://api.example" }));
  for (const s of ["Signed by everyone", "Sara K", `https://api.example/agreements/${"V".repeat(43)}/signatures/11111111-1111-4111-8111-111111111111`, "Print", "cd".repeat(32)]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
});

test("the form editor: each field with its type and Required, who signs, the terms, Save", () => {
  const html = renderToStaticMarkup(createElement(TemplateEditor, { template: template({ termsReady: false }), onSave: async () => {} }));
  for (const s of ["Form F — sale contract", "Buyer&#x27;s name", "Money", "Long text", "Required", "Add a field", "Who signs", "Seller", "Terms", "Paste the current terms", "In use", "Save"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
});
