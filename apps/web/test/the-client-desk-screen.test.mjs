/**
 * The Client Desk on screen (1 Dec 2026): JurisPrime's client files as cards on
 * a lane's steps — the quote and its payment, how long a file has sat, what is
 * missing — and the window that keeps a file. Rendered with React's server
 * renderer, as the SFS board's own test does.
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { LANES } from "@nexus/shared";
import { FileCard } from "@/app/deck/desk/file-card";
import { FileDetail, fileChanges, draftOf, documentTicks } from "@/app/deck/desk/file-detail";
import { NAV_GROUPS } from "@/lib/nav";
import { DeskView, shutSteps } from "@/app/deck/desk/desk-view";
import { tabsFor } from "@/app/deck/hq/[slug]/tabs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const render = (component, props) => renderToStaticMarkup(createElement(component, props));

const NOW = Date.parse("2026-12-01T12:00:00Z");
const ago = (days) => new Date(NOW - days * 86_400_000 - 3_600_000).toISOString();

const file = (over = {}) => ({
  id: "f1",
  contact: { id: "c1", name: "Mariam Haddad" },
  lane: "setup",
  step: "B3",
  inStepSince: ago(2),
  service: { id: "s1", name: "Mainland LLC" },
  assignee: { id: "e1", name: "Omar Saleh" },
  summary: null,
  quoteAed: null,
  quoteSentAt: null,
  paymentLink: null,
  paidAed: null,
  paidOn: null,
  documentsIn: [],
  documentsRequired: [],
  otherParty: null,
  conflictCheckedAt: null,
  conflictCheckedBy: null,
  engagementSignedOn: null,
  poaIssuedOn: null,
  dueOn: null,
  notes: null,
  openedBy: "staff",
  closedAt: null,
  closedReason: null,
  updatedAt: ago(0),
  nextBookingAt: null,
  ...over,
});

const card = (f) => render(FileCard, { file: f, now: NOW, onOpen() {} });

test("a sent quote shows its amount and how long ago it went", () => {
  const html = card(file({ quoteAed: 1200, quoteSentAt: ago(5) }));
  assert.match(html, /AED 1,200 quoted · 5 d/);
  assert.match(html, /Mariam Haddad/);
  assert.match(html, /Mainland LLC/);
  assert.match(html, />OS</);
});

test("a quote past its days reads Quote expired, in amber", () => {
  const html = card(file({ quoteAed: 1200, quoteSentAt: ago(20) }));
  assert.match(html, /class="desk-badge desk-amber"[^>]*>Quote expired</);
});

test("a paid file shows Paid, in green", () => {
  const html = card(file({ step: "B4", quoteAed: 1200, quoteSentAt: ago(9), paidAed: 1200, paidOn: "2026-11-28" }));
  assert.match(html, /class="desk-badge desk-green"[^>]*>Paid</);
  assert.doesNotMatch(html, /quoted/);
});

test("eight days on a step is Stuck; the days and the due date are on the card", () => {
  const html = card(file({ inStepSince: ago(8), dueOn: "2026-12-05" }));
  assert.match(html, /class="desk-badge desk-amber"[^>]*>Stuck</);
  assert.match(html, /8 d/);
  assert.match(html, /Due 5 Dec/);
  assert.doesNotMatch(card(file({ inStepSince: ago(3) })), />Stuck</);
});

test("a file past its due date (Dubai's day) reads Overdue, in amber, instead of its date (final review 2)", () => {
  const html = card(file({ dueOn: "2026-11-30" }));
  assert.match(html, /class="desk-badge desk-amber"[^>]*>Overdue</);
  assert.doesNotMatch(html, /Due 30 Nov/);
  assert.match(html, /aria-label="[^"]*Overdue\./);
  const today = card(file({ dueOn: "2026-12-01" }));
  assert.match(today, /Due 1 Dec/);
  assert.doesNotMatch(today, />Overdue</);
  // 21:00 UTC on 1 Dec is already 2 Dec in Dubai.
  const late = render(FileCard, { file: file({ dueOn: "2026-12-01" }), now: Date.parse("2026-12-01T21:00:00Z"), onOpen() {} });
  assert.match(late, />Overdue</);
  assert.doesNotMatch(late, /Due 1 Dec/);
  // A closed file is not overdue.
  assert.doesNotMatch(card(file({ dueOn: "2026-11-30", closedAt: ago(1), closedReason: "lost" })), />Overdue</);
});

test("the counts strip shows Overdue, in amber when there are any (final review 2)", () => {
  const src = read("app/deck/desk/desk-panel.tsx");
  assert.match(src, /<dt>Overdue<\/dt>\s*<dd>\{counts\.overdue\}<\/dd>/);
  assert.match(src, /className=\{counts\.overdue > 0 \? "desk-count-amber" : undefined\}/);
  assert.ok(src.indexOf("<dt>Stuck</dt>") < src.indexOf("<dt>Overdue</dt>"));
  assert.ok(src.indexOf("<dt>Overdue</dt>") < src.indexOf("<dt>Due this week</dt>"));
  assert.match(read("app/deck/desk/desk.css"), /\.desk-counts > div\.desk-count-amber \{[^}]*background: var\(--warn-soft\)/);
});

test("what is missing on a card: documents and an assignee", () => {
  const html = card(file({ assignee: null, documentsRequired: ["Passport", "Emirates ID", "Photo"], documentsIn: ["passport"] }));
  assert.match(html, /class="desk-badge desk-amber"[^>]*>2 documents missing</);
  assert.match(html, /class="desk-badge desk-amber"[^>]*>Unassigned</);
  assert.match(card(file({ contact: { id: "c2", name: null } })), />Unknown</);
});

test("a booking: its day, or a warning on a legal file before the conflict check", () => {
  const booked = card(file({ nextBookingAt: "2026-12-03T06:00:00Z" }));
  assert.match(booked, /Booked 3 Dec/);
  const early = card(file({ lane: "legal", step: "L2", service: null, nextBookingAt: "2026-12-03T06:00:00Z" }));
  assert.match(early, /class="desk-badge desk-amber"[^>]*>Booked before conflict check</);
  assert.doesNotMatch(early, /Booked 3 Dec/);
  const checked = card(file({ lane: "legal", step: "L4", service: null, nextBookingAt: "2026-12-03T06:00:00Z" }));
  assert.match(checked, /Booked 3 Dec/);
});

// ---- The file window ------------------------------------------------------------------------------

const detail = (f, over = {}) =>
  render(FileDetail, {
    file: f,
    services: [
      { id: "s1", lane: "setup", name: "Mainland LLC", feeKind: "fixed", feeFromAed: 1200, feeToAed: null, documents: [], turnaroundDays: null, nextServiceId: null, active: true, sort: 0 },
      { id: "s2", lane: "setup", name: "Old free zone", feeKind: "fixed", feeFromAed: 900, feeToAed: null, documents: [], turnaroundDays: null, nextServiceId: null, active: false, sort: 1 },
      { id: "s3", lane: "visa", name: "Golden visa", feeKind: "staff_confirms", feeFromAed: null, feeToAed: null, documents: [], turnaroundDays: null, nextServiceId: null, active: true, sort: 0 },
    ],
    agents: [{ id: "e1", name: "Omar Saleh" }],
    history: [],
    now: NOW,
    origin: null,
    message: "",
    chatHref: null,
    canEdit: true,
    isAdmin: false,
    onSave: async () => true,
    onMove() {},
    onClose() {},
    onReopen() {},
    onCopy() {},
    onDismiss() {},
    ...over,
  });

test("a javascript: payment link is never a link; an https one is", () => {
  const bad = detail(file({ quoteAed: 1200, quoteSentAt: ago(1), paymentLink: "javascript:alert(1)" }));
  assert.doesNotMatch(bad, /<a [^>]*href="javascript/i);
  const good = detail(file({ quoteAed: 1200, quoteSentAt: ago(1), paymentLink: "https://pay.example/abc" }));
  assert.match(good, /<a [^>]*href="https:\/\/pay\.example\/abc"/);
  assert.match(good, />Copy link</);
});

test("the service picker offers the lane's active services", () => {
  const html = detail(file());
  assert.match(html, /<option value="s1"[^>]*>Mainland LLC<\/option>/);
  assert.doesNotMatch(html, /Old free zone/);
  assert.doesNotMatch(html, /Golden visa/);
  assert.match(html, /<option value="e1"[^>]*>Omar Saleh<\/option>/);
});

test("a legal file asks for the conflict check, the engagement and the POA", () => {
  const legal = detail(file({ lane: "legal", step: "L2", service: null }));
  for (const words of ["Other party", "Conflict check done", "Engagement signed", "POA issued"]) assert.match(legal, new RegExp(words));
  const setup = detail(file());
  assert.doesNotMatch(setup, /Conflict check done/);
});

test("the documents are ticks, the history is in words, the chat opens, and closing names the lane's ways", () => {
  const html = detail(file({ documentsRequired: ["Passport", "Emirates ID"], documentsIn: ["Passport"] }), {
    history: [
      { kind: "open", from: null, to: "B1", reason: null, by: "AI", at: ago(4) },
      { kind: "move", from: "B1", to: "B3", reason: null, by: "Omar Saleh", at: ago(2) },
    ],
    chatHref: "/inbox?business=juris-prime-legal&conversation=cv1",
  });
  assert.match(html, /<input type="checkbox" checked=""[^>]*\/> ?Passport/);
  assert.match(html, /Opened on Enquiry by AI/);
  assert.match(html, /Moved to Quote sent by Omar Saleh/);
  assert.match(html, /href="\/inbox\?business=juris-prime-legal&amp;conversation=cv1"[^>]*>Open chat</);
  for (const reason of ["Completed", "Lost", "No response"]) assert.match(html, new RegExp(`>${reason}<`));
  assert.match(html, /Move to…/);
});

test("saving sends only what this person changed", () => {
  const f = file({ quoteAed: 1200 });
  const draft = { ...draftOf(f), notes: "Called back" };
  assert.deepEqual(fileChanges(f, draft, new Set(["notes"])), { changes: { notes: "Called back" } });
  assert.deepEqual(fileChanges(f, draft, new Set()), { changes: {} });
  assert.deepEqual(fileChanges(f, { ...draft, quoteAed: "1,500" }, new Set(["quoteAed"])), { changes: { quoteAed: 1500 } });
  assert.ok("problem" in fileChanges(f, { ...draft, quoteAed: "15k" }, new Set(["quoteAed"])));
  assert.ok("problem" in fileChanges(f, { ...draft, paymentLink: "http://pay.example" }, new Set(["paymentLink"])));
});

test("View as staff looks only: the window's controls are shut", () => {
  const html = detail(file(), { canEdit: false });
  assert.match(html, /<fieldset[^>]*disabled=""/);
});

// ---- The board --------------------------------------------------------------------------------------

test("the board's columns are the lane's steps, and a drop is shut where the rules say", () => {
  const html = render(DeskView, {
    lane: LANES.setup,
    files: [file(), file({ id: "f2", step: "B1" })],
    now: NOW,
    canEdit: true,
    onMove: async () => {},
    onOpen() {},
  });
  const columns = [...html.matchAll(/data-column="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(columns, ["B1", "B2", "B3", "B4", "B5", "B6", "B7"]);
  // A legal file on Facts taken may not pass the conflict check until it is recorded.
  assert.deepEqual(shutSteps(file({ lane: "legal", step: "L2" })), ["L2", "L4", "L5", "L6", "L7"]);
  assert.deepEqual(shutSteps(file({ lane: "setup", step: "B2", quoteAed: 900 })), ["B2", "B4", "B5", "B6", "B7"]);
});

// ---- Where the Desk is reached ------------------------------------------------------------------

test("the rail has a Desk for staff of a business with a desk", () => {
  const nav = read("lib/nav.tsx");
  assert.match(nav, /needsDesk\?: boolean;/);
  assert.match(nav, /href: "\/deck\/desk",\s*label: "Desk",\s*staffOnly: true,\s*needsDesk: true,/);
  // The staff's daily work screen: in Main, always in view, never folded (ruling, fix round 1; Main since 17 Dec 2026).
  assert.ok(NAV_GROUPS.find((g) => g.title === "Main").hrefs.includes("/deck/desk"));
  assert.ok(!NAV_GROUPS.some((g) => g.title !== "Main" && g.hrefs.includes("/deck/desk")));
  assert.match(nav, /!item\.needsDesk \|\| \(mySlug !== null && deskFor\(mySlug\) !== null\)/);
  // The command palette offers the same doors as the rail.
  // Through the rail's own list (visibleNav) since 19 Dec 2026.
  assert.match(read("app/command-palette.tsx"), /visibleNav\(as, slug, false, picked\)/);
});

test("Business HQ has a Desk tab only for a business with a desk", () => {
  assert.deepEqual(tabsFor("juris-prime-legal").at(-2), { id: "desk", label: "Desk" });
  assert.deepEqual(tabsFor("juris-prime").at(-2), { id: "desk", label: "Desk" });
  assert.ok(!tabsFor("sfs-international").some((t) => t.id === "desk"));
  assert.ok(!tabsFor("zipicka").some((t) => t.id === "desk"));
  assert.match(read("app/deck/hq/[slug]/tabs.tsx"), /deskFor\(slug\)/);
});

test("the board drags with the kit, and the client calls every desk route", () => {
  assert.match(read("app/deck/desk/desk-view.tsx"), /from "\.\.\/\.\.\/kit\/board"/);
  const api = read("lib/api.ts");
  for (const name of [
    "getDesk",
    "listDeskServices",
    "createDeskService",
    "updateDeskService",
    "deskFilesForContact",
    "openDeskFile",
    "updateDeskFile",
    "moveDeskFile",
    "closeDeskFile",
    "reopenDeskFile",
    "deskFileHistory",
  ]) {
    assert.match(api, new RegExp(`export function ${name}\\(`), name);
  }
});

test("the desk panel: a refused move says why, a lost race reloads, a late answer is dropped", () => {
  const src = read("app/deck/desk/desk-panel.tsx");
  assert.match(src, /role="status"/);
  assert.match(src, /\/\^API 409 \//);
  assert.match(src, /asked !== requestId\.current/);
  assert.doesNotMatch(src, /setBoard\(null\)/);
  assert.match(src, /The desk could not be loaded\./);
});

// ---- Fix round 1 ------------------------------------------------------------------------------------

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("two quick document ticks: saved one at a time, the last save carries both (I1)", async () => {
  const calls = [];
  const release = [];
  const save = (docs) => {
    calls.push(docs);
    return new Promise((resolve) => release.push(() => resolve(true)));
  };
  const ticks = documentTicks([], save);
  assert.deepEqual(ticks.tick("Passport", true), ["Passport"]);
  assert.deepEqual(ticks.tick("Emirates ID", true), ["Passport", "Emirates ID"]);
  await flush();
  assert.equal(calls.length, 1, "the second save waits for the first");
  release[0]();
  await flush();
  assert.equal(calls.length, 2);
  release[1]();
  await ticks.settled();
  assert.deepEqual(calls.at(-1), ["Passport", "Emirates ID"]);
  assert.equal(ticks.pending(), 0);
  // Unticking works from the same list, never from the file as last drawn.
  ticks.tick("passport", false);
  await flush();
  release[2]();
  await ticks.settled();
  assert.deepEqual(calls.at(-1), ["Emirates ID"]);
});

test("a refused tick is reported, and the server's list is followed again (I1)", async () => {
  const ticks = documentTicks(["Passport"], async () => false);
  ticks.tick("Photo", true);
  await ticks.settled();
  assert.equal(ticks.takeFailed(), true);
  assert.equal(ticks.takeFailed(), false);
  ticks.follow(["Passport"]);
  assert.deepEqual(ticks.received(), ["Passport"]);
  // The window draws its own list, not the file's.
  assert.match(read("app/deck/desk/file-detail.tsx"), /const has = \(doc: string\) => received\.some/);
});

test("closing asks first: only an admin can reopen (R2)", () => {
  assert.match(
    read("app/deck/desk/file-detail.tsx"),
    /window\.confirm\(`Close this file as \$\{c\.name\}\? Only an admin can reopen it\.`\)\) onClose\(c\.id\)/
  );
});

test("on a phone the desk's head is compact: sliding chip rows, one row of counts (I2)", () => {
  const css = read("app/deck/desk/desk.css");
  const phone = [...css.matchAll(/@media \(max-width: 760px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");
  assert.match(phone, /\.desk-lanes, \.desk-step-chips, \.desk-counts \{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;[^}]*scrollbar-width: none;/);
  assert.match(phone, /\.desk-lanes::-webkit-scrollbar, \.desk-step-chips::-webkit-scrollbar, \.desk-counts::-webkit-scrollbar \{ display: none; \}/);
  assert.match(phone, /\.desk-panel > \.desk-bar, \.desk-panel > \.desk-tools \{ display: contents; \}/);
  assert.match(phone, /\.desk-bar \.wf-fresh \{[^}]*flex: 0 1 auto;[^}]*flex-wrap: nowrap;/);
  assert.match(phone, /\.desk-whose \{[^}]*flex: 0 0 auto;[^}]*flex-wrap: nowrap;/);
  assert.match(read("app/deck/desk/desk-panel.tsx"), /className="kit-pills desk-whose"/);
  // "Updated …" folds away on a phone so the row fits; Refresh's title still says it.
  assert.match(phone, /\.desk-bar \.wf-updated \{ display: none; \}/);
  assert.match(read("app/deck/desk/desk-panel.tsx"), /title=\{board && fetchedAt !== null \? updatedLabel\(fetchedAt, now\) : undefined\}/);
  // The laptop's rules sit outside any media query and keep the head as it was.
  const laptop = css.replace(/@media \(max-width: 760px\) \{[\s\S]*?\n\}/g, "");
  assert.match(laptop, /\.desk-bar \{ display: flex; flex-wrap: wrap;/);
});
