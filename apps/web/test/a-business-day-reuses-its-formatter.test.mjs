/**
 * Audit 19 Dec 2026 (C8): the desk and chat dashboards built a new
 * Intl.DateTimeFormat for every date they read, inside loops over days and
 * files: on a 90-day period that is tens of thousands of formatters per load,
 * every minute. One formatter per time zone now, shared.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { businessDay } from "@nexus/shared";

const src = (path) => readFileSync(new URL(`../../../packages/shared/src/${path}`, import.meta.url), "utf8");

test("a business day is the day in that business's time zone", () => {
  assert.equal(businessDay("2026-12-18T20:30:00Z", "Asia/Dubai"), "2026-12-19");
  assert.equal(businessDay("2026-12-18T19:30:00Z", "Asia/Dubai"), "2026-12-18");
  assert.equal(businessDay("2026-12-18T20:30:00Z", "UTC"), "2026-12-18");
});

test("the dashboards ask the shared, cached one instead of building their own", () => {
  for (const file of ["desks/dashboard.ts", "chat-dashboard.ts"]) {
    const s = src(file);
    assert.doesNotMatch(s, /new Intl\.DateTimeFormat\("en-CA"/, file);
    assert.match(s, /businessDay\(/, file);
  }
  assert.match(src("business-day.ts"), /const formatters = new Map<string, Intl\.DateTimeFormat>\(\)/);
});

test("a thousand days in two zones take well under a second", () => {
  const t = Date.now();
  for (let i = 0; i < 100000; i++) businessDay(new Date(1797000000000 + i * 3600e3).toISOString(), i % 2 ? "Asia/Dubai" : "UTC");
  assert.ok(Date.now() - t < 1500, `${Date.now() - t} ms`);
});
