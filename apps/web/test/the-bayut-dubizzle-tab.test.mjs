// The Bayut / dubizzle tab (8 Dec 2026). The owner: "make the bayut tab
// bayut/duzbizzle so all staff can seen it all live lising in both website".
// The tab is called "Bayut / dubizzle", and the page has a list of every
// listing of the business live on Bayut or dubizzle — colleagues' too — with a
// search and Bayut/dubizzle filters. A card opens only for the one who lists it
// (an admin: every one); a colleague's says who lists it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { NAV } from "@/lib/nav";
import { getLiveListings } from "@/lib/api";
import { LiveListingsSection, liveCounts, liveShown } from "@/app/deck/bayut/live-listings";

const listing = (over) => ({
  unitId: "u1", canOpen: true, source: "nexus", title: "Bright 2-bed in Park Heights", reference: "SFS-D3197111",
  propertyType: "apartment", bedrooms: 2, bathrooms: 2, sizeSqft: 1200, purpose: "rent", priceAed: 150000,
  place: "Park Heights, Dubai Hills Estate", agentName: "Nouman Hassan", permitNumber: "71450",
  onBayut: true, onDubizzle: true, cover: "https://api.example/portal-photos/p1.jpg", updatedAt: "2026-12-08T07:00:00.000Z",
  ...over,
});
const MINE = listing({});
const THEIRS = listing({ unitId: "u2", canOpen: false, title: "Villa with pool", agentName: "Rinal", purpose: "sale", priceAed: 4200000, bedrooms: 0, onDubizzle: false, reference: "SFS-1023", source: "bayut" });
const DUBIZZLE_ONLY = listing({ unitId: "u3", canOpen: false, title: "Studio in JVC", agentName: "Aqib", onBayut: false, place: "JVC" });
const ALL = [MINE, THEIRS, DUBIZZLE_ONLY];
const render = (props) =>
  renderToStaticMarkup(createElement(LiveListingsSection, { cardHref: (id) => `/deck/workflow?card=${id}`, ...props }))
    .replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

test("the tab is called Bayut / dubizzle, and the page says so", () => {
  const door = NAV.find((n) => n.href === "/deck/bayut");
  assert.equal(door?.label, "Bayut / dubizzle");
  assert.equal(door?.operatorOnly, undefined, "every staff member has it");
  assert.match(readFileSync(new URL("../app/deck/bayut/page.tsx", import.meta.url), "utf8"), /<h1>Bayut \/ dubizzle/);
});

test("every live listing is listed, colleagues' too, with what the portals show", () => {
  const html = render({ listings: ALL });
  assert.match(html, /Live on Bayut and dubizzle/);
  assert.match(html, /3 live/);
  assert.match(html, /Bright 2-bed in Park Heights/);
  assert.match(html, /Villa with pool/);
  assert.match(html, /Studio in JVC/);
  assert.match(html, /AED 150,000 \/ year/);
  assert.match(html, /AED 4,200,000(?! \/ year)/);
  assert.match(html, /2 bed · 1,200 sq ft/);
  assert.match(html, /Studio/);
  assert.match(html, /Park Heights, Dubai Hills Estate/);
  assert.match(html, /Ref SFS-D3197111/);
  assert.match(html, /Permit 71450/);
  assert.match(html, /Listed by Rinal/);
  assert.match(html, /src="https:\/\/api\.example\/portal-photos\/p1\.jpg"/);
});

test("it says where each is live, and only your own card opens", () => {
  const html = render({ listings: ALL });
  assert.equal((html.match(/>Live on Bayut</g) ?? []).length, 2);
  assert.equal((html.match(/>Live on dubizzle</g) ?? []).length, 2);
  assert.equal((html.match(/href="\/deck\/workflow\?card=/g) ?? []).length, 1);
  assert.match(html, /href="\/deck\/workflow\?card=u1"/);
  assert.doesNotMatch(html, /card=u2|card=u3/);
});

test("Bayut and dubizzle filters and a search narrow the list", () => {
  assert.deepEqual(liveCounts(ALL), { all: 3, bayut: 2, dubizzle: 2 });
  assert.deepEqual(liveShown(ALL, "bayut", "").map((l) => l.unitId), ["u1", "u2"]);
  assert.deepEqual(liveShown(ALL, "dubizzle", "").map((l) => l.unitId), ["u1", "u3"]);
  assert.deepEqual(liveShown(ALL, "all", "rinal").map((l) => l.unitId), ["u2"]);
  assert.deepEqual(liveShown(ALL, "all", "jvc studio").map((l) => l.unitId), ["u3"]);
  assert.deepEqual(liveShown(ALL, "all", "sfs-1023").map((l) => l.unitId), ["u2"]);
  const html = render({ listings: ALL });
  assert.match(html, />All · 3</);
  assert.match(html, />Bayut · 2</);
  assert.match(html, />dubizzle · 2</);
});

test("nothing live says so; a list not loaded yet says it is loading", () => {
  assert.match(render({ listings: [] }), /Nothing is live on Bayut or dubizzle right now\./);
  assert.match(render({ listings: null }), /Loading the live listings…/);
});

test("the web caller reaches the live listings route", async () => {
  const seen = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push([init?.method ?? "GET", String(url).replace(/^.*\/api\//, "/api/")]);
    return new Response('{"listings":[]}', { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    assert.deepEqual(await getLiveListings("sfs-international"), { listings: [] });
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(seen, [["GET", "/api/organizations/sfs-international/workflow-board/bayut/live"]]);
});
