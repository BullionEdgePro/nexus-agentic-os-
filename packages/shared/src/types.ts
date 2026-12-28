// Shared domain types used across apps/api, apps/web, packages/agents, packages/db.

export type BusinessSlug =
  | "zipicka"
  | "juris-prime"
  | "juris-prime-legal"
  | "sfs-international"
  | "abr"
  // Not a customer business: the sandbox Meta's App Reviewer signs in to, so a
  // reviewer connecting their own test Page cannot replace a real business's
  // one-per-business Page/Instagram connection. Off the shared number, no
  // routing keywords, no agent — no customer can ever reach it.
  | "review-demo";

export interface Organization {
  id: string;
  slug: BusinessSlug;
  name: string;
  whatsappPhoneNumberId: string;
  whatsappBusinessAccountId: string;
  timezone: string;
  createdAt: string;
  /** Set only when found BY its own AI number (migration 147), never by the old shared line. */
  aiLine?: { paused: boolean };
}

export type MessageDirection = "inbound" | "outbound";
export type MessageStatus = "queued" | "sent" | "delivered" | "read" | "failed";
export type SenderType = "contact" | "ai_agent" | "human_agent" | "system";
/** Lifecycle of a scheduled message; matches the CHECK in migration 083. */
export type ScheduledMessageStatus = "pending" | "sending" | "sent" | "failed" | "cancelled";

export interface WhatsAppTextMessage {
  /**
   * The customer's number. ABSENT as Meta sends it for a customer with a
   * username (6 Nov 2026), who comes as `from_user_id`; the processor sets it
   * (customerFiledAs), so everything past the entry point may rely on it.
   */
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  [key: string]: unknown;
}

export interface WhatsAppWebhookEntry {
  id: string;
  changes: Array<{
    field: string;
    value: {
      messaging_product: "whatsapp";
      metadata: { display_phone_number: string; phone_number_id: string };
      /**
       * `profile` is missing on some messages (an "unsupported" one, for
       * example). A customer with a username has `user_id` and
       * `profile.username`, and no `wa_id` unless Meta can share their number.
       */
      contacts?: Array<{ profile?: { name?: string; username?: string }; wa_id?: string; user_id?: string }>;
      messages?: WhatsAppTextMessage[];
      /**
       * Coexistence only (field `smb_message_echoes`): messages the staff member
       * sent to a customer FROM their own WhatsApp Business app, mirrored to us so
       * the dashboard shows what they said on their phone. Same shape as an
       * inbound message but business→customer, so each carries a `to` (the
       * customer) as well as a `from` (their number) — read off the index
       * signature rather than typed here, since it is Meta's shape, not ours.
       */
      message_echoes?: WhatsAppTextMessage[];
      /**
       * Coexistence only (field `history`, 28 Oct 2026): up to 180 days of the
       * staff member's past one-to-one chats from their WhatsApp Business app,
       * sent in chunks after Nexus asks for them on connect. A chunk carries
       * `errors` instead of threads when the business turned sharing off.
       */
      history?: WhatsAppHistoryChunk[];
      /** Coexistence only (field `smb_app_state_sync`): the app's contact book. */
      state_sync?: Array<{
        type?: string;
        action?: string;
        /** `user_id` and `username` since usernames (6 Nov 2026); `phone_number` may then be absent. */
        contact?: { full_name?: string; first_name?: string; phone_number?: string; user_id?: string; username?: string };
        metadata?: { timestamp?: string };
      }>;
      statuses?: Array<{
        id: string;
        status: MessageStatus;
        timestamp: string;
        recipient_id: string;
        /**
         * Present only on `failed`, and the most useful field on the payload.
         *
         * Typed loosely on purpose: this is Meta's shape, not ours, and it has
         * changed before. `describeStatusError` reads it defensively and keeps
         * the words verbatim — a normalised code of our own would discard
         * exactly the part that tells somebody what to do differently.
         */
        errors?: Array<{
          code?: number;
          title?: string;
          message?: string;
          error_data?: { details?: string };
        }>;
      }>;
    };
  }>;
}

