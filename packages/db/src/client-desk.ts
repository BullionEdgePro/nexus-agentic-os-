import {
  atOrAfterStep,
  deskCloseProblem,
  deskFor,
  deskMoveProblem,
  inJurisPrimeFamily,
  isLawyerLane,
  isStuck,
  LANES,
  missingDocuments,
  PERSON_ONLY_CLOSES,
  quoteIsLive,
  quoteStatus,
  serviceProblem,
  WORK_STEPS,
  type ClientFileStatus,
  type Desk,
  type DeskBoard,
  type DeskFile,
  type DeskService,
  type LaneId,
} from "@nexus/shared";
import { getPool, withServingTenant, withTenant } from "./client.js";
import { contactServedBy } from "./contacts.js";
import type { Actor, CloseResult, MoveResult, Refused } from "./workflow-board.js";

/**
 * The client desk's records (1 Dec 2026): JurisPrime staff, and the AI, keep a
 * file per client and lane (legal, setup, visa, attestation) and move it
 * through the lane's steps, as the SFS board moves deals.
 *
 * WHO SEES WHAT. Everyone on a business's staff sees its whole desk (a small
 * team that covers for each other). `other_party` and `notes` stay on the
 * console: what the AI may tell a client (`fileStatusForContact`) never reads
 * them, and never a fee on a legal file.
 *
 * ONE OPEN FILE PER CLIENT AND LANE. The database's partial unique index
 * client_files_one_open decides, so two people (or a person and the AI) opening
 * the same file at once make one, and the second is handed the first.
 *
 * A MOVE LANDS ONCE. It names the step it sets out from; if the file has moved
 * since, the caller is told where it is now and nothing is written.
 *
 * NOTHING IS DELETED and the history is only added to. Rules are checked before
 * a write, never left to a check constraint to refuse inside the transaction.
 *
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md §5
 */

/**
 * Who writes on the desk: a person, or the AI. The AI desk manager (23 Dec 2026)
 * writes for the JurisPrime family only, records no payment and no legal fee,
 * and passes the same gates as a person. A person's move, close or reassignment
 * holds it off the file for 30 minutes (ai_hold_until).
 */
export type DeskBy = Actor | { ai: true };
export type ServiceFields = Partial<Omit<DeskService, "id">>;
export type FileFields = Partial<{
  serviceId: string | null;
  assignedEmployeeId: string | null;
  summary: string | null;
  quoteAed: number | null;
  paymentLink: string | null;
  paidAed: number | null;
  paidOn: string | null;
  documentsIn: string[];
  otherParty: string | null;
  conflictChecked: boolean;
  engagementSignedOn: string | null;
  poaIssuedOn: string | null;
  dueOn: string | null;
  notes: string | null;
}>;

const SERVICE_COLUMNS: Record<Exclude<keyof ServiceFields, "lane" | "name">, string> = {
  feeKind: "fee_kind",
  feeFromAed: "fee_from_aed",
  feeToAed: "fee_to_aed",
  documents: "documents",
  turnaroundDays: "turnaround_days",
  nextServiceId: "next_service_id",
  active: "active",
  sort: "sort",
};

// conflictChecked is not a column: it stamps (or clears) who checked and when.
const FILE_COLUMNS: Record<Exclude<keyof FileFields, "conflictChecked">, string> = {
  serviceId: "service_id",
  assignedEmployeeId: "assigned_employee_id",
  summary: "summary",
  quoteAed: "quote_aed",
  paymentLink: "payment_link",
  paidAed: "paid_aed",
  paidOn: "paid_on",
  documentsIn: "documents_in",
  otherParty: "other_party",
  engagementSignedOn: "engagement_signed_on",
  poaIssuedOn: "poa_issued_on",
  dueOn: "due_on",
  notes: "notes",
};

const AI_NO_PAYMENTS = "The AI does not record payments.";
const AI_NO_PAYMENT_LINK = "The AI does not set payment links.";
const AI_NO_LEGAL_FEE = "A lawyer sets legal fees, not the AI.";
const ADMIN_REOPENS = "Only an admin can reopen a file a person closed.";
const FILE_CLOSED = "This file is closed.";
const BAD_DECISION = "A conflict decision is clear or conflict.";
// The AI desk manager's own rules, kept here too (final review, 23 Dec 2026): a
// write that skips checkDecision still cannot do what only a person does.
const AI_WORK_STEP_MOVE = "Only a person moves a file into or out of a work step.";
const AI_WORK_STEP_CLOSE = "Only a person closes a file that is on a work step.";
const AI_PERSON_CLOSE = "Only a person closes a file that way.";
const AI_CONFLICT_RECORDED = "The conflict check is already recorded.";
/** A person's write on a step keeps the AI off it for this long. */
const AI_HOLD = "ai_hold_until = now() + interval '30 minutes'";
const NOT_ON_DESK = "That lane is not on this business's desk.";
const NOT_SERVED = "That client is not one this business serves.";
const NOT_THIS_LANE = "That service is not on this file's lane.";
const NOT_STAFF = "That person is not on this business's staff.";
const NEEDS_NAME = "A service needs a name.";
const SAME_NAME = "A service with that name is already on this lane.";
const NO_NEXT = "That next service is not on this business's list.";
const ALREADY_OPEN = "This client already has an open file on this lane.";
const COLLEAGUE_SHARES_FEE = "A colleague will share the fee and payment details.";
const COLLEAGUE_CONFIRMS_QUOTE = "A colleague will confirm the current quote.";
const MOVE_BACK_FIRST = "Move the file back before clearing this.";
/** Lanes in the desk's own order, for the services list. */
const LANE_ORDER = Object.keys(LANES);

