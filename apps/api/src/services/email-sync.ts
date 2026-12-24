/**
 * Pulling connected mailboxes into the inbox — on demand and on a schedule.
 *
 * ============================================================
 * ONE DEFINITION, TWO CALLERS
 * ============================================================
 *
 * `gmailToken` and `runEmailSync` began life inside the connections route,
 * where the manual "sync my mailbox now" button calls them. The background
 * sweep needs exactly the same two steps — resolve a usable token, then read a
 * person's client mail into email conversations — so they live here and the
 * route imports them. A second copy would be a second thing to keep right, and
 * the privacy boundary these enforce is not one to maintain twice.
 *
 * ============================================================
 * WHAT THE SWEEP MUST NOT DO
 * ============================================================
 *
 * One person's expired token, revoked consent, or Gmail hiccup must not stop
 * the rest from syncing. Each mailbox is its own try; a failure is recorded on
 * that connection's row — where the staff member who owns it reads it — and the
 * loop moves on. The read is idempotent (dedup on the Gmail message id), so a
 * cycle that overlaps a manual sync, or the next cycle, stores nothing twice.
 *
 * ============================================================
 * WHAT COMES IN (24 Dec 2026)
 * ============================================================
 *
 * lib/mailbox-walk.ts reads INBOX and Sent once, all the way back 180 days, and
 * after that only what is new. What it brings is one of three things:
 *
 *   - mail since the mailbox was last read: ordinary traffic, however late it
 *     is read. A customer who wrote while a sign-in was broken is waiting;
 *   - what somebody answered in the mailbox itself: their answer;
 *   - older mail: history. It has its own time, its chat is finished, and it
 *     tells nobody anything happened today.
 */
import {
  addressesOnFile,
  connectionExpiry,
  connectionReading,
  connectionSecret,
  emailReplyContext,
  findOrCreateEmailConversation,
  findOrCreateEmailContact,
  insertSyncedEmailMessage,
  listConnections,
  listGmailConnectionsForSync,
  listImapConnectionsForSync,
  recordSync,
  refreshStoredAccessToken,
  saveConnectionReading,
  type ReadingHistory,
  withAllTenants,
  withTenant,
  markNotACustomer,
  recordEmailBounce,
  optOutOfEmailCampaigns,
  pauseBroadcastIfFailing,
  withAllTenants as withEveryTenant,
  withSavepoint,
  isolated,
} from "@nexus/db";
import { looksLikeAnOptOut } from "@nexus/agents";
import { bounceAddresses } from "../lib/campaign-email.js";
import {
  fetchGmailProfile,
  fetchMessageThreadingHeaders,
  refreshGoogleToken,
  sendGmail,
} from "../lib/gmail.js";
import { isGoogle, sendEmailImap } from "../lib/imap-email.js";
import { emailsIn, freshPartOfEmail, isAutomatedMail, nameBeside, senderName } from "../lib/mail-filter.js";
import {
  mailboxProblem,
  readToTheEnd,
  startMark,
  walkGmail,
  walkImap,
  type MailboxMark,
  type MailHead,
  type MailRules,
  type WalkOptions,
} from "../lib/mailbox-walk.js";
import { scoreLead, recordLeadAssessment } from "@nexus/leads";
import { logger } from "../lib/logger.js";
import { isPlatformSender } from "../lib/platform-senders.js";

/** Whose mailbox — an (org, employee) pair. Gmail is always a person's here. */
export interface MailboxOwner {
  organizationId: string;
  employeeId: string | null;
}

/**
 * A usable Gmail access token, refreshed if it has expired.
 *
 * Google's access tokens last an hour, so refreshing is the ordinary path
 * rather than the exception, and it happens HERE — once, in front of every
 * Gmail call — instead of being remembered at each call site.
 *
 * The refresh writes back only the access token. A Google refresh response does
 * not include a new refresh token, and round-tripping through `saveConnection`
 * would write null over the working one, leaving a connection that dies an hour
 * later with nothing to renew it.
 */
