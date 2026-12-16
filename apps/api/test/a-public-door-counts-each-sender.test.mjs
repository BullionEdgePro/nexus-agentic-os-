/**
 * QA 16 Dec 2026 (S6): a public form counts each sender. One script used to
 * make 60 fake customers an hour on one form and lock real leads out; now one
 * address gets a share of its own, and the count fails open when Redis is down.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { overPublicLimit } from "../src/lib/public-limit.ts";

function fakeRedis() {
  const counts = new Map();
  return {
    counts,
    async incr(k) {
      counts.set(k, (counts.get(k) ?? 0) + 1);
      return counts.get(k);
    },
    async expire() {
      return 1;
    },
  };
}

test("one address gets its share, then is refused; another address is not", async () => {
  const redis = fakeRedis();
  const limit = { bucket: "lead", max: 3, windowSeconds: 3600, redis };
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push(await overPublicLimit("1.2.3.4", limit));
  assert.deepEqual(seen, [false, false, false, true]);
  assert.equal(await overPublicLimit("5.6.7.8", limit), false);
});

test("Redis down: nobody is refused", async () => {
  const broken = { incr: async () => { throw new Error("down"); }, expire: async () => 1 };
  assert.equal(await overPublicLimit("1.2.3.4", { bucket: "lead", max: 1, windowSeconds: 60, redis: broken }), false);
});
