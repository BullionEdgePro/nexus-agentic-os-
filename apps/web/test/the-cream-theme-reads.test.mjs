/**
 * The theme: REM CRM's look since 16 Dec 2026 (colours read from REM's own
 * stylesheet; reports/rem-crm-research-16-dec-2026/rem-full-audit.md), before
 * that Cream (spec 2026-11-01-cream-foundation-design.md §1).
 *
 * The values are the owner's chosen look, so they are pinned exactly. The
 * contrast pairs are the reason those values were chosen: every one of them
 * carries text, and a token edit that drops one below 4.5:1 must fail here
 * rather than on a customer's screen.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const deck = read("../app/deck/deck.css");

/** The body of the rule that starts at `head`, braces matched. */
function block(css, head) {
  const at = css.indexOf(head);
  assert.ok(at >= 0, `missing rule: ${head}`);
  let depth = 0;
  for (let i = css.indexOf("{", at); i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(css.indexOf("{", at) + 1, i);
  }
  throw new Error(`unclosed rule: ${head}`);
}

function tokens(body) {
  const out = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const light = tokens(block(deck, "\n.deck-root {"));
const dark = { ...light, ...tokens(block(deck, 'html[data-theme="dark"] .deck-root:not(.pl-root) {')) };

function lum(hex) {
  const h = hex.replace("#", "");
  return [0, 2, 4]
    .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
}
function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const LIGHT = {
  "--marble": "#F4F7FB", "--paper": "#FFFFFF", "--pebble": "#EEF3F9", "--charcoal": "#052844", "--charcoal-card": "#0A3558",
  "--ink": "#0B1F33", "--slate": "#475569", "--mist": "#5B6B7F", "--hairline": "#E5E7EB", "--hairline-strong": "#CBD5E1",
  "--signal": "#052844", "--signal-text": "#0A66C2", "--sky": "#1C9EEB", "--sky-deep": "#0A66C2", "--sky-soft": "#E3F2FD",
  "--on-accent": "#FFFFFF", "--good": "#166534", "--warn": "#B45309", "--crit": "#BE123C",
  "--st-mustard": "#C9A96E", "--on-mustard": "#052844", "--st-forest": "#0A66C2", "--on-forest": "#FFFFFF",
  "--st-terra": "#E11D48", "--on-terra": "#FFFFFF", "--st-ink": "#052844", "--on-ink": "#FFFFFF",
  "--r": "14px", "--r-lg": "18px", "--r-sm": "8px",
};
const DARK = {
  "--marble": "#061A2E", "--paper": "#0B2540", "--pebble": "#12304F", "--charcoal": "#04121F", "--ink": "#F4F7FB",
  "--slate": "#B6C4D4", "--mist": "#8FA3B8", "--signal-text": "#7CCBFF", "--signal": "#38B6FF", "--on-accent": "#04121F",
  "--st-mustard": "#D8BC85", "--st-forest": "#38B6FF", "--st-terra": "#FB7185",
  "--on-mustard": "#061A2E", "--on-forest": "#061A2E", "--on-terra": "#061A2E",
  "--good": "#7CC79E", "--warn": "#E9B65C", "--crit": "#FF8A7A",
};

test("REM CRM's look is the light theme, value for value", () => {
  for (const [name, value] of Object.entries(LIGHT)) {
    assert.equal(light[name]?.toLowerCase(), value.toLowerCase(), name);
  }
  assert.match(light["--sky-wash"] ?? "", /^rgba\(28,\s*158,\s*235,\s*\.?0?\.08\)$/);
});

test("Navy Night is the dark theme, value for value", () => {
  for (const [name, value] of Object.entries(DARK)) {
    assert.equal(dark[name]?.toLowerCase(), value.toLowerCase(), name);
  }
});

const PAIRS = [
  ["--ink", "--marble"], ["--ink", "--paper"], ["--slate", "--pebble"], ["--mist", "--pebble"],
  ["--signal-text", "--pebble"], ["--crit", "--pebble"], ["--good", "--pebble"], ["--warn", "--pebble"],
  ["--on-mustard", "--st-mustard"], ["--on-forest", "--st-forest"], ["--on-terra", "--st-terra"], ["--on-ink", "--st-ink"],
];

test("every text colour reads on its ground in both themes", () => {
  for (const [theme, t] of [["light", light], ["dark", dark]]) {
    for (const [fg, bg] of PAIRS) {
      const ratio = contrast(t[fg], t[bg]);
      assert.ok(ratio >= 4.5, `${theme} ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
    }
  }
  // The words on the buttons: white on navy by day, navy on bright blue at night.
  assert.ok(contrast(light["--on-accent"], light["--signal"]) >= 4.5);
  assert.ok(contrast(dark["--on-accent"], dark["--signal"]) >= 4.5);
});

test("the storefront takes the console's Cream tokens", () => {
  const lp = tokens(block(read("../app/landing.css"), ".deck-root.lp {"));
  for (const own of ["--marble", "--paper", "--ink", "--signal", "--sky"]) assert.equal(lp[own], undefined, own);
});

test("the phone's status bar takes REM navy", () => {
  assert.match(read("../app/layout.tsx"), /themeColor: "#052844"/);
});

test("page titles are the video's big, tight two-liners", () => {
  const rules = [...deck.matchAll(/([^{}]*page-head h1[^{}]*)\{([^}]*)\}/g)];
  assert.ok(rules.length > 0, "no page-head h1 rule");
  const main = rules.find(([, sel]) => sel.trim() === ".deck-root .page-head h1");
  assert.ok(main, "no .deck-root .page-head h1 rule");
  assert.match(main[2], /font-size:\s*clamp\(30px,\s*3\.2vw,\s*44px\)/);
  assert.match(main[2], /letter-spacing:\s*-0\.025em/);
  assert.match(main[2], /line-height:\s*1\.02/);
  for (const [, sel, body] of rules) {
    const size = body.match(/font-size:\s*([^;]+)/);
    if (size) assert.equal(size[1].trim(), "clamp(30px, 3.2vw, 44px)", `${sel.trim()} sets its own title size`);
  }
});