export async function gmailToken(
  owner: MailboxOwner
): Promise<{ accessToken: string; scopes: string[] } | { error: string; status: 404 | 409 }> {
  const stored = await withTenant(owner.organizationId, () =>
    connectionSecret(owner.organizationId, owner.employeeId, "gmail")
  );
  if (!stored) {
    return {
      error: "Gmail is not connected, or the stored sign-in can no longer be read. Connect it again.",
      status: 404,
    };
  }

  const fresh = await withTenant(owner.organizationId, () =>
    connectionExpiry(owner.organizationId, owner.employeeId, "gmail")
  );
  // A minute of slack: a token that expires while the request is in flight
  // fails in a way that looks like a revoked connection.
  const stillGood = fresh && fresh.getTime() - Date.now() > 60_000;
  if (stillGood) return { accessToken: stored.accessToken, scopes: stored.scopes };

  if (!stored.refreshToken) {
    return {
      error:
        "This Gmail sign-in has expired and carries nothing to renew it — that happens when consent was given without offline access. Connect it again.",
      status: 409,
    };
  }

  // 409, NOT 401. A Google sign-out is a conflict with this connection's state,
  // not this person's Nexus session lapsing — and the web client reads every 401
  // as the latter and replaces these sentences with "sign in again" (12 Oct 2026).
  try {
    const renewed = await refreshGoogleToken(stored.refreshToken);
    // Isolated (caught-error audit, 3 Nov 2026): failing here must not leave the request's transaction refusing everything after it.
    await isolated(() =>
      withTenant(owner.organizationId, () =>
        refreshStoredAccessToken(owner.organizationId, owner.employeeId, "gmail", renewed.accessToken, renewed.expiresAt)
      )
    );
    return { accessToken: renewed.accessToken, scopes: stored.scopes };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await withTenant(owner.organizationId, () =>
      recordSync(owner.organizationId, owner.employeeId, "gmail", mailboxProblem(err))
    );
    return {
      error: message.startsWith("GMAIL_RECONNECT")
        ? "Google has signed this connection out — access was revoked or the password changed. Connect it again."
        : "Could not renew the Gmail sign-in just now. Try again shortly.",
      status: 409,
    };
  }
}

/** One fetched message, in the shape the insert loop below needs — the common
 *  ground between a Gmail message and an IMAP one, which differ only in transport. */
interface FetchedMail {
  id: string;
  from: string | null;
  body: string;
  snippet?: string | null;
  /** Read only to recognise a bounce; the inbox does not store it. */
  subject?: string | null;
  threadId?: string | null;
  receivedAt: string | null;
  /** True when no person wrote it: lists, bulk, no-reply, auto-replies. */
  automated: boolean;
  /** From before the mailbox was connected: history, not something to do. */
  old: boolean;
}

/**
 * File a mailbox's recent mail into the inbox — the shared half of both
 * transports, so the rules and the dedup live in ONE place.
 *
 * EVERY EMAIL FROM A PERSON (the owner's decision, 2026-09-30). The sender
 * becomes a customer if they aren't one already, and gets one email
 * conversation, like a WhatsApp chat. Skipped: automated mail (see
 * lib/mail-filter.ts), and anything from the mailbox's own address. Dedup is on
 * the message id, so a re-sync, or the same mail seen twice, stores nothing new.
 *
 * A new conversation from a staff member's mailbox is assigned to them; from a
 * business mailbox it lands in Unassigned, where auto-assign (if the business
 * turned it on) or a person hands it out.
 */
