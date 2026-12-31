// Bayut listings come in (5 Dec 2026): a card brought in from Bayut shows a
// "From Bayut" box — where Bayut says it is, its reference and permit, Bayut's
// photos — and "Take off Bayut", which asks first; the tile says it is from
// Bayut. Admins get a Bayut page: the connection, the switch that brings the
// listings in, "Check Bayut now", counts, a search, every Bayut listing on the
// board, and Take off Bayut on the brought-in ones. The web callers reach the
// API's new routes.
// Spec: docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md §1, §2a, §2b
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { FromBayutSection, bayutPortalsOn, bayutStatusLine } from "@/app/deck/workflow/board/from-bayut-section";
import { WorkflowCard } from "@/app/deck/workflow/board/board-card";
import { BayutListingsView, connectionLine } from "@/app/deck/bayut/view";
import { bayutCounts, bayutRows, canTakeOff, notLiveRows, notLiveWhy, otherTabFromSearch, rowMatches, tabAddress } from "@/lib/workflow/bayut-listings";
import { NAV, NAV_GROUPS } from "@/lib/nav";
import { checkBayutNow, getBayutStatus, setBayutImportOn, takeOffBayut } from "@/lib/api";
import { offeredElsewhere } from "@/lib/workflow/own-listings";

const render = (component, props) => renderToStaticMarkup(createElement(component, props));
const TZ = "Asia/Dubai";
const ROW = { wanted: false, state: null, message: null, syncedAt: null, permitComment: null, publishedAt: null };
const OFF = { bayut: ROW, dubizzle: ROW, property_finder: ROW };

const BOX = {
  bayutId: "9001",
  bayutReference: "SFS-1023",
  portals: { bayut: "active", dubizzle: "draft" },
  permitStatus: "approved",
  photos: ["https://assets.bayut.com/listing-images/1.jpg", "https://assets.bayut.com/listing-images/2.jpg"],
  updatedAt: "2026-12-01T10:00:00.000Z",
  seenAt: "2026-12-05T08:00:00.000Z",
  gone: false,
};
const UNIT = {
  kind: "unit", id: "u1", step: "S6", inStepSince: "2026-12-05T08:00:00.000Z", updatedAt: "2026-12-05T08:00:00.000Z",
  reference: "Marina Gate 2 · SFS-1023", community: "Dubai Marina", propertyType: "apartment", bedrooms: 2, purpose: "rent",
  priceAed: 150000, cheques: null, ejariReady: false, titleDeed: false, ownerDocs: false, formASignedOn: null,
  permitNumber: "71451023", permitExpiresOn: null, liveOn: ["bayut"], owner: null, agent: { id: "e1", name: "Rida Komal" },
  notes: null, dealIds: [], title: "Sea-view 2-bed", description: null, sizeSqft: 1100, bathrooms: 2, furnishing: "unfurnished",
  city: "Dubai", subCommunity: "Marina Gate", building: "Marina Gate 2", parking: null, amenities: [], availableFrom: null,
  photos: [], portals: OFF, bayutLocation: { id: 14550, name: "UAE › Dubai › Dubai Marina › Marina Gate › Marina Gate 2" },
  bayutImport: BOX, pocket: { on: false, since: null, shares: [] },
};
const MADE = {
  ...UNIT, id: "u2", reference: "Bay Square 4 · 1102", title: "Canal 1-bed", bayutImport: null, agent: { id: "e2", name: "Aisha Khan" },
  photos: [{ id: "p1", width: 2048, height: 1536 }],
  portals: { ...OFF, bayut: { ...ROW, wanted: true, state: "live" }, dubizzle: { ...ROW, wanted: true, state: "pending" } },
};
const PLAIN = { ...UNIT, id: "u3", reference: "Not on Bayut", bayutImport: null };
const BOARD = {
  viewer: { employeeId: null, seesAll: true }, units: [MADE, UNIT, PLAIN], deals: [], hidden: {}, hotWaiting: [],
  closed30: { let: 0, sold: 0, won: 0, commissionAed: 0 }, today: "2026-12-05", portalFeed: null,
};
const SETTINGS = {
  orn: "34502", feedUrl: null, lastReadAt: null, lastReadBy: null, agents: [],
  propertyFinder: { saved: false, environment: null, keyEnding: null, checkedAt: null, checkError: null, listingCallsReady: false },
  bayut: { saved: true, agencyName: "Sfs International Real Estate", tokenEnding: "0c4a", checkedAt: "2026-12-04T14:48:00.000Z", checkError: null, users: [], links: [] },
  bayutImport: { on: true, ranAt: "2026-12-05T08:00:00.000Z", cards: 1 },
};
// What the server gives as live for these cards; the page is one of tabs since 26 Dec 2026.
const liveOf = (u, over) => ({
  unitId: u.id, canOpen: true, source: u.bayutImport ? "bayut" : "nexus", title: u.title, reference: u.bayutImport?.bayutReference ?? "SFS-D3", propertyType: u.propertyType,
  bedrooms: u.bedrooms, bathrooms: u.bathrooms, sizeSqft: u.sizeSqft, purpose: u.purpose, priceAed: u.priceAed, place: u.building, community: u.community,
  agentName: u.agent?.name ?? null, permitNumber: u.permitNumber, onBayut: true, onDubizzle: false, cover: null, updatedAt: u.updatedAt, ...over,
});
const LIVE = [liveOf(MADE), liveOf(UNIT)];
const photoSrc = (unitId, photoId) => `/photos/${unitId}/${photoId}`;
const noop = () => {};

