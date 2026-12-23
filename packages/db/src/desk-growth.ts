import {
  conflictWords,
  deskFamily,
  dueFollowUps,
  followUpTask,
  inJurisPrimeFamily,
  LANES,
  namesMatch,
  type DeskConflictMatch,
  type DeskConflicts,
  type FollowUpFacts,
  type FollowUpKind,
  type LaneId,
} from "@nexus/shared";
import { acrossEveryBusiness, getPool, withTenant } from "./client.js";
import { organizationIdsForSlugs } from "./client-desk.js";

/**
 * Juris Prime growth on the desk (22 Dec 2026), the JurisPrime family only:
 * the follow-up plan's tasks, the conflict search, and what "Tell the client"
 * needs from the database. ABR's desk and every other business never reach it.
 *
 * A file's history stays append-only: "Tell the client" stamps the file
 * itself (client_files.client_told_step / client_told_at), never a move.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §2
 */

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const iso = (v: unknown) => (v ? new Date(v as string | Date).toISOString() : null);

/** The JurisPrime businesses that exist, as { slug, id }. */
async function jurisPrimeBusinesses() {
  return organizationIdsForSlugs(deskFamily("juris-prime-legal"));
}

async function slugOf(organizationId: string): Promise<string | null> {
  const { rows } = await getPool().query<{ slug: string }>(`select slug from organizations where id = $1`, [organizationId]);
  return rows[0]?.slug ?? null;
}

// ---------------------------------------------------------------------------
// The follow-up plan
// ---------------------------------------------------------------------------

/**
 * The files that could be due anything: open ones young enough to chase, and
 * ones closed in the last month (a cross-sell waits 7 days). $1 is the business.
 */
const CANDIDATES = `
  select f.id, f.lane, f.step, f.created_at, f.quote_aed::text as quote_aed, f.quote_sent_at, f.paid_on::text as paid_on,
         f.closed_at, f.closed_reason, f.contact_id,
         -- Only someone still on the staff is handed the task; otherwise it waits for anyone.
         (select e.id from employees e where e.id = f.assigned_employee_id and e.organization_id = $1 and e.is_active) as employee_id,
         coalesce(ct.display_name, ct.external_id, ct.wa_id) as client_name,
         (coalesce(ct.reengagement_opted_out, false) or ct.email_campaigns_opted_out_at is not null) as opted_out,
         ct.consent_marketing_at is not null as marketing_consent,
         s.name as service_name, ns.name as next_service_name, ns.lane as next_service_lane,
         o.timezone,
         array(select d.kind from desk_followups d where d.file_id = f.id) as fired
    from client_files f
    join organizations o on o.id = f.organization_id
    left join contacts ct on ct.id = f.contact_id
    left join desk_services s on s.id = f.service_id and s.organization_id = $1
    left join desk_services ns on ns.id = s.next_service_id and ns.organization_id = $1 and ns.active
   where f.organization_id = $1
     and ((f.closed_at is null and (f.created_at > now() - interval '15 days' or f.quote_sent_at > now() - interval '15 days'))
          or f.closed_at > now() - interval '31 days')`;

function toFacts(row: Row): FollowUpFacts {
  return {
    lane: row.lane as LaneId,
    step: String(row.step),
    createdAt: iso(row.created_at)!,
    quoteAed: row.quote_aed === null ? null : Number(row.quote_aed),
    quoteSentAt: iso(row.quote_sent_at),
    paidOn: str(row.paid_on),
    closedAt: iso(row.closed_at),
    closedReason: str(row.closed_reason),
    clientName: str(row.client_name),
    serviceName: str(row.service_name),
    nextServiceName: str(row.next_service_name),
    nextServiceLane: (row.next_service_lane as LaneId | null) ?? null,
    optedOut: Boolean(row.opted_out),
    marketingConsent: Boolean(row.marketing_consent),
    fired: (row.fired as string[] | null) ?? [],
  };
}

/**
 * Fires one follow-up: its desk_followups row and its task in one transaction.
 * The unique (file_id, kind) decides, so two runs at once make one task.
 */
async function fire(organizationId: string, row: Row, kind: FollowUpKind, facts: FollowUpFacts): Promise<boolean> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ id: string }>(
      `insert into desk_followups (organization_id, file_id, kind) values ($1, $2, $3)
       on conflict (file_id, kind) do nothing returning id`,
      [organizationId, row.id, kind]
    );
    if (!rows[0]) return false;
    const task = followUpTask(kind, facts);
    // Due by the end of the business's day.
    const { rows: made } = await getPool().query<{ id: string }>(
      `insert into tasks (organization_id, contact_id, employee_id, title, notes, priority, due_at)
       values ($1, $2, $3, $4, $5, $6, ((now() at time zone $7)::date + 1)::timestamp at time zone $7)
       returning id`,
      [organizationId, row.contact_id, row.employee_id ?? null, task.title, task.notes, task.priority, String(row.timezone ?? "Asia/Dubai")]
    );
    await getPool().query(`update desk_followups set task_id = $2 where id = $1`, [rows[0].id, made[0].id]);
    return true;
  });
}

