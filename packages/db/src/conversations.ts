import { getPool, withAllTenants } from "./client.js";
import type { BusinessSlug, ConversationSummary, ConversationChannel, ConversationSourceKind } from "@nexus/shared";

interface ConversationSummaryRow {
  id: string;
  not_a_customer: boolean;
  contact_id: string;
  wa_id: string;
  display_name: string | null;
  status: ConversationSummary["status"];
  is_human_handoff: boolean;
  last_message_body: string | null;
  last_message_at: string | null;
  last_message_direction: ConversationSummary["lastMessageDirection"];
  assigned_employee_id: string | null;
  tags: string[] | null;
  has_overdue_followup: boolean | null;
  lead_stage: string | null;
  channel: string | null;
  assigned_employee_name: string | null;
  unread_count: number | null;
  snoozed_until?: string | null;
  snoozed_at?: string | null;
  lead_category?: string | null;
  source_kind?: string | null;
  source_detail?: string | null;
}

/**
 * SNOOZED (24 Oct 2026, Focus workspace): put aside until a time, and the
 * customer has not written since. Their next message wakes it; so does the
 * time passing. Read where it is used — no job flips a flag. `c` is the
 * conversations alias. Every waiting count adds `and ${NOT_SNOOZED_SQL}`.
 */
export const NOT_SNOOZED_SQL = `not (
  c.snoozed_until is not null
  and c.snoozed_until > now()
  and not exists (
    select 1 from messages ms
     where ms.conversation_id = c.id and ms.direction = 'inbound' and ms.created_at > c.snoozed_at
  )
)`;

/** Why a snooze time is refused, or null when it is fine: 5 minutes to 30 days ahead. */
export function snoozeWindowError(until: string, now: number = Date.now()): string | null {
  const at = Date.parse(until);
  if (Number.isNaN(at)) return "That is not a time.";
  if (at < now + 5 * 60_000) return "Snooze for at least 5 minutes.";
  if (at > now + 30 * 86_400_000) return "Snooze for 30 days at most.";
  return null;
}

/** Put a chat aside until a time. */
export async function snoozeConversation(conversationId: string, until: string, by: string): Promise<void> {
  await getPool().query(
    `update conversations set snoozed_until = $2, snoozed_at = now(), snoozed_by = $3 where id = $1`,
    [conversationId, until, by]
  );
}

/** Bring it back now. */
export async function wakeConversation(conversationId: string): Promise<void> {
  await getPool().query(
    `update conversations set snoozed_until = null, snoozed_at = null, snoozed_by = null where id = $1`,
    [conversationId]
  );
}

function toSummary(row: ConversationSummaryRow): ConversationSummary {
  return {
    id: row.id,
    contactId: row.contact_id,
    notACustomer: Boolean(row.not_a_customer),
    contactWaId: row.wa_id,
    contactName: row.display_name,
    status: row.status,
    isHumanHandoff: row.is_human_handoff,
    lastMessagePreview: row.last_message_body,
    lastMessageAt: row.last_message_at,
    assignedEmployeeId: row.assigned_employee_id,
    lastMessageDirection: row.last_message_direction,
    tags: row.tags ?? [],
    hasOverdueFollowup: Boolean(row.has_overdue_followup),
    leadStage: row.lead_stage,
    channel: (row.channel ?? "whatsapp") as ConversationChannel,
    assignedEmployeeName: row.assigned_employee_name,
    unreadCount: row.unread_count ?? 0,
    snoozedUntil: row.snoozed_until ?? null,
    snoozedAt: row.snoozed_at ?? null,
    leadCategory: row.lead_category ?? null,
    source: { kind: (row.source_kind ?? "whatsapp") as ConversationSourceKind, detail: row.source_detail ?? null },
  };
}

/**
 * The business's conversations, newest activity first.
 *
 * `reader` is who is looking ('e:<employee id>' or 'o:<admin id>'); it decides
 * each row's unread count (migration 090). Without one, every row reads 0 unread
 * rather than guessing whose "unread" was meant.
 */
