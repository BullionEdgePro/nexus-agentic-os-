/**
 * The SFS workflow audit in Cream (2 Nov 2026): the boss's two lanes drawn
 * live from the business's own data — a card per step in its status's colour,
 * arrows that keep the branches, and a window per step with the full evidence,
 * what Nexus does and does not do, and the screen that holds the detail.
 * Spec: docs/superpowers/specs/2026-11-02-sfs-audit-design.md §4
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

import { REAL_ESTATE_WORKFLOW } from "@nexus/shared";
import { stepFigures } from "@/lib/workflow/step-figures";
import { WorkflowLanes } from "@/app/deck/workflow/lanes";
import { StepWindow } from "@/app/deck/workflow/step-window";
import { AuditTiles, AuditCharts } from "@/app/deck/workflow/audit-charts";
import { Funnel } from "@/app/deck/workflow/funnel";
import { ComplianceTable } from "@/app/deck/workflow/compliance";
import { NoWorkflow } from "@/app/deck/workflow/empty";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const render = (Component, props) => renderToStaticMarkup(createElement(Component, props));

const byId = (id) => REAL_ESTATE_WORKFLOW.steps.find((step) => step.id === id);

/**
 * An audit for "SFS International": 3 new leads, 1 won, a 5-minute median
 * reply, every other count 2. `overrides` merges into period, evidence and
 * series; `replyMedian` and `bySource` are shortcuts for those two lists.
 */
function sample(overrides = {}) {
  const days = ["2026-11-01", "2026-11-02"];
  const base = {
    business: { slug: "sfs-international", name: "SFS International", timezone: "Asia/Dubai" },
    period: { days: 30, from: "2026-10-04", today: "2026-11-02", bucket: "day" },
    evidence: {
      contacts: { total: 2, added: 2, withSource: 2, optedOut: 2, notACustomer: 2, emailOptedOut: 2 },
      outreach: { sent: 2, delivered: 2, failed: 2 },
      calls: { answered: 2, noAnswer: 2, voicemail: 2, busy: 2, failed: 2 },
      reengagement: { sent: 2, replied: 2, optedOut: 2, inCooldown: 2 },
      leads: { total: 3, pitches: 2, byChannel: { whatsapp: 2 }, bySource: [{ source: "Bayut", count: 2 }] },
      qualifier: { scored: 2, hot: 2 },
      replies: { medianMs: 300000, byAi: 2, byPerson: 2, unanswered: 2 },
      viewings: { booked: 2, held: 2, noShow: 2, cancelled: 2 },
      won: 1,
      followUps: { created: 2, done: 2, openNow: 2, overdueNow: 2 },
      board: { S8: 2 },
      permits: { advertised: 3, expired: 1 },
    },
    series: {
      leads: days.map((bucket) => ({ bucket, count: 2 })),
      replyMedian: days.map((bucket) => ({ bucket, medianMs: 300000 })),
      quality: days.map((bucket) => ({ bucket, scored: 2, hot: 2 })),
      viewings: days.map((bucket) => ({ bucket, booked: 2, held: 2, noShow: 2, cancelled: 2 })),
    },
    funnel: { leads: 3, scored: 2, hot: 2, booked: 2, held: 2, won: 1 },
  };
  const evidence = { ...base.evidence, ...overrides.evidence };
  if (overrides.bySource) evidence.leads = { ...evidence.leads, bySource: overrides.bySource };
  const series = { ...base.series, ...overrides.series };
  if (overrides.replyMedian) series.replyMedian = overrides.replyMedian;
  return { ...base, period: { ...base.period, ...overrides.period }, evidence, series };
}

