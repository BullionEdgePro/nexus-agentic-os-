import { Pool } from "pg";
import {
  deskFamily,
  dubaiDay,
  inJurisPrimeFamily,
  missingDocuments,
  normaliseName,
  sharedNameWords,
  STUCK_DAYS,
  type AiAction,
  type AiDecision,
  type AiFileFacts,
  type LaneId,
} from "@nexus/shared";
import { jsonForDb } from "@nexus/shared";
import { acrossEveryBusiness, getPool, withSavepoint, withServingTenant, withTenant } from "./client.js";
import { moveFile, organizationIdsForSlugs, reopenFile, setConflictDecision, updateFile, type FileFields } from "./client-desk.js";
import { deskConflicts } from "./desk-growth.js";
import { whereClientsComeFrom } from "./juris-growth.js";
import { openWindowConversations } from "./messages.js";
import type { Actor } from "./workflow-board.js";

/**
 * The AI desk manager's data (23 Dec 2026), the JurisPrime family only: the
 * facts it decides on, its log, the hand-off list, undo and the per-file lock.
 * For any other business every function here reads nothing and writes nothing.
 *
 * A ROW IS ITS FILE'S BUSINESS'S. Every write into ai_desk_actions or a file
 * takes the business from the file row, read under that business's own scope.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */

export type AiDeskMode = "off" | "watch" | "act";

export type AiActionRow = {
  id: string;
  fileId: string | null;
  action: AiAction;
  input: Record<string, unknown>;
  reason: string;
  confidence: AiDecision["confidence"];
  result: "done" | "refused" | "handed" | "failed" | "watched";
  refusedWhy: string | null;
  model: string | null;
  at: string;
  undoneAt: string | null;
  resolvedAt: string | null;
  clientName: string | null;
  lane: LaneId | null;
};

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const iso = (v: unknown) => new Date(v as string | Date).toISOString();
const isoOrNull = (v: unknown) => (v ? iso(v) : null);
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const DAY_MS = 86_400_000;
const MODES: readonly string[] = ["off", "watch", "act"];
const RECENT = 20;
const PAUSE = "now() + interval '48 hours'";
/** The actions that reach a client, and so count against the message caps. */
const SENDS = "('message_client', 'send_quote')";

/** The business's slug when it is in the JurisPrime family, else null. */
async function familySlug(organizationId: string): Promise<string | null> {
  const { rows } = await getPool().query<{ slug: string }>(`select slug from organizations where id = $1`, [organizationId]);
  return rows[0] && inJurisPrimeFamily(rows[0].slug) ? rows[0].slug : null;
}

const familyIds = async () => (await organizationIdsForSlugs(deskFamily("juris-prime-legal"))).map((b) => b.id);

// ---------------------------------------------------------------------------
// The switch
// ---------------------------------------------------------------------------

export async function getAiDeskMode(organizationId: string): Promise<AiDeskMode> {
  if (!(await familySlug(organizationId))) return "off";
  const { rows } = await getPool().query<{ mode: AiDeskMode }>(`select ai_desk_manager as mode from organizations where id = $1`, [organizationId]);
  return rows[0]?.mode ?? "off";
}

/** Only a person changes it. False, with nothing written, for any business outside the family. */
export async function setAiDeskMode(organizationId: string, mode: AiDeskMode, by: Actor): Promise<boolean> {
  if (!("adminId" in by || "employeeId" in by) || !MODES.includes(mode) || !(await familySlug(organizationId))) return false;
  const { rowCount } = await getPool().query(`update organizations set ai_desk_manager = $2 where id = $1`, [organizationId, mode]);
  return (rowCount ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// The lock
// ---------------------------------------------------------------------------

/**
 * The locks' own connections. A lock is held for the whole of a run, whose
 * queries need connections too: from one pool, ten runs at once would hold them
 * all and wait on each other.
 */
let lockPool: Pool | undefined;

/** Runs `fn` alone on this file; "locked" when another run holds it. */
export async function withFileLock<T>(fileId: string, fn: () => Promise<T>): Promise<T | "locked"> {
  lockPool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5, allowExitOnIdle: true });
  const client = await lockPool.connect();
  try {
    // The lock is the transaction's: ending it, or losing the connection, lets go.
    await client.query("begin");
    const { rows } = await client.query<{ got: boolean }>(`select pg_try_advisory_xact_lock(hashtext($1)) as got`, [fileId]);
    return rows[0].got ? await fn() : "locked";
  } finally {
    await client.query("rollback").catch(() => undefined);
    client.release();
  }
}

// ---------------------------------------------------------------------------
// The facts
// ---------------------------------------------------------------------------

/**
 * Open files the manager may look at now: not paused, not held by a person's
 * work, no hand-off waiting, not waiting for a look-again time. The longest
 * unseen first. An event still runs a file at once (manageFile directly).
 */
export async function filesToManage(organizationId: string, now: Date): Promise<string[]> {
  return withTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return [];
    const { rows } = await getPool().query<{ id: string }>(
      `select f.id from client_files f
        where f.organization_id = $1 and f.closed_at is null
          and (f.ai_paused_until is null or f.ai_paused_until <= $2)
          and (f.ai_hold_until is null or f.ai_hold_until <= $2)
          and not exists (select 1 from ai_desk_actions h
                           where h.organization_id = $1 and h.file_id = f.id
                             and h.action = 'hand_to_person' and h.result = 'handed' and h.resolved_at is null)
          -- The AI's latest word on the file was to wait, a run that failed or a write
          -- that was refused (final review: they back off), or (while the business is
          -- still in watch mode) a would-do, with a time to look again not yet come.
          -- Switched to act, a file watched minutes ago is looked at now.
          and not exists (select 1 from (select l.action, l.result, l.input->>'lookAgainAfter' as again from ai_desk_actions l
                                          where l.organization_id = $1 and l.file_id = f.id
                                          order by l.at desc, l.id desc limit 1) latest
                           where (case when latest.result = 'watched'
                                       then (select o.ai_desk_manager = 'watch' from organizations o where o.id = $1)
                                       else latest.action = 'wait' or latest.result in ('failed', 'refused') end)
                             and (case when latest.again ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then latest.again::timestamptz end) > $2)
        order by (select max(a.at) from ai_desk_actions a where a.organization_id = $1 and a.file_id = f.id) nulls first,
                 f.created_at, f.id`,
      [organizationId, now]
    );
    return rows.map((r) => r.id);
  });
}

