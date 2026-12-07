/**
 * Needs attention for staff (7 Dec 2026, piece 2): the button and the line on
 * each item. The list itself is computed by the API; these are the words and
 * the one tap a staff member sees, so they are pinned exactly.
 *
 * NOW is 10:00 UTC, 14:00 in Dubai, where SFS works.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { attentionAction, attentionLine } from "@/lib/attention";

const NOW = new Date("2026-12-07T10:00:00Z");
const hoursBefore = (h) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

function item(over) {
  return {
    kind: "waiting",
    id: "x1",
    conversationId: null,
    name: "A customer",
    chip: null,
    problem: null,
    reason: null,
    at: NOW.toISOString(),
    isClient: false,
    ...over,
  };
}

// --- the button ---

test("a new customer and a waiting customer are answered in their chat", () => {
  for (const kind of ["new_customer", "waiting"]) {
    assert.deepEqual(attentionAction(item({ kind, conversationId: "c1" })), {
      label: "Reply",
      href: "/inbox?conversation=c1",
    });
  }
});

test("a follow-up opens Follow-ups and a viewing opens Appointments", () => {
  assert.deepEqual(attentionAction(item({ kind: "follow_up", id: "t1" })), {
    label: "Open follow-up",
    href: "/deck/tasks",
  });
  assert.deepEqual(attentionAction(item({ kind: "viewing", id: "b1" })), {
    label: "Open booking",
    href: "/deck/bookings",
  });
});

test("a unit problem opens the unit's card", () => {
  assert.deepEqual(attentionAction(item({ kind: "unit", id: "u1", problem: "refused" })), {
    label: "Open unit",
    href: "/deck/workflow?card=u1",
  });
});

test("a tagged customer opens their record; a tagged client opens the chat", () => {
  assert.deepEqual(attentionAction(item({ kind: "tagged", id: "p1", conversationId: "c9" })), {
    label: "Open person",
    href: "/deck/customers?contact=p1",
  });
  assert.deepEqual(attentionAction(item({ kind: "tagged", id: "p2", conversationId: "c9", isClient: true })), {
    label: "Open chat",
    href: "/inbox?conversation=c9",
  });
});

test("ids in a link are encoded", () => {
  assert.equal(attentionAction(item({ kind: "unit", id: "a b/c" })).href, "/deck/workflow?card=a%20b%2Fc");
  assert.equal(
    attentionAction(item({ kind: "waiting", conversationId: "c&1" })).href,
    "/inbox?conversation=c%261"
  );
});

// --- the line ---

test("a new customer says how long they have waited, late from a day", () => {
  assert.deepEqual(attentionLine(item({ kind: "new_customer", at: hoursBefore(3) }), NOW), {
    text: "New customer · waiting 3h",
    late: false,
  });
  assert.deepEqual(attentionLine(item({ kind: "new_customer", at: hoursBefore(26) }), NOW), {
    text: "New customer · waiting 1d",
    late: true,
  });
});

test("a waiting customer says how long, late from a day", () => {
  assert.deepEqual(attentionLine(item({ kind: "waiting", at: hoursBefore(5) }), NOW), {
    text: "Waiting on you · 5h",
    late: false,
  });
  assert.deepEqual(attentionLine(item({ kind: "waiting", at: hoursBefore(30) }), NOW), {
    text: "Waiting on you · 1d",
    late: true,
  });
});

test("durations: minutes under an hour, hours under a day, then whole days", () => {
  assert.equal(attentionLine(item({ kind: "waiting", at: hoursBefore(0.75) }), NOW).text, "Waiting on you · 45m");
  assert.equal(attentionLine(item({ kind: "waiting", at: hoursBefore(23.9) }), NOW).text, "Waiting on you · 23h");
  assert.equal(attentionLine(item({ kind: "waiting", at: hoursBefore(24) }), NOW).text, "Waiting on you · 1d");
  assert.equal(attentionLine(item({ kind: "waiting", at: hoursBefore(71) }), NOW).text, "Waiting on you · 2d");
});

test("a follow-up is overdue in days, or due at a Dubai clock", () => {
  assert.deepEqual(attentionLine(item({ kind: "follow_up", at: hoursBefore(48) }), NOW), {
    text: "Follow-up overdue 2d",
    late: true,
  });
  assert.deepEqual(attentionLine(item({ kind: "follow_up", at: "2026-12-07T13:00:00Z" }), NOW), {
    text: "Follow-up due 17:00",
    late: false,
  });
});

test("a viewing says today or tomorrow at a Dubai clock", () => {
  assert.equal(attentionLine(item({ kind: "viewing", at: "2026-12-07T11:30:00Z" }), NOW).text, "Viewing today 15:30");
  assert.equal(attentionLine(item({ kind: "viewing", at: "2026-12-08T07:00:00Z" }), NOW).text, "Viewing tomorrow 11:00");
});

test("a refused unit gives Bayut's reason, or says none was given", () => {
  assert.deepEqual(
    attentionLine(item({ kind: "unit", problem: "refused", reason: "Permit number does not match" }), NOW),
    { text: "Bayut refused it: Permit number does not match", late: true }
  );
  assert.equal(
    attentionLine(item({ kind: "unit", problem: "refused", reason: null }), NOW).text,
    "Bayut refused it: no reason given"
  );
});

test("a permit says when it ends, late once ended", () => {
  assert.deepEqual(attentionLine(item({ kind: "unit", problem: "permit", at: "2026-12-15T20:00:00Z" }), NOW), {
    text: "Permit ends 16 Dec",
    late: false,
  });
  assert.deepEqual(attentionLine(item({ kind: "unit", problem: "permit", at: "2026-12-01T20:00:00Z" }), NOW), {
    text: "Permit ended 2 Dec",
    late: true,
  });
});

test("a tagged person shows the tags", () => {
  assert.deepEqual(attentionLine(item({ kind: "tagged", reason: "Urgent · To do" }), NOW), {
    text: "Tagged Urgent · To do",
    late: false,
  });
});

test("the console asks the API for the staff member's own list", () => {
  const api = readFileSync(new URL("../lib/api.ts", import.meta.url), "utf8");
  assert.match(api, /export function getAttention\(/);
  assert.match(api, /\/attention\?/);
});
