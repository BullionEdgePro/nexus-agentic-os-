/**
 * The AI's words reach WhatsApp as WhatsApp text (25 Dec 2026). The models
 * write markdown; WhatsApp shows **bold** as stars and ## as a hash. Found by
 * asking Juris Prime's chat agent what it offers: every service came back
 * wrapped in double stars.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { forWhatsApp, withoutMarks } from "../../../packages/shared/src/whatsapp-text.ts";
import { parseDrafts } from "../src/lib/message-writer.ts";
import { decideNextAction } from "../../../packages/agents/src/desk-manager.ts";

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");

test("bold, headings and links become what WhatsApp shows", () => {
  assert.equal(forWhatsApp("1. **True Copy Attestation** – a copy"), "1. *True Copy Attestation* – a copy");
  assert.equal(forWhatsApp("**Documents to bring:**\n- Passport"), "*Documents to bring:*\n- Passport");
  assert.equal(forWhatsApp("## What you need\nA passport"), "*What you need*\nA passport");
  assert.equal(forWhatsApp("### **Fees**"), "*Fees*");
  assert.equal(forWhatsApp("***Urgent***"), "*Urgent*");
  assert.equal(forWhatsApp("See [our guide](https://jurisprime.ae/guide)."), "See our guide: https://jurisprime.ae/guide.");
  assert.equal(forWhatsApp("[https://jurisprime.ae](https://jurisprime.ae)"), "https://jurisprime.ae");
});

test("ordinary text is left exactly as it was", () => {
  for (const text of [
    "Hello Omar, your fee is AED 650.",
    "*Already WhatsApp bold* and _italic_",
    "2 ** 3 is 8, and 5*4 is 20",
    "We are #1 in Dubai. #attestation",
    "- one\n- two\n\nThank you",
    "",
  ]) assert.equal(forWhatsApp(text), text);
});

test("a note for staff keeps no stars at all", () => {
  assert.equal(withoutMarks("**Omar** – needs a *degree* attested."), "Omar – needs a degree attested.");
  assert.equal(withoutMarks("## Omar\nPaid 5*4 = 20"), "Omar\nPaid 5*4 = 20");
});

test("the desk manager's message to a client is WhatsApp text", async () => {
  const facts = { businessSlug: "juris-prime", lane: "attestation", step: "A1", recentMessages: [], staff: [], documentsIn: [], documentsMissing: [] };
  const complete = async () =>
    JSON.stringify({ action: "message_client", reason: "Ask for the degree.", confidence: "high", message: "Please send your **degree**.", messageKind: "documents" });
  const answer = await decideNextAction(facts, { now: new Date("2026-12-25T08:00:00Z"), complete });
  assert.equal(answer?.decision.message, "Please send your *degree*.");
});

test("both chat agents, the drafted reply and the memory go through it", () => {
  assert.match(read("packages/agents/src/domain-agent.ts"), /text: forWhatsApp\(text\)/);
  assert.match(read("packages/agents/src/gemini-domain-agent.ts"), /text: forWhatsApp\(response\.text \?\? ""\)/);
  assert.match(read("apps/api/src/routes/conversations.ts"), /suggestion: forWhatsApp\(suggestion\)/);
  assert.match(read("packages/agents/src/contact-recall.ts"), /cutText\(withoutMarks\(/);
});

test("what staff read on a screen that shows plain text has no stars", () => {
  // The guide's panel, the chat summary and the Customers page print text as it is.
  assert.match(read("apps/api/src/routes/assistant.ts"), /answer: withoutMarks\(result\.text\)/);
  assert.match(read("apps/api/src/routes/conversations.ts"), /summary: withoutMarks\(summary\)/);
  assert.match(read("apps/web/app/deck/customers/page.tsx"), /\{withoutMarks\(memory\.summary\)\}/);
});

test("a bulk message draft is WhatsApp text", () => {
  assert.deepEqual(parseDrafts("Hi {name}, we are **closed** on 1 January.\n---\nWe open again on 2 January.", "quick"), [
    "Hi {name}, we are *closed* on 1 January.",
    "We open again on 2 January.",
  ]);
});