/** The family's businesses whose manager is on (watch or act): the ones the sweep looks at. */
export async function aiDeskBusinesses(): Promise<string[]> {
  const family = await familyIds();
  if (family.length === 0) return [];
  const { rows } = await getPool().query<{ id: string }>(
    `select id from organizations where id = any($1::uuid[]) and ai_desk_manager <> 'off' order by slug`,
    [family]
  );
  return rows.map((r) => r.id);
}

/**
 * The open file a client's message is about, for the message pipeline's hook.
 * Null unless the chat's business (the one it was routed to, else its own) is
 * in the family and the file's business has its manager on; the chat may be
 * the sister business's on one shared number. `chatOrganizationId` is the
 * chat's business, which fileInboundDocument is asked as.
 */
export async function aiDeskFileForInbound(input: {
  conversationId: string;
  messageId: string;
  contactId: string;
}): Promise<{ chatOrganizationId: string; organizationId: string; fileId: string } | null> {
  const chat = await acrossEveryBusiness("AI desk manager: whose chat a client's message is in", async () => {
    const { rows } = await getPool().query<{ org: string }>(
      `select coalesce(routed_organization_id, organization_id) as org from conversations where id = $1 and contact_id = $2`,
      [input.conversationId, input.contactId]
    );
    return rows[0] ?? null;
  });
  if (!chat || !(await familyIds()).includes(chat.org)) return null;
  const found = await inboundDocumentFile({ organizationId: chat.org, ...input });
  return found ? { chatOrganizationId: chat.org, organizationId: found.organizationId, fileId: found.fileId } : null;
}

/**
 * Family files of other clients whose other party carries this client's name:
 * the same name once normalised, or two words or more in common (particles such
 * as "al" and company words such as "llc" not counted). Null when the file is
 * not this business's or the business is outside the family.
 */
export async function reverseConflicts(organizationId: string, fileId: string): Promise<AiFileFacts["reverseMatches"]> {
  return withServingTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return null;
    const { rows: own } = await getPool().query<{ contact_id: string; name: string | null }>(
      `select f.contact_id, ct.display_name as name
         from client_files f left join contacts ct on ct.id = f.contact_id
        where f.organization_id = $1 and f.id = $2`,
      [organizationId, fileId]
    );
    if (!own[0]) return null;
    const client = normaliseName(own[0].name ?? "");
    if (!client) return [];
    const family = await familyIds();
    const rows = await acrossEveryBusiness("conflict check: this client as the other party on a JurisPrime family file", async () => {
      const found = await getPool().query<{ id: string; other_party: string; open: boolean }>(
        `select id, other_party, closed_at is null as open from client_files
          where organization_id = any($1::uuid[]) and contact_id <> $2 and other_party is not null
          order by (closed_at is not null), created_at desc`,
        [family, own[0].contact_id]
      );
      return found.rows;
    });
    return rows
      .filter((r) => {
        const other = normaliseName(r.other_party);
        return other === client || sharedNameWords(other, client) >= 2;
      })
      .map((r) => ({ name: r.other_party, fileId: r.id, open: r.open }));
  });
}

/** The contact's own pause, or (28 Dec 2026) the business's whole AI number paused on Channels. $1 is the business. */
const PAUSED_UNTIL = `case when (select o.ai_paused from organizations o where o.id = $1) then now() + interval '1 day' else ct.ai_paused_until end`;

// $1 is the business, $2 the file.
const FACTS_FILE = `
  select f.organization_id, f.contact_id, f.lane, f.step, f.in_step_since, f.closed_at, f.quote_aed::text as quote_aed,
         f.quote_sent_at, f.paid_aed::text as paid_aed, f.paid_on::text as paid_on, f.other_party, f.conflict_checked_at,
         f.conflict_decision, f.engagement_signed_on::text as engagement_signed_on, f.documents_in,
         f.assigned_employee_id, f.ai_paused_until, f.ai_hold_until,
         ct.display_name, ct.wa_id, ct.reengagement_opted_out, ${PAUSED_UNTIL} as contact_paused_until,
         (select e.id from employees e where e.id = ct.owner_employee_id and e.organization_id = $1) as owner_id,
         s.id as service_id, s.name as service_name, s.fee_kind, s.fee_from_aed::text as fee_from_aed, s.documents
    from client_files f
    left join contacts ct on ct.id = f.contact_id
    left join desk_services s on s.id = f.service_id and s.organization_id = $1
   where f.organization_id = $1 and f.id = $2`;