async function storeInboxMail(
  owner: MailboxOwner,
  ownerAddress: string,
  messages: FetchedMail[]
): Promise<{ newMessages: number; conversations: string[]; skippedAutomated: number }> {
  if (messages.length === 0) return { newMessages: 0, conversations: [], skippedAutomated: 0 };

  return withTenant(owner.organizationId, async () => {
    let newMessages = 0;
    let skippedAutomated = 0;
    const touched = new Set<string>();
    for (const m of messages) {
      const fromEmail = emailsIn(m.from)[0] ?? "";
      if (!fromEmail || fromEmail === ownerAddress) continue;
      // A BOUNCE, read before automated mail is dropped (26 Oct 2026). A
      // campaign email this mailbox sent that came back "address not found"
      // marks that person failed and the address is never tried again. Matched
      // against what was actually sent, so an address merely quoted changes
      // nothing. Best effort: a bounce that cannot be read is still just mail.
      for (const address of m.old ? [] : bounceAddresses({ from: m.from, subject: m.subject ?? null, body: m.body || m.snippet || "" })) {
        try {
          // Its own savepoint, as are the opt-out and the lead score below (3 Nov
          // 2026): "non-fatal" was not true while one failing aborted the
          // mailbox's transaction and lost the whole batch of mail with it.
          await withSavepoint(async () => {
            const hit = await recordEmailBounce(ownerAddress, address);
            if (hit) {
              await withEveryTenant("email bounce: the breaker for the campaign it came from", () =>
                pauseBroadcastIfFailing(hit.broadcastId)
              );
            }
          });
        } catch (err) {
          logger.warn({ err }, "A bounce could not be recorded (non-fatal)");
        }
      }
      if (m.automated) {
        skippedAutomated += 1;
        continue;
      }
      const contactId = await findOrCreateEmailContact(
        owner.organizationId,
        fromEmail,
        senderName(m.from),
        owner.employeeId,
        m.receivedAt
      );
      const conversationId = await findOrCreateEmailConversation(
        owner.organizationId,
        contactId,
        owner.employeeId,
        m.old ? m.receivedAt : null
      );
      touched.add(conversationId);
      const inserted = await insertSyncedEmailMessage({
        organizationId: owner.organizationId,
        conversationId,
        contactId,
        direction: "inbound",
        body: (m.body || m.snippet || "").slice(0, 20_000),
        emailMessageId: m.id,
        emailThreadId: m.threadId || null,
        receivedAt: m.receivedAt,
        old: m.old,
      });
      if (inserted) newMessages += 1;
      // "Unsubscribe" or "stop" in reply to a campaign email: no more campaign
      // emails. The mail itself is kept like any other — a person wrote it.
      // Or the subject (audit, 4 Nov 2026): the List-Unsubscribe mailto every
      // campaign email offers sends "unsubscribe" as the subject, not the body.
      if (inserted && (looksLikeAnOptOut(freshPartOfEmail(m.body || m.snippet || "")) || asksToUnsubscribe(m.subject))) {
        await withSavepoint(() => optOutOfEmailCampaigns(contactId)).catch((err) =>
          logger.warn({ err, contactId }, "Email opt-out could not be recorded (non-fatal)")
        );
      }
      // A platform's own mail (Shopify, noon, Amazon, Google, Carrefour
      // Marketplace) is kept and readable, but never a customer waiting.
      if (isPlatformSender(fromEmail)) {
        await markNotACustomer(contactId, "platform", "platform mail");
      }
      // WHY IT MATTERS, scored like a WhatsApp message (24 Oct 2026): a new
      // email from a person gets a lead assessment, so My queue can say
      // "Wants to buy" or "Complaint" for email too. Only the part they wrote
      // this time — not the history quoted under it. Best effort: a scoring
      // failure never loses the mail.
      if (inserted && !m.old && !isPlatformSender(fromEmail)) {
        const fresh = freshPartOfEmail(m.body || m.snippet || "");
        if (fresh) {
          try {
            const assessment = scoreLead({ text: fresh });
            await withSavepoint(() =>
              recordLeadAssessment({ ...assessment, organizationId: owner.organizationId, contactId, conversationId })
            );
          } catch (err) {
            logger.warn({ err, conversationId }, "Email lead scoring failed (non-fatal)");
          }
        }
      }
    }
    return { newMessages, conversations: [...touched], skippedAutomated };
  });
}

/**
 * What was sent from the mailbox itself, filed as the answer it was.
 *
 * It opens no finished chat and hands nobody anything: whoever wrote it knows.
 * One sent from Nexus is already stored under the same id, and is passed over.
 */
