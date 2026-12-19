/**
 * The admin's home shows one business, or all of them, never both (20 Dec 2026).
 *
 * The owner: "i want to make sure all done each business has different
 * features and dash board". Live check: every business's own dashboard had the
 * cross-business overview under it ("All businesses": customers waiting,
 * switchboard, governance, conversations, intent mix, live feed), so Juris
 * Prime's dashboard carried SFS's and Zipicka's numbers too.
 *
 * Now the home follows the side menu's Business picker:
 *  - a business picked: its dashboard alone, nothing from the others;
 *  - All businesses: the cross-business overview, with the switch to open one.
 * The switch has its own "All businesses" chip, and no longer falls back to SFS
 * when nothing is picked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the home reads the picked business, and hands it to the dashboards", () => {
  const deck = read("app/deck-console.tsx");
  assert.match(deck, /useFocusBusiness\(/);
  assert.match(deck, /<BusinessDashboards picked=\{picked\}/);
});

test("the cross-business overview shows only when no single business is picked", () => {
  const deck = read("app/deck-console.tsx");
  assert.match(deck, /const allBusinesses = [^;]*picked === null[^;]*;/);
  // The overview's heading sits inside that condition.
  assert.match(deck, /\{allBusinesses \? \([\s\S]*<h2>All businesses<\/h2>[\s\S]*\) : null\}/);
});

test("a preview (View as staff) never shows the cross-business overview", () => {
  const deck = read("app/deck-console.tsx");
  assert.match(deck, /const allBusinesses = [^;]*preview === null[^;]*;/);
});

test("the switch has an All businesses chip and no longer falls back to SFS", () => {
  const src = read("app/dashboard/business-dashboards.tsx");
  assert.match(src, /export function BusinessDashboards\(\{ picked \}: \{ picked: string \| null \}\)/);
  assert.match(src, /aria-pressed=\{slug === ""\}[\s\S]{0,200}All businesses/);
  assert.doesNotMatch(src, /DASHBOARD_BUSINESSES\[0\]/, "nothing picked means All businesses, not SFS");
  // Picking All businesses forgets the business, in the address and the browser.
  assert.match(src, /url\.searchParams\.delete\("dashboard"\)/);
  assert.match(src, /setFocusBusiness\(next \|\| null\)/);
});

test("with nothing picked, no business's dashboard is drawn", () => {
  const src = read("app/dashboard/business-dashboards.tsx");
  assert.match(src, /\{!slug \? null : BUSINESSES_WITH_DESK\.includes\(slug\)/);
});
