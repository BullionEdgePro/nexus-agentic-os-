/**
 * Zipicka's and ABR's dashboard, REM style (19 Dec 2026): businesses with no
 * leads board and no client desk get theirs from what they do have, the chats,
 * customers, appointments, tasks and reply times.
 * Spec: docs/superpowers/specs/2026-12-19-chat-dashboard-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildChatDashboard } from "@nexus/shared";

const NOW = new Date("2026-12-19T10:00:00Z"); // 14:00 in Dubai, 19 Dec
const chat = (over) => ({
  id: "c1",
  contactId: "p1",
  client: "Sara Khan",
  channel: "whatsapp",
  fromAd: false,
  startedAt: "2026-12-18T08:00:00Z",
  closedAt: null,
  assigneeId: null,
  answeredAt: null,
  customerAt: null,
  firstChat: true,
  ...over,
});
const booking = (over) => ({
  id: "b1",
  contactId: "p1",
  client: "Sara Khan",
  startsAt: "2026-12-19T09:00:00Z",
  createdAt: "2026-12-18T09:00:00Z",
  status: "confirmed",
  who: "Aisha Khan",
  ...over,
});
const task = (over) => ({
  id: "t1",
  title: "Call back about the visa",
  client: "Sara Khan",
  dueAt: "2026-12-18T09:00:00Z",
  status: "open",
  completedAt: null,
  who: "Aisha Khan",
  ...over,
});
const input = (over = {}) => ({
  slug: "zipicka",
  timezone: "Asia/Dubai",
  days: 30,
  now: NOW,
  firstName: "Aisha",
  chats: [],
  bookings: [],
  tasks: [],
  messages: [],
  hours: [],
  team: [],
  reply: { averageSeconds: null, responses: 0, withinTarget: 0, targetMinutes: 15 },
  waiting: 0,
  newWaiting: 0,
  agenda: [],
  ...over,
});
const fig = (d, key) => d.figures.find((f) => f.key === key);

test("a business with no chats yet (ABR) gives zeros and empty cards, never an error", () => {
  const d = buildChatDashboard(input({ slug: "abr" }));
  assert.equal(d.figures.length, 7);
  assert.equal(fig(d, "chats").value, 0);
  assert.equal(fig(d, "customers").value, 0);
  assert.equal(fig(d, "response").value, null);
  assert.equal(fig(d, "inTime").value, null, "no replies timed: no percentage, not 0%");
  assert.equal(fig(d, "messages").value, 0);
  assert.equal(fig(d, "booked").value, 0);
  assert.equal(fig(d, "waiting").value, 0);
  assert.equal(fig(d, "chats").spark.length, 30);
  assert.deepEqual(d.channels, []);
  assert.equal(d.hours.length, 24);
  assert.deepEqual(d.funnel.map((f) => f.chats), [0, 0, 0, 0]);
  assert.deepEqual(d.pending, { waiting: 0, newWaiting: 0, overdueTasks: 0, bookingsToday: 0, unassigned: 0 });
});

test("new chats and new customers count by the business's day, with the period before for comparison", () => {
  const d = buildChatDashboard(
    input({
      days: 7,
      chats: [
        // 19 Dec 02:00 Dubai is 18 Dec 22:00 UTC: inside the period.
        chat({ id: "a", startedAt: "2026-12-18T22:00:00Z" }),
        // A returning customer: a chat, not a new customer.
        chat({ id: "b", contactId: "p2", startedAt: "2026-12-14T08:00:00Z", firstChat: false }),
        // 12 Dec 23:30 Dubai: the first day of the 7 (13-19 Dec)? No, the 12th is the day before.
        chat({ id: "c", contactId: "p3", startedAt: "2026-12-12T19:30:00Z" }),
        // 13 Dec 00:30 Dubai: the first day of the period.
        chat({ id: "d", contactId: "p4", startedAt: "2026-12-12T20:30:00Z" }),
      ],
    })
  );
  assert.equal(fig(d, "chats").value, 3);
  assert.equal(fig(d, "chats").prior, 1);
  assert.equal(fig(d, "customers").value, 2);
  assert.equal(fig(d, "customers").prior, 1);
  assert.equal(fig(d, "chats").spark.length, 7);
  assert.equal(fig(d, "chats").spark[0], 1, "13 Dec");
  assert.equal(fig(d, "chats").spark[6], 1, "19 Dec");
});

test("reply times: the average, and the share answered within the target", () => {
  const d = buildChatDashboard(input({ reply: { averageSeconds: 540, responses: 8, withinTarget: 6, targetMinutes: 15 } }));
  assert.equal(fig(d, "response").value, 540);
  assert.equal(fig(d, "inTime").value, 75);
  assert.equal(d.targetMinutes, 15);
});

test("messages in come from the per-day counts; busy hours fill all 24 hours", () => {
  const d = buildChatDashboard(
    input({
      days: 7,
      messages: [
        { day: "2026-12-19", inbound: 5, outbound: 4 },
        { day: "2026-12-13", inbound: 2, outbound: 0 },
        { day: "2026-12-12", inbound: 9, outbound: 9 },
      ],
      hours: [
        { hour: 9, inbound: 4 },
        { hour: 21, inbound: 3 },
      ],
    })
  );
  assert.equal(fig(d, "messages").value, 7);
  assert.equal(fig(d, "messages").prior, 9);
  assert.equal(fig(d, "messages").spark[6], 5);
  assert.equal(d.hours.length, 24);
  assert.equal(d.hours[9], 4);
  assert.equal(d.hours[21], 3);
  assert.equal(d.hours[0], 0);
});

test("appointments count by when they happen, cancelled ones left out; today's confirmed ones need you", () => {
  const d = buildChatDashboard(
    input({
      bookings: [
        booking({ id: "b1" }),
        booking({ id: "b2", status: "cancelled" }),
        booking({ id: "b3", startsAt: "2026-12-10T09:00:00Z", status: "completed" }),
        booking({ id: "b4", startsAt: "2026-12-24T09:00:00Z" }),
      ],
    })
  );
  assert.equal(fig(d, "booked").value, 2, "today's and the 10th; the 24th is still to come");
  assert.equal(d.pending.bookingsToday, 1);
});

test("tasks past due need you; due soon lists past due first, then the next 7 days", () => {
  const d = buildChatDashboard(
    input({
      tasks: [
        task({ id: "t1", dueAt: "2026-12-17T09:00:00Z" }),
        task({ id: "t2", dueAt: "2026-12-22T09:00:00Z" }),
        task({ id: "t3", dueAt: "2027-01-20T09:00:00Z" }),
        task({ id: "t4", dueAt: "2026-12-15T09:00:00Z", status: "done", completedAt: "2026-12-16T09:00:00Z" }),
        task({ id: "t5", dueAt: null }),
      ],
    })
  );
  assert.equal(d.pending.overdueTasks, 1);
  assert.deepEqual(
    d.due.map((t) => [t.id, t.overdue]),
    [
      ["t1", true],
      ["t2", false],
    ]
  );
});

test("open chats nobody owns need an admin; closed ones do not", () => {
  const d = buildChatDashboard(
    input({
      chats: [chat({ id: "a" }), chat({ id: "b", assigneeId: "e1" }), chat({ id: "c", closedAt: "2026-12-18T12:00:00Z" })],
    })
  );
  assert.equal(d.pending.unassigned, 1);
  assert.equal(fig(d, "open"), undefined, "seven figures, as REM");
  assert.equal(d.openChats, 2);
});

test("channels: the period's chats per channel, busiest first, with how many came from an ad", () => {
  const d = buildChatDashboard(
    input({
      chats: [
        chat({ id: "a", channel: "instagram", fromAd: true }),
        chat({ id: "b", channel: "whatsapp" }),
        chat({ id: "c", channel: "whatsapp", fromAd: true }),
        chat({ id: "d", channel: "email", startedAt: "2026-10-01T08:00:00Z" }),
      ],
    })
  );
  assert.deepEqual(d.channels, [
    { channel: "whatsapp", chats: 2, fromAd: 1 },
    { channel: "instagram", chats: 1, fromAd: 1 },
  ]);
});

test("funnel: the period's new chats, answered by a person, booked, became customers", () => {
  const d = buildChatDashboard(
    input({
      chats: [
        chat({ id: "a", contactId: "p1", answeredAt: "2026-12-18T08:05:00Z", customerAt: "2026-12-18T10:00:00Z" }),
        chat({ id: "b", contactId: "p2", answeredAt: "2026-12-18T08:05:00Z" }),
        chat({ id: "c", contactId: "p3" }),
      ],
      bookings: [booking({ contactId: "p1" }), booking({ id: "b9", contactId: "p3", status: "cancelled" })],
    })
  );
  assert.deepEqual(
    d.funnel.map((f) => [f.step, f.chats]),
    [
      ["started", 3],
      ["answered", 2],
      ["booked", 1],
      ["customer", 1],
    ]
  );
});

test("live activity: the last 7 days of new chats, appointments booked, tasks done and chats closed, newest first", () => {
  const d = buildChatDashboard(
    input({
      chats: [chat({ id: "a", startedAt: "2026-12-18T08:00:00Z", closedAt: "2026-12-19T08:00:00Z" }), chat({ id: "old", startedAt: "2026-12-01T08:00:00Z" })],
      bookings: [booking({ createdAt: "2026-12-18T09:00:00Z" })],
      tasks: [task({ status: "done", completedAt: "2026-12-18T11:00:00Z" })],
    })
  );
  assert.deepEqual(
    d.activity.map((a) => a.kind),
    ["closed", "task", "booking", "chat"]
  );
  assert.equal(d.activity[3].title, "Sara Khan");
  assert.match(d.activity[3].detail, /WhatsApp/);
});

test("this month counts from the 1st by the business's clock", () => {
  const d = buildChatDashboard(
    input({
      chats: [chat({ id: "a", startedAt: "2026-11-30T21:00:00Z" }), chat({ id: "b", startedAt: "2026-11-30T19:00:00Z", contactId: "p2" })],
      bookings: [booking({})],
    })
  );
  assert.equal(d.month.monthName, "December");
  assert.equal(d.month.chats, 1, "1 Dec 01:00 Dubai is December; 30 Nov 23:00 is not");
  assert.equal(d.month.customers, 1);
  assert.equal(d.month.booked, 1);
  assert.equal(d.month.daysLeft, 12);
});
