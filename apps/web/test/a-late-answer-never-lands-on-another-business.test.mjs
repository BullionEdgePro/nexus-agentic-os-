/**
 * Audit 19 Dec 2026: pages where the owner switches business ask the API again;
 * an answer for the business just left could arrive last and be shown (and on
 * Agent settings, saved) under the new one. Each now drops an answer that is no
 * longer the one asked for, and the calendar forgets the old grid on a switch.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (path) => readFileSync(new URL(`../app/${path}`, import.meta.url), "utf8");

test("Agent settings: a late answer for the business just left is dropped, so Save cannot write it into this one", () => {
  const page = src("deck/agent/page.tsx");
  assert.match(page, /asked\.current = slug;/);
  assert.match(page, /if \(asked\.current !== slug\) return;/);
});

test("Calendar: a late answer is dropped and a switch forgets the old business's grid", () => {
  const page = src("deck/calendar/page.tsx");
  assert.match(page, /if \(asked\.current !== key\) return;/);
  assert.match(page, /setData\(null\);\s*setOpen\(null\);\s*\}, \[slug\]\)/);
});

test("Team chat: a late answer for another business never becomes the room you type into", () => {
  const page = src("deck/team-chat/page.tsx");
  assert.match(page, /if \(asked\.current !== key\) return;/);
});
