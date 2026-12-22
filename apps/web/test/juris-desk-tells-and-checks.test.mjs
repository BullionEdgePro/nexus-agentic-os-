/**
 * The file window tells and checks (22 Dec 2026), JurisPrime only: after a file
 * moves step it offers "Tell the client" with the step's client sentence
 * written in (editable), and says when the client was told; a legal file's
 * other party shows "Possible conflict: …" or "No match among past clients",
 * with the tick still a person's. ABR's desk (and any file window without the
 * JurisPrime tools) shows neither.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §2
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { FileDetail } from "@/app/deck/desk/file-detail";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const NOW = Date.parse("2026-12-22T12:00:00Z");
const ago = (hours) => new Date(NOW - hours * 3_600_000).toISOString();

const file = (over = {}) => ({
  id: "f1", contact: { id: "c1", name: "Sara Khan" }, lane: "legal", step: "L4", inStepSince: ago(1),
  service: null, assignee: null, summary: "Divorce", quoteAed: null, quoteSentAt: null, paymentLink: null,
  paidAed: null, paidOn: null, documentsIn: [], documentsRequired: [], otherParty: "Al Noor Trading",
  conflictCheckedAt: ago(2), conflictCheckedBy: "Jana", engagementSignedOn: null, poaIssuedOn: null, dueOn: null,
  notes: null, openedBy: "staff", closedAt: null, closedReason: null, updatedAt: ago(0), nextBookingAt: null, ...over,
});
const moved = (toldAt = null) => [
  { kind: "open", from: null, to: "L1", reason: null, by: "Jana", at: ago(50), toldAt: null },
  { kind: "move", from: "L3", to: "L4", reason: null, by: "Jana", at: ago(1), toldAt },
];
const growth = (over = {}) => ({ conflicts: { otherParty: "Al Noor Trading", matches: [] }, onCheckConflicts() {}, onTell: async () => true, ...over });

const detail = (f, over = {}) =>
  renderToStaticMarkup(
    createElement(FileDetail, {
      file: f, services: [], agents: [], history: moved(), now: NOW, origin: null, message: "", chatHref: null,
      canEdit: true, isAdmin: false, onSave: async () => true, onMove() {}, onClose() {}, onReopen() {}, onCopy() {}, onDismiss() {},
      ...over,
    })
  );

test("after a move, Tell the client offers the step's sentence, ready to edit", () => {
  const html = detail(file(), { growth: growth() });
  assert.match(html, /Tell the client/);
  assert.match(html, /<textarea[^>]*aria-label="Message to the client"[^>]*>Hi Sara,\nYour consultation is booked\.<\/textarea>/);
  assert.match(html, /Send in their chat/);
  assert.match(html, /24 hours/);
});

test("a move already told says so, and is not offered again", () => {
  const html = detail(file(), { growth: growth(), history: moved(ago(0.5)) });
  assert.match(html, /Client told/);
  assert.doesNotMatch(html, /Send in their chat/);
});

test("no Tell the client before any move, or on a closed file", () => {
  assert.doesNotMatch(detail(file(), { growth: growth(), history: moved().slice(0, 1) }), /Send in their chat/);
  assert.doesNotMatch(detail(file({ closedAt: ago(0), closedReason: "completed" }), { growth: growth() }), /Send in their chat/);
});

test("a legal file's other party: no match, or the possible conflict in a line, never a note", () => {
  assert.match(detail(file(), { growth: growth() }), /No match among past clients/);
  const html = detail(file(), {
    growth: growth({
      conflicts: {
        otherParty: "Al Noor Trading",
        matches: [
          { name: "Al Noor Trading LLC", how: "client", business: "JurisPrime", lane: "attestation", laneName: "Attestation & true copy", step: "Documents in", openedOn: "2026-12-01", closed: false },
          { name: "AL-NOOR TRADING L.L.C.", how: "other_party", business: "JurisPrime Legal", lane: "legal", laneName: "Legal consultation", step: "Conflict check", openedOn: "2026-11-20", closed: true },
        ],
      },
    }),
  });
  assert.match(html, /Possible conflict: Al Noor Trading LLC is a client/);
  assert.match(html, /AL-NOOR TRADING L\.L\.C\. is the other party on a file/);
  assert.match(html, /Check again/);
  assert.match(html, /Conflict check done/, "the tick stays a person's");
  assert.match(detail(file(), { growth: growth({ conflicts: null }) }), /Checking past clients/);
});

test("without the JurisPrime tools (ABR, any other desk) the window is as before", () => {
  const html = detail(file());
  for (const s of ["Tell the client", "Send in their chat", "No match among past clients", "Possible conflict", "Check again"]) {
    assert.ok(!html.includes(s), `should not show ${s}`);
  }
});

test("the desk passes the tools only to a JurisPrime business, and asks the two new routes", () => {
  const panel = read("app/deck/desk/desk-panel.tsx");
  assert.match(panel, /inJurisPrimeFamily\(slug\)/);
  assert.match(panel, /growth=\{jurisPrime \?/);
  const api = read("lib/api.ts");
  assert.match(api, /\/desk\/files\/\$\{id\}\/conflicts/);
  assert.match(api, /\/desk\/files\/\$\{id\}\/tell-client/);
});
