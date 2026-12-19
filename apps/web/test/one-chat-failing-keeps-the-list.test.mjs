/**
 * Audit 19 Dec 2026 (A2): opening one chat that failed (say, just handed to a
 * colleague: 404) wrote the LIST's error, so the whole chat list was replaced
 * by "Could not load conversations" until a reload, and the thread said
 * nothing. Opening a chat also wiped a real list failure. Each now has its own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const STORE = readFileSync(new URL("../lib/store.ts", import.meta.url), "utf8");
const PAGE = readFileSync(new URL("../app/inbox/page.tsx", import.meta.url), "utf8");
const body = (name) => STORE.slice(STORE.indexOf(`${name}: async`), STORE.indexOf("\n  },", STORE.indexOf(`${name}: async`)));

test("a chat that fails to open records its own error, never the list's", () => {
  assert.match(STORE, /threadError: string;/);
  const load = body("loadMessages");
  assert.ok(load.length > 50, "loadMessages found");
  assert.doesNotMatch(load, /loadError/);
  assert.match(load, /threadError: readableError\(err\)/);
  assert.match(load, /threadError: ""/);
});

test("the thread says it could not open; the list is left alone", () => {
  assert.match(PAGE, /useInboxStore\(\(s\) => s\.threadError\)/);
  assert.match(PAGE, /Could not open this chat\./);
  const list = PAGE.slice(PAGE.indexOf(") : loadError ? ("), PAGE.indexOf(") : loadError ? (") + 40);
  assert.doesNotMatch(list, /threadError/);
});
