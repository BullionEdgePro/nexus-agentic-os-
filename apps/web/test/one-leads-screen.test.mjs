/**
 * One Leads screen, My properties and the simple dashboard (26 Dec 2026).
 * Spec: docs/superpowers/specs/2026-12-26-one-leads-screen-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { ALL_LEADS, LEAD_FUNNEL, emptyLeadTotals } from "@nexus/shared";
import { afterMove, moveChange, moveProblem } from "@/lib/leads/board";
import { BoardOfLeads, LeadFilters, ListOfLeads, mayMove } from "@/app/deck/leads/lead-board-view";
import { SalesDashboardView } from "@/app/dashboard/sales-dashboard";
import { visibleNav } from "@/lib/nav";

const staffNav = (slug) => visibleNav("employee", slug);
const adminNav = (slug) => visibleNav("operator", null, false, slug);
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const lead = (over) => ({
  id: "l1", formName: "Bayut", source: "Bayut", origin: "bayut", name: "Sara Test", phone: "971501112233", email: null, message: "2 bed in JVC",
  contactId: "c1", returningCustomer: false, mode: "rotation", assignedTo: { id: "e1", name: "Aisha Example" }, assignedAt: null, contactedAt: null,
  createdAt: "2026-12-26T08:00:00Z", canTake: false, status: "uncontacted", subStatus: null, temperature: "hot", amountAed: null,
  statusChangedAt: "2026-12-26T08:00:00Z", unit: null, channel: null, past: false, followUpAt: null, note: null, ...over,
});
const board = (leads) => {
  const totals = { all: { count: 0, amountAed: 0 }, byStatus: emptyLeadTotals() };
  for (const l of leads) { totals.all.count += 1; totals.byStatus[l.status].count += 1; }
  return { leads, totals, due: 1, agents: [{ id: "e1", name: "Aisha Example", leads: 1 }], unheld: 2 };
};
const agent = { me: "e1", admin: false, teamLead: false };
const admin = { me: null, admin: true, teamLead: false };
const draw = (b, who) => renderToStaticMarkup(createElement(BoardOfLeads, { board: b, who, onOpen() {}, onMove: async () => {}, onMore() {} }));

test("the board has the owner's eleven statuses in order, each a drop target in the strip and as a column", () => {
  const html = draw(board([lead({})]), agent);
  const words = ["New lead", "Contacted", "No answer", "Follow up", "Interested", "Never answer", "Not interested", "Negotiations", "Closed", "Agent", "Junk"];
  assert.deepEqual([...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]), words);
  assert.equal([...html.matchAll(/data-column="/g)].length, 22);
});

test("a card can be moved by its agent, their leader and an admin, and by nobody else", () => {
  assert.equal(mayMove(lead({}), agent), true);
  assert.equal(mayMove(lead({}), { ...agent, me: "e2" }), false);
  assert.equal(mayMove(lead({}), { ...agent, me: "e2", teamLead: true }), true);
  assert.equal(mayMove(lead({ assignedTo: null }), { ...agent, teamLead: true }), false);
  assert.equal(mayMove(lead({ assignedTo: null }), admin), true);
  assert.match(draw(board([lead({})]), agent), /aria-label="Move Sara Test to"/);
  assert.doesNotMatch(draw(board([lead({})]), { ...agent, me: "e2" }), /aria-label="Move Sara Test to"/);
});

test("the card shows its latest comment, follow-up and source; only an admin or leader sees whose it is", () => {
  const l = lead({ note: { body: "Call back after 5" }, followUpAt: "2026-01-01T08:00:00Z" });
  const mine = draw(board([l]), agent);
  for (const s of ["Call back after 5", "Follow up:", "Bayut", "Hot"]) assert.ok(mine.includes(s), s);
  assert.ok(!mine.includes("Aisha Example"));
  assert.ok(draw(board([l]), admin).includes("Aisha Example"));
});

test("Contacted asks how: WhatsApp, Call or Email", () => {
  assert.deepEqual(LEAD_FUNNEL.find((s) => s.key === "contacted").subs, ["WhatsApp", "Call", "Email"]);
  const draft = { subStatus: "", comment: "", followUp: "", amount: "" };
  assert.ok(moveProblem("contacted", draft));
  assert.equal(moveProblem("contacted", { ...draft, subStatus: "Call" }), null);
  assert.equal(moveChange("contacted", { ...draft, subStatus: "Call", comment: " Spoke " }).comment, "Spoke");
});

test("a saved move changes the column and its counts at once", () => {
  const b = afterMove(board([lead({})]), "l1", { status: "contacted", subStatus: "Call", comment: "Spoke" }, "You");
  assert.equal(b.leads[0].status, "contacted");
  assert.equal(b.totals.byStatus.uncontacted.count, 0);
  assert.equal(b.totals.byStatus.contacted.count, 1);
});

test("the list and the filters: an agent is not offered other agents or leads without one", () => {
  assert.match(renderToStaticMarkup(createElement(ListOfLeads, { board: board([lead({})]), who: agent, more: false, onOpen() {}, onMore() {} })), /Open Sara Test/);
  const filters = (who, b) => renderToStaticMarkup(createElement(LeadFilters, { filter: ALL_LEADS, board: b, view: "board", who, onFilter() {}, onView() {}, onAdd() {} }));
  const staff = filters(agent, { ...board([]), agents: [], unheld: 0 });
  assert.ok(!staff.includes("No agent yet") && !staff.includes("All agents"));
  assert.ok(filters(admin, board([])).includes("No agent yet"));
});

test("the menu for real estate: one Leads, one Properties; Juris Prime and the others keep theirs", () => {
  const gone = ["/deck/leads?view=pool", "/deck/leads?view=data", "/deck/my-clients", "/deck/customers", "/deck/bayut?purpose=sale", "/deck/bayut?purpose=rent", "/deck/workflow?add=unit"];
  const staff = staffNav("sfs-international");
  const adm = adminNav("sfs-international");
  for (const h of gone) {
    assert.ok(!staff.some((i) => i.href === h), `staff still has ${h}`);
    assert.ok(!adm.some((i) => i.href === h), `admin still has ${h}`);
  }
  assert.equal(staff.find((i) => i.href === "/deck/bayut")?.label, "My properties");
  assert.equal(adm.find((i) => i.href === "/deck/bayut")?.label, "My properties");
  assert.ok(staff.some((i) => i.href === "/deck/leads"));
  assert.ok(staffNav("juris-prime").some((i) => i.href === "/deck/customers"));
});

test("Leads: the new screen only where there is a real-estate workflow", () => {
  assert.match(read("app/deck/leads/page.tsx"), /tab === "leads" && oneScreen \? <OneLeads/);
  assert.match(read("app/deck/leads/page.tsx"), /tab === "leads" && !oneScreen/);
});

const figures = (over) => ({
  generatedAt: "2026-12-26T08:00:00Z", timezone: "Asia/Dubai", scope: "business", firstName: null,
  month: { name: "December", day: 26, days: 31, left: 5 },
  listings: { live: 108, sale: 71, rent: 37, bayut: 100, dubizzle: 90, notLive: 6, saleAed: 0 },
  leads: { open: 54, today: 3, month: 120, lastMonthSameDay: 100, unheld: 4 },
  forecast: { soFar: 120, expected: 141, low: 133, high: 149, perDay: 4.2 },
  weeks: [{ start: "2026-12-14", leads: 20, expected: null, kind: "past" }, { start: "2026-12-21", leads: 12, expected: 21, kind: "now" }, { start: "2026-12-28", leads: 0, expected: 29, kind: "next" }],
  deals: { closedMonth: 2, closedAed: 1500000, expected: 3.4, expectedAed: 4000000 },
  funnel: LEAD_FUNNEL.map((s) => ({ status: s.key, leads: 1, amountAed: 0 })), sources: [{ origin: "bayut", leads: 100 }],
  today: { newLeads: 5, followUps: 0, overdue: 1, waiting: 0, tasks: 0 }, goals: { newLeads: 200, closedLeads: null, dealValueAed: null },
  agents: [{ id: "e1", name: "Aisha Example", listings: 9, openLeads: 12, monthLeads: 20, monthWorked: 10, closedMonth: 1, closedAed: 0, expectedLeads: 24, expectedDeals: 0.8, expectedAed: 0, overdue: 1 }], ...over,
});
const dash = (over) => renderToStaticMarkup(createElement(SalesDashboardView, { data: figures(over), slug: "sfs-international", now: new Date("2026-12-26T08:00:00Z"), canSetGoals: false, onRefresh() {}, onSaveGoals: async () => {} }));

test("the simple dashboard: listings, leads, forecasts and each agent's month", () => {
  const html = dash({});
  for (const s of ["Active listings", "108", "71 for sale", "Leads forecast", "141", "133 to 149", "Deals forecast", "3.4", "Agent performance forecast", "Aisha Example", "50%", "20 more than last month", "1 follow-up late", "December goals"]) assert.ok(html.includes(s), s);
  assert.ok(!html.includes("—"), "no long dashes on screen");
});

test("a member of staff sees their own month, with no business goals", () => {
  const html = dash({ scope: "mine", firstName: "Aisha", leads: { open: 1, today: 0, month: 1, lastMonthSameDay: 1, unheld: 0 } });
  assert.ok(html.includes("My performance forecast") && html.includes("Your own listings and leads."));
  assert.ok(!html.includes("goals"));
});

test("the real-estate home is the simple dashboard and today's work: no client book, no old customers block", () => {
  const home = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(home, /<MyDay compact simple \/>/);
  assert.match(home, /BUSINESSES_WITH_WORKFLOW\.includes\(session\.organizationSlug\) \? null : \(\s*<TeamWorkspace/);
  const day = readFileSync(new URL("../app/my-day.tsx", import.meta.url), "utf8");
  for (const part of [/simple \? null : <MyBoard/, /simple \? null : <BookCard/, /simple \? "\/deck\/leads\?add=1" : "#log-lead"/]) assert.match(day, part);
  const leads = readFileSync(new URL("../app/deck/leads/one-leads.tsx", import.meta.url), "utf8");
  assert.match(leads, /params\.get\("add"\) === "1"\) setAdding\(true\)/);
});

test("Use my WhatsApp is on the holder's own lead only, and nowhere else", () => {
  const leads = readFileSync(new URL("../app/deck/leads/one-leads.tsx", import.meta.url), "utf8");
  assert.match(leads, /detail\.lead\.assignedTo\?\.id === who\.me \? \(\) => void fromMyPhone\(detail\) : null/);
  assert.match(leads, /takeToOwnWhatsApp\(conversationId, me\)/);
});
