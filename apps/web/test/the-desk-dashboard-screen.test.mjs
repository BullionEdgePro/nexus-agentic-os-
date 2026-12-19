/**
 * Juris Prime's dashboard screen, REM style (19 Dec 2026).
 * Spec: docs/superpowers/specs/2026-12-19-juris-prime-dashboard-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildDeskDashboard } from "@nexus/shared";
import { DeskDashboardView } from "@/app/dashboard/desk-dashboard";

const NOW = new Date("2026-12-19T10:00:00Z");
const file = (over) => ({
  id: "f1", client: "Sara Khan", lane: "attestation", step: "A2", serviceName: "Degree attestation", assigneeId: null,
  inStepSince: "2026-12-18T08:00:00Z", createdAt: "2026-12-18T08:00:00Z", quoteAed: 750, quoteSentAt: "2026-12-18T09:00:00Z",
  paidAed: null, paidOn: null, dueOn: "2026-12-17", closedAt: null, closedReason: null, ...over,
});
const data = (over = {}) =>
  buildDeskDashboard({
    slug: "juris-prime", timezone: "Asia/Dubai", days: 30, now: NOW, firstName: "Aisha",
    files: [file(), file({ id: "f2", client: "Ali Rana", step: "A6", paidAed: 400, paidOn: "2026-12-15", dueOn: null, closedAt: "2026-12-16T08:00:00Z", closedReason: "delivered" })],
    moves: [{ kind: "move", at: "2026-12-18T09:00:00Z", fileId: "f1", client: "Sara Khan", lane: "attestation", fromStep: "A1", toStep: "A2", closedReason: null, whoId: "e1", who: "Aisha Khan" }],
    staff: [{ id: "e1", name: "Aisha Khan" }], replySeconds: 540, waiting: 2, agenda: [], ...over,
  });
const render = (d) => renderToStaticMarkup(createElement(DeskDashboardView, { data: d, now: NOW, onPeriod() {}, onRefresh() {} }));

test("REM's look with the desk's words: greeting, needs, seven figures and the desk's steps", () => {
  const html = render(data());
  assert.match(html, /Good afternoon, Aisha/);
  assert.match(html, /Here is how the desk is doing\./);
  assert.match(html, /2 customers waiting for a reply/);
  assert.match(html, /1 file past the due date/);
  assert.match(html, /1 quote not paid yet/);
  for (const label of ["Open files", "New files", "Avg. first reply", "Completed", "Fees collected", "Quotes unpaid", "Customers waiting"]) {
    assert.ok(html.includes(label), label);
  }
  assert.match(html, /AED 750/);
  assert.match(html, /AED 400/);
  assert.match(html, /9m/, "reply time 540 s reads 9m");
  assert.match(html, /File pipeline/);
  assert.match(html, /Quote sent/);
  assert.match(html, /Enquiry → Quote sent/);
  assert.match(html, /Team activity/);
  assert.match(html, /Past due/);
  assert.match(html, /href="\/deck\/desk\?business=juris-prime"/);
});

test("an empty desk reads calmly, never broken", () => {
  const html = render(data({ files: [], moves: [], staff: [], waiting: 0, replySeconds: null }));
  assert.match(html, /You are all caught up/);
  assert.match(html, /No open files yet/);
  assert.match(html, /No desk activity in the last 7 days/);
  assert.match(html, /N\/A/);
});

test("Juris Prime Legal's pipeline names each lane", () => {
  const html = render(data({ slug: "juris-prime-legal", files: [file({ lane: "visa", step: "V1", quoteAed: null, quoteSentAt: null, dueOn: null })] }));
  assert.match(html, /Legal consultation/);
  assert.match(html, /Business setup/);
  assert.match(html, /Visa services/);
});

test("Juris Prime staff land on the dashboard; the admin home switches between businesses", () => {
  const home = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(home, /BUSINESSES_WITH_DESK\.includes\(session\.organizationSlug\)[\s\S]*<DeskDashboard/);
  const deck = readFileSync(new URL("../app/deck-console.tsx", import.meta.url), "utf8");
  assert.match(deck, /<BusinessDashboards picked=\{picked\} \/>/);
  const sw = readFileSync(new URL("../app/dashboard/business-dashboards.tsx", import.meta.url), "utf8");
  assert.match(sw, /BUSINESSES_WITH_DESK/);
  assert.match(sw, /searchParams\.set\("dashboard"/);
});

test("an empty Services card sends staff to the desk, and only the owner to HQ's fees (audit 19 Dec 2026)", () => {
  const empty = data({ files: [], moves: [] });
  const staff = renderToStaticMarkup(createElement(DeskDashboardView, { data: empty, now: NOW, onPeriod() {}, onRefresh() {} }));
  assert.doesNotMatch(staff, /\/deck\/hq\//, "HQ is the owner's: staff would get a 403");
  assert.match(staff, /href="\/deck\/desk\?business=juris-prime"/);
  const owner = renderToStaticMarkup(createElement(DeskDashboardView, { data: empty, now: NOW, canSetFees: true, onPeriod() {}, onRefresh() {} }));
  assert.match(owner, /href="\/deck\/hq\/juris-prime#services"/);
});