// --- The card ---------------------------------------------------------------

test("the From Bayut box says where Bayut has it, its reference and permit, and shows Bayut's photos", () => {
  const html = render(FromBayutSection, { unit: UNIT, canEdit: true, timezone: TZ, onTakeOff: async () => true });
  assert.match(html, /From Bayut/);
  assert.match(html, /Live on Bayut · Draft on dubizzle/);
  assert.match(html, /Bayut ref SFS-1023 · Permit approved/);
  assert.match(html, /src="https:\/\/assets\.bayut\.com\/listing-images\/1\.jpg"/);
  assert.match(html, /referrerPolicy="no-referrer"|referrerpolicy="no-referrer"/i);
  assert.match(html, />Take off Bayut</);
  assert.match(html, /your stage, notes and documents stay as you set them/);
});

test("Take off Bayut is not offered to look-only viewers, nor once it is off everywhere", () => {
  assert.doesNotMatch(render(FromBayutSection, { unit: UNIT, canEdit: false, timezone: TZ, onTakeOff: async () => true }), /Take off Bayut/);
  const off = { ...UNIT, bayutImport: { ...BOX, portals: { bayut: "inactive", dubizzle: "inactive" }, takenOffAt: "2026-12-05T09:00:00.000Z" } };
  const html = render(FromBayutSection, { unit: off, canEdit: true, timezone: TZ, onTakeOff: async () => true });
  assert.doesNotMatch(html, /Take off Bayut</);
  assert.match(html, /Taken off Bayut on 5 Dec/);
});

test("a closed card says it is coming off Bayut, or why Bayut did not take it off", () => {
  const box = { ...BOX, portals: { bayut: "active", dubizzle: "active" }, closeTakesOff: true };
  assert.equal(bayutStatusLine(box, TZ), "Closed here · coming off Bayut and dubizzle");
  assert.equal(
    bayutStatusLine({ ...box, takeOffProblem: { message: "Not allowed.", at: "2026-12-28T10:00:00.000Z" } }, TZ),
    "Closed here, but Bayut did not take it off: Not allowed."
  );
});

