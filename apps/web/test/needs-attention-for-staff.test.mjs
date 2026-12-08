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
import { attentionAction, attentionLine, staffSnoozeTimes } from "@/lib/attention";
import { bayutRefusalLine } from "@/lib/workflow/bayut-refusal";

const NOW = new Date("2026-12-07T10:00:00Z");
const hoursBefore = (h) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

function item(over) {
  return {
    kind: "waiting",
    id: "x1",
    conversationId: "c0", // a chat item carries its chat unless a test says otherwise
    contactId: null,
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

test("a chat you cannot open (nobody's yet) opens the person instead, and says why", () => {
  for (const kind of ["new_customer", "waiting"]) {
    assert.deepEqual(attentionAction(item({ kind, id: "c7", conversationId: null, contactId: "p7" })), {
      label: "Open person",
      href: "/deck/customers?contact=p7",
    });
  }
  assert.equal(
    attentionLine(item({ kind: "waiting", conversationId: null, contactId: "p7", at: hoursBefore(5) }), NOW).text,
    "Waiting on you · 5h · not assigned to you yet"
  );
  assert.equal(
    attentionLine(item({ kind: "new_customer", conversationId: null, contactId: "p7", at: hoursBefore(3) }), NOW).text,
    "New customer · waiting 3h · not assigned to you yet"
  );
});

test("a tagged client whose chat you cannot open opens the person", () => {
  assert.deepEqual(attentionAction(item({ kind: "tagged", id: "p3", conversationId: null, isClient: true })), {
    label: "Open person",
    href: "/deck/customers?contact=p3",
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

test("a refused unit gives Bayut's reason and what to fix, or says none was given (8 Dec 2026)", () => {
  assert.deepEqual(
    attentionLine(item({ kind: "unit", problem: "refused", reason: "Permit number does not match" }), NOW),
    { text: `Bayut refused it: ${bayutRefusalLine("Permit number does not match")}`, late: true }
  );
  assert.equal(
    attentionLine(item({ kind: "unit", problem: "refused", reason: null }), NOW).text,
    "Bayut refused it: Bayut gave no reason. Ask an admin to look at it."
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

// --- the staff page (Task 6) ---

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("staff and admins see the same live list; the platform checks wait behind ?view=checks (8 Dec 2026)", () => {
  const page = read("app/deck/operators/page.tsx");
  assert.match(page, /usePageBusiness\("sfs-international"\)/);
  // Everyone, once ready, gets the customers + Bayut/dubizzle list.
  assert.match(page, /!ready \? <PageLoading \/> : <StaffAttention business=\{business\} \/>/);
  // An admin picks one business (no "All businesses": the list is one business's).
  assert.match(page, /<BusinessTabs value=\{business\} includeAll=\{false\}/);
  // The old checks are opened only on purpose, by an admin.
  assert.match(page, /isOperator && view === CHECKS_VIEW\) return <AdminNeedsAttention \/>/);
  assert.match(page, /href=\{`\/deck\/operators\?view=\$\{CHECKS_VIEW\}`\}/);
  for (const marker of ["getNotReported(", "dismissFinding(", "describeSweep("]) {
    assert.ok(page.includes(marker), `the checks view still has ${marker}`);
  }
});

test("the staff inbox is called Chat (8 Dec 2026)", () => {
  assert.match(read("lib/nav.tsx"), /staffLabel: "Chat",/);
  assert.doesNotMatch(read("app/inbox/page.tsx"), /"My queue"/);
});

test("the staff list is live and has one button per item", () => {
  const src = read("app/deck/operators/staff-attention.tsx");
  assert.match(src, /getAttention\(/);
  assert.match(src, /attentionAction\(/);
  assert.match(src, /<a className="kit-btn"/);
  assert.doesNotMatch(src, /getFindings\(/);
});

test("a failed load shows the error alone; a failed refresh keeps the list with the time", () => {
  const src = read("app/deck/operators/staff-attention.tsx");
  assert.match(src, /<LoadFailed /);
  assert.match(src, /loadedKey !== key/);
  assert.ok(src.includes("Couldn't refresh — showing what loaded"));
});

test("the list re-reads every two minutes and after a snooze", () => {
  const src = read("app/deck/operators/staff-attention.tsx");
  assert.match(src, /setInterval\([\s\S]{0,80}120_000/);
  assert.match(src, /snoozeConversation\([\s\S]{0,200}await load\(/);
});

test("snooze is offered only on chats", () => {
  const src = read("app/deck/operators/staff-attention.tsx");
  assert.match(src, /const snoozable = item\.kind === "new_customer" \|\| item\.kind === "waiting"/);
  assert.match(src, /snoozable && item\.conversationId \?/);
});

test("an empty list says so with the time it was checked", () => {
  const src = read("app/deck/operators/staff-attention.tsx");
  assert.match(src, /Nothing needs you right now[\s\S]{0,120}checkedAt/);
  assert.match(src, /Showing \{data\.items\.length\} of \{data\.total\}/);
});

test("snooze times: in an hour, and tomorrow 9:00 in Dubai", () => {
  const times = staffSnoozeTimes(NOW);
  assert.deepEqual(
    times.map((t) => [t.label, t.until.toISOString()]),
    [
      ["1 hour", "2026-12-07T11:00:00.000Z"],
      ["Tomorrow 9:00", "2026-12-08T05:00:00.000Z"],
    ]
  );
  // Just before Dubai midnight, "tomorrow" is the next Dubai day, not two away.
  const late = staffSnoozeTimes(new Date("2026-12-07T19:59:00Z"));
  assert.equal(late[1].until.toISOString(), "2026-12-08T05:00:00.000Z");
  // Just after Dubai midnight (20:01 UTC), tomorrow is the day after.
  const after = staffSnoozeTimes(new Date("2026-12-07T20:01:00Z"));
  assert.equal(after[1].until.toISOString(), "2026-12-09T05:00:00.000Z");
});

test("Customers opens a person from ?contact=", () => {
  const page = read("app/deck/customers/page.tsx");
  assert.match(page, /get\("contact"\)/);
  assert.match(page, /getContact\(business, wanted\)/);
});

// --- the sidebar count (Task 7) ---

test("the sidebar count is the same list's count", () => {
  const badge = read("app/attention-badge.tsx");
  assert.match(badge, /getAttention\(/);
  assert.match(badge, /\.total/);
  assert.match(badge, /setInterval\([\s\S]{0,80}120_000/);
  const shell = read("app/console-shell.tsx");
  assert.match(
    shell,
    /item\.href === "\/deck\/operators" && role === "employee" \? <AttentionBadge slug=\{mySlug\} \/>/
  );
});

test("a failed check keeps the last count and says so", () => {
  const badge = read("app/attention-badge.tsx");
  assert.ok(badge.includes("Could not check — showing the last count"));
  // Never a dark badge standing for a real 0: nothing until a count is known.
  assert.match(badge, /if \(count === null \|\| count === 0\) return null;/);
});

test("the sidebar count follows the page at once, after a snooze too", () => {
  const page = read("app/deck/operators/staff-attention.tsx");
  assert.match(page, /window\.dispatchEvent\(new CustomEvent\(ATTENTION_EVENT, \{ detail: list\.total \}\)\)/);
  const badge = read("app/attention-badge.tsx");
  assert.match(badge, /window\.addEventListener\(ATTENTION_EVENT, /);
  assert.match(badge, /window\.removeEventListener\(ATTENTION_EVENT, /);
});
