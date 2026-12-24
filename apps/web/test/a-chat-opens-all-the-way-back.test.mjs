/**
 * A chat showed its newest 50 messages and nothing told anybody there was more
 * (24 Dec 2026): on live, 27 chats hid 3,813 messages, among them the old
 * WhatsApp chats staff had brought in on purpose. The list, too, stopped at 500
 * chats without saying so.
 */
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** A server holding one chat of 120 messages and 1,200 chats, answering as the real one does. */
const asked = [];
let failing = false;
const message = (n) => ({ id: `m${n}`, conversationId: "chat", direction: "inbound", senderType: "contact", body: `${n}`, status: "read", createdAt: new Date(Date.UTC(2026, 7, 1, 0, n)).toISOString() });
const ALL = Array.from({ length: 120 }, (_, i) => message(i));
globalThis.window = { localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} }, location: { pathname: "/inbox", search: "" }, addEventListener() {}, dispatchEvent() {} };
globalThis.fetch = async (address) => {
  const url = new URL(String(address), "http://nexus.test");
  asked.push(url.pathname + url.search);
  if (failing) return new Response(JSON.stringify({ error: "The server is resting." }), { status: 500 });
  if (url.pathname.endsWith("/messages")) {
    const before = url.searchParams.get("before");
    const end = before ? ALL.findIndex((m) => m.id === before) : ALL.length;
    const page = ALL.slice(Math.max(0, end - (before ? 100 : 50)), end);
    return Response.json({ messages: page, older: end - page.length > 0, ...(before ? {} : { timeline: [] }) });
  }
  if (url.pathname.endsWith("/conversations")) {
    const limit = Number(url.searchParams.get("limit") ?? 500);
    return Response.json({ conversations: Array.from({ length: Math.min(limit, 1200) }, (_, i) => ({ id: `c${i}` })), more: limit < 1200 });
  }
  return Response.json({});
};

const { useInboxStore } = await import("../lib/store.ts");
const state = () => useInboxStore.getState();
const ids = () => (state().messagesByConversation.chat ?? []).map((m) => Number(m.id.slice(1)));

beforeEach(() => {
  failing = false;
  asked.length = 0;
  useInboxStore.setState({ messagesByConversation: {}, olderByConversation: {}, conversations: [], selectedOrg: "sfs-international", conversationLimit: 500, moreConversations: false, olderError: "" });
});

test("a long chat says there is more, and brings it a page at a time to its first message", async () => {
  await state().loadMessages("chat");
  assert.deepEqual(ids(), ALL.slice(70).map((_, i) => i + 70));
  assert.equal(state().olderByConversation.chat, true);
  await state().loadOlder("chat");
  assert.equal(ids().length, 120, "every message, in order");
  assert.deepEqual(ids(), ALL.map((_, i) => i));
  assert.equal(state().olderByConversation.chat, false);
  assert.ok(asked.at(-1).endsWith("/messages?before=m70"));
  await state().loadOlder("chat");
  assert.equal(asked.length, 2, "nothing more is asked for once the chat is whole");
});

test("a new message or a reload does not throw away the old messages already on screen", async () => {
  await state().loadMessages("chat");
  await state().loadOlder("chat");
  await state().loadMessages("chat");
  assert.equal(ids().length, 120);
  assert.equal(state().olderByConversation.chat, false);
});

test("a chat reloaded after a long time away shows the newest page, never a gap in the middle", async () => {
  useInboxStore.setState({ messagesByConversation: { chat: ALL.slice(0, 10) }, olderByConversation: { chat: false } });
  await state().loadMessages("chat");
  assert.equal(ids()[0], 70, "messages 10 to 69 were never read, so 0 to 9 cannot stand above 70");
  assert.equal(state().olderByConversation.chat, true);
});

test("older messages that cannot load say so, and keep what is there", async () => {
  await state().loadMessages("chat");
  failing = true;
  await state().loadOlder("chat");
  assert.equal(ids().length, 50);
  assert.match(state().olderError, /resting|could not|again/i);
  assert.equal(state().threadError, "", "the chat itself is fine");
});

test("the list says when a business has more chats, and loads the next 500", async () => {
  await state().loadConversations();
  assert.equal(state().conversations.length, 500);
  assert.equal(state().moreConversations, true);
  await state().loadMoreConversations();
  assert.equal(state().conversations.length, 1000);
  assert.ok(asked.at(-1).includes("limit=1000"));
  await state().loadMoreConversations();
  assert.equal(state().conversations.length, 1200);
  assert.equal(state().moreConversations, false);
});

test("changing business starts at the first 500 again", async () => {
  await state().loadConversations();
  await state().loadMoreConversations();
  state().setSelectedOrg("zipicka");
  assert.equal(state().conversationLimit, 500);
});

test("the chat screen offers the old messages, keeps the reader's place, and says when the chat is whole", () => {
  const page = read("app/inbox/page.tsx");
  assert.match(page, /Show older messages/);
  assert.match(page, /loadOlder\(/);
  assert.match(page, /This is where the chat starts in Nexus\./);
  assert.match(page, /Show older chats/);
  // Loading what is above must not jump to the bottom: the newest message decides.
  assert.match(page, /\}, \[newestKey, selectedConversationId\]\);/);
});

test("the admin's chat reader goes all the way back too", () => {
  const page = read("app/deck/activity/page.tsx");
  assert.doesNotMatch(page, /Latest 50 messages/);
  assert.match(page, /Show older messages/);
  assert.match(page, /getMessages\(chat\.id, /);
});

test("a finished chat is not waiting for anybody", () => {
  const page = read("app/inbox/page.tsx");
  const folder = page.slice(page.indexOf('case "awaiting":'), page.indexOf('case "late":'));
  assert.match(folder, /!isResolvedStatus\(c\)/);
  const late = page.slice(page.indexOf("function isLate("), page.indexOf("function matchesFolder("));
  assert.match(late, /if \(c\.notACustomer \|\| isResolvedStatus\(c\)\) return false;/);
});
