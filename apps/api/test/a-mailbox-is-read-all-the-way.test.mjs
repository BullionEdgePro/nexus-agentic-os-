/**
 * READING A MAILBOX ALL THE WAY, ONCE (24 Dec 2026)
 *
 * The sweep read the last three days of INBOX, forty newest: old mail never
 * came in, mail that arrived while a sign-in was broken was lost, and so was
 * every answer somebody wrote in the mailbox itself. These tests drive the real
 * mail library against a small server (test/helpers/small-mail-server.mjs) and
 * hold the promises made to whoever owns the mailbox: nothing skipped, nothing
 * changed in it, and nothing read in full that is not going to be kept.
 */
import { test, mock, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ImapFlow } from "imapflow";
import { startMailServer, towards } from "./helpers/small-mail-server.mjs";

let server;
mock.module("imapflow", { namedExports: { ImapFlow: towards(ImapFlow, () => server.port) } });
const { walkImap, walkGmail, startMark, mailboxProblem, readToTheEnd } = await import("../src/lib/mailbox-walk.ts");

const DAY = 86_400_000;
const NOW = Date.now();
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const ME = "desk@example.com";
const from = (n, days, more = {}) => ({ from: `Customer ${n} <c${n}@shop.test>`, to: ME, at: ago(days), text: `mail ${n}`, ...more });

/** Keeps what a walk files, and the last bookmark, as the service does. */
function shelf(rules = {}) {
  const kept = { mails: [], marks: [], heads: [] };
  kept.rules = {
    pick: async (heads) => {
      kept.heads.push(...heads);
      return rules.pick ? heads.filter(rules.pick) : heads;
    },
    file: async (mails, mark) => {
      await rules.before?.(kept);
      kept.mails.push(...mails);
      kept.marks.push(mark);
    },
  };
  return kept;
}
const bodies = (kept) => kept.mails.map((m) => m.body.trim());
const connected = () => startMark(new Date(NOW), null, new Date(NOW));

afterEach(async () => {
  await server?.stop();
  server = undefined;
});

test("a mailbox is read back to the start, newest first, a stretch at a time", async () => {
  // One mail a day for 250 days: uid 1 is the oldest.
  server = await startMailServer({ folders: { INBOX: Array.from({ length: 250 }, (_, i) => from(249 - i, 249 - i + 0.5)) } });
  const first = shelf();
  const mark = await walkImap(ME, "right", connected(), first.rules, { oldMailMs: 0, batch: 50 });
  assert.equal(first.mails.length, 50, "a first read brings one stretch even with no time to spare");
  assert.ok(bodies(first).includes("mail 0") && bodies(first).includes("mail 49"), "the newest stretch");
  assert.equal(readToTheEnd(mark), false);

  const rest = shelf();
  const end = await walkImap(ME, "right", mark, rest.rules, { batch: 50 });
  assert.equal(readToTheEnd(end), true);
  const all = [...bodies(first), ...bodies(rest)];
  assert.equal(new Set(all).size, all.length, "nothing twice");
  assert.deepEqual(all.map((b) => Number(b.slice(5))).sort((a, b) => a - b), Array.from({ length: 180 }, (_, i) => i), "every mail of 180 days, and none from before");
  assert.ok(rest.mails[0].at > rest.mails.at(-1).at, "newest first");
});

test("after that only new mail is read, oldest first, and none of it is skipped", async () => {
  server = await startMailServer({ folders: { INBOX: [from(1, 3), from(2, 2)] } });
  const first = shelf();
  const mark = await walkImap(ME, "right", connected(), first.rules);
  assert.deepEqual(bodies(first).sort(), ["mail 1", "mail 2"]);

  const quiet = shelf();
  assert.deepEqual(await walkImap(ME, "right", mark, quiet.rules), mark, "a quiet mailbox changes nothing");
  assert.equal(quiet.heads.length, 0);

  // Three weeks of a broken sign-in: 130 mails, more than one stretch.
  for (let i = 10; i < 140; i++) server.deliver("INBOX", from(i, 1));
  const missed = shelf();
  await walkImap(ME, "right", mark, missed.rules, { batch: 50 });
  assert.deepEqual(bodies(missed), Array.from({ length: 130 }, (_, i) => `mail ${i + 10}`));
});

