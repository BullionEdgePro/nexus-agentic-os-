// What to do next for one unit on Bayut and dubizzle (23 Nov 2026): the steps,
// in order, from what is wanted AND ready against what Bayut holds. A publish is
// asked once and then waited for; a refusal waits for a change; no portal is
// published twice within 24 hours.
//
// Spec: docs/superpowers/specs/2026-11-23-bayut-connection-design.md §9
import { test } from "node:test";
import assert from "node:assert/strict";
import { bayutNextSteps, bayutPublishRefusal, SCHEDULED_JOBS, JOB_STALE_AFTER_SECONDS } from "@nexus/shared";

const now = new Date("2026-11-23T12:00:00Z");
const hoursAgo = (h) => new Date(now.getTime() - h * 3600_000).toISOString();
const both = ["bayut", "dubizzle"];
const should = (portals, fingerprint = "f1") => ({ portals, fingerprint });
const row = (state = null, publishedAt = null) => ({ state, publishedAt });
const remote = (ref, fingerprint, bayut = row(), dubizzle = row()) => ({ ref, fingerprint, portals: { bayut, dubizzle } });

test("a unit never sent is created, then published where wanted", () => {
  assert.deepEqual(bayutNextSteps(should(both), remote(null, null), now), [
    { kind: "create" },
    { kind: "publish", portals: ["bayut", "dubizzle"] },
  ]);
});

test("a changed listing is updated, then published where not live", () => {
  assert.deepEqual(bayutNextSteps(should(both, "f1"), remote("95", "f0", row("live"), row(null)), now), [
    { kind: "update" },
    { kind: "publish", portals: ["dubizzle"], add: true },
  ]);
});

test("an unchanged listing publishes only what is not live or pending", () => {
  assert.deepEqual(bayutNextSteps(should(both), remote("95", "f1", row("pending"), row("unpublished")), now), [
    { kind: "publish", portals: ["dubizzle"], add: true },
  ]);
});

test("a pending publish is waited for, never repeated", () => {
  assert.deepEqual(bayutNextSteps(should(["bayut"]), remote("95", "f1", row("pending", hoursAgo(72))), now), []);
  // a draft that has a publish behind it is treated the same way
  assert.deepEqual(bayutNextSteps(should(["bayut"]), remote("95", "f1", row("draft", hoursAgo(72))), now), []);
  // a draft never published is ready to publish
  assert.deepEqual(bayutNextSteps(should(["bayut"]), remote("95", "f1", row("draft")), now), [
    { kind: "publish", portals: ["bayut"] },
  ]);
});

test("a pending or draft listing comes off when no longer wanted", () => {
  assert.deepEqual(bayutNextSteps(should([]), remote("95", "f1", row("pending"), row("draft")), now), [
    { kind: "remove", portals: ["bayut", "dubizzle"] },
  ]);
});

test("unwanted live comes off, unpublished stays", () => {
  assert.deepEqual(bayutNextSteps(should(["bayut"]), remote("95", "f1", row("live"), row("live")), now), [
    { kind: "remove", portals: ["dubizzle"] },
  ]);
  assert.deepEqual(bayutNextSteps(should(["bayut"]), remote("95", "f1", row("live"), row("unpublished")), now), []);
});

test("a refusal waits for a change", () => {
  assert.deepEqual(bayutNextSteps(should(["bayut"], "f1"), remote("95", "f1", row("refused")), now), []);
  assert.deepEqual(bayutNextSteps(should(["bayut"], "f2"), remote("95", "f1", row("refused")), now), [
    { kind: "update" },
    { kind: "publish", portals: ["bayut"] },
  ]);
});

test("never published twice within 24 hours", () => {
  assert.deepEqual(bayutNextSteps(should(["bayut"]), remote("95", "f1", row("failed", hoursAgo(2))), now), []);
  assert.deepEqual(bayutNextSteps(should(["bayut"]), remote("95", "f1", row("failed", hoursAgo(25))), now), [
    { kind: "publish", portals: ["bayut"] },
  ]);
});

