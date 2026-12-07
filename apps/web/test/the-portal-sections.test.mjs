// The unit card's Listing, Photos and Portals sections (7 Nov 2026): staff
// complete the listing where they already work on the unit, see each photo in
// order with the cover first, and switch each portal on or off — the card
// saying in words why a switch cannot go on yet, and what each portal is doing.
// Spec: docs/superpowers/specs/2026-11-07-portal-listings-design.md §2, §4, §5, §8
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { REAL_ESTATE_WORKFLOW } from "@nexus/shared";
import { CardDetail, draftOf, unsavedChanges } from "@/app/deck/workflow/board/card-detail";
import { PortalsSection, portalState, switchOnConfirm } from "@/app/deck/workflow/board/portals-section";
import { PhotosSection } from "@/app/deck/workflow/board/photos-section";

const OFF = { bayut: { wanted: false }, dubizzle: { wanted: false }, property_finder: { wanted: false } };
const AISHA = { id: "e1", name: "Aisha Khan" };
const READY = {
  kind: "unit", id: "u1", step: "S9", inStepSince: "2026-11-01T08:00:00.000Z", updatedAt: "2026-11-06T09:30:00.000Z",
  reference: "Bay Square 4 · 1102", community: "Business Bay", propertyType: "apartment", bedrooms: 1, purpose: "rent",
  priceAed: 95000, cheques: 4, ejariReady: true, titleDeed: false, ownerDocs: false, formASignedOn: "2026-10-28",
  permitNumber: "71450", permitExpiresOn: "2027-10-27", liveOn: [], owner: null, agent: AISHA, notes: null, dealIds: [],
  title: "Bright 1-bed with canal view", description: "A bright one-bedroom apartment on a high floor, with a balcony over the canal.",
  sizeSqft: 812, bathrooms: 2, furnishing: "unfurnished", city: "Dubai", subCommunity: "Bay Square", building: "Building 4",
  parking: 1, amenities: ["balcony"], availableFrom: "2026-12-01",
  photos: [
    { id: "p1", width: 2048, height: 1536 },
    { id: "p2", width: 2048, height: 1536 },
    { id: "p3", width: 2048, height: 1536 },
  ],
  portals: OFF,
};
const BOARD = {
  units: [READY], deals: [], hidden: {}, hotWaiting: [], closed30: { let: 0, sold: 0, won: 0, commissionAed: 0 },
  today: "2026-11-07", portalFeed: { lastReadAt: "2026-11-07T06:42:00.000Z" }, ornSet: true, agentBrns: { e1: true },
};
const TZ = "Asia/Dubai";
const render = (component, props) => renderToStaticMarkup(createElement(component, props));
const noop = () => {};
const detail = (card, over = {}) =>
  render(CardDetail, {
    workflow: REAL_ESTATE_WORKFLOW, card, board: { ...BOARD, units: [card] }, history: [], now: Date.parse("2026-11-07T08:00:00Z"),
    timezone: TZ, origin: null, message: "", onSave: async () => true, onMove: noop, onCloseCard: noop, onLink: noop,
    onUnlink: noop, onDismiss: noop, photoSrc: (id) => `/photos/${id}`, canEdit: true, onAddPhotos: noop, onMovePhoto: noop,
    onRemovePhoto: noop, onSwitchPortal: noop, ...over,
  });

test("a unit's window has the Listing, Photos and Portals sections", () => {
  const html = detail(READY);
  for (const h of ["Listing", "Photos", "Portals"]) assert.match(html, new RegExp(`<h3>${h}</h3>`), h);
  assert.match(html, /Bright 1-bed with canal view/);
  assert.match(html, /Size, sq ft/);
  assert.match(html, /<textarea[^>]*aria-label="Description"/);
  assert.match(html, /Balcony/);
  // The manual ticks say they are a note, so nobody takes them for publishing.
  assert.match(html, /<h3>Live on, ticked by hand<\/h3>/);
  assert.match(html, /The Portals switches above are what Nexus publishes\./);
});

test("photos are in order, the first is the cover, and each can move or go", () => {
  const html = render(PhotosSection, { unit: READY, canEdit: true, photoSrc: (id) => `/photos/${id}`, onAdd: noop, onMove: noop, onRemove: noop });
  assert.deepEqual([...html.matchAll(/src="\/photos\/(p\d)"/g)].map((m) => m[1]), ["p1", "p2", "p3"]);
  assert.equal(html.match(/Cover/g)?.length, 1);
  assert.match(html, /Add photos/);
  assert.equal(html.match(/Move earlier/g)?.length, 3);
  assert.equal(html.match(/Remove/g)?.length, 3);
  assert.match(html, /3 of 30/);
});

