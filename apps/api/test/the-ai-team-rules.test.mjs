/**
 * The AI team page's rules (24 Dec 2026). The owner: one AI page for each
 * business, "showing each ai agentic agent showing their own work", good enough
 * for his boss. So the page must never claim work that did not happen, never
 * mix two businesses, and always say why an agent is quiet.
 * Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md
 *
 * Pure: no database.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { buildAiTeam, checkProblem, modelName, AI_TEAM_DAYS } from "@nexus/shared";

const NOW = "2026-12-24T12:00:00.000Z"; // 16:00 in Dubai
const ago = (minutes) => new Date(Date.parse(NOW) - minutes * 60_000).toISOString();
const beat = (minutes, errorMinutes = null) => ({ lastFinishedAt: ago(minutes), lastErrorAt: errorMinutes === null ? null : ago(errorMinutes) });
const work = (recent, all, lastMinutes, byDay = {}) => ({ recent, all, lastAt: lastMinutes === null ? null : ago(lastMinutes), byDay });

/** A business with everything running and nothing done yet. */
const counts = (o = {}) => ({
  slug: "juris-prime",
  name: "Juris Prime",
  now: NOW,
  line: false,
  chatOn: true,
  chatModel: "claude-sonnet-5",
  deskMode: "watch",
  openFiles: 0,
  handed: 0,
  autoAssign: false,
  work: {},
  latest: {},
  beats: {
    operators: beat(4),
    "knowledge-reindex": beat(90),
    "procedure-inference": beat(600),
    "forecast-cycle": beat(700),
    "hq-checks": beat(600),
    "juris-ai-desk": beat(7),
    "desk-followups": beat(40),
    "bayut-sync": beat(1),
  },
  judged: { low: 8, medium: 0, high: 0, personal: 0, missed: 0 },
  notes: 1,
  rules: { on: 0, waiting: 0 },
  knowledge: { pages: 17, passages: 95, failing: 0, lastCheckedAt: ago(90) },
  priorities: { urgent: 0, high: 1, normal: 9, low: 4 },
  alerts: { open: 0, urgent: 0, solved: 0, kinds: [] },
  checks: [],
  forecast: { next: null, scored: 0, inRange: 0 },
  portals: [],
  bayutKey: "none",
  ...o,
});
/** One website check, as the read brings it. */
const check = (kind, ok, o = {}) => ({ kind, ok, ranAt: ago(600), ms: null, until: null, score: null, problem: ok === false ? "Something is wrong" : null, ...o });
const team = (o) => buildAiTeam(counts(o));
const agent = (t, key) => t.agents.find((a) => a.key === key);
const keys = (t) => t.agents.map((a) => a.key);

test("each business has its own agents, and only its own", () => {
  const juris = keys(team());
  assert.ok(["desk", "reader", "followups"].every((k) => juris.includes(k)), "Juris Prime has the desk agents");
  assert.ok(!juris.includes("bayut") && !juris.includes("lister"), "and no property agent");

  const sfs = keys(team({ slug: "sfs-international", name: "SFS International", autoAssign: true }));
  assert.ok(["bayut", "lister", "assigner"].every((k) => sfs.includes(k)), "SFS has the property agents");
  assert.ok(!["desk", "reader", "followups"].some((k) => sfs.includes(k)), "and no desk agent");

  // ABR has a desk, but not the JurisPrime family's AI on it.
  const abr = keys(team({ slug: "abr", name: "ABR Advocates" }));
  assert.ok(!["desk", "reader", "followups", "bayut", "lister", "assigner"].some((k) => abr.includes(k)));

  for (const t of [juris, sfs, abr]) assert.equal(new Set(t).size, t.length, "no agent twice");
});

test("every crew has somebody in every business, and every agent says what it does and never does", () => {
  for (const slug of ["zipicka", "juris-prime", "juris-prime-legal", "sfs-international", "abr"]) {
    const t = team({ slug });
    for (const crew of ["customers", "work", "watch", "staff"]) {
      assert.ok(t.agents.some((a) => a.crew === crew), `${slug} has nobody in ${crew}`);
    }
    for (const a of t.agents) {
      assert.ok(a.role.endsWith(".") && a.never.startsWith("Never") && a.why.endsWith("."), `${a.key}: ${a.role} / ${a.never} / ${a.why}`);
      assert.ok(["ai", "auto"].includes(a.kind));
      assert.equal(a.kind === "ai", a.model !== null, `${a.key}: only a model-run agent names a model`);
    }
  }
});

