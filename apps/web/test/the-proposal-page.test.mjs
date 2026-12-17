/**
 * The client's proposal page (16 Dec 2026): every unit with photos, price in
 * the chosen currency (or none), facts, permit and listing agent's BRN, an
 * "I'm interested" per unit, the agent's WhatsApp and a Download PDF button;
 * Arabic labels right to left. Never stored, never indexed.
 * Spec: docs/superpowers/specs/2026-12-16-proposals-design.md "Screen"
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { ProposalPage, ProposalGone } from "@/app/proposal/[token]/proposal-view";
import { SendProposal } from "@/app/deck/workflow/board/send-proposal";

const TOKEN = "T".repeat(43);
const API = "http://api.test";
const UNIT = {
  unitId: "11111111-1111-4111-8111-111111111111",
  title: "Palm villa with beach access",
  description: "A four-bedroom villa on the Palm.",
  purpose: "sale",
  priceAed: 1000000,
  propertyType: "villa",
  bedrooms: 4,
  bathrooms: 5,
  sizeSqft: 5200,
  furnishing: "furnished",
  community: "Palm Jumeirah",
  subCommunity: "Frond K",
  amenities: ["private_pool"],
  availableFrom: null,
  photos: ["11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222", "https://assets.bayut.com/1.jpg"],
  permitNumber: "71450",
  agent: { name: "Rinal", brn: "34623" },
};
const VIEW = {
  businessName: "SFS International",
  recipientFirstName: "Sara",
  currency: "AED",
  language: "en",
  orn: "12345",
  contact: { name: "Aisha Khan", firstName: "Aisha", whatsapp: "971500000001" },
  expiresAt: "2027-01-15T06:00:00.000Z",
  units: [UNIT, { ...UNIT, unitId: "33333333-3333-4333-8333-333333333333", title: "Second villa" }],
  interestedUnitIds: [],
};
const page = (over = {}) => renderToStaticMarkup(createElement(ProposalPage, { view: { ...VIEW, ...over }, token: TOKEN, apiUrl: API }));

test("every unit, its price, facts, permit and the listing agent's BRN", () => {
  const html = page();
  for (const s of ["SFS International", "For Sara", "Palm villa with beach access", "Second villa", "AED 1,000,000", "4 bedrooms", "5,200 sq ft",
    "Frond K, Palm Jumeirah", "Private pool", "Trakheesi permit 71450", "Listed by Rinal · BRN 34623", "ORN 12345", "2 properties"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
});

test("a photo through the link, or Bayut's own address", () => {
  const html = page();
  assert.ok(html.includes(`${API}/proposals/${TOKEN}/photos/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg`));
  assert.ok(html.includes('src="https://assets.bayut.com/1.jpg"'));
});

test("USD at the peg, or no price at all", () => {
  assert.ok(page({ currency: "USD" }).includes("USD 272,294"));
  const hidden = page({ units: [{ ...UNIT, priceAed: null }] });
  assert.ok(!hidden.includes("AED"));
  assert.ok(hidden.includes("Price on request"));
});

test("Arabic labels, right to left", () => {
  const html = page({ language: "ar" });
  assert.ok(html.includes('dir="rtl"'));
  assert.ok(html.includes("أنا مهتم"));
  assert.ok(html.includes("تنزيل PDF"));
});

test("interest per unit, WhatsApp the agent, a PDF button, and a gone sentence", () => {
  const html = page({ interestedUnitIds: [UNIT.unitId] });
  assert.equal((html.match(/I&#x27;m interested/g) ?? []).length, 1, "the marked one says thank you instead");
  assert.ok(html.includes("You said you are interested"));
  assert.ok(html.includes("https://wa.me/971500000001"));
  assert.ok(html.includes("Download PDF"));
  assert.ok(renderToStaticMarkup(createElement(ProposalGone)).includes("no longer available"));
});

test("the page is never stored or indexed, and prints clean", () => {
  const cfg = readFileSync(new URL("../next.config.mjs", import.meta.url), "utf8");
  assert.match(cfg, /source: "\/proposal\/:path\*"/);
  const css = readFileSync(new URL("../app/proposal/proposal.css", import.meta.url), "utf8");
  assert.match(css, /@media print/);
  assert.match(css, /break-inside: avoid/);
});

test("the deal window's Send proposal: choices, the link, and the list", () => {
  const html = renderToStaticMarkup(
    createElement(SendProposal, {
      slug: "sfs",
      dealId: "d1",
      offeredCount: 2,
      canSend: true,
      initial: [
        { id: "p1", dealId: "d1", unitIds: ["u1", "u2"], currency: "USD", language: "en", showPrice: true, sharedBy: "Aisha Khan",
          createdAt: "2026-12-16T08:00:00Z", expiresAt: "2027-01-15T08:00:00Z", revokedAt: null, firstViewedAt: "2026-12-16T09:00:00Z",
          lastViewedAt: "2026-12-16T09:00:00Z", viewCount: 2, interestedUnitIds: ["u2"], active: true },
      ],
    })
  );
  for (const s of ["Send proposal", "AED", "USD", "English", "Arabic", "Show prices", "2 units · USD", "Opened 2 times", "Interested in 1", "Stop link"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  const none = renderToStaticMarkup(createElement(SendProposal, { slug: "sfs", dealId: "d1", offeredCount: 0, canSend: true, initial: [] }));
  assert.ok(none.includes("Offer a unit first"));
});

test("over 20 offered units, the button and a note say only the first 20 go (REM polish, 17 Dec 2026)", () => {
  const html = renderToStaticMarkup(createElement(SendProposal, { slug: "sfs", dealId: "d1", offeredCount: 23, canSend: true, initial: [] }));
  assert.match(html, />Send 20 of 23 units</);
  assert.match(html, /A proposal holds up to 20 units/);
  const ok = renderToStaticMarkup(createElement(SendProposal, { slug: "sfs", dealId: "d1", offeredCount: 3, canSend: true, initial: [] }));
  assert.match(ok, />Send 3 units</);
  assert.doesNotMatch(ok, /holds up to 20/);
});
