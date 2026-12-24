/**
 * Staff activity (24 Dec 2026). The owner: "make another tab for this only full
 * admin can see that tab for all activity of staff put it also on the header
 * next to ai team". A line for every person, on one clock, and nothing said
 * that was not recorded.
 * Spec: docs/superpowers/specs/2026-12-24-staff-activity-design.md
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { STAFF_RANGES, staffWindow } from "@nexus/shared";
import * as nav from "@/lib/nav";
import { TENANTS } from "@/lib/tenants";
import { StaffTabView } from "@/app/staff-tab";
import { EVERY_BUSINESS, STAFF_EVENT, staffFigures, staffTitle, staffWords } from "@/lib/staff-pulse";
import * as wall from "@/app/deck/staff-activity/wall-layout";
import * as words from "@/app/deck/staff-activity/words";
import { doorOf } from "@/app/deck/staff-activity/acts-list";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const DOOR = "/deck/staff-activity";
const AT = "2026-12-24T14:20:00.000Z"; // 18:20 in Dubai
const before = (minutes) => new Date(Date.parse(AT) - minutes * 60_000).toISOString();
const person = (over = {}) => ({ employeeId: "p", fullName: "Pia Khan", jobTitle: null, businessSlug: "sfs-international", businessName: "SFS International", beats: { whatsapp: [], chats: [], nexus: [] }, counts: [], lastAt: null, waiting: 0, oldestWaitingAt: null, connected: true, ...over });
const reply = (n, channel = "whatsapp") => ({ kind: "reply", channel, n });
const act = (over = {}) => ({ id: "a", at: AT, kind: "reply", channel: "whatsapp", person: { id: "p", name: "Pia", left: false }, businessSlug: "sfs-international", what: null, detail: null, contact: "Sam", conversationId: null, unitId: null, unit: null, n: 1, old: false, ...over });
const account = (over = {}) => ({ id: "x", provider: "whatsapp", person: { id: "p", name: "Pia Khan" }, businessSlug: "sfs-international", businessName: "SFS International", name: "971556493848", connectedAt: before(1440 * 20), lastReadAt: null, problem: null, cannotStart: null, lastInAt: before(10), lastOutAt: before(5), inWeek: 40, outWeek: 30, oldestAt: before(1440 * 90), past: null, broughtIn: null, ...over });

// ---- who ---------------------------------------------------------------------------------

test("it is offered to the admin account alone, and stands in the header beside the AI team", () => {
  for (const slug of [null, ...TENANTS.map((t) => t.slug)]) {
    const mine = nav.visibleNav("operator", null, false, slug);
    assert.ok(mine.some((i) => i.href === DOOR), String(slug));
    assert.ok(!nav.sideDoors(mine).some((i) => i.href === DOOR), "not in the side bar as well");
    if (slug) for (const admin of [false, true]) assert.ok(!nav.visibleNav("employee", slug, admin).some((i) => i.href === DOOR), `${slug}, business admin ${admin}`);
  }
  const T = read("app/staff-tab.tsx");
  assert.match(T, /viewingAs\(\)/);
  assert.match(T, /if \(preview\) return null;/, "staff have no such tab, so View as staff shows none");
  assert.match(T, /if \(preview !== null\) return;/, "nor is it asked for there");
  assert.equal(nav.activeHref(DOOR, ""), DOOR);
});

// ---- the clock and the beats ---------------------------------------------------------------

test("every beat stands at its own time, and none is lost when steps are joined for a phone", () => {
  for (const [range, { bins }] of Object.entries(STAFF_RANGES)) {
    for (const width of [300, 340, 700, 1100]) {
      const by = wall.joinFor(bins, width);
      assert.equal(bins % by, 0, `${range} at ${width}`);
      assert.ok(width / (bins / by) >= 5, `${range} at ${width}: a beat has room`);
    }
  }
  const beats = [[0, 2], [1, 1], [5, 4], [167, 3]];
  assert.deepEqual(wall.join(beats, 2), [[0, 3], [2, 4], [83, 3]]);
  assert.deepEqual(wall.sumBeats([[[3, 1]], [[1, 2], [3, 4]]]), [[1, 2], [3, 5]]);
});

test("more work is taller, one piece is still seen, and nothing is flat", () => {
  const [one, some, most] = [1, 9, 40].map((n) => wall.rise(n, 40, 30));
  assert.ok(one >= 30 * 0.15 && one < some && some < most && most === 30);
  assert.equal(wall.rise(0, 40, 30), 0);
  assert.equal(wall.beatPath([], { step: 5, y: 40, most: 1, room: 30 }), "");
  const d = wall.beatPath([[2, 40]], { step: 10, y: 40, most: 40, room: 30 });
  assert.match(d, /^M20\.0 40\.0.*L25\.0 10\.0.*L30\.0 40\.0$/);
  // Everybody's line is one unbroken stroke, up to now and no further.
  const line = wall.tracePath([[2, 40]], { step: 10, y: 40, most: 40, room: 30 }, 90);
  assert.equal(line.match(/M/g).length, 1);
  assert.match(line, /^M0 40\.0L20\.0 40\.0.*L90\.0 40\.0$/);
});

test("the clock is Dubai's: midnights are marked, and now is where the figures end", () => {
  for (const range of ["day", "week", "month"]) {
    const w = staffWindow(range, Date.parse(AT));
    const [from, to] = [w.from, w.to].map((t) => new Date(t).toISOString());
    const marks = wall.clock(range, from, to);
    assert.ok(marks.length >= 5 && marks.every((m) => m.x >= 0 && m.x <= 1), range);
    assert.ok(marks.some((m) => m.midnight));
    const now = wall.nowAt(AT, from, to);
    assert.ok(now > 0.99 && now <= 1, `${range}: ${now}`);
  }
  const w = staffWindow("day", Date.parse(AT));
  const [from, to] = [w.from, w.to].map((t) => new Date(t).toISOString());
  assert.ok(wall.clock("day", from, to).some((m) => m.text === "Thu 24 Dec" || m.text === "Thu, 24 Dec"));
  assert.match(wall.stepTime(from, to, 96, 95), /24 Dec, 18:15 to 18:30/);
});

// ---- the words --------------------------------------------------------------------------------

test("the headline counts what was done, and names who did the most", () => {
  const people = [person({ counts: [reply(5), { kind: "listing", channel: null, n: 7 }] }), person({ employeeId: "n", fullName: "Ned Ali", counts: [reply(3)] }), person({ employeeId: "q", fullName: "Quin" })];
  assert.equal(words.headline({ people, range: "week" }), "2 of 3 people did 15 pieces of work in the last 7 days. Pia Khan did the most: 12.");
  assert.equal(words.headline({ people: [people[1]], range: "day" }), "Ned Ali did 3 pieces of work in the last 24 hours.");
  assert.equal(words.headline({ people: [people[2]], range: "day" }), "Nobody did anything that Nexus can see in the last 24 hours.");
});

test("somebody with no account connected is never called idle", () => {
  assert.equal(words.standing(person({ connected: false }), AT), "No account connected");
  assert.equal(words.standing(person(), AT), "Nothing done in Nexus yet");
  assert.equal(words.standing(person({ lastAt: before(4) }), AT), "At work now");
  assert.equal(words.standing(person({ lastAt: before(180) }), AT), "Last work 3 hours ago");
  const files = ["words.ts", "pulse-wall.tsx", "person-panel.tsx", "accounts-board.tsx"].map((f) => read(`app/deck/staff-activity/${f}`).replace(/\/\*[\s\S]*?\*\//g, ""));
  for (const f of files) assert.doesNotMatch(f, /\b(idle|lazy|inactive)\b/i);
});

test("each piece of work is said plainly", () => {
  const says = (over) => words.actSaid(act(over)).text;
  assert.deepEqual(words.actSaid(act({ detail: "On my way" })), { text: "Replied to Sam on WhatsApp", quote: "On my way" });
  assert.equal(says({ channel: "facebook", contact: null }), "Replied to a customer on Facebook");
  assert.equal(says({ kind: "listing", what: "created", unit: "SFS-1" }), "Added SFS-1 to the board");
  assert.equal(says({ kind: "listing", what: "closed", detail: "let", unit: "SFS-1" }), "Closed SFS-1 as let");
  assert.doesNotMatch(says({ kind: "listing", what: "moved", detail: "S7", unit: "SFS-1" }), /S7/, "the step by its name");
  assert.equal(says({ kind: "portal", what: "on", detail: "bayut,dubizzle", unit: "SFS-1" }), "Advertised SFS-1 on Bayut and dubizzle");
  assert.equal(says({ kind: "portal", what: "off", detail: "bayut", unit: "SFS-1" }), "Took SFS-1 off Bayut");
  assert.equal(says({ kind: "photo", n: 1, unit: "SFS-1" }), "Added 1 photo to SFS-1");
  assert.equal(says({ kind: "connected", what: "whatsapp", detail: "971556493848" }), "Connected WhatsApp, +971 55 649 3848");
  // Every kind there is has its words, its count, and its drawing.
  const kinds = /type StaffActKind =([\s\S]*?);/.exec(read("../../packages/shared/src/staff-activity.ts"))[1].match(/"(\w+)"/g).map((k) => k.slice(1, -1));
  assert.equal(kinds.length, 18);
  for (const kind of kinds) {
    assert.ok(says({ kind }).length > 5, kind);
    assert.doesNotMatch(says({ kind }), /undefined|null/, kind);
    assert.match(words.pieces({ kind, channel: null, n: 1 }), /^1 /);
    assert.doesNotMatch(words.pieces({ kind, channel: null, n: 2 }), /undefined/);
  }
});

test("a shared account is named, and never a person nobody can vouch for", () => {
  assert.equal(words.doer(act({ person: null, channel: "facebook" })), "The Facebook Page");
  assert.equal(words.doer(act({ person: { id: "x", name: "Lee", left: true } })), "Lee (has left)");
});

test("a run of the same work is one line, with every piece of it said", () => {
  const row = (id, minutes, over) => act({ id, at: before(minutes), conversationId: "c", ...over });
  const got = words.gather([row("1", 1, { detail: "newest" }), row("2", 3), row("3", 8), row("4", 9, { conversationId: "d" }), row("5", 10), row("6", 200)]);
  assert.deepEqual(got.map((g) => g.run.map((a) => a.id).join("")), ["123", "4", "5", "6"]);
  assert.deepEqual(words.rowSaid(got[0], true), { text: "replied to Sam on WhatsApp, 3 messages", quote: "newest", steps: null });
  assert.match(words.rowSaid(got[1], false).text, /^Replied/);

  const unit = (id, minutes, over) => row(id, minutes, { kind: "listing", conversationId: null, unitId: "u1", unit: "SFS-1", contact: null, ...over });
  const built = words.gather([unit("1", 1, { kind: "portal", what: "on", detail: "bayut" }), unit("2", 2, { kind: "photo", n: 9 }), unit("3", 3, { what: "created", detail: "S5" }), unit("4", 4, { unitId: "u2", what: "created" })]);
  assert.equal(built.length, 2);
  assert.deepEqual(words.rowSaid(built[0], true), { text: "worked on SFS-1", quote: null, steps: "Added it to the board, added 9 photos to it, advertised it on Bayut." });

  const shut = (id, u, over) => unit(id, Number(id), { unitId: u, unit: `SFS-${u}`, what: "closed", detail: "withdrawn", ...over });
  const closed = words.gather([shut("1", "a"), shut("2", "b"), shut("3", "c"), shut("4", "d", { detail: "let" }), shut("5", "e", { detail: "let", person: { id: "n", name: "Ned", left: false } })]);
  assert.deepEqual(closed.map((g) => g.run.length), [3, 1, 1]);
  assert.deepEqual(words.rowSaid(closed[0], true), { text: "closed 3 listings as withdrawn", quote: null, steps: "SFS-a, SFS-b, SFS-c" });
  // Two people on a shared account cannot be told apart, so their lines are not joined.
  assert.equal(words.gather([row("1", 1, { person: null }), row("2", 2, { person: null })]).length, 2);
});

test("the newest page is laid over what is open: nothing twice, nothing lost, no hole", () => {
  const list = (...ids) => ids.map((id) => act({ id }));
  const ids = (l) => l.map((a) => a.id).join("");
  assert.equal(ids(words.joinActs(list("a", "b"), null)), "ab");
  assert.equal(ids(words.joinActs(list("n", "a", "b"), list("a", "b", "c", "d"))), "nabcd");
  assert.equal(ids(words.joinActs(list("x", "y"), list("a", "b"))), "xy", "too much happened in between: begin again");
});

test("a line opens the chat or the listing it was about, in its own business", () => {
  assert.equal(doorOf(act({ conversationId: "c1" })).href, "/inbox?business=sfs-international&conversation=c1");
  assert.equal(doorOf(act({ unitId: "u1" })).href, "/deck/workflow?business=sfs-international&card=u1");
  assert.equal(doorOf(act()), null);
});

test("a day begins at midnight in Dubai", () => {
  assert.equal(words.dayKey("2026-12-23T20:30:00.000Z"), "2026-12-24");
  assert.equal(words.dayName(AT, AT), "Today");
  assert.equal(words.dayName("2026-12-23T19:00:00.000Z", AT), "Yesterday");
  assert.equal(words.dayKey(words.endOfDay("2026-12-20")), "2026-12-20");
});

// ---- the accounts -----------------------------------------------------------------------------

test("an account is judged by what really went through it", () => {
  const word = (over) => words.accountState(account(over)).word;
  assert.equal(word(), "Working");
  assert.equal(word({ problem: "The key ran out." }), "Connect again");
  assert.equal(word({ cannotStart: "No card." }), "Card needed");
  assert.equal(word({ provider: "imap", problem: "The mailbox did not answer. Nexus tries again every 15 minutes." }), "Not answering");
  assert.equal(word({ outWeek: 0, inWeek: 36 }), "No replies seen");
  assert.equal(word({ outWeek: 0, inWeek: 3 }), "Working", "three messages say nothing yet");
  assert.match(words.accountState(account({ outWeek: 0, inWeek: 36 })).why, /WhatsApp for Windows/);
  const sorted = [account({ id: "ok" }), account({ id: "bad", problem: "x" }), account({ id: "card", cannotStart: "y" })].sort(words.BY_NEED);
  assert.deepEqual(sorted.map((a) => a.id), ["bad", "card", "ok"]);
});

test("how far back its chats go is said, and drawn over the 180 days WhatsApp gives", () => {
  assert.deepEqual(words.historySaid(account()), { text: "Messages go back to 25 Sept 2026. The rest of the chats from before it was connected are not in Nexus.", missing: true });
  assert.deepEqual(words.historySaid(account({ oldestAt: account().connectedAt })), { text: "Chats from before this number was connected are not in Nexus.", missing: true });
  assert.match(words.historySaid(account({ provider: "imap", broughtIn: { messages: 12, oldest: "2026-07-01T00:00:00.000Z", done: true } })).text, /^12 old emails, back to 1 Jul 2026\.$/);
  const r = words.reach(account(), AT);
  assert.ok(Math.abs(r.from - 0.5) < 0.001 && r.connected > r.from && r.connected < 1);
  assert.equal(words.reach(account({ oldestAt: null }), AT).from, null);
  assert.equal(words.reach(account({ oldestAt: before(1440 * 400) }), AT).from, 0);
});

// ---- the tab ------------------------------------------------------------------------------------

const NOW = { at: AT, staff: 12, active: 3, pieces: 59, beats: Array.from({ length: 24 }, (_, i) => (i > 11 && i < 20 ? i : 0)), readAt: 1 };
const tab = (props) => renderToStaticMarkup(createElement(StaffTabView, { slug: "sfs-international", now: NOW, here: false, ...props }));

test("the tab says how many people did something, in the picked business's light", () => {
  const html = tab();
  assert.match(html, /<a [^>]*href="\/deck\/staff-activity\?business=sfs-international"/);
  assert.match(html, /Staff<span class="aitab-long"> activity<\/span>/);
  assert.match(html, /3 active/);
  assert.match(html, /title="SFS International: 3 of 12 people did 59 pieces of work in the last 24 hours"/);
  assert.match(html, /--light:#EBC07A/);
  const all = tab({ slug: null });
  assert.match(all, /href="\/deck\/staff-activity"/);
  assert.match(all, /title="All businesses: /);
});

test("before the figure is known the tab says only its name, over a flat line", () => {
  const html = tab({ now: null });
  assert.doesNotMatch(html.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " "), /\d/);
  assert.match(html, /class="trace" d="M0 25\.0L44\.0 25\.0"/);
  assert.deepEqual(staffWords({ active: 0 }), { tone: "quiet", text: "0 active" });
  assert.equal(staffTitle({ ...NOW, staff: 0 }), "No staff in Nexus yet");
});

let heard;
beforeEach(() => {
  heard = [];
  const kept = new Map();
  const target = new EventTarget();
  globalThis.window = Object.assign(target, { sessionStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, String(v)) } });
  target.addEventListener(STAFF_EVENT, (e) => heard.push(e.detail));
});
test("each business keeps its own figure, and only a real one is read back", () => {
  staffFigures.keep("abr", { ...NOW, active: 1 });
  staffFigures.keep(EVERY_BUSINESS, NOW);
  assert.equal(staffFigures.stored("abr").active, 1);
  assert.equal(staffFigures.stored(EVERY_BUSINESS).active, 3);
  staffFigures.drop("abr");
  assert.equal(staffFigures.stored("abr"), null);
  assert.deepEqual(heard, ["abr", "*", "abr"]);
  for (const over of [{ beats: [1] }, { active: "3" }, { beats: Array(24).fill(null) }]) assert.deepEqual(staffFigures.read(JSON.stringify({ abr: { ...NOW, ...over } })), {});
});

// ---- how it looks -------------------------------------------------------------------------------

test("nothing moves for a person who asked for less motion, and no letter is under 13 px", () => {
  const css = read("app/deck/staff-activity/staff-activity.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const calm = css.split("@media (prefers-reduced-motion: no-preference)")[0];
  assert.doesNotMatch(calm, /\banimation(-name)?\s*:|\btransition\s*:/);
  const sizes = [...css.matchAll(/font(?:-size)?:[^;]*?(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
  assert.ok(sizes.length > 20 && Math.min(...sizes) >= 13, String(Math.min(...sizes)));
});

test("neither header page asks for figures unless the admin account is open", () => {
  for (const page of ["staff-activity", "ai-team"]) {
    const source = readFileSync(new URL(`../app/deck/${page}/page.tsx`, import.meta.url), "utf8");
    assert.match(source, /if \(!ready \|\| !isOperator\) return;/, page);
    assert.match(source, /ready && !isOperator \? \(?\s*<AdminOnly \/>/, page);
    assert.match(source, /const shown = isOperator && /, page);
  }
});
