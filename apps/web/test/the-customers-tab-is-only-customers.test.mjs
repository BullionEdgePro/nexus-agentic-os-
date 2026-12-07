/**
 * The Customers tab (7 Dec 2026).
 *
 * The owner: "customer tab remove all unnecessary contact their make only
 * customer from bayut, meta, dubizle, came for outsource … be good for
 * everything like professional crm dont put any uneccessary things".
 *
 * The page lists real outside customers by where they came from (chips with
 * counts), pages through them, lets a staff member confirm chats on their own
 * number, and keeps the admin-only extras (scores, memory, exports, "Nobody's
 * yet") away from staff.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cameFromLine, followUpLine } from "@/lib/customers";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = read("app/deck/customers/page.tsx");
const list = read("app/deck/customers/customer-list.tsx");
const api = read("lib/api.ts");
const AT = "2026-12-03T08:00:00Z";

test("the came-from line names the portal, the unit and the day", () => {
  assert.equal(cameFromLine({ kind: "bayut", detail: "SFS-1023" }, "SFS-1023", AT), "Came from Bayut · SFS-1023 · 3 Dec");
  assert.equal(cameFromLine({ kind: "dubizzle", detail: null }, null, AT), "Came from dubizzle · 3 Dec");
  assert.equal(cameFromLine({ kind: "property_finder", detail: null }, null, AT), "Came from Property Finder · 3 Dec");
  assert.equal(cameFromLine({ kind: "staff_link", detail: "Rida Komal" }, null, AT), "Came from Rida Komal's link · 3 Dec");
  assert.equal(cameFromLine({ kind: "ad", detail: "Damac Lagoons" }, null, AT), "Came from a Meta ad · Damac Lagoons · 3 Dec");
  assert.equal(cameFromLine({ kind: "campaign", detail: "lagoons_launch" }, null, AT), "Came from a campaign · lagoons_launch · 3 Dec");
  assert.equal(cameFromLine({ kind: "whatsapp", detail: null }, null, AT), "Came from WhatsApp · 3 Dec");
  assert.equal(cameFromLine({ kind: "staff_number", detail: "Pooja" }, null, AT), "Came from Pooja's number · 3 Dec");
});

test("the day is Dubai's, not the browser's", () => {
  assert.equal(cameFromLine({ kind: "whatsapp", detail: null }, null, "2026-12-03T21:30:00Z"), "Came from WhatsApp · 4 Dec");
});

test("the page reads the Customers list, not the old contacts list", () => {
  assert.match(api, /export function getCustomers\(/);
  assert.match(api, /\/customers\?\$\{/);
  assert.match(api, /export function confirmCustomer\(/);
  assert.match(api, /export function markNotCustomer\(/);
  assert.match(page + list, /getCustomers\(/);
  assert.doesNotMatch(page, /getContacts\(/);
});

test("the chips are the shared ones, with counts, and an empty chip is hidden", () => {
  assert.match(list, /CUSTOMER_CHIPS/);
  assert.match(list, /counts\[[a-z.]+chip\] > 0|counts\[chip\.chip\] > 0/);
});

test("the admin's extras sit behind the admin check", () => {
  assert.match(list, /isOperator && \(?[a-z.]*nobodys/i);
  assert.match(list, /Nobody's yet/);
  assert.match(page, /isOperator \? \(\s*<div className="cu-export">/);
  assert.match(page, /isOperator \? \(\s*<details className="cu-more">/);
  assert.match(page, /How they have been scored/);
  const more = page.indexOf('<details className="cu-more">');
  assert.ok(page.indexOf("How they have been scored") > more, "scores are under More");
  assert.ok(page.indexOf("What this platform remembers") > more, "memory is under More");
});

test("the list pages and says how many there are", () => {
  assert.match(list, /Showing /);
  assert.match(list, / of /);
  assert.match(list, /Show more/);
});

test("a chat on your number can be confirmed or set aside from the list", () => {
  assert.match(list, /on your number to confirm/);
  assert.match(list, /confirmCustomer\(/);
  assert.match(list, /markNotCustomer\(/);
  assert.match(list, />\s*Customer\s*</);
  assert.match(list, />\s*Not a customer\s*</);
});

test("the detail says where they came from and opens the unit's card", () => {
  assert.match(page, /cameFromLine\(/);
  assert.match(page, /\/deck\/workflow\?card=/);
});

test("a failed refresh keeps the list and says so", () => {
  assert.match(list, /Couldn't refresh/);
  assert.match(list, /LoadFailed/);
});

test("a failed load for another business, chip or search never shows the last one's rows", () => {
  // The stale-data rule of 26 Nov: another view's numbers under this one's name.
  // A failed refresh of the SAME view keeps its rows; any other view shows the error alone.
  assert.match(list, /const key = `\$\{business\}\|\$\{filter\}\|\$\{search\}`;/);
  assert.match(list, /setLoadedKey\(/);
  assert.match(list, /if \(!data \|\| \(loadError && loadedKey !== key\)\) \{/);
  assert.match(list, /setData\(null\)/, "a new business starts empty, not on the last one's rows");
});

test("a follow-up says when it is due, or how late it is — never 'ago' for a future one", () => {
  // Found in the preview: a follow-up due in 20 hours read "Follow-up 0m ago".
  const NOW = Date.parse("2026-12-07T08:00:00Z");
  const at = (h) => new Date(NOW + h * 3600e3).toISOString();
  assert.deepEqual(followUpLine(at(0.5), NOW), { text: "Follow-up in 30m", late: false });
  assert.deepEqual(followUpLine(at(20), NOW), { text: "Follow-up in 20h", late: false });
  assert.deepEqual(followUpLine(at(72), NOW), { text: "Follow-up in 3d", late: false });
  assert.deepEqual(followUpLine(at(-2), NOW), { text: "Follow-up overdue 2h", late: true });
  assert.deepEqual(followUpLine(at(-0.2), NOW), { text: "Follow-up overdue 12m", late: true });
  assert.match(list, /followUpLine\(row\.nextFollowUpAt\)/);
});

test("the chip you are on stays on screen when its count reaches 0", () => {
  // Found in the preview: after the last chat was confirmed, "To confirm" vanished while
  // still selected, so no chip was lit. The portal chips already keep the active one.
  assert.match(list, /isOperator && \(data\.nobodys \|\| filter === "nobodys"\)/);
  assert.match(list, /isOperator && \(data\.toConfirm > 0 \|\| confirming\)/);
});