/** One chunk of a Coexistence history sync. Meta's shape, read defensively. */
export interface WhatsAppHistoryChunk {
  metadata?: { phase?: number; chunk_order?: number; progress?: number };
  threads?: Array<{
    /** The customer's WhatsApp number — absent for a customer with a username Meta may not share. */
    id?: string;
    /** Who the thread is with (6 Nov 2026): their number when Meta may share it, and their business-scoped id. */
    context?: { wa_id?: string; user_id?: string; username?: string };
    messages?: Array<WhatsAppTextMessage & { history_context?: { status?: string } }>;
  }>;
  errors?: Array<{ code?: number; title?: string; message?: string }>;
}

export interface WhatsAppWebhookPayload {
  object: string;
  entry: WhatsAppWebhookEntry[];
}

/** Shape of the job pushed onto the inbound-webhook Redis queue. */
export interface InboundWebhookJob {
  receivedAt: string;
  phoneNumberId: string;
  payload: WhatsAppWebhookPayload;
}

/**
 * A Messenger/Instagram webhook delivery, queued for the social processor.
 *
 * The same Meta app webhook receives WhatsApp, Page and Instagram objects; the
 * route branches on `payload.object` and pushes the page/instagram ones here.
 * `payload` is the raw delivery, re-parsed by `parseMessagingWebhook` in the
 * processor — kept as `unknown` so the queue contract does not depend on the
 * platform-edge parser's private shape.
 */
export interface SocialInboundJob {
  receivedAt: string;
  payload: unknown;
}

/** Normalized unit of work handed from the queue worker to the agent switchboard. */
export interface InboundMessageEvent {
  organizationId: string;
  contactWaId: string;
  contactName?: string;
  messageId: string;
  text: string;
  timestamp: string;
  /**
   * The stored contact and conversation this message became.
   *
   * Optional only because `dry-run-reply` has neither — it probes an agent with
   * a reserved wa_id and deliberately writes nothing. The live pipeline always
   * has both by the time it calls an agent, and tools that record something
   * against a customer (book_appointment) refuse without them.
   */
  contactId?: string;
  conversationId?: string;
}

export interface AgentConfig {
  id: string;
  organizationId: string;
  name: string;
  systemPrompt: string;
  model: string;
  tools: string[];
  ragCollection?: string;
  isActive: boolean;
}

// ============================================================
// Unified Inbox REST/WS DTOs
// ============================================================

/**
 * Where a chat came from (5 Dec 2026), most specific first: a Facebook or
 * Instagram ad, a reply to a campaign, a staff member's referral link, a staff
 * member's own number, or the channel itself.
 */
export type ConversationSourceKind =
  | "bayut"
  | "dubizzle"
  | "property_finder"
  | "ad"
  | "campaign"
  | "staff_link"
  | "staff_number"
  | "whatsapp"
  | "facebook"
  | "instagram"
  | "email";

/**
 * The Customers tab's chips (7 Dec 2026): every source falls into one. "direct"
 * is a staff member's number, plain WhatsApp, Messenger, Instagram or email.
 */
export type CustomerChip = "bayut" | "dubizzle" | "property_finder" | "ad" | "campaign" | "staff_link" | "direct";

export interface ConversationSource {
  kind: ConversationSourceKind;
  /** The ad's headline, the campaign, or the staff member — when there is one. */
  detail: string | null;
}

/** What the Customers tab can be narrowed to (7 Dec 2026). */
export type CustomerFilter = CustomerChip | "all" | "nobodys" | "to_confirm";

/** One row of the Customers tab (packages/db customers.ts). */
export interface CustomerRow {
  contactId: string;
  name: string | null;
  waId: string | null;
  /** Their first chat in this business — the one that says where they came from. */
  conversationId: string;
  source: ConversationSource;
  chip: CustomerChip;
  firstWroteAt: string;
  unit: { id: string; reference: string } | null;
  lastMessageAt: string | null;
  tags: string[];
  nextFollowUpAt: string | null;
}

/** A page of the Customers tab, with counts over everything the viewer may see. */
export interface CustomersPage {
  rows: CustomerRow[];
  /** How many match the filter and search, across all pages. */
  total: number;
  counts: Record<CustomerChip, number> & { all: number };
  toConfirm: number;
  /** Admins only; null for a staff member. */
  nobodys: number | null;
}

/**
 * NEEDS ATTENTION FOR STAFF (7 Dec 2026, piece 2): what a staff member must act
 * on today about their own customers and units, computed live. Ordered by kind
 * in this order, then by `at`.
 */
