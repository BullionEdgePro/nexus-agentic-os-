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
// Where clients come from (22 Dec 2026): the copilot answers from the same read as the card.
let growth = null;
let growthCalls = [];
mock.module("@nexus/db", {
  exports: {
    whereClientsComeFrom: async (...args) => {
      growthCalls.push(args);
      return growth;
    },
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

// ---------------------------------------------------------------------------
// Where clients come from (22 Dec 2026): JurisPrime only, from the card's own read.
// ---------------------------------------------------------------------------

const platformRow = (platform, name, over) => ({
  platform, name, leads: 0, filesOpened: 0, paidFiles: 0, feesAed: 0, spendAed: 0, costPerLeadAed: null,
  costPerClientAed: null, medianContactMinutes: null, unpaid3: 0, unpaid14: 0, ...over,
});
const figures = (over = {}) => ({
  period: "days", periodName: "Last 30 days", from: "x", to: "y", months: ["2026-12-01"],
  platforms: [
    platformRow("google", "Google", { leads: 4, paidFiles: 2, feesAed: 5300, spendAed: 1000, costPerLeadAed: 250, costPerClientAed: 500 }),
    platformRow("meta", "Meta", { leads: 2, paidFiles: 2, feesAed: 3400, spendAed: 500, costPerLeadAed: 250, costPerClientAed: 250 }),
    platformRow("tiktok", "TikTok", { leads: 1, spendAed: 300, costPerLeadAed: 300 }),
    platformRow("linkedin", "LinkedIn", {}),
    platformRow("other", "Organic / other", { leads: 1 }),
  ],
  total: platformRow("all", "All", { leads: 8, paidFiles: 4, feesAed: 8700, spendAed: 1800, costPerLeadAed: 225, costPerClientAed: 450 }),
  lanes: [], crossSell: { clients: 3, crossSold: 1, rate: 0.33 }, spendEntered: true, ...over,
});

beforeEach(() => {
  growth = figures();
  growthCalls = [];
});

test("cost per client and where clients come from: any business outside the JurisPrime family is told so, and nothing is read", async () => {
  for (const other of ["sfs-international", "abr", "zipicka"]) {
    slug = other;
    for (const id of ["cost_per_client", "where_clients_come_from"]) {
      routedTo = id;
      const reply = await askCopilot(ORG, "where do my clients come from?");
      assert.equal(reply.matched, true, id);
      assert.equal(reply.answer, "This is only for Juris Prime.", `${other} ${id}`);
      assert.deepEqual(reply.rows, []);
    }
  }
  assert.equal(growthCalls.length, 0);
});

test("cost per client by platform answers from the card's figures, for the days asked", async () => {
  slug = "juris-prime";
  routedTo = "cost_per_client";
  const reply = await askCopilot(ORG, "what does a paying client cost us per platform?");
  assert.deepEqual(growthCalls[0], [ORG, { days: 30 }]);
  assert.equal(
    reply.answer,
    "Last 30 days: Google AED 500 per paying client (2 paid, AED 1,000 spent); Meta AED 250 per paying client (2 paid, AED 500 spent); " +
      "TikTok AED 300 spent, no paying client yet. Overall AED 450 per paying client."
  );
  assert.deepEqual(reply.rows[0], { platform: "Google", spendAed: 1000, leads: 4, paidClients: 2, costPerLeadAed: 250, costPerClientAed: 500 });
  assert.equal(reply.rows.length, 5);

  growth = figures({ spendEntered: false });
  assert.match((await askCopilot(ORG, "cost per client?")).answer, /^No ad spend entered for the last 30 days/);
});

test("where clients come from counts leads per platform and says where the paying clients came from", async () => {
  slug = "juris-prime-legal";
  routedTo = "where_clients_come_from";
  const reply = await askCopilot(ORG, "where do clients come from?");
  assert.equal(
    reply.answer,
    "Last 30 days: 8 leads — Google 4, Meta 2, TikTok 1, Organic / other 1. 4 paid files, AED 8,700 collected; most paid files came from Google (2)."
  );
  assert.deepEqual(reply.rows[1], { platform: "Meta", leads: 2, filesOpened: 0, paidFiles: 2, feesAed: 3400 });

  growth = figures({ total: platformRow("all", "All", {}), platforms: figures().platforms.map((p) => ({ ...p, leads: 0, paidFiles: 0 })) });
  assert.equal((await askCopilot(ORG, "where?")).answer, "No leads or paid clients in the last 30 days.");
});
