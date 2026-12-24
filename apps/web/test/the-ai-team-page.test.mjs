/**
 * The AI team page (24 Dec 2026). The owner: "make sure the page for ai system
 * is separated for each of the business then it has a good dash board showing
 * each ai agentic agent showing their own work and has a good gracphics and
 * design to my boss will be impress like in a futuristic one".
 *
 * So: one page per business, every one of its agents on it with its own work,
 * and an agent that has done nothing says so.
 * Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AI_CREWS, buildAiTeam } from "@nexus/shared";
import { AgentDetail } from "@/app/deck/ai-team/agent-panel";
import { Caption, StageView } from "@/app/deck/ai-team/stage";
import { TeamView } from "@/app/deck/ai-team/team-view";
import { ago, barDay, freshness, STATE } from "@/app/deck/ai-team/words";
import { focusHref } from "@/lib/focus-business";
import { TENANTS } from "@/lib/tenants";
import * as nav from "@/lib/nav";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const NOW = "2026-12-24T12:00:00.000Z"; // 16:00 in Dubai
const minutesAgo = (n) => new Date(Date.parse(NOW) - n * 60_000).toISOString();
const beat = (n) => ({ lastFinishedAt: minutesAgo(n), lastErrorAt: null });
const work = (recent, all, last, byDay = {}) => ({ recent, all, lastAt: last === null ? null : minutesAgo(last), byDay });

/** A business as its own database would describe it. */
const counts = (slug, over = {}) => ({
  slug, name: TENANTS.find((t) => t.slug === slug).name, now: NOW, line: false, chatOn: true, chatModel: "claude-sonnet-5",
  deskMode: "watch", openFiles: 0, handed: 0, autoAssign: slug === "sfs-international",
  work: {
    scorer: work(13, 81, 200, { "2026-12-24": 3, "2026-12-20": 10 }),
    guard: work(210, 504, 600, { "2026-12-24": 7, "2026-12-23": 7 }),
    // The counter of the staff's helpers begins with this page: no record yet, which is not a zero.
    replies: null, writer: null, lister: null, analyst: null, guide: null,
    ...over.work,
  },
  latest: { scorer: [{ at: minutesAgo(200), code: "normal" }], ...over.latest },
  beats: { operators: beat(4), "knowledge-reindex": beat(90), "procedure-inference": beat(600), "forecast-cycle": beat(700), "hq-checks": beat(600), "juris-ai-desk": beat(7), "desk-followups": beat(40), "bayut-sync": beat(1) },
  judged: { low: 8, medium: 0, high: 0, personal: 0 }, notes: 1, rules: { on: 0, waiting: 0 },
  knowledge: { pages: 17, passages: 95, failing: 0, lastCheckedAt: minutesAgo(90) },
  priorities: { urgent: 0, high: 1, normal: 9, low: 4 },
  alerts: { open: 39, urgent: 0, solved: 4, kinds: [{ kind: "customer-waiting", n: 37 }] },
  checks: [{ kind: "http", ok: true, ranAt: minutesAgo(600), ms: 353, until: null }, { kind: "speed", ok: null, ranAt: minutesAgo(600), ms: null, until: null }],
  forecast: { next: { day: "2026-12-25", predicted: 2.2, low: 0.4, high: 6.1 }, scored: 40, inRange: 30 },
  portals: slug === "sfs-international" ? [{ portal: "bayut", live: 75, refused: 7 }] : [],
  ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== "work" && k !== "latest")),
});
const SLUGS = ["zipicka", "juris-prime", "juris-prime-legal", "sfs-international", "abr"];
const team = (slug, over) => buildAiTeam(counts(slug, over));
const page = (t) => renderToStaticMarkup(createElement(TeamView, { team: t, onOpen() {} }));
const stage = (t, width = 1140) => renderToStaticMarkup(createElement(StageView, { team: t, width, onOpen() {} }));
const detail = (t, key) => renderToStaticMarkup(createElement(AgentDetail, { agent: t.agents.find((a) => a.key === key), slug: t.slug, business: t.name, at: t.at }));
/** The words a person reads, without the markup. */
const words = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** One agent's card. */
const card = (html, name) => html.split("<article ").find((part) => part.includes(`>${name}<`));