/** Everything the manager knows about one file; null when it is not this business's. */
export async function buildFileFacts(organizationId: string, fileId: string, now: Date): Promise<AiFileFacts | null> {
  // withServingTenant: a run started inside the shared number owner's transaction still reads as the file's business.
  const read = await withServingTenant(organizationId, async () => {
    const slug = await familySlug(organizationId);
    if (!slug) return null;
    const db = getPool();
    const f = (await db.query(FACTS_FILE, [organizationId, fileId])).rows[0] as Row | undefined;
    if (!f) return null;
    const contactId = String(f.contact_id);
    // The contact's latest WhatsApp chat with this business (its own, or routed to it).
    const chat = (
      await db.query<{ id: string; owner: string; line: string | null; handoff: boolean; last_out: Date | null }>(
        `select c.id, c.organization_id as owner, coalesce(c.phone_number_id, o.whatsapp_phone_number_id) as line,
                c.is_human_handoff as handoff,
                -- The last message out, from anyone: no AI message lands right on top of it.
                (select max(m.created_at) from messages m where m.conversation_id = c.id and m.direction = 'outbound') as last_out
           from conversations c join organizations o on o.id = c.organization_id
          where c.contact_id = $2 and coalesce(c.routed_organization_id, c.organization_id) = $1
            and coalesce(c.channel, 'whatsapp') = 'whatsapp'
          order by (select max(m.created_at) from messages m where m.conversation_id = c.id) desc nulls last, c.opened_at desc
          limit 1`,
        [organizationId, contactId]
      )
    ).rows[0];
    const messages = chat
      ? (
          await db.query<{ direction: string; text: string; at: Date }>(
            `select direction, coalesce(body, '[' || message_type || ']') as text, created_at as at
               from messages where conversation_id = $1 order by created_at desc limit ${RECENT}`,
            [chat.id]
          )
        ).rows.reverse()
      : [];
    const openHandOff = await db.query(
      `select 1 from ai_desk_actions where organization_id = $1 and file_id = $2
          and action = 'hand_to_person' and result = 'handed' and resolved_at is null limit 1`,
      [organizationId, fileId]
    );
    const lastHour = await db.query<{ n: number }>(
      `select count(*)::int as n from ai_desk_actions
        where organization_id = $1 and action in ${SENDS} and result = 'done' and at > $2`,
      [organizationId, new Date(now.getTime() - 3_600_000)]
    );
    const staff = await db.query<{ id: string; name: string; open_files: number; lanes: LaneId[] }>(
      `select e.id, e.full_name as name,
              (select count(*)::int from client_files o
                where o.organization_id = $1 and o.assigned_employee_id = e.id and o.closed_at is null) as open_files,
              array(select distinct h.lane from client_file_moves m join client_files h on h.id = m.file_id
                     where m.organization_id = $1 and m.kind = 'move' and m.by_employee_id = e.id order by 1) as lanes
         from employees e
        where e.organization_id = $1 and e.is_active
        order by e.full_name, e.id`,
      [organizationId]
    );
    // The next booking still on; with none ahead, the latest one.
    const booking = await db.query<{ at: Date; cancelled: boolean }>(
      `select starts_at as at, status = 'cancelled' as cancelled from bookings
        where organization_id = $1 and contact_id = $2
        order by (status <> 'cancelled' and starts_at >= $3) desc,
                 case when status <> 'cancelled' and starts_at >= $3 then starts_at end,
                 starts_at desc
        limit 1`,
      [organizationId, contactId, now]
    );
    // "Has this person said STOP to any of us?", as the bulk sender asks it.
    const stopped = await acrossEveryBusiness("AI desk manager: has this client opted out anywhere", async () => {
      if (!f.wa_id) return false;
      const { rowCount } = await getPool().query(`select 1 from contacts where wa_id = $1 and reengagement_opted_out limit 1`, [f.wa_id]);
      return (rowCount ?? 0) > 0;
    });
    // One message a day is the client's cap, so it counts their files at both businesses.
    const family = await familyIds();
    const sent = await acrossEveryBusiness("AI desk manager: the AI's messages to this client today", async () => {
      const { rows } = await getPool().query<{ today: number; step: number }>(
        `select count(*) filter (where (a.at at time zone 'Asia/Dubai')::date = $4::date)::int as today,
                count(*) filter (where a.file_id = $3 and a.at >= $5)::int as step
           from ai_desk_actions a join client_files h on h.id = a.file_id
          where a.organization_id = any($1::uuid[]) and h.contact_id = $2
            and a.action in ${SENDS} and a.result = 'done'
            and coalesce(a.input->>'messageKind', '') not in ('conflict', 'abr')`,
        [family, contactId, fileId, dubaiDay(now), f.in_step_since]
      );
      return rows[0];
    });
    return {
      slug,
      f,
      chat,
      messages,
      openHandOff: (openHandOff.rowCount ?? 0) > 0,
      lastHour: lastHour.rows[0].n,
      staff: staff.rows,
      booking: booking.rows[0] ?? null,
      stopped,
      sent,
    };
  });
  if (!read) return null;
  const { f, chat } = read;

  // Asked in the chat's own business, as "Tell the client" asks it.
  let windowOpen = false;
  if (chat?.line) {
    const { owner, line } = chat;
    const open = await withServingTenant(owner, () => openWindowConversations(owner, line, [String(f.contact_id)]));
    windowOpen = open.length > 0;
  }
  const otherParty = str(f.other_party);
  // deskConflicts reads under withTenant, which keeps an owner's transaction as it is.
  const conflicts = otherParty ? await withServingTenant(organizationId, () => deskConflicts(organizationId, fileId)) : null;
  const documentsIn = (f.documents_in as string[] | null) ?? [];
  const contactPaused = f.contact_paused_until ? new Date(f.contact_paused_until as Date).getTime() > now.getTime() : false;

  return {
    fileId,
    organizationId: String(f.organization_id),
    businessSlug: read.slug,
    lane: f.lane as LaneId,
    step: String(f.step),
    closed: f.closed_at !== null,
    daysOnStep: Math.max(0, Math.floor((now.getTime() - new Date(f.in_step_since as Date).getTime()) / DAY_MS)),
    quoteAed: num(f.quote_aed),
    quoteSentAt: isoOrNull(f.quote_sent_at),
    paidAed: num(f.paid_aed),
    paidOn: str(f.paid_on),
    otherParty,
    conflictCheckedAt: isoOrNull(f.conflict_checked_at),
    conflictDecision: (f.conflict_decision ?? null) as AiFileFacts["conflictDecision"],
    engagementSignedOn: str(f.engagement_signed_on),
    documentsIn,
    documentsMissing: missingDocuments((f.documents as string[] | null) ?? [], documentsIn),
    assignedEmployeeId: str(f.assigned_employee_id),
    contactName: str(f.display_name),
    contactOwnerEmployeeId: str(f.owner_id),
    optedOut: Boolean(f.reengagement_opted_out) || read.stopped,
    handover: Boolean(chat?.handoff) || contactPaused,
    aiPausedUntil: isoOrNull(f.ai_paused_until),
    aiHoldUntil: isoOrNull(f.ai_hold_until),
    windowOpen,
    aiMessagesToday: read.sent.today,
    aiMessagesThisStep: read.sent.step,
    aiMessagesBusinessLastHour: read.lastHour,
    openHandOff: read.openHandOff,
    service: f.service_id
      ? {
          id: String(f.service_id),
          name: String(f.service_name),
          feeKind: f.fee_kind as NonNullable<AiFileFacts["service"]>["feeKind"],
          // One figure only when the fee is fixed: a range is a person's to quote.
          feeAed: f.fee_kind === "fixed" ? num(f.fee_from_aed) : null,
        }
      : null,
    recentMessages: read.messages.map((m) => ({ from: m.direction === "inbound" ? "client" : "business", text: m.text, at: iso(m.at) })),
    conflictMatches: conflicts?.matches ?? null,
    reverseMatches: await reverseConflicts(String(f.organization_id), fileId),
    staff: read.staff.map((s) => ({ id: s.id, name: s.name, openFiles: s.open_files, lanesHandled: s.lanes })),
    appointment: read.booking ? { at: iso(read.booking.at), cancelled: read.booking.cancelled } : null,
    lastOutboundAt: isoOrNull(chat?.last_out),
  };
}

