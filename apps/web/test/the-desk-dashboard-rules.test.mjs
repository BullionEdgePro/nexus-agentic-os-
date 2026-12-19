/**
 * Juris Prime's dashboard, REM style (19 Dec 2026): every card is worked out
 * from the desk's own files, so the dashboard and the desk never disagree.
 * Spec: docs/superpowers/specs/2026-12-19-juris-prime-dashboard-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDeskDashboard } from "@nexus/shared";

const NOW = new Date("2026-12-19T10:00:00Z"); // 14:00 in Dubai, 19 Dec
const file = (over) => ({
  id: "f1",
  client: "Sara Khan",
  lane: "attestation",
  step: "A1",
  serviceName: "Degree attestation",
  assigneeId: null,
  inStepSince: "2026-12-18T08:00:00Z",
  createdAt: "2026-12-18T08:00:00Z",
  quoteAed: null,
  quoteSentAt: null,
  paidAed: null,
  paidOn: null,
  dueOn: null,
  closedAt: null,
  closedReason: null,
  ...over,
});
const input = (over = {}) => ({
  slug: "juris-prime",
  timezone: "Asia/Dubai",
  days: 30,
  now: NOW,
  firstName: "Aisha",
  files: [],
  moves: [],
  staff: [],
  replySeconds: null,
  waiting: 0,
  agenda: [],
  ...over,
});
const fig = (d, key) => d.figures.find((f) => f.key === key);

test("an empty desk gives zeros and an empty pipeline, never an error", () => {
  const d = buildDeskDashboard(input());
  assert.equal(fig(d, "open").value, 0);
  assert.equal(fig(d, "new").value, 0);
  assert.equal(fig(d, "response").value, null);
  assert.equal(fig(d, "collected").value, 0);
  assert.equal(fig(d, "open").spark.length, 30);
  assert.deepEqual(d.pending, { waiting: 0, unpaidQuotes: 0, overdue: 0, stuck: 0, dueToday: 0 });
  assert.equal(d.pipeline.length, 1, "Juris Prime runs one lane");
  assert.equal(d.pipeline[0].lane, "attestation");
  assert.equal(d.pipeline[0].steps.length, 6);
  assert.ok(d.pipeline[0].steps.every((s) => s.files === 0));
  assert.deepEqual(d.funnel.map((f) => f.step), ["opened", "quoted", "paid", "completed"]);
});

test("Juris Prime Legal shows its three lanes", () => {
  const d = buildDeskDashboard(input({ slug: "juris-prime-legal" }));
  assert.deepEqual(d.pipeline.map((p) => p.lane), ["legal", "setup", "visa"]);
});

test("open, new and completed files count in the period and the period before", () => {
  const d = buildDeskDashboard(
    input({
      files: [
        file({ id: "a" }),
        file({ id: "b", createdAt: "2026-11-10T08:00:00Z", inStepSince: "2026-11-10T08:00:00Z" }), // last period
        file({ id: "c", createdAt: "2026-12-01T08:00:00Z", closedAt: "2026-12-10T08:00:00Z", closedReason: "delivered" }),
        file({ id: "d", createdAt: "2026-12-02T08:00:00Z", closedAt: "2026-12-11T08:00:00Z", closedReason: "lost" }),
      ],
    })
  );
  assert.equal(fig(d, "open").value, 2);
  assert.equal(fig(d, "new").value, 3);
  assert.equal(fig(d, "new").prior, 1);
  assert.equal(fig(d, "completed").value, 1, "only completed or delivered closes count, not lost");
  assert.equal(fig(d, "new").spark.reduce((a, b) => a + b, 0), 3);
});

test("fees collected by the day they were paid; unpaid quotes sum what is still owed", () => {
  const d = buildDeskDashboard(
    input({
      files: [
        file({ id: "p", step: "A3", quoteAed: 500, quoteSentAt: "2026-12-05T08:00:00Z", paidAed: 500, paidOn: "2026-12-06" }),
        file({ id: "q", step: "A2", quoteAed: 750, quoteSentAt: "2026-12-15T08:00:00Z" }),
        file({ id: "old", step: "A3", paidAed: 300, paidOn: "2026-11-01" }),
      ],
    })
  );
  assert.equal(fig(d, "collected").value, 500);
  assert.equal(fig(d, "collected").prior, 300);
  assert.equal(fig(d, "outstanding").value, 750);
  assert.equal(d.pending.unpaidQuotes, 1);
  assert.equal(d.month.collectedAed, 500);
});

test("what needs you now: overdue, due today and stuck files, and waiting customers", () => {
  const d = buildDeskDashboard(
    input({
      waiting: 4,
      files: [
        file({ id: "late", dueOn: "2026-12-17" }),
        file({ id: "today", dueOn: "2026-12-19" }),
        file({ id: "soon", dueOn: "2026-12-24" }),
        file({ id: "stuck", inStepSince: "2026-12-05T08:00:00Z" }),
        file({ id: "closed-late", dueOn: "2026-12-01", closedAt: "2026-12-02T08:00:00Z", closedReason: "delivered" }),
      ],
    })
  );
  assert.deepEqual(d.pending, { waiting: 4, unpaidQuotes: 0, overdue: 1, stuck: 1, dueToday: 1 });
  assert.deepEqual(d.due.map((x) => [x.id, x.overdue]), [["late", true], ["today", false], ["soon", false]]);
});

test("the pipeline counts open files on each step; services count open files and fees", () => {
  const d = buildDeskDashboard(
    input({
      files: [
        file({ id: "1", step: "A1" }),
        file({ id: "2", step: "A1", serviceName: "True copy" }),
        file({ id: "3", step: "A5", paidAed: 200, paidOn: "2026-12-10" }),
        file({ id: "4", step: "A6", closedAt: "2026-12-12T08:00:00Z", closedReason: "delivered" }),
      ],
    })
  );
  const steps = Object.fromEntries(d.pipeline[0].steps.map((s) => [s.step, s.files]));
  assert.equal(steps.A1, 2);
  assert.equal(steps.A5, 1);
  assert.equal(steps.A6, 0, "a closed file is off the pipeline");
  const deg = d.services.find((s) => s.name === "Degree attestation");
  assert.equal(deg.open, 2);
  assert.equal(deg.collectedAed, 200);
});

test("the funnel follows the files opened in the period", () => {
  const d = buildDeskDashboard(
    input({
      files: [
        file({ id: "1" }),
        file({ id: "2", quoteAed: 400, quoteSentAt: "2026-12-10T08:00:00Z" }),
        file({ id: "3", quoteAed: 400, quoteSentAt: "2026-12-10T08:00:00Z", paidAed: 400, paidOn: "2026-12-11" }),
        file({ id: "4", paidAed: 400, paidOn: "2026-12-11", closedAt: "2026-12-14T08:00:00Z", closedReason: "delivered" }),
      ],
    })
  );
  assert.deepEqual(d.funnel.map((f) => f.files), [4, 3, 2, 1]);
});

test("the team: files each person moved this week and when they last did something; quiet people still listed", () => {
  const d = buildDeskDashboard(
    input({
      staff: [{ id: "e1", name: "Aisha" }, { id: "e2", name: "Omar" }],
      moves: [
        { kind: "open", at: "2026-12-18T08:00:00Z", fileId: "1", client: "Sara", lane: "attestation", fromStep: null, toStep: "A1", closedReason: null, whoId: "e1", who: "Aisha" },
        { kind: "move", at: "2026-12-18T09:00:00Z", fileId: "1", client: "Sara", lane: "attestation", fromStep: "A1", toStep: "A2", closedReason: null, whoId: "e1", who: "Aisha" },
        { kind: "close", at: "2026-12-18T10:00:00Z", fileId: "2", client: "Ali", lane: "attestation", fromStep: "A6", toStep: null, closedReason: "delivered", whoId: "e1", who: "Aisha" },
        { kind: "move", at: "2026-12-01T09:00:00Z", fileId: "3", client: "Old", lane: "attestation", fromStep: "A1", toStep: "A2", closedReason: null, whoId: "e2", who: "Omar" },
      ],
    })
  );
  const aisha = d.people.find((p) => p.id === "e1");
  assert.equal(aisha.moved, 3);
  assert.equal(aisha.completed, 1);
  assert.equal(aisha.lastActiveAt, "2026-12-18T10:00:00Z");
  const omar = d.people.find((p) => p.id === "e2");
  assert.equal(omar.moved, 0, "moves older than 7 days do not count this week");
  assert.equal(d.activity.length, 3, "live activity is the last 7 days");
  assert.equal(d.activity[0].kind, "closed", "newest first");
  assert.match(d.activity[1].detail, /Enquiry → Quote sent/);
});
