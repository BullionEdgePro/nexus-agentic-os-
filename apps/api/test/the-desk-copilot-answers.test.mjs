// The copilot's client-desk answers, run (final review, 1 Dec 2026): a business
// without a desk is told so and nothing is read; a total is the whole count even
// when only 20 rows are listed; files due include the overdue ones, flagged.
//
// The model's routing, the database and the lead scorer are stand-ins, so these
// run without a key or a database.
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.ANTHROPIC_API_KEY = "stand-in";

let routedTo = null;
let slug = "juris-prime-legal";
let answer = () => [];
let log = [];

mock.module(new URL("../../../packages/agents/src/anthropic-text.ts", import.meta.url).href, {
  exports: { completeText: async () => JSON.stringify({ id: routedTo, days: 30 }) },
});
mock.module("@nexus/leads", { exports: { scoreLead: () => ({ score: 0, category: "cold" }) } });
mock.module("@nexus/db", {
  exports: {
    getPool: () => ({
      query: async (sql, params) => {
        log.push({ sql, params });
        if (sql.includes("select slug from organizations where id = $1")) return { rows: [{ slug }], rowCount: 1 };
        const rows = answer(sql);
        return { rows, rowCount: rows.length };
      },
    }),
  },
});

const { askCopilot } = await import("../../../packages/agents/src/bi-copilot.ts");

const ORG = "11460000-0000-4000-8000-000000000001";
const readFiles = () => log.some((q) => q.sql.includes("from client_files"));

beforeEach(() => {
  slug = "juris-prime-legal";
  answer = () => [];
  log = [];
});

test("a business without a desk is told so, and no file is read (final review 7)", async () => {
  slug = "sfs-international";
  for (const id of ["unpaid_quotes", "stuck_files", "files_due"]) {
    routedTo = id;
    log = [];
    const reply = await askCopilot(ORG, "how are the files?");
    assert.equal(reply.matched, true, id);
    assert.equal(reply.answer, "This business has no client desk.", id);
    assert.deepEqual(reply.rows, [], id);
    assert.ok(!readFiles(), `${id} read client_files`);
  }
});

const many = (n, row) => Array.from({ length: n }, (_, i) => row(i));

test("files due: the overdue ones are listed first and flagged, and the totals are the whole count (final review 2, 7)", async () => {
  routedTo = "files_due";
  answer = () =>
    many(20, (i) => ({
      who: `Client ${i}`, lane: "visa", step: "V5", due_on: i < 2 ? "2026-11-28" : "2026-12-04",
      overdue: i < 2, total: "26", overdue_total: "3",
    }));
  const reply = await askCopilot(ORG, "what is due?");
  assert.equal(reply.answer, "26 files overdue or due in the next 7 days, 3 overdue. The earliest is Client 0, 2026-11-28. The first 20 are listed.");
  assert.equal(reply.rows.length, 20);
  assert.deepEqual(reply.rows[0], { who: "Client 0", lane: "Visa services", step: "Documents", dueOn: "2026-11-28", overdue: "yes" });
  assert.equal(reply.rows[5].overdue, "no");
  const sql = log.find((q) => q.sql.includes("from client_files")).sql;
  assert.match(sql, /\(now\(\) at time zone o\.timezone\)::date \+ 7/);

  answer = () => [{ who: "Client 0", lane: "setup", step: "B5", due_on: "2026-12-03", overdue: false, total: "1", overdue_total: "0" }];
  assert.equal((await askCopilot(ORG, "what is due?")).answer, "1 file overdue or due in the next 7 days, 0 overdue. The earliest is Client 0, 2026-12-03.");

  answer = () => [];
  assert.equal((await askCopilot(ORG, "what is due?")).answer, "No files overdue or due in the next 7 days.");
});

test("unpaid quotes and stuck files count every file, not the 20 listed (final review 7)", async () => {
  routedTo = "unpaid_quotes";
  answer = () =>
    many(20, (i) => ({
      who: `Client ${i}`, service: null, amount: "1000", days_since: String(40 - i), expired: i < 5, total: "31", expired_total: "9",
    }));
  assert.equal(
    (await askCopilot(ORG, "unpaid quotes?")).answer,
    "31 unpaid quotes, 9 expired (sent more than 14 days ago). The oldest is Client 0, 40 days. The first 20 are listed."
  );

  routedTo = "stuck_files";
  answer = () => many(20, (i) => ({ who: `Client ${i}`, lane: "legal", step: "L2", days: String(30 - i), total: "22" }));
  assert.equal(
    (await askCopilot(ORG, "stuck?")).answer,
    "22 files stuck for 7 days or more. The longest is Client 0, 30 days. The first 20 are listed."
  );
});