async function storeSentMail(
  owner: MailboxOwner,
  messages: Array<FetchedMail & { to: string; toName: string | null }>
): Promise<{ newMessages: number; conversations: string[] }> {
  let newMessages = 0;
  const conversations: string[] = [];
  for (const m of messages) {
    const contactId = await findOrCreateEmailContact(owner.organizationId, m.to, m.toName, owner.employeeId, m.receivedAt);
    const conversationId = await findOrCreateEmailConversation(
      owner.organizationId,
      contactId,
      owner.employeeId,
      m.old ? m.receivedAt : null
    );
    conversations.push(conversationId);
    const inserted = await insertSyncedEmailMessage({
      organizationId: owner.organizationId,
      conversationId,
      contactId,
      direction: "outbound",
      body: (m.body || m.snippet || "").slice(0, 20_000),
      emailMessageId: m.id,
      emailThreadId: m.threadId || null,
      receivedAt: m.receivedAt,
      employeeId: owner.employeeId,
      old: m.old,
    });
    if (inserted) newMessages += 1;
  }
  return { newMessages, conversations };
}

/** What is kept with a mailbox: its bookmarks, and what they brought in. */
type MailboxHistory = MailboxMark & ReadingHistory;

export interface MailRead {
  newMessages: number;
  threads: number;
  skippedAutomated: number;
}

/**
 * Read one mailbox: what is new, then on through what is old.
 *
 * WHOSE MAIL IS READ IN FULL is settled here, before any text is fetched:
 *
 *   - recent INBOX mail: all of it, as since 30 September. Every person who
 *     writes arrives, and a bounce is recognised by its text;
 *   - older mail and Sent: what a person wrote to a person, never newsletters,
 *     no-reply addresses, colleagues or Nexus's own reports. A business mailbox
 *     (IMAP) brings in everyone; a person's own Gmail only customers on file.
 *     A private mail's text never leaves Google.
 */
async function readMailbox(
  owner: MailboxOwner,
  provider: "gmail" | "imap",
  address: string,
  walk: (start: MailboxMark, rules: MailRules) => Promise<MailboxMark>
): Promise<MailRead> {
  const { organizationId, employeeId } = owner;
  const at = await withTenant(organizationId, () => connectionReading<MailboxHistory>(organizationId, employeeId, provider));
  const total: MailRead = { newMessages: 0, threads: 0, skippedAutomated: 0 };
  if (!at) return total;

  const everyone = provider === "imap";
  // At a company's own domain, the same domain is a colleague. At Gmail it is anybody.
  const domain = address.slice(address.indexOf("@"));
  const colleague = (a: string) => a === address || (!isGoogle(address) && a.endsWith(domain));
  const isOld = (m: MailHead, mark: MailboxMark) => m.at !== null && m.at < mark.liveSince;

  /** Who each sent mail is filed under, settled when it was picked. */
  const sentTo = new Map<string, string>();
  const threads = new Set<string>();
  let brought = at.history?.brought ?? { messages: 0, oldest: null };

  const pick: MailRules["pick"] = async (heads, mark) => {
    const onFile = await withTenant(organizationId, () =>
      addressesOnFile(organizationId, heads.flatMap((h) => (h.folder === "sent" ? h.to : [h.from])))
    );
    return heads.filter((h) => {
      if (h.folder === "inbox") {
        if (!isOld(h, mark)) return true;
        return !h.automated && !colleague(h.from) && (everyone || onFile.has(h.from));
      }
      if (h.automated) return false;
      const others = h.to.filter((a) => a !== address);
      const to =
        others.find((a) => onFile.has(a)) ??
        (everyone ? others.find((a) => !colleague(a) && !isAutomatedMail({ from: a })) : undefined);
      if (to) sentTo.set(h.id, to);
      return to !== undefined;
    });
  };

  const file: MailRules["file"] = async (mails, mark) =>
    withTenant(organizationId, async () => {
      // In the order they were written, so a chat starts where it started.
      const inOrder = [...mails].sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
      const asFetched = inOrder.map((m) => ({ ...m, from: m.fromText, receivedAt: m.at, old: isOld(m, mark) }));
      const inbox = await storeInboxMail(owner, address, asFetched.filter((m) => m.folder === "inbox"));
      const sent = await storeSentMail(
        owner,
        asFetched.flatMap((m) => {
          const to = sentTo.get(m.id);
          return m.folder === "sent" && to ? [{ ...m, to, toName: nameBeside(m.toText, to) }] : [];
        })
      );
      total.newMessages += inbox.newMessages + sent.newMessages;
      total.skippedAutomated += inbox.skippedAutomated;
      for (const id of [...inbox.conversations, ...sent.conversations]) threads.add(id);

      const old = asFetched.filter((m) => m.old && !m.automated);
      brought = { messages: brought.messages + old.length, oldest: [brought.oldest, old[0]?.at].filter(Boolean).sort()[0] ?? null };
      const history: MailboxHistory = { ...mark, brought, done: readToTheEnd(mark) };
      if (!(await saveConnectionReading(organizationId, employeeId, provider, at.externalId, history))) {
        throw new Error("This mailbox was disconnected while it was being read.");
      }
    });

  await walk(at.history?.liveSince ? at.history : startMark(at.connectedAt, at.lastSyncedAt), { pick, file });
  return { ...total, threads: threads.size };
}

