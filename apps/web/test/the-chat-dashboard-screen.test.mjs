/**
 * Zipicka's and ABR's dashboard screen, REM style (19 Dec 2026).
 * Spec: docs/superpowers/specs/2026-12-19-chat-dashboard-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildChatDashboard } from "@nexus/shared";
import { ChatDashboardView } from "@/app/dashboard/chat-dashboard";

const NOW = new Date("2026-12-19T10:00:00Z");
const chat = (over) => ({
  id: "c1", contactId: "p1", client: "Sara Khan", channel: "whatsapp", fromAd: false, startedAt: "2026-12-18T08:00:00Z",
  closedAt: null, assigneeId: "e1", answeredAt: "2026-12-18T08:09:00Z", customerAt: null, firstChat: true, ...over,
});
const data = (over = {}) =>
  buildChatDashboard({
    slug: "zipicka", timezone: "Asia/Dubai", days: 30, now: NOW, firstName: "Aisha",
    chats: [chat(), chat({ id: "c2", contactId: "p2", client: "Ali Rana", channel: "instagram", fromAd: true, answeredAt: null, assigneeId: null })],
    bookings: [{ id: "b1", contactId: "p1", client: "Sara Khan", startsAt: "2026-12-19T11:00:00Z", createdAt: "2026-12-18T09:00:00Z", status: "confirmed", who: "Aisha Khan" }],
    tasks: [{ id: "t1", title: "Send the price list", client: "Sara Khan", dueAt: "2026-12-18T09:00:00Z", status: "open", completedAt: null, who: "Aisha Khan" }],
    messages: [{ day: "2026-12-18", inbound: 6, outbound: 4 }],
    hours: [{ hour: 12, inbound: 6 }],
    team: [{ id: "e1", name: "Aisha Khan", repliesSent: 4, responses: 2, averageSeconds: 540, withinTarget: 2 }],
    reply: { averageSeconds: 540, responses: 2, withinTarget: 1, targetMinutes: 15 },
    waiting: 3, newWaiting: 1, agenda: [], ...over,
  });
const render = (d) => renderToStaticMarkup(createElement(ChatDashboardView, { data: d, now: NOW, onPeriod() {}, onRefresh() {} }));

test("REM's look with the inbox's words: greeting, needs, seven figures", () => {
  const html = render(data());
  assert.match(html, /Good afternoon, Aisha/);
  assert.match(html, /Here is how your chats are doing\./);
  assert.match(html, /2 customers waiting for a reply/, "3 waiting, 1 of them new: not counted twice");
  assert.match(html, /1 new customer nobody has answered/);
  assert.match(html, /1 task past due/);
  assert.match(html, /1 appointment today/);
  assert.match(html, /1 open chat with nobody on it/);
  for (const label of ["New chats", "New customers", "Avg. first reply", "Replied in time", "Messages in", "Appointments", "Customers waiting"]) {
    assert.ok(html.includes(label), label);
  }
  assert.match(html, /50%/, "1 of 2 replies within the target");
  assert.match(html, /within 15 minutes/);
  assert.match(html, /9m/, "reply time 540 s reads 9m");
});

test("channels, busy hours, tasks due, team, activity, funnel and month all draw", () => {
  const html = render(data());
  assert.match(html, /Where chats come from/);
  assert.match(html, /Instagram/);
  assert.match(html, /1 from an ad/);
  assert.match(html, /When customers write/);
  assert.match(html, /Tasks due/);
  assert.match(html, /Send the price list/);
  assert.match(html, /Past due/);
  assert.match(html, /Team replies/);
  assert.match(html, /Aisha Khan/);
  assert.match(html, /Live activity/);
  assert.match(html, /New customer on WhatsApp/);
  assert.match(html, /Funnel/);
  assert.match(html, /Answered by a person/);
  assert.match(html, /This month: December/);
});

test("a business with nothing yet (ABR) shows calm, empty cards and no broken numbers", () => {
  const html = render(
    data({ slug: "abr", firstName: null, chats: [], bookings: [], tasks: [], messages: [], hours: [], team: [], reply: { averageSeconds: null, responses: 0, withinTarget: 0, targetMinutes: 15 }, waiting: 0, newWaiting: 0 })
  );
  assert.match(html, /You are all caught up/);
  assert.match(html, /No chats in the last 30 days/);
  assert.match(html, /No messages in the last 30 days/);
  assert.doesNotMatch(html, /NaN|undefined|Infinity/);
});

test("the switch offers every business, each with its own dashboard", () => {
  const src = readFileSync(new URL("../app/dashboard/business-dashboards.tsx", import.meta.url), "utf8");
  assert.match(src, /ChatDashboard/);
  assert.match(src, /CHAT_DASHBOARD_BUSINESSES/);
});

test("View as staff pins the home to the previewed business, whichever it is (audit 19 Dec 2026)", () => {
  const src = readFileSync(new URL("../app/dashboard/business-dashboards.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(preview && DASHBOARD_BUSINESSES\.includes\(preview\)\)/);
});