test("each business's page shows all of its own agents, each with its state and its work, and nobody else's", () => {
  for (const slug of SLUGS) {
    const t = team(slug);
    const html = page(t);
    assert.equal(html.split("<article ").length - 1, t.agents.length, `${slug}: one card per agent`);
    for (const a of t.agents) {
      const c = card(html, a.name);
      assert.ok(c, `${slug}: ${a.name} has no card`);
      assert.ok(words(c).includes(STATE[a.state]), `${slug}: ${a.name} does not say it is ${a.state}`);
      assert.ok(words(c).includes(a.why), `${slug}: ${a.name} does not say why`);
    }
    for (const crew of AI_CREWS) assert.ok(html.includes(crew.name), `${slug}: ${crew.name}`);
    assert.doesNotMatch(html, /NaN|undefined|Infinity|\[object|>null</, slug);
    for (const other of TENANTS.filter((x) => x.slug !== slug && !t.name.includes(x.name) && !x.name.includes(t.name))) {
      assert.ok(!words(html).includes(other.name), `${slug}'s page names ${other.name}`);
    }
  }
});

test("the four figures and the headline are the team's own", () => {
  const t = team("juris-prime");
  const text = words(page(t));
  assert.ok(text.includes(t.headline));
  assert.match(text, new RegExp(`${t.totals.agents} AI agents and workers`));
  assert.match(text, new RegExp(`${t.totals.working} worked in the last 24 hours`));
  assert.match(text, new RegExp(`${t.totals.recent.toLocaleString("en-US")} pieces of work in 30 days`));
  assert.match(text, new RegExp(`${t.totals.needsPerson} things waiting for a person`));
});

test("an agent that has done nothing shows no light, no bars, and says why", () => {
  const t = team("juris-prime");
  const chat = t.agents.find((a) => a.key === "chat");
  assert.equal(chat.recent, 0);
  const c = card(page(t), chat.name);
  assert.doesNotMatch(c, /ait-bars/, "no empty chart");
  assert.match(words(c), /WhatsApp/, "it says what it waits for");
  const svg = stage(t);
  const light = svg.split("<g class=\"ait-light ").find((g) => g.includes(" unlit"));
  assert.ok(light, "an unlit place on the stage");
  assert.doesNotMatch(light.split("</g>")[0], /class="beam"/);
});

test("the same work every day is said in words, not drawn as a wall of equal bars", () => {
  const days = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [new Date(Date.parse(NOW) - i * 24 * 3600e3).toISOString().slice(0, 10), 7]));
  const t = team("juris-prime", { work: { guard: work(210, 504, 600, days) } });
  const c = card(page(t), "Website guard");
  assert.doesNotMatch(c, /ait-bars/);
  assert.match(words(c), /210 checks in 30 days, 7 every day/);
  assert.match(c, /ait-checks/, "its own picture is what it checked");
  // Today's run may still be to come: that is not a day without work.
  const early = { ...days, "2026-12-24": 0 };
  assert.match(words(card(page(team("juris-prime", { work: { guard: work(203, 497, 1500, early) } })), "Website guard")), /7 every day/);
  // One day missed is worth seeing.
  const missed = { ...days, "2026-12-10": 0 };
  assert.match(card(page(team("juris-prime", { work: { guard: work(203, 497, 600, missed) } })), "Website guard"), /ait-bars/);
});

test("a small chart says which days it covers, so it never seems to deny the figure over it", () => {
  // Juris Prime on 24 Dec: no AI reply in 30 days, eight checked before that.
  const t = team("juris-prime", { judged: { low: 8, medium: 0, high: 0, personal: 0 }, work: { judge: work(0, 8, 160000) } });
  assert.match(words(card(page(t), "Safety checker")), /0 checks in 30 days.*Every check since it began.*Safe 8/);
  const facts = t.agents.find((a) => a.key === "judge").facts;
  assert.deepEqual(facts[0], { label: "Since it began", value: "8" }, "the panel's list says it too");
});

test("work that was never counted says so, and is not shown as a zero", () => {
  const t = team("juris-prime");
  const helper = t.agents.find((a) => a.recent === null);
  assert.ok(helper, "the staff helpers have no count yet");
  const c = words(card(page(t), helper.name));
  assert.match(c, /Counting begins with this page/);
  assert.doesNotMatch(c, /\b0 /);
});

