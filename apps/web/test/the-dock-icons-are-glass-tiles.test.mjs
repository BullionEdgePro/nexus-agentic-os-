/**
 * SINCE 17 DEC 2026 (REM's side menu): soft tiles, a colour per door, stepping
 * through the palette within a section, replace the glass tiles below; the
 * tests check that instead. The history:
 *
 * The dock's icons as glass tiles (1 Nov 2026, the owner's choice: a colour
 * per section). Each icon sits in a small rounded glass tile like an iPhone
 * home-screen app, coloured by its section, so a section is found by colour
 * before its name is read: Home mustard, Work forest, People terracotta, Grow
 * cream, AI agent plum, Insights teal, Admin graphite, You rose.
 *
 * The colour comes from the section list itself (lib/nav.tsx), so a screen
 * moved to another section changes colour with it, and a new section without
 * a colour fails here rather than turning up grey.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { NAV, NAV_GROUPS, sideDoors, TONES, toneOf } from "@/lib/nav";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const CSS = read("../app/console-shell.css");

test("each screen takes its own soft colour, and neighbours differ (REM's side menu, 17 Dec 2026)", () => {
  for (const item of sideDoors(NAV)) assert.ok(TONES.includes(toneOf(item.href)), `${item.href}: ${toneOf(item.href)}`);
  assert.equal(toneOf("/somewhere-new"), "other");
  for (const g of NAV_GROUPS) {
    for (let i = 1; i < g.hrefs.length; i++) {
      assert.notEqual(toneOf(g.hrefs[i]), toneOf(g.hrefs[i - 1]), `${g.hrefs[i - 1]} and ${g.hrefs[i]} share a colour`);
    }
  }
});

/** --tile-bg and --tile-ink for one tone, from the stylesheet. */
function tile(tone) {
  const m = new RegExp(`\\.rail-icon\\[data-tone="${tone}"\\]\\s*\\{([^}]*)\\}`).exec(CSS);
  assert.ok(m, `no tile for the ${tone} colour`);
  const get = (name) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i").exec(m[1])?.[1];
  const t = { bg: get("--tile-bg"), ink: get("--tile-ink") };
  assert.ok(t.bg && t.ink, `${tone} tile is missing a colour`);
  return t;
}

function lum(hex) {
  return [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
}
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

test("every colour has a tile, and its icon stands out on the tint", () => {
  // 3:1 is the bar for a meaningful graphic (WCAG 1.4.11).
  for (const tone of [...TONES, "other"]) {
    const t = tile(tone);
    const ratio = contrast(t.ink, t.bg);
    assert.ok(ratio >= 3, `${tone}: icon ${t.ink} on ${t.bg} is ${ratio.toFixed(2)}:1`);
  }
});

test("the dock and the staff phone tabs both draw their icons as tiles", () => {
  const shell = read("../app/console-shell.tsx");
  assert.match(shell, /<span className="rail-icon" data-tone=\{toneOf\(item\.href\)\}>/);
  const tabs = read("../app/mobile-tabs.tsx");
  assert.match(tabs, /data-tone=\{toneOf\(tab\.href\)\}/);
  assert.match(read("../app/mobile-tabs.css"), /\.mtabs \.rail-icon/);
});

test("every screen in the dock is in a section, so none is left grey", () => {
  const grouped = new Set(NAV_GROUPS.flatMap((g) => g.hrefs));
  for (const item of sideDoors(NAV)) assert.ok(grouped.has(item.href), `${item.href} has no section`);
});
