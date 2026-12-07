/**
 * The Customers route only ever shows the viewer's own (7 Dec 2026).
 *
 * The list itself (who is a customer, who may see them) is proven against a
 * real database in the-customers-tab-is-only-customers.test.mjs. This file
 * pins the route: the viewer comes from the signed-in scope, never from the
 * request; a filter is checked against the known list; "Nobody's yet" is an
 * admin's; and marking someone "not a customer" checks they are the viewer's
 * before anything changes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../src/routes/contacts.ts", import.meta.url), "utf8");
const handler = (path, method = "get") => {
  const start = source.indexOf(`contactsRoute.${method}("${path}"`);
  assert.ok(start >= 0, `${method.toUpperCase()} ${path} exists`);
  const next = source.indexOf("contactsRoute.", start + 10);
  return source.slice(start, next === -1 ? undefined : next);
};

test("the list is the viewer's own, by scope", () => {
  const list = handler("/:slug/customers");
  assert.match(list, /listCustomers\(organization\.id, \{[^}]*viewer: ownedBy\(c\)/s);
  assert.doesNotMatch(list, /c\.req\.query\("viewer"\)/);
  assert.match(list, /CUSTOMER_FILTERS\.includes/);
  assert.match(list, /"Unknown filter"/);
});

test("Nobody's yet is refused to a staff member", () => {
  const list = handler("/:slug/customers");
  assert.match(list, /filter === "nobodys" && viewer/);
  assert.match(list, /400/);
});

test("confirming is the viewer's own and says when nothing was theirs", () => {
  const confirm = handler("/:slug/customers/:contactId/confirm", "post");
  assert.match(confirm, /confirmCustomer\(organization\.id, c\.req\.param\("contactId"\), ownedBy\(c\)\)/);
  assert.match(confirm, /"Not found"/);
  assert.match(confirm, /404/);
});

test("not a customer checks the person is the viewer's before marking", () => {
  const mark = handler("/:slug/customers/:contactId/not-a-customer", "post");
  const check = mark.indexOf("customerVisibleTo(");
  const write = mark.indexOf("markNotACustomer(");
  assert.ok(check >= 0 && write > check, "visibility is checked first");
  assert.match(mark, /"Not found"/);
});

test("the old contacts list stays for the pickers that use it", () => {
  assert.match(handler("/:slug/contacts"), /listContacts\(/);
});

// ---- Review fixes (7 Dec 2026) ----------------------------------------------------------------

test("staff get no scores and no remembered summary through the contact route", () => {
  // The spec keeps scores and memory for admins; the page hid them, the API did not.
  const get = handler("/:slug/contacts/:contactId");
  assert.match(
    get,
    /if \(viewer\) \{\s*return c\.json\(\{\s*contact: \{ \.\.\.contact, leadScore: null, leadPriority: null, leadCategory: null, leadHistory: \[\] \},\s*memory: null,?\s*\}\);/
  );
  assert.ok(get.indexOf("if (viewer)") < get.indexOf("getContactMemory("), "staff never cause the memory read");
});

test("only an admin can erase a remembered summary", () => {
  const del = handler("/:slug/contacts/:contactId/memory", "delete");
  const guard = del.indexOf('role !== "operator"');
  assert.ok(guard >= 0 && guard < del.indexOf("forgetContact("), "the role is checked before anything is erased");
});

test("mail from the portals themselves is a platform's, not a customer's", async () => {
  const { isPlatformSender } = await import("../src/lib/platform-senders.ts");
  for (const from of ["noreply@bayut.com", "support@propertyfinder.ae", "hello@dubizzle.com", "x@mail.bayut.com"]) {
    assert.equal(isPlatformSender(from), true, from);
  }
  assert.equal(isPlatformSender("owner@notbayut.com"), false);
});

test("a staff member's imported history keeps the customers they were already answering", () => {
  const history = readFileSync(new URL("../src/lib/whatsapp-history.ts", import.meta.url), "utf8");
  const imported = history.indexOf("importHistoryThread(");
  const confirmed = history.indexOf("confirmIfAnswered(result.conversationId)");
  assert.ok(imported >= 0 && confirmed > imported, "each imported chat is checked for a person's reply");
});