export async function getConversationsForOrganization(
  organizationId: string,
  limit = 50,
  reader: string | null = null,
  /**
   * A staff member looking: only the conversations that are theirs (owner or
   * collaborator). Null for the admin, who sees the whole business. Decided in
   * SQL, not by the screen — the inbox's "My chats" used to be a client-side
   * filter over the whole business (22 Oct 2026).
   */
  viewer: string | null = null,
  /**
   * A chat to list even when it is empty: the one a link points at (5 Dec
   * 2026). Empty chats are otherwise left out — every customer added to a
   * business gets one, and an import of 2,284 filled SFS's whole list with
   * them, hiding 295 staff chats from the admin. The viewer rule still applies.
   */
  include: string | null = null
): Promise<ConversationSummary[]> {
  const { rows } = await getPool().query<ConversationSummaryRow>(
    `select
       c.id,
       c.contact_id,
       ct.wa_id,
       ct.display_name,
       ct.not_a_customer_at is not null as not_a_customer,
       c.status,
       c.is_human_handoff,
       c.employee_id as assigned_employee_id,
       e.full_name as assigned_employee_name,
       lm.body as last_message_body,
       lm.created_at as last_message_at,
       lm.direction as last_message_direction,
       c.tags,
       ct.lead_stage,
       c.channel,
       c.snoozed_until,
       c.snoozed_at,
       -- Why this chat matters, for the queue's reason tag (24 Oct 2026).
       (select la.category from lead_assessments la
         where la.conversation_id = c.id
         order by la.created_at desc limit 1) as lead_category,
       -- WHERE IT CAME FROM (5 Dec 2026), most specific first, from what is
       -- already recorded: the ad Meta named (116), a staff member's link
       -- (074), a campaign sent before they first wrote, the channel, then the
       -- staff member whose own number the chat is on (079).
       case
         when c.ad_referral is not null then 'ad'
         when c.referred_by_employee_id is not null then 'staff_link'
         when camp.name is not null then 'campaign'
         when c.channel in ('facebook', 'instagram', 'email') then c.channel
         when held.full_name is not null then 'staff_number'
         else 'whatsapp'
       end as source_kind,
       case
         when c.ad_referral is not null then nullif(left(c.ad_referral->>'headline', 120), '')
         when c.referred_by_employee_id is not null then refr.full_name
         when camp.name is not null then camp.name
         when c.channel in ('facebook', 'instagram', 'email') then null
         else held.full_name
       end as source_detail,
       -- UNREAD FOR THIS READER: customer messages after their last look. A
       -- thread they have never opened counts from our last reply instead, so
       -- old history does not arrive as 40 unread.
       case when $3::text is null then 0 else (
         select count(*)::int from messages mu
          where mu.conversation_id = c.id
            and mu.direction = 'inbound'
            and mu.created_at > coalesce(
                  rd.last_read_at,
                  (select max(mo.created_at) from messages mo
                    where mo.conversation_id = c.id and mo.direction = 'outbound'),
                  '-infinity'::timestamptz)
       ) end as unread_count,
       exists (
         select 1 from tasks t
          where t.conversation_id = c.id
            and t.status = 'open'
            and t.due_at is not null
            and t.due_at < now()
       ) as has_overdue_followup
     from conversations c
     join contacts ct on ct.id = c.contact_id
     left join employees e on e.id = c.employee_id
     left join employees refr on refr.id = c.referred_by_employee_id
     -- When the customer first wrote in this chat.
     left join lateral (
       select min(mi.created_at) as at from messages mi
        where mi.conversation_id = c.id and mi.direction = 'inbound'
     ) fi on true
     -- The latest campaign this customer was sent on THIS chat's channel, in the
     -- 30 days BEFORE they first wrote (or at all, if they never have). One sent
     -- after they wrote, months before, or on another channel did not bring them
     -- (review fix, 6 Dec 2026).
     left join lateral (
       select coalesce(nullif(b.email_subject, ''), mt.meta_template_name, 'A campaign') as name
         from broadcast_recipients br
         join broadcasts b on b.id = br.broadcast_id
         left join message_templates mt on mt.id = b.template_id
        where br.contact_id = c.contact_id
          and br.sent_at is not null
          and coalesce(b.channel, 'whatsapp') = coalesce(c.channel, 'whatsapp')
          and br.sent_at <= coalesce(fi.at, now())
          and (fi.at is null or br.sent_at >= fi.at - interval '30 days')
        order by br.sent_at desc
        limit 1
     ) camp on true
     -- The staff member whose own WhatsApp line this chat is on.
     left join lateral (
       select eh.full_name from employees eh
        where c.phone_number_id is not null and eh.whatsapp_phone_number_id = c.phone_number_id
        order by eh.is_active desc
        limit 1
     ) held on true
     left join conversation_reads rd on rd.conversation_id = c.id and rd.reader = $3
     left join lateral (
       select body, created_at, direction from messages
       where conversation_id = c.id
       -- Outbound first on a tie: a reply written in the same transaction as
       -- the message it answers shares its timestamp, and without this the
       -- answered thread showed as "awaiting reply" and "SLA breached".
       order by created_at desc,
                case when direction = 'outbound' then 0 else 1 end
       limit 1
     ) lm on true
     -- THE BUSINESS THE CUSTOMER IS TALKING TO, not the one that owns the
     -- number. All five answer on Zipicka's, so filtering on organization_id
     -- showed Juris Prime an empty inbox while its own customers were waiting,
     -- and showed Zipicka three conversations it could not help with.
     -- Migration 054 widened the policy so the serving business can read these
     -- at all; this decides which of them are its own.
     where coalesce(c.routed_organization_id, c.organization_id) = $1
       and ($4::uuid is null or c.employee_id = $4::uuid or $4::uuid = any(coalesce(c.collaborator_ids, '{}')))
       -- An empty chat is listed only when it is someone's customer waiting for
       -- a first message, or the one a link asks for; an unassigned empty chat
       -- (an import) stays out. Chats with something in them always come first,
       -- so empty ones can never push a real conversation off the list.
       and (lm.created_at is not null or c.employee_id is not null or c.id = $5::uuid)
     order by (lm.created_at is null), coalesce(lm.created_at, c.opened_at) desc
     limit $2`,
    [organizationId, limit, reader, viewer, include]
  );
  return rows.map(toSummary);
}

