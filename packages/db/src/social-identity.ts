import { getPool, withTenant } from "./client.js";
import type { ConversationChannel } from "@nexus/shared";

/**
 * Finding the person behind a Messenger PSID, an Instagram IGSID, an email.
 *
 * ============================================================
 * A CONTACT IDENTIFIED BY SOMETHING OTHER THAN A PHONE
 * ============================================================
 *
 * `recordInboundMessage` resolves a WhatsApp contact by `(organization_id,
 * wa_id)`. The channels that ride the same Meta plumbing but arrive as a
 * page-scoped id have no wa_id at all, so they cannot use that path — migration
 * 088 gave contacts a second identity, `(organization_id, channel, external_id)`,
 * and this resolves a contact against it.
 *
 * It is the WhatsApp upsert's twin, deliberately: same find-or-create shape, same
 * "never blank out a name already on file" rule, keyed on the external identity
 * instead of the phone. The conversation and the message are NOT its job — this
 * settles only WHO the person is; the caller (the inbound processor, next slice)
 * opens the conversation on the right channel and records the message on top.
 *
 * The `organization_id` is the business that owns the connected Page/account —
 * the caller resolves it from the delivery (a page id maps to one business) and
 * scopes the write to it, so a contact is created under the business that can
 * actually answer, never a global one.
 */

export interface FindOrCreateExternalContactInput {
  /** The business that owns the Page/account the message arrived on. */
  organizationId: string;
  /** The channel the external id belongs to (facebook, instagram, email, …). */
  channel: Extract<ConversationChannel, "facebook" | "instagram" | "email" | "sms">;
  /** The channel-scoped identity: a PSID, an IGSID, an email address. */
  externalId: string;
  /** A name to set if the contact is new or has none yet; never overwrites one. */
  displayName?: string | null;
  /** When they last wrote or were written to. Left out: now. */
  at?: string | null;
}

export interface FindOrCreateExternalContactResult {
  contactId: string;
  /** True only when this call created the row, so the caller can greet once. */
  created: boolean;
}

/**
 * Resolve — creating if new — the contact for a non-WhatsApp external identity.
 *
 * Upserts on the `(organization_id, channel, external_id)` identity added in
 * migration 088. `wa_id` is left null: this person is known by their channel id,
 * not a phone, and the `contacts_has_identity` check is satisfied by external_id.
 * A name already on file is kept; a blank incoming name never erases it.
 */
export async function findOrCreateContactByExternalId(
  input: FindOrCreateExternalContactInput
): Promise<FindOrCreateExternalContactResult> {
  const externalId = input.externalId.trim();
  if (!externalId) {
    // A contact with no identity can never be reached again, and the check
    // constraint would reject the row anyway — fail loudly at the source.
    throw new Error("Cannot create a contact without an external id.");
  }

  return withTenant(input.organizationId, async () => {
    const db = getPool();
    const contact = await db.query<{ id: string; inserted: boolean }>(
      `insert into contacts (organization_id, channel, external_id, display_name, last_message_at)
       values ($1, $2, $3, $4, coalesce($5::timestamptz, now()))
       on conflict (organization_id, channel, external_id) where external_id is not null
       do update set
         display_name = coalesce(contacts.display_name, excluded.display_name),
         last_message_at = greatest(contacts.last_message_at, excluded.last_message_at),
         updated_at = now()
       returning id, (xmax = 0) as inserted`,
      [input.organizationId, input.channel, externalId, input.displayName?.trim() || null, input.at ?? null]
    );
    return { contactId: contact.rows[0].id, created: contact.rows[0].inserted };
  });
}

/**
 * The one conversation for a contact on a given channel, created if new.
 *
 * One per contact per channel, the same rule findOrCreateEmailConversation
 * follows: a person is a single relationship in the inbox, and their Messenger
 * thread is one conversation however many separate messages arrive. Runs inside
 * the caller's tenant context (the processor's withTenant), so RLS scopes it.
 *
 * `oldSince`: an old chat brought in (24 Dec 2026) starts finished, at its own time.
 */