test("the chat sharer stays on the page of a business where it has worked, even switched off", () => {
  assert.ok(!keys(team({ slug: "zipicka" })).includes("assigner"));
  const t = team({ slug: "zipicka", work: { assigner: work(1, 12, 9000) } });
  assert.equal(agent(t, "assigner").state, "off");
});

test("with no WhatsApp line the chat agent waits, and says so; it is never shown as working", () => {
  const t = team({ work: { chat: work(0, 8, 160_000) } });
  const chat = agent(t, "chat");
  assert.equal(chat.state, "waiting");
  assert.match(chat.why, /WhatsApp/);
  assert.equal(chat.recent, 0);
  assert.equal(chat.all, 8);
});

test("the agents that only start with a customer's message all wait for the same one thing", () => {
  const t = team();
  assert.equal(t.wake.need, "line");
  assert.deepEqual([...t.wake.agents].sort(), ["Chat agent", "Document reader", "Memory keeper", "Rule learner", "Safety checker"]);
  assert.match(t.wake.text, /Juris Prime/);

  const on = team({ line: true });
  assert.equal(on.wake, null, "a line that works leaves nothing to ask for");
  assert.equal(agent(on, "chat").state, "ready");
});

test("work in the last 24 hours reads as working, whatever else is true", () => {
  const t = team({ work: { chat: work(3, 11, 120, { "2026-12-24": 3 }) } });
  assert.equal(agent(t, "chat").state, "working");
  assert.equal(team({ work: { chat: work(3, 11, 24 * 60 + 1) }, line: true }).agents.find((a) => a.key === "chat").state, "ready");
});

test("a watcher on time is working even when it finds nothing; one that has stopped is in trouble", () => {
  assert.equal(agent(team(), "watchtower").state, "working");
  assert.match(agent(team(), "watchtower").why, /All clear/);
  const stopped = team({ beats: { ...counts().beats, operators: beat(60 * 5) } });
  assert.equal(agent(stopped, "watchtower").state, "trouble");
  assert.match(agent(stopped, "watchtower").why, /5 hours/);
});

test("a watcher that has never run says so and is not called broken or working", () => {
  const t = team({ beats: {} });
  for (const key of ["watchtower", "knowledge"]) assert.equal(agent(t, key).state, "waiting", key);
});

test("the desk manager: off, on watch with an empty desk, and at work", () => {
  assert.equal(agent(team({ deskMode: "off" }), "desk").state, "off");
  assert.equal(agent(team({ deskMode: "off" }), "reader").state, "off");
  const watch = agent(team(), "desk");
  assert.equal(watch.state, "ready");
  assert.match(watch.why, /no client files/i);
  const busy = agent(team({ deskMode: "act", openFiles: 4, work: { desk: work(9, 9, 30) } }), "desk");
  assert.equal(busy.state, "working");
  assert.match(busy.facts.find((f) => f.label === "Mode").value, /Act/);
});

test("on watch, the desk manager's work is called what it was: decisions, with nothing changed", () => {
  const t = team({ openFiles: 2, work: { desk: work(5, 5, 30) } });
  assert.match(agent(t, "desk").why, /changes nothing|nothing was changed/i);
});

test("a quote the send rules held back is never told as sent, and a model that gave no answer is not a decision", () => {
  const t = team({
    deskMode: "act", openFiles: 2,
    latest: { desk: [{ at: ago(30), code: "held", detail: "send_quote" }, { at: ago(90), code: "unreached", detail: "wait" }, { at: ago(95), code: "done", detail: "send_quote" }] },
    work: { desk: work(2, 2, 30) },
  });
  const [held, unreached, sent] = agent(t, "desk").latest.map((m) => m.text);
  assert.match(held, /not sent/i);
  assert.match(held, /person/);
  assert.match(unreached, /no answer/i);
  assert.equal(sent, "Sent a quote.");

  const down = (minutes) => agent(team({ openFiles: 2, latest: { desk: [{ at: ago(minutes), code: "unreached", detail: "wait" }] }, work: { desk: work(4, 4, 200) } }), "desk");
  assert.equal(down(10).state, "trouble", "its last try got nowhere");
  assert.match(down(10).why, /10 minutes ago/);
  assert.notEqual(down(3 * 24 * 60).state, "trouble", "a failure of three days ago says nothing about now");
});