/**
 * Whether a staff member may see this conversation: it is theirs, or the admin
 * added them to it. One rule for the inbox list, every conversation route and
 * the live socket (22 Oct 2026). A conversation that belongs to nobody is the
 * admin's until they assign it — the owner's decision.
 */
export function conversationVisibleTo(
  conversation: { employeeId: string | null; collaboratorIds: string[] | null },
  employeeId: string | null | undefined
): boolean {
  if (!employeeId) return false;
  return conversation.employeeId === employeeId || (conversation.collaboratorIds ?? []).includes(employeeId);
}

/**
 * Who a conversation belongs to, for the checks above. Cross-tenant on purpose,
 * like findConversationById: it runs before any tenant context exists, and the
 * caller decides access with the answer.
 */
export async function conversationViewers(
  conversationId: string
): Promise<{ employeeId: string | null; collaboratorIds: string[] } | null> {
  return withAllTenants("conversation access: who it belongs to, checked before any scope exists", async () => {
    const { rows } = await getPool().query<{ employee_id: string | null; collaborator_ids: string[] | null }>(
      `select employee_id, collaborator_ids from conversations where id = $1`,
      [conversationId]
    );
    if (!rows[0]) return null;
    return { employeeId: rows[0].employee_id, collaboratorIds: rows[0].collaborator_ids ?? [] };
  });
}

export interface ConversationLookup {
  id: string;
  organizationId: string;
  contactId: string;
  /** The WhatsApp id a reply is sent to; null for a contact reached on another channel. */
  contactWaId: string | null;
  /** The channel this conversation is on — decides how a reply is dispatched. */
  channel: ConversationChannel;
  /** The channel-scoped recipient (a Messenger PSID / Instagram IGSID) for a social reply; null on WhatsApp. */
  contactExternalId: string | null;
  organizationSlug: BusinessSlug;
  /** Null when the line this chat is on was switched off (migration 094). */
  phoneNumberId: string | null;
}