/** A Gmail mailbox connected with Google sign-in. */
export async function runEmailSync(owner: MailboxOwner, accessToken: string, options: WalkOptions = {}): Promise<MailRead> {
  const profile = await fetchGmailProfile(accessToken);
  return readMailbox(owner, "gmail", profile.emailAddress.trim().toLowerCase(), (start, rules) =>
    walkGmail(accessToken, start, rules, options)
  );
}

/**
 * The IMAP twin of runEmailSync: a business mailbox (Hostinger, or Gmail with
 * an app password) read over IMAP. The owner's address is the mailbox address.
 */
export async function runImapEmailSync(
  owner: MailboxOwner,
  credential: { email: string; password: string },
  options: WalkOptions = {}
): Promise<MailRead> {
  return readMailbox(owner, "imap", credential.email.trim().toLowerCase(), (start, rules) =>
    walkImap(credential.email, credential.password, start, rules, options)
  );
}

export interface EmailSyncResult {
  /** Mailboxes read without error. */
  synced: number;
  /** Mailboxes that could not be read — their last state still stands. */
  failed: number;
  /** New messages stored across all mailboxes this cycle. */
  newMessages: number;
}

/**
 * Read every connected staff mailbox, on a schedule.
 *
 * ============================================================
 * WHY A SWEEP AND NOT INBOX-OPEN ALONE
 * ============================================================
 *
 * The manual path only ever runs when a person opens their own inbox, for their
 * own mailbox. That leaves a customer's email sitting unseen until the one staff
 * member it concerns happens to look — which is exactly the unreliability the
 * whole "email as a real channel" ask was about. The sweep makes inbound mail
 * arrive on its own, for everyone, the way WhatsApp already does.
 *
 * withAllTenants, and the reason is the whole point: it reads every business's
 * staff connections in one pass. Left unwrapped it would return zero rows under
 * RLS and report a clean sync of nothing forever — the calendar sync learned
 * that the expensive way, so the reason is stated where the assert can see it.
 *
 * Each mailbox is its own try. A token that will not refresh, a revoked consent,
 * a Gmail blip: the reason is recorded on that connection's row where its owner
 * reads it, and the loop moves on. One person's broken sign-in never stops the
 * rest.
 */