test("the safety checker owns up to a reply it could not check", () => {
  const t = team({ line: true, judged: { low: 8, medium: 0, high: 0, personal: 0, missed: 2 }, work: { judge: work(8, 8, 100) } });
  const j = agent(t, "judge");
  assert.equal(j.state, "trouble");
  assert.match(j.why, /2 AI replies/);
});

test("the website guard counts what passed and never hides a check that could not run", () => {
  const checks = [check("http", true, { ms: 415 }), check("tls", true, { until: "2027-02-06" }), check("speed", null)];
  const g = agent(team({ checks, work: { guard: work(210, 400, 600) } }), "guard");
  assert.equal(g.state, "working");
  assert.match(g.why, /2 of 3/);
  assert.ok(g.facts.some((f) => /speed/i.test(f.label) && /could not/i.test(f.value)));
  assert.ok(g.facts.some((f) => /certificate/i.test(f.label) && /6 Feb 2027/.test(f.value)));

  const down = agent(team({ checks: [check("http", false, { problem: "Site is down" })], work: { guard: work(1, 1, 600) } }), "guard");
  assert.match(down.why, /website/i);
  assert.equal(down.state, "working", "the guard did its job: it is the website that failed");
});

test("a website check passes only when Business HQ has no warning about it, and a failed one says what is wrong", () => {
  const now = new Date(NOW);
  const state = (data, ok = true) => ({ ok, data, error: null, ranAt: ago(600) });
  const fine = { title: "Attestation in Dubai", metaDescription: "Fast attestation", sitemapOk: true, robotsBlocksAll: false, noindex: false, h1Count: 1 };
  assert.equal(checkProblem("seo", state(fine), now), null, "a missing extra (structured data) is a notice, not a failure");
  assert.match(checkProblem("seo", state({ ...fine, noindex: true }), now), /not to index/);
  assert.match(checkProblem("seo", state({ ...fine, robotsBlocksAll: true }), now), /blocks search engines/);
  assert.match(checkProblem("speed", state({ mobile: 31, desktop: 90 }), now), /31/);
  assert.equal(checkProblem("speed", state({ mobile: 64, desktop: 90 }), now), null);
  assert.match(checkProblem("tls", state({ validTo: "2026-12-29T00:00:00.000Z" }), now), /expires in 5 days/);
  assert.match(checkProblem("rdap", state({ expiresAt: "2026-12-20T00:00:00.000Z" }), now), /expired/);
  assert.equal(checkProblem("http", state({}, false), now), "Site is down");
  assert.equal(checkProblem("speed", state({}, null), now), null, "a check that could not run has no verdict");

  const g = agent(team({ checks: [check("http", true, { ms: 415 }), check("seo", false, { problem: "The homepage tells Google not to index it" }), check("speed", true, { score: 78 })] }), "guard");
  assert.match(g.why, /2 of 3/);
  assert.ok(g.facts.some((f) => /google/i.test(f.label) && f.value === "The homepage tells Google not to index it"));
  assert.ok(g.facts.some((f) => /speed/i.test(f.label) && /78/.test(f.value)));
});

test("the website guard says when it checked, never 'this morning', and owns up to days it missed", () => {
  const checks = (minutes) => [check("http", true, { ranAt: ago(minutes) }), check("tls", true, { ranAt: ago(minutes) })];
  const g = agent(team({ checks: checks(21 * 60) }), "guard");
  assert.match(g.why, /21 hours ago/);
  assert.doesNotMatch(g.why, /morning/);
  const missed = agent(team({ checks: checks(3 * 24 * 60) }), "guard");
  assert.equal(missed.state, "trouble", "the job runs on time, and has not reached this website for three days");
  assert.match(missed.why, /3 days/);
});