// 28 Dec 2026: closing takes it off Bayut again (from 10 Dec it did not), and it can be put back.
test("closing takes a listing off Bayut, and the card says so before; one off Bayut can be put back, asked first because it uses credits", () => {
  const live = render(FromBayutSection, { unit: UNIT, canEdit: true, timezone: TZ, onTakeOff: async () => true, onPutBack: async () => true });
  assert.match(live, /Closing this card also takes it off Bayut and dubizzle/);
  assert.doesNotMatch(live, /Put back on Bayut/);
  const off = { ...UNIT, bayutImport: { ...BOX, portals: { bayut: "inactive", dubizzle: "inactive" }, takenOffAt: "2026-12-10T13:58:00.000Z" } };
  assert.match(render(FromBayutSection, { unit: off, canEdit: true, timezone: TZ, onTakeOff: async () => true, onPutBack: async () => true }), />Put back on Bayut</);
  const gone = { ...UNIT, bayutImport: { ...BOX, gone: true, portals: { bayut: null, dubizzle: null } } };
  assert.match(render(FromBayutSection, { unit: gone, canEdit: true, timezone: TZ, onTakeOff: async () => true, onPutBack: async () => true }), />Put back on Bayut</);
  assert.doesNotMatch(render(FromBayutSection, { unit: off, canEdit: false, timezone: TZ, onTakeOff: async () => true, onPutBack: async () => true }), /Put back on Bayut/);
});

test("a change on its way to Bayut is said, and so is one Bayut did not take", () => {
  const card = (more) => render(FromBayutSection, { unit: { ...UNIT, bayutImport: { ...BOX, ...more } }, canEdit: true, timezone: TZ, onTakeOff: async () => true });
  const edits = { fields: ["priceAed", "title"], at: "2026-12-28T10:00:00Z" };
  assert.match(card({ edits }), /Going to Bayut and dubizzle: price, title\./);
  assert.match(card({ edits, editProblem: { message: "The price is not valid.", at: "x" } }), /Your last change: The price is not valid\./);
  assert.doesNotMatch(card({}), /Going to Bayut|Your last change/);
});

test("the status line: gone, taken off, live, draft", () => {
  assert.equal(bayutStatusLine({ ...BOX, gone: true, portals: { bayut: null, dubizzle: null } }, TZ), "No longer on Bayut · last seen 5 Dec");
  assert.equal(bayutStatusLine({ ...BOX, portals: { bayut: "active", dubizzle: "active" } }, TZ), "Live on Bayut and dubizzle");
  assert.equal(bayutStatusLine({ ...BOX, portals: { bayut: "draft", dubizzle: null } }, TZ), "Draft on Bayut");
  assert.deepEqual(bayutPortalsOn(BOX), ["bayut", "dubizzle"]);
  assert.deepEqual(bayutPortalsOn({ ...BOX, portals: { bayut: "inactive", dubizzle: null } }), []);
});

test("the board tile says the card is from Bayut, and whether it is live there", () => {
  const tile = (card) => render(WorkflowCard, { card, today: "2026-12-05", now: Date.parse("2026-12-05T08:00:00Z"), timezone: TZ, onOpen: noop });
  assert.match(tile(UNIT), /From Bayut · live/);
  assert.match(tile({ ...UNIT, bayutImport: { ...BOX, portals: { bayut: "draft", dubizzle: null } } }), /From Bayut · off/);
  assert.doesNotMatch(tile(MADE), /From Bayut/);
});

// --- The Bayut page -----------------------------------------------------------

test("the page lists every Bayut listing on the board: brought-in first, Nexus-made after, nothing else", () => {
  const rows = bayutRows(BOARD, photoSrc);
  assert.deepEqual(rows.map((r) => [r.unit.id, r.source, r.bayut, r.dubizzle, r.cover]), [
    ["u1", "bayut", "live", "draft", "https://assets.bayut.com/listing-images/1.jpg"],
    ["u2", "nexus", "live", "waiting", "/photos/u2/p1"],
  ]);
  assert.deepEqual(bayutCounts(rows), { all: 2, liveBayut: 2, liveDubizzle: 0, draft: 0, off: 0, fromBayut: 1 });
  assert.equal(canTakeOff(rows[0]), true);
  assert.equal(canTakeOff(rows[1]), false, "a Nexus-made listing comes off with its own switch");
});

