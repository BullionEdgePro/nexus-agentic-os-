/**
 * The AI team's tab in the header (24 Dec 2026). The owner: "put ai team tab on
 * the header not in the side bar be creative and it only show for admin account".
 *
 * So: one door to it, in the header, for an admin account and nobody else --
 * not staff, not a business's own admin, not the owner's "View as staff". What
 * it says is taken from the answer the page itself draws.
 * Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as nav from "@/lib/nav";
import { TENANTS } from "@/lib/tenants";
import { AiTeamTabView } from "@/app/ai-team-tab";
import { neckFits } from "@/app/header-tab";
import { dropPulse, keepPulse, pulseOf, pulseWords, PULSE_EVENT, PULSE_FRESH_MS, PULSE_KEY, readPulses, storedPulse } from "@/lib/ai-team-pulse";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const DOOR = "/deck/ai-team";
const SLUGS = TENANTS.map((t) => t.slug);
const NOW = Date.parse("2026-12-24T15:00:00.000Z");
const HEADLINE = "4 of 16 agents worked in the last 24 hours. 5 are waiting for a WhatsApp line.";
const agents = (...states) => states.map((state, i) => ({ state, kind: i % 2 ? "auto" : "ai", recent: i * 40 }));
const FOUR = agents("working", "waiting", "working", "ready", "working", "off", "working", "ready");
const pulse = (over = {}) => ({ slug: "juris-prime", agents: FOUR, headline: HEADLINE, readAt: NOW, ...over });
const tab = (props) => renderToStaticMarkup(createElement(AiTeamTabView, { slug: "juris-prime", pulse: pulse(), here: false, ...props }));
const times = (html, pattern) => (html.match(pattern) ?? []).length;

// ---- where it is, and where it is not --------------------------------------------------------------

test("it is not in the side bar or the phone's Menu, whichever business is picked", () => {
  for (const slug of [null, ...SLUGS]) {
    const { main, more } = nav.railSections(nav.visibleNav("operator", null, false, slug));
    const drawn = [...main, ...more].flatMap((s) => s.items.map((i) => i.href));
    assert.ok(drawn.length > 10, "the menu is still there");
    assert.ok(!drawn.includes(DOOR), `${slug}: still in the menu`);
  }
  assert.ok(!nav.NAV_GROUPS.some((g) => g.hrefs.includes(DOOR)));
});

test("a pin cannot bring it back into the side bar", () => {
  const S = read("app/console-shell.tsx");
  const side = nav.sideDoors(nav.visibleNav("operator", null, false, "juris-prime")).map((i) => i.href);
  assert.ok(side.includes("/inbox") && !side.includes(DOOR));
  assert.deepEqual(nav.readPins(JSON.stringify([DOOR, "/inbox"]), side), ["/inbox"]);
  assert.match(S, /readPins\([^;]*allowed\)/);
  assert.match(S, /const allowed = sideDoors\(visibleNav\(/);
});

test("it stands in the header, right after the search", () => {
  const S = read("app/console-shell.tsx");
  const bar = /role === "operator" && !pathname\.startsWith\("\/inbox"\) \? \(\s*<header className="shell-top">([\s\S]*?)<\/header>/.exec(S);
  assert.ok(bar, "the admin's header");
  assert.match(bar[1], /<HeaderSearch \/>[\s\S]*<nav className="shell-tabs"[^>]*>\s*<AiTeamTab \/>\s*<StaffTab \/>\s*<\/nav>/, "with Staff activity beside it");
  assert.equal(S.split("<AiTeamTab").length, 2, "once, and only in the admin's header");
});

test("it is still a door like any other: search finds it, and changing business stays on the page", () => {
  for (const slug of [null, ...SLUGS]) assert.ok(nav.visibleNav("operator", null, false, slug).some((i) => i.href === DOOR), String(slug));
  assert.equal(nav.activeHref(DOOR, "?business=abr"), DOOR, "no other door lights up while it is open");
});

// ---- only an admin account -------------------------------------------------------------------------

test("no staff member is offered it, and no business's own admin", () => {
  for (const slug of SLUGS) {
    for (const businessAdmin of [false, true]) {
      assert.ok(!nav.visibleNav("employee", slug, businessAdmin).some((i) => i.href === DOOR), `${slug}, business admin ${businessAdmin}`);
    }
  }
});

test("viewing as staff hides it, as staff have no such tab", () => {
  const T = read("app/ai-team-tab.tsx");
  assert.match(T, /viewingAs\(\)/);
  assert.match(T, /if \(preview\) return null;/);
});

// ---- what it says ----------------------------------------------------------------------------------

test("it says how many agents worked, and an agent that needs fixing comes first", () => {
  // Taken from the page's own answer: only what the tab draws, and never what anybody wrote or did.
  const full = { slug: "juris-prime", headline: HEADLINE, agents: agents("working", "working", "ready", "waiting").map((a) => ({ ...a, name: "Chat agent", latest: [{ at: "x", text: "y" }] })) };
  const p = pulseOf(full, NOW);
  assert.deepEqual(p, { slug: "juris-prime", headline: HEADLINE, readAt: NOW, agents: agents("working", "working", "ready", "waiting") });
  const says = (...states) => pulseWords(pulse({ agents: agents(...states) }));
  assert.deepEqual(pulseWords(p), { tone: "good", text: "2 working" });
  assert.deepEqual(says("ready", "off"), { tone: "quiet", text: "0 working" });
  assert.deepEqual(says("working", "trouble"), { tone: "bad", text: "1 needs fixing" });
  assert.deepEqual(says("trouble", "trouble", "working", "trouble"), { tone: "bad", text: "3 need fixing" });
});

test("its small stage has one light for each agent, lit only for one that worked", () => {
  const html = tab();
  assert.equal(times(html, /class="aitab-light /g), FOUR.length);
  assert.equal(times(html, /class="beam"/g), 4, "one column of light for each agent that worked, and no more");
  assert.equal(times(tab({ pulse: pulse({ agents: agents("ready", "off", "waiting") }) }), /class="beam"/g), 0);
  assert.equal(times(tab({ pulse: pulse({ agents: agents("trouble", "working") }) }), /aitab-light \w+ is-trouble/g), 1);
  // Busier agents stand taller, as on the page, and none reaches out of the tab.
  const tall = [...html.matchAll(/<rect class="beam"[^>]* y="([\d.]+)"[^>]* height="([\d.]+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.equal(tall.length, 4);
  assert.ok(new Set(tall.map(([, h]) => h)).size > 1);
  assert.ok(tall.every(([y, h]) => y >= 2 && h >= 6 && y + h <= 36), JSON.stringify(tall));
});

test("the tab opens the picked business's page, in that business's own light", () => {
  const html = tab();
  assert.match(html, /<a [^>]*href="\/deck\/ai-team\?business=juris-prime"/);
  assert.match(html, /AI team/);
  assert.match(html, /4 working/);
  assert.match(html, /title="Juris Prime: 4 of 16 agents worked in the last 24 hours\./);
  assert.match(html, /--light:#F2A469/);
  assert.match(tab({ slug: "abr", pulse: pulse({ slug: "abr" }) }), /--light:#E0BE70/);
});

test("before the figure is known it says only its name, and never a made-up number", () => {
  const html = tab({ pulse: null });
  assert.match(html, /AI team/);
  assert.doesNotMatch(html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " "), /\d/);
  assert.doesNotMatch(html, /aitab-light/, "nor a light that stands for nobody");
  const none = tab({ slug: null, pulse: null });
  assert.match(none, /href="\/deck\/ai-team"/);
  assert.doesNotMatch(none, /--light:/, "no business picked: Nexus's own light, from the stylesheet");
});

test("on its own page it is the current one, and grows out of the room under it", () => {
  assert.doesNotMatch(tab(), /aria-current|aitab-neck/);
  const here = tab({ here: true, neck: { width: 226, drop: 51 } });
  assert.match(here, /aria-current="page"/);
  assert.match(here, /<svg class="aitab-neck"[^>]* aria-hidden="true"/);
  // Not when something stands between the two, like the offer to install Nexus, nor when they touch.
  assert.equal(neckFits(51), true);
  for (const drop of [-300, 0, 10, 119, 400]) assert.equal(neckFits(drop), false, String(drop));
  assert.doesNotMatch(tab({ here: true, neck: null }), /aitab-neck/);
});

// ---- the figure is the page's own ------------------------------------------------------------------

let heard;
beforeEach(() => {
  heard = [];
  const kept = new Map();
  const target = new EventTarget();
  globalThis.window = Object.assign(target, {
    sessionStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, String(v)), removeItem: (k) => void kept.delete(k) },
  });
  target.addEventListener(PULSE_EVENT, (e) => heard.push(e.detail));
  for (const slug of SLUGS) dropPulse(slug);
  heard = [];
});

test("each business keeps its own figure, and the tab hears of every new one", () => {
  keepPulse(pulse());
  keepPulse(pulse({ slug: "abr", agents: agents("working") }));
  assert.equal(pulseWords(storedPulse("juris-prime")).text, "4 working");
  assert.equal(pulseWords(storedPulse("abr")).text, "1 working");
  assert.equal(storedPulse("zipicka"), null);
  assert.deepEqual(heard, ["juris-prime", "abr"]);
  // Kept for the next page of this visit.
  assert.deepEqual(Object.keys(readPulses(window.sessionStorage.getItem(PULSE_KEY))).sort(), ["abr", "juris-prime"]);
  dropPulse("abr");
  assert.equal(storedPulse("abr"), null, "an old figure is dropped, not shown");
  assert.equal(heard.at(-1), "abr");
});

test("whatever is in storage, only a real figure is read back", () => {
  const broken = [{ agents: "4" }, { agents: [null] }, { agents: [{ kind: "ai" }] }, { headline: 7 }, { readAt: "now" }].map((over) => JSON.stringify({ abr: pulse(over) }));
  for (const raw of [null, "", "{", "[]", "7", '{"abr":null}', '{"abr":{"agents":[]}}', ...broken]) assert.deepEqual(readPulses(raw), {}, String(raw));
  assert.deepEqual(readPulses(JSON.stringify({ abr: pulse({ slug: "abr" }), zipicka: 3 })), { abr: pulse({ slug: "abr" }) });
});

test("the page hands its figure to the tab, which asks for itself only elsewhere, and only when old", () => {
  assert.match(read("app/deck/ai-team/page.tsx"), /keepPulse\(pulseOf\(next, Date\.now\(\)\)\)/);
  const T = read("app/ai-team-tab.tsx");
  assert.equal(PULSE_FRESH_MS, 5 * 60_000);
  assert.match(T, /if \(!slug \|\| here \|\| preview !== null\) return;/, "the page asks every minute already; a preview has no such page");
  assert.match(T, /Date\.now\(\) - have\.readAt < PULSE_FRESH_MS/);
  assert.match(T, /document\.visibilityState !== "visible"/, "a window nobody is looking at does not keep asking");
  assert.match(T, /\.catch\(\(\) => dropPulse\(slug\)\)/, "no figure rather than an old one");
});

// ---- how it looks ----------------------------------------------------------------------------------

test("nothing moves for a person who asked for less motion, no letter is under 13 px, and the keyboard finds it", () => {
  const css = read("app/ai-team-tab.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const head = /@media[^{]*\(prefers-reduced-motion:\s*no-preference\)[^{]*\{/g;
  let rest = "";
  let from = 0;
  for (let m; (m = head.exec(css)); ) {
    rest += css.slice(from, m.index);
    let i = m.index + m[0].length;
    for (let depth = 1; depth > 0; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    from = head.lastIndex = i;
  }
  rest += css.slice(from);
  assert.doesNotMatch(rest, /\banimation(-name)?\s*:/);
  assert.doesNotMatch(rest, /\btransition\s*:/);
  const sizes = [...css.matchAll(/font(?:-size)?:[^;]*?(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
  assert.ok(sizes.length >= 2 && sizes.every((px) => px >= 13), sizes.join(" "));
  assert.match(css, /\.aitab:focus-visible/);
});