test("the forecaster waits for enough history rather than guessing", () => {
  const f = agent(team(), "forecaster");
  assert.equal(f.state, "waiting");
  assert.match(f.why, /42 days/, "28 to see each weekday four times, and 14 more to test itself on");
  const g = agent(
    team({ work: { forecaster: work(90, 492, 700) }, forecast: { next: { day: "2026-12-25", predicted: 6.4, low: 2, high: 11 }, scored: 100, inRange: 91 } }),
    "forecaster"
  );
  assert.equal(g.state, "working");
  assert.match(g.why, /6/);
  assert.ok(g.facts.some((x) => /91%/.test(x.value)));
  // It forecast once and has too few chats now: it must not promise one tonight.
  const stopped = agent(team({ work: { forecaster: work(20, 492, 9000) }, forecast: { next: null, scored: 100, inRange: 91 } }), "forecaster");
  assert.equal(stopped.state, "waiting");
  assert.doesNotMatch(stopped.why, /tonight/);
});

test("staff helpers are ready, and their uses are counted from the first day of the page", () => {
  const t = team({ work: { replies: work(0, 0, null) } });
  const r = agent(t, "replies");
  assert.equal(r.state, "ready");
  assert.equal(r.recent, 0);
  assert.ok(r.facts.some((f) => /counted/i.test(f.label)));
  // The table is not there yet (code before migration): say so, never a zero that means "unknown".
  assert.equal(agent(team({ work: { replies: null } }), "replies").recent, null);
});

test("the daily bars are thirty Dubai days, oldest first, ending today", () => {
  const t = team({ work: { scorer: work(5, 20, 200, { "2026-12-24": 2, "2026-11-25": 3, "2026-11-24": 9 }) } });
  const { days } = agent(t, "scorer");
  assert.equal(AI_TEAM_DAYS, 30);
  assert.equal(days.length, 30);
  assert.equal(days.at(-1), 2);
  assert.equal(days[0], 3, "25 November is the oldest of the thirty; the day before it is left out");
  // Just after midnight in Dubai the last bar is the new day.
  const late = buildAiTeam(counts({ now: "2026-12-24T20:30:00.000Z", work: { scorer: work(1, 1, 0, { "2026-12-25": 1 }) } }));
  assert.equal(agent(late, "scorer").days.at(-1), 1);
});

test("an agent that keeps only its latest state has no daily bars to show", () => {
  assert.equal(agent(team(), "knowledge").days, null);
  assert.equal(agent(team(), "memory").days, null);
});

test("the figures at the top add up from the agents under them", () => {
  const t = team({
    handed: 2,
    alerts: { open: 39, urgent: 3, solved: 1, kinds: [{ kind: "customer-waiting", n: 37 }, { kind: "broken-knowledge", n: 2 }] },
    work: { scorer: work(14, 81, 14_000), guard: work(210, 500, 600), watchtower: work(14, 40, 300) },
  });
  assert.equal(t.totals.agents, t.agents.length);
  assert.equal(t.totals.working, t.agents.filter((a) => a.state === "working").length);
  assert.equal(t.totals.recent, t.agents.reduce((n, a) => n + (a.recent ?? 0), 0));
  assert.equal(t.totals.needsPerson, 41, "open alerts and the desk manager's hand-offs");
  assert.ok(agent(t, "watchtower").facts.some((f) => f.label === "Customers waiting" && f.value === "37"));
});

test("the feed is one line per piece of work, newest first, in plain words with nobody's name", () => {
  const t = team({
    latest: {
      scorer: [
        { at: ago(500), code: "high", detail: "purchase_intent" },
        { at: ago(900), code: "low", detail: "inbound_pitch" },
      ],
      watchtower: [{ at: ago(300), code: "found", detail: "customer-waiting" }],
      desk: [{ at: ago(100), code: "watched", detail: "send_quote" }],
      guard: [{ at: ago(600), code: "morning", detail: "6 of 7" }],
    },
  });
  assert.deepEqual(t.feed.map((f) => f.agent), ["desk", "watchtower", "scorer", "guard", "scorer"]);
  assert.equal(t.feed[0].text, "Would have sent a quote. On watch, so nothing was sent.");
  assert.equal(t.feed[1].text, "Found a customer waiting for a reply.");
  assert.equal(t.feed[2].text, "Scored a message: high, wants to buy.");
  assert.equal(t.feed[3].text, "Checked the website: 6 of 7 checks passed.");
  assert.equal(t.feed[4].text, "Scored a message: low, a sales pitch.");
  assert.equal(agent(t, "scorer").latest.length, 2);
});

