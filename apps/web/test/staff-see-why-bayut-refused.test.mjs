// Staff see why Bayut refused a listing (8 Dec 2026). The owner: "show to my
// staff also the reason why bayut if failed to list the property". Bayut's own
// words come back technical and often twice ("The listing is ineligible for
// rent listing. locationId: The listing is ineligible for rent listing."), and
// the Bayut page and My board said only "Refused". Now every place a staff
// member meets a refused listing gives Bayut's reason, with the field named in
// plain words, and what to fix: the Bayut page, My board, the unit's Listing
// window and Needs attention. Nexus sends a refused unit again by itself once
// something on it changes (bayut-sync: a refused body is held only as it is).
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { REAL_ESTATE_WORKFLOW } from "@nexus/shared";
import { bayutPermitAdvice, bayutRefusal, bayutRefusalLine } from "@/lib/workflow/bayut-refusal";
import { BayutListingsView } from "@/app/deck/bayut/view";
import { myBoardSummary } from "@/lib/workflow/my-board";
import { portalState } from "@/app/deck/workflow/board/portals-section";
import { attentionLine } from "@/lib/attention";

const NOU2222 = "The listing is ineligible for rent listing. locationId: The listing is ineligible for rent listing.";

// --- The words ------------------------------------------------------------------

test("Bayut's reason names the field in plain words and is said once", () => {
  const r = bayutRefusal(NOU2222);
  assert.equal(r.said, "Bayut location: The listing is ineligible for rent listing.");
  assert.match(r.fix, /Bayut does not take rent listings at this location/);
  assert.match(r.fix, /pick a more exact Bayut location/i);
  assert.match(r.fix, /Nexus sends it again by itself/);
});

test("a message with a different field error keeps both, the field in plain words", () => {
  const r = bayutRefusal("The given data was invalid. permit_number: The permit number is not valid.");
  assert.equal(r.said, "The given data was invalid. Permit number: The permit number is not valid.");
  assert.match(r.fix, /^Bayut could not find this permit number: check it digit by digit/, "10 Dec 2026: Bayut's reason gets its own fix");
});

test("each field Bayut names points staff at the thing to fix", () => {
  assert.match(bayutRefusal("Invalid. images.0.path: The image could not be downloaded.").fix, /photos/i);
  assert.match(bayutRefusal("Invalid. price: The price must be at least 1000.").fix, /price/i);
  assert.match(bayutRefusal("Invalid. title.en: The title may not be greater than 70 characters.").fix, /title/i);
  const agent = bayutRefusal("Invalid. user_id: The selected user is not active.");
  assert.match(agent.said, /^Invalid\. Agent: The selected user is not active\.$/);
  assert.match(agent.fix, /Bayut \(Profolio\) user/);
  assert.match(agent.fix, /ask an admin/i);
  assert.match(bayutRefusal("Invalid. location_id: The selected location is invalid.").fix, /Bayut location/);
});

test("Bayut's words alone point at the thing to fix when it names no field", () => {
  assert.match(bayutRefusal("Price must be a whole number").fix, /^Check the price/);
  assert.match(bayutRefusal("Too many photos").fix, /photos/);
  assert.match(bayutRefusal("Permit number does not match").fix, /^The permit is not for this listing/);
  assert.equal(bayutRefusal("Permit number does not match").said, "Permit number does not match");
  assert.match(bayutRefusal("The listing is ineligible for rent listing.").fix, /^Fix it on the unit/, "rent is not the price");
});

test("Bayut's own sentences (its rejected list) are kept as they are", () => {
  const r = bayutRefusal("Duplicate listing: this property is already listed by your agency");
  assert.equal(r.said, "Duplicate listing: this property is already listed by your agency");
  assert.match(r.fix, /duplicate of one already on Bayut/, "10 Dec 2026: a duplicate says what to do");
});

test("no reason from Bayut says so and sends staff to an admin", () => {
  for (const raw of [null, undefined, "", "   "]) {
    const r = bayutRefusal(raw);
    assert.equal(r.said, "Bayut gave no reason.");
    assert.match(r.fix, /ask an admin/i);
  }
  assert.equal(bayutRefusalLine(NOU2222), `${bayutRefusal(NOU2222).said} ${bayutRefusal(NOU2222).fix}`);
});

// --- Where staff see it ----------------------------------------------------------

