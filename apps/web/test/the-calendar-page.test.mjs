/**
 * The Calendar page (16 Dec 2026): tasks and appointments by day, week or
 * month in colour, with done, cancelled and moved shown plainly; one entry's
 * window holds a task's priority, colour, checklist and helpers, or an
 * appointment's colour and new time.
 * Spec: docs/superpowers/specs/2026-12-16-calendar-and-tasks-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { CalendarGrid, EntryPanel, moveFrom } from "@/app/deck/calendar/calendar-view";

const entry = (over) => ({
  kind: "task", id: "t1", title: "Send floor plan", start: "2026-12-16T06:00:00.000Z", end: null, status: "open", label: "green",
  priority: "urgent", checklist: [{ text: "Keys", done: true }, { text: "Photos", done: false }], progress: 50, people: ["Aisha Khan", "Bilal"],
  ownerId: "e1", helperIds: ["e2"], contactName: "Sara Khan", rescheduledCount: 0, ...over,
});
const viewing = entry({ kind: "appointment", id: "b1", title: "Viewing JVC", start: "2026-12-17T06:00:00.000Z", end: "2026-12-17T07:00:00.000Z",
  status: "confirmed", label: "purple", priority: null, checklist: [], progress: null, people: ["Aisha Khan"], helperIds: [], rescheduledCount: 1 });
const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];

test("the week: each day with its entries, times in Dubai time, colours and states", () => {
  const html = renderToStaticMarkup(
    createElement(CalendarGrid, {
      view: "week", days, timezone: "Asia/Dubai", today: "2026-12-16", onOpen: () => {},
      entries: [entry({}), viewing, entry({ id: "t2", title: "Old call", status: "done", label: null }), entry({ id: "t3", title: "Dropped", status: "cancelled" })],
    })
  );
  for (const s of ["Mon 14", "Wed 16", "Send floor plan", "10:00", "Viewing JVC", "Moved", "Urgent", "50%", "cal-l-green", "cal-l-purple", "cal-today", "cal-done", "cal-off"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
});

test("the month: whole weeks, at most three entries a day then 'more'", () => {
  const many = [1, 2, 3, 4].map((n) => entry({ id: `m${n}`, title: `Task ${n}` }));
  const html = renderToStaticMarkup(
    createElement(CalendarGrid, { view: "month", days: Array.from({ length: 35 }, (_, i) => new Date(Date.UTC(2026, 10, 30 + i)).toISOString().slice(0, 10)), timezone: "Asia/Dubai", today: "2026-12-16", onOpen: () => {}, entries: many, month: "2026-12" })
  );
  assert.ok(html.includes("Task 3"));
  assert.ok(!html.includes("Task 4"));
  assert.ok(html.includes("+1 more"));
  assert.ok(html.includes("cal-out"), "days outside the month are dimmed");
});

test("a task's window: priority, colour, checklist with progress, helpers, done and cancel", () => {
  const html = renderToStaticMarkup(
    createElement(EntryPanel, { entry: entry({}), timezone: "Asia/Dubai", team: [{ id: "e1", fullName: "Aisha Khan" }, { id: "e2", fullName: "Bilal" }, { id: "e3", fullName: "Carl" }], onPlan: async () => {}, onMove: async () => {}, onLabel: async () => {}, onStatus: async () => {}, onClose: () => {} })
  );
  for (const s of ["Send floor plan", "Sara Khan", "Low", "Normal", "High", "Urgent", "Colour", "Checklist", "Keys", "Photos", "1 of 2 done", "Add an item", "Helping", "Carl", "Mark done", "Cancel task"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
});

test("an appointment's window: colour, a new time, done, no show and cancel", () => {
  const html = renderToStaticMarkup(
    createElement(EntryPanel, { entry: viewing, timezone: "Asia/Dubai", team: [], onPlan: async () => {}, onMove: async () => {}, onLabel: async () => {}, onStatus: async () => {}, onClose: () => {} })
  );
  for (const s of ["Viewing JVC", "10:00 – 11:00", "Moved once", "Colour", "Move to", "Mark done", "No show", "Cancel appointment"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  assert.ok(!html.includes("Checklist"));
});

test("QA W5: a new time with a blank day or time says what is missing, never throws", () => {
  assert.deepEqual(moveFrom("", "10:00", "11:00", "Asia/Dubai"), { error: "Pick the day, the start and the end." });
  assert.deepEqual(moveFrom("2026-12-19", "", "11:00", "Asia/Dubai"), { error: "Pick the day, the start and the end." });
  assert.deepEqual(moveFrom("2026-12-19", "11:00", "10:00", "Asia/Dubai"), { error: "The end has to be after the start." });
  assert.deepEqual(moveFrom("2026-12-19", "10:00", "11:00", "Asia/Dubai"), { move: { startsAt: "2026-12-19T06:00:00.000Z", endsAt: "2026-12-19T07:00:00.000Z" } });
});