/**
 * The hourly follow-up run: for each JurisPrime business, each file's due
 * follow-ups become tasks for its staff member (or for anyone, unassigned). It
 * never messages a client. One file that fails does not stop the rest; the run
 * throws at the end so its heartbeat records the failure.
 *
 * A business whose AI desk manager is in act mode (23 Dec 2026) is skipped:
 * the AI chases its clients there. Watch and off keep these tasks.
 */
export async function runDeskFollowUps(now: Date = new Date()): Promise<{ fired: number }> {
  let fired = 0;
  const failures: string[] = [];
  const { rows: acting } = await getPool().query<{ id: string }>(`select id from organizations where ai_desk_manager = 'act'`);
  const aiChases = new Set(acting.map((r) => r.id));
  for (const business of await jurisPrimeBusinesses()) {
    if (aiChases.has(business.id)) continue;
    const candidates = await withTenant(business.id, async () => (await getPool().query(CANDIDATES, [business.id])).rows);
    for (const row of candidates) {
      const facts = toFacts(row);
      for (const kind of dueFollowUps(facts, now)) {
        try {
          if (await fire(business.id, row, kind, facts)) fired += 1;
        } catch (err) {
          failures.push(`${business.slug} file ${String(row.id)} ${kind}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }
  if (failures.length > 0) throw new Error(`Desk follow-ups: ${failures.length} failed (${fired} made). ${failures[0]}`);
  return { fired };
}

// ---------------------------------------------------------------------------
// The conflict search
// ---------------------------------------------------------------------------

const MATCHES_MAX = 20;
const CANDIDATES_MAX = 500;
const DAY = (v: unknown) => (v ? new Date(v as string | Date).toISOString().slice(0, 10) : null);

function placed(lane: string | null, step: string | null) {
  if (!lane || !(lane in LANES)) return { lane: null, laneName: null, step: null };
  const l = LANES[lane as LaneId];
  return { lane: l.id, laneName: l.name, step: l.steps.find((s) => s.id === step)?.name ?? step };
}

/**
 * Who in the JurisPrime family carries this file's other party's name (or
 * `name`, typed but not saved yet): a client (a contact either business
 * serves), or the other party on another file. Never the file's own client,
 * never another file of that same client, never a note or a summary. Null
 * when the file is not this business's, or the business is not JurisPrime.
 *
 * READ ACROSS THE FAMILY. The request runs as one business; the sister's
 * clients are asked through acrossEveryBusiness and narrowed to the family's
 * ids in every query, so it holds whether or not they share a number.
 */
export async function deskConflicts(organizationId: string, fileId: string, name?: string | null): Promise<DeskConflicts | null> {
  const slug = await slugOf(organizationId);
  if (!slug || !inJurisPrimeFamily(slug)) return null;
  const file = await withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ contact_id: string; other_party: string | null }>(
      `select contact_id, other_party from client_files where organization_id = $1 and id = $2`,
      [organizationId, fileId]
    );
    return rows[0] ?? null;
  });
  if (!file) return null;
  const otherParty = (name ?? file.other_party ?? "").trim() || null;
  if (!otherParty) return { otherParty: null, matches: [] };
  const words = conflictWords(otherParty);
  if (words.length === 0) return { otherParty, matches: [] };
  const family = (await jurisPrimeBusinesses()).map((b) => b.id);
  // Whole words, read in order of how many they share, so a common word ("al") cannot push the real match
  // past the cap (review, 22 Dec 2026); namesMatch decides. Words are letters and digits only.
  const nameWords = (col: string) => `regexp_split_to_array(lower(${col}), '[[:space:][:punct:]]+')`;
  const shared = (col: string) => `(select count(distinct w) from unnest(${nameWords(col)}) w where w = any($2::text[]))`;
  // A file at the sister business shows only that the person is a client there: its lane, step and dates are its own.
  const placedHere = (f: Record<string, unknown>) =>
    String(f.organization_id) === organizationId
      ? { business: String(f.business), ...placed(str(f.lane), str(f.step)), openedOn: DAY(f.created_at), closed: f.closed_at !== null }
      : { business: String(f.business), lane: null, laneName: null, step: null, openedOn: null, closed: false };

  return acrossEveryBusiness("conflict search: a legal file's other party among the JurisPrime family's clients", async () => {
    const people = await getPool().query<{ id: string; name: string; business: string }>(
      // The family business that serves them, not the shared number's owner.
      `select ct.id, ct.display_name as name,
              (select o.name from organizations o
                where o.id = any($1::uuid[]) and (o.id = any(ct.served_organization_ids) or o.id = ct.organization_id)
                order by o.slug limit 1) as business
         from contacts ct
        where (ct.served_organization_ids && $1::uuid[]
               or (cardinality(ct.served_organization_ids) = 0 and ct.organization_id = any($1::uuid[])))
          and ct.id <> $3
          and ct.display_name is not null
          and ${nameWords("ct.display_name")} && $2::text[]
        order by ${shared("ct.display_name")} desc, ct.id
        limit ${CANDIDATES_MAX}`,
      [family, words, file.contact_id]
    );
    const clients = people.rows.filter((p) => namesMatch(otherParty, p.name));
    const matches: DeskConflictMatch[] = [];
    if (clients.length > 0) {
      const { rows } = await getPool().query(
        `select f.contact_id, f.organization_id, o.name as business, f.lane, f.step, f.created_at, f.closed_at
           from client_files f join organizations o on o.id = f.organization_id
          where f.organization_id = any($1::uuid[]) and f.contact_id = any($2::uuid[])
          order by f.created_at desc`,
        [family, clients.map((c) => c.id)]
      );
      for (const client of clients) {
        const files = rows.filter((r) => r.contact_id === client.id);
        if (files.length === 0) {
          matches.push({ name: client.name, how: "client", business: client.business, lane: null, laneName: null, step: null, openedOn: null, closed: false });
        }
        for (const f of files) {
          matches.push({ name: client.name, how: "client", ...placedHere(f) });
        }
      }
    }
    const parties = await getPool().query(
      `select f.other_party, f.organization_id, o.name as business, f.lane, f.step, f.created_at, f.closed_at
         from client_files f join organizations o on o.id = f.organization_id
        where f.organization_id = any($1::uuid[])
          and f.id <> $3 and f.contact_id <> $4
          and f.other_party is not null
          and ${nameWords("f.other_party")} && $2::text[]
        order by ${shared("f.other_party")} desc, f.created_at desc
        limit ${CANDIDATES_MAX}`,
      [family, words, fileId, file.contact_id]
    );
    for (const f of parties.rows) {
      if (!namesMatch(otherParty, String(f.other_party))) continue;
      matches.push({ name: String(f.other_party), how: "other_party", ...placedHere(f) });
    }
    // The sister business's files read alike once their details are left out: one line each.
    const seen = new Set<string>();
    const once = matches.filter((m) => {
      const key = JSON.stringify(m);
      return seen.has(key) ? false : (seen.add(key), true);
    });
    return { otherParty, matches: once.slice(0, MATCHES_MAX) };
  });
}

// ---------------------------------------------------------------------------
// Tell the client
// ---------------------------------------------------------------------------

export type TellTarget = {
  contactId: string;
  lane: LaneId;
  step: string;
  closed: boolean;
  /** The client's latest chat with this business (its own, or routed to it). */
  conversationId: string | null;
};

/** What "Tell the client" needs about one of this business's files; null when it is not this business's or not JurisPrime. */
export async function tellClientTarget(organizationId: string, fileId: string): Promise<TellTarget | null> {
  const slug = await slugOf(organizationId);
  if (!slug || !inJurisPrimeFamily(slug)) return null;
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select f.contact_id, f.lane, f.step, f.closed_at,
              (select c.id from conversations c
                where c.contact_id = f.contact_id and coalesce(c.routed_organization_id, c.organization_id) = $1
                order by (select max(m.created_at) from messages m where m.conversation_id = c.id) desc nulls last, c.opened_at desc
                limit 1) as conversation_id
         from client_files f
        where f.organization_id = $1 and f.id = $2`,
      [organizationId, fileId]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      contactId: String(row.contact_id),
      lane: row.lane as LaneId,
      step: String(row.step),
      closed: row.closed_at !== null,
      conversationId: str(row.conversation_id),
    };
  });
}

/** The file remembers its client was told about this step (client_files.client_told_step / client_told_at). */
export async function markClientTold(organizationId: string, fileId: string, step: string): Promise<void> {
  await withTenant(organizationId, async () => {
    await getPool().query(
      `update client_files set client_told_step = $3, client_told_at = now() where organization_id = $1 and id = $2`,
      [organizationId, fileId, step]
    );
  });
}