test("look-only shows the photos and no way to change them", () => {
  const html = render(PhotosSection, { unit: READY, canEdit: false, photoSrc: (id) => `/photos/${id}`, onAdd: noop, onMove: noop, onRemove: noop });
  assert.doesNotMatch(html, /Add photos/);
  assert.doesNotMatch(html, /Move earlier|Remove/);
  const portals = render(PortalsSection, { unit: READY, board: BOARD, canEdit: false, timezone: TZ, onSwitch: noop });
  assert.equal(portals.match(/disabled=""/g)?.length, 3);
});

test("what each portal is doing, in words", () => {
  const on = { ...OFF, bayut: { wanted: true }, property_finder: { wanted: true } };
  const unit = { ...READY, portals: on };
  // The feed's lines are gone (Bayut connection, 23 Nov 2026): every Bayut and
  // dubizzle row is in the-bayut-screens.test.mjs.
  assert.equal(portalState(unit, "bayut", BOARD, TZ), "Waiting for the Bayut connection");
  assert.equal(portalState(unit, "dubizzle", BOARD, TZ), "Off");
  assert.equal(portalState(unit, "property_finder", BOARD, TZ), "Waiting for the Property Finder connection");
  const dubizzle = { ...READY, portals: { ...OFF, dubizzle: { wanted: true } } };
  assert.equal(portalState(dubizzle, "dubizzle", BOARD, TZ), "Waiting for the Bayut connection");
  const expired = { ...unit, permitExpiresOn: "2026-11-06" };
  assert.equal(portalState(expired, "bayut", BOARD, TZ), "Off the portals: a permit that has not expired");
  const html = render(PortalsSection, { unit, board: BOARD, canEdit: true, timezone: TZ, onSwitch: noop });
  assert.doesNotMatch(html, /In the feed/);
  assert.match(html, /Waiting for the Bayut connection/);
  assert.match(html, /Waiting for the Property Finder connection/);
});

