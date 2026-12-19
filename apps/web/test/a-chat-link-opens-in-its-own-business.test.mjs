/**
 * Audit 19 Dec 2026: the owner clicked Reply on an SFS customer (Needs
 * attention, My Day, Customers, the Workspace) and landed on the Zipicka inbox
 * with no chat open. The link was read before the page knew the businesses the
 * person can see, so ?business= was thrown away; and most links name only the
 * chat. The inbox now waits until it knows, and asks the chat which business
 * serves it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const inbox = readFileSync(new URL("../app/inbox/page.tsx", import.meta.url), "utf8");
const api = readFileSync(new URL("../lib/api.ts", import.meta.url), "utf8");

test("the link is read only once the businesses this person can see are known", () => {
  const effect = inbox.slice(inbox.indexOf("if (applied.current) return;") - 200, inbox.indexOf("}, [params"));
  assert.match(effect, /if \(!known\) return;/);
  assert.match(inbox, /\}, \[params, known\]\);/);
});

test("a link naming only the chat opens it in the business that serves it", () => {
  assert.match(inbox, /getConversationDetails\(conversation\)/);
  assert.match(inbox, /servingSlug/);
  assert.match(api, /servingSlug: string \| null;/);
});