export async function findOrCreateSocialConversation(
  organizationId: string,
  contactId: string,
  channel: Extract<ConversationChannel, "facebook" | "instagram">,
  oldSince: string | null = null
): Promise<string> {
  const db = getPool();
  const existing = await db.query<{ id: string }>(
    `select id from conversations
      where organization_id = $1 and contact_id = $2 and channel = $3
        and status in ('open', 'pending', 'resolved')
      order by opened_at desc
      limit 1`,
    [organizationId, contactId, channel]
  );
  if (existing.rows[0]) return existing.rows[0].id;

  const inserted = await db.query<{ id: string }>(
    `insert into conversations (organization_id, contact_id, channel, status, opened_at)
     values ($1, $2, $3, case when $4::timestamptz is null then 'open' else 'resolved' end, coalesce($4::timestamptz, now()))
     returning id`,
    [organizationId, contactId, channel, oldSince]
  );
  return inserted.rows[0].id;
}

export interface InboundSocialMessageInput {
  organizationId: string;
  conversationId: string;
  contactId: string;
  body: string;
  /** Meta's message id (the mid) — the dedup key, unique per message. */
  socialMessageId: string;
  /** Milliseconds since epoch from Meta's timestamp, or null to use now(). */
  receivedAtMs: number | null;
  /** "outbound": typed in Messenger or Instagram itself; Meta does not say by whom. */
  direction?: "inbound" | "outbound";
  /** From before the account was connected: marked as history (migration 142). */
  old?: boolean;
}

/**
 * Store one Messenger/Instagram message, or do nothing if already stored.
 *
 * Dedup is the whole point, exactly as on the email channel: Meta redelivers, and
 * the mid (unique via idx_messages_social_message_id) is what stops a message
 * being appended twice. Returns the new message id ONLY when a row was actually
 * inserted, so the caller publishes an inbox event once and never on a redelivery.
 */
export async function insertSocialMessage(
  input: InboundSocialMessageInput
): Promise<{ messageId: string | null }> {
  const receivedAt = input.receivedAtMs && input.receivedAtMs > 0 ? new Date(input.receivedAtMs) : null;
  const { rows } = await getPool().query<{ id: string }>(
    `insert into messages
       (organization_id, conversation_id, contact_id, direction, sender_type,
        message_type, body, status, social_message_id, created_at, raw_payload)
     values ($1, $2, $3, $7, case when $7 = 'inbound' then 'contact' else 'human_agent' end, 'text', $4, 'delivered', $5,
             coalesce($6::timestamptz, now()), $8::jsonb)
     on conflict (social_message_id) where social_message_id is not null do nothing
     returning id`,
    [
      input.organizationId,
      input.conversationId,
      input.contactId,
      input.body,
      input.socialMessageId,
      receivedAt,
      input.direction ?? "inbound",
      input.old ? '{"history_context": {}}' : null,
    ]
  );
  return { messageId: rows[0]?.id ?? null };
}

/** What staff see where a message the customer unsent used to be. */
export const UNSENT_MESSAGE_BODY = "[The customer unsent this message]";

/**
 * Erase an inbound Messenger/Instagram message the customer unsent.
 *
 * Meta's Platform Terms require an app to delete a message the person unsent.
 * Messages are append-only for the app role (048 grants no DELETE), so the row
 * is kept as a marker and its text is overwritten — the customer's words are
 * gone. Scoped to the business and to inbound messages: an unsend can only ever
 * erase what that customer sent to that business. Returns the conversation it
 * was in, or null when Nexus never stored that message.
 */
export async function eraseUnsentSocialMessage(
  organizationId: string,
  socialMessageId: string
): Promise<{ conversationId: string } | null> {
  const { rows } = await getPool().query<{ conversation_id: string }>(
    `update messages
        set body = $3
      where organization_id = $1 and social_message_id = $2 and direction = 'inbound'
      returning conversation_id`,
    [organizationId, socialMessageId, UNSENT_MESSAGE_BODY]
  );
  return rows[0] ? { conversationId: rows[0].conversation_id } : null;
}