// ---------------------------------------------------------------------------
// The log and the hand-off list
// ---------------------------------------------------------------------------

/** Logs one decision; null, with nothing written, when the file is not this business's. */
export async function recordAiAction(
  organizationId: string,
  row: {
    fileId: string;
    action: AiAction;
    input: Record<string, unknown>;
    reason: string;
    confidence: AiActionRow["confidence"];
    result: AiActionRow["result"];
    refusedWhy?: string | null;
    model?: string | null;
  }
): Promise<string | null> {
  return withServingTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return null;
    const { rows } = await getPool().query<{ id: string }>(
      `insert into ai_desk_actions (organization_id, file_id, action, input, reason, confidence, result, refused_why, model)
       select f.organization_id, f.id, $3, $4::jsonb, $5, $6, $7, $8, $9
         from client_files f where f.organization_id = $1 and f.id = $2
       returning id`,
      [organizationId, row.fileId, row.action, jsonForDb(row.input), row.reason, row.confidence, row.result, row.refusedWhy ?? null, row.model ?? null]
    );
    return rows[0]?.id ?? null;
  });
}

/**
 * The file as it stands now: the runner's last look before it acts, after the
 * model has been asked. A person, or an undo, may have got there first. Null
 * when the file is not this business's.
 */
export async function aiFileNow(
  organizationId: string,
  fileId: string
): Promise<{
  contactId: string;
  closed: boolean;
  aiPausedUntil: string | null;
  aiHoldUntil: string | null;
  openHandOff: boolean;
  dueOn: string | null;
  /** The conflict decision on the file is the AI's own. */
  conflictByAi: boolean;
  /** The AI has closed this file before (a person may have reopened it since). */
  aiClosedBefore: boolean;
  /** A person has the client's latest chat (is_human_handoff), as buildFileFacts reads it. */
  chatHandoff: boolean;
  /** The contact's own AI pause, as buildFileFacts reads it. */
  contactPausedUntil: string | null;
  /** The client has said STOP, here or at any business, as buildFileFacts reads it. */
  optedOut: boolean;
  /** The business's switch as it stands now. */
  mode: AiDeskMode;
} | null> {
  return withServingTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return null;
    const { rows } = await getPool().query(
      `select f.contact_id, f.closed_at is not null as closed, f.ai_paused_until, f.ai_hold_until, f.due_on::text as due_on,
              f.conflict_decided_by_ai as conflict_by_ai,
              ${PAUSED_UNTIL} as contact_paused_until, ct.wa_id, coalesce(ct.reengagement_opted_out, false) as opted_out,
              (select o.ai_desk_manager from organizations o where o.id = f.organization_id) as mode,
              -- The contact's latest WhatsApp chat with this business, the one buildFileFacts reads.
              coalesce((select c.is_human_handoff from conversations c
                         where c.contact_id = f.contact_id and coalesce(c.routed_organization_id, c.organization_id) = $1
                           and coalesce(c.channel, 'whatsapp') = 'whatsapp'
                         order by (select max(m.created_at) from messages m where m.conversation_id = c.id) desc nulls last, c.opened_at desc
                         limit 1), false) as chat_handoff,
              exists (select 1 from ai_desk_actions c
                       where c.organization_id = $1 and c.file_id = f.id and c.action = 'close' and c.result = 'done') as ai_closed_before,
              exists (select 1 from ai_desk_actions h
                       where h.organization_id = $1 and h.file_id = f.id
                         and h.action = 'hand_to_person' and h.result = 'handed' and h.resolved_at is null) as open_hand_off
         from client_files f left join contacts ct on ct.id = f.contact_id
        where f.organization_id = $1 and f.id = $2`,
      [organizationId, fileId]
    );
    const r = rows[0] as Row | undefined;
    if (!r) return null;
    const stopped =
      Boolean(r.opted_out) ||
      (await acrossEveryBusiness("AI desk manager: has this client opted out anywhere, at the last look", async () => {
        if (!r.wa_id) return false;
        const { rowCount } = await getPool().query(`select 1 from contacts where wa_id = $1 and reengagement_opted_out limit 1`, [r.wa_id]);
        return (rowCount ?? 0) > 0;
      }));
    return {
      contactId: String(r.contact_id),
      optedOut: stopped,
      mode: (MODES.includes(String(r.mode)) ? r.mode : "off") as AiDeskMode,
      chatHandoff: Boolean(r.chat_handoff),
      contactPausedUntil: isoOrNull(r.contact_paused_until),
      closed: Boolean(r.closed),
      aiPausedUntil: isoOrNull(r.ai_paused_until),
      aiHoldUntil: isoOrNull(r.ai_hold_until),
      openHandOff: Boolean(r.open_hand_off),
      dueOn: str(r.due_on),
      conflictByAi: Boolean(r.conflict_by_ai),
      aiClosedBefore: Boolean(r.ai_closed_before),
    };
  });
}

