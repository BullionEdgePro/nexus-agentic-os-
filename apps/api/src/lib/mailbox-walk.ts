/**
 * READING A MAILBOX ALL THE WAY, ONCE (24 Dec 2026)
 *
 * Until now a sweep read the last three days of INBOX, forty newest. Three
 * things were lost without a word: mail that arrived while a sign-in was broken,
 * everything from before the mailbox was connected, and every answer somebody
 * wrote in the mailbox itself rather than in Nexus.
 *
 * A folder is now read like a book with a bookmark at each end:
 *
 *   ... older ...  [ low ===== already in ===== high ]  ... new ...
 *
 * Each sweep takes what is above `high`, oldest first and with nothing skipped,
 * then goes on below `low`, newest first, for as long as it has time, until it
 * reaches `until`. The bookmarks are saved with the mail they stand for, so a
 * read that breaks off carries on where it stopped.
 *
 * Who wrote a mail is read before its text, and `pick` says which texts to
 * fetch: what is not going to be kept never leaves the mailbox.
 *
 * READ ONLY. Folders are opened read-only: nothing is marked read, moved or
 * deleted. INBOX and Sent only: never drafts, spam or the bin.
 */
import { simpleParser } from "mailparser";
import { imapClient, toIso } from "./imap-email.js";
import { listGmail, readGmail, type GmailMail } from "./gmail.js";
import { AUTOMATION_HEADERS, emailsIn, isAutomatedMail } from "./mail-filter.js";
import { logger } from "./logger.js";

/** Everything from `low` to `high` is in. IMAP counts in UIDs, Gmail in milliseconds. */
export interface FolderMark {
  /** The numbering these belong to: a mailbox the server renumbers is read afresh. */
  validity: string;
  low: number;
  high: number;
  /** Read all the way back to `until`. */
  done: boolean;
}

export interface MailboxMark {
  /** Mail from here on is ordinary traffic, however late it is read; before it is history. */
  liveSince: string;
  /** Nothing from before this is brought in. */
  until: string;
  inbox?: FolderMark;
  sent?: FolderMark;
}

type Folder = "inbox" | "sent";

/** What is known about a mail without reading its text. Addresses are bare and in lower case. */
export interface MailHead {
  /** The Message-ID (IMAP) or Gmail's own id: what a message is stored once by. */
  id: string;
  folder: Folder;
  from: string;
  to: string[];
  at: string | null;
  automated: boolean;
}

export interface WalkedMail extends MailHead {
  /** As written: "Ada Lovelace <ada@example.com>". */
  fromText: string | null;
  toText: string | null;
  subject: string | null;
  body: string;
  snippet: string | null;
  threadId: string | null;
}

export interface MailRules {
  /** Which of these to read in full. */
  pick: (heads: MailHead[], mark: MailboxMark) => Promise<MailHead[]>;
  /** Stores one stretch together with the bookmark that says it is in. */
  file: (mails: WalkedMail[], mark: MailboxMark) => Promise<void>;
}

export interface WalkOptions {
  /** How long to spend on new mail, and then on old. Both always do at least one stretch. */
  newMailMs?: number;
  oldMailMs?: number;
  batch?: number;
}

const DAY = 86_400_000;
/** WhatsApp gives 180 days of old chats; a mailbox gives the same. */
export const OLD_MAIL_DAYS = 180;

/**
 * Where the reading of a mailbox starts. Mail since it was last read is traffic
 * (it was missed, not old); for one never read, the three days before it was
 * connected, as the sweep always did.
 */
export function startMark(connectedAt: Date, lastReadAt: Date | null, now = new Date()): MailboxMark {
  const live = lastReadAt ? lastReadAt.getTime() - DAY : connectedAt.getTime() - 3 * DAY;
  return {
    liveSince: new Date(live).toISOString(),
    until: new Date(now.getTime() - OLD_MAIL_DAYS * DAY).toISOString(),
  };
}

