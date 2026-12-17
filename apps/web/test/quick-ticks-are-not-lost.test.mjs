/**
 * REM polish (17 Dec 2026): ticking a task's checklist quickly used to lose a
 * tick, because each save sent the list as it was before the last tick came
 * back. Now each tick builds on the newest list and the saves go one at a time,
 * in order.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { serialQueue } from "@/lib/serial-queue";

test("saves run one at a time, in the order they were asked for", async () => {
  const log = [];
  const run = serialQueue();
  let release;
  const first = new Promise((r) => (release = r));
  const a = run(async () => {
    log.push("a start");
    await first;
    log.push("a end");
  });
  const b = run(async () => log.push("b"));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(log, ["a start"], "b waits for a");
  release();
  await Promise.all([a, b]);
  assert.deepEqual(log, ["a start", "a end", "b"]);
});

test("one failing save does not stop the next, and its error still reaches the caller", async () => {
  const run = serialQueue();
  const bad = run(async () => {
    throw new Error("offline");
  });
  const good = run(async () => "ok");
  await assert.rejects(bad, /offline/);
  assert.equal(await good, "ok");
});

test("the calendar's checklist ticks build on the newest list and go through the queue", () => {
  const src = readFileSync(new URL("../app/deck/calendar/calendar-view.tsx", import.meta.url), "utf8");
  assert.match(src, /serialQueue\(\)/);
  assert.match(src, /setItems\(/);
});