test("search matches reference, building, agent and Bayut ref, every word, any case", () => {
  const [brought, made] = bayutRows(BOARD, photoSrc);
  assert.equal(rowMatches(brought, "sfs-1023"), true);
  assert.equal(rowMatches(brought, "rida marina"), true);
  assert.equal(rowMatches(brought, "rida aisha"), false);
  assert.equal(rowMatches(made, "Aisha"), true);
  assert.equal(rowMatches(made, ""), true);
});

test("the page shows the connection, the switch, Check Bayut now, the counts and Take off on brought-in rows", () => {
  const html = render(BayutListingsView, {
    slug: "sfs-international", live: LIVE, tab: "live", onTab: noop,
    settings: SETTINGS, board: BOARD, timezone: TZ, message: "", photoSrc,
    cardHref: (id) => `/deck/workflow?card=${id}`, onImport: noop, onCheckNow: noop, onRefresh: noop, onTakeOff: async () => true,
  });
  assert.match(html, /Connected to Sfs International Real Estate, token ending 0c4a/);
  assert.match(html, /Bring our Bayut listings onto the board/);
  assert.match(html, /1 card brought in from Bayut · last read/);
  assert.match(html, />Check Bayut now</);
  assert.match(html, /<strong>2<\/strong> live on Bayut/);
  assert.match(html, /href="\/deck\/workflow\?card=u1"/);
  assert.equal((html.match(/>Take off Bayut</g) ?? []).length, 1);
  assert.match(html, /Switch it off on the card/);
  assert.doesNotMatch(html, /0c4a[0-9a-z]{4,}/, "only the last four characters of the token");
});