export const readToTheEnd = (mark: MailboxMark): boolean => Boolean(mark.inbox?.done && (mark.sent?.done ?? true));

function* chunks<T>(all: T[], size: number): Generator<T[]> {
  for (let i = 0; i < all.length; i += size) yield all.slice(i, i + size);
}

/** Reads one stretch and files it. The first stretch always runs; the rest while there is time. */
async function inStretches<T>(all: T[], batch: number, ms: number, work: (part: T[]) => Promise<void>): Promise<boolean> {
  const stopAt = Date.now() + ms;
  let first = true;
  for (const part of chunks(all, batch)) {
    if (!first && Date.now() >= stopAt) return false;
    first = false;
    await work(part);
  }
  return true;
}

// ------------------------------------------------------------
// IMAP
// ------------------------------------------------------------

type Client = ReturnType<typeof imapClient>;

/** Enough of a message for its text, which comes before its attachments. */
const MOST_OF_A_MAIL = 1_000_000;

/** "Name: value" lines, continuation lines joined on, names in lower case. */
function headerLines(raw: Buffer | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of (raw?.toString("utf8") ?? "").replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon > 0) out[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return out;
}

/** The message's own date, unless it has none or claims to be from the future. */
function sentAt(own: Date | string | null | undefined, arrived: Date | string | null | undefined): string | null {
  const iso = toIso(own);
  return iso && Date.parse(iso) < Date.now() + DAY ? iso : toIso(arrived);
}

async function readImap(client: Client, uids: number[], folder: Folder, address: string, mark: MailboxMark, rules: MailRules): Promise<WalkedMail[]> {
  const heads = new Map<number, MailHead>();
  const bare = (people: Array<{ address?: string | undefined }> | undefined) =>
    (people ?? []).flatMap((p) => (p.address ? [p.address.toLowerCase()] : []));
  for await (const msg of client.fetch(uids, { uid: true, envelope: true, internalDate: true, headers: [...AUTOMATION_HEADERS] }, { uid: true })) {
    const at = sentAt(msg.envelope?.date, msg.internalDate);
    if (at && at < mark.until) continue;
    const from = bare(msg.envelope?.from)[0] ?? "";
    heads.set(msg.uid, {
      id: msg.envelope?.messageId || `imap-${mark[folder]!.validity}-${folder}-${msg.uid}@${address}`,
      folder,
      from,
      to: bare(msg.envelope?.to),
      at,
      automated: isAutomatedMail({ from, headers: headerLines(msg.headers) }),
    });
  }
  if (heads.size === 0) return [];
  const picked = new Set(await rules.pick([...heads.values()], mark));
  const wanted = [...heads].flatMap(([uid, head]) => (picked.has(head) ? [uid] : []));
  if (wanted.length === 0) return [];

  const mails = new Map<number, WalkedMail>();
  for await (const msg of client.fetch(wanted, { uid: true, source: { maxLength: MOST_OF_A_MAIL } }, { uid: true })) {
    const head = heads.get(msg.uid);
    if (!msg.source || !head) continue;
    try {
      const parsed = await simpleParser(msg.source);
      const to = parsed.to ? (Array.isArray(parsed.to) ? parsed.to : [parsed.to]) : [];
      mails.set(msg.uid, {
        ...head,
        fromText: parsed.from?.text ?? null,
        toText: to.map((t) => t.text).join(", ") || null,
        subject: parsed.subject ?? null,
        body: (parsed.text || "").slice(0, 20_000),
        snippet: null,
        threadId: null,
      });
    } catch (err) {
      // One unreadable message costs itself, never the mailbox.
      logger.warn({ err, uid: msg.uid }, "One email could not be read and was passed over");
    }
  }
  return uids.flatMap((uid) => mails.get(uid) ?? []);
}