/**
 * How many runs in a row the model gave no answer on this file (an outage, a
 * 429, a timeout): the latest no-answer rows, counted back until any row that is
 * not a failure. Another failure in between neither counts nor ends the run.
 */
export async function aiNoAnswerStreak(organizationId: string, fileId: string): Promise<number> {
  return withServingTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return 0;
    const { rows } = await getPool().query<{ result: string; no_answer: boolean }>(
      `select result, coalesce(input->>'noAnswer', '') = 'true' as no_answer from ai_desk_actions
        where organization_id = $1 and file_id = $2 order by at desc, id desc limit 20`,
      [organizationId, fileId]
    );
    let streak = 0;
    for (const r of rows) {
      if (r.result !== "failed") break;
      if (r.no_answer) streak++;
    }
    return streak;
  });
}

/** Whether the AI has already told this file's client a notice of this kind (a conflict, or passed to ABR). */
export async function aiNoticeSent(organizationId: string, fileId: string, kind: "conflict" | "abr"): Promise<boolean> {
  return withServingTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return false;
    const { rowCount } = await getPool().query(
      `select 1 from ai_desk_actions
        where organization_id = $1 and file_id = $2 and result = 'done' and input->>'messageKind' = $3 limit 1`,
      [organizationId, fileId, kind]
    );
    return (rowCount ?? 0) > 0;
  });
}

// $1 is the business.
const ACTION_SELECT = `
  select a.id, a.file_id, a.action, a.input, a.reason, a.confidence, a.result, a.refused_why, a.model, a.at, a.undone_at,
         a.resolved_at, f.lane, coalesce(ct.display_name, ct.external_id, ct.wa_id) as client_name
    from ai_desk_actions a
    left join client_files f on f.id = a.file_id and f.organization_id = $1
    left join contacts ct on ct.id = f.contact_id
   where a.organization_id = $1`;

const toAction = (r: Row): AiActionRow => ({
  id: String(r.id),
  fileId: str(r.file_id),
  action: r.action as AiAction,
  input: (r.input ?? {}) as Record<string, unknown>,
  reason: String(r.reason),
  confidence: r.confidence as AiActionRow["confidence"],
  result: r.result as AiActionRow["result"],
  refusedWhy: str(r.refused_why),
  model: str(r.model),
  at: iso(r.at),
  undoneAt: isoOrNull(r.undone_at),
  resolvedAt: isoOrNull(r.resolved_at),
  clientName: str(r.client_name),
  lane: (r.lane as LaneId | null) ?? null,
});

async function actionRows(organizationId: string, where: string, params: unknown[]): Promise<AiActionRow[]> {
  return withTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return [];
    const { rows } = await getPool().query(`${ACTION_SELECT} ${where}`, [organizationId, ...params]);
    return rows.map(toAction);
  });
}

/** The business's AI decisions since then, newest first; one file's alone when `fileId` is given. */
export function aiActions(organizationId: string, opts: { since: Date; limit: number; fileId?: string }): Promise<AiActionRow[]> {
  const one = opts.fileId ? " and a.file_id = $4" : "";
  const params = opts.fileId ? [opts.since, opts.limit, opts.fileId] : [opts.since, opts.limit];
  return actionRows(organizationId, `and a.at >= $2${one} order by a.at desc, a.id limit $3`, params);
}

/** Hand-offs still waiting for a person, the oldest first. */
export function aiNeedsPerson(organizationId: string): Promise<AiActionRow[]> {
  return actionRows(organizationId, `and a.result = 'handed' and a.resolved_at is null order by a.at, a.id`, []);
}

/** A person has dealt with a hand-off; false when there is no such one waiting. */
export async function resolveHandOff(organizationId: string, actionId: string, by: Actor): Promise<boolean> {
  return withTenant(organizationId, async () => {
    if (!("adminId" in by || "employeeId" in by) || !(await familySlug(organizationId))) return false;
    const { rowCount } = await getPool().query(
      `update ai_desk_actions set resolved_at = now()
        where organization_id = $1 and id = $2 and action = 'hand_to_person' and result = 'handed' and resolved_at is null`,
      [organizationId, actionId]
    );
    return (rowCount ?? 0) > 0;
  });
}

// ---------------------------------------------------------------------------
// Documents from WhatsApp
// ---------------------------------------------------------------------------

/** A service may write a document's name in its own casing. */
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Where a client's WhatsApp file belongs: their open file anywhere in the
 * family with the manager not off, the chat's own business first (one number is
 * shared), then the latest touched. Null when the chat is not this client's,
 * the message is not in it, or there is no such file.
 */
export async function inboundDocumentFile(input: {
  organizationId: string;
  conversationId: string;
  messageId: string;
  contactId: string;
}): Promise<{
  fileId: string;
  organizationId: string;
  conversationOrganizationId: string;
  messageType: string;
  /** The service's document names. */
  documents: string[];
} | null> {
  const family = await familyIds();
  if (!family.includes(input.organizationId)) return null;
  return acrossEveryBusiness("AI desk manager: the open file a client's WhatsApp document belongs to", async () => {
    const { rows } = await getPool().query(
      `select f.id, f.organization_id, c.organization_id as chat_owner, m.message_type, s.documents
         from conversations c
         join messages m on m.conversation_id = c.id and m.id = $2 and m.direction = 'inbound'
         join client_files f on f.contact_id = c.contact_id and f.closed_at is null and f.organization_id = any($4::uuid[])
         join organizations o on o.id = f.organization_id and o.ai_desk_manager <> 'off'
         left join desk_services s on s.id = f.service_id and s.organization_id = f.organization_id
        where c.id = $1 and c.contact_id = $3
          and (c.organization_id = any($4::uuid[]) or c.routed_organization_id = any($4::uuid[]))
        order by (f.organization_id = coalesce(c.routed_organization_id, c.organization_id)) desc, f.updated_at desc, f.id
        limit 1`,
      [input.conversationId, input.messageId, input.contactId, family]
    );
    const r = rows[0] as Row | undefined;
    if (!r) return null;
    return {
      fileId: String(r.id),
      organizationId: String(r.organization_id),
      conversationOrganizationId: String(r.chat_owner),
      messageType: String(r.message_type),
      documents: (r.documents as string[] | null) ?? [],
    };
  });
}