export async function findConversationById(conversationId: string): Promise<ConversationLookup | null> {
  // A LOOKUP BY ID THAT RESOLVES A TENANT, so it MUST run cross-tenant.
  //
  // requireConversationScope calls this to learn which business a conversation
  // belongs to — that is, it runs BEFORE any tenant scope exists, because the
  // answer is what the scope will be. The query joins `contacts` (for the wa_id
  // a reply is sent to), which is RLS-scoped, so under DB_TENANT_ASSERT=strict
  // it threw "no tenant context" and every conversation-scoped request 500'd for
  // staff — the inbox reported "could not load conversations".
  //
  // Widening the lookup is safe: a conversation id is globally unique, this
  // returns the org, and every caller enforces access AFTER (the middleware
  // compares the serving org to the employee's; the cross-tenant inbox routes
  // are cross-tenant by design). This is the same shape as the webhook resolving
  // a phone_number_id to a tenant — a named cross-tenant entry point.
  return withAllTenants(
    "resolve a conversation id to its tenant — the caller has only the id and scopes from the result",
    async () => {
      const { rows } = await getPool().query<{
        id: string;
        organization_id: string;
        contact_id: string;
        wa_id: string | null;
        channel: ConversationChannel;
        external_id: string | null;
        slug: BusinessSlug;
        whatsapp_phone_number_id: string | null;
      }>(
        // The number the conversation is ON: its own if it has one (a staff
        // member's dedicated line), otherwise the shared company number. A reply
        // must leave from the number the customer wrote to, or WhatsApp opens a
        // new thread. `channel` and the contact's `external_id` come along too,
        // so a reply can be dispatched to the right platform — a WhatsApp number,
        // a Messenger PSID, an Instagram IGSID.
        // A line that was switched off at Meta (retired_whatsapp_numbers) is not
        // a number to reply from: it comes back null, and the dispatcher says so
        // in words instead of passing on Meta's "not registered" error.
        // Unless the chat is PINNED to a line a person now holds (3 Nov 2026):
        // a business's old shared line, reconnected by an admin, stays switched
        // off as the business's line but is that person's own — their chats on
        // it reply from it. An old chat that only falls back to the business's
        // line (phone_number_id null) still gets nothing.
        `select c.id, c.organization_id, c.contact_id, ct.wa_id, c.channel, ct.external_id, o.slug,
                case when r.phone_number_id is null
                     then coalesce(c.phone_number_id, o.whatsapp_phone_number_id) end as whatsapp_phone_number_id
         from conversations c
         join organizations o on o.id = c.organization_id
         join contacts ct on ct.id = c.contact_id
         left join retired_whatsapp_numbers r
           on r.phone_number_id = coalesce(c.phone_number_id, o.whatsapp_phone_number_id)
          and not (c.phone_number_id is not null
                   and exists (select 1 from employees held
                                where held.whatsapp_phone_number_id = c.phone_number_id and held.is_active))
         where c.id = $1`,
        [conversationId]
      );
      const row = rows[0];
      if (!row) return null;
      return {
        id: row.id,
        organizationId: row.organization_id,
        contactWaId: row.wa_id,
        channel: row.channel,
        contactExternalId: row.external_id,
        contactId: row.contact_id,
        organizationSlug: row.slug,
        phoneNumberId: row.whatsapp_phone_number_id,
      };
    }
  );
}

/**
 * Why a conversation changed hands. See migration 062.
 *
 * Constrained rather than free text because code branches on it, and matched
 * by a CHECK constraint so a value that only exists in TypeScript cannot be
 * written.
 */
export type CustodyReason =
  | "agent_escalated"
  | "human_replied"
  | "taken_by_employee"
  | "manual_toggle"
  | "stale_release";

/**
 * Hand a conversation to a person, or hand it back to the agent.
 *
 * THE REASON IS REQUIRED AND THE TRACE IS WRITTEN HERE, not at the call sites.
 * Those two decisions are the entire point of migration 062: six callers used
 * to flip this boolean and none of them recorded which one had, so the moment
 * the flag went back to false the fact it had ever been held was gone.
 *
 * That absence cost an afternoon on 2026-08-20 -- a customer waiting 28 hours,
 * a flag reading false, and a finding that said to check a reply pipeline which
 * turned out to be working perfectly. The truth was a colleague who answered on
 * the 10th and never came back.
 *
 * Putting the write here rather than in the callers means a seventh caller
 * cannot forget it, and requiring `reason` means it cannot be added without
 * saying why. An audit trail every caller has to remember is a convention, and
 * this codebase has spent nine defects learning what a convention is worth.
 *
 * ONE STATEMENT, AND ONLY WHEN SOMETHING CHANGES. `is distinct from` makes the
 * update a no-op when the flag already holds the value asked for, and the
 * custody row is written from that same statement's output -- so a conversation
 * held by a person does not accrue a row per inbound message, and the trace
 * cannot disagree with the flag it describes.
 */
