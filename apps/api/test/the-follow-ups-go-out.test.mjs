/**
 * REM's email follow-up sequences (16 Dec 2026): the hourly job sends each lead
 * the one step that is due, from its agent's mailbox, claimed first so it can
 * never go twice, and records why when it cannot go. The database and the
 * mailbox are stand-ins here: nothing is really sent.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

const sent = [];
const finished = [];
const claimed = new Set();
let work = [];
let mailboxFor = (agent) => ({ address: agent ? "aisha@sfs.ae" : "office@sfs.ae", provider: "imap", employeeId: agent });
let failFor = null;

mock.module("@nexus/db", {
  exports: {
    sequenceWork: async () => work,
    claimSequenceStep: async (org, seq, lead, step) => {
      const key = `${seq}/${lead}/${step}`;
      if (claimed.has(key)) return false;
      claimed.add(key);
      return true;
    },
    finishSequenceStep: async (org, seq, lead, step, error) => void finished.push([lead, step, error]),
    unsubscribeByToken: async () => true,
  },
});
mock.module(new URL("../src/services/campaign-mailbox.ts", import.meta.url).href, {
  exports: {
    resolveCampaignMailbox: async (org, agent) => mailboxFor(agent),
    sendFromMailbox: async (org, box, message) => {
      if (failFor === message.to) throw new Error("550 mailbox unavailable");
      sent.push({ from: box.address, to: message.to, subject: message.subject, headers: message.headers, text: message.text });
      return "id-1";
    },
  },
});

const { runLeadSequenceCycle } = await import("../src/services/lead-sequence-mail.ts");

const STEPS = [
  { delayDays: 0, subject: "Thanks, {name}", body: "Hi {name}, about {listing}." },
  { delayDays: 2, subject: "Still looking?", body: "{agent} here." },
];
const CREATED = "2026-12-14T08:00:00.000Z";
const job = (over = {}) => ({
  organizationId: "org-sfs", business: "SFS International", sequenceId: "seq-1", steps: STEPS,
  leadId: "lead-1", leadName: "Rahul", email: "rahul@x.ae", createdAt: CREATED, agentId: "emp-aisha",
  agentName: "Aisha Khan", listing: "2 bed in Marina Gate", unsubscribeToken: "tok-1", sentSteps: [], ...over,
});

beforeEach(() => {
  sent.length = 0;
  finished.length = 0;
  claimed.clear();
  work = [];
  mailboxFor = (agent) => ({ address: agent ? "aisha@sfs.ae" : "office@sfs.ae", provider: "imap", employeeId: agent });
  failFor = null;
});

test("the due step goes from the agent's mailbox, filled in, with a one-click unsubscribe, and is recorded", async () => {
  work = [job()];
  const r = await runLeadSequenceCycle(new Date("2026-12-14T09:00:00Z"));
  assert.deepEqual(r, { sent: 1, failed: 0, waiting: 0 });
  assert.equal(sent[0].from, "aisha@sfs.ae");
  assert.equal(sent[0].subject, "Thanks, Rahul");
  assert.match(sent[0].text, /about 2 bed in Marina Gate\./);
  assert.match(sent[0].headers["List-Unsubscribe"], /\/unsubscribe\?t=tok-1>$/);
  assert.deepEqual(finished, [["lead-1", 0, null]]);
});

test("a step whose day has not come waits, and a step already claimed never goes twice", async () => {
  work = [job({ sentSteps: [0] })];
  await runLeadSequenceCycle(new Date("2026-12-15T09:00:00Z"));
  assert.equal(sent.length, 0);
  work = [job()];
  await runLeadSequenceCycle(new Date("2026-12-14T09:00:00Z"));
  await runLeadSequenceCycle(new Date("2026-12-14T09:00:00Z"));
  assert.equal(sent.length, 1);
});

test("a refused address or a step long overdue is recorded as failed; no mailbox waits, unclaimed; the others still go", async () => {
  work = [
    job({ leadId: "lead-a", email: "bad@x.ae" }),
    job({ leadId: "lead-b", agentId: null }),
    job({ leadId: "lead-c", createdAt: "2026-11-01T08:00:00.000Z" }),
    job({ leadId: "lead-d", email: "fine@x.ae" }),
  ];
  failFor = "bad@x.ae";
  mailboxFor = (agent) => (agent ? { address: "aisha@sfs.ae", provider: "imap", employeeId: agent } : { error: "This business has no mailbox connected to send from." });
  const r = await runLeadSequenceCycle(new Date("2026-12-14T09:00:00Z"));
  assert.deepEqual(r, { sent: 1, failed: 2, waiting: 1 });
  assert.deepEqual(sent.map((s) => s.to), ["fine@x.ae"]);
  const why = Object.fromEntries(finished.map(([lead, , error]) => [lead, error]));
  assert.match(why["lead-a"], /550/);
  assert.equal("lead-b" in why, false, "no mailbox: the step is not used up, so it still goes once one is connected");
  assert.equal(claimed.has("seq-1/lead-b/0"), false);
  assert.match(why["lead-c"], /Skipped/);
  assert.equal(why["lead-d"], null);
});
