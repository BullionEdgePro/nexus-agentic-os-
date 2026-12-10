/**
 * The board's search bar (10 Dec 2026): staff type a building, area, reference,
 * Bayut number, permit, owner, agent or bedrooms and the board keeps only the
 * cards that match — every word must be found somewhere on the card, in any
 * case, accents and extra spaces ignored. Empty search: every card.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { REAL_ESTATE_WORKFLOW } from "@nexus/shared";
import { WorkflowBoardView } from "@/app/deck/workflow/board/board-view";
import { cardMatches, searchWords } from "@/lib/workflow/board-search";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const ME = { id: "e1", name: "Rinal Bhoi" };

const unit = (over) => ({
  kind: "unit", id: "u0", step: "S6", inStepSince: new Date(NOW).toISOString(), reference: "Unit", community: null,
  propertyType: null, bedrooms: null, purpose: null, priceAed: null, cheques: null, ejariReady: false, titleDeed: false,
  ownerDocs: false, formASignedOn: null, permitNumber: null, permitExpiresOn: null, liveOn: [], owner: null, agent: ME,
  notes: null, dealIds: [], updatedAt: new Date(NOW).toISOString(), title: null, description: null, sizeSqft: null,
  bathrooms: null, furnishing: null, city: "Dubai", subCommunity: null, building: null, parking: null, amenities: [],
  availableFrom: null, photos: [],
  portals: { bayut: { wanted: false }, dubizzle: { wanted: false }, property_finder: { wanted: false } },
  bayutLocation: null, bayutImport: null, pocket: { on: false, since: null, shares: [] },
  ...over,
});
const deal = (over) => ({
  kind: "deal", id: "d0", step: "D3", inStepSince: new Date(NOW).toISOString(), contact: { id: "c1", name: null },
  purpose: "rent", budgetAed: null, offerAed: null, ejariNumber: null, kycDone: false, formFSignedOn: null,
  dldTransferOn: null, dealValueAed: null, commissionAed: null, agent: ME, notes: null, unitIds: [], nextViewingAt: null,
  ...over,
});

const MARINA = unit({
  id: "u1", reference: "SFS-D3197111", title: "Furnished 2BR with Sea View", community: "Dubai Marina",
  building: "Marina Gate 2", bedrooms: 2, propertyType: "apartment", permitNumber: "71234567",
  owner: { contactId: "c9", name: "Ahmed Al Mansoori" },
  bayutImport: { bayutId: "17453644", bayutReference: "BY-REF-88", portals: { bayut: "active", dubizzle: "active" } },
});
const LAGOONS = unit({ id: "u2", reference: "Malta 1", title: "4BR Townhouse", community: "Damac Lagoons", subCommunity: "Malta", bedrooms: 4, propertyType: "townhouse", agent: { id: "e2", name: "Pooja" } });
const BUYER = deal({ id: "d1", contact: { id: "c2", name: "Sara Khan" }, notes: "Wants Marina view" });

test("an empty search keeps every card", () => {
  for (const q of ["", "   "]) {
    assert.deepEqual(searchWords(q), []);
    assert.equal(cardMatches(MARINA, searchWords(q)), true);
  }
});

test("a card matches on building, area, reference, title, Bayut number, permit, owner and agent", () => {
  const hits = (q) => [MARINA, LAGOONS, BUYER].filter((c) => cardMatches(c, searchWords(q))).map((c) => c.id);
  assert.deepEqual(hits("marina gate"), ["u1"]);
  assert.deepEqual(hits("damac"), ["u2"]);
  assert.deepEqual(hits("sfs-d3197111"), ["u1"]);
  assert.deepEqual(hits("17453644"), ["u1"], "Bayut's own number");
  assert.deepEqual(hits("by-ref-88"), ["u1"], "Bayut's reference");
  assert.deepEqual(hits("71234567"), ["u1"], "permit");
  assert.deepEqual(hits("ahmed"), ["u1"], "owner");
  assert.deepEqual(hits("pooja"), ["u2"], "agent");
  assert.deepEqual(hits("sara"), ["d1"], "a buyer's name on a deal");
  assert.deepEqual(hits("townhouse"), ["u2"]);
});

test("every word must match, in any order and any case; accents and extra spaces are ignored", () => {
  const hits = (q) => [MARINA, LAGOONS].filter((c) => cardMatches(c, searchWords(q))).map((c) => c.id);
  assert.deepEqual(hits("  MARINA   2br "), ["u1"]);
  assert.deepEqual(hits("4br lagoons"), ["u2"]);
  assert.deepEqual(hits("4 bed"), ["u2"], "4 bed = the bedrooms");
  assert.deepEqual(hits("marina townhouse"), [], "both words must be on the same card");
  assert.deepEqual(hits("Málta"), ["u2"]);
});

test("the board shows only the matching cards, and says when none match", () => {
  const board = {
    viewer: { employeeId: "e1", seesAll: false }, units: [MARINA, LAGOONS], deals: [BUYER], hidden: { D5: 2 },
    hotWaiting: [], closed30: { let: 0, sold: 0, won: 0, commissionAed: 0 }, today: "2026-12-10", portalFeed: null,
    ornSet: true, agentBrns: {}, agentsGone: [], pfConnection: "none", bayutConnection: "none", bayutLinked: {},
  };
  const view = (search) =>
    renderToStaticMarkup(
      createElement(WorkflowBoardView, {
        workflow: REAL_ESTATE_WORKFLOW, board, audit: null, now: NOW, search,
        onMove: async () => {}, onOpen: () => {}, onAdd: () => {},
      })
    );
  const found = view("lagoons");
  assert.match(found, /4BR Townhouse|Malta 1/);
  assert.doesNotMatch(found, /Marina Gate 2|SFS-D3197111/);
  const none = view("jumeirah");
  assert.match(none, /No card matches/);
});

// Review, 10 Dec 2026: "1 br" found 11-bedroom cards, and prices typed with commas found nothing.
test("bedrooms match whole numbers only, and a price may be typed with commas", () => {
  const one = unit({ id: "u5", reference: "Studio Tower", bedrooms: 1, priceAed: 1500000 });
  const eleven = unit({ id: "u6", reference: "Palace", bedrooms: 11 });
  assert.equal(cardMatches(one, searchWords("1 br")), true);
  assert.equal(cardMatches(eleven, searchWords("1 br")), false);
  assert.equal(cardMatches(eleven, searchWords("11 bed")), true);
  assert.equal(cardMatches(one, searchWords("1,500,000")), true);
  assert.equal(cardMatches(one, searchWords("AED 1,500,000")), false, "every word still counts");
});
