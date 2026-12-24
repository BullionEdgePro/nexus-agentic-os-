import {
  connectionReading,
  connectionSecret,
  findOrCreateContactByExternalId,
  findOrCreateSocialConversation,
  insertSocialMessage,
  listPageConnectionsForSync,
  recordSync,
  saveConnectionReading,
  withAllTenants,
  withTenant,
  type ReadingHistory,
} from "@nexus/db";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

/**
 * The chats of every connected Facebook Page and Instagram account (24 Dec 2026).
 *
 * The webhook brings what a customer writes from the day of connecting, and only
 * text. Missing were the chats from before, photos, and every reply somebody
 * typed in Messenger or Instagram itself: a chat that was answered stood as
 * waiting. So the chats are read too, newest first, down to the first one that
 * has not changed since the last reading.
 *
 * WHAT META GIVES: its newest 20 messages of each chat, no more, and until its
 * App Review has passed only chats with people who have a role on the app.
 */

type Provider = "facebook" | "instagram";
const NAME: Record<Provider, string> = { facebook: "Facebook", instagram: "Instagram" };

interface PageHistory extends ReadingHistory {
  /** Messages from here on are ordinary traffic; before it, history. */
  liveSince: string;
  /** Every chat that changed up to here is in. */
  readTo?: string;
  /** A first reading that ran out of time goes on from here. */
  resume?: string | null;
}

interface PageMessage {
  id: string;
  created_time: string;
  from?: { id?: string };
  message?: string;
  sticker?: string;
  attachments?: { data?: Array<{ mime_type?: string; image_data?: unknown; video_data?: unknown }> };
}
interface PageChat {
  updated_time: string;
  participants?: { data?: Array<{ id?: string; name?: string; username?: string }> };
  messages?: { data?: PageMessage[] };
}

class MetaRefusal extends Error {
  constructor(readonly code: number | null, message: string) {
    super(message);
  }
}

async function chatsPage(provider: Provider, token: string, after: string | null): Promise<{ chats: PageChat[]; next: string | null }> {
  const url = new URL(`https://graph.facebook.com/${env.metaGraphApiVersion}/me/conversations`);
  url.searchParams.set("platform", provider === "facebook" ? "messenger" : "instagram");
  url.searchParams.set("limit", "25");
  url.searchParams.set("fields", "updated_time,participants,messages.limit(20){id,created_time,from,message,attachments,sticker}");
  if (after) url.searchParams.set("after", after);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
  const said = (await response.json().catch(() => null)) as {
    data?: PageChat[];
    paging?: { next?: string; cursors?: { after?: string } };
    error?: { code?: number; message?: string };
  } | null;
  if (!response.ok || !said?.data) throw new MetaRefusal(said?.error?.code ?? null, said?.error?.message ?? `HTTP ${response.status}`);
  return { chats: said.data, next: said.paging?.next ? said.paging.cursors?.after ?? null : null };
}

/** What a message without text was, so that it is not a gap in the chat. */
function wordsFor(m: PageMessage, app: string): string {
  if (m.message) return m.message;
  if (m.sticker) return "[Sticker]";
  const file = m.attachments?.data?.[0];
  const kind = file?.image_data || file?.mime_type?.startsWith("image/") ? "📷 Photo" : file?.video_data ? "🎬 Video" : file ? "📎 File" : "Something without text";
  return `${kind} (open it in ${app})`;
}

/** What went wrong, for whoever looks at the connection. Never Meta's raw words. */
function pageProblem(err: unknown, provider: Provider): string {
  const code = err instanceof MetaRefusal ? err.code : null;
  if (code === 190) return `${NAME[provider]} no longer accepts this connection. Connect it again.`;
  if (code === 10 || code === 3 || (code !== null && code >= 200 && code < 300)) {
    return `${NAME[provider]} does not let Nexus read this account's chats yet (Meta's app review). New messages may still arrive.`;
  }
  return `${NAME[provider]} could not be read just now. Nexus tries again every 15 minutes.`;
}

const DAY = 86_400_000;