/**
 * Pin which number a conversation is on.
 *
 * Set only by the staff-number inbound path, to the dedicated number the message
 * arrived on, so replies leave from that same number. Left null everywhere else,
 * where the shared company number is the right answer.
 */
export async function setConversationPhoneNumber(
  conversationId: string,
  phoneNumberId: string
): Promise<void> {
  // A chat on a staff member's OWN number belongs to that person's business, so
  // any routing left from the shared-number switchboard is cleared. Without
  // this, a customer's August thread routed to SFS was adopted by a Zipicka
  // staff number on 12 Oct 2026, assigned correctly — and hidden from Zipicka's
  // inbox, which lists only chats routed to Zipicka.
  await getPool().query(
    `update conversations set phone_number_id = $2, routed_organization_id = null where id = $1`,
    [conversationId, phoneNumberId]
  );
}

/**
 * Replace the whole set of labels on a conversation.
 *
 * A replace rather than add/remove because the editor holds the whole set and
 * sends it back — one round trip, and no chance of the client and the row
 * disagreeing about which labels are on it. The caller normalises (trims,
 * de-dupes, caps); this just writes what it is given. Runs the same way as the
 * handoff and phone-number setters in this route — a plain update by id.
 */
export async function setConversationTags(conversationId: string, tags: string[]): Promise<void> {
  await getPool().query(`update conversations set tags = $2 where id = $1`, [conversationId, tags]);
}

/**
 * The staff of one business, as id + name, for the collaborators picker.
 *
 * A plain org-scoped query on purpose: the conversations route runs
 * cross-tenant (withAllTenants), where a direct read returns rows and the
 * withServingTenant wrapper that `listEmployees` uses would be a needless nested
 * narrowing. Returns inactive staff too, tagged, so a collaborator who has since
 * been deactivated still resolves to a name while the picker offers only active
 * ones.
 */
export async function listOrgStaffNames(
  organizationId: string
): Promise<{ id: string; name: string; isActive: boolean }[]> {
  const { rows } = await getPool().query<{ id: string; full_name: string; is_active: boolean }>(
    `select id, full_name, is_active from employees where organization_id = $1 order by full_name`,
    [organizationId]
  );
  return rows.map((r) => ({ id: r.id, name: r.full_name, isActive: r.is_active }));
}

/** Replace the set of extra staff on a thread. Whole-set, like tags. */
export async function setConversationCollaborators(
  conversationId: string,
  employeeIds: string[]
): Promise<void> {
  await getPool().query(`update conversations set collaborator_ids = $2 where id = $1`, [
    conversationId,
    employeeIds,
  ]);
}

/** Everything the contact/details panel shows for the open conversation. */
export interface ConversationDetails {
  conversationId: string;
  organizationId: string;
  contactId: string;
  contactName: string | null;
  /** Null for a contact reached on a channel with no phone (Messenger, Instagram, email). */
  contactWaId: string | null;
  firstSeenAt: string | null;
  assignedEmployeeId: string | null;
  /** Extra staff pulled onto this thread, by id — names resolved by the caller. */
  collaboratorIds: string[];
  /** The assigned staff member's name, resolved for display. */
  assignedEmployeeName: string | null;
  /** True when the customer has opted OUT of re-engagement (i.e. NOT opted in). */
  optedOut: boolean;
  /** Manual pipeline stage a colleague sets. */
  leadStage: string | null;
  /** The AI's own read, shown read-only beside the manual stage. */
  leadPriority: string | null;
  leadScore: number | null;
  notes: string | null;
  customFields: Record<string, string>;
  /** Where the lead came from (a campaign, a referral, walk-in) — set by hand. */
  leadSource: string | null;
  /** When the customer last wrote, and when we last wrote to them. */
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  /** The thread's channel and status, so the panel labels the contact honestly. */
  channel: ConversationChannel;
  status: ConversationSummary["status"];
}

/**
 * Read the panel for one conversation — contact, assignment, lead and custom
 * fields in a single round trip.
 *
 * Runs in whatever scope the caller is in; the conversations route is
 * cross-tenant (withAllTenants), which is why the join to `employees` — an
 * RLS-scoped table — returns the assignee's name rather than null.
 */