const TZ = "Asia/Dubai";
const NOW = Date.parse("2026-12-08T08:00:00Z");
const ME = { id: "e1", name: "Nouman Hassan" };
const ROW = { wanted: false, state: null, message: null, syncedAt: null, permitComment: null, publishedAt: null };
const PHOTOS = ["p1", "p2", "p3"].map((id) => ({ id, width: 2048, height: 1536 }));
const unit = (over) => ({
  kind: "unit", id: "n1", step: "S10", inStepSince: "2026-12-07T08:00:00Z", reference: "NOU2222", community: "Dubai Hills Estate",
  propertyType: "apartment", bedrooms: 2, purpose: "rent", priceAed: 150000, cheques: null, ejariReady: false, titleDeed: false,
  ownerDocs: false, formASignedOn: "2026-12-01", permitNumber: "71450", permitExpiresOn: "2027-10-27", liveOn: [], owner: null, agent: ME,
  notes: null, dealIds: [], updatedAt: "2026-12-07T08:00:00Z", title: "Bright 2-bed in Hills Park",
  description: "A bright two-bedroom apartment with a balcony over the park.", sizeSqft: 1200, bathrooms: 2, furnishing: null,
  city: "Dubai", subCommunity: null, building: null, parking: null, amenities: [], availableFrom: null, photos: PHOTOS,
  bayutLocation: { id: 399, name: "UAE › Dubai › Dubai Hills Estate › Hills Park" },
  portals: { bayut: { ...ROW, wanted: true, state: "refused", message: NOU2222 }, dubizzle: { ...ROW, wanted: true, state: "refused", message: NOU2222 }, property_finder: ROW },
  pocket: { on: false, since: null, shares: [] },
  ...over,
});
const board = (units) => ({
  viewer: { employeeId: "e1", seesAll: false }, units, deals: [], hidden: {}, hotWaiting: [],
  closed30: { let: 0, sold: 0, won: 0, commissionAed: 0 }, today: "2026-12-08", portalFeed: null, ornSet: true,
  agentBrns: { e1: true }, agentsGone: [], pfConnection: "none", bayutConnection: "connected", bayutLinked: { e1: true },
});
const SETTINGS = {
  orn: "34502", feedUrl: null, lastReadAt: null, lastReadBy: null, agents: [],
  propertyFinder: { saved: false, environment: null, keyEnding: null, checkedAt: null, checkError: null, listingCallsReady: false },
  bayut: { saved: true, agencyName: "Sfs International Real Estate", tokenEnding: null, checkedAt: "2026-12-08T07:00:00.000Z", checkError: null, users: [], links: [] },
  bayutImport: { on: true, ranAt: "2026-12-08T07:00:00.000Z", cards: 0 },
};
const noop = () => {};
// What the server gives as live (26 Dec 2026: the page's tabs are the live ones and Not live).
const liveOf = (units) =>
  units
    .filter((u) => u.portals.bayut.state === "live" || u.portals.dubizzle.state === "live")
    .map((u) => ({
      unitId: u.id, canOpen: true, source: "nexus", title: u.title, reference: "SFS-1", propertyType: u.propertyType, bedrooms: u.bedrooms,
      bathrooms: u.bathrooms, sizeSqft: u.sizeSqft, purpose: u.purpose, priceAed: u.priceAed, place: u.community, community: u.community,
      agentName: u.agent.name, permitNumber: u.permitNumber, onBayut: true, onDubizzle: true, cover: null, updatedAt: u.updatedAt,
    }));
const bayutPage = (units) =>
  renderToStaticMarkup(
    createElement(BayutListingsView, {
      slug: "sfs-international", live: liveOf(units), tab: liveOf(units).length ? "live" : "off", onTab: noop,
      settings: SETTINGS, board: board(units), timezone: TZ, message: "", canSwitch: false, photoSrc: (u, p) => `/photos/${u}/${p}`,
      cardHref: (id) => `/deck/workflow?card=${id}`, onImport: noop, onCheckNow: noop, onRefresh: noop, onTakeOff: async () => true,
    })
  );
const decode = (html) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

// 10 Dec 2026: the refusals SFS met — what each one means, in plain words.
test("Bayut's own rejection reasons each get their own fix: type mismatch, expired permit, permit for another unit, misleading photos", () => {
  const live = "Property 17453644 is in rejected state on bayut. Reason: There is a mismatch in property type between the tag and the title / description.";
  const mismatch = bayutRefusal(`${live} property_id: Reason: The images are misleading.`);
  assert.match(mismatch.fix, /property type .*must match.*title and description/i);
  assert.match(mismatch.fix, /photos/i, "every reason gets its fix, not only the first");
  assert.match(bayutRefusal("The provided DLD/Trakheesi permit number has expired or is no longer valid.").fix, /expired.*new permit/i);
  assert.match(bayutRefusal("Reason: The permit number does not match the listing.").fix, /permit .*this unit.*type, size, bedrooms/i);
  assert.match(bayutRefusal("Reason: Images are misleading").fix, /real photos of this unit/i);
});

// 10 Dec 2026: Bayut checks each listing against its DLD (Trakheesi) permit. SFS's
// permits were right; the unit's size, bedrooms, price or location were not as the
// permit has them. Bayut's permit comments, in plain words, with what to change.
test("Bayut's permit check says which figures differ from the permit, and what to change", () => {
  const live = bayutPermitAdvice(
    "Size mismatch detected hence listing will display details as per the Trakheesi permit,Number of Bedrooms mismatch"
  );
  assert.match(live, /permit .*size and bedrooms/i);
  assert.match(live, /exactly as the permit/i);
  assert.match(bayutPermitAdvice("There is a Location mismatch"), /Bayut location .*building/i);
  assert.match(bayutPermitAdvice("Price mismatch detected hence listing will display details as per the Trakheesi permit"), /price/);
  assert.equal(bayutPermitAdvice("Compliance status is Valid and Permit Number is accurate"), null, "nothing to change");
  assert.equal(bayutPermitAdvice(null), null);
  assert.match(bayutRefusal("Property 1 is in rejected state on bayut. Reason: There is a property Size mismatch").fix, /size .*exactly as the permit/i);
});

