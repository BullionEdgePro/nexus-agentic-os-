/** The owner's lead funnel (26 Dec 2026), and the forecasts on the simple dashboard. No database. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUSINESSES_WITH_WORKFLOW, LEAD_FUNNEL, LEAD_STATUSES, emptyLeadTotals, expectedDeals, forecastLeads,
  leadBoardFilter, leadBoardQuery, parseLeadStatusChange, parseNewLead, statusesFor, ALL_LEADS,
} from "@nexus/shared";

test("the funnel is the owner's list, in the owner's order", () => {
  assert.deepEqual(LEAD_FUNNEL.map((s) => s.label), [
    "New lead", "Contacted", "No answer", "Follow up", "Interested", "Never answer", "Not interested", "Negotiations", "Closed", "Agent", "Junk",
  ]);
  assert.deepEqual(LEAD_FUNNEL[1].subs, ["WhatsApp", "Call", "Email"]);
});

test("only a real-estate business gets it; Juris Prime and the others keep their statuses", () => {
  for (const slug of BUSINESSES_WITH_WORKFLOW) assert.equal(statusesFor(slug), LEAD_FUNNEL);
  for (const slug of ["juris-prime", "juris-prime-legal", "zipicka", "abr", undefined]) assert.equal(statusesFor(slug), LEAD_STATUSES);
  assert.equal(parseLeadStatusChange({ status: "junk" }).ok, false, "the other businesses have no Junk");
  assert.equal(parseLeadStatusChange({ status: "meeting_planned" }, LEAD_FUNNEL).ok, false, "and real estate no Meeting planned");
});

test("a move carries its comment and follow-up day; bad ones are refused in plain words", () => {
  const at = new Date(Date.now() + 86400e3).toISOString();
  assert.deepEqual(parseLeadStatusChange({ status: "follow_up", followUpAt: at, comment: "  Call after work " }, LEAD_FUNNEL), {
    ok: true, value: { status: "follow_up", subStatus: null, followUpAt: at, comment: "Call after work" },
  });
  assert.deepEqual(parseLeadStatusChange({ status: "contacted", subStatus: "Call" }, LEAD_FUNNEL).value, { status: "contacted", subStatus: "Call" });
  assert.equal(parseLeadStatusChange({ status: "contacted", subStatus: "Pigeon" }, LEAD_FUNNEL).ok, false);
  assert.equal(parseLeadStatusChange({ status: "follow_up", followUpAt: "someday" }, LEAD_FUNNEL).ok, false);
  assert.equal(parseLeadStatusChange({ status: "junk", comment: "x".repeat(2001) }, LEAD_FUNNEL).ok, false);
});

test("totals have a zero for every status of both lists", () => {
  const t = emptyLeadTotals();
  for (const s of [...LEAD_FUNNEL, ...LEAD_STATUSES]) assert.deepEqual(t[s.key], { count: 0, amountAed: 0 });
});

test("a filter goes to an address and back; anything odd is ignored", () => {
  const f = { ...ALL_LEADS, q: "marina 2 bed", origin: "bayut", temperature: "hot", agent: "none", due: true };
  const p = leadBoardQuery(f);
  assert.deepEqual(leadBoardFilter((k) => p.get(k)), f);
  assert.deepEqual(leadBoardFilter((k) => ({ agent: "1; drop table", origin: "x", status: "'or 1=1" })[k]), ALL_LEADS);
});

test("a lead by hand needs a name and a way to reach them; a local number gets its country code", () => {
  assert.equal(parseNewLead({ name: "", phone: "0501234567" }).ok, false);
  assert.equal(parseNewLead({ name: "Sara" }).ok, false);
  assert.equal(parseNewLead({ name: "Sara", phone: "123" }).ok, false);
  assert.equal(parseNewLead({ name: "Sara", phone: "050 123 4567" }).value.phone, "971501234567");
  assert.equal(parseNewLead({ name: "Sara", phone: "00971501234567" }).value.phone, "971501234567");
  assert.equal(parseNewLead({ name: "Sara", email: "Sara@Example.com" }).value.email, "sara@example.com");
});

test("the month's forecast: what came in, plus the last 28 days' pace for each day left", () => {
  assert.deepEqual(forecastLeads(20, 56, 5), { soFar: 20, expected: 30, low: 25, high: 35, perDay: 2 });
  assert.deepEqual(forecastLeads(7, 28, 0), { soFar: 7, expected: 7, low: 7, high: 7, perDay: 1 }, "on the last day there is nothing left to guess");
  assert.equal(forecastLeads(0, 0, 20).expected, 0);
  assert.ok(forecastLeads(3, 1, 20).low >= 3, "never fewer than are already in");
});

test("expected deals: each open status's leads times its chance; finished leads count for nothing", () => {
  assert.equal(expectedDeals({ negotiating: 2, interested: 5, sale_closed: 9, junk: 40 }), 2.2);
  assert.equal(expectedDeals({}), 0);
});