test("a unit that is not ready says what it needs, and offers no switch on", () => {
  const thin = { ...READY, photos: READY.photos.slice(0, 1), description: null };
  const html = render(PortalsSection, { unit: thin, board: { ...BOARD, agentBrns: { e1: false } }, canEdit: true, timezone: TZ, onSwitch: noop });
  assert.match(html, /Before it can go on the portals: a description of at least 50 characters, 2 more photos, the agent&#x27;s BRN\./);
  assert.equal(html.match(/disabled=""/g)?.length, 3);
});

test("a switch already on can always be turned off", () => {
  const thin = { ...READY, photos: [], portals: { ...OFF, bayut: { wanted: true } } };
  const html = render(PortalsSection, { unit: thin, board: BOARD, canEdit: true, timezone: TZ, onSwitch: noop });
  // Bayut (on) stays switchable; dubizzle and Property Finder (off, not ready) do not.
  assert.equal(html.match(/disabled=""/g)?.length, 2);
  assert.match(html, /Off the portals: 3 photos/);
});

test("saving the listing sends only what was touched, in the API's shapes", () => {
  const draft = { ...draftOf(READY), sizeSqft: "812.5", description: "  One.\nTwo.  ", furnishing: "furnished", title: "Bright 1-bed with canal view" };
  const touched = new Set(["sizeSqft", "description", "furnishing", "amenities"]);
  assert.deepEqual(unsavedChanges(READY, draft, READY.liveOn, touched, ["balcony", "central_ac"]), {
    changes: { sizeSqft: 812.5, description: "One.\nTwo.", furnishing: "furnished", amenities: ["balcony", "central_ac"] },
  });
  assert.deepEqual(unsavedChanges(READY, { ...draft, sizeSqft: "812 sqft" }, READY.liveOn, new Set(["sizeSqft"])), {
    problem: "Size, sq ft: a number of square feet, like 812 or 812.5.",
  });
  // Amenities in another order are the same amenities.
  assert.deepEqual(unsavedChanges(READY, draftOf(READY), READY.liveOn, new Set(["amenities"]), ["balcony"]), { changes: {} });
});

test("Portals + social is done only when a portal is wanted AND the unit is ready (spec §5; final review)", async () => {
  const { isPublished } = await import("@/app/deck/workflow/board/portals-section");
  // Bayut counts once Bayut shows it live (Bayut connection, final review I3); Property Finder once wanted and ready.
  const s10 = { ...READY, step: "S10", portals: { ...OFF, bayut: { wanted: true, state: "live" } } };
  assert.equal(isPublished(s10, BOARD), true);
  assert.equal(isPublished({ ...s10, portals: { ...OFF, bayut: { wanted: true } } }, BOARD), false, "not yet on Bayut");
  assert.equal(isPublished({ ...s10, portals: { ...OFF, property_finder: { wanted: true } } }, BOARD), true);
  assert.equal(isPublished({ ...s10, permitExpiresOn: "2026-11-06" }, BOARD), false);
  assert.equal(isPublished({ ...s10, portals: OFF }, BOARD), false);
  const done = detail(s10);
  assert.match(done, /Live on at least one portal<span class="wf-board-need-state"> — done/);
  const expired = detail({ ...s10, permitExpiresOn: "2026-11-06" });
  assert.match(expired, /Live on at least one portal<span class="wf-board-need-state"> — missing/);
});

// Property Finder's line (7 Nov 2026): the first row that applies wins.
// Spec: docs/superpowers/specs/2026-11-07-property-finder-connection-design.md §6
test("Property Finder's line says exactly where the unit stands", () => {
  const NONE = { state: null, message: null, syncedAt: null };
  const pf = (row, board = {}, unit = {}) =>
    portalState(
      { ...READY, ...unit, portals: { ...OFF, property_finder: { wanted: true, ...NONE, ...row } } },
      "property_finder",
      { ...BOARD, pfConnection: "connected", ...board },
      TZ
    );
  const AT = "2026-11-07T06:42:00.000Z";
  assert.equal(pf({ wanted: false, state: "live", syncedAt: AT }), "Coming off Property Finder");
  assert.equal(pf({ wanted: false }), "Off");
  assert.equal(pf({}, {}, { permitExpiresOn: "2026-11-01" }), "Off the portals: a permit that has not expired");
  assert.equal(pf({}, { pfConnection: "none" }), "Waiting for the Property Finder connection");
  assert.equal(pf({}, { pfConnection: "key-refused" }), "Property Finder refused the key — an admin can check it in Portal settings");
  assert.equal(pf({}, { pfConnection: "waiting-format" }), "Key saved — waiting for Property Finder's listing format");
  assert.equal(pf({ state: "live", syncedAt: AT }), "Live on Property Finder — updated 10:42, 7 Nov");
  assert.equal(pf({ state: "refused", message: "Price is too low", syncedAt: AT }), "Property Finder refused it: Price is too low");
  assert.equal(pf({ state: "failed", message: "HTTP 503", syncedAt: AT }), "Could not reach Property Finder — trying again");
  assert.equal(pf({}), "Sending to Property Finder…");
  assert.equal(pf({ state: "unpublished", syncedAt: AT }), "Sending to Property Finder…");
});

test("a key check that could not reach Property Finder does not say the key was refused (final review)", () => {
  const unit = { ...READY, portals: { ...OFF, property_finder: { wanted: true, state: null, message: null, syncedAt: null } } };
  assert.equal(
    portalState(unit, "property_finder", { ...BOARD, pfConnection: "check-failed" }, TZ),
    "Property Finder could not be reached to check the key — an admin can check it again in Portal settings"
  );
});

// Staff could not list on Bayut (7 Dec 2026): a ready card still on Rent units
// had its Bayut switch greyed out, and nothing in the Portals box said how to
// get it to Listing & ads; and the hand-ticked Bayut and dubizzle boxes looked
// like publishing. The Portals box now offers the move, and once Bayut is
// connected those two boxes are gone — the switches are the only way on.
const portalsBox = (unit, board = BOARD, over = {}) =>
  render(PortalsSection, { unit, board, canEdit: true, timezone: TZ, onSwitch: noop, onMoveToListing: noop, ...over });
const handTicks = (html) => html.slice(html.indexOf("Live on, ticked by hand"), html.indexOf("<h3>Notes</h3>"));

test("a ready card not yet on Listing & ads is offered the move in its Portals box", () => {
  const onRent = { ...READY, step: "S6" };
  assert.match(portalsBox(onRent), /<button[^>]*>Move to Listing &amp; ads<\/button>/);
  assert.match(detail(onRent), /Move to Listing &amp; ads/);
});

test("no move offered when the card is there already, cannot move yet, is look-only, or kept off the portals", () => {
  assert.doesNotMatch(portalsBox(READY), /Move to Listing/);
  assert.doesNotMatch(portalsBox({ ...READY, step: "S10" }), /Move to Listing/);
  // The move itself needs the permit: the needs sentence says so instead.
  assert.doesNotMatch(portalsBox({ ...READY, step: "S6", permitNumber: null }), /Move to Listing/);
  assert.doesNotMatch(portalsBox({ ...READY, step: "S6" }, BOARD, { canEdit: false }), /Move to Listing/);
  assert.doesNotMatch(portalsBox({ ...READY, step: "S6", pocket: { on: true, shares: [] } }), /Move to Listing/);
  assert.doesNotMatch(portalsBox({ ...READY, step: "S6" }, BOARD, { onMoveToListing: undefined }), /Move to Listing/);
});

test("once Bayut is connected, Bayut and dubizzle cannot be ticked by hand", () => {
  const connected = detail(READY, { board: { ...BOARD, units: [READY], bayutConnection: "connected" } });
  const ticks = handTicks(connected);
  const labels = (html) => [...html.matchAll(/<label[^>]*>([\s\S]*?)<\/label>/g)].map((m) => m[1].replace(/<[^>]*>/g, "").trim());
  assert.deepEqual(labels(ticks), ["Property Finder", "Meta", "TikTok"]);
  assert.match(ticks, /Bayut and dubizzle go on only by their switches in Portals\./);
  // Not connected: the boxes stay, as before.
  assert.deepEqual(labels(handTicks(detail(READY))), ["Bayut", "Dubizzle", "Property Finder", "Meta", "TikTok"]);
});

// "Make it automatically list on Bayut and dubizzle" (owner, 7 Dec 2026): with Bayut connected, a
// card ready for both is offered one button that moves it to Listing & ads and switches both on.
const BAYUT_BOARD = { ...BOARD, bayutConnection: "connected", bayutLinked: { e1: true } };
const BAYUT_READY = { ...READY, step: "S6", bayutLocation: { id: 5002, name: "Business Bay" } };
const onBayut = (unit, board = BAYUT_BOARD, over = {}) => portalsBox(unit, board, { onListOnBayut: noop, ...over });

test("a card ready for Bayut and dubizzle is offered one button that lists it on both", () => {
  assert.match(onBayut(BAYUT_READY), /<button[^>]*>List on Bayut &amp; dubizzle<\/button>/);
  assert.doesNotMatch(onBayut(BAYUT_READY), /Move to Listing/, "the one button does the move too");
  // already on Listing & ads with both off: the same button switches both on
  assert.match(onBayut({ ...BAYUT_READY, step: "S9" }), /List on Bayut &amp; dubizzle/);
  assert.match(detail(BAYUT_READY, { board: { ...BAYUT_BOARD, units: [BAYUT_READY] }, onListOnBayut: noop }), /List on Bayut &amp; dubizzle/);
});

test("no List on Bayut button without the connection, a Bayut location, a linked agent, or when already on both", () => {
  assert.doesNotMatch(onBayut(BAYUT_READY, BOARD), /List on Bayut/);
  assert.match(onBayut(BAYUT_READY, BOARD), /Move to Listing &amp; ads/, "without Bayut the move is still offered");
  assert.doesNotMatch(onBayut({ ...BAYUT_READY, bayutLocation: null }), /List on Bayut/);
  assert.doesNotMatch(onBayut(BAYUT_READY, { ...BAYUT_BOARD, bayutLinked: {} }), /List on Bayut/);
  const both = { ...OFF, bayut: { wanted: true }, dubizzle: { wanted: true } };
  assert.doesNotMatch(onBayut({ ...BAYUT_READY, step: "S9", portals: both }), /List on Bayut/);
  assert.doesNotMatch(onBayut(BAYUT_READY, BAYUT_BOARD, { canEdit: false }), /List on Bayut/);
  assert.doesNotMatch(onBayut({ ...BAYUT_READY, pocket: { on: true, shares: [] } }), /List on Bayut/);
  assert.doesNotMatch(onBayut({ ...BAYUT_READY, bayutImport: { bayutId: "9" } }), /List on Bayut/);
  assert.doesNotMatch(onBayut({ ...BAYUT_READY, permitNumber: null }), /List on Bayut/);
});

test("switching on Bayut or dubizzle says both go on together", () => {
  assert.match(switchOnConfirm("bayut"), /Bayut and dubizzle together/);
  assert.match(switchOnConfirm("dubizzle"), /Bayut and dubizzle together/);
  assert.equal(switchOnConfirm("property_finder"), null);
});