test("the Bayut page gives staff the reason and what to fix under a refused listing", () => {
  const html = decode(bayutPage([unit()]));
  assert.match(html, /Bayut: Refused/);
  assert.match(html, /Bayut refused it: Bayut location: The listing is ineligible for rent listing\./);
  assert.match(html, /Bayut does not take rent listings at this location/);
});

test("the Bayut page says nothing extra under a live listing, and the truth under one Bayut could not be reached", () => {
  const live = unit({ portals: { bayut: { ...ROW, wanted: true, state: "live" }, dubizzle: { ...ROW, wanted: true, state: "live" }, property_finder: ROW } });
  assert.doesNotMatch(decode(bayutPage([live])), /refused it/);
  const failed = unit({ portals: { bayut: { ...ROW, wanted: true, state: "failed", message: "HTTP 502" }, dubizzle: ROW, property_finder: ROW } });
  const html = decode(bayutPage([failed]));
  assert.match(html, /Could not reach Bayut\. Nexus tries again by itself/);
  assert.doesNotMatch(html, /refused it/);
});

test("a live listing whose last change Bayut refused says so on the Bayut page", () => {
  const changed = unit({ portals: { bayut: { ...ROW, wanted: true, state: "live", message: NOU2222 }, dubizzle: { ...ROW, wanted: true, state: "live" }, property_finder: ROW } });
  assert.match(decode(bayutPage([changed])), /Bayut refused the last change: Bayut location: The listing is ineligible/);
});

test("My board gives the reason, not only that Bayut refused it", () => {
  const s = myBoardSummary(REAL_ESTATE_WORKFLOW, board([unit()]), NOW, TZ);
  assert.equal(s.needsMe[0].text, "NOU2222 — Bayut refused it: Bayut location: The listing is ineligible for rent listing.");
});

test("the unit's Listing window and Needs attention give the reason and what to fix", () => {
  const line = portalState(unit(), "bayut", board([unit()]), TZ, NOW);
  assert.equal(line, `Bayut refused it: ${bayutRefusalLine(NOU2222)}`);
  const item = { kind: "unit", id: "n1", unitId: "n1", reference: "NOU2222", problem: "refused", reason: NOU2222, at: "2026-12-07T08:00:00Z", conversationId: null, contactId: null };
  assert.equal(attentionLine(item, new Date(NOW)).text, `Bayut refused it: ${bayutRefusalLine(NOU2222)}`);
});

// 11 Dec 2026: the second PROTOFINO waited on Bayut while Bayut refused its change of type;
// the unit said only "waiting for Bayut to publish it".
const CATEGORY = "The category id field is not allowed to change.";
test("a listing waiting for Bayut whose last change Bayut refused says so, and how to fix it", () => {
  const waiting = { ...ROW, wanted: true, state: "pending", message: CATEGORY, publishedAt: "2026-12-10T10:00:00Z" };
  const line = portalState(unit({ portals: { bayut: waiting, dubizzle: waiting, property_finder: ROW } }), "bayut", board([unit()]), TZ, NOW);
  assert.match(line, /^Waiting for Bayut, but Bayut refused the last change: /);
  assert.match(line, /does not let a listing change its property type or rent\/sale/i);
  assert.match(bayutRefusalLine(CATEGORY), /put the property type and rent or sale back as they were.*take this listing off Bayut and list the unit again/i);
  assert.doesNotMatch(bayutRefusalLine(CATEGORY), /once you save a change/, "saving again does not help: Bayut refuses the same change");
});

test("Needs attention names the other listing on Bayut with the same permit", () => {
  const item = { kind: "unit", id: "n1", reference: "PROTOFINO", problem: "duplicate", reason: "Portofino · 103493-uusbic", at: "2026-12-10T08:00:00Z", conversationId: null, contactId: null };
  assert.deepEqual(attentionLine(item, new Date(NOW)), {
    text: 'Same DLD permit as "Portofino · 103493-uusbic" on Bayut. Bayut keeps one listing per permit and switches the other off: take one of them off Bayut.',
    late: true,
  });
});

test("the Bayut page says so too when a listing waiting for Bayut had its last change refused", () => {
  const waiting = { ...ROW, wanted: true, state: "pending", message: CATEGORY, publishedAt: "2026-12-10T10:00:00Z" };
  const html = decode(bayutPage([unit({ portals: { bayut: waiting, dubizzle: waiting, property_finder: ROW } })]));
  assert.match(html, /Waiting for Bayut, but Bayut refused the last change: .*does not let a listing change its property type/);
});