// Migration 114's checks, asked before the write (fix round 1, 1 Dec 2026): a
// check violation would abort the whole transaction — on the AI's path, the
// conversation's own. Lengths count characters as Postgres's length() does.
const SUMMARY_MAX = 500;
const OTHER_PARTY_MAX = 200;
const NOTES_MAX = 4000;
const LINK_MAX = 500;
const SERVICE_NAME_MAX = 160;
const CONFLICT_REASON_MAX = 2000;
const BAD_LINK = "A payment link must start with https:// and be at most 500 characters.";
const LONG_SUMMARY = "A summary is at most 500 characters.";
const LONG_OTHER_PARTY = "The other party's name is at most 200 characters.";
const LONG_NOTES = "Notes are at most 4,000 characters.";
const LONG_SERVICE_NAME = "A service name is at most 160 characters.";
const BAD_TURNAROUND = "Turnaround is a whole number of days from 0 to 365.";
/** numeric(12, 2) holds less than ten billion. */
const AMOUNT_LIMIT = 1e10;

const chars = (v: string) => [...v].length;
/** At most `max` characters, never splitting one. */
const cut = (v: string | null, max: number) => (v === null ? null : [...v].slice(0, max).join(""));
const longer = (v: string | null | undefined, max: number) => typeof v === "string" && chars(v) > max;

function amountProblem(v: number | null | undefined, what: string): string | null {
  if (v === null || v === undefined) return null;
  if (!(v >= 0)) return `${what} cannot be negative.`;
  if (v >= AMOUNT_LIMIT) return `${what} is too large.`;
  return null;
}