export type AttentionKind = "new_customer" | "waiting" | "follow_up" | "viewing" | "unit" | "tagged";

export interface AttentionItem {
  kind: AttentionKind;
  /** What the button opens: conversation (new_customer, waiting), task, booking, unit, or contact (tagged). */
  id: string;
  /**
   * The chat for Reply, Snooze and a client's "Open chat"; null when there is
   * none, or when it is one the staff member cannot open (a chat that belongs to
   * nobody is the admin's until assigned: conversationVisibleTo).
   */
  conversationId: string | null;
  /** The person (new_customer, waiting, viewing, tagged), for "Open person"; else null. */
  contactId: string | null;
  /** The person's label, the follow-up's title, or the unit's reference. */
  name: string;
  /** Where the person came from (new_customer, waiting, a tagged customer); else null. */
  chip: CustomerChip | null;
  /** unit only: what is wrong with it. */
  problem: "refused" | "permit" | "duplicate" | null;
  /** Bayut's reason (refused), the tags (tagged), the booking's subject (viewing); else null. */
  reason: string | null;
  /** Waiting since, due, starts, permit end, refused at, or last message (ISO). */
  at: string;
  /** tagged only: an owner of a unit (a client), not a customer. */
  isClient: boolean;
}

export interface AttentionList {
  /** At most 200, most urgent first. */
  items: AttentionItem[];
  /** How many there are in all. */
  total: number;
  /**
   * How many of each kind, counted before the list is cut to 200, so a
   * dashboard's "Customers waiting" is never capped at 200 (audit 19 Dec 2026).
   */
  kinds: Partial<Record<AttentionKind, number>>;
  /** Customers (waiting, new) waiting more than a day, also counted before the cut. */
  longWaiting: number;
  checkedAt: string;
}


export interface ConversationSummary {
  id: string;
  contactId: string;
  contactWaId: string;
  contactName: string | null;
  status: "open" | "pending" | "resolved" | "closed";
  isHumanHandoff: boolean;
  lastMessagePreview: string | null;
  lastMessageAt: string | null;
  /**
   * The staff member this conversation belongs to, or null when it is the
   * business's shared pool. Set by a referral link (the customer arrived through
   * someone's link) or by a manual assignment. It is what lets a staff member
   * filter the shared business inbox down to "my conversations" — the ones a
   * customer opened with them specifically — without the API having to serve a
   * second, differently-scoped list.
   */
  assignedEmployeeId: string | null;
  /**
   * Whether the LAST message on the thread came from the customer or from us.
   * "inbound" means the customer spoke last and is waiting on a reply — the
   * single fact the "Awaiting reply" folder and the waiting-too-long flag are
   * built from. Null only when a conversation has no messages yet.
   */
  lastMessageDirection: MessageDirection | null;
  /** The sender is marked not a customer (a platform, a pitch): never counted as waiting. */
  notACustomer?: boolean;
  /** Free-text labels on the conversation, for finding and filtering it. */
  tags: string[];
  /** True when this conversation has an open follow-up task whose time has passed. */
  hasOverdueFollowup: boolean;
  /**
   * The manual pipeline stage a colleague set on the contact (New, Contacted,
   * Won, …) — the same field the details panel edits, surfaced on the summary so
   * the inbox can filter by it like a category. Null when nobody has set one.
   */
  leadStage: string | null;
  /**
   * Which channel this conversation arrived on — "whatsapp" today for every
   * real thread, with "email" | "sms" | "instagram" | "phone" reserved for the
   * other channels as each one's adapter comes online. Lets the inbox badge and
   * filter by where a conversation came from.
   */
  channel: ConversationChannel;
  /**
   * The assigned staff member's name, for the row label — null when unassigned
   * (or when the list was built by a reader that does not resolve names).
   */
  assignedEmployeeName?: string | null;
  /**
   * Customer messages the CURRENT viewer has not seen (migration 090). Counted
   * from the viewer's last read of the thread; for a thread they have never
   * opened, from our last reply — so a historic conversation does not arrive
   * claiming 40 unread.
   */
  unreadCount?: number;
  /** Put aside until this time (Focus workspace, 24 Oct 2026); null when not snoozed. */
  snoozedUntil?: string | null;
  /** When it was snoozed: a customer message after this wakes it. */
  snoozedAt?: string | null;
  /** The latest lead assessment's category — the queue's reason tag. */
  leadCategory?: string | null;
  /** Where the chat came from (5 Dec 2026); worked out by the list query. */
  source?: ConversationSource;
}

