/**
 * A staff member's WhatsApp number is sent from with the key they gave when they
 * connected it, and that key dies: after 60 days, or when they change their
 * Facebook password. On 18 Dec 2026 one did, and from then on every reply from
 * Nexus on that number would have failed, while the platform's own key could
 * still send from it. The platform's key is tried once, and only when Meta says
 * the key itself is no good: a message must never go out twice.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.META_ACCESS_TOKEN = "platform-key";
const real = await import("@nexus/db");
let ownKey = "own-key";
mock.module("@nexus/db", {
  namedExports: { ...real, isolated: (work) => work(), whatsappSendTokenForNumber: async () => ownKey, recordLineCheck: async () => undefined },
});
const { sendWhatsAppText, sendWhatsAppTemplate, downloadWhatsAppMedia } = await import("../src/lib/whatsapp-client.ts");
const { env } = await import("../src/config/env.ts");

let calls;
let answer;
const said = (status, error) => Response.json(error ? { error } : { messages: [{ id: "wamid.sent" }] }, { status });
beforeEach(() => {
  ownKey = "own-key";
  calls = [];
  globalThis.fetch = async (url, init) => {
    const key = init.headers.Authorization.replace("Bearer ", "");
    calls.push(key === env.metaAccessToken ? "platform" : key);
    return answer(calls.at(-1), String(url));
  };
});

test("an expired key: the reply still goes, once, with the platform's", async () => {
  answer = (key) => (key === "own-key" ? said(401, { code: 190, message: "Error validating access token: Session has expired" }) : said(200));
  assert.equal(await sendWhatsAppText("111", "971500000001", "Hello"), "wamid.sent");
  assert.deepEqual(calls, ["own-key", "platform"]);
  calls = [];
  assert.equal(await sendWhatsAppTemplate("111", "971500000001", "hello", "en"), "wamid.sent");
  assert.deepEqual(calls, ["own-key", "platform"]);
});

test("a refusal for any other reason is never sent a second time", async () => {
  answer = () => said(400, { code: 131047, message: "Re-engagement message" });
  await assert.rejects(sendWhatsAppText("111", "971500000001", "Hello"), /Re-engagement/);
  assert.deepEqual(calls, ["own-key"]);
});

test("when neither key works, the reason told is about the line's own", async () => {
  answer = (key) => said(401, { code: 190, message: key === "own-key" ? "Session has expired" : "No permission" });
  await assert.rejects(sendWhatsAppText("111", "971500000001", "Hello"), /Session has expired/);
  assert.equal(calls.length, 2);
});

test("a number without a key of its own is asked for once, with the platform's", async () => {
  ownKey = null;
  answer = () => said(401, { code: 190, message: "expired" });
  await assert.rejects(sendWhatsAppText("111", "971500000001", "Hello"));
  assert.deepEqual(calls, ["platform"]);
});

test("a customer's photo opens too", async () => {
  answer = (key, url) => {
    if (key === "own-key") return said(401, { code: 190, message: "expired" });
    return url.includes("graph.facebook.com") ? Response.json({ url: "https://media.test/file", mime_type: "image/jpeg" }) : new Response("bytes");
  };
  assert.equal((await downloadWhatsAppMedia("111", "m1")).mimeType, "image/jpeg");
});
