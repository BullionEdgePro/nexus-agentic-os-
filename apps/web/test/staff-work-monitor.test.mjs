/**
 * Staff work, as a monitor (6 Dec 2026).
 *
 * The owner: "i can browse each [staff] and see all their chat and all activity
 * make it separated tab in nexus make it reliable and creative", for "all staff
 * in all businesses". Staff work already had every person's chats and timeline;
 * it now reads like a monitor: a directory of everyone (grouped by business,
 * searchable), and one person's workspace with Chats, Activity and Overview,
 * where a chat is read in place, read-only. The person chosen is in the address
 * (?staff=), so a reload or a shared link opens the same person.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { groupStaff, splitChats, dayGroups, staffFromSearch, senderLabel } from "@/lib/staff-monitor";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const person = (over) => ({
  employeeId: "11111111-1111-4111-8111-111111111111",
  fullName: "Somebody",
  jobTitle: null,
  businessSlug: "sfs-international",
  businessName: "SFS International",
  whatsappNumber: null,
  waiting: 0,
  chats: 0,
  ...over,
});

test("the directory groups everyone by business, people with customers waiting first", () => {
  const groups = groupStaff(
    [
      person({ employeeId: "a", fullName: "Zara", businessName: "Zipicka", businessSlug: "zipicka" }),
      person({ employeeId: "b", fullName: "Atif Ali" }),
      person({ employeeId: "c", fullName: "Pooja", waiting: 3 }),
      person({ employeeId: "d", fullName: "Abdul" }),
    ],
    ""
  );
  assert.deepEqual(
    groups.map((g) => [g.businessName, g.people.map((p) => p.fullName)]),
    [
      ["SFS International", ["Pooja", "Abdul", "Atif Ali"]],
      ["Zipicka", ["Zara"]],
    ]
  );
});

test("search finds a person by name, job, business or number", () => {
  const people = [
    person({ employeeId: "a", fullName: "Atif Ali", jobTitle: "Admin", whatsappNumber: "+971 50 480 5436" }),
    person({ employeeId: "b", fullName: "Pooja", jobTitle: "Leasing agent" }),
    person({ employeeId: "c", fullName: "Zara", businessName: "Zipicka", businessSlug: "zipicka" }),
  ];
  const names = (q) => groupStaff(people, q).flatMap((g) => g.people.map((p) => p.fullName));
  assert.deepEqual(names("atif"), ["Atif Ali"]);
  assert.deepEqual(names("leasing"), ["Pooja"]);
  assert.deepEqual(names("zipicka"), ["Zara"]);
  assert.deepEqual(names("4805436"), ["Atif Ali"], "digits match a number however it is spaced");
  assert.deepEqual(names("050 480 5436"), ["Atif Ali"], "the local UAE form finds the +971 number (review fix)");
  assert.deepEqual(names("00971504805436"), ["Atif Ali"]);
  assert.deepEqual(names("nobody"), []);
});

test("review fixes: a failed refresh keeps what the admin is reading; a late answer for another business is dropped", () => {
  const page = read("app/deck/activity/page.tsx");
  // The full-page failure only when nothing has loaded yet.
  assert.match(page, /const hasData = people\.length > 0 \|\| attention !== null;/);
  assert.match(page, /loadError && !hasData \?/);
  assert.match(page, /Couldn.t refresh/);
  // Each answer checks it is still for the business on screen.
  assert.match(page, /if \(asked !== businessRef\.current\) return;/);
});

test("review fixes: the reader opens at the newest message and says when it shows only the latest 50", () => {
  const page = read("app/deck/activity/page.tsx");
  assert.match(page, /scrollTop = thread\.scrollHeight/);
  assert.match(page, /Latest 50 messages/);
  // Arabic names and messages run in their own direction.
  assert.match(page, /className="sm-msg-body" dir="auto"/);
  // A person no longer on the team is said so, and the address is cleared.
  assert.match(page, /no longer on the team/);
  // An empty directory says so plainly.
  assert.match(page, /No staff here yet/);
});

test("chats nobody has written in yet are folded away from the real ones", () => {
  const { active, notYet } = splitChats([
    { id: "1", lastAt: "2026-12-06T10:00:00Z" },
    { id: "2", lastAt: null },
    { id: "3", lastAt: "2026-12-05T10:00:00Z" },
  ]);
  assert.deepEqual(active.map((c) => c.id), ["1", "3"]);
  assert.deepEqual(notYet.map((c) => c.id), ["2"]);
});

test("activity is grouped by day in Dubai time: Today, Yesterday, then the date", () => {
  const now = new Date("2026-12-06T08:00:00Z"); // 12:00 in Dubai
  const groups = dayGroups(
    [
      { at: "2026-12-06T07:00:00Z", what: "a" },
      { at: "2026-12-05T21:00:00Z", what: "b" }, // 01:00 on the 6th in Dubai
      { at: "2026-12-05T10:00:00Z", what: "c" },
      { at: "2026-12-01T10:00:00Z", what: "d" },
    ],
    now,
    "Asia/Dubai"
  );
  assert.deepEqual(
    groups.map((g) => [g.label, g.items.map((i) => i.what)]),
    [
      ["Today", ["a", "b"]],
      ["Yesterday", ["c"]],
      ["Tue 1 Dec", ["d"]],
    ]
  );
});

test("the person chosen is read from the address, and only a real id is taken", () => {
  assert.equal(staffFromSearch("?staff=11111111-1111-4111-8111-111111111111"), "11111111-1111-4111-8111-111111111111");
  assert.equal(staffFromSearch("?staff=not-an-id"), null);
  assert.equal(staffFromSearch(""), null);
});

test("each message in the reader says who wrote it", () => {
  assert.equal(senderLabel({ direction: "inbound", senderType: "contact" }, "Sara"), "Sara");
  assert.equal(senderLabel({ direction: "inbound", senderType: "contact" }, null), "Customer");
  assert.equal(senderLabel({ direction: "outbound", senderType: "human_agent", senderName: "Pooja" }, "Sara"), "Pooja");
  assert.equal(senderLabel({ direction: "outbound", senderType: "human_agent" }, "Sara"), "Staff");
  assert.equal(senderLabel({ direction: "outbound", senderType: "ai_agent" }, "Sara"), "AI agent");
  assert.equal(senderLabel({ direction: "outbound", senderType: "system" }, "Sara"), "Nexus");
});

test("the page is a monitor: directory, three tabs, a read-only reader, and the person in the address", () => {
  const page = read("app/deck/activity/page.tsx");
  assert.match(page, /aria-label="All staff"/);
  assert.match(page, /placeholder="Find a person, a job or a number"/);
  for (const [key, tab] of [["chats", "Chats"], ["activity", "Activity"], ["overview", "Overview"]]) {
    assert.ok(page.includes(`["${key}", "${tab}"`), `no ${tab} tab`);
  }
  assert.match(page, /role="tab" aria-selected={tab === key}/);
  assert.match(page, /getMessages\(/, "a chat is read in place");
  assert.match(page, /Open in Inbox/);
  assert.doesNotMatch(page, /sendMessage|<textarea/, "the monitor never writes to a customer");
  assert.match(page, /staffFromSearch\(window\.location\.search\)/);
  assert.match(page, /history\.replaceState/);
});