test("a code nobody has written words for still reads as a sentence, never as code", () => {
  const t = team({
    latest: { watchtower: [{ at: ago(1), code: "found", detail: "some-new-check" }], scorer: [{ at: ago(2), code: "normal", detail: "new_kind" }] },
    alerts: { open: 1, urgent: 0, solved: 0, kinds: [{ kind: "some-new-check", n: 1 }] },
  });
  for (const f of t.feed) assert.doesNotMatch(f.text, /[-_]\w|undefined|null/);
  for (const f of agent(t, "watchtower").facts) assert.doesNotMatch(f.label, /-\w+-/);
});

test("the headline is a true sentence about today", () => {
  const t = team();
  const working = t.totals.working;
  assert.match(t.headline, new RegExp(`^${working} of ${t.agents.length} agents worked in the last 24 hours`));
  assert.match(t.headline, /5 are waiting for a WhatsApp line/);
  assert.doesNotMatch(team({ line: true }).headline, /waiting for a WhatsApp line/);
});

test("model names are written the way people say them", () => {
  assert.equal(modelName("claude-sonnet-5"), "Claude Sonnet 5");
  assert.equal(modelName("claude-haiku-4-5"), "Claude Haiku 4.5");
  assert.equal(modelName("claude-haiku-4-5-20251001"), "Claude Haiku 4.5");
  assert.equal(modelName("claude-opus-5-5"), "Claude Opus 5.5");
  assert.equal(modelName("gemini-embedding-001"), "Gemini Embedding");
  assert.equal(modelName("something-else"), "something-else");
});

test("Bayut sync: listings live, those refused, and a stopped sync is trouble", () => {
  const sfs = (o = {}) => team({ slug: "sfs-international", name: "SFS International", bayutKey: "working", portals: [{ portal: "bayut", live: 75, refused: 5 }, { portal: "dubizzle", live: 75, refused: 2 }], ...o });
  const b = agent(sfs({ work: { bayut: work(48, 48, 300) } }), "bayut");
  assert.equal(b.state, "working");
  assert.match(b.why, /75/);
  assert.ok(b.facts.some((f) => /refused/i.test(f.label) && f.value === "7"));
  assert.equal(agent(sfs({ beats: { ...counts().beats, "bayut-sync": beat(120) } }), "bayut").state, "trouble");
});