/** Why these file fields would break a check, in plain words, or null. */
function fileFieldsProblem(f: FileFields): string | null {
  if (f.paymentLink !== undefined && f.paymentLink !== null && (!/^https:\/\//.test(f.paymentLink) || chars(f.paymentLink) > LINK_MAX)) {
    return BAD_LINK;
  }
  if (longer(f.summary, SUMMARY_MAX)) return LONG_SUMMARY;
  if (longer(f.otherParty, OTHER_PARTY_MAX)) return LONG_OTHER_PARTY;
  if (longer(f.notes, NOTES_MAX)) return LONG_NOTES;
  return amountProblem(f.quoteAed, "The quote amount") ?? amountProblem(f.paidAed, "The paid amount");
}

/** Why these service fields would break a check, in plain words, or null. */
function serviceFieldsProblem(name: string | null | undefined, f: ServiceFields): string | null {
  if (longer(name, SERVICE_NAME_MAX)) return LONG_SERVICE_NAME;
  const fee = amountProblem(f.feeFromAed, "A fee") ?? amountProblem(f.feeToAed, "A fee");
  if (fee) return fee;
  if (f.turnaroundDays !== undefined && f.turnaroundDays !== null && !(Number.isInteger(f.turnaroundDays) && f.turnaroundDays >= 0 && f.turnaroundDays <= 365)) {
    return BAD_TURNAROUND;
  }
  return null;
}

const SERVICE_SELECT = `
  select id, lane, name, fee_kind, fee_from_aed::text as fee_from_aed, fee_to_aed::text as fee_to_aed,
         documents, turnaround_days, next_service_id, active, sort
    from desk_services
   where organization_id = $1`;

// $1 is the business.
const FILE_SELECT = `
  select f.id, f.contact_id, coalesce(ct.display_name, ct.external_id, ct.wa_id) as contact_name,
         f.lane, f.step, f.in_step_since, f.service_id, s.name as service_name,
         coalesce(s.documents, '{}') as documents_required,
         ag.id as assignee_id, ag.full_name as assignee_name,
         f.summary, f.quote_aed::text as quote_aed, f.quote_sent_at, f.payment_link,
         f.paid_aed::text as paid_aed, f.paid_on::text as paid_on, f.documents_in, f.other_party,
         f.conflict_checked_at, coalesce(ce.full_name, ca.full_name) as conflict_checked_by,
         f.conflict_decision, f.conflict_reason, f.conflict_decided_by_ai, f.ai_paused_until, f.ai_hold_until,
         f.engagement_signed_on::text as engagement_signed_on, f.poa_issued_on::text as poa_issued_on,
         f.due_on::text as due_on, f.notes, f.opened_by, f.closed_at, f.closed_reason, f.updated_at,
         (select min(b.starts_at) from bookings b
           where b.organization_id = $1 and b.contact_id = f.contact_id
             and b.status <> 'cancelled' and b.starts_at >= now()) as next_booking_at
    from client_files f
    -- The client may be owned by the shared number's owner, not this business.
    left join contacts ct on ct.id = f.contact_id
    left join desk_services s on s.id = f.service_id and s.organization_id = $1
    left join employees ag on ag.id = f.assigned_employee_id and ag.organization_id = $1
    left join employees ce on ce.id = f.conflict_checked_by_employee_id
    left join admins ca on ca.id = f.conflict_checked_by_admin_id
   where f.organization_id = $1`;

type Row = Record<string, unknown>;

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const iso = (v: unknown) => new Date(v as string | Date).toISOString();
const isoOrNull = (v: unknown) => (v ? iso(v) : null);
const clean = (v: string | null | undefined) => v?.trim() || null;
/** The fields actually given: an explicit `undefined` changes nothing. */
const given = <T extends object>(fields: T): Partial<T> =>
  Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as Partial<T>;

function toService(row: Row): DeskService {
  return {
    id: String(row.id),
    lane: row.lane as LaneId,
    name: String(row.name),
    feeKind: row.fee_kind as DeskService["feeKind"],
    feeFromAed: num(row.fee_from_aed),
    feeToAed: num(row.fee_to_aed),
    documents: (row.documents as string[] | null) ?? [],
    turnaroundDays: num(row.turnaround_days),
    nextServiceId: str(row.next_service_id),
    active: Boolean(row.active),
    sort: Number(row.sort ?? 0),
  };
}

function toFile(row: Row): DeskFile {
  return {
    id: String(row.id),
    contact: { id: String(row.contact_id), name: str(row.contact_name) },
    lane: row.lane as LaneId,
    step: String(row.step),
    inStepSince: iso(row.in_step_since),
    service: row.service_id && row.service_name != null ? { id: String(row.service_id), name: String(row.service_name) } : null,
    assignee: row.assignee_id ? { id: String(row.assignee_id), name: String(row.assignee_name) } : null,
    summary: str(row.summary),
    quoteAed: num(row.quote_aed),
    quoteSentAt: isoOrNull(row.quote_sent_at),
    paymentLink: str(row.payment_link),
    paidAed: num(row.paid_aed),
    paidOn: str(row.paid_on),
    documentsIn: (row.documents_in as string[] | null) ?? [],
    documentsRequired: (row.documents_required as string[] | null) ?? [],
    otherParty: str(row.other_party),
    conflictCheckedAt: isoOrNull(row.conflict_checked_at),
    conflictCheckedBy: str(row.conflict_checked_by),
    conflictDecision: (row.conflict_decision ?? null) as DeskFile["conflictDecision"],
    conflictReason: str(row.conflict_reason),
    conflictDecidedByAi: Boolean(row.conflict_decided_by_ai),
    aiPausedUntil: isoOrNull(row.ai_paused_until),
    aiHoldUntil: isoOrNull(row.ai_hold_until),
    engagementSignedOn: str(row.engagement_signed_on),
    poaIssuedOn: str(row.poa_issued_on),
    dueOn: str(row.due_on),
    notes: str(row.notes),
    openedBy: row.opened_by as DeskFile["openedBy"],
    closedAt: isoOrNull(row.closed_at),
    closedReason: str(row.closed_reason),
    updatedAt: iso(row.updated_at),
    nextBookingAt: isoOrNull(row.next_booking_at),
  };
}

/** Who wrote, as the columns keep it: [employee id, admin id, by the AI]. */
const byIds = (by: DeskBy): [string | null, string | null, boolean] =>
  "ai" in by ? [null, null, true] : "employeeId" in by ? [by.employeeId, null, false] : [null, by.adminId, false];

/** One file of this business, closed or not; `lock` takes the row for a write. */
async function readFile(organizationId: string, id: string, lock = false): Promise<DeskFile | null> {
  const { rows } = await getPool().query(`${FILE_SELECT} and f.id = $2${lock ? " for update of f" : ""}`, [organizationId, id]);
  return rows[0] ? toFile(rows[0]) : null;
}

async function readService(organizationId: string, id: string, lock = false): Promise<DeskService | null> {
  const { rows } = await getPool().query(`${SERVICE_SELECT} and id = $2${lock ? " for update" : ""}`, [organizationId, id]);
  return rows[0] ? toService(rows[0]) : null;
}

/** The desk this business runs, read from its slug; null when it has none. */
async function deskOf(organizationId: string): Promise<Desk | null> {
  const { rows } = await getPool().query<{ slug: string }>(`select slug from organizations where id = $1`, [organizationId]);
  return rows[0] ? deskFor(rows[0].slug) : null;
}

/** The AI writes on a file only for the JurisPrime family; for any other business its write is no write. */
async function aiShutOut(organizationId: string, by: DeskBy): Promise<boolean> {
  if (!("ai" in by)) return false;
  const { rows } = await getPool().query<{ slug: string }>(`select slug from organizations where id = $1`, [organizationId]);
  return !rows[0] || !inJurisPrimeFamily(rows[0].slug);
}

/** Why the AI may not save these fields, or null. Clearing one counts as saving it. */
function aiFieldsProblem(f: DeskFile, fields: FileFields): string | null {
  if (fields.paidAed !== undefined || fields.paidOn !== undefined) return AI_NO_PAYMENTS;
  if (fields.paymentLink !== undefined) return AI_NO_PAYMENT_LINK;
  if (fields.quoteAed !== undefined && isLawyerLane(f.lane)) return AI_NO_LEGAL_FEE;
  return null;
}

/** Guards a lane that came from a caller before any rule reads LANES[lane]. */
async function laneOnDesk(organizationId: string, lane: string): Promise<boolean> {
  return (await deskOf(organizationId))?.lanes.some((l) => l.id === lane) ?? false;
}

async function serviceOnLane(organizationId: string, serviceId: string, lane: LaneId): Promise<boolean> {
  const service = await readService(organizationId, serviceId);
  return service !== null && service.lane === lane;
}

async function isStaff(organizationId: string, employeeId: string): Promise<boolean> {
  const { rowCount } = await getPool().query(`select 1 from employees where id = $1 and organization_id = $2`, [employeeId, organizationId]);
  return (rowCount ?? 0) > 0;
}

/** A customer this business serves — owned, or reached on a shared number. */
async function servedContact(organizationId: string, contactId: string): Promise<boolean> {
  const { rowCount } = await getPool().query(`select 1 from contacts ct where ct.id = $1 and ${contactServedBy("$2")}`, [
    contactId,
    organizationId,
  ]);
  return (rowCount ?? 0) > 0;
}

async function logMove(
  organizationId: string,
  by: DeskBy,
  fileId: string,
  kind: "open" | "move" | "close" | "reopen",
  from: string | null,
  to: string | null,
  closedReason: string | null = null
): Promise<void> {
  const [employeeId, adminId, byAi] = byIds(by);
  await getPool().query(
    `insert into client_file_moves (organization_id, file_id, kind, from_step, to_step, closed_reason, by_employee_id, by_admin_id, by_ai)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [organizationId, fileId, kind, from, to, closedReason, employeeId, adminId, byAi]
  );
}

/** `col = $n` pairs for the fields given, starting at parameter `first`. */
function setClause(fields: object, columns: Record<string, string>, first: number): { sql: string[]; args: unknown[] } {
  const sql: string[] = [];
  const args: unknown[] = [];
  for (const [key, value] of Object.entries(fields)) {
    const column = columns[key];
    if (!column || value === undefined) continue;
    args.push(value);
    sql.push(`${column} = $${first + args.length - 1}`);
  }
  return { sql, args };
}

/** The business's services, in lane order, then by position, then by name. */
export async function listServices(organizationId: string, opts: { activeOnly?: boolean } = {}): Promise<DeskService[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `${SERVICE_SELECT} and (not $2::boolean or active) order by array_position($3::text[], lane), sort, name`,
      [organizationId, opts.activeOnly ?? false, LANE_ORDER]
    );
    return rows.map(toService);
  });
}

/** A new service on one of this desk's lanes. A legal service's fee is always set by a lawyer. */
export async function createService(
  organizationId: string,
  actor: Actor,
  fields: ServiceFields & { lane: LaneId; name: string }
): Promise<DeskService | Refused> {
  return withTenant(organizationId, async () => {
    const name = clean(fields.name);
    if (!name) return { refused: NEEDS_NAME };
    const fieldProblem = serviceFieldsProblem(name, fields);
    if (fieldProblem) return { refused: fieldProblem };
    if (!(await laneOnDesk(organizationId, fields.lane))) return { refused: NOT_ON_DESK };
    const feeKind = fields.feeKind ?? (isLawyerLane(fields.lane) ? "lawyer_sets" : "staff_confirms");
    const problem = serviceProblem({ lane: fields.lane, feeKind, feeFromAed: fields.feeFromAed ?? null, feeToAed: fields.feeToAed ?? null });
    if (problem) return { refused: problem };
    if (fields.nextServiceId && !(await readService(organizationId, fields.nextServiceId))) return { refused: NO_NEXT };
    const { lane, name: _name, ...rest } = fields;
    const [employeeId, adminId] = byIds(actor);
    const { sql, args } = setClause({ ...rest, feeKind }, SERVICE_COLUMNS, 6);
    const columns = sql.map((s) => s.split(" = ")[0]);
    const { rows } = await getPool().query<{ id: string }>(
      `insert into desk_services (organization_id, lane, name, updated_by_employee_id, updated_by_admin_id${columns.map((c) => `, ${c}`).join("")})
       values ($1, $2, $3, $4, $5${columns.map((_, i) => `, $${6 + i}`).join("")})
       on conflict (organization_id, lane, lower(name)) do nothing
       returning id`,
      [organizationId, lane, name, employeeId, adminId, ...args]
    );
    if (!rows[0]) return { refused: SAME_NAME };
    return (await readService(organizationId, rows[0].id))!;
  });
}

/** Saves the fields given; the fee rules run on the service as it would be. A lane never changes. */
export async function updateService(
  organizationId: string,
  actor: Actor,
  id: string,
  fields: ServiceFields
): Promise<DeskService | Refused | null> {
  return withTenant(organizationId, async () => {
    const current = await readService(organizationId, id, true);
    if (!current) return null;
    const changes = given(fields);
    if (changes.lane !== undefined && changes.lane !== current.lane) return { refused: "A service's lane cannot change." };
    const name = changes.name === undefined ? undefined : clean(changes.name);
    if (name === null) return { refused: NEEDS_NAME };
    const fieldProblem = serviceFieldsProblem(name, changes);
    if (fieldProblem) return { refused: fieldProblem };
    const problem = serviceProblem({ ...current, ...changes, lane: current.lane });
    if (problem) return { refused: problem };
    if (changes.nextServiceId && !(await readService(organizationId, changes.nextServiceId))) return { refused: NO_NEXT };
    if (name !== undefined) {
      const { rowCount } = await getPool().query(
        `select 1 from desk_services where organization_id = $1 and lane = $2 and lower(name) = lower($3) and id <> $4`,
        [organizationId, current.lane, name, id]
      );
      if (rowCount) return { refused: SAME_NAME };
    }
    const { lane: _lane, name: _name, ...rest } = changes;
    const { sql, args } = setClause(rest, SERVICE_COLUMNS, 6);
    const [employeeId, adminId] = byIds(actor);
    await getPool().query(
      `update desk_services
          set ${[...sql, "name = coalesce($5::text, name)", "updated_by_employee_id = $3", "updated_by_admin_id = $4", "updated_at = now()"].join(", ")}
        where organization_id = $1 and id = $2`,
      [organizationId, id, employeeId, adminId, name ?? null, ...args]
    );
    return (await readService(organizationId, id))!;
  });
}

/** The desk: open files, and those closed in the last 30 days, with the strip's counts. */
export async function getDesk(input: { organizationId: string; slug: string; timezone: string }): Promise<DeskBoard> {
  const { organizationId, slug, timezone } = input;
  return withTenant(organizationId, async () => {
    const db = getPool();
    const { rows } = await db.query(
      `${FILE_SELECT} and (f.closed_at is null or f.closed_at >= now() - interval '30 days') order by f.in_step_since`,
      [organizationId]
    );
    const files = rows.map(toFile);
    const { rows: days } = await db.query<{ today: string; week_end: string }>(
      `select (now() at time zone $1)::date::text as today, ((now() at time zone $1)::date + 7)::text as week_end`,
      [timezone]
    );
    const { today, week_end: weekEnd } = days[0];
    const now = new Date();
    const open = files.filter((f) => f.closedAt === null);
    return {
      lanes: deskFor(slug)?.lanes.map((l) => l.id) ?? [],
      files,
      counts: {
        unpaidQuotes: open.filter((f) => ["sent", "expired"].includes(quoteStatus(f, now))).length,
        stuck: open.filter((f) => isStuck(f, now)).length,
        // Past due, counted apart so a missed date never drops out of the strip.
        overdue: open.filter((f) => f.dueOn !== null && f.dueOn < today).length,
        dueThisWeek: open.filter((f) => f.dueOn !== null && f.dueOn >= today && f.dueOn <= weekEnd).length,
      },
    };
  });
}

/** Every file this business keeps for one client, open ones first. */
export async function filesForContact(organizationId: string, contactId: string): Promise<DeskFile[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `${FILE_SELECT} and f.contact_id = $2 order by (f.closed_at is not null), f.created_at desc`,
      [organizationId, contactId]
    );
    return rows.map(toFile);
  });
}

/**
 * Opens a client's file on a lane of this desk, at the lane's first step, for a
 * client this business serves. An open file on that lane already is handed back
 * (`existing: true`) with nothing written: client_files_one_open decides, so two
 * at once make one.
 */
export async function openFile(
  organizationId: string,
  by: DeskBy,
  input: { contactId: string; lane: LaneId; serviceId?: string | null; summary?: string | null; otherParty?: string | null }
): Promise<{ file: DeskFile; existing: boolean } | Refused> {
  return withTenant(organizationId, async () => {
    const lane = (await deskOf(organizationId))?.lanes.find((l) => l.id === input.lane);
    if (!lane) return { refused: NOT_ON_DESK };
    if (!(await servedContact(organizationId, input.contactId))) return { refused: NOT_SERVED };
    if (input.serviceId && !(await serviceOnLane(organizationId, input.serviceId, lane.id))) return { refused: NOT_THIS_LANE };
    const first = lane.steps[0].id;
    const [employeeId, adminId] = byIds(by);
    const openedBy = "ai" in by ? "ai" : "employeeId" in by ? "staff" : "admin";
    // Cut to fit, not refused: the AI opens files, and a refusal would lose the file.
    const summary = cut(clean(input.summary), SUMMARY_MAX);
    const otherParty = cut(clean(input.otherParty), OTHER_PARTY_MAX);
    // Twice at most: an open file found by the insert may close before it is read.
    for (let attempt = 0; attempt < 2; attempt++) {
      const { rows } = await getPool().query<{ id: string }>(
        // A staff member's own opening is theirs (21 Dec 2026): it showed
        // "Unassigned" and stayed out of their Mine. The admin and the AI open
        // files that wait for someone to take them.
        `insert into client_files (organization_id, contact_id, lane, step, opened_by, service_id, summary, other_party,
                                   created_by_employee_id, created_by_admin_id, updated_by_employee_id, updated_by_admin_id,
                                   assigned_employee_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $9, $10, $9)
         on conflict (organization_id, contact_id, lane) where closed_at is null do nothing
         returning id`,
        [organizationId, input.contactId, lane.id, first, openedBy, input.serviceId ?? null, summary, otherParty, employeeId, adminId]
      );
      if (rows[0]) {
        await logMove(organizationId, by, rows[0].id, "open", null, first);
        return { file: (await readFile(organizationId, rows[0].id))!, existing: false };
      }
      const open = await getPool().query(`${FILE_SELECT} and f.contact_id = $2 and f.lane = $3 and f.closed_at is null`, [
        organizationId,
        input.contactId,
        lane.id,
      ]);
      if (open.rows[0]) return { file: toFile(open.rows[0]), existing: true };
    }
    return { refused: "This client's file changed at the same moment; try again." };
  });
}

/**
 * Whether these fields would clear a field the file's step depends on: the
 * quote at or after the lane's quote step, the payment at or after its paid
 * step; on a legal file the other party or the conflict check from L4, and the
 * payment or the signed engagement from L6 (final review, 1 Dec 2026). The
 * move rules check these on the way in; this keeps them true afterwards.
 */
function clearsAGate(f: DeskFile, fields: FileFields): boolean {
  const past = (step: string | null) => step !== null && atOrAfterStep(f.lane, f.step, step);
  const clears = (key: keyof FileFields) => key in fields && fields[key] === null;
  const paymentCleared = clears("paidAed") || clears("paidOn");
  const lawyer = LANES[f.lane].lawyer;
  if (lawyer) {
    const partyCleared = fields.otherParty !== undefined && clean(fields.otherParty) === null;
    if (past(lawyer.conflictFrom) && (partyCleared || fields.conflictChecked === false)) return true;
    return past(lawyer.engagedFrom) && (paymentCleared || clears("engagementSignedOn"));
  }
  const { quoteStep, paidStep } = LANES[f.lane];
  return (past(quoteStep) && clears("quoteAed")) || (past(paidStep) && paymentCleared);
}

/**
 * Whether saving this amount sends the quote (final review, 1 Dec 2026): on a
 * lane with a quote step, a new or changed amount at or after that step (one
 * typed earlier is a draft, stamped when the file enters the step); on a legal
 * file, the first amount, as before.
 */
function sendsQuote(f: DeskFile, quoteAed: number | null | undefined): boolean {
  if (quoteAed === undefined || quoteAed === null) return false;
  const { quoteStep } = LANES[f.lane];
  if (!quoteStep) return f.quoteAed === null;
  return atOrAfterStep(f.lane, f.step, quoteStep) && (f.quoteSentAt === null || quoteAed !== f.quoteAed);
}

/**
 * Saves the fields given on an open file. An amount at or after the quote step
 * stamps when the quote was sent (taking the quote off clears it); a field a
 * passed step depends on is not cleared; `conflictChecked` stamps who checked
 * and when, or clears all three (and, with a person's or the AI's tick, any
 * conflict decision, which setConflictDecision alone records). The AI saves no
 * payment, payment link or legal fee.
 */
export async function updateFile(
  organizationId: string,
  by: DeskBy,
  id: string,
  fields: FileFields
): Promise<DeskFile | Refused | { closed: true } | null> {
  return withTenant(organizationId, async () => {
    if (await aiShutOut(organizationId, by)) return null;
    const current = await readFile(organizationId, id, true);
    if (!current) return null;
    if (current.closedAt) return { closed: true };
    const aiProblem = "ai" in by ? aiFieldsProblem(current, fields) : null;
    if (aiProblem) return { refused: aiProblem };
    const fieldProblem = fileFieldsProblem(fields);
    if (fieldProblem) return { refused: fieldProblem };
    if (clearsAGate(current, fields)) return { refused: MOVE_BACK_FIRST };
    if (fields.assignedEmployeeId &&!(await isStaff(organizationId, fields.assignedEmployeeId))) return { refused: NOT_STAFF };
    if (fields.serviceId && !(await serviceOnLane(organizationId, fields.serviceId, current.lane))) return { refused: NOT_THIS_LANE };
    const { conflictChecked, ...rest } = fields;
    // The AI only ever adds a document: a tick a person or the document job made
    // since the AI read the file stays (the row is locked, so this read is current).
    if ("ai" in by && rest.documentsIn !== undefined) {
      rest.documentsIn = [...current.documentsIn, ...rest.documentsIn.filter((doc) => !current.documentsIn.includes(doc))];
    }
    const { sql, args } = setClause(rest, FILE_COLUMNS, 5);
    const stamps: string[] = [];
    if (fields.quoteAed === null) stamps.push("quote_sent_at = null");
    else if (sendsQuote(current, fields.quoteAed)) stamps.push("quote_sent_at = now()");
    if (conflictChecked === true) {
      stamps.push("conflict_checked_at = now()", "conflict_checked_by_employee_id = $3", "conflict_checked_by_admin_id = $4");
    } else if (conflictChecked === false) {
      stamps.push("conflict_checked_at = null", "conflict_checked_by_employee_id = null", "conflict_checked_by_admin_id = null");
    }
    const [employeeId, adminId, byAi] = byIds(by);
    // A tick or untick by hand replaces whatever was decided before it.
    if (conflictChecked !== undefined) {
      stamps.push("conflict_decision = null", "conflict_reason = null", `conflict_decided_by_ai = ${byAi && conflictChecked}`);
    }
    const reassigned = fields.assignedEmployeeId !== undefined && fields.assignedEmployeeId !== (current.assignee?.id ?? null);
    if (!byAi && reassigned) stamps.push(AI_HOLD);
    await getPool().query(
      `update client_files
          set ${[...sql, ...stamps, "updated_by_employee_id = $3", "updated_by_admin_id = $4", `updated_by_ai = ${byAi}`, "updated_at = now()"].join(", ")}
        where organization_id = $1 and id = $2`,
      [organizationId, id, employeeId, adminId, ...args]
    );
    // A person has recorded the payment: the AI's "check payment" hand-off for a
    // receipt is answered (final review, 23 Dec 2026). No rows outside the family.
    if (!byAi && fields.paidOn) {
      await getPool().query(
        `update ai_desk_actions set resolved_at = now()
          where organization_id = $1 and file_id = $2 and action = 'hand_to_person' and result = 'handed'
            and resolved_at is null and input->>'check' = 'payment'`,
        [organizationId, id]
      );
    }
    return (await readFile(organizationId, id))!;
  });
}

/** Moves an open file from the step it is on; a file that has moved since is not moved again. */
export async function moveFile(
  organizationId: string,
  by: DeskBy,
  id: string,
  move: { from: string; to: string }
): Promise<MoveResult<DeskFile>> {
  return withTenant(organizationId, async () => {
    if (await aiShutOut(organizationId, by)) return null;
    const current = await readFile(organizationId, id, true);
    if (!current) return null;
    if (current.closedAt) return { closed: true };
    if (current.step !== move.from) return { moved: current.step };
    if ("ai" in by && (WORK_STEPS[current.lane].includes(move.to) || WORK_STEPS[current.lane].includes(current.step))) {
      return { refused: AI_WORK_STEP_MOVE };
    }
    const problem = deskMoveProblem(current, move.to);
    if (problem) return { refused: problem };
    // Entering the quote step with an amount is when the quote goes out (final review, 1 Dec 2026).
    const { quoteStep } = LANES[current.lane];
    const entersQuote =
      quoteStep !== null &&
      current.quoteAed !== null &&
      !atOrAfterStep(current.lane, current.step, quoteStep) &&
      atOrAfterStep(current.lane, move.to, quoteStep);
    const [employeeId, adminId, byAi] = byIds(by);
    const { rowCount } = await getPool().query(
      `update client_files
          set step = $4, in_step_since = now(), updated_at = now(), updated_by_employee_id = $5, updated_by_admin_id = $6,
              updated_by_ai = ${byAi}${byAi ? "" : `, ${AI_HOLD}`}${entersQuote ? ", quote_sent_at = now()" : ""}
        where organization_id = $1 and id = $2 and step = $3 and closed_at is null`,
      [organizationId, id, move.from, move.to, employeeId, adminId]
    );
    if (!rowCount) {
      const now = await readFile(organizationId, id);
      if (!now) return null;
      return now.closedAt ? { closed: true } : { moved: now.step };
    }
    await logMove(organizationId, by, id, "move", move.from, move.to);
    return { ok: (await readFile(organizationId, id))! };
  });
}

/** Closes an open file with one of its lane's reasons. */
export async function closeFile(organizationId: string, by: DeskBy, id: string, close: { reason: string }): Promise<CloseResult> {
  return withTenant(organizationId, async () => {
    if (await aiShutOut(organizationId, by)) return null;
    const current = await readFile(organizationId, id, true);
    if (!current) return null;
    if (current.closedAt) return { closed: true };
    if ("ai" in by && WORK_STEPS[current.lane].includes(current.step)) return { refused: AI_WORK_STEP_CLOSE };
    if ("ai" in by && PERSON_ONLY_CLOSES.includes(close.reason)) return { refused: AI_PERSON_CLOSE };
    const problem = deskCloseProblem(current.lane, close.reason);
    if (problem) return { refused: problem };
    const [employeeId, adminId, byAi] = byIds(by);
    await getPool().query(
      `update client_files
          set closed_at = now(), closed_reason = $3, updated_at = now(), updated_by_employee_id = $4, updated_by_admin_id = $5,
              updated_by_ai = ${byAi}${byAi ? "" : `, ${AI_HOLD}`}
        where organization_id = $1 and id = $2 and closed_at is null`,
      [organizationId, id, close.reason, employeeId, adminId]
    );
    await logMove(organizationId, by, id, "close", current.step, null, close.reason);
    return { ok: true };
  });
}

/**
 * Reopens a closed file on the step it closed on, unless the client has another
 * open file on the lane. An admin reopens any; staff only one the AI closed.
 */
export async function reopenFile(
  organizationId: string,
  actor: { adminId: string } | { employeeId: string },
  id: string
): Promise<DeskFile | Refused | null> {
  return withTenant(organizationId, async () => {
    const current = await readFile(organizationId, id, true);
    if (!current) return null;
    if (!current.closedAt) return { refused: "This file is already open." };
    if ("employeeId" in actor) {
      const { rows } = await getPool().query<{ by_ai: boolean }>(
        `select by_ai from client_file_moves where organization_id = $1 and file_id = $2 and kind = 'close' order by at desc limit 1`,
        [organizationId, id]
      );
      if (!rows[0]?.by_ai) return { refused: ADMIN_REOPENS };
    }
    const { rowCount } = await getPool().query(
      `select 1 from client_files where organization_id = $1 and contact_id = $2 and lane = $3 and closed_at is null`,
      [organizationId, current.contact.id, current.lane]
    );
    if (rowCount) return { refused: ALREADY_OPEN };
    const [employeeId, adminId] = byIds(actor);
    await getPool().query(
      `update client_files
          set closed_at = null, closed_reason = null, in_step_since = now(), updated_at = now(),
              updated_by_employee_id = $3, updated_by_admin_id = $4, updated_by_ai = false
        where organization_id = $1 and id = $2`,
      [organizationId, id, employeeId, adminId]
    );
    await logMove(organizationId, actor, id, "reopen", null, current.step);
    return (await readFile(organizationId, id))!;
  });
}

/**
 * Records what the conflict check found on an open file, and stamps the check:
 * who (nobody's name when it is the AI) and when. A long reason is cut to fit.
 * The JurisPrime family only.
 */
export async function setConflictDecision(
  organizationId: string,
  by: DeskBy,
  id: string,
  input: { decision: "clear" | "conflict"; reason: string }
): Promise<DeskFile | Refused | null> {
  return withTenant(organizationId, async () => {
    const slug = (await deskOf(organizationId))?.slug;
    if (!slug || !inJurisPrimeFamily(slug)) return null;
    const current = await readFile(organizationId, id, true);
    if (!current) return null;
    if (current.closedAt) return { refused: FILE_CLOSED };
    if (input.decision !== "clear" && input.decision !== "conflict") return { refused: BAD_DECISION };
    // A check a person made while the model was deciding is theirs: the AI never records over it.
    if ("ai" in by && (current.conflictCheckedAt !== null || (current.conflictDecision !== null && !current.conflictDecidedByAi))) {
      return { refused: AI_CONFLICT_RECORDED };
    }
    const [employeeId, adminId, byAi] = byIds(by);
    await getPool().query(
      `update client_files
          set conflict_decision = $3, conflict_reason = $4, conflict_decided_by_ai = $5,
              conflict_checked_at = now(), conflict_checked_by_employee_id = $6, conflict_checked_by_admin_id = $7,
              updated_by_employee_id = $6, updated_by_admin_id = $7, updated_by_ai = $5, updated_at = now()
        where organization_id = $1 and id = $2`,
      [organizationId, id, input.decision, cut(clean(input.reason), CONFLICT_REASON_MAX), byAi, employeeId, adminId]
    );
    return (await readFile(organizationId, id))!;
  });
}

/** A file's history, oldest first, with names; null when the file is not this business's. */
export async function fileHistory(
  organizationId: string,
  id: string
): Promise<{ kind: string; from: string | null; to: string | null; reason: string | null; by: string; at: string; toldAt: string | null }[] | null> {
  return withTenant(organizationId, async () => {
    const file = await getPool().query(
      `select client_told_step, client_told_at from client_files where organization_id = $1 and id = $2`,
      [organizationId, id]
    );
    if (!file.rowCount) return null;
    const { rows } = await getPool().query(
      `select m.kind, m.from_step, m.to_step, m.closed_reason, m.at, m.by_ai, coalesce(e.full_name, a.full_name) as by_name
         from client_file_moves m
         left join employees e on e.id = m.by_employee_id
         left join admins a on a.id = m.by_admin_id
        where m.organization_id = $1 and m.file_id = $2
        order by m.at, case m.kind when 'open' then 0 when 'move' then 1 when 'close' then 2 else 3 end`,
      [organizationId, id]
    );
    // "Tell the client" (22 Dec 2026) stamps the file, never a move (history is
    // append-only): the told move is the latest one into the told step made
    // before the telling.
    const toldStep = str(file.rows[0].client_told_step);
    const toldAt = file.rows[0].client_told_at ? new Date(file.rows[0].client_told_at as string | Date).getTime() : null;
    let toldIndex = -1;
    if (toldStep && toldAt !== null) {
      rows.forEach((r, i) => {
        if (str(r.to_step) === toldStep && new Date(r.at as string | Date).getTime() <= toldAt) toldIndex = i;
      });
    }
    return rows.map((r, i) => ({
      kind: String(r.kind),
      from: str(r.from_step),
      to: str(r.to_step),
      reason: str(r.closed_reason),
      by: r.by_ai ? "AI" : (str(r.by_name) ?? "Unknown"),
      at: iso(r.at),
      toldAt: i === toldIndex ? isoOrNull(file.rows[0].client_told_at) : null,
    }));
  });
}

/**
 * What a client may be told about one open file. A legal fee is never told,
 * only that a colleague will share it. Any other quote is told only while it is
 * live (quoteIsLive: at or after the quote step, sent, unpaid, in date); a
 * draft or an expired one is left to a colleague to confirm.
 */
function toStatus(row: Row, now: Date): ClientFileStatus {
  const lane = row.lane as LaneId;
  const step = String(row.step);
  const quoteAed = num(row.quote_aed);
  const quoteSentAt = isoOrNull(row.quote_sent_at);
  const sent = quoteSentAt !== null;
  const paidOn = str(row.paid_on);
  const paid = paidOn !== null;
  const live = quoteIsLive({ lane, step, quoteAed, quoteSentAt, paidOn }, now);
  return {
    business: String(row.business),
    lane,
    laneName: LANES[lane].name,
    step,
    stepPlain: LANES[lane].steps.find((s) => s.id === step)?.plain ?? "",
    serviceName: str(row.service_name),
    missingDocuments: missingDocuments((row.documents_required as string[] | null) ?? [], (row.documents_in as string[] | null) ?? []),
    quote: !isLawyerLane(lane) && live && quoteAed !== null ? { amountAed: quoteAed, link: str(row.payment_link) } : null,
    paid,
    note:
      isLawyerLane(lane)
        ? sent
          ? COLLEAGUE_SHARES_FEE
          : null
        : !live && !paid && quoteAed !== null
          ? COLLEAGUE_CONFIRMS_QUOTE
          : null,
  };
}

/**
 * One client's open files across the businesses given (the JurisPrime family),
 * read one business at a time, each in its own scope. Only what the client may
 * be told is selected.
 *
 * THE SCOPE IS SWITCHED PER BUSINESS (fix round 1, 1 Dec 2026). The AI asks
 * from inside the conversation's transaction, scoped to one business, and a
 * nested withTenant reuses that scope: the sister business's files would read
 * as none at all. withServingTenant switches the open connection to each
 * business in turn (only one sharing the number, checked against the data) and
 * puts it back; with no transaction open it is an ordinary withTenant.
 */
export async function fileStatusForContact(organizationIds: string[], contactId: string): Promise<ClientFileStatus[]> {
  const statuses: ClientFileStatus[] = [];
  for (const businessId of organizationIds) {
    const rows = await withServingTenant(businessId, async () => {
      const { rows } = await getPool().query(
        `select o.slug as business, f.lane, f.step, s.name as service_name,
                coalesce(s.documents, '{}') as documents_required, f.documents_in,
                f.quote_aed::text as quote_aed, f.quote_sent_at, f.payment_link, f.paid_on::text as paid_on
           from client_files f
           join organizations o on o.id = f.organization_id
           left join desk_services s on s.id = f.service_id and s.organization_id = $1
          where f.organization_id = $1 and f.contact_id = $2 and f.closed_at is null
          order by f.created_at`,
        [businessId, contactId]
      );
      return rows;
    });
    const now = new Date();
    statuses.push(...rows.map((row) => toStatus(row, now)));
  }
  return statuses;
}

/**
 * The ids of the active businesses with these slugs. The tenant registry is
 * read by every business, so this needs no business's scope.
 */
export async function organizationIdsForSlugs(slugs: string[]): Promise<{ slug: string; id: string }[]> {
  if (slugs.length === 0) return [];
  const { rows } = await getPool().query<{ slug: string; id: string }>(
    `select slug, id from organizations where slug = any($1::text[]) and is_active order by slug`,
    [slugs]
  );
  return rows.map((r) => ({ slug: String(r.slug), id: String(r.id) }));
}
