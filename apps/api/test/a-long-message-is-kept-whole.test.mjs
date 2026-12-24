// 17 Dec 2026: a customer's 1,107-character WhatsApp message was cut at 1,000,
// through the middle of an emoji. PostgreSQL refuses half an emoji in jsonb, so
// all five tries failed and the message was lost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describeInboundMessage } from "../src/lib/inbound-media.ts";
import { cutText, wholeCharacters, jsonForDb } from "../../../packages/shared/src/text.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p) => readFileSync(join(root, p), "utf8");
const HALF = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const base = { from: "971500000000", id: "wamid.x", timestamp: "1790000000" };
const d = (msg) => describeInboundMessage({ ...base, ...msg });

test("a message of 1,107 characters is kept to its last word", () => {
  const body = "a".repeat(999) + "🔷" + "b".repeat(106);
  assert.equal(body.length, 1107);
  assert.equal(d({ type: "text", text: { body } }).body, body);
});

test("the longest message WhatsApp allows is kept, and a cut never leaves half an emoji", () => {
  assert.equal(d({ type: "text", text: { body: "x".repeat(4096) } }).body.length, 4096);
  for (const lead of [4094, 4095, 4096]) {
    const got = d({ type: "text", text: { body: "x".repeat(lead) + "🔷".repeat(5) } }).body;
    assert.doesNotMatch(got, HALF);
    assert.ok(got.length <= 4096);
  }
  assert.doesNotMatch(d({ type: "image", image: { caption: "x".repeat(4087) + "🔷🔷" } }).body, HALF);
});

test("cutText cuts between characters", () => {
  assert.equal(cutText("ab🔷", 3), "ab");
  assert.equal(cutText("ab🔷", 4), "ab🔷");
  assert.equal(cutText("abc", 10), "abc");
  assert.equal(cutText("abc", 0), "");
});

test("half an emoji from anywhere is made storable, and whole ones are untouched", () => {
  assert.equal(wholeCharacters("a\ud83d b 🔷"), "a\ufffd b 🔷");
  const json = jsonForDb({ text: { body: "x\ud83d" }, list: ["\udd37", "🔷"], n: 1, none: null });
  assert.doesNotMatch(json, /\\ud[89a-f]/i);
  assert.deepEqual(JSON.parse(json), { text: { body: "x\ufffd" }, list: ["\ufffd", "🔷"], n: 1, none: null });
  // The words "\ud83d" typed out by a person are text, not half an emoji.
  assert.deepEqual(JSON.parse(jsonForDb({ t: "\\ud83d" })), { t: "\\ud83d" });
});

test("all three places that save a message payload use it", () => {
  const src = read("packages/db/src/messages.ts");
  assert.equal((src.match(/jsonForDb\(/g) ?? []).length, 3);
  assert.doesNotMatch(src, /JSON\.stringify\((input\.rawPayload|\{ history_context)/);
});

test("the AI is never sent half an emoji", () => {
  const text = read("packages/agents/src/anthropic-text.ts");
  assert.match(text, /content: wholeCharacters\(input\.prompt\)/);
  assert.match(text, /system: wholeCharacters\(input\.system\)/);
  assert.match(read("packages/agents/src/rich-completion.ts"), /content: wholeCharacters\(turn\.text\)/);
});

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

test("a real database keeps a message whose payload holds half an emoji", db, async () => {
  const pg = (await import("pg")).default;
  const owner = new pg.Pool({ connectionString: OWNER_URL });
  const ORG = "14230000-0000-4000-8000-000000000001";
  const cleanUp = () => owner.query("delete from organizations where id = $1", [ORG]);
  try {
    await cleanUp();
    await owner.query(
      `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone) values ($1, 'half-emoji', 'Half Emoji', '914230000', '814230000', 'Asia/Dubai')`,
      [ORG]
    );
    process.env.DATABASE_URL = APP_URL;
    const nx = await import("@nexus/db");
    const body = "a list \ud83d";
    const saved = await nx.recordInboundMessage({
      organizationId: ORG, contactWaId: "971500000423", contactName: "Test", waMessageId: "wamid.half",
      body, rawPayload: { id: "wamid.half", text: { body } }, messageType: "text", onNumber: null,
    });
    assert.ok(saved.messageId);
    const { rows } = await owner.query("select body, raw_payload->'text'->>'body' as raw from messages where id = $1", [saved.messageId]);
    assert.deepEqual(rows, [{ body: "a list \ufffd", raw: "a list \ufffd" }]);
  } finally {
    await cleanUp();
    await owner.end();
  }
});
