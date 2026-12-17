/**
 * REM's dashboard (17 Dec 2026): the small rules both ends share.
 * Audit: docs/superpowers/specs/2026-12-17-rem-dashboard-audit.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { activityBucket, coolsToday, changePct, greetingAt, coachingTip, dashPeriod } from "@nexus/shared";

const now = new Date("2026-12-17T12:00:00Z");
const ago = (days, hours = 0) => new Date(now.getTime() - (days * 24 + hours) * 3600e3).toISOString();

test("hot up to 5 days since the last activity, warm 6 to 30, cold after", () => {
  assert.equal(activityBucket(ago(0), now), "hot");
  assert.equal(activityBucket(ago(5, 23), now), "hot");
  assert.equal(activityBucket(ago(6), now), "warm");
  assert.equal(activityBucket(ago(30, 5), now), "warm");
  assert.equal(activityBucket(ago(31), now), "cold");
});

test("a lead cools today at exactly 5 or 30 whole days", () => {
  assert.equal(coolsToday(ago(5, 3), now), true);
  assert.equal(coolsToday(ago(30), now), true);
  assert.equal(coolsToday(ago(4), now), false);
  assert.equal(coolsToday(ago(6), now), false);
});

test("the change against the period before is whole percent, or nothing when there is no honest comparison", () => {
  assert.equal(changePct(15, 10), 50);
  assert.equal(changePct(5, 10), -50);
  assert.equal(changePct(3, 0), null);
  assert.equal(changePct(null, 4), null);
  assert.equal(changePct(4, null), null);
});

test("the greeting follows the business's clock; the period is 7, 30 or 90 days", () => {
  assert.equal(greetingAt(9), "Good morning");
  assert.equal(greetingAt(12), "Good afternoon");
  assert.equal(greetingAt(18), "Good evening");
  assert.equal(dashPeriod("7"), 7);
  assert.equal(dashPeriod(90), 90);
  assert.equal(dashPeriod("365"), 30);
  assert.equal(dashPeriod(undefined), 30);
});

test("the coaching tip points at the most useful next step", () => {
  const c = { streakDays: 3, onTimePct: 95, viewingsPerWeek: 2, repliesThisWeek: 12, targetMinutes: 15 };
  const calm = { uncontacted: 0, overdueTasks: 0, dueToday: 0, waiting: 0, cooling: 0 };
  assert.match(coachingTip(c, { ...calm, uncontacted: 2 }).text, /2 leads have not been contacted/);
  assert.equal(coachingTip(c, { ...calm, uncontacted: 2 }).href, "/deck/leads?status=uncontacted");
  assert.match(coachingTip({ ...c, onTimePct: 60 }, calm).text, /60% of replies went out within 15 minutes/);
  assert.match(coachingTip({ ...c, streakDays: 0 }, calm).text, /No replies yet today/);
  assert.match(coachingTip({ ...c, viewingsPerWeek: 0 }, calm).action, /Book a viewing/);
  assert.match(coachingTip(c, calm).text, /3 days in a row/);
});

test("goals are whole numbers or empty; anything else is refused", async () => {
  const { parseLeadGoals } = await import("@nexus/shared");
  assert.deepEqual(parseLeadGoals({ newLeads: "50", closedLeads: 4, dealValueAed: "8,000,000" }), { ok: true, value: { newLeads: 50, closedLeads: 4, dealValueAed: 8000000 } });
  assert.deepEqual(parseLeadGoals({ newLeads: "", closedLeads: null, dealValueAed: undefined }), { ok: true, value: { newLeads: null, closedLeads: null, dealValueAed: null } });
  assert.equal(parseLeadGoals({ newLeads: -1 }).ok, false);
  assert.equal(parseLeadGoals({ closedLeads: 2.5 }).ok, false);
  assert.equal(parseLeadGoals({ dealValueAed: "lots" }).ok, false);
  assert.equal(parseLeadGoals({ dealValueAed: 2e11 }).ok, false);
  assert.equal(parseLeadGoals(null).ok, false);
});
