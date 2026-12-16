/**
 * REM's teams and permission sets on the Leads page (16 Dec 2026): a team
 * leader can move their team's leads; someone with "Hand leads to others" can
 * give a lead they hold (or their team's) to someone else; "Run lead settings"
 * shows the follow-ups, report email and forms. Plain staff see none of it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LeadList } from "@/app/deck/leads/leads-view";

const lead = (over) => ({
  id: "l1", formName: "Website", source: "Website", name: "Sara Khan", phone: "971501112233", email: null, message: null,
  contactId: "c1", returningCustomer: false, mode: "rotation", assignedTo: { id: "e2", name: "Amir Agent" },
  assignedAt: "2026-12-16T08:00:00Z", contactedAt: null, createdAt: "2026-12-16T08:00:00Z", canTake: false, status: "uncontacted", subStatus: null, temperature: null, amountAed: null, statusChangedAt: "2026-12-16T08:00:00Z", unit: null, channel: null, ...over,
});
const list = (props) =>
  renderToStaticMarkup(createElement(LeadList, { leads: [lead()], viewerId: "e1", admin: false, team: [{ id: "e3", fullName: "Lone Agent" }], onTake() {}, onContacted() {}, onAssign() {}, onStatus() {}, ...props }));

test("plain staff cannot move or give out a colleague's lead", () => {
  const html = list({});
  assert.doesNotMatch(html, /Give to/);
  assert.doesNotMatch(html, />Contacted</);
});

test("a team leader moves their team's leads; with the right they also give them out", () => {
  assert.match(list({ teamLead: true }), />Contacted</);
  assert.doesNotMatch(list({ teamLead: true }), /Give to/);
  assert.match(list({ teamLead: true, canAssign: true }), /Give to/);
  assert.match(list({ canAssign: true, leads: [lead({ assignedTo: { id: "e1", name: "Me" } })] }), /Give to/, "their own lead");
  assert.doesNotMatch(list({ canAssign: true }), /Give to/, "not someone else's outside their team");
});

test("the page reads the rights from the list and shows settings to those with 'Run lead settings'", () => {
  const page = readFileSync(new URL("../app/deck/leads/page.tsx", import.meta.url), "utf8");
  assert.match(page, /setRights\(l\.rights/);
  assert.match(page, /const runsSettings = admin \|\| isOperator \|\| businessAdmin \|\| rights\.settings;/);
  assert.match(page, /\{runsSettings \? \(\s*<ReportEmailCard/);
  assert.match(page, /\{runsSettings \? \(\s*<FollowUpsCard/);
  assert.match(page, /canAssign=\{rights\.assign\}/);
  assert.match(page, /teamLead=\{rights\.team\}/);
});
