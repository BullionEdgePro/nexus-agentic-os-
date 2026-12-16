/**
 * REM's dashboard look (16 Dec 2026): the owner asked to copy REM CRM's
 * dashboard layout and style. REM's figure cards carry a small caps label, a
 * big number, a week-on-week change ("↗ 12% vs last wk") and a trend line on
 * the right, over a tinted under-glow. A change is only shown when two real
 * weeks of history exist: no history, no arrow.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

import { weekTrend } from "@/lib/kit/trend";
import { NumberTile } from "@/app/kit/number-tile";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const render = (props) => renderToStaticMarkup(createElement(NumberTile, props));

test("a week's change compares the last seven days with the seven before", () => {
  const prev = [1, 1, 1, 1, 1, 1, 4]; // 10
  const last = [2, 2, 2, 2, 2, 1, 1]; // 12
  assert.deepEqual(weekTrend([...prev, ...last]), { pct: 20, dir: "up" });
  assert.deepEqual(weekTrend([...last, ...prev]), { pct: -17, dir: "down" });
  assert.deepEqual(weekTrend([...prev, ...prev]), { pct: 0, dir: "flat" });
});

test("too little history, or nothing the week before, gives no change at all", () => {
  assert.equal(weekTrend([]), null);
  assert.equal(weekTrend([1, 2, 3, 4, 5, 6, 7, 8]), null);
  assert.equal(weekTrend([0, 0, 0, 0, 0, 0, 0, 3, 3, 3, 3, 3, 3, 3]), null);
  // Older days than two weeks are ignored.
  assert.deepEqual(weekTrend([99, 99, ...Array(7).fill(1), ...Array(7).fill(2)]), { pct: 100, dir: "up" });
});

test("a figure card shows its change against last week, coloured by direction", () => {
  const up = render({ label: "Conversations", value: "42", trend: { pct: 12, dir: "up" } });
  assert.match(up, /kit-trend up/);
  assert.match(up, /12%/);
  assert.match(up, /vs last wk/);
  const down = render({ label: "Conversations", value: "42", trend: { pct: -8, dir: "down" } });
  assert.match(down, /kit-trend down/);
  assert.match(down, /8%/);
  assert.doesNotMatch(render({ label: "Conversations", value: "42" }), /kit-trend/);
});

test("a figure card takes REM's tinted glow by tone", () => {
  assert.match(render({ label: "Overdue", value: "3", tone: "rose" }), /kit-glow-rose/);
  assert.match(render({ label: "Open", value: "3" }), /kit-tile/);
});

test("the cards read like REM's: small caps label, heavy figure, line on the right, glow tones", () => {
  const css = read("app/kit/kit.css");
  assert.match(css, /\.kit-tile-label\s*\{[^}]*text-transform:\s*uppercase/);
  assert.match(css, /\.kit-tile-figure\s*\{[^}]*font-weight:\s*800/);
  for (const tone of ["sky", "rose", "amber", "green", "indigo"]) assert.match(css, new RegExp(`\\.kit-glow-${tone}`));
  assert.match(css, /\.kit-trend\.up/);
  assert.match(css, /\.kit-trend\.down/);
});

test("REM's lead reports: status breakdown with share, AED and time; the trend; received vs passed on per agent", async () => {
  const { LeadReports } = await import("@/app/deck/leads/lead-status-view");
  const report = {
    byStatus: [
      { status: "uncontacted", leads: 3, amountAed: 4200000, avgHours: 30 },
      { status: "interested", leads: 1, amountAed: 2500000, avgHours: 5 },
      { status: "sale_closed", leads: 0, amountAed: 0, avgHours: 0 },
    ],
    days: Array.from({ length: 14 }, (_, i) => ({ day: `2026-12-${String(3 + i).padStart(2, "0")}`, newLeads: i % 3, closed: i === 13 ? 1 : 0 })),
    agents: [
      { id: "a", name: "Aisha Khan", received: 5, passedOn: 2, closed: 1 },
      { id: "b", name: "Bilal", received: 0, passedOn: 0, closed: 0 },
    ],
  };
  const html = renderToStaticMarkup(createElement(LeadReports, { report, admin: true }));
  for (const s of ["Status breakdown", "Un-contacted", "75%", "25%", "4.2M", "1.3 days", "5 h", "Leads trend", "Received vs passed on", "Aisha Khan", "Passed on 2", "Received 5"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  assert.doesNotMatch(html, /Sale closed/, "an empty status is left out of the breakdown");
  const staff = renderToStaticMarkup(createElement(LeadReports, { report: { ...report, agents: [] }, admin: false }));
  assert.doesNotMatch(staff, /Received vs passed on/);
});
