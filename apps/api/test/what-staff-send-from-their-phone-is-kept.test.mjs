// 24 Dec 2026, owner: "don't remove any staff message also make sure all
// message from there whatsapp always updated". In eight days Nexus had dropped
// 97 photos, files, videos and voice notes staff sent from their phones (only
// text was mirrored), and an error while mirroring lost the message for good.
//
// Runs the real job against the throwaway Postgres; Redis and Meta stood in.
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { describeInboundMessage } from "../src/lib/inbound-media.ts";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const ORG = "14240000-0000-4000-8000-000000000001";
const ME = "14240000-0000-4000-8000-0000000000e1";
const LINE = "914240001";
const CUSTOMER = "971500000424";

const src = (p) => new URL(`../src/${p}`, import.meta.url).href;
const published = [];
mock.module(src("queue/conversation-lock.ts"), { namedExports: { withConversationLock: async (_a, _b, fn) => fn(), ConversationBusyError: class extends Error {} } });
mock.module(src("lib/pubsub.ts"), { namedExports: { publishInboxEvent: async (e) => void published.push(e), subscribeToInboxEvents: () => () => undefined } });
mock.module(src("lib/campaign-test-status.ts"), {
  namedExports: { testStateAdvances: () => true, noteTestSend: async () => undefined, readTestSend: async () => null, recordTestSendReceipt: async () => false },
});
mock.module(src("lib/payment-refusal.ts"), { namedExports: { notePaymentRefusal: async () => undefined, clearPaymentRefusal: async () => undefined, readPaymentRefusal: async () => null } });

let owner, nx, processor;
const now = () => String(Math.floor(Date.now() / 1000));
const echo = (key, type, extra = {}, at = now()) => ({ from: LINE, to: CUSTOMER, id: `wamid.phone-${key}`, timestamp: at, type, ...extra });
const deliver = (...message_echoes) =>
  processor.processInboundWebhookJob({
    data: {
      phoneNumberId: LINE,
      payload: { object: "whatsapp_business_account", entry: [{ id: "w", changes: [{ field: "smb_message_echoes", value: { messaging_product: "whatsapp", metadata: { display_phone_number: LINE, phone_number_id: LINE }, message_echoes } }] }] },
    },
  });
const saved = async (key) =>
  (await owner.query(`select id, conversation_id, body, message_type, direction, employee_id, created_at, raw_payload from messages where wa_message_id = $1`, [`wamid.phone-${key}`])).rows[0];