test("the stage names every agent beside the picture, and each opens with a press", () => {
  for (const slug of SLUGS) {
    const t = team(slug);
    const html = stage(t);
    for (const a of t.agents) assert.ok(html.includes(`aria-label="${a.name}. ${STATE[a.state]}`), `${slug}: ${a.name}`);
    assert.doesNotMatch(html, /NaN|undefined|Infinity/, slug);
  }
  // A phone: the picture alone, the cards under it do the naming.
  const phone = stage(team("juris-prime"), 343);
  assert.doesNotMatch(phone, /<button/);
  assert.match(phone, /class="ait-light/);
});

test("pointing at a light says what that agent did last, or why it has not worked yet; else the line explains the picture", () => {
  const t = team("juris-prime");
  const said = (agent) => words(renderToStaticMarkup(createElement(Caption, { agent, at: t.at })));
  const of = (key) => t.agents.find((a) => a.key === key);
  assert.ok(said(of("scorer")).includes(`Lead scorer ${of("scorer").latest[0].text} 3 hours ago`));
  assert.ok(said(of("chat")).includes(of("chat").why));
  assert.match(said(null), /AI agent.*Automatic worker, no AI.*A taller light did more work in 30 days.*worked in the last 24 hours/);
});

test("the business's own logo stands in the middle of its own floor", () => {
  const logos = SLUGS.map((slug) => stage(team(slug)).match(/<img src="([^"]+)" alt="([^"]+) logo"/));
  for (const [i, m] of logos.entries()) {
    assert.ok(m, SLUGS[i]);
    assert.equal(m[2], TENANTS.find((t) => t.slug === SLUGS[i]).name);
  }
  assert.equal(new Set(logos.map((m) => m[1])).size, SLUGS.length, "five logos, not one");
  const floors = SLUGS.map((slug) => stage(team(slug)).match(/ait-floor-art[\s\S]*?<\/svg>/)[0]);
  assert.equal(new Set(floors).size, SLUGS.length, "and five floors");
});

test("what the team waits for is said once, with a door that opens on the same business", () => {
  const t = team("juris-prime");
  assert.ok(t.wake);
  const html = page(t);
  assert.ok(words(html).includes(t.wake.title));
  assert.ok(html.includes(`href="${focusHref(t.wake.href, "juris-prime").replace(/&/g, "&amp;")}"`));
  const awake = { ...t, wake: null };
  assert.doesNotMatch(page(awake), /ait-wake/);
});

test("the side panel says what an agent does, what it never does, and its own latest work", () => {
  const t = team("juris-prime");
  for (const a of t.agents) {
    const text = words(detail(t, a.key));
    for (const line of [a.role, a.never, a.why, ...a.facts.map((f) => f.value), ...a.latest.map((x) => x.text)]) {
      assert.ok(text.includes(line), `${a.name}: ${line}`);
    }
    assert.match(text, a.kind === "ai" ? /AI agent of Juris Prime/ : /Automatic worker of Juris Prime/);
  }
  assert.match(detail(t, "scorer"), /href="[^"]*business=juris-prime/, "its page opens on the same business");
});

test("the newest work of the whole team is one list, and an empty one says so", () => {
  const t = team("juris-prime");
  const text = words(page(t));
  assert.match(text, /What they did last/);
  assert.ok(text.includes(t.feed[0].text));
  assert.match(words(page({ ...t, feed: [] })), /Nothing yet\./);
});

test("times are measured from when the figures were read, and old figures are never called live", () => {
  assert.equal(ago(minutesAgo(9), NOW), "9 min ago");
  assert.equal(ago(minutesAgo(0), NOW), "just now");
  assert.equal(ago(minutesAgo(60), NOW), "1 hour ago");
  assert.equal(ago(minutesAgo(60 * 24 * 11), NOW), "11 days ago");
  assert.equal(barDay(NOW, 29, 30), "24 Dec");
  assert.equal(barDay(NOW, 0, 30), "25 Nov");
  assert.deepEqual(freshness(NOW, Date.parse(NOW) + 60_000), { live: true, text: "Live, updated 16:00" });
  assert.deepEqual(freshness(NOW, Date.parse(NOW) + 3 * 3600_000), { live: false, text: "Figures from 24 Dec, 16:00" });
});

// ---- the page asks for one business, and keeps to it -------------------------------------------------

test("it loads only the business being looked at, and drops a late answer for another", () => {
  const src = read("app/deck/ai-team/page.tsx");
  assert.match(src, /usePageBusiness\(/);
  assert.match(src, /if \(!ready\) return;/);
  assert.match(src, /asked\.current = slug;/);
  assert.match(src, /if \(asked\.current !== slug\) return;/);
  assert.match(src, /document\.visibilityState/, "a page nobody is looking at does not keep asking");
  assert.match(src, /setFocusBusiness\(/, "the side menu follows the switch");
  assert.match(src, /isOperator \? /, "only the owner can switch business");
  assert.match(read("lib/api.ts"), /export function getAiTeam\(slug: BusinessSlug\)[^\n]*\n\s*return request\(`\/api\/organizations\/\$\{slug\}\/ai-team`/);
});

// ---- the menu -----------------------------------------------------------------------------------------

const doors = (...args) => nav.visibleNav(...args).map((i) => i.href);

test("the owner finds it under the Dashboard, for whichever business is picked; its admin finds it too; staff do not", () => {
  const main = nav.NAV_GROUPS.find((g) => g.title === "Main").hrefs;
  assert.equal(main.indexOf("/deck/ai-team"), main.indexOf("/") + 1);
  for (const slug of [null, ...SLUGS]) assert.ok(doors("operator", null, false, slug).includes("/deck/ai-team"), String(slug));
  assert.ok(doors("employee", "sfs-international", true).includes("/deck/ai-team"));
  assert.ok(!doors("employee", "sfs-international").includes("/deck/ai-team"));
  assert.equal(focusHref("/deck/ai-team", "juris-prime"), "/deck/ai-team?business=juris-prime");
});

// ---- how it looks ---------------------------------------------------------------------------------------

test("nothing moves for a person who asked for less motion, and no letter is under 13 px", () => {
  const css = read("app/deck/ai-team/ai-team.css").replace(/\/\*[\s\S]*?\*\//g, "");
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
  for (const [, px] of css.matchAll(/font(?:-size)?:[^;]*?(\d+(?:\.\d+)?)px/g)) assert.ok(Number(px) >= 13, `${px}px is too small to read`);
});