export async function getConversationDetails(conversationId: string): Promise<ConversationDetails | null> {
  const { rows } = await getPool().query<{
    conversation_id: string;
    organization_id: string;
    employee_id: string | null;
    collaborator_ids: string[] | null;
    contact_id: string;
    wa_id: string | null;
    display_name: string | null;
    first_seen_at: string | null;
    reengagement_opted_out: boolean | null;
    lead_stage: string | null;
    lead_priority: string | null;
    lead_score: number | null;
    notes: string | null;
    custom_fields: Record<string, string> | null;
    employee_name: string | null;
    lead_source: string | null;
    last_inbound_at: string | null;
    last_outbound_at: string | null;
    channel: ConversationChannel | null;
    status: ConversationSummary["status"];
  }>(
    `select c.id as conversation_id, c.organization_id, c.employee_id, c.collaborator_ids,
            ct.id as contact_id, ct.wa_id, ct.display_name,
            ct.created_at as first_seen_at, ct.reengagement_opted_out,
            ct.lead_stage, ct.lead_priority, ct.lead_score, ct.notes, ct.custom_fields,
            ct.lead_source, c.channel, c.status,
            e.full_name as employee_name,
            (select max(created_at) from messages m
              where m.conversation_id = c.id and m.direction = 'inbound') as last_inbound_at,
            (select max(created_at) from messages m
              where m.conversation_id = c.id and m.direction = 'outbound') as last_outbound_at
       from conversations c
       join contacts ct on ct.id = c.contact_id
       left join employees e on e.id = c.employee_id
      where c.id = $1`,
    [conversationId]
  );
  const r = rows[0];
  if (!r) return null;
  return {
    conversationId: r.conversation_id,
    organizationId: r.organization_id,
    contactId: r.contact_id,
    contactName: r.display_name,
    contactWaId: r.wa_id,
    firstSeenAt: r.first_seen_at,
    assignedEmployeeId: r.employee_id,
    collaboratorIds: r.collaborator_ids ?? [],
    assignedEmployeeName: r.employee_name,
    optedOut: Boolean(r.reengagement_opted_out),
    leadStage: r.lead_stage,
    leadPriority: r.lead_priority,
    leadScore: r.lead_score,
    notes: r.notes,
    customFields: r.custom_fields ?? {},
    leadSource: r.lead_source,
    lastInboundAt: r.last_inbound_at,
    lastOutboundAt: r.last_outbound_at,
    channel: (r.channel ?? "whatsapp") as ConversationChannel,
    status: r.status,
  };
}

/**
 * Update the hand-edited fields on a contact — the panel's writable half.
 *
 * Each field is written only when the caller actually sent it (a `$n::boolean`
 * "present?" flag beside each value), so saving one field never blanks another
 * a different tab has open. The AI lead columns are deliberately not touchable
 * here — a human's stage and the model's guess live in different columns so
 * neither overwrites the other.
 */
export async function updateContactDetails(
  contactId: string,
  input: {
    leadStage?: string | null;
    notes?: string | null;
    customFields?: Record<string, string>;
    leadSource?: string | null;
  }
): Promise<void> {
  await getPool().query(
    `update contacts set
       lead_stage    = case when $2::boolean then $3 else lead_stage end,
       notes         = case when $4::boolean then $5 else notes end,
       custom_fields = case when $6::boolean then $7::jsonb else custom_fields end,
       lead_source   = case when $8::boolean then $9 else lead_source end,
       updated_at    = now()
     where id = $1`,
    [
      contactId,
      input.leadStage !== undefined,
      input.leadStage ?? null,
      input.notes !== undefined,
      input.notes ?? null,
      input.customFields !== undefined,
      JSON.stringify(input.customFields ?? {}),
      input.leadSource !== undefined,
      input.leadSource ?? null,
    ]
  );
}

export async function setConversationHandoff(
  conversationId: string,
  isHumanHandoff: boolean,
  reason: CustodyReason,
  actor: string | null = null
): Promise<void> {
  await getPool().query(
    `with changed as (
       update conversations
          set is_human_handoff = $2
        where id = $1
          and is_human_handoff is distinct from $2
       returning id, organization_id
     )
     insert into conversation_custody (organization_id, conversation_id, held, reason, actor)
     select organization_id, id, $2, $3, $4 from changed`,
    [conversationId, isHumanHandoff, reason, actor]
  );
}

