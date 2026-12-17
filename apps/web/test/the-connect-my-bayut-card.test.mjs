/**
 * Connect my Bayut (17 Dec 2026), on Connections. The owner: "add a connector
 * in connection where every staff can connect their bayut account also be
 * creative on that". Bayut gives SFS one company key, so a member of staff
 * connects by picking their own Bayut profile: never a password.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MyBayutCardView } from "@/app/deck/connections/my-bayut-card";

const PROFILES = [
  { id: 9, name: "Aisha K", mine: true, taken: false },
  { id: 8, name: "Bilal Rana", mine: false, taken: false },
  { id: 7, name: "Ralph Simeon", mine: false, taken: true },
];
const base = (over = {}) => ({
  connected: true,
  agencyName: "Sfs International Real Estate",
  checkedAt: "2026-12-17T08:00:00.000Z",
  link: null,
  request: null,
  leads: { bayut: 0, past: 0 },
  profiles: PROFILES,
  ...over,
});
const html = (data, extra = {}) =>
  renderToStaticMarkup(createElement(MyBayutCardView, { data, busy: false, onPick: () => {}, onCancel: () => {}, ...extra }));

test("not linked: the three steps, my profile first and marked, a colleague's not pickable, no password asked", () => {
  const out = html(base());
  assert.match(out, /Connect my Bayut/);
  assert.match(out, /Pick your Bayut profile/);
  assert.match(out, /Your leads come in/);
  assert.match(out, /No Bayut password/);
  assert.match(out, /Looks like you/);
  assert.ok(out.indexOf("Aisha K") < out.indexOf("Bilal Rana"), "mine first");
  assert.match(out, /A colleague&#x27;s/);
  assert.match(out, /<button[^>]*disabled=""[^>]*>[\s\S]*?Ralph Simeon/, "a colleague's profile cannot be picked");
  assert.doesNotMatch(out, /type="password"/);
  assert.match(out, /Connect now/, "my own profile links at once");
  assert.match(out, /Ask an admin/, "anyone else's asks an admin");
});

test("linked: who I am on Bayut and how many leads are mine, past ones counted", () => {
  const out = html(base({ link: { bayutUserId: 9, bayutUserName: "Aisha K" }, leads: { bayut: 14, past: 11 } }));
  assert.match(out, /Connected/);
  assert.match(out, /Aisha K/);
  assert.match(out, /14/);
  assert.match(out, /11 from before/);
  assert.doesNotMatch(out, /Pick your Bayut profile/);
});

test("waiting: the request is shown with a way to take it back", () => {
  const out = html(base({ request: { bayutUserId: 8, bayutUserName: "Bilal Rana", requestedAt: "2026-12-17T09:00:00.000Z" } }));
  assert.match(out, /Waiting for an admin/);
  assert.match(out, /Bilal Rana/);
  assert.match(out, /Cancel request/);
});

test("before SFS connects Bayut, it says who can and offers nothing to pick", () => {
  const out = html(base({ connected: false, agencyName: null, profiles: [] }));
  assert.match(out, /has not connected Bayut yet/i);
  assert.doesNotMatch(out, /Looks like you/);
});

test("connected but no profiles read yet says to ask an admin to check again", () => {
  const out = html(base({ profiles: [] }));
  assert.match(out, /Check again/);
});

test("a long profile list gets a search box", () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ id: 100 + i, name: `Agent ${i}`, mine: false, taken: false }));
  assert.match(html(base({ profiles: many })), /type="search"/);
  assert.doesNotMatch(html(base()), /type="search"/);
});
