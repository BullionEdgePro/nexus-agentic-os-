/**
 * Audit 19 Dec 2026 (B6): "Messages today · since midnight" on the owner's
 * dashboard used `current_date`, which is the database's UTC day: in Dubai the
 * count restarted at 04:00. It now starts at Dubai midnight.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../../../packages/db/src/metrics.ts", import.meta.url), "utf8");

test("messages today are counted from Dubai midnight, not the database's UTC day", () => {
  assert.doesNotMatch(SRC, /from messages where created_at >= current_date/);
  assert.match(SRC, /from messages where created_at >= \(date_trunc\('day', now\(\) at time zone 'Asia\/Dubai'\) at time zone 'Asia\/Dubai'\)/);
});