export interface CustodyEvent {
  held: boolean;
  reason: CustodyReason;
  actor: string | null;
  createdAt: string;
}

/**
 * How a conversation has changed hands, newest first.
 *
 * AN EMPTY HISTORY MEANS "NOT RECORDED", NEVER "NEVER HELD". Migration 062
 * deliberately backfills nothing: every handover before it left no trace and
 * there is nothing honest to reconstruct one from. Callers that read an empty
 * list as "the agent has always had this" would be repeating the exact mistake
 * -- an absent record answering a question it was never asked -- that this
 * table exists to end.
 */
export async function listCustody(
  conversationId: string,
  limit = 20
): Promise<CustodyEvent[]> {
  const { rows } = await getPool().query<{
    held: boolean;
    reason: CustodyReason;
    actor: string | null;
    created_at: string;
  }>(
    `select held, reason, actor, created_at
       from conversation_custody
      where conversation_id = $1
      -- BY SEQUENCE, NOT BY TIMESTAMP. now() is frozen for a whole
      -- transaction, so every row written inside one carries the identical
      -- created_at and ordering by it is a coin flip. Measured against
      -- production: three calls in one transaction came back in the wrong
      -- order, and a history in the wrong order is worse than no history --
      -- it is a confident wrong answer. See migration 063, and the same lesson
      -- learned earlier in the customer-waiting operator's tiebreak.
      order by seq desc
      limit $2`,
    [conversationId, limit]
  );
  return rows.map((r) => ({
    held: r.held,
    reason: r.reason,
    actor: r.actor,
    createdAt: r.created_at,
  }));
}

/** Pauses the AI agent for a contact for the given number of hours (default 24, per spec). */
export async function pauseAiForContact(contactId: string, hours = 24): Promise<void> {
  await getPool().query(
    `update contacts set ai_paused_until = now() + ($2 || ' hours')::interval where id = $1`,
    [contactId, hours]
  );
}

/**
 * Give the agent the contact back.
 *
 * ============================================================
 * THE OTHER HALF OF pauseAiForContact, WHICH HAD NONE
 * ============================================================
 *
 * `ai_paused_until` had exactly one writer and no way back. It expired by
 * time and by nothing else, which is right for the case it was built for -- a
 * person taking a conversation for a while -- and wrong for the case the
 * inbox actually offers.
 *
 * Unticking "Human handoff" cleared the conversation flag and left the
 * contact paused. So: somebody replies, finishes, hands it back, and for up
 * to twenty-four hours the customer writes to a conversation that is no
 * longer marked as human-held -- so nobody is watching it -- and that the
 * agent will not answer. Silence, from a control whose label says the agent
 * has it back.
 *
 * PER CONTACT, NOT PER CONVERSATION, and that asymmetry is inherited rather
 * than introduced: the pause it undoes is per contact too. On this platform a
 * contact has one open conversation per business, so the two coincide in
 * practice; if that stops being true, both halves need the same fix and not
 * just this one.
 */
export async function resumeAiForContact(contactId: string): Promise<void> {
  await getPool().query(`update contacts set ai_paused_until = null where id = $1`, [contactId]);
}

/**
 * Keep the Facebook/Instagram ad that brought this customer (5 Dec 2026).
 *
 * Meta sends a `referral` on the first message of a "click to WhatsApp" ad
 * chat. Only the FIRST ad is kept — a later one never overwrites it — and only
 * the fields the inbox shows, each capped. Anything that is not an ad referral
 * (absent, not an object, nothing usable in it) is ignored.
 */
export async function recordAdReferral(conversationId: string, referral: unknown): Promise<boolean> {
  if (!referral || typeof referral !== "object") return false;
  const r = referral as Record<string, unknown>;
  const pick = (key: string, max: number) => (typeof r[key] === "string" && r[key] ? String(r[key]).slice(0, max) : undefined);
  const kept = {
    source_type: pick("source_type", 20),
    source_id: pick("source_id", 80),
    source_url: pick("source_url", 500),
    headline: pick("headline", 200),
  };
  if (!kept.source_type && !kept.source_url && !kept.headline) return false;
  const { rowCount } = await getPool().query(
    `update conversations set ad_referral = $2::jsonb where id = $1 and ad_referral is null`,
    [conversationId, JSON.stringify(kept)]
  );
  return (rowCount ?? 0) > 0;
}