test("each step is a card in its status's colour, with the boss's words", () => {
  const html = render(WorkflowLanes, { workflow: REAL_ESTATE_WORKFLOW, evidence: sample().evidence, onOpen() {} });
  assert.equal((html.match(/data-step="/g) ?? []).length, 20);
  assert.match(html, /aria-label="INBOUND New lead: Working\. Open the step\."/);
  // Compliance is on the board since 3 Nov 2026; the daily report is the one step still outside Nexus.
  assert.match(html, /aria-label="GATE Compliance: Working\. Open the step\."/);
  assert.match(html, /aria-label="OUTPUT Daily AI report: Not tracked in Nexus yet\. Open the step\."/);
  assert.match(html, /aria-label="AGENT 05 AI qualifier: Partly\. Open the step\."/);
  assert.match(html, /Form A \+ Trakheesi permit/);
  // The tag is on the card, as on the boss's canvas, and the branches keep their words.
  assert.match(html, /class="kit-card-eyebrow"[^>]*>GATE</);
  assert.match(html, />not now</);
  assert.match(html, />cold</);
  // React writes the spec's apostrophe as &#x27; in markup.
  assert.match(html, /Won \(labelled\) in this period: 1 — rent or sale isn&#x27;t recorded/);
  // A built step with nothing in the period is idle: paper with a forest outline, not green.
  const quiet = render(WorkflowLanes, {
    workflow: REAL_ESTATE_WORKFLOW,
    evidence: sample({ evidence: { reengagement: { sent: 0, replied: 0, optedOut: 0, inCooldown: 0 } } }).evidence,
    onOpen() {},
  });
  assert.match(quiet, /class="kit-card tone-paper wf-card wf-idle"[^>]*aria-label="QUEUE Nurture: Idle\. Open the step\."/);
  assert.match(html, /class="kit-card tone-forest wf-card"[^>]*aria-label="QUEUE Nurture: Working\. Open the step\."/);
  assert.match(html, /class="kit-card tone-paper wf-card wf-untracked"[^>]*aria-label="OUTPUT Daily AI report/);
});

test("a not-tracked step shows no figures; a partly step says what is missing", () => {
  assert.deepEqual(stepFigures("D10", sample().evidence), []);
  // A step the board fills shows how many cards moved into it in the period.
  assert.deepEqual(stepFigures("S8", sample().evidence), [{ label: "Moved in on the board", value: "2" }]);
  assert.deepEqual(stepFigures("D9", sample().evidence).at(-1), { label: "Deals moved in on the board", value: "0" });
  assert.deepEqual(stepFigures("D1", sample().evidence)[0], { label: "New leads", value: "3" });
  const html = render(StepWindow, { step: byId("D2"), evidence: sample().evidence, origin: null, onClose() {} });
  assert.match(html, /budget, timeline and finance are not captured/i);
  assert.match(html, /href="\/deck\/customers"/);
  assert.match(render(StepWindow, { step: byId("S4"), evidence: sample().evidence, origin: null, onClose() {} }), /No screen yet/);
  // A not-tracked step's window says what tracking it would need, and shows no figures.
  const report = render(StepWindow, { step: byId("D10"), evidence: sample().evidence, origin: null, onClose() {} });
  assert.match(report, /A daily summary sent to the owner/);
  assert.doesNotMatch(report, /<dl/);
});

test("connectors draw in and the pulse runs only when motion is welcome", () => {
  const css = read("app/deck/workflow/workflow.css");
  const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: no-preference)"));
  assert.match(motion, /\.wf-arrow/);
  assert.match(motion, /\.wf-pulse/);
  // A pulse rides only a path that leaves a Working card for a step Nexus tracks.
  const html = render(WorkflowLanes, { workflow: REAL_ESTATE_WORKFLOW, evidence: sample().evidence, onOpen() {} });
  // New lead → AI qualifier; and since the board (3 Nov 2026) Viewing → Offer &
  // negotiation and Compliance → Listing & ads, whose next steps are now tracked.
  assert.equal((html.match(/class="wf-pulse"/g) ?? []).length, 3);
});

// ---- Task 6: tiles, charts, funnel and compliance -------------------------------------------

test("six tiles in the spec's words, from the period's own figures", () => {
  const html = render(AuditTiles, { audit: sample() });
  for (const label of ["New leads", "Median first reply", "Hot leads", "Viewings held", "Follow-ups overdue now", "Won (labelled)"]) {
    assert.ok(html.includes(`class="kit-tile-label">${label}<`), label);
  }
  assert.ok(html.includes('class="kit-tile-label">Median first reply</span><span class="kit-tile-figure"><span data-countup="">5 m<'));
  // No reply in the period is a dash, never "0 m".
  const none = render(AuditTiles, { audit: sample({ evidence: { replies: { medianMs: null, byAi: 0, byPerson: 0, unanswered: 0 } } }) });
  assert.ok(none.includes('class="kit-tile-label">Median first reply</span><span class="kit-tile-figure"><span data-countup="">—<'));
});

test("five charts, the reply chart named for the business", () => {
  const html = render(AuditCharts, { audit: sample() });
  for (const title of ["Leads coming in", "How fast SFS International answers", "From lead to won", "Viewings", "Lead quality"]) {
    assert.ok(html.includes(`<h3>${title}</h3>`), title);
  }
});

test("the reply chart draws no-reply days as empty slots, never zero", () => {
  const html = render(AuditCharts, { audit: sample({ replyMedian: [{ bucket: "2026-11-01", medianMs: 300000 }, { bucket: "2026-11-02", medianMs: null }] }) });
  assert.equal((html.match(/kit-bar-empty/g) ?? []).length, 1);
  assert.match(html, /How fast SFS International answers/);
});

test("90 days reads in Monday weeks, and the bucket holding today is drawn in progress", () => {
  const weeks = ["2026-10-26", "2026-11-02"];
  const html = render(AuditCharts, {
    audit: sample({
      period: { days: 90, from: "2026-08-07", today: "2026-11-04", bucket: "week" },
      series: {
        leads: weeks.map((bucket) => ({ bucket, count: 2 })),
        replyMedian: weeks.map((bucket) => ({ bucket, medianMs: 300000 })),
        quality: weeks.map((bucket) => ({ bucket, scored: 2, hot: 1 })),
        viewings: weeks.map((bucket) => ({ bucket, booked: 2, held: 1, noShow: 0, cancelled: 0 })),
      },
    }),
  });
  assert.match(html, /w\/c 26 Oct/);
  // One in-progress bar in each of the three bar charts: the week of 2 Nov holds the 4th.
  assert.equal((html.match(/kit-bar-col partial/g) ?? []).length, 3);
  assert.match(render(AuditCharts, { audit: sample() }), />1 Nov</);
});

test("the funnel says 'x of y' under 20 and % from 20", () => {
  const small = render(Funnel, { funnel: { leads: 7, scored: 3, hot: 1, booked: 1, held: 1, won: 0 } });
  assert.match(small, /3 of 7/);
  assert.doesNotMatch(small, /43%/);
  assert.match(render(Funnel, { funnel: { leads: 40, scored: 18, hot: 6, booked: 3, held: 2, won: 1 } }), /45%/);
});

test("compliance papers are recorded on the board, beside the consent Nexus records", () => {
  const html = render(ComplianceTable, { evidence: sample().evidence });
  for (const item of ["Form A", "Trakheesi permit", "Ejari", "Form F", "KYC/AML", "DLD transfer"]) assert.match(html, new RegExp(item));
  // The permits: how many units are advertised now, and how many of those lapsed.
  assert.equal((html.match(/On the board: 3 units advertised · <span class="wf-warn">1 with an expired permit<\/span>/g) ?? []).length, 2);
  assert.equal((html.match(/Recorded on each deal on the board/g) ?? []).length, 4);
  assert.doesNotMatch(html, /Kept outside Nexus/);
  assert.doesNotMatch(html, /Tracking it would need/);
  const clean = render(ComplianceTable, { evidence: sample({ evidence: { permits: { advertised: 1, expired: 0 } } }).evidence });
  assert.match(clean, /On the board: 1 unit advertised · 0 with an expired permit/);
  assert.doesNotMatch(clean, /wf-warn/);
  assert.match(html, /Opted out of re-engagement/);
  assert.match(html, /Unsubscribed from campaign emails/);
  assert.match(html, /Marked &quot;not a customer&quot;/);
});

test("a long lead source never widens its row", () => {
  const html = render(AuditCharts, { audit: sample({ bySource: [{ source: "Bayut premium featured listing campaign October", count: 3 }] }) });
  assert.match(html, /class="wf-source"[^>]*dir="auto"/);
  assert.match(read("app/deck/workflow/workflow.css"), /\.wf-source \{[^}]*text-overflow: ellipsis/);
});

// ---- Task 7: the page, the sidebar item and the Business HQ link -------------------------------

test("the page loads the audit for its period and ignores answers that arrive late", () => {
  // The page and its panel (panel.tsx, shared with Business HQ since 3 Nov 2026).
  const P = read("app/deck/workflow/page.tsx") + read("app/deck/workflow/panel.tsx");
  assert.match(P, /getWorkflowAudit\(/);
  assert.match(P, /const asked = \+\+requestId\.current;/);
  assert.match(P, /if \(asked !== requestId\.current\) return;/);
  assert.match(P, /The workflow could not be loaded\./);
  assert.match(P, /<NoWorkflow \/>/);
  assert.match(P, /<PageLoading/); // the outline, since 26 Nov 2026 (staff-first piece 4)
  assert.match(P, /const PERIODS: AuditDays\[\] = \[7, 30, 90\];/);
  assert.match(P, /useState<AuditDays>\(30\)/);
  assert.match(P, /aria-pressed=\{d === days\}/);
  assert.match(P, /verdict\(/);
  assert.match(P, /import "\.\.\/\.\.\/kit\/kit\.css";/);
  assert.match(P, /import "\.\/workflow\.css";/);
  assert.doesNotMatch(P, /\[\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,/); // no literal series
});

test("staff see the item only when their business has a workflow; admins reach it from Business HQ", () => {
  assert.match(read("lib/nav.tsx"), /href: "\/deck\/workflow"[\s\S]{0,400}needsWorkflow: true/);
  // visibleNav lives in lib/nav.tsx since 17 Dec 2026 (REM's side menu).
  assert.match(read("lib/nav.tsx"), /needsWorkflow[\s\S]{0,120}workflowFor\(/);
  assert.match(read("app/console-shell.tsx"), /<RailLinks role=\{role\} mySlug=\{me\?\.organizationSlug \?\? null\} email=\{signedInAs \?\? null\} \/>/);
  // The search palette offers the same doors as the rail, so it hides the item the same way.
  // Through the rail's own list (visibleNav) since 19 Dec 2026.
  assert.match(read("app/command-palette.tsx"), /visibleNav\(as, slug, false, picked\)/);
  // Admins reach it as a Workflow tab of its own since 3 Nov 2026, where a link to the page was.
  assert.match(read("app/deck/hq/[slug]/tabs.tsx"), /export function tabsFor[\s\S]{0,120}workflowFor\(slug\)/);
});

test("a business with no workflow says so, not an error", () => {
  const html = render(NoWorkflow, {});
  assert.match(html, /No workflow is set up for this business yet\./);
});

// ---- Task 8: fixes from the browser check ---------------------------------------------------

test("the browser build compiles what the pages import from @nexus/shared", () => {
  // The rail and the audit pages are the first web code to import VALUES from
  // @nexus/shared (workflowFor, stepStatus…), not just types. Its source is
  // TypeScript importing "./x.js", which tsx and tsc resolve and Next's webpack
  // does not: every page failed to build until Next was told to compile it.
  const config = read("next.config.mjs");
  assert.match(config, /transpilePackages: \["@nexus\/shared"\]/);
  assert.match(config, /extensionAlias[\s\S]{0,80}"\.js": \["\.ts", "\.tsx", "\.js"\]/);
});

test("a not-tracked card's muted words stay readable: no extra fading on top of the muted grey", () => {
  // Found in the browser check: on the light theme the kit's .75 / .82 opacity
  // on the tag and subtitle, over the card's slate, read at 3.6:1 and 4.3:1.
  const css = read("app/deck/workflow/workflow.css");
  assert.match(css, /\.wf-untracked \.kit-card-eyebrow,\s*\.wf-untracked \.kit-card-sub \{ opacity: 1; \}/);
  assert.match(css, /\.wf-untracked \.wf-chip \{[^}]*background: transparent/);
});

// ---- the final review's fixes -----------------------------------------------------------------

test("the page says which counts are all-time, and no longer that routed chats go unscored", () => {
  // Until migration 105 a chat routed in through a shared number was scored
  // under the number's owner and the page said so; now its score is the
  // serving business's, so the warning is gone.
  const qualifier = render(StepWindow, { step: byId("D2"), evidence: sample().evidence, origin: null, onClose() {} });
  assert.doesNotMatch(qualifier, /routed in through a shared number/);
  assert.match(qualifier, /Budget, timeline and finance are not captured\./);
  const charts = render(AuditCharts, { audit: sample() });
  assert.doesNotMatch(charts, /routed in through a shared number/);
  // Every figure says which days it covers (spec §3): the period's say so, the rest say "in total" or "now".
  const tiles = render(AuditTiles, { audit: sample() });
  assert.match(tiles, /Hot leads<\/span><span class="kit-tile-figure"><span data-countup="">2<\/span><\/span><span class="kit-tile-note">In the last 30 days/);
  assert.match(tiles, /Won \(labelled\)<\/span><span class="kit-tile-figure"><span data-countup="">1<\/span><\/span><span class="kit-tile-note">In the last 30 days/);
  assert.deepEqual(stepFigures("S1", sample().evidence).map((f) => f.label), ["Contacts in total", "Added", "With a lead source, in total"]);
  assert.deepEqual(stepFigures("S2", sample().evidence).map((f) => f.label), ["Scored", "Opted out, in total", "Not a customer, in total"]);
  assert.match(qualifier, /Figures are for the chosen period unless they say “in total” or “now”\./);
  assert.match(render(ComplianceTable, { evidence: sample().evidence }), /What Nexus records about consent, in total/);
});