test("without a token the page says so and offers no switch", () => {
  const s = { ...SETTINGS, bayut: { ...SETTINGS.bayut, saved: false, agencyName: null, tokenEnding: null, checkedAt: null } };
  assert.match(connectionLine(s, TZ), /not connected/);
  const html = render(BayutListingsView, {
    slug: "sfs-international", live: LIVE, tab: "live", onTab: noop,
    settings: s, board: { ...BOARD, units: [] }, live: [], timezone: TZ, message: "", photoSrc,
    cardHref: () => "", onImport: noop, onCheckNow: noop, onRefresh: noop, onTakeOff: async () => true,
  });
  assert.doesNotMatch(html, /Bring our Bayut listings onto the board/);
  assert.match(html, /Nothing is live on Bayut or dubizzle right now/);
  assert.match(html, /^<p class="wf-board-portal-warn[^>]*>Bayut is not connected/, "a problem with the connection is the first thing on the page");
});

test("everyone at a business with a workflow has a Bayut door in the Real estate section", () => {
  const door = NAV.find((n) => n.href === "/deck/bayut");
  assert.equal(door?.operatorOnly, undefined, "staff use the page too (5 Dec 2026)");
  assert.equal(door?.needsWorkflow, true, "only where there is a board: SFS");
  assert.ok(NAV_GROUPS.find((g) => g.title === "Real estate management")?.hrefs.includes("/deck/bayut"));
  const settings = readFileSync(new URL("../app/deck/workflow/board/portal-settings.tsx", import.meta.url), "utf8");
  assert.match(settings, /href="\/deck\/bayut"/, "the board's admin buttons link to it too");
});

test("the three web callers reach the API's new routes", async () => {
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push([init?.method ?? "GET", String(url).replace(/^.*\/api\//, "/api/"), init?.body ?? null]);
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    await setBayutImportOn("sfs-international", true);
    await checkBayutNow("sfs-international");
    await takeOffBayut("sfs-international", "u 1");
    await getBayutStatus("sfs-international");
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(seen, [
    ["PUT", "/api/organizations/sfs-international/workflow-board/portal-settings/bayut/import", '{"on":true}'],
    ["POST", "/api/organizations/sfs-international/workflow-board/portal-settings/bayut/sync", null],
    ["POST", "/api/organizations/sfs-international/workflow-board/units/u%201/bayut-import/take-off", null],
    ["GET", "/api/organizations/sfs-international/workflow-board/bayut", null],
  ]);
});

test("a brought-in card's Portals offers only Property Finder; Bayut and dubizzle point to From Bayut", async () => {
  const { PortalsSection } = await import("@/app/deck/workflow/board/portals-section");
  const html = render(PortalsSection, { unit: UNIT, board: BOARD, canEdit: true, timezone: TZ, now: Date.parse("2026-12-05T08:00:00Z"), onSwitch: noop });
  assert.match(html, /this listing came from Bayut/);
  assert.match(html, /Property Finder/);
  assert.doesNotMatch(html, /Before it can go on Bayut and dubizzle/);
  const made = render(PortalsSection, { unit: MADE, board: BOARD, canEdit: true, timezone: TZ, now: 0, onSwitch: noop });
  assert.doesNotMatch(made, /this listing came from Bayut/);
});

// Staff see only the properties they list (5 Dec 2026): the Bayut page is theirs too,
// with their own listings; the switch stays an admin's.
const STAFF_STATUS = { bayut: { ...SETTINGS.bayut, tokenEnding: null, users: undefined, links: undefined }, bayutImport: { on: true, ranAt: "2026-12-05T08:00:00.000Z", cards: 151 } };
const STAFF_BOARD = { ...BOARD, viewer: { employeeId: "e1", seesAll: false }, units: [UNIT] };

test("staff see their own Bayut listings, Check Bayut now and Take off; the switch is an admin's", () => {
  const html = render(BayutListingsView, {
    slug: "sfs-international", live: LIVE, tab: "live", onTab: noop,
    settings: STAFF_STATUS, board: STAFF_BOARD, live: [liveOf(UNIT)], timezone: TZ, message: "", photoSrc, canSwitch: false,
    cardHref: (id) => `/deck/workflow?card=${id}`, onImport: noop, onCheckNow: noop, onRefresh: noop, onTakeOff: async () => true,
  });
  assert.match(html, /Connected to Sfs International Real Estate/);
  assert.doesNotMatch(html, /token ending/);
  assert.match(html, /type="checkbox"[^>]*checked=""[^>]*disabled=""|disabled=""[^>]*checked=""/);
  assert.match(html, /An admin turns this on or off/);
  assert.match(html, /1 of your listings is from Bayut/);
  assert.doesNotMatch(html, /151/, "the business's total is an admin's");
  assert.match(html, />Check Bayut now</);
  assert.equal((html.match(/>Take off Bayut</g) ?? []).length, 1);
});

test("staff without a connection are told to ask an admin, not to paste a token", () => {
  const s = { ...STAFF_STATUS, bayut: { ...STAFF_STATUS.bayut, saved: false, agencyName: null, checkedAt: null } };
  assert.match(connectionLine(s, TZ, false), /Ask an admin to connect Bayut/);
  assert.match(connectionLine(s, TZ), /Paste the API token/);
});

test("a deal says how many of its offered units are listed by another agent", () => {
  assert.equal(offeredElsewhere(["u1", "u9", "u8"], [UNIT, MADE]), 2);
  assert.equal(offeredElsewhere(["u1"], [UNIT]), 0);
  const detail = readFileSync(new URL("../app/deck/workflow/board/card-detail.tsx", import.meta.url), "utf8");
  assert.match(detail, /offeredElsewhere\(/);
  assert.match(detail, /listed by another agent/);
});

// --- My properties, 26 Dec 2026 -------------------------------------------------

const page = (over) =>
  render(BayutListingsView, {
    slug: "sfs-international", settings: SETTINGS, board: BOARD, live: LIVE, tab: "live", onTab: noop, timezone: TZ, message: "", photoSrc,
    cardHref: (id) => `/deck/workflow?card=${id}`, onImport: noop, onCheckNow: noop, onRefresh: noop, onTakeOff: async () => true, ...over,
  });

test("the tabs: Add property, All live, Sale, Rent and Not live, with counts; the Bayut part is folded below", () => {
  const html = page({ live: [liveOf(MADE, { purpose: "sale" }), liveOf(UNIT)] });
  const tabs = [...html.matchAll(/role="tab" aria-selected="(\w+)"[^>]*>(.*?)<\/button>/g)].map((m) => [m[2].replace(/<[^>]+>/g, "").trim(), m[1]]);
  assert.deepEqual(tabs, [["+ Add property", "false"], ["All live 2", "true"], ["Sale 1", "false"], ["Rent 1", "false"], ["Not live 1", "false"]]);
  assert.match(html, /<details class="[^"]*mp-bayut">/, "closed until opened");
  assert.ok(html.indexOf("Check Bayut now") > html.indexOf("Open card"), "the connection comes after the listings");
  assert.match(html, /Open Profolio/);
  assert.match(html, /Profolio listings/);
});

test("Not live holds every card that is not live, one never sent too, refused first, each with its reason", () => {
  const refused = { ...PLAIN, id: "u4", reference: "Z refused", portals: { ...OFF, bayut: { ...ROW, wanted: true, state: "refused", message: "Too many photos" } } };
  const draft = { ...UNIT, id: "u5", reference: "A draft", bayutImport: { ...BOX, portals: { bayut: "draft", dubizzle: null } } };
  const board = { ...BOARD, units: [PLAIN, draft, MADE, UNIT, refused] };
  const rows = notLiveRows(board, LIVE, photoSrc);
  assert.deepEqual(rows.map((r) => r.unit.id), ["u4", "u5", "u3"]);
  assert.match(notLiveWhy(rows[0]), /^Bayut refused it: Too many photos/);
  assert.equal(notLiveWhy(rows[1]), "Still a draft on Bayut.");
  assert.equal(notLiveWhy(rows[2]), "Not sent to Bayut yet. Open the card to finish it.");
  const html = page({ board, tab: "off" });
  assert.match(html, /Bayut: Refused/);
  assert.match(html, /Not on Bayut yet/);
  assert.equal((html.match(/>Take off Bayut</g) ?? []).length, 1, "a draft on Bayut can still be taken off");
  assert.equal((html.match(/>Open card</g) ?? []).length, 3);
});

test("why it is not live: gone, off, waiting, pocket, taken off by Bayut, switched on", () => {
  const why = (unit) => notLiveWhy(notLiveRows({ ...BOARD, units: [unit] }, [], photoSrc)[0]);
  const made = (row, over) => ({ ...PLAIN, portals: { ...OFF, bayut: { ...ROW, ...row } }, ...over });
  assert.equal(why({ ...UNIT, bayutImport: { ...BOX, gone: true } }), "It is no longer on Bayut.");
  assert.equal(why({ ...UNIT, bayutImport: { ...BOX, portals: { bayut: "inactive", dubizzle: null } } }), "Switched off on Bayut.");
  assert.equal(why(made({ wanted: true, state: "pending" })), "Sent. Waiting for Bayut to publish it.");
  assert.equal(why(made({ state: "unpublished", message: "Bayut took it off on 5 Dec" })), "Bayut took it off on 5 Dec.");
  assert.equal(why(made({ state: "unpublished" })), "Taken off Bayut.");
  assert.equal(why(made({ wanted: true })), "Switched on for Bayut, not sent yet. Open the card to see what is missing.");
  assert.equal(why(made({}, { pocket: { on: true, since: null, shares: [] } })), "Pocket listing: kept off Bayut and dubizzle.");
});

test("an admin has an Agent filter with counts and sees whose each listing is; an agent has neither", () => {
  const admin = page({});
  assert.match(admin, /<option value="" selected="">All agents \(2\)<\/option>/);
  assert.match(admin, />Aisha Khan \(1\)<\/option>/);
  assert.match(admin, />Rida Komal \(1\)<\/option>/);
  assert.match(admin, /Listed by Aisha Khan/);
  const agent = page({ board: STAFF_BOARD, live: [liveOf(UNIT)], settings: STAFF_STATUS, canSwitch: false });
  assert.doesNotMatch(agent, /All agents|Listed by/);
  assert.match(agent, />Take off Bayut</);
});

test("Add property opens the board's own Add a unit form right here", () => {
  const html = page({ tab: "add" });
  assert.match(html, /Find the owner/);
  assert.doesNotMatch(html, /Open card/);
});

test("the tab lives in the address, and the old links still work", () => {
  const at = { pathname: "/deck/bayut", search: "?business=sfs-international&purpose=sale", hash: "" };
  assert.equal(tabAddress(at, "off"), "/deck/bayut?business=sfs-international&tab=off");
  assert.equal(tabAddress(at, "rent"), "/deck/bayut?business=sfs-international&purpose=rent");
  assert.equal(tabAddress(at, "live"), "/deck/bayut?business=sfs-international");
  assert.equal(tabAddress({ ...at, search: "?tab=off" }, "add"), "/deck/bayut?tab=add");
  assert.equal(otherTabFromSearch("?tab=off"), "off");
  assert.equal(otherTabFromSearch("?tab=add"), "add");
  assert.equal(otherTabFromSearch("?tab=x&purpose=sale"), null);
  const src = readFileSync(new URL("../app/deck/bayut/page.tsx", import.meta.url), "utf8");
  assert.match(src, /purposeFromSearch\(window\.location\.search\)/);
  assert.match(src, /dispatchEvent\(new Event\("nexus:address"\)\)/);
});

// --- Display fixes, 6 Dec 2026 ------------------------------------------------

const ODD = { ...UNIT, bayutImport: { ...BOX, permitStatus: "partially_invalid" } };

test("the permit is in plain words on the card's From Bayut box, never Bayut's raw code", () => {
  const html = render(FromBayutSection, { unit: ODD, canEdit: true, timezone: TZ, onTakeOff: async () => true });
  assert.match(html, /Permit partly invalid/);
  assert.doesNotMatch(html, /partially_invalid/);
});

test("the permit is in plain words on the Bayut page's rows too", () => {
  const html = render(BayutListingsView, {
    slug: "sfs-international", live: LIVE, tab: "live", onTab: noop,
    settings: SETTINGS, board: { ...BOARD, units: [MADE, ODD, PLAIN] }, timezone: TZ, message: "", photoSrc,
    cardHref: (id) => `/deck/workflow?card=${id}`, onImport: noop, onCheckNow: noop, onRefresh: noop, onTakeOff: async () => true,
  });
  assert.match(html, /Permit partly invalid/);
  assert.doesNotMatch(html, /partially_invalid/);
});

test("the connection line shows the last time Bayut answered: a later good read counts, not only the token check", () => {
  // Token checked 4 Dec 18:48 Dubai; listings last read from Bayut 5 Dec 12:00 Dubai.
  assert.match(connectionLine(SETTINGS, TZ), /, checked 12:00, 5 Dec$/);
  const neverRead = { ...SETTINGS, bayutImport: { on: false, ranAt: null, cards: 0 } };
  assert.match(connectionLine(neverRead, TZ), /, checked 18:48, 4 Dec$/);
  const olderRead = { ...SETTINGS, bayutImport: { on: true, ranAt: "2026-12-03T08:00:00.000Z", cards: 1 } };
  assert.match(connectionLine(olderRead, TZ), /, checked 18:48, 4 Dec$/);
  const failed = { ...SETTINGS, bayut: { ...SETTINGS.bayut, checkError: "Bayut said the token is not valid." } };
  assert.match(connectionLine(failed, TZ), /last check did not pass/, "a failed check is still said, whatever was read before");
});

test("Bayut switched the account off: staff and admin get the same plain words, not Bayut's or the token's (31 Dec 2026)", () => {
  const off = { ...SETTINGS, bayut: { ...SETTINGS.bayut, checkError: "Bayut has switched off the account: Your account is downgraded or no longer exists." } };
  for (const admin of [true, false]) {
    assert.match(connectionLine(off, TZ, admin), /^Bayut has switched off the company's account, so nothing is showing/);
    assert.doesNotMatch(connectionLine(off, TZ, admin), /token|downgraded/);
  }
});
