/**
 * The calendar's rules (16 Dec 2026): which days a day, week or month shows,
 * where an entry falls in the business's own time zone, and a task's plan —
 * priority, colour label, checklist and the people helping.
 * Spec: docs/superpowers/specs/2026-12-16-calendar-and-tasks-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarRange, moveAnchor, dayOf, placeEntries, parseChecklist, taskProgress, parseTaskPlan, parseMove } from "@nexus/shared";

test("a week runs Monday to Sunday; a month shows whole weeks; a day is one day", () => {
  const week = calendarRange("week", "2026-12-16");
  assert.deepEqual(week.days, ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
  assert.equal(week.from, "2026-12-14");
  assert.equal(week.to, "2026-12-21");

  const month = calendarRange("month", "2026-12-16");
  assert.equal(month.days[0], "2026-11-30");
  assert.equal(month.days.at(-1), "2027-01-03");
  assert.equal(month.days.length, 35);
  assert.equal(month.to, "2027-01-04");

  assert.deepEqual(calendarRange("day", "2026-12-16").days, ["2026-12-16"]);
});

test("next and back move by a day, a week, or to the first of the next month", () => {
  assert.equal(moveAnchor("day", "2026-12-31", 1), "2027-01-01");
  assert.equal(moveAnchor("week", "2026-12-16", -1), "2026-12-09");
  assert.equal(moveAnchor("month", "2026-12-16", 1), "2027-01-01");
  assert.equal(moveAnchor("month", "2026-01-31", -1), "2025-12-01");
});

test("an entry falls on the business's own day, not the server's", () => {
  assert.equal(dayOf("2026-12-16T21:30:00Z", "Asia/Dubai"), "2026-12-17");
  assert.equal(dayOf("2026-12-16T19:30:00Z", "Asia/Dubai"), "2026-12-16");
  const placed = placeEntries(
    [
      { id: "b", start: "2026-12-16T10:00:00Z" },
      { id: "a", start: "2026-12-16T06:00:00Z" },
      { id: "c", start: "2026-12-16T21:00:00Z" },
    ],
    ["2026-12-16", "2026-12-17"],
    "Asia/Dubai"
  );
  assert.deepEqual(placed["2026-12-16"].map((e) => e.id), ["a", "b"]);
  assert.deepEqual(placed["2026-12-17"].map((e) => e.id), ["c"]);
});

test("a checklist keeps up to 30 short items; progress is the share done", () => {
  assert.deepEqual(parseChecklist([{ text: " Get keys ", done: true }, { text: "", done: false }, { text: "Photos" }]), {
    checklist: [{ text: "Get keys", done: true }, { text: "Photos", done: false }],
  });
  assert.match(parseChecklist(Array.from({ length: 31 }, (_, i) => ({ text: `x${i}` }))).error, /30/);
  assert.match(parseChecklist([{ text: "y".repeat(141) }]).error, /140/);
  assert.equal(taskProgress([]), null);
  assert.equal(taskProgress([{ text: "a", done: true }, { text: "b", done: false }, { text: "c", done: false }, { text: "d", done: false }]), 25);
});

test("a task plan: known priority and colour, real helpers, no one twice", () => {
  const h = "11111111-0000-4000-8000-000000000001";
  assert.deepEqual(parseTaskPlan({ priority: "urgent", label: "red", helperIds: [h, h] }), { plan: { priority: "urgent", label: "red", helperIds: [h] } });
  assert.deepEqual(parseTaskPlan({ label: null }), { plan: { label: null } });
  assert.match(parseTaskPlan({ priority: "asap" }).error, /priority/i);
  assert.match(parseTaskPlan({ label: "pink" }).error, /colour/i);
  assert.match(parseTaskPlan({ helperIds: ["nope"] }).error, /person/i);
  assert.match(parseTaskPlan({ helperIds: Array.from({ length: 11 }, (_, i) => `11111111-0000-4000-8000-${String(i).padStart(12, "0")}`) }).error, /10/);
  assert.match(parseTaskPlan({}).error, /Nothing/);
});

test("moving an appointment needs a start before its end and at most 12 hours long", () => {
  assert.deepEqual(parseMove({ startsAt: "2026-12-17T06:00:00Z", endsAt: "2026-12-17T07:00:00Z" }), {
    move: { startsAt: "2026-12-17T06:00:00.000Z", endsAt: "2026-12-17T07:00:00.000Z" },
  });
  assert.match(parseMove({ startsAt: "2026-12-17T07:00:00Z", endsAt: "2026-12-17T06:00:00Z" }).error, /end after/);
  assert.match(parseMove({ startsAt: "soon", endsAt: "later" }).error, /date/);
  assert.match(parseMove({ startsAt: "2026-12-17T00:00:00Z", endsAt: "2026-12-17T13:00:00Z" }).error, /12 hours/);
});
