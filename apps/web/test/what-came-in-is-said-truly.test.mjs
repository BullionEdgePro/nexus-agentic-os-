/**
 * What the screens say about old chats and old mail (24 Dec 2026). They said
 * "173 chats" of 93, blamed the 24-hour rule for a refusal that had another
 * cause, offered a button that could only be refused, told people to press a
 * Connect button that was not there, and promised that only customers' mail was
 * read, which had not been true for three months.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { broughtInSaid, pastChatsSaid } from "@/lib/old-chats";
import { PastChats, WhatsAppCard } from "@/app/deck/my-clients/connections";

const status = (over) => ({ state: "done", requestedAt: "2026-11-26T08:00:00Z", progress: 100, imported: 2098, chats: 93, oldest: "2026-08-02T06:00:00Z", stalled: false, error: null, updatedAt: "2026-11-26T09:00:00Z", ...over });
const nothing = { imported: 0, chats: 0, oldest: null };

test("past chats that are in: how many, and back to when", () => {
  assert.deepEqual(pastChatsSaid(status()), { state: "in", text: "Past chats are in: 2,098 messages in 93 chats, back to 2 Aug 2026." });
  assert.equal(pastChatsSaid(status({ imported: 1, chats: 1 })).text, "Past chats are in: 1 message in 1 chat, back to 2 Aug 2026.");
  assert.deepEqual(pastChatsSaid(status(nothing)), { state: "in", text: "WhatsApp had no past chats to send." });
});

test("on their way, or stopped on the way", () => {
  assert.equal(pastChatsSaid(status({ state: "requested", ...nothing })).state, "coming");
  const half = { state: "importing", progress: 60, imported: 40, chats: 3 };
  assert.deepEqual(pastChatsSaid(status(half)), { state: "coming", text: "Past chats are coming in: 60%, 40 messages in 3 chats so far." });
  assert.deepEqual(pastChatsSaid(status({ ...half, stalled: true })), {
    state: "part",
    text: "WhatsApp sent only part of the past chats (60%): 40 messages in 3 chats, back to 2 Aug 2026.",
  });
  assert.equal(pastChatsSaid(status({ state: "requested", stalled: true, ...nothing })).text, "WhatsApp was asked for the past chats on 26 Nov 2026 and sent none.");
});

test("not here, and why", () => {
  assert.deepEqual(pastChatsSaid(null), { state: "none", text: "Chats from before this number was connected are not in Nexus." });
  assert.match(pastChatsSaid(status({ state: "declined", ...nothing })).text, /sharing was switched off/);
  assert.match(pastChatsSaid(status({ state: "refused", ...nothing })).text, /^WhatsApp refused to send the past chats\./);
  assert.match(pastChatsSaid(status({ state: "refused" })).text, /2,098 messages in 93 chats, back to 2 Aug 2026, are here from before\./);
});

test("old mail and Page chats", () => {
  assert.equal(broughtInSaid(null, "email"), null);
  assert.equal(broughtInSaid({ messages: 1234, oldest: "2026-07-03T06:00:00Z", done: false }, "email"), "1,234 old emails so far, back to 3 Jul 2026. Still reading.");
  assert.equal(broughtInSaid({ messages: 1, oldest: "2026-07-03T06:00:00Z", done: true }, "message"), "1 old message, back to 3 Jul 2026.");
  assert.equal(broughtInSaid({ messages: 0, oldest: null, done: true }, "email"), "No old emails to bring in.");
  assert.equal(broughtInSaid({ messages: 0, oldest: null, done: false }, "email"), "Looking through the old emails.");
});

const NOW = Date.parse("2026-12-24T12:00:00Z");
const draw = (s, connectedAt) =>
  renderToStaticMarkup(createElement(PastChats, { status: s, connectedAt, now: NOW, asking: false, onAsk: () => undefined }));

test("WhatsApp can be asked again only while it could still say yes", () => {
  const today = "2026-12-24T02:00:00Z";
  const lastMonth = "2026-11-11T09:00:00Z";
  const refused = status({ state: "refused", ...nothing });
  assert.match(draw(refused, today), /Ask WhatsApp again/);
  assert.match(draw(null, today), /Ask WhatsApp/);
  assert.doesNotMatch(draw(refused, lastMonth), /<button/);
  assert.doesNotMatch(draw(null, lastMonth), /<button/);
  assert.doesNotMatch(draw(status({ state: "declined", ...nothing }), today), /<button/, "sharing was off: only connecting again changes that");
  assert.doesNotMatch(draw(status(), today), /<button/);
});

const provider = { id: "whatsapp", name: "WhatsApp Business", configured: true, offers: "o", cannot: "c", needs: null, scopes: [] };
const connection = (over) => ({ id: "1", provider: "whatsapp", displayName: "+971 50 000 0000", avatarUrl: null, scopes: [], connectedAt: "2026-11-11T09:00:00Z", lastSyncedAt: null, lastError: null, broughtIn: null, usable: true, ...over });
const card = (c) =>
  renderToStaticMarkup(
    createElement(WhatsAppCard, { provider, connection: c, busy: false, setBusy: () => {}, onNotice: () => {}, onError: () => {}, onChange: async () => {} })
  );

test("a line that has to be connected again says so, and has the button for it", () => {
  const html = card(connection({ lastError: "WhatsApp no longer accepts the key this number was connected with. Connect it again." }));
  assert.match(html, /<p class="cnx-needs">WhatsApp no longer accepts the key/);
  assert.match(html, /<button[^>]*>Connect again<\/button>/);
  assert.match(html, /Disconnect Account/, "first on the phone: WhatsApp sends old chats once per connection");
  assert.match(html, /Share chat history/);
  assert.doesNotMatch(card(connection()), /Connect again/, "a line that works is left alone");
});