/** Something that happened to a thread, as opposed to something said in it. */
export type ConversationEventKind = "assigned" | "unassigned" | "resolved" | "reopened";

export interface ConversationEvent {
  id: string;
  kind: ConversationEventKind;
  /** Who did it, as a name resolved when it happened. */
  actorName: string | null;
  /** For "assigned": who it went to. */
  subjectName: string | null;
  createdAt: string;
}

/**
 * One non-message line in a thread's timeline — an assignment, a resolve, a
 * handoff to or from the AI, a logged call. The server writes the sentence so
 * every client says the same thing.
 */
export interface TimelineItem {
  id: string;
  kind: "event" | "custody" | "call";
  at: string;
  text: string;
  tone: "neutral" | "good" | "warn";
}

/** An internal note on a conversation — never sent to the customer. */
export interface ConversationNote {
  id: string;
  author: string | null;
  authorName: string | null;
  body: string;
  createdAt: string;
}

/** A business's own inbox settings (migration 090). */
export interface InboxSettings {
  /** The pipeline stages, in pipeline order. */
  stages: string[];
  /** Minutes a customer may wait on a reply before the thread counts as late. */
  slaMinutes: number;
  /** True when neither has been customised. */
  isDefault: boolean;
  /** Round-robin auto-assign of new chats (migration 092). Off until the owner turns it on. */
  autoAssign: boolean;
}

/** The channels a conversation can arrive on. See {@link ConversationSummary.channel}. */
export type ConversationChannel = "whatsapp" | "email" | "sms" | "instagram" | "phone" | "facebook";

export interface MessageDto {
  id: string;
  conversationId: string;
  direction: MessageDirection;
  senderType: SenderType;
  body: string | null;
  status: MessageStatus;
  createdAt: string;
  /** The staff member who wrote a human reply, when known. */
  senderName?: string | null;
  /**
   * A file the customer sent (photo, video, voice note, document, sticker).
   * The body carries its label and caption; the file itself is fetched on
   * demand from GET /api/conversations/:id/messages/:messageId/media.
   */
  attachment?: MessageAttachment | null;
}

export type AttachmentKind = "image" | "video" | "audio" | "document" | "sticker";

export interface MessageAttachment {
  kind: AttachmentKind;
  /** Documents only: the name the customer's phone gave the file. */
  filename?: string | null;
}

/** Broadcast over the WebSocket channel to connected Unified Inbox clients. */
export interface InboxSocketEvent {
  type: "message" | "handoff_changed" | "status_changed" | "assigned";
  organizationId: string;
  organizationSlug: BusinessSlug;
  conversationId: string;
  message?: MessageDto;
  isHumanHandoff?: boolean;
  /** For "status_changed": the conversation's new status. */
  status?: ConversationSummary["status"];
  /** For "assigned": who the chat was given to, and to tell them about whom. */
  employeeId?: string;
  contactName?: string;
  /** For "assigned": "Auto-assign" or the colleague who did it. */
  assignedBy?: string;
}

export type HallucinationRisk = "low" | "medium" | "high";

/**
 * Written into an evaluation's notes when the safety checker's model could not
 * be reached: the reply is then stored as "medium" with nobody having read it.
 *
 * One constant, matched on rather than typed again, by the alert that watches
 * for it and by the page that counts real checks: a search for text somebody
 * might reword goes quiet the day they do.
 */
export const JUDGE_UNAVAILABLE = "GOVERNANCE JUDGE UNAVAILABLE —";

export interface GovernanceEvaluation {
  piiFlagged: boolean;
  hallucinationRisk: HallucinationRisk;
  notes?: string;
}

// ============================================================
// Analytics
// ============================================================

export type ResolvedBy = "ai_agent" | "human_agent" | "unresolved";

