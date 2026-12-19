// ABR Advocates gets the client desk (20 Dec 2026).
//
// The owner, asked whether ABR (a law firm, like Juris Prime Legal) should get
// the Desk: "Yes, add the Desk". ABR's work is court work, so it runs one lane
// of its own, litigation, in the steps its website describes (a free,
// confidential review; the strategy; representation before the courts), and
// its nine practice areas are its starting services, the fee set by a lawyer.
//
// ABR is a separate firm: it is NOT in the JurisPrime family, whose two
// businesses share a client's files. A lane run by a lawyer (legal, and now
// litigation) keeps the legal lane's rules: conflict check before the
// strategy, a signed engagement and the payment before "Engaged", and never a
// fee figure, never a quote told to a client.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LANES, deskFor, deskFamily, businessForLane, BUSINESSES_WITH_DESK, isLawyerLane,
  deskMoveProblem as moveProblem, deskCloseProblem as closeProblem, serviceProblem, quoteIsLive,
} from "@nexus/shared";

const migration = () =>
  readFileSync(new URL("../../../packages/db/migrations/137-abr-client-desk.sql", import.meta.url), "utf8");

test("ABR's desk runs one lane, litigation", () => {
  assert.deepEqual(deskFor("abr").lanes.map((l) => l.id), ["litigation"]);
  assert.ok(BUSINESSES_WITH_DESK.includes("abr"));
});

test("ABR is its own family: no file of a JurisPrime client is shared with it", () => {
  assert.deepEqual(deskFamily("abr"), ["abr"]);
  assert.deepEqual(deskFamily("juris-prime"), ["juris-prime-legal", "juris-prime"]);
  assert.deepEqual(deskFamily("juris-prime-legal"), ["juris-prime-legal", "juris-prime"]);
  assert.equal(businessForLane("abr", "litigation"), "abr");
  assert.equal(businessForLane("abr", "visa"), null);
  assert.equal(businessForLane("juris-prime-legal", "litigation"), null);
  assert.equal(businessForLane("juris-prime", "litigation"), null);
});

test("the litigation lane follows ABR's own way of working", () => {
  const lane = LANES.litigation;
  assert.equal(lane.name, "Litigation");
  assert.deepEqual(lane.steps.map((s) => [s.id, s.name]), [
    ["C1", "Enquiry"],
    ["C2", "Free review"],
    ["C3", "Conflict check"],
    ["C4", "Strategy"],
    ["C5", "Engaged"],
    ["C6", "Filed"],
    ["C7", "Before the court"],
  ]);
  assert.deepEqual(lane.closes.map((c) => c.id), ["resolved", "settled", "not_engaged", "conflict", "no_response"]);
  assert.equal(lane.quoteStep, null);
  assert.equal(lane.paidStep, null);
  for (const s of lane.steps) assert.ok(s.plain.length > 0, `${s.id} says something to the client`);
});

test("a lawyer runs the legal and litigation lanes, and no other", () => {
  assert.equal(isLawyerLane("legal"), true);
  assert.equal(isLawyerLane("litigation"), true);
  for (const lane of ["setup", "visa", "attestation"]) assert.equal(isLawyerLane(lane), false, lane);
});

test("a litigation file keeps the legal lane's gates", () => {
  const file = {
    lane: "litigation", step: "C3", closedAt: null, otherParty: null, conflictCheckedAt: null,
    engagementSignedOn: null, paidAed: null, paidOn: null, quoteAed: null,
  };
  assert.match(moveProblem(file, "C4"), /conflict check/i);
  assert.equal(moveProblem(file, "C2"), null, "back is always allowed");
  const checked = { ...file, otherParty: "Claimant LLC", conflictCheckedAt: "2026-12-20T08:00:00Z" };
  assert.equal(moveProblem(checked, "C4"), null);
  assert.match(moveProblem({ ...checked, step: "C4" }, "C5"), /engagement and the payment/i);
  assert.equal(
    moveProblem({ ...checked, step: "C4", engagementSignedOn: "2026-12-20", paidAed: 5000, paidOn: "2026-12-20" }, "C5"),
    null
  );
  assert.equal(closeProblem("litigation", "settled"), null);
  assert.match(closeProblem("litigation", "delivered"), /not a way to close/);
});

test("a litigation fee is set by a lawyer, and no quote is ever told to a client", () => {
  assert.match(serviceProblem({ lane: "litigation", feeKind: "fixed", feeFromAed: 1000, feeToAed: null }), /lawyer/i);
  assert.equal(serviceProblem({ lane: "litigation", feeKind: "lawyer_sets", feeFromAed: null, feeToAed: null }), null);
  const now = new Date("2026-12-20T12:00:00Z");
  assert.equal(
    quoteIsLive({ lane: "litigation", step: "C7", quoteAed: 9000, quoteSentAt: "2026-12-19T12:00:00Z", paidOn: null }, now),
    false
  );
});

test("migration 137 lets the database hold the litigation lane", () => {
  const sql = migration();
  assert.match(sql, /^begin;/m);
  assert.match(sql, /^commit;/m);
  // Both tables' lane lists, the step names, the close reasons, the lawyer-sets rule.
  assert.equal((sql.match(/'legal', 'setup', 'visa', 'attestation', 'litigation'/g) ?? []).length, 2);
  assert.match(sql, /C\[1-7\]/);
  assert.match(sql, /when 'litigation' then 'C'/);
  assert.match(sql, /when 'litigation' then array\['resolved', 'settled', 'not_engaged', 'conflict', 'no_response'\]/);
  assert.match(sql, /lane not in \('legal', 'litigation'\) or fee_kind = 'lawyer_sets'/);
  // Each constraint dropped first, so running it twice is safe.
  for (const name of ["desk_services_lane_check", "desk_services_legal_lawyer_sets", "client_files_lane_check", "client_files_check", "client_files_closed_together"]) {
    assert.match(sql, new RegExp(`drop constraint if exists ${name}`), name);
  }
});

test("migration 137 seeds ABR's nine practice areas, no fee, and gives its AI nothing new", () => {
  const sql = migration();
  for (const area of [
    "Litigation & Arbitration", "Criminal Law", "Corporate & Commercial", "Family Law", "Real Estate & Property",
    "Maritime & Transport", "Construction Law", "Intellectual Property", "Banking & Finance",
  ]) {
    assert.ok(sql.includes(`('${area}',`), area);
  }
  assert.match(sql, /select o\.id, 'litigation', v\.name, 'lawyer_sets', '\{\}', v\.sort/);
  assert.match(sql, /where o\.slug = 'abr' and o\.is_active/);
  assert.match(sql, /and not exists \(select 1 from desk_services d where d\.organization_id = o\.id and d\.lane = 'litigation'\)/);
  assert.doesNotMatch(sql, /agent_configs/, "ABR's AI is not given the desk tools");
});
