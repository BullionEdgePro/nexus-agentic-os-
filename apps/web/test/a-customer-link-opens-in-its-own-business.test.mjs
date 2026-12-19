/**
 * Audit 19 Dec 2026 (B2): the owner's links into Customers opened Zipicka.
 * "Chats and notes" on Clients names ?business=sfs-international, and the
 * Customers page never read it; "Open person" on Needs attention named no
 * business at all. Both now open the person in the business they belong to.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pageBusinessFor, askedBusiness } from "@/lib/business-tabs";
import { attentionAction } from "@/lib/attention";

const owner = { known: true, isOperator: true, mySlug: null };
const seen = [{ slug: "zipicka" }, { slug: "sfs-international" }];

test("an owner's page opens on the business the link names, if they can see it", () => {
  assert.equal(askedBusiness("sfs-international", seen), "sfs-international");
  assert.equal(askedBusiness("nope", seen), null);
  assert.equal(askedBusiness(null, seen), null);
  assert.equal(pageBusinessFor(owner, askedBusiness("sfs-international", seen), "zipicka").business, "sfs-international");
  const src = readFileSync(new URL("../lib/business-tabs.tsx", import.meta.url), "utf8");
  assert.match(src, /get\("business"\)/, "usePageBusiness reads the link's business");
});

test("'Open person' names the business the item belongs to", () => {
  const item = { kind: "tagged", id: "c1", conversationId: null, contactId: "c1", name: "Sara", chip: null, problem: null, reason: null, at: "2026-12-19T10:00:00Z", isClient: false };
  assert.equal(attentionAction(item, "sfs-international").href, "/deck/customers?contact=c1&business=sfs-international");
  const src = readFileSync(new URL("../app/deck/operators/staff-attention.tsx", import.meta.url), "utf8");
  assert.match(src, /attentionAction\(item, business\)/);
});

test("a member of staff imports into their own book, never into nobody's (audit 19 Dec 2026, B8)", () => {
  const src = readFileSync(new URL("../app/deck/customers/page.tsx", import.meta.url), "utf8");
  assert.match(src, /ownBook=\{\s*!isOperator && !businessAdmin && myEmployeeId \? \{ employeeId: myEmployeeId \} : undefined\s*\}/);
});