/** One row written to conversation_metrics per handled inbound message. */
export interface ConversationMetricInput {
  organizationId: string;
  conversationId: string;
  intent?: string | null;
  resolvedBy: ResolvedBy;
  inputTokens: number;
  outputTokens: number;
  firstResponseMs?: number | null;
  resolutionMs?: number | null;
  /**
   * The F10 procedure that was in front of the agent when this reply was
   * composed, if any. Stamped even when governance then blocked the reply —
   * see migration 036 for why excluding those would make the success rate
   * unable to go down.
   */
  procedureId?: string | null;
  /**
   * Whether knowledge retrieval worked for this reply.
   *
   * Null when search_knowledge was never called — most replies. 'miss' means it
   * ran and found nothing; 'failed' means it could not run at all. Keeping those
   * two apart is the whole point: they are identical to a reader of the
   * conversation, and only one of them is an outage.
   *
   * 'degraded' (migration 047) is a third thing that looks like the other two
   * from outside: semantic search could not run, and keyword search answered in
   * its place. The customer got an answer, so it is not 'failed'; the provider
   * was down, so it must not be 'hit'.
   */
  retrievalOutcome?: "hit" | "miss" | "failed" | "degraded" | null;
  /**
   * What the customer actually received (migration 049).
   *
   * The reason this exists: metrics were written near the end of the reply
   * pipeline's `try`, so a model that threw jumped past the write entirely and
   * a failed reply left no row. Twelve rows existed, all 'ai_agent', beside four
   * fallback messages that had no row at all — an AI resolution rate of 100%
   * over a denominator that excluded every failure.
   *
   * Null on rows written before it was recorded, and deliberately not
   * backfilled: the successes could be inferred and the failures could not, and
   * a column complete for one and empty for the other is worse than honestly
   * unknown for both.
   */
  replyOutcome?: ReplyOutcome | null;
}

/**
 * What the customer received, as distinct from who resolved it.
 *
 *   agent            — a model reply. This row's token usage is that reply's.
 *   fallback         — the model produced nothing; the platform's sentence went
 *                      out instead. Tokens are 0, and 0 is the true value.
 *   none             — the fallback failed too; the customer received nothing.
 *   agent_unrecorded — a reply went out and the bookkeeping after it threw. The
 *                      row keeps the conversation in the denominator; its token
 *                      counts are NOT the reply's, and this value says so rather
 *                      than a zero that would read as a measurement.
 */
/**
 * What happened to the reply for one inbound message.
 *
 * `skipped_handover` is NOT a failure. It records that a message arrived at a
 * conversation a person had taken over and the agent stood down on purpose --
 * which until 2026-08-19 left no trace at all: a debug log below the container
 * log level, a job that completed cleanly, and no metric row. See migration 057.
 */
export type ReplyOutcome =
  | "agent"
  | "fallback"
  | "none"
  | "agent_unrecorded"
  | "skipped_handover";

/** Aggregated snapshot powering the command-deck overview. */
export interface OverviewMetrics {
  hasData: boolean;
  activeConversations: number;
  messagesToday: number;
  aiResolutionPct: number | null;
  avgFirstResponseMs: number | null;
  governanceHolds: number;
  tokensUsed: number;
  intents: { intent: string; count: number }[];
  tenants: { slug: string; name: string; messageCount: number; openConversations: number }[];
  feed: { org: string; senderType: SenderType; body: string; createdAt: string }[];
  /** Conversations per day, the last 14 complete days, every day present (2 Nov 2026). */
  conversationsByDay: Array<{ day: string; conversations: number }>;
}

// ============================================================
// Employee Agent Layer
// ============================================================

export type PresenceStatus =
  | "online"
  | "offline"
  | "idle"
  | "busy"
  | "ai_handling"
  | "meeting"
  | "vacation"
  | "emergency";

export type PresenceSource = "manual" | "schedule" | "calendar" | "auto_idle" | "system";

/** A single working window on one weekday, in the employee's own timezone. */
export interface TimeWindow {
  start: string; // "09:00"
  end: string; // "18:00"
}

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

/** Weekday → working windows. A missing or empty day means "not working". */
export type WeeklySchedule = Partial<Record<Weekday, TimeWindow[]>>;

/**
 * The socials a person self-reports being on. A directory, not a connection —
 * see packages/employees/src/social-accounts.ts. `website` and `other` are here
 * because a link somewhere unlisted is still worth recording.
 */
