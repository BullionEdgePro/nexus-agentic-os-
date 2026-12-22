/**
 * Where clients come from (22 Dec 2026), on Juris Prime's dashboard for the
 * owner only: figures per ad platform (cost per paying client "—" when there is
 * no spend or nobody paid), the lanes, the cross-sell rate, the ad spend grid
 * (month × Google, Meta, TikTok, LinkedIn) and the ad files, each saying what it
 * is for and where to upload it. Staff, "View as staff" and every other
 * business (ABR's desk included) get no card.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §3
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { WhereClientsCard, AdSpendGrid, recentMonths } from "@/app/dashboard/where-clients";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const row = (platform, name, over = {}) => ({
  platform, name, leads: 0, filesOpened: 0, paidFiles: 0, feesAed: 0, spendAed: 0, costPerLeadAed: null,
  costPerClientAed: null, medianContactMinutes: null, unpaid3: 0, unpaid14: 0, ...over,
});
const data = (over = {}) => ({
  period: "this_month", periodName: "This month", from: "2026-11-30T20:00:00.000Z", to: "2026-12-22T08:00:00.000Z", months: ["2026-12-01"],
  platforms: [
    row("google", "Google", { leads: 2, filesOpened: 3, paidFiles: 2, feesAed: 5300, spendAed: 1000, costPerLeadAed: 500, costPerClientAed: 500, medianContactMinutes: 75, unpaid3: 1 }),
    row("meta", "Meta", { leads: 2, filesOpened: 4, paidFiles: 2, feesAed: 3400, spendAed: 500, costPerLeadAed: 250, costPerClientAed: 250 }),
    row("tiktok", "TikTok", { leads: 1 }),
    row("linkedin", "LinkedIn"),
    row("other", "Organic / other", { leads: 1, filesOpened: 2, unpaid3: 1, unpaid14: 1, medianContactMinutes: 60 }),
  ],
  total: row("all", "All", { leads: 6, filesOpened: 9, paidFiles: 4, feesAed: 8700, spendAed: 1500, costPerLeadAed: 250, costPerClientAed: 375, medianContactMinutes: 60, unpaid3: 2, unpaid14: 1 }),
  lanes: [
    { lane: "legal", name: "Legal consultation", filesOpened: 1, paidFiles: 1, feesAed: 3000, unpaid3: 0, unpaid14: 0 },
    { lane: "setup", name: "Business setup", filesOpened: 5, paidFiles: 1, feesAed: 5000, unpaid3: 1, unpaid14: 1 },
  ],
  crossSell: { clients: 3, crossSold: 1, rate: 0.33 },
  spendEntered: true,
  ...over,
});

const card = (over = {}) =>
  renderToStaticMarkup(
    createElement(WhereClientsCard, {
      data: data(), period: "this_month", onPeriod() {}, onDownload() {}, spendOpen: false, onToggleSpend() {}, ...over,
    })
  );

test("the card: per platform, cost per paying client, and a dash where there is no spend or nobody paid", () => {
  const html = card();
  assert.match(html, /Where clients come from/);
  for (const name of ["Google", "Meta", "TikTok", "LinkedIn", "Organic / other"]) assert.match(html, new RegExp(name));
  assert.match(html, /Cost per paying client/);
  assert.match(html, /AED 500/);
  assert.match(html, /1h 15m/, "median first contact, 75 minutes");
  assert.match(html, /—/, "no spend: a dash, never AED 0");
  assert.doesNotMatch(html, /AED 0\b/);
  assert.match(html, /Legal consultation/);
  assert.match(html, /33%/);
  assert.match(html, /This month/);
  assert.match(html, /Last month/);
  assert.match(html, /Last 90 days/);
  assert.match(html, /dash-bar-track/, "small inline bars, like the other cards");
});

test("no spend entered: the card says so and offers the spend grid", () => {
  const html = card({ data: data({ spendEntered: false }) });
  assert.match(html, /No ad spend entered/);
  assert.match(html, /Ad spend/);
});

test("the ad files: each says what it is for and where to upload it, and that only hashes leave", () => {
  const html = card();
  assert.match(html, /Ad files/);
  assert.match(html, /Google Ads &gt; Tools &gt; Conversions &gt; Uploads/);
  assert.match(html, /Meta Events Manager &gt; Offline events/);
  assert.match(html, /Customer list/);
  for (const label of ["Quoted, not paid", "Enquired, went quiet", "Paying clients", "Lookalike seed", "Leave out paid clients"]) {
    assert.match(html, new RegExp(label));
  }
  assert.match(html, /hashed/i);
  // The two paid-client files download as they are; each audience list comes in Google's form and in Meta's,
  // because the two hash a phone differently (22 Dec 2026).
  assert.equal((html.match(/>Download</g) ?? []).length, 2);
  assert.equal((html.match(/>For Google</g) ?? []).length, 5);
  assert.equal((html.match(/>For Meta</g) ?? []).length, 5);
});

test("the ad spend grid: recent months by the four ad platforms, with what was entered", () => {
  assert.deepEqual(recentMonths(new Date("2026-12-22T08:00:00Z"), 3), ["2026-12", "2026-11", "2026-10"]);
  assert.deepEqual(recentMonths(new Date("2026-01-31T21:00:00Z"), 2), ["2026-02", "2026-01"], "Dubai's own month");
  const html = renderToStaticMarkup(
    createElement(AdSpendGrid, {
      months: ["2026-12", "2026-11"],
      entries: [{ month: "2026-12", platform: "google", amountAed: 1000, updatedAt: "x" }],
      onSave: async () => true,
    })
  );
  for (const p of ["Google", "Meta", "TikTok", "LinkedIn"]) assert.match(html, new RegExp(`aria-label="${p} spend, Dec 2026"`));
  assert.match(html, /aria-label="Google spend, Dec 2026"[^>]*value="1000"|value="1000"[^>]*aria-label="Google spend, Dec 2026"/);
  assert.match(html, /AED/);
  assert.equal((html.match(/>Save</g) ?? []).length, 2);
});

test("only the owner of a JurisPrime business sees the card", () => {
  const desk = read("app/dashboard/desk-dashboard.tsx");
  assert.match(desk, /owner && inJurisPrimeFamily\(slug\)/);
  assert.match(desk, /<WhereClientsSection/);
  // Staff reach the desk dashboard from the front page without owner.
  assert.match(read("app/page.tsx"), /<DeskDashboard slug=\{session\.organizationSlug as BusinessSlug\} \/>/);
  // "View as staff" is not the owner.
  assert.match(read("app/dashboard/business-dashboards.tsx"), /owner=\{!previewing\}/);
  const api = read("lib/api.ts");
  for (const path of ["/desk/growth?period=", "/desk/ad-spend`", "/desk/ad-spend/${month}/${platform}", "/desk/ad-files/${file}?period="]) {
    assert.ok(api.includes(path), path);
  }
});