const cleanUp = () => owner.query(`delete from organizations where id = $1`, [ORG]);

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  await cleanUp();
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone) values ($1, 'phone-sends', 'Phone Sends', '914240000', '814240000', 'Asia/Dubai')`,
    [ORG]
  );
  await owner.query(`insert into employees (id, organization_id, employee_code, full_name, is_active, whatsapp_phone_number_id) values ($1, $2, 'PS1', 'Me Agent', true, $3)`, [ME, ORG, LINE]);
  process.env.DATABASE_URL = APP_URL;
  nx = await import("@nexus/db");
  processor = await import("../src/queue/processor.ts");
});
after(async () => {
  if (db.skip) return;
  await cleanUp();
  await owner.end();
});

test("a photo, file, video and voice note sent from the phone are kept, and can be opened", db, async () => {
  await deliver(
    echo("photo", "image", { image: { id: "m-1", mime_type: "image/jpeg", caption: "The balcony" } }),
    echo("file", "document", { document: { id: "m-2", mime_type: "application/pdf", filename: "Offer.pdf" } }),
    echo("video", "video", { video: { id: "m-3", mime_type: "video/mp4" } }),
    echo("voice", "audio", { audio: { id: "m-4", mime_type: "audio/ogg", voice: true } })
  );
  const [photo, file, video, voice] = await Promise.all(["photo", "file", "video", "voice"].map(saved));
  assert.deepEqual([photo.body, file.body, video.body, voice.body], ["[Photo] The balcony", "[Document: Offer.pdf]", "[Video]", "[Voice note]"]);
  for (const m of [photo, file, video, voice]) assert.deepEqual([m.direction, m.employee_id], ["outbound", ME]);
  assert.equal(photo.message_type, "image");
  await nx.withTenant(ORG, async () => {
    assert.deepEqual(await nx.getInboundMediaRef(file.conversation_id, file.id), { mediaId: "m-2", mimeType: "application/pdf", filename: "Offer.pdf", phoneNumberId: LINE });
    const shown = await nx.getMessagesForConversation(file.conversation_id);
    assert.equal(shown.filter((m) => m.attachment).length, 4);
  });
  assert.ok(published.some((e) => e.message?.attachment?.kind === "image"), "an open chat shows the photo at once");
});

test("a file opens from Nexus's own copy, long after WhatsApp deleted it", db, async () => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const dir = mkdtempSync(`${(await import("node:os")).tmpdir()}/nexus-open-`);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => assert.fail("asked WhatsApp for a file Nexus has");
  process.env.NEXUS_FILES_DIR = dir;
  try {
    await (await import("../src/lib/whatsapp-files.ts")).saveKeptFile("m-2", new TextEncoder().encode("the offer").buffer);
    const { conversationsRoute } = await import("../src/routes/conversations.ts");
    const file = await saved("file");
    const res = await nx.withTenant(ORG, () => conversationsRoute.request(`/${file.conversation_id}/messages/${file.id}/media`));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/pdf");
    assert.equal(await res.text(), "the offer");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.NEXUS_FILES_DIR;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a message deleted or edited on the phone never removes the first one", db, async () => {
  await deliver(echo("first", "text", { text: { body: "AED 90,000" } }));
  await deliver(echo("edit", "edit", { edit: { original_message_id: "wamid.phone-first", message: { type: "text", text: { body: "AED 95,000" } } } }));
  await deliver(echo("gone", "revoke", { revoke: { original_message_id: "wamid.phone-first" } }));
  assert.equal((await saved("first")).body, "AED 90,000");
  assert.equal((await saved("edit")).body, "[Edited a message] AED 95,000");
  assert.equal((await saved("gone")).body, "[Deleted a message on WhatsApp. Nexus keeps the original.]");
});

test("a message that reaches Nexus late keeps the time it was sent, once", db, async () => {
  const at = Math.floor(Date.now() / 1000) - 3 * 86400;
  const late = echo("late", "text", { text: { body: "Sent on Monday" } }, String(at));
  await deliver(late);
  await deliver(late);
  assert.equal(new Date((await saved("late")).created_at).getTime(), at * 1000);
  assert.equal((await owner.query(`select count(*)::int n from messages where wa_message_id = 'wamid.phone-late'`)).rows[0].n, 1);
});

test("a message that could not be saved is tried again, not dropped", db, async () => {
  await owner.query(`alter table messages add constraint t_phone_refuse check (body is distinct from 'refuse me') not valid`);
  try {
    await assert.rejects(deliver(echo("refused", "text", { text: { body: "refuse me" } }), echo("beside", "text", { text: { body: "beside it" } })));
    assert.equal((await saved("beside")).body, "beside it", "one bad message never costs the next");
  } finally {
    await owner.query(`alter table messages drop constraint t_phone_refuse`);
  }
  await deliver(echo("refused", "text", { text: { body: "refuse me" } }));
  assert.equal((await saved("refused")).body, "refuse me");
});

test("a customer's edit and deletion read as what they are", () => {
  const base = { from: CUSTOMER, id: "wamid.x", timestamp: "1790000000" };
  assert.equal(describeInboundMessage({ ...base, type: "edit", edit: { original_message_id: "a", message: { type: "text", text: { body: "2 beds" } } } }).body, "[Edited a message] 2 beds");
  const gone = describeInboundMessage({ ...base, type: "revoke", revoke: { original_message_id: "a" } });
  assert.match(gone.body, /^\[Deleted a message on WhatsApp/);
  assert.match(gone.aiNote, /do not mention/i);
});