export async function syncAllMailboxes(): Promise<EmailSyncResult> {
  const owners = await withAllTenants(
    "email sync reads every connected staff mailbox in one pass",
    () => listGmailConnectionsForSync()
  );

  const result: EmailSyncResult = { synced: 0, failed: 0, newMessages: 0 };
  // Old mail is brought in a stretch per sweep, and never at the cost of the next
  // sweep's new mail: five minutes between all of them.
  const oldMailUntil = Date.now() + 5 * 60_000;
  const time = (): WalkOptions => ({ oldMailMs: Math.min(45_000, oldMailUntil - Date.now()) });

  for (const owner of owners) {
    try {
      const token = await gmailToken(owner);
      if ("error" in token) {
        // gmailToken already recorded a refresh failure where the owner reads
        // it; the config states (never connected, no offline access) are not
        // sync errors and are left off the row rather than rewritten every
        // cycle into noise.
        result.failed++;
        continue;
      }

      const { newMessages } = await runEmailSync(owner, token.accessToken, time());
      await withTenant(owner.organizationId, () =>
        recordSync(owner.organizationId, owner.employeeId, "gmail", null)
      );
      result.synced++;
      result.newMessages += newMessages;
    } catch (err) {
      result.failed++;
      await withTenant(owner.organizationId, () =>
        recordSync(owner.organizationId, owner.employeeId, "gmail", mailboxProblem(err))
      ).catch(() => undefined);
      logger.warn(
        { err, organizationId: owner.organizationId, employeeId: owner.employeeId },
        "A mailbox could not be synced — its last state still stands"
      );
    }
  }

  // The IMAP mailboxes, in the same pass and with the same per-mailbox isolation.
  // A Hostinger blip or a changed password fails only its own row.
  const imapOwners = await withAllTenants(
    "email sync reads every connected business (IMAP) mailbox in one pass",
    () => listImapConnectionsForSync()
  );
  for (const owner of imapOwners) {
    try {
      const secret = await withTenant(owner.organizationId, () =>
        connectionSecret(owner.organizationId, owner.employeeId, "imap")
      );
      if (!secret) {
        result.failed++;
        continue;
      }
      const { newMessages } = await runImapEmailSync(
        { organizationId: owner.organizationId, employeeId: owner.employeeId },
        { email: owner.email, password: secret.accessToken },
        time()
      );
      await withTenant(owner.organizationId, () =>
        recordSync(owner.organizationId, owner.employeeId, "imap", null)
      );
      result.synced++;
      result.newMessages += newMessages;
    } catch (err) {
      result.failed++;
      await withTenant(owner.organizationId, () =>
        recordSync(owner.organizationId, owner.employeeId, "imap", mailboxProblem(err))
      ).catch(() => undefined);
      logger.warn(
        { err, organizationId: owner.organizationId, employeeId: owner.employeeId },
        "A business mailbox could not be synced — its last state still stands"
      );
    }
  }

  logger.info(result, "Mailboxes synced");
  return result;
}

/**
 * A subject that is the unsubscribe request itself: what the List-Unsubscribe
 * mailto sends. Only that word, so a real email that merely mentions it is not
 * read as one.
 */
function asksToUnsubscribe(subject: string | null | undefined): boolean {
  return /^\s*(re:\s*)?unsubscribe\s*$/i.test(subject ?? "");
}

/** Add "Re: " unless the subject already carries one (any case, once). */
function replySubject(subject: string | null): string {
  const base = (subject ?? "").trim();
  if (!base) return "Re: (no subject)";
  return /^re:/i.test(base) ? base : `Re: ${base}`;
}

export interface SentEmailReply {
  /** The Gmail id of the message just sent — stored so the next sync dedups it. */
  gmailMessageId: string;
  /** The thread it went out on, for the stored row. */
  threadId: string | null;
}

/**
 * Reply to an email conversation, as the staff member who owns the client.
 *
 * The other half of "email is a real channel": inbound arrives on its own (the
 * sweep), and this sends the answer back from the inbox, on the same thread, so
 * the customer sees a reply rather than a new mail out of nowhere.
 *
 * It leaves from the OWNER's mailbox — a reply to a client is from the person
 * whose client they are, sent as themselves — resolved through the same
 * `gmailToken` the sweep uses. The reply threads three ways: Gmail's threadId
 * groups it in the sender's mailbox, and In-Reply-To/References onto the last
 * message's Message-ID thread it in the recipient's client, under a matching
 * "Re: …" subject.
 *
 * Refuses honestly rather than sending wrong: no address on file, a contact
 * owned by nobody, or a mailbox that will not authorise each throw a message the
 * inbox can show. A missing thread (an email conversation with nothing synced
 * yet) is not a refusal — it sends a fresh thread.
 *
 * The Gmail id it returns is stored on the outbound row as email_message_id, so
 * when the sweep later sees this very message in the mailbox its dedup skips it
 * rather than appending a second copy.
 */