test("nothing wanted and nothing held gives nothing", () => {
  assert.deepEqual(bayutNextSteps(should([], null), remote(null, null), now), []);
  assert.deepEqual(bayutNextSteps(should([]), remote("95", "f1", row("unpublished"), row(null)), now), []);
});

// 7 Dec 2026: Bayut takes the portals list only when a listing is first published. A portal
// added to a listing already published elsewhere goes on with its own call, or Bayut answers
// "The selected product already exists" (GOLF GRAND's dubizzle, 7 Dec).
test("a portal added while the other is live or waiting on Bayut is its own add", () => {
  const published = hoursAgo(1);
  // Bayut published an hour ago; dubizzle was refused, so it waits for a change, then is added on its own
  assert.deepEqual(bayutNextSteps(should(both), remote("95", "f1", row("pending", published), row("refused")), now), []);
  assert.deepEqual(bayutNextSteps(should(both, "f2"), remote("95", "f1", row("pending", published), row("refused")), now), [
    { kind: "update" },
    { kind: "publish", portals: ["dubizzle"], add: true },
  ]);
  // a draft with a publish behind it is waiting too
  assert.deepEqual(bayutNextSteps(should(both), remote("95", "f1", row("draft", hoursAgo(30)), row(null)), now), [
    { kind: "publish", portals: ["dubizzle"], add: true },
  ]);
  // taken off both earlier, wanted on both again: published again together, as before
  assert.deepEqual(
    bayutNextSteps(should(both), remote("95", "f1", row("unpublished", hoursAgo(72)), row("unpublished", hoursAgo(72))), now),
    [{ kind: "publish", portals: ["bayut", "dubizzle"] }]
  );
});

test("a first publish of both portals is still one call with the list", () => {
  assert.deepEqual(bayutNextSteps(should(both), remote("95", "f1", row("draft"), row("draft")), now), [
    { kind: "publish", portals: ["bayut", "dubizzle"] },
  ]);
  // a publish that failed before anything went on is still a first publish
  assert.deepEqual(bayutNextSteps(should(["bayut"]), remote("95", "f1", row("failed", hoursAgo(25))), now), [
    { kind: "publish", portals: ["bayut"] },
  ]);
});

// SFS's live account, 7 Dec 2026: {portals:[bayut]} was accepted; {portals:[bayut,dubizzle]} was refused
// "This product is currently unavailable to agencies on an Exposure-based plan."; adding dubizzle after
// Bayut was refused "The selected product already exists." On that plan Bayut's publish carries dubizzle.
test("an Exposure-plan refusal of both portals is asked again for Bayut alone", () => {
  const msg = "This product is currently unavailable to agencies on an Exposure-based plan. product: This product is currently unavailable to agencies on an Exposure-based plan.";
  assert.deepEqual(bayutPublishRefusal({ kind: "publish", portals: ["bayut", "dubizzle"] }, msg), { retry: ["bayut"] });
  // Bayut alone refused that way: nothing smaller to ask
  assert.equal(bayutPublishRefusal({ kind: "publish", portals: ["bayut"] }, msg), null);
  assert.equal(bayutPublishRefusal({ kind: "publish", portals: ["bayut", "dubizzle"] }, "Price is too low"), null);
});

test("adding a portal Bayut says already exists means it is on already", () => {
  const msg = "The selected product already exists. (and 1 more error) product: The selected product already exists.";
  assert.equal(bayutPublishRefusal({ kind: "publish", portals: ["dubizzle"], add: true }, msg), "attached");
  // a first publish told that is not taken as done
  assert.equal(bayutPublishRefusal({ kind: "publish", portals: ["dubizzle"] }, msg), null);
});

test("the Bayut sync is a scheduled job, stale after 45 minutes", () => {
  assert.ok(SCHEDULED_JOBS.includes("bayut-sync"));
  assert.equal(JOB_STALE_AFTER_SECONDS["bayut-sync"], 2700);
});