/**
 * A receipt is never a payment: a person is asked to check it. Nothing when the
 * payment is already recorded or a payment check already waits; the file's row
 * is locked, so receipts arriving together ask once. Watch mode only notes what
 * it would ask.
 */
export async function recordPaymentCheck(
  organizationId: string,
  fileId: string,
  check: { documentId: string; confidence: AiActionRow["confidence"]; watch: boolean }
): Promise<{ assignedEmployeeId: string | null; reason: string } | null> {
  return withServingTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return null;
    const { rows } = await getPool().query<{ paid_on: string | null; assignee: string | null }>(
      `select paid_on, assigned_employee_id as assignee from client_files where organization_id = $1 and id = $2 for update`,
      [organizationId, fileId]
    );
    if (!rows[0] || rows[0].paid_on) return null;
    const { rowCount: waiting } = await getPool().query(
      `select 1 from ai_desk_actions
        where organization_id = $1 and file_id = $2 and action = 'hand_to_person' and result = 'handed'
          and resolved_at is null and input->>'check' = 'payment' limit 1`,
      [organizationId, fileId]
    );
    if (waiting) return null;
    const reason = "Check payment: the client sent what looks like a payment receipt. Record the payment if it arrived.";
    const id = await recordAiAction(organizationId, {
      fileId,
      action: "hand_to_person",
      input: { check: "payment", documentId: check.documentId },
      reason,
      confidence: check.confidence,
      result: check.watch ? "watched" : "handed",
    });
    return id && !check.watch ? { assignedEmployeeId: rows[0].assignee, reason } : null;
  });
}

/**
 * Ticks a surely labelled document, and dates the engagement from a signed
 * letter. The file's row is locked first, so documents arriving together do not
 * overwrite each other's ticks. A paused file, or one waiting on a person, is
 * left alone. Watch mode only logs what it would write.
 */
export async function recordDocumentFacts(
  organizationId: string,
  fileId: string,
  doc: { label: string; signedOn?: string; watch: boolean }
): Promise<void> {
  await withServingTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return;
    const { rows } = await getPool().query(
      `select f.documents_in, f.engagement_signed_on::text as signed, s.documents,
              coalesce(f.ai_paused_until > now(), false)
              or exists (select 1 from ai_desk_actions h
                          where h.organization_id = $1 and h.file_id = f.id
                            and h.action = 'hand_to_person' and h.result = 'handed' and h.resolved_at is null) as stood_down
         from client_files f
         left join desk_services s on s.id = f.service_id and s.organization_id = $1
        where f.organization_id = $1 and f.id = $2 and f.closed_at is null
          for update of f`,
      [organizationId, fileId]
    );
    const f = rows[0] as Row | undefined;
    if (!f || f.stood_down) return;

    const before: Row = {};
    const facts: FileFields = {};
    const received = (f.documents_in as string[] | null) ?? [];
    const wanted = missingDocuments((f.documents as string[] | null) ?? [], received);
    const name = wanted.find((d) => sameName(d, doc.label));
    if (name) {
      before.documentsIn = received;
      facts.documentsIn = [...received, name];
    }
    // A real day, not after today in Dubai.
    const day = doc.signedOn ? new Date(`${doc.signedOn}T00:00:00Z`) : null;
    const real = day !== null && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(doc.signedOn!);
    if (sameName(doc.label, "signed engagement letter") && !f.signed && real && doc.signedOn! <= dubaiDay(new Date())) {
      before.engagementSignedOn = null;
      facts.engagementSignedOn = doc.signedOn;
    }
    if (Object.keys(facts).length === 0) return;

    if (!doc.watch) {
      const written = await updateFile(organizationId, { ai: true }, fileId, facts);
      if (!written || "refused" in written || "closed" in written) return;
    }
    await recordAiAction(organizationId, {
      fileId,
      action: "set_facts",
      input: { before, facts },
      reason: `The client sent a document on WhatsApp: ${doc.label}.`,
      confidence: "high",
      result: doc.watch ? "watched" : "done",
    });
  });
}

// ---------------------------------------------------------------------------
// Undo
// ---------------------------------------------------------------------------

const NOT_LATEST = "Only the AI's latest action on a file can be undone.";
const ALREADY_UNDONE = "That action is already undone.";
const NOTHING_DONE = "Nothing to undo.";
const CHANGED_SINCE = "The file has changed since; undo it by hand.";
const NOTHING_KEPT = "What was there before was not kept; change it by hand.";
const FILE_CLOSED = "This file is closed.";

/** Thrown to take back whatever an undo had done before it was refused. */
class UndoRefused extends Error {}

/** A desk write's answer, or the refusal that ends the undo. */
function must<T extends object>(result: T | null): T {
  if (!result) throw new UndoRefused(CHANGED_SINCE);
  if ("refused" in result) throw new UndoRefused(String(result.refused));
  if ("closed" in result && result.closed === true) throw new UndoRefused(FILE_CLOSED);
  if ("moved" in result) throw new UndoRefused(CHANGED_SINCE);
  return result;
}

/** The file as it stands, read under its row lock. */
type FileNow = {
  step: string;
  closed: boolean;
  assignee: string | null;
  otherParty: string | null;
  documentsIn: string[];
  engagementSignedOn: string | null;
  dueOn: string | null;
  quoteAed: number | null;
  conflictDecision: string | null;
  conflictByAi: boolean;
};

const FILE_NOW = `
  select step, closed_at is not null as closed, assigned_employee_id as assignee, other_party as "otherParty",
         documents_in as "documentsIn", engagement_signed_on::text as "engagementSignedOn", due_on::text as "dueOn",
         quote_aed::float8 as "quoteAed", conflict_decision as "conflictDecision", conflict_decided_by_ai as "conflictByAi"
    from client_files where organization_id = $1 and id = $2 for update`;