export async function sendEmailReply(conversationId: string, text: string): Promise<SentEmailReply> {
  const ctx = await emailReplyContext(conversationId);
  if (!ctx) {
    throw new Error("This conversation could not be found to reply to.");
  }
  if (!ctx.toEmail) {
    throw new Error(
      "This client has no email address on file, so there is nowhere to send the reply. Add one to their client record first."
    );
  }
  // A customer who emailed a BUSINESS mailbox belongs to no one staff member:
  // the reply leaves from that business mailbox (connected with employee null).
  const owner = { organizationId: ctx.organizationId, employeeId: ctx.ownerEmployeeId };

  // A business (IMAP) mailbox wins if this staff member has one connected: the
  // reply leaves from it over SMTP. For IMAP-synced mail the stored message id IS
  // the RFC-822 Message-ID, so In-Reply-To threads it directly with no header
  // fetch. The subject is not stored, so a plain "Re:" carries it — the
  // In-Reply-To is what actually threads it in the recipient's client.
  const personal = owner.employeeId
    ? await withTenant(owner.organizationId, () => listConnections(owner.organizationId, owner.employeeId))
    : [];
  const business = await withTenant(owner.organizationId, () => listConnections(owner.organizationId, null));
  const personalImap = personal.find((conn) => conn.provider === "imap" && conn.usable);
  const businessImap = business.find((conn) => conn.provider === "imap" && conn.usable);
  const imapConn = personalImap ?? businessImap;
  const imapOwnerId = personalImap ? owner.employeeId : null;
  if (!imapConn && !owner.employeeId) {
    throw new Error(
      "There is no business mailbox connected for this business to reply from. Connect one in Channels."
    );
  }
  if (imapConn) {
    const secret = await withTenant(owner.organizationId, () =>
      connectionSecret(owner.organizationId, imapOwnerId, "imap")
    );
    if (!secret) {
      throw new Error("The business mailbox sign-in can no longer be read — connect it again.");
    }
    const messageId = await sendEmailImap(imapConn.externalId, secret.accessToken, {
      to: ctx.toEmail,
      subject: "Re: your message",
      body: text,
      inReplyTo: ctx.replyToGmailMessageId,
    });
    logger.info(
      { conversationId, employeeId: ctx.ownerEmployeeId, mailbox: imapConn.externalId, messageId },
      "Email reply sent from the business mailbox"
    );
    return { gmailMessageId: messageId, threadId: ctx.threadId };
  }

  const token = await gmailToken(owner);
  if ("error" in token) throw new Error(token.error);

  // Threading headers come from the message being replied to, fetched on demand
  // because the sync does not store them. Best-effort: if it cannot be read, the
  // reply still sends, threaded by Gmail's threadId alone.
  let inReplyTo: string | null = null;
  let subjectSource: string | null = null;
  if (ctx.replyToGmailMessageId) {
    const headers = await fetchMessageThreadingHeaders(token.accessToken, ctx.replyToGmailMessageId);
    inReplyTo = headers.messageId;
    subjectSource = headers.subject;
  }

  const gmailMessageId = await sendGmail(token.accessToken, {
    to: ctx.toEmail,
    subject: replySubject(subjectSource),
    body: text,
    threadId: ctx.threadId,
    inReplyTo,
  });

  logger.info(
    { conversationId, employeeId: ctx.ownerEmployeeId, gmailMessageId },
    "Email reply sent from the inbox"
  );
  return { gmailMessageId, threadId: ctx.threadId };
}
