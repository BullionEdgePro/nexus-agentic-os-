/**
 * REM polish (17 Dec 2026): Leads in REM's layout. Three tabs (Leads, Reports,
 * Settings for those who run lead settings), the status tiles, then a table:
 * Lead, Source, Status (with its sub-status), Hot / warm / cold, AED, Agent,
 * Created and Last change. A row opens the lead's own panel on the right, with
 * the same buttons and rights as before. On a phone the rows fold into cards.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LeadTable, LeadPanel } from "@/app/deck/leads/leads-table";
import { Avatar, initialsOf } from "@/app/kit/avatar";

const lead = (over) => ({
  id: "l1", formName: "Website", source: "Bayut", name: "Sara Khan", phone: "0501112233", email: null, message: "2 bed in Marina",
  contactId: "c1", returningCustomer: false, mode: "rotation", assignedTo: { id: "e2", name: "Amir Agent" },
  assignedAt: "2026-12-16T08:00:00Z", contactedAt: null, createdAt: "2026-12-16T08:00:00Z", canTake: false,
  status: "interested", subStatus: "Viewing scheduled", temperature: "hot", amountAed: 1450000, statusChangedAt: "2026-12-16T09:00:00Z", unit: null, channel: null, ...over,
});

test("an avatar is the person's initials in a colour of their own", () => {
  assert.equal(initialsOf("Sara Khan"), "SK");
  assert.equal(initialsOf("aisha"), "A");
  assert.equal(initialsOf("  Bilal  Ahmed  Rana "), "BR");
  const a = renderToStaticMarkup(createElement(Avatar, { name: "Sara Khan" }));
  assert.match(a, /class="kit-avatar"/);
  assert.match(a, />SK</);
  assert.match(a, /title="Sara Khan"/);
  assert.equal(renderToStaticMarkup(createElement(Avatar, { name: "Sara Khan" })), a, "the same person, the same colour");
});

test("the table has REM's columns and one row per lead, with pills, AED and the agent", () => {
  const html = renderToStaticMarkup(createElement(LeadTable, { leads: [lead(), lead({ id: "l2", name: "Omar", assignedTo: null, status: "uncontacted", subStatus: null, temperature: null, amountAed: null })], selectedId: null, onOpen() {} }));
  for (const h of ["Lead", "Source", "Status", "Hot / warm / cold", "AED", "Agent", "Created", "Last change"]) assert.match(html, new RegExp(`<th[^>]*>${h}</th>`));
  assert.match(html, /class="rem-table ld-table"/);
  assert.match(html, />Sara Khan</);
  assert.match(html, /class="ld-pill-status"[^>]*>Interested</);
  assert.match(html, />Viewing scheduled</);
  assert.match(html, /class="ld-temp on hot"/);
  assert.match(html, />1,450,000</);
  assert.match(html, />AA</, "the agent's avatar");
  assert.match(html, /Not given yet/);
  assert.match(html, /aria-label="Open Sara Khan"/);
  assert.match(html, /href="tel:\+971501112233"/, "a local number still dials");
});

test("the open row is marked, and an empty list says where leads come from", () => {
  assert.match(renderToStaticMarkup(createElement(LeadTable, { leads: [lead()], selectedId: "l1", onOpen() {} })), /aria-selected="true"/);
  assert.match(renderToStaticMarkup(createElement(LeadTable, { leads: [], selectedId: null, onOpen() {} })), /No leads match/);
  // Pool and Data leads say what belongs in them, not where new leads come from (17 Dec QA).
  const empty = (view) => renderToStaticMarkup(createElement(LeadTable, { leads: [], selectedId: null, onOpen() {}, view }));
  assert.match(empty("pool"), /Leads nobody has taken yet show up here/);
  assert.doesNotMatch(empty("pool"), /lead forms, QR codes/);
  assert.match(empty("data"), /Past Bayut enquiries show up here/);
  assert.match(empty("data"), /Connect my Bayut/);
  assert.match(empty("live"), /lead forms, QR codes, website and the portals/);
});

test("the panel shows the one lead with the same buttons and rights as the list", () => {
  const base = { lead: lead({ assignedTo: { id: "e1", name: "Me" } }), viewerId: "e1", admin: false, team: [], onTake() {}, onContacted() {}, onAssign() {}, onStatus() {}, onClose() {} };
  const html = renderToStaticMarkup(createElement(LeadPanel, base));
  assert.match(html, /class="ld-panel"/);
  assert.match(html, /aria-label="Sara Khan"/);
  assert.match(html, />Close</);
  assert.match(html, />2 bed in Marina</);
  assert.match(html, /Contacted/);
});

test("the page: tabs, server totals on the tiles, the table and the panel; settings only for those who run them", () => {
  const page = readFileSync(new URL("../app/deck/leads/page.tsx", import.meta.url), "utf8");
  assert.match(page, /role="tablist"/);
  assert.match(page, /\["leads", "Leads"\]/);
  assert.match(page, /\["reports", "Reports"\]/);
  assert.match(page, /runsSettings \? \[\["settings", "Settings"\]/);
  assert.match(page, /totals=\{totals \?\? leadTotals\(leads\)\}/);
  assert.match(page, /<LeadTable/);
  assert.match(page, /<LeadPanel/);
  assert.match(page, /businessMailbox=\{/);
});