/** The facts the AI may write, so the only ones an undo puts back. */
const FACTS = ["otherParty", "documentsIn", "engagementSignedOn", "dueOn"] as const;

/** A person's later edit is not the AI's to take back. */
function unchanged(now: unknown, written: unknown): void {
  if (JSON.stringify(now) !== JSON.stringify(written)) throw new UndoRefused(CHANGED_SINCE);
}

/** Puts back what one action did. A sent message cannot be unsent, so only what it wrote on the file goes back. */
async function putBack(organizationId: string, by: Actor, fileId: string, action: string, input: Row, file: FileNow): Promise<void> {
  const db = getPool();
  const before = (input.before ?? null) as Row | null;
  const lastClose = async () =>
    (
      await db.query<{ by_ai: boolean }>(
        `select by_ai from client_file_moves where organization_id = $1 and file_id = $2 and kind = 'close' order by at desc limit 1`,
        [organizationId, fileId]
      )
    ).rows[0];

  if (action === "move") {
    const { rows } = await db.query<{ from_step: string; to_step: string; by_ai: boolean }>(
      `select from_step, to_step, by_ai from client_file_moves
        where organization_id = $1 and file_id = $2 and kind = 'move' order by at desc limit 1`,
      [organizationId, fileId]
    );
    const last = rows[0];
    if (!last?.by_ai || last.to_step !== file.step) throw new UndoRefused(CHANGED_SINCE);
    must(await moveFile(organizationId, by, fileId, { from: last.to_step, to: last.from_step }));
  } else if (action === "close") {
    if (!file.closed || !(await lastClose())?.by_ai) throw new UndoRefused(CHANGED_SINCE);
    must(await reopenFile(organizationId, by, fileId));
  } else if (action === "assign") {
    if (!before || !("assignedEmployeeId" in before) || !("employeeId" in input)) throw new UndoRefused(NOTHING_KEPT);
    unchanged(file.assignee, input.employeeId);
    must(await updateFile(organizationId, by, fileId, { assignedEmployeeId: before.assignedEmployeeId as string | null }));
  } else if (action === "set_facts") {
    const wrote = (input.facts ?? null) as Row | null;
    const keys = FACTS.filter((key) => wrote && key in wrote);
    if (!before || keys.length === 0 || keys.some((key) => !(key in before))) throw new UndoRefused(NOTHING_KEPT);
    for (const key of keys) unchanged(file[key], wrote![key]);
    const fields = Object.fromEntries(keys.map((key) => [key, key === "documentsIn" ? (before[key] ?? []) : before[key]]));
    must(await updateFile(organizationId, by, fileId, fields as FileFields));
  } else if (action === "send_quote") {
    if (!before || !("quoteAed" in before) || !("quoteAed" in input)) throw new UndoRefused(NOTHING_KEPT);
    unchanged(file.quoteAed, input.quoteAed);
    // An amount that was already there stays, with its sent stamp.
    if (before.quoteAed !== input.quoteAed) {
      must(await updateFile(organizationId, by, fileId, { quoteAed: before.quoteAed as number | null }));
    }
  } else if (action === "conflict_decision") {
    if (!input.decision) throw new UndoRefused(NOTHING_KEPT);
    // Still the AI's own answer: the same one recorded by a person is theirs.
    unchanged([file.conflictDecision, file.conflictByAi], [input.decision, true]);
    // A conflict found closes the file with it: open it again first.
    if (file.closed) {
      if (!(await lastClose())?.by_ai) throw new UndoRefused(CHANGED_SINCE);
      must(await reopenFile(organizationId, by, fileId));
    }
    const decision = before?.conflictDecision as "clear" | "conflict" | null | undefined;
    if (decision) {
      must(await setConflictDecision(organizationId, by, fileId, { decision, reason: String(before?.conflictReason ?? "") }));
    } else {
      must(await updateFile(organizationId, by, fileId, { conflictChecked: false }));
    }
  }
}

/**
 * A person takes back the AI's latest action on a file, as themselves, and the
 * AI leaves the file alone for 48 hours. All of it lands or none of it. Null
 * when the action is not this business's.
 */
export async function undoAiAction(organizationId: string, actionId: string, by: Actor): Promise<{ undone: true } | { refused: string } | null> {
  if (!("adminId" in by || "employeeId" in by)) return null;
  return withTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return null;
    try {
      return await withSavepoint(async () => {
        const db = getPool();
        const { rows: found } = await db.query<{ file_id: string | null }>(
          `select file_id from ai_desk_actions where organization_id = $1 and id = $2`,
          [organizationId, actionId]
        );
        const fileId = found[0]?.file_id;
        if (!fileId) return null;
        // The file's row first, so two undos of it take turns.
        const { rows: files } = await db.query<FileNow>(FILE_NOW, [organizationId, fileId]);
        if (!files[0]) return null;
        const { rows } = await db.query<{ action: string; input: Row; result: string; undone_at: Date | null }>(
          `select action, input, result, undone_at from ai_desk_actions where organization_id = $1 and id = $2`,
          [organizationId, actionId]
        );
        const action = rows[0];
        if (action.undone_at) return { refused: ALREADY_UNDONE };
        // A wait, or a watched, refused, failed or handed row, changed nothing.
        if (action.result !== "done" || action.action === "wait") return { refused: NOTHING_DONE };
        // "wait" did nothing, so it stands in front of nothing; nor does an action
        // already undone (undo the close, then the conflict decision under it).
        const { rows: latest } = await db.query<{ id: string }>(
          `select id from ai_desk_actions
            where organization_id = $1 and file_id = $2 and result = 'done' and action <> 'wait' and undone_at is null
            order by at desc, id desc limit 1`,
          [organizationId, fileId]
        );
        if (latest[0]?.id !== actionId) return { refused: NOT_LATEST };
        await putBack(organizationId, by, fileId, action.action, action.input ?? {}, files[0]);
        await db.query(`update client_files set ai_paused_until = ${PAUSE}, updated_at = now() where organization_id = $1 and id = $2`, [
          organizationId,
          fileId,
        ]);
        await db.query(
          `update ai_desk_actions set undone_at = now(), undone_by_employee_id = $3, undone_by_admin_id = $4
            where organization_id = $1 and id = $2`,
          [organizationId, actionId, "employeeId" in by ? by.employeeId : null, "adminId" in by ? by.adminId : null]
        );
        return { undone: true as const };
      });
    } catch (err) {
      if (err instanceof UndoRefused) return { refused: err.message };
      throw err;
    }
  });
}