test("Bayut sync answers for this business's own key: the job running for others is not work here", () => {
  const key = (bayutKey) => agent(team({ slug: "sfs-international", name: "SFS International", bayutKey, portals: [{ portal: "bayut", live: 75, refused: 0 }] }), "bayut");
  assert.equal(key("working").state, "working");
  assert.deepEqual([key("refused").state, key("unreachable").state], ["trouble", "trouble"]);
  assert.match(key("refused").why, /refused the key/);
  assert.match(key("unreachable").why, /could not reach/i);
  assert.equal(key("account-off").state, "trouble");
  assert.match(key("account-off").why, /switched off the company's account/);
  assert.doesNotMatch(key("account-off").why, /key|new one/, "a new key would not help");
  assert.deepEqual([key("none").state, key("unchecked").state], ["waiting", "waiting"]);
  for (const k of ["refused", "unreachable", "none", "unchecked"]) assert.doesNotMatch(key(k).why, /It checked/, k);
});

test("the knowledge reader answers for its own pages, not for the job that serves every business", () => {
  const reader = (lastCheckedAt) => agent(team({ knowledge: { pages: 17, passages: 95, failing: 0, lastCheckedAt }, beats: { ...counts().beats, "knowledge-reindex": beat(5) } }), "knowledge");
  assert.match(reader(ago(20 * 60)).why, /20 hours ago/);
  assert.equal(reader(ago(20 * 60)).state, "working");
  assert.equal(reader(ago(30 * 60)).state, "ready", "no page of this business was read in the last 24 hours");
  assert.equal(reader(ago(5 * 24 * 60)).state, "trouble", "every page is due once a day");
  assert.equal(reader(null).state, "waiting");
});

test("a quiet agent never claims to know why it is quiet when the figures do not say", () => {
  // Nobody may be on shift; a quiet file may already have been chased once.
  assert.doesNotMatch(agent(team({ slug: "sfs-international", autoAssign: true }), "assigner").why, /no chat is waiting/i);
  assert.doesNotMatch(agent(team({ openFiles: 3 }), "followups").why, /no file has gone quiet/i);
});

test("each agent has a picture of its own kind of work, drawn from the same figures", () => {
  const t = buildAiTeam(counts({
    slug: "sfs-international", line: true, deskMode: "off",
    judged: { low: 11, medium: 2, high: 0, personal: 2 },
    priorities: { urgent: 3, high: 29, normal: 8, low: 1833 },
    alerts: { open: 262, urgent: 4, solved: 21, kinds: [{ kind: "customer-waiting", n: 170 }, { kind: "handover-abandoned", n: 90 }, { kind: "thin-knowledge", n: 1 }, { kind: "reengagement-candidate", n: 1 }] },
    checks: [
      { kind: "http", ok: true, ranAt: ago(600), ms: 353, until: null },
      { kind: "speed", ok: null, ranAt: ago(600), ms: null, until: null },
      { kind: "tls", ok: false, ranAt: ago(600), ms: null, until: null },
    ],
    forecast: { next: { day: "2026-12-25", predicted: 12.2, low: 3.1, high: 21.8 }, scored: 513, inRange: 298 },
    portals: [{ portal: "bayut", live: 75, refused: 7 }, { portal: "dubizzle", live: 75, refused: 7 }],
    work: { ...counts().work, judge: work(0, 13, null), scorer: work(1873, 2859, 21), bayut: work(48, 48, 900), forecaster: work(180, 540, 700) },
  }));
  const picture = (key) => t.agents.find((a) => a.key === key).picture;
  assert.deepEqual(picture("judge"), { kind: "split", label: "Every check since it began", parts: [{ label: "Safe", n: 11, tone: "good" }, { label: "Medium risk", n: 2, tone: "warn" }, { label: "High risk", n: 0, tone: "bad" }] });
  assert.deepEqual(picture("scorer"), { kind: "split", label: "The last 30 days, by urgency", parts: [{ label: "Urgent", n: 3 }, { label: "High", n: 29 }, { label: "Normal", n: 8 }, { label: "Low", n: 1833 }] });
  assert.deepEqual(picture("watchtower"), { kind: "list", label: "Open now", rows: [{ label: "Customers waiting", n: 170 }, { label: "Handovers nobody took", n: 90 }, { label: "Everything else", n: 2 }] });
  assert.deepEqual(picture("guard"), { kind: "checks", rows: [{ label: "Website is up", ok: true }, { label: "Page speed", ok: null }, { label: "Safe-site certificate", ok: false }] });
  assert.deepEqual(picture("forecaster"), { kind: "range", label: "Chats expected on 25 Dec 2026", low: 3, high: 22, expected: 12 });
  assert.deepEqual(picture("bayut"), { kind: "list", label: "On the portals now", rows: [{ label: "Live on Bayut", n: 75 }, { label: "Live on dubizzle", n: 75 }, { label: "Refused by the portals", n: 14 }] });
  assert.equal(picture("chat"), null, "its thirty days of bars are its picture");
});

test("nothing to draw is no picture, never an empty chart", () => {
  const t = buildAiTeam(counts({ judged: { low: 0, medium: 0, high: 0, personal: 0 }, priorities: { urgent: 0, high: 0, normal: 0, low: 0 } }));
  const picture = (key) => t.agents.find((a) => a.key === key).picture;
  for (const key of ["judge", "scorer", "watchtower", "guard", "forecaster"]) assert.equal(picture(key), null, key);
  assert.deepEqual(picture("desk"), { kind: "mode", modes: ["Off", "Watch", "Act"], on: 1 });
});