export const SOCIAL_PLATFORMS = [
  "facebook",
  "instagram",
  "tiktok",
  "linkedin",
  "youtube",
  "x",
  "snapchat",
  "whatsapp",
  "website",
  "other",
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export interface SocialAccount {
  platform: SocialPlatform;
  /** The account name or handle, e.g. "@zipicka" or "Zipicka UAE". */
  label: string;
  /** A link to the page/profile; may be empty (a handle alone is still useful). */
  url: string;
}

export interface Employee {
  id: string;
  organizationId: string;
  employeeCode: string;
  fullName: string;
  email?: string | null;
  avatarUrl?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  permissions: Record<string, unknown>;
  /**
   * The admin account this record is the SEAT of (migration 108): an admin's
   * own place in a business, so they connect accounts like staff. Null for staff.
   */
  adminId?: string | null;

  whatsappPhoneNumberId?: string | null;
  whatsappNumber?: string | null;
  /** Set only once Meta has confirmed the number exists on the business account. */
  whatsappVerifiedName?: string | null;
  /** The WhatsApp Business Account the number is on (whose templates it can send). */
  whatsappBusinessAccountId?: string | null;
  whatsappConnectedAt?: string | null;
  whatsappQualityRating?: string | null;
  /** Off by default: a staff campaign spends the shared number's quality rating. */
  canBroadcast?: boolean;
  /** NULL means no ceiling set here — which is NOT unlimited; Meta's tier still applies. */
  broadcastMonthlyCap?: number | null;

  timezone: string;
  workingHours: WeeklySchedule;
  breakSchedule: WeeklySchedule;
  /** Self-reported social presence — a directory of handles/links, never a token. */
  socialAccounts: SocialAccount[];

  languages: string[];
  skills: string[];
  expertise: string[];

  twinEnabled: boolean;
  aiPersonality?: string | null;
  responseStyle?: string | null;
  knowledgeCollection?: string | null;
  escalationRules: Record<string, unknown>;
  twinDisclosure?: string | null;

  /**
   * Human-only attestation. Never exposed to the twin — see
   * packages/employees/src/twin.ts.
   */
  digitalSignature?: string | null;

  manualPresence?: PresenceStatus | null;
  manualPresenceUntil?: string | null;
  lastSeenAt?: string | null;
  /**
   * When this person last SIGNED IN, and what from.
   *
   * Distinct from `lastSeenAt`, which is activity. A date alone answers "is
   * this account still used"; the device answers the question somebody actually
   * asks looking at their own record -- "was that me?"
   *
   * Null on both means nobody has ever signed in with it.
   */
  lastLoginAt?: string | null;
  lastLoginDevice?: string | null;
  humanFirst: boolean;

  isActive: boolean;
  /**
   * Their business's admin (migration 119, 8 Dec 2026): sees the whole of their
   * own business, never another. Set only by an admin account.
   */
  businessAdmin?: boolean;
}

/** Outcome of the presence engine for one employee at one instant. */
export interface ResolvedPresence {
  status: PresenceStatus;
  source: PresenceSource;
  /** True when the AI twin should generate the reply for this employee now. */
  shouldTwinRespond: boolean;
  /** Human-readable justification, surfaced in the deck and in logs. */
  reason: string;
}

export type AudienceFilter = Record<string, unknown>; // matched via jsonb containment against contacts.attributes

export interface CreateBroadcastInput {
  organizationId: string;
  templateId: string;
  audienceFilter: AudienceFilter;
  scheduledAt?: string;
}

export type BroadcastStatus = "draft" | "scheduled" | "sending" | "completed" | "failed" | "paused" | "stopped";

/** Which door a campaign leaves by (migration 103). One campaign, one channel. */
export type BroadcastChannel = "whatsapp" | "email";

/**
 * Job payload for one email of a campaign. Ids only: the processor reads the
 * campaign, the address and the opt-out state fresh, so an unsubscribe between
 * queueing and sending is honoured.
 */
export interface EmailBroadcastSendJob {
  broadcastId: string;
  recipientId: string;
}

/** Job payload for the per-recipient broadcast-send queue. */
export interface BroadcastSendJob {
  broadcastId: string;
  recipientId: string;
  contactWaId: string;
  phoneNumberId: string;
  templateName: string;
  templateLanguage: string;
  /**
   * Body parameters already resolved per recipient. Resolved when the job is
   * queued rather than when it runs, so a contact renamed mid-send cannot make
   * two recipients of the same broadcast receive differently-shaped messages.
   */
  templateParams?: string[];
}