// ---------------------------------------------------------------------------
// The morning brief
// ---------------------------------------------------------------------------

export type MorningBrief = {
  /** The day summarised: the Dubai day before `now` (YYYY-MM-DD). */
  date: string;
  newLeads: number;
  leadsBySource: { source: string; count: number }[];
  moved: number;
  closed: number;
  conflicts: number;
  /** As the files stand now. */
  stuck: number;
  unpaidQuotes: { count: number; aed: number };
  /** Hand-offs still waiting now, the oldest first, and how many: one read, so they agree. */
  needsPerson: number;
  waiting: { clientName: string | null; reason: string }[];
  aiMessages: number;
  /** The ad most of yesterday's paying clients came from; null when none named one. */
  bestAd: { name: string; paidClients: number } | null;
  /** What the AI only suggested yesterday, in watch mode: files, not repeats. */
  would: { moved: number; closed: number; conflicts: number; messages: number; handOffs: number };
};

// $1 the business, $2 and $3 yesterday's first and next midnight in Dubai. What
// was done counts every row; what was only suggested (watch mode) is logged
// again at each look, so it counts files. A message went out with a chase, a
// quote that was sent, or a close's notice; a suggested close would have sent
// one when its reason is one the client is told.
const BRIEF_ACTIONS = `
  with a as (
    select *, case when result = 'watched' then file_id else id end as one
      from ai_desk_actions
     where organization_id = $1 and result in ('done', 'watched') and undone_at is null and at >= $2 and at < $3)
  select result,
         count(distinct one) filter (where action = 'move')::int as moved,
         count(distinct one) filter (where action = 'close')::int as closed,
         count(distinct one) filter (where action = 'conflict_decision' and input->>'decision' = 'conflict')::int as conflicts,
         count(distinct one) filter (where action = 'message_client'
                             or (action = 'send_quote' and coalesce(input->>'sent', 'true') <> 'false')
                             or (action = 'close' and (input->>'messageKind' is not null
                                   or (result = 'watched' and input->'decision'->>'closeReason' in ('conflict', 'passed_to_abr')))))::int as messages,
         count(distinct one) filter (where action = 'hand_to_person')::int as "handOffs"
    from a
   group by result`;

// $2 is stuck's cut-off.
const BRIEF_FILES = `
  select count(*) filter (where in_step_since <= $2)::int as stuck,
         count(*) filter (where quote_aed is not null and quote_sent_at is not null and paid_on is null)::int as owed,
         coalesce(sum(quote_aed) filter (where quote_sent_at is not null and paid_on is null), 0)::float8 as owed_aed
    from client_files
   where organization_id = $1 and closed_at is null`;

// $2 is the day paid. A client's ad: the lead that opened the file, else their earliest lead that names one.
const AD = "coalesce(l.utm_campaign, l.ad_campaign_id)";
const BRIEF_BEST_AD = `
  select ad as name, count(distinct contact_id)::int as clients
    from (select f.contact_id,
                 coalesce((select ${AD} from captured_leads l
                            where l.organization_id = $1 and l.file_id = f.id and ${AD} is not null order by l.created_at limit 1),
                          (select ${AD} from captured_leads l
                            where l.organization_id = $1 and l.contact_id = f.contact_id and ${AD} is not null order by l.created_at limit 1)) as ad
            from client_files f
           where f.organization_id = $1 and f.paid_on = $2::date) paid
   where ad is not null
   group by ad order by clients desc, ad limit 1`;

/** Yesterday in figures; null for a business outside the family. */
export async function morningBrief(organizationId: string, now: Date): Promise<MorningBrief | null> {
  return withServingTenant(organizationId, async () => {
    if (!(await familySlug(organizationId))) return null;
    const db = getPool();
    const date = dubaiDay(new Date(now.getTime() - DAY_MS));
    const from = new Date(`${date}T00:00:00+04:00`);
    const to = new Date(from.getTime() + DAY_MS);
    const acted = (await db.query(BRIEF_ACTIONS, [organizationId, from, to])).rows;
    const none = { moved: 0, closed: 0, conflicts: 0, messages: 0, handOffs: 0 };
    const counts = (result: string): typeof none => ({ ...none, ...acted.find((r) => r.result === result) });
    const did = counts("done");
    const { moved, closed, conflicts, messages, handOffs } = counts("watched");
    const files = (await db.query(BRIEF_FILES, [organizationId, new Date(now.getTime() - STUCK_DAYS * DAY_MS)])).rows[0];
    const ad = (await db.query<{ name: string; clients: number }>(BRIEF_BEST_AD, [organizationId, date])).rows[0];
    // Leads counted as "Where clients come from" counts them, over the one day that ends at `to`.
    const came = await whereClientsComeFrom(organizationId, { days: 1 }, to);
    const needs = await aiNeedsPerson(organizationId);
    return {
      date,
      newLeads: came.total.leads,
      leadsBySource: came.platforms
        .filter((p) => p.leads > 0)
        .map((p) => ({ source: p.name, count: p.leads }))
        .sort((a, b) => b.count - a.count),
      moved: did.moved,
      closed: did.closed,
      conflicts: did.conflicts,
      stuck: files.stuck,
      unpaidQuotes: { count: files.owed, aed: files.owed_aed },
      needsPerson: needs.length,
      waiting: needs.map((n) => ({ clientName: n.clientName, reason: n.reason })),
      aiMessages: did.messages,
      bestAd: ad ? { name: ad.name, paidClients: ad.clients } : null,
      would: { moved, closed, conflicts, messages, handOffs },
    };
  });
}
