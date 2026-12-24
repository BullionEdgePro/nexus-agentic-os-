// 24 Dec 2026: Nexus kept only WhatsApp's id for a file and fetched it when
// somebody opened it. WhatsApp deletes files after about a week (measured: every
// file up to 5 days old opened, every one past 7 was gone), so older photos and
// documents in every chat were lost. Now each file is copied while it can be.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keepWhatsAppFiles, readKeptFile, saveKeptFile } from "../src/lib/whatsapp-files.ts";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const dir = mkdtempSync(join(tmpdir(), "nexus-files-"));
const bytes = (text) => new TextEncoder().encode(text).buffer;
after(() => rmSync(dir, { recursive: true, force: true }));

test("a file is kept once, read back, and never fetched twice", async () => {
  const asked = [];
  const opts = {
    dir,
    list: async () => [{ mediaId: "101", phoneNumberId: "9" }, { mediaId: "102", phoneNumberId: "9" }],
    download: async (line, id) => (asked.push([line, id]), { bytes: bytes(`file ${id}`), mimeType: "image/jpeg" }),
  };
  assert.deepEqual(await keepWhatsAppFiles(opts), { kept: 2, failed: 0 });
  assert.deepEqual(await keepWhatsAppFiles(opts), { kept: 0, failed: 0 });
  assert.deepEqual(asked, [["9", "101"], ["9", "102"]]);
  assert.equal(String(await readKeptFile("101", dir)), "file 101");
  assert.equal(await readKeptFile("999", dir), null);
});

test("one that fails is tried again later, and costs the others nothing", async () => {
  let now = 1_000_000;
  let up = false;
  const opts = {
    dir,
    now: () => now,
    list: async () => [{ mediaId: "201", phoneNumberId: "9" }, { mediaId: "202", phoneNumberId: "9" }],
    download: async (_line, id) => {
      if (id === "201" && !up) throw new Error("Meta is down");
      return { bytes: bytes(id), mimeType: "x/y" };
    },
  };
  assert.deepEqual(await keepWhatsAppFiles(opts), { kept: 1, failed: 1 });
  up = true;
  assert.deepEqual(await keepWhatsAppFiles(opts), { kept: 0, failed: 0 }, "not hammered");
  now += 10 * 60_000;
  assert.deepEqual(await keepWhatsAppFiles(opts), { kept: 1, failed: 0 });
});

test("a full disk stops the copying, and a strange id never leaves the folder", async () => {
  const download = async () => assert.fail("asked Meta with no room to keep the answer");
  const full = await keepWhatsAppFiles({ dir, freeBytes: async () => 1e9, list: async () => [{ mediaId: "301", phoneNumberId: "9" }], download });
  assert.deepEqual(full, { kept: 0, failed: 0, full: true });
  assert.equal(await saveKeptFile("../evil", bytes("x"), dir), false);
  assert.equal(await readKeptFile("../../etc/passwd", dir), null);
  assert.ok(readdirSync(dir).every((name) => /^\d+$/.test(name)), "no half-written file is left behind");
});

test("nothing is kept where no folder is set", async () => {
  assert.deepEqual(await keepWhatsAppFiles({ dir: "", list: async () => assert.fail("looked anyway") }), { kept: 0, failed: 0 });
});

test("the list is this week's files, from customers and staff alike", db, async () => {
  const ORG = "14250000-0000-4000-8000-000000000001";
  const pg = (await import("pg")).default;
  const owner = new pg.Pool({ connectionString: OWNER_URL });
  process.env.DATABASE_URL = APP_URL;
  const { listWhatsAppFilesToKeep } = await import("@nexus/db");
  const clean = () => owner.query(`delete from organizations where id = $1`, [ORG]);
  await clean();
  try {
    await owner.query(`insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone) values ($1, 'files-kept', 'Files Kept', '914250000', '814250000', 'Asia/Dubai')`, [ORG]);
    const c = (await owner.query(`insert into contacts (organization_id, wa_id) values ($1, '971500000425') returning id`, [ORG])).rows[0].id;
    const v = (await owner.query(`insert into conversations (organization_id, contact_id, phone_number_id) values ($1, $2, '914250009') returning id`, [ORG, c])).rows[0].id;
    const add = (id, direction, type, age) =>
      owner.query(
        `insert into messages (organization_id, conversation_id, contact_id, wa_message_id, direction, sender_type, message_type, body, raw_payload, status, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, 'x', $8, 'delivered', now() - $9::interval)`,
        [ORG, v, c, `wamid.kept-${id}`, direction, direction === "inbound" ? "contact" : "human_agent", type, JSON.stringify({ type, [type]: { id } }), age]
      );
    await add("77001", "inbound", "image", "1 day");
    await add("77002", "outbound", "document", "2 days");
    await add("77003", "inbound", "image", "20 days");
    await add("77004", "inbound", "text", "1 day");
    const mine = (await listWhatsAppFilesToKeep()).filter((f) => f.phoneNumberId === "914250009");
    assert.deepEqual(mine.map((f) => f.mediaId), ["77001", "77002"]);
  } finally {
    await clean();
    await owner.end();
  }
});