async function readPage(organizationId: string, provider: Provider, stopAt: number): Promise<number> {
  const at = await withTenant(organizationId, () => connectionReading<PageHistory>(organizationId, null, provider));
  const secret = await withTenant(organizationId, () => connectionSecret(organizationId, null, provider));
  if (!at || !secret) throw new MetaRefusal(190, "The stored key cannot be read");
  const account = at.externalId;
  const known = at.history;
  // What was missed long ago is not today's work: three days, as a mailbox first read.
  const liveSince = known?.liveSince ?? new Date(Date.now() - 3 * DAY).toISOString();
  let brought = known?.brought ?? { messages: 0, oldest: null };
  let stored = 0;

  const fileChat = async (chat: PageChat): Promise<void> => {
    const customer = chat.participants?.data?.find((p) => p.id && p.id !== account);
    const messages = (chat.messages?.data ?? [])
      .filter((m) => m.id && m.created_time)
      .map((m) => ({ ...m, at: new Date(m.created_time).toISOString() }))
      .sort((a, b) => a.at.localeCompare(b.at));
    if (!customer?.id || messages.length === 0) return;
    const { contactId } = await findOrCreateContactByExternalId({
      organizationId,
      channel: provider,
      externalId: customer.id,
      displayName: customer.name ?? customer.username ?? null,
      at: messages.at(-1)!.at,
    });
    const isOld = (m: { at: string }) => m.at < liveSince;
    const conversationId = await findOrCreateSocialConversation(organizationId, contactId, provider, isOld(messages[0]) ? messages[0].at : null);
    for (const m of messages) {
      const { messageId } = await insertSocialMessage({
        organizationId,
        conversationId,
        contactId,
        body: wordsFor(m, provider === "facebook" ? "Messenger" : "Instagram"),
        socialMessageId: m.id,
        receivedAtMs: Date.parse(m.at),
        direction: m.from?.id === account ? "outbound" : "inbound",
        old: isOld(m),
      });
      if (!messageId) continue;
      stored += 1;
      if (isOld(m)) brought = { messages: brought.messages + 1, oldest: [brought.oldest, m.at].filter(Boolean).sort()[0] ?? null };
    }
  };

  /**
   * From the newest chat (or where the last reading stopped) down to `until`.
   * Returns the place to go on from when time ran out, null when it got there.
   */
  const readDown = async (from: string | null, until: string | null, save: (next: string | null) => Partial<PageHistory>): Promise<string | null> => {
    let next = from;
    for (;;) {
      const page = await chatsPage(provider, secret.accessToken, next);
      const fresh = page.chats.map((c) => ({ ...c, updated: new Date(c.updated_time).toISOString() })).filter((c) => !until || c.updated > until);
      next = fresh.length < page.chats.length ? null : page.next;
      newest = [newest, ...fresh.map((c) => c.updated)].filter(Boolean).sort().at(-1) ?? null;
      const going = next !== null && Date.now() < stopAt;
      await withTenant(organizationId, async () => {
        for (const chat of fresh) await fileChat(chat);
        const history: PageHistory = { ...state, brought, liveSince, ...save(next) };
        if (!(await saveConnectionReading(organizationId, null, provider, account, history))) {
          throw new Error("This account was disconnected while it was being read.");
        }
        state = history;
      });
      if (!going) return next;
    }
  };

  let newest: string | null = null;
  let state: PageHistory = known ?? { liveSince };

  // What is new. Broken off by time, `readTo` stays, so the next reading starts at the top again.
  if (known?.readTo) await readDown(null, known.readTo, (next) => (next === null ? { readTo: newest ?? known.readTo } : {}));
  // The first reading, or the rest of it.
  if (!known?.readTo || known.resume) {
    const first = !known?.readTo;
    try {
      await readDown(known?.resume ?? null, null, (next) => ({ resume: next, done: next === null, ...(first ? { readTo: newest ?? new Date().toISOString() } : {}) }));
    } catch (err) {
      // Meta does not keep a place in the list for ever: begin the list again.
      if (known?.resume && err instanceof MetaRefusal && err.code === 100) {
        await withTenant(organizationId, () =>
          saveConnectionReading(organizationId, null, provider, account, { ...state, resume: null, readTo: undefined } as PageHistory)
        );
      }
      throw err;
    }
  }
  return stored;
}

export async function syncPageChats(): Promise<{ read: number; failed: number; newMessages: number }> {
  const accounts = await withAllTenants("page chats: every connected Facebook Page and Instagram account", () => listPageConnectionsForSync());
  const result = { read: 0, failed: 0, newMessages: 0 };
  for (const { organizationId, provider } of accounts) {
    try {
      result.newMessages += await readPage(organizationId, provider, Date.now() + 30_000);
      await withTenant(organizationId, () => recordSync(organizationId, null, provider, null));
      result.read += 1;
    } catch (err) {
      result.failed += 1;
      logger.warn({ err, organizationId, provider }, "A Page's chats could not be read");
      await withTenant(organizationId, () => recordSync(organizationId, null, provider, pageProblem(err, provider))).catch(() => undefined);
    }
  }
  if (result.newMessages > 0) logger.info(result, "Page chats read");
  return result;
}