test("it reads INBOX and Sent only, opens them read-only, and never marks a mail as read", async () => {
  server = await startMailServer({
    folders: { INBOX: [from(1, 1)], Sent: [{ from: ME, to: "c1@shop.test", at: ago(0.5), text: "our answer" }], Trash: [from(8, 1)], Junk: [from(9, 1)], Drafts: [from(7, 1)] },
  });
  const kept = shelf();
  await walkImap(ME, "right", connected(), kept.rules);
  assert.deepEqual(kept.mails.map((m) => [m.folder, m.body.trim()]), [["inbox", "mail 1"], ["sent", "our answer"]]);
  assert.deepEqual([...new Set(server.log.filter((l) => /^(SELECT|EXAMINE)/.test(l)))], ["EXAMINE INBOX", "EXAMINE Sent"]);
  assert.ok(!server.log.some((l) => /STORE|COPY|MOVE|EXPUNGE|APPEND|DELETE|BODY\[/.test(l)), "nothing in the mailbox is touched");
});

test("who wrote it is read first, and the text only of mail that is kept", async () => {
  server = await startMailServer({
    folders: { INBOX: [from(1, 40, { headers: { "List-Unsubscribe": "<mailto:x@shop.test>" } }), from(2, 30), from(3, 20)] },
  });
  const kept = shelf({ pick: (h) => !h.automated && h.from === "c2@shop.test" });
  await walkImap(ME, "right", connected(), kept.rules);
  assert.deepEqual(kept.heads.map((h) => [h.from, h.to, h.automated]).sort(), [["c1@shop.test", [ME], true], ["c2@shop.test", [ME], false], ["c3@shop.test", [ME], false]]);
  assert.deepEqual(bodies(kept), ["mail 2"]);
  const texts = server.log.filter((l) => /BODY\.PEEK\[\]/.test(l));
  assert.equal(texts.length, 1);
  assert.match(texts[0], /^UID FETCH 2 /, "only its text ever left the mailbox");
});

test("a read that breaks off carries on where it stopped", async () => {
  server = await startMailServer({ folders: { INBOX: Array.from({ length: 60 }, (_, i) => from(i, 100 - i)) } });
  const broken = shelf();
  // 20 heads + 20 texts, then the line goes dead in the middle of the next stretch.
  server.hangUpAfterFetches = 50;
  await assert.rejects(walkImap(ME, "right", connected(), broken.rules, { batch: 20 }));
  assert.equal(broken.mails.length, 20);
  server.hangUpAfterFetches = Infinity;
  const again = shelf();
  await walkImap(ME, "right", broken.marks.at(-1), again.rules, { batch: 20 });
  assert.equal(new Set([...bodies(broken), ...bodies(again)]).size, 60);
  assert.equal(broken.mails.length + again.mails.length, 60, "and nothing is read twice");
});

test("a server that will not search is a failure, never an empty mailbox", async () => {
  server = await startMailServer({ folders: { INBOX: [from(1, 1)] } });
  server.refuseSearch = true;
  const kept = shelf();
  await assert.rejects(walkImap(ME, "right", connected(), kept.rules));
  assert.equal(kept.marks.length, 0, "nothing is ticked off as read");
});

test("a mailbox whose numbering starts over is read again rather than guessed at", async () => {
  server = await startMailServer({ folders: { INBOX: [from(1, 3), from(2, 2)] } });
  const mark = await walkImap(ME, "right", connected(), shelf().rules);
  server.boxes.INBOX = { validity: 8, next: 1, mails: [] };
  server.deliver("INBOX", from(3, 1));
  const kept = shelf();
  const next = await walkImap(ME, "right", mark, kept.rules);
  assert.deepEqual(bodies(kept), ["mail 3"]);
  assert.equal(next.inbox.validity, "8");
});

test("mail without a Message-ID still gets one of its own", async () => {
  server = await startMailServer({ folders: { INBOX: [from(1, 1, { id: null })], Sent: [{ from: ME, to: "c1@shop.test", at: ago(0.5), id: null }] } });
  const kept = shelf();
  await walkImap(ME, "right", connected(), kept.rules);
  const ids = kept.mails.map((m) => m.id);
  assert.equal(new Set(ids).size, 2, "INBOX 1 and Sent 1 are different mails");
  assert.ok(ids.every((id) => id.includes(ME)), "and another mailbox's first mail is another mail again");
});

test("a mail dated in the future is filed when it arrived", async () => {
  server = await startMailServer({ folders: { INBOX: [from(1, -400, { arrived: ago(2) })] } });
  const kept = shelf();
  await walkImap(ME, "right", connected(), kept.rules);
  assert.equal(kept.mails[0].at.slice(0, 16), ago(2).slice(0, 16));
});

test("what went wrong is said in words, with what to do", async () => {
  server = await startMailServer({ folders: { INBOX: [] } });
  const refused = await walkImap(ME, "wrong", connected(), shelf().rules).catch((err) => err);
  assert.ok(refused instanceof Error);
  assert.match(mailboxProblem(refused), /no longer accepts the saved password\. Connect it again/);
  assert.match(mailboxProblem(Object.assign(new Error("connect ETIMEDOUT 1.2.3.4:993"), { code: "ETIMEDOUT" })), /did not answer\. Nexus tries again/);
  assert.match(mailboxProblem(new Error("GMAIL_RECONNECT: Token has been expired or revoked.")), /Google has signed this connection out\. Connect it again/);
  const strange = mailboxProblem(new Error("select secret from somewhere"));
  assert.doesNotMatch(strange, /secret/, "never the raw error");
});

test("what was missed is traffic; what came before is history", () => {
  // Connected in October, last read on 14 December: everything since is missed mail.
  const connectedAt = new Date("2026-10-01T09:00:00Z");
  const mark = startMark(connectedAt, new Date("2026-12-14T09:00:00Z"), new Date("2026-12-24T09:00:00Z"));
  assert.equal(mark.liveSince, "2026-12-13T09:00:00.000Z");
  assert.equal(mark.until, "2026-06-27T09:00:00.000Z");
  // Never read: the three days before it was connected, as always.
  assert.equal(startMark(connectedAt, null).liveSince, "2026-09-28T09:00:00.000Z");
});

// ------------------------------------------------------------
// Gmail, which counts in time instead of numbers
// ------------------------------------------------------------

/** Google's side: searches by folder and time, newest first, in pages. */
function gmail(mails) {
  const asked = [];
  const google = { asked, mails, status: () => 200 };
  globalThis.fetch = async (address) => {
    const url = new URL(String(address));
    asked.push(url.pathname.split("/").at(-1) + url.search);
    const status = google.status(url);
    if (status !== 200) return Response.json({ error: { message: status === 429 ? "Quota exceeded" : "Gone" } }, { status });
    if (url.pathname.endsWith("/messages")) {
      const query = url.searchParams.get("q");
      const folder = query.startsWith("in:sent") ? "sent" : "inbox";
      const after = Number(/after:(\d+)/.exec(query)?.[1] ?? 0);
      const before = Number(/before:(\d+)/.exec(query)?.[1] ?? 1e12);
      const found = google.mails
        .filter((m) => m.folder === folder && Date.parse(m.at) / 1000 > after && Date.parse(m.at) / 1000 < before)
        .sort((a, b) => b.at.localeCompare(a.at));
      const start = Number(url.searchParams.get("pageToken") ?? 0);
      const end = start + Number(url.searchParams.get("maxResults"));
      return Response.json({ messages: found.slice(start, end).map((m) => ({ id: m.id })), ...(end < found.length ? { nextPageToken: String(end) } : {}) });
    }
    const mail = google.mails.find((m) => url.pathname.endsWith(`/${m.id}`));
    const full = url.searchParams.get("format") === "full";
    return Response.json({
      id: mail.id,
      threadId: `t-${mail.id}`,
      internalDate: String(Date.parse(mail.at)),
      payload: {
        mimeType: "text/plain",
        headers: [{ name: "From", value: mail.from }, { name: "To", value: mail.to }, ...Object.entries(mail.headers ?? {}).map(([name, value]) => ({ name, value }))],
        ...(full ? { body: { data: Buffer.from(mail.text).toString("base64url") } } : {}),
      },
    });
  };
  return google;
}
const gm = (id, folder, days, more = {}) => ({ id, folder, at: ago(days), from: folder === "sent" ? ME : `C <${id}@shop.test>`, to: folder === "sent" ? "c@shop.test" : ME, text: `text ${id}`, ...more });

test("Gmail is read the same way: back to the start, then only what is new", async () => {
  const google = gmail([...Array.from({ length: 70 }, (_, i) => gm(`i${i}`, "inbox", i * 3 + 0.5)), gm("s1", "sent", 4), gm("s2", "sent", 100)]);
  const first = shelf();
  const mark = await walkGmail("key", connected(), first.rules, { oldMailMs: 0, batch: 25 });
  assert.equal(first.mails.filter((m) => m.folder === "inbox").length, 25);
  const rest = shelf();
  const end = await walkGmail("key", mark, rest.rules, { batch: 25 });
  assert.equal(readToTheEnd(end), true);
  const inbox = [...first.mails, ...rest.mails].filter((m) => m.folder === "inbox").map((m) => m.id);
  assert.deepEqual([...new Set(inbox)].sort(), Array.from({ length: 60 }, (_, i) => `i${i}`).sort(), "180 days, one mail every three");
  assert.deepEqual([...new Set([...first.mails, ...rest.mails].filter((m) => m.folder === "sent").map((m) => m.id))].sort(), ["s1", "s2"]);

  const now = (ms) => ({ at: new Date(Date.now() + ms).toISOString() });
  google.mails.push(gm("new1", "inbox", 0, now(1)), gm("new2", "inbox", 0, now(2)));
  const later = shelf();
  await walkGmail("key", end, later.rules);
  assert.deepEqual(later.mails.map((m) => m.id), ["new1", "new2"], "and not the whole mailbox again");
  assert.ok(google.asked.every((a) => !a.startsWith("messages?") || /q=[^&]+/.test(a)), "never a search without words: that means every message");
});

test("the text of a private mail in somebody's Gmail is never fetched", async () => {
  const google = gmail([gm("client", "inbox", 40), gm("doctor", "inbox", 41)]);
  const kept = shelf({ pick: (h) => h.from === "client@shop.test" });
  await walkGmail("key", connected(), kept.rules);
  assert.deepEqual(kept.mails.map((m) => m.body), ["text client"]);
  assert.ok(!google.asked.some((a) => a.startsWith("doctor") && /format=full/.test(a)));
});

test("Google saying slow down stops the read where it stands; a mail deleted meanwhile does not", async () => {
  const google = gmail([gm("a", "inbox", 10), gm("b", "inbox", 11)]);
  google.status = (url) => (url.pathname.endsWith("/b") ? 429 : 200);
  const slowed = shelf();
  await assert.rejects(walkGmail("key", connected(), slowed.rules), /Quota/);
  assert.equal(slowed.marks.length, 0, "nothing is ticked off as read");
  google.status = (url) => (url.pathname.endsWith("/b") ? 404 : 200);
  const kept = shelf();
  const mark = await walkGmail("key", connected(), kept.rules);
  assert.deepEqual(kept.mails.map((m) => m.id), ["a"]);
  assert.equal(readToTheEnd(mark), true);
});