export async function walkImap(
  email: string,
  password: string,
  start: MailboxMark,
  rules: MailRules,
  { newMailMs = 120_000, oldMailMs = 45_000, batch = 100 }: WalkOptions = {}
): Promise<MailboxMark> {
  const client = imapClient(email, password);
  const address = email.trim().toLowerCase();
  let mark = start;
  const save = async (folder: Folder, moved: Partial<FolderMark>, mails: WalkedMail[]) => {
    const next = { ...mark, [folder]: { ...mark[folder]!, ...moved } };
    await rules.file(mails, next);
    mark = next;
  };

  await client.connect();
  try {
    const sent = (await client.list()).find((box) => box.specialUse === "\\Sent")?.path;
    const folders: Array<[Folder, string]> = [["inbox", "INBOX"], ...(sent ? ([["sent", sent]] as Array<[Folder, string]>) : [])];

    const inFolder = async (path: string, work: () => Promise<void>) => {
      const lock = await client.getMailboxLock(path, { readOnly: true });
      try {
        await work();
      } finally {
        lock.release();
      }
    };
    const uidsIn = async (query: Parameters<Client["search"]>[0]) => {
      const found = await client.search(query, { uid: true });
      // `false` is a refused search. "No mail" is a different answer.
      if (!Array.isArray(found)) throw new Error("The mailbox would not list its mail.");
      return found;
    };

    // What is new, in both folders, before anything old.
    for (const [folder, path] of folders) {
      await inFolder(path, async () => {
        const box = client.mailbox;
        if (!box || !box.uidNext) throw new Error("The mailbox did not say where its newest mail is.");
        const validity = String(box.uidValidity);
        if (mark[folder]?.validity !== validity) {
          mark = { ...mark, [folder]: { validity, low: box.uidNext, high: box.uidNext - 1, done: false } };
          return;
        }
        const { high } = mark[folder]!;
        // "n:*" always answers with the last message, even one below n.
        const fresh = (await uidsIn({ uid: `${high + 1}:*` })).filter((uid) => uid > high).sort((a, b) => a - b);
        await inStretches(fresh, batch, newMailMs, async (part) => {
          await save(folder, { high: part[part.length - 1]! }, await readImap(client, part, folder, address, mark, rules));
        });
      });
    }

    const stopAt = Date.now() + oldMailMs;
    for (const [folder, path] of folders) {
      const { low, done } = mark[folder]!;
      if (done) continue;
      await inFolder(path, async () => {
        const old = low > 1 ? (await uidsIn({ uid: `1:${low - 1}`, since: new Date(mark.until) })).sort((a, b) => b - a) : [];
        const untouched = low > mark[folder]!.high;
        if (old.length > 0 && !untouched && Date.now() >= stopAt) return;
        const all = await inStretches(old, batch, stopAt - Date.now(), async (part) => {
          await save(folder, { low: part[part.length - 1]! }, await readImap(client, part, folder, address, mark, rules));
        });
        if (all) await save(folder, { done: true }, []);
      });
    }
  } finally {
    await client.logout().catch(() => undefined);
  }
  return mark;
}

// ------------------------------------------------------------
// Gmail
// ------------------------------------------------------------

/** Gmail's own sorting keeps promotions, social and updates out of Primary. */
const GMAIL_FOLDER: Record<Folder, string> = { inbox: "in:inbox category:primary", sent: "in:sent" };
const seconds = (ms: number) => Math.floor(ms / 1000);

/** Five at a time: well inside what Google allows one person a second. */
async function fewAtATime<T, R>(all: T[], work: (one: T) => Promise<R | null>): Promise<R[]> {
  const out: R[] = [];
  for (const part of chunks(all, 5)) {
    for (const one of await Promise.all(part.map(work))) if (one !== null) out.push(one);
  }
  return out;
}

export async function walkGmail(
  accessToken: string,
  start: MailboxMark,
  rules: MailRules,
  { newMailMs = 120_000, oldMailMs = 45_000, batch = 50 }: WalkOptions = {}
): Promise<MailboxMark> {
  let mark = start;
  const save = async (folder: Folder, moved: Partial<FolderMark>, mails: WalkedMail[]) => {
    const next = { ...mark, [folder]: { ...mark[folder]!, ...moved } };
    await rules.file(mails, next);
    mark = next;
  };

  const read = async (ids: string[], folder: Folder): Promise<{ mails: WalkedMail[]; times: number[] }> => {
    const heads = (await fewAtATime(ids, (id) => readGmail(accessToken, id, { text: false }))).map((m: GmailMail): MailHead => {
      const from = emailsIn(m.from)[0] ?? "";
      return { id: m.id, folder, from, to: emailsIn(m.to), at: m.receivedAt, automated: isAutomatedMail({ from, headers: m.tells }) };
    });
    const picked = heads.length > 0 ? await rules.pick(heads, mark) : [];
    const mails = await fewAtATime(picked, async (head): Promise<WalkedMail | null> => {
      const m = await readGmail(accessToken, head.id, { text: true });
      return m && { ...head, fromText: m.from, toText: m.to, subject: m.subject, body: m.body, snippet: m.snippet, threadId: m.threadId };
    });
    return { mails, times: heads.flatMap((h) => (h.at ? [Date.parse(h.at)] : [])) };
  };

  for (const folder of ["inbox", "sent"] as const) {
    const mine = mark[folder];
    if (!mine) {
      const now = Date.now();
      mark = { ...mark, [folder]: { validity: "gmail", low: now, high: now - 1, done: false } };
      continue;
    }
    // Gmail lists newest first and searches in whole seconds, so the edge is
    // read again: a message seen twice is stored once.
    const ids: string[] = [];
    let page: string | null = null;
    do {
      const listed = await listGmail(accessToken, `${GMAIL_FOLDER[folder]} after:${seconds(mine.high) - 1}`, page, 100);
      ids.push(...listed.ids);
      page = listed.nextPage;
    } while (page);
    await inStretches(ids.reverse(), batch, newMailMs, async (part) => {
      const { mails, times } = await read(part, folder);
      await save(folder, { high: Math.max(mark[folder]!.high, ...times) }, mails);
    });
  }

  const stopAt = Date.now() + oldMailMs;
  for (const folder of ["inbox", "sent"] as const) {
    const { low, high, done } = mark[folder]!;
    if (done) continue;
    const query = `${GMAIL_FOLDER[folder]} before:${seconds(low) + 1} after:${seconds(Date.parse(mark.until))}`;
    let page: string | null = null;
    for (let first = low > high; first || Date.now() < stopAt; first = false) {
      const listed = await listGmail(accessToken, query, page, batch);
      const { mails, times } = await read(listed.ids, folder);
      page = listed.nextPage;
      await save(folder, { low: Math.min(mark[folder]!.low, ...times), done: !page }, mails);
      if (!page) break;
    }
  }
  return mark;
}

// ------------------------------------------------------------
// When it cannot be read
// ------------------------------------------------------------

/**
 * What went wrong, and what the person can do. The library's own words for a
 * refused password are "Command failed", which is what two mailboxes showed for
 * weeks. Never the raw error: this is read by whoever owns the mailbox.
 */
export function mailboxProblem(err: unknown): string {
  const e = (err ?? {}) as { message?: string; code?: string; authenticationFailed?: boolean; responseText?: string };
  const said = `${e.responseText ?? ""} ${e.message ?? ""}`;
  if (/GMAIL_RECONNECT|invalid_grant/i.test(said)) return "Google has signed this connection out. Connect it again.";
  if (e.authenticationFailed || /auth\w* fail|invalid credentials|login fail|incorrect password/i.test(said)) {
    return "The mailbox no longer accepts the saved password. Connect it again with the current one (for Gmail, a new app password).";
  }
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|EAI_AGAIN|timed? ?out|connection (closed|not available)/i.test(`${e.code ?? ""} ${said}`)) {
    return "The mailbox did not answer. Nexus tries again every 15 minutes.";
  }
  return "The mailbox could not be read just now. Nexus tries again every 15 minutes.";
}
