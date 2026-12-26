import { randomBytes } from "node:crypto";
import {
  LEAD_FINISHED,
  emptyLeadTotals,
  leadStatus,
  type CapturedLead,
  type LeadBoard,
  type LeadBoardFilter,
  type LeadNote,
  type LeadStatusKey,
  type NewLead,
} from "@nexus/shared";
import { getPool, withAllTenants, withTenant } from "./client.js";
import { contactServedBy } from "./contacts.js";
import { VIEWER_PEOPLE_SQL, colleagueHasContact } from "./customers.js";
import { LEAD_AMOUNT, LEAD_ORIGIN, LEAD_SELECT, NO_EXTRA, employeeName, noteLead, recordLead, seesLead, toLead } from "./lead-capture.js";
import type { Actor, Viewer } from "./workflow-board.js";

/**
 * One Leads screen (26 Dec 2026): every lead of a real-estate business in one
 * list — portals, the website, forms, chats, past enquiries and ones added by
 * hand — with its history and comments. An agent sees only their own; a lead
 * nobody has is the admin's to give out.
 * Spec: docs/superpowers/specs/2026-12-26-one-leads-screen-design.md
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINISHED = [...LEAD_FINISHED];
const iso = (v: Date | string | null) => (v ? new Date(v).toISOString() : null);

const FROM = `captured_leads l
         join lead_forms f on f.id = l.form_id
         left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id`;

/** The end of the business's day, for "due today or overdue". */
const DAY_END = `(select (date_trunc('day', now() at time zone coalesce(nullif(o.timezone, ''), 'Asia/Dubai')) + interval '1 day')
                          at time zone coalesce(nullif(o.timezone, ''), 'Asia/Dubai') from organizations o where o.id = $1)`;
const DUE = `(l.follow_up_at < ${DAY_END} and l.status <> all('{${FINISHED.join(",")}}'::text[]))`;

/** The filter as SQL. Parameters go on `args`, after $1-$4 (business, sees all, viewer, team). */
function where(f: LeadBoardFilter, args: unknown[]): string {
  const arg = (v: unknown) => `$${args.push(v)}`;
  const parts = [`l.organization_id = $1`, seesLead("$2", "$3", "$4")];
  if (f.status !== "all") parts.push(`l.status = ${arg(f.status)}`);
  if (f.age !== "all") parts.push(f.age === "past" ? "l.from_history" : "not l.from_history");
  if (f.temperature !== "all") parts.push(`l.temperature = ${arg(f.temperature)}`);
  if (f.origin !== "all") parts.push(`(${LEAD_ORIGIN}) = ${arg(f.origin)}`);
  if (f.agent === "none") parts.push("l.assigned_employee_id is null");
  else if (f.agent !== "all") parts.push(`l.assigned_employee_id = ${arg(f.agent)}::uuid`);
  if (f.due) parts.push(DUE);
  if (f.q) {
    const digits = f.q.replace(/\D/g, "").replace(/^0+/, "");
    // A number typed the local way (050…) finds one kept as 97150….
    if (digits.length >= 3 && /^[\d\s+()-]+$/.test(f.q)) parts.push(`regexp_replace(coalesce(l.phone, ''), '\\D', '', 'g') like ${arg(`%${digits}%`)}`);
    else {
      // Every word must be there, in any order; % and _ typed in a name mean themselves.
      const words = `lower(concat_ws(' ', l.name, l.email, l.message, u.title, u.reference))`;
      for (const w of f.q.toLowerCase().split(/\s+/)) parts.push(`${words} like ${arg(`%${w.replace(/[\\%_]/g, "\\$&")}%`)}`);
    }
  }
  return parts.join(" and ");
}

/**
 * The board (the newest `per` leads of each status) or, with `list`, one long
 * list a page at a time. Totals count everything the filter finds.
 */
export async function leadBoard(
  organizationId: string,
  viewer: Viewer,
  f: LeadBoardFilter,
  opts: { per?: number; list?: boolean; limit?: number; offset?: number } = {}
): Promise<LeadBoard> {
  const per = Math.min(Math.max(Math.trunc(opts.per ?? 20), 1), 200);
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 50), 1), 200);
  const offset = Math.max(Math.trunc(opts.offset ?? 0), 0);
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const base = [organizationId, viewer.seesAll, viewer.employeeId, viewer.team ?? []];
    const args: unknown[] = [...base];
    const found = where(f, args);

    const sums = await pool.query(
      `select l.status, count(*)::int as n, coalesce(sum(${LEAD_AMOUNT}), 0) as amount from ${FROM} where ${found} group by l.status`,
      args
    );
    const byStatus = emptyLeadTotals();
    const all = { count: 0, amountAed: 0 };
    for (const r of sums.rows) {
      const t = byStatus[leadStatus(r.status).key];
      t.count += r.n;
      t.amountAed += Number(r.amount);
      all.count += r.n;
      all.amountAed += Number(r.amount);
    }

    // The most urgent follow-up first in its column; everywhere else the newest move first, so a card just dropped is on top.
    const order = `case when l.status = 'follow_up' then l.follow_up_at end asc nulls last, l.status_changed_at desc, l.id`;
    const picks = opts.list
      ? await pool.query<{ id: string }>(
          `select l.id from ${FROM} where ${found} order by ${f.due ? "l.follow_up_at" : "l.created_at desc"}, l.id limit ${limit} offset ${offset}`,
          args
        )
      : await pool.query<{ id: string }>(
          `select id from (select l.id, l.status, row_number() over (partition by l.status order by ${order}) as place from ${FROM} where ${found}) x
            where place <= ${per} order by status, place`,
          args
        );
    const ids = picks.rows.map((r) => String(r.id));
    const { rows } = ids.length ? await pool.query(`${LEAD_SELECT} where l.organization_id = $1 and l.id = any($2::uuid[])`, [organizationId, ids]) : { rows: [] };
    const byId = new Map(rows.map((r) => [String(r.id), toLead(r, viewer)]));

    const due = await pool.query(`select count(*)::int as n from ${FROM} where l.organization_id = $1 and ${seesLead("$2", "$3", "$4")} and ${DUE}`, base);
    // An admin's or a team leader's agents. Anyone else is told of nobody but themselves.
    const leads = viewer.seesAll || (viewer.team ?? []).length > 0;
    const agents = leads
      ? await pool.query(
          `select e.id, e.full_name as name, (select count(*)::int from captured_leads l where l.organization_id = $1 and l.assigned_employee_id = e.id) as leads
             from employees e
            where e.organization_id = $1 and e.is_active and ($2::boolean or e.id = $3::uuid or e.id = any($4::uuid[]))
            order by e.full_name`,
          base
        )
      : { rows: [] };
    const unheld = viewer.seesAll
      ? (await pool.query(`select count(*)::int as n from captured_leads where organization_id = $1 and assigned_employee_id is null`, [organizationId])).rows[0].n
      : 0;
    return {
      leads: ids.map((id) => byId.get(id)).filter((l): l is CapturedLead => !!l),
      totals: { all, byStatus },
      due: due.rows[0].n,
      agents: agents.rows.map((r) => ({ id: String(r.id), name: r.name, leads: r.leads })),
      unheld,
    };
  });
}

/** One lead with its history, newest first, and the chat it can be answered in; null when it is not the viewer's to see. */
export async function leadWithHistory(
  organizationId: string,
  viewer: Viewer,
  leadId: string
): Promise<{ lead: CapturedLead; notes: LeadNote[]; conversationId: string | null; others: { id: string; title: string; status: LeadStatusKey; at: string }[] } | null> {
  if (!UUID.test(leadId)) return null;
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const base = [organizationId, viewer.seesAll, viewer.employeeId, viewer.team ?? []];
    const { rows } = await pool.query(`${LEAD_SELECT} where l.organization_id = $1 and l.id = $5 and ${seesLead("$2", "$3", "$4")}`, [...base, leadId]);
    if (!rows[0]) return null;
    const lead = toLead(rows[0], viewer);
    const notes = await pool.query(
      `select id, kind, author, employee_id, body, from_status, to_status, sub_status, created_at from lead_notes
        where organization_id = $1 and lead_id = $2 order by created_at desc, id limit 300`,
      [organizationId, leadId]
    );
    // A chat this viewer can open: any for an admin, their own (or shared with them) for staff.
    const chat = lead.contactId
      ? await pool.query<{ id: string }>(
          `select c.id from conversations c
            where c.contact_id = $5 and coalesce(c.routed_organization_id, c.organization_id) = $1
              and ($2::boolean or c.employee_id = $3::uuid or $3::uuid = any (coalesce(c.collaborator_ids, '{}')) or c.employee_id = any($4::uuid[]))
            order by c.closed_at is null desc, c.opened_at desc limit 1`,
          [...base, lead.contactId]
        )
      : { rows: [] };
    // The same person's other enquiries, of those the viewer sees.
    const others = lead.contactId
      ? await pool.query(
          `select l.id, coalesce(u.title, u.reference, l.source) as title, l.status, l.created_at from ${FROM}
            where l.organization_id = $1 and l.contact_id = $5 and l.id <> $6 and ${seesLead("$2", "$3", "$4")}
            order by l.created_at desc limit 10`,
          [...base, lead.contactId, leadId]
        )
      : { rows: [] };
    return {
      lead,
      notes: notes.rows.map((r) => ({
        id: String(r.id),
        kind: r.kind,
        author: r.author,
        mine: viewer.employeeId !== null && String(r.employee_id) === viewer.employeeId,
        body: r.body,
        fromStatus: r.from_status,
        toStatus: r.to_status,
        subStatus: r.sub_status,
        at: iso(r.created_at)!,
      })),
      conversationId: chat.rows[0] ? String(chat.rows[0].id) : null,
      others: others.rows.map((r) => ({ id: String(r.id), title: r.title, status: r.status, at: iso(r.created_at)! })),
    };
  });
}

/** A comment on a lead by its holder, their leader or an admin. */
export async function commentOnLead(organizationId: string, viewer: Viewer, leadId: string, by: Actor, body: string): Promise<boolean> {
  if (!UUID.test(leadId)) return false;
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(
      `select 1 from captured_leads where organization_id = $1 and id = $2
          and ($3::boolean or assigned_employee_id = $4::uuid or assigned_employee_id = any($5::uuid[]))`,
      [organizationId, leadId, viewer.seesAll, viewer.employeeId, viewer.team ?? []]
    );
    if (!rowCount) return false;
    await noteLead(organizationId, leadId, by, { kind: "comment", body });
    return true;
  });
}

/** Nexus's own rule for a kind of lead (no public link), made the first time it is needed. */
async function builtInForm(organizationId: string, code: "chats" | "hand", name: string, source: string) {
  await getPool().query(
    `insert into lead_forms (organization_id, token, name, source, mode, code) values ($1, $2, $3, $4, 'manual', $5)
     on conflict (organization_id, code) where code is not null do nothing`,
    [organizationId, randomBytes(32).toString("base64url"), name, source, code]
  );
  const { rows } = await getPool().query(`select id, token, name, source, mode, active, created_at from lead_forms where organization_id = $1 and code = $2`, [organizationId, code]);
  const r = rows[0];
  return { id: String(r.id), token: r.token, name: r.name, source: r.source, mode: r.mode, agentIds: [], passAfterMinutes: null, active: r.active, createdAt: iso(r.created_at)!, leadsThisWeek: 0, builtIn: true };
}

export type AddedLead = { leadId: string } | { already: string } | { refused: string };

/**
 * A lead somebody adds by hand. Staff add their own; an admin picks the agent
 * or leaves it to give out later. A person a colleague already has is refused,
 * as adding a client was; one the adder already has open is opened instead.
 */
export async function addLeadByHand(organizationId: string, viewer: Viewer, by: Actor, input: NewLead): Promise<AddedLead> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const { rows: known } = await pool.query<{ id: string }>(
      `select ct.id from contacts ct
        where ${contactServedBy("$1")} and (($2::text is not null and ct.wa_id = $2) or ($2::text is null and ct.channel = 'email' and lower(ct.external_id) = $3))
        order by (ct.organization_id = $1) desc, ct.created_at limit 1`,
      [organizationId, input.phone, input.email]
    );
    const contactId = known[0] ? String(known[0].id) : null;
    const holder = viewer.seesAll ? input.employeeId : viewer.employeeId;
    if (!viewer.seesAll && !holder) return { refused: "Only staff can add a lead." };
    if (holder) {
      const { rowCount } = await pool.query(`select 1 from employees where organization_id = $1 and id = $2 and is_active`, [organizationId, holder]);
      if (!rowCount) return { refused: "Pick someone on the team." };
    }
    if (contactId) {
      const { rows: open } = await pool.query<{ id: string; mine: boolean }>(
        `select l.id, ($2::boolean or l.assigned_employee_id = $3::uuid) as mine from captured_leads l
          where l.organization_id = $1 and l.contact_id = $4 and l.status <> all($5::text[]) order by mine desc nulls last, l.created_at desc limit 1`,
        [organizationId, viewer.seesAll, viewer.employeeId, contactId, FINISHED]
      );
      if (open[0]?.mine) return { already: String(open[0].id) };
      if (!viewer.seesAll && ((open[0] && !open[0].mine) || (await colleagueHasContact(organizationId, contactId, viewer.employeeId!)))) {
        return { refused: "This person is already with someone in the business. Ask your admin to give them to you." };
      }
    }
    const form = await builtInForm(organizationId, "hand", "Added by hand", "Added by hand");
    const kept = await recordLead(organizationId, form, { name: input.name, phone: input.phone, email: input.email, message: null }, { ...NO_EXTRA, preferred: holder });
    if (!kept) return { refused: "That lead could not be saved. Try again." };
    await noteLead(organizationId, kept.leadId, by, { kind: "added", body: input.comment });
    return { leadId: kept.leadId };
  });
}

/** Past this, a chat that becomes a lead is a past one: kept in the list, never counted as this week's new lead. */
const PAST_AFTER = "14 days";

/**
 * The people who chat with the business become leads (26 Dec 2026), by the
 * rule the Customers list uses for a real customer: they wrote in themselves,
 * are not a colleague, not marked "not a customer", not only a unit's owner,
 * and not a private chat on a staff member's own number waiting to be
 * confirmed. Each person once, and nobody who is a lead already. The lead goes
 * to the one who has them: their agent, else the one in the chat; with neither
 * it waits for an admin. A chat answered already is Contacted.
 *
 * A chat waits twenty minutes, so an enquiry that also comes through Bayut is
 * kept once, with its listing. Returns how many were made.
 */
export async function leadsFromChats(organizationId: string): Promise<number> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    await pool.query(`select pg_advisory_xact_lock(hashtext($1))`, [`leads-from-chats:${organizationId}`]);
    const form = await builtInForm(organizationId, "chats", "Chats", "WhatsApp");
    const { rowCount } = await pool.query(
      `${VIEWER_PEOPLE_SQL},
       fresh as (
         select s.contact_id, s.wa_id, s.name, s.kind, s.first_inbound_at, s.origin_unit_id, s.conversation_id,
                ct.channel, ct.external_id,
                coalesce(
                  (select e.id from employees e where e.id = s.owner_employee_id and e.organization_id = $1 and e.is_active),
                  (select e.id from conversations c join employees e on e.id = c.employee_id and e.organization_id = $1 and e.is_active
                    where c.contact_id = s.contact_id and coalesce(c.routed_organization_id, c.organization_id) = $1
                    order by c.closed_at is null desc, c.opened_at desc limit 1)) as holder,
                (select min(m.created_at) from conversations c join messages m on m.conversation_id = c.id and m.direction = 'outbound' and m.sender_type = 'human_agent'
                  where c.contact_id = s.contact_id and coalesce(c.routed_organization_id, c.organization_id) = $1 and m.created_at >= s.first_inbound_at) as answered_at,
                (select left(m.body, 1000) from messages m where m.conversation_id = s.conversation_id and m.direction = 'inbound' and coalesce(trim(m.body), '') <> ''
                  order by m.created_at limit 1) as wrote
           from scoped s join contacts ct on ct.id = s.contact_id
          where s.is_customer and s.first_inbound_at < now() - interval '20 minutes'
            and not exists (select 1 from captured_leads l where l.organization_id = $1 and (l.contact_id = s.contact_id or l.external_id = 'chat:' || s.contact_id))
       )
       insert into captured_leads (organization_id, form_id, contact_id, name, phone, email, message, source, returning_customer, contact_is_new,
                                   assigned_employee_id, assigned_at, tried_employee_ids, external_id, unit_id, channel, created_at, status, sub_status,
                                   status_changed_at, contacted_at, from_history)
       select $1, $6, n.contact_id,
              coalesce(nullif(trim(n.name), ''), case when n.wa_id is not null then '+' || n.wa_id else 'No name yet' end),
              n.wa_id, case when n.channel = 'email' then n.external_id end, n.wrote,
              case n.kind when 'bayut' then 'Bayut' when 'dubizzle' then 'dubizzle' when 'property_finder' then 'Property Finder' when 'ad' then 'Ad'
                          when 'campaign' then 'Campaign' when 'staff_link' then 'Staff link'
                          else case n.channel when 'facebook' then 'Facebook' when 'instagram' then 'Instagram' when 'email' then 'Email' else 'WhatsApp' end end,
              false, false, n.holder, case when n.holder is not null then now() end, case when n.holder is null then '{}'::uuid[] else array[n.holder] end,
              'chat:' || n.contact_id, n.origin_unit_id, case when n.channel = 'email' then 'email' when n.channel = 'whatsapp' then 'whatsapp' end,
              n.first_inbound_at,
              case when n.answered_at is null then 'uncontacted' else 'contacted' end,
              case when n.answered_at is null then null when n.channel = 'email' then 'Email' else 'WhatsApp' end,
              coalesce(n.answered_at, n.first_inbound_at), n.answered_at, n.first_inbound_at < now() - interval '${PAST_AFTER}'
         from fresh n
        -- An email address nobody has ever answered is a newsletter far more often than a customer.
        where n.channel <> 'email' or n.answered_at is not null
       on conflict do nothing`,
      [organizationId, null, null, null, null, form.id]
    );

    // Someone took the chat since: the lead is theirs too.
    await pool.query(
      `update captured_leads l set assigned_employee_id = x.holder, assigned_at = now(), tried_employee_ids = array[x.holder]
         from (select l2.id, coalesce(
                 (select e.id from contacts ct join employees e on e.id = ct.owner_employee_id and e.organization_id = $1 and e.is_active where ct.id = l2.contact_id),
                 (select e.id from conversations c join employees e on e.id = c.employee_id and e.organization_id = $1 and e.is_active
                   where c.contact_id = l2.contact_id and coalesce(c.routed_organization_id, c.organization_id) = $1
                   order by c.closed_at is null desc, c.opened_at desc limit 1)) as holder
                 from captured_leads l2 where l2.organization_id = $1 and l2.form_id = $2 and l2.assigned_employee_id is null) x
        where l.id = x.id and x.holder is not null`,
      [organizationId, form.id]
    );
    // Marked "not a customer" in the chat since: Junk, if nobody has moved it.
    await pool.query(
      `with gone as (update captured_leads l set status = 'junk', sub_status = null, status_changed_at = now()
                       from contacts ct
                      where l.organization_id = $1 and l.form_id = $2 and ct.id = l.contact_id and ct.not_a_customer_at is not null and l.status = 'uncontacted'
                  returning l.id)
       insert into lead_notes (organization_id, lead_id, author, kind, body, from_status, to_status)
       select $1, id, 'Nexus', 'status', 'Marked "not a customer" in the chat.', 'uncontacted', 'junk' from gone`,
      [organizationId, form.id]
    );
    return rowCount ?? 0;
  });
}

/**
 * A chat given to someone else takes its open leads along (26 Dec 2026): the
 * ones its last holder had, and any nobody has. A lead with a third person is
 * about another listing and stays, and so does a finished one.
 */
export async function leadsFollowChat(organizationId: string, contactId: string, from: string | null, to: string, by: Actor | null): Promise<number> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ id: string }>(
      `update captured_leads l set assigned_employee_id = $4, assigned_at = now(), tried_employee_ids = array[$4::uuid]
        where l.organization_id = $1 and l.contact_id = $2 and l.status <> all($5::text[])
          and (l.assigned_employee_id is null or l.assigned_employee_id = $3::uuid) and l.assigned_employee_id is distinct from $4::uuid
          and exists (select 1 from employees e where e.id = $4 and e.organization_id = $1 and e.is_active)
      returning l.id`,
      [organizationId, contactId, from, to, FINISHED]
    );
    const name = rows.length ? (await employeeName(organizationId, to))?.name : null;
    for (const r of by ? rows : []) await noteLead(organizationId, String(r.id), by!, { kind: "given", body: `Given to ${name ?? "someone"} with the chat` });
    return rows.length;
  });
}

export type FollowUpDue = { organizationId: string; leadId: string; employeeId: string; name: string };

/** Follow-ups whose time has come and whose agent has not been told yet; each is handed out once. */
export async function followUpsToRemind(limit = 200): Promise<FollowUpDue[]> {
  return withAllTenants("lead follow-ups: whose time has come", async () => {
    const { rows } = await getPool().query(
      `update captured_leads l set follow_up_reminded_at = now()
        where l.id in (select id from captured_leads
                        where follow_up_at <= now() and follow_up_reminded_at is null and assigned_employee_id is not null and status <> all($1::text[])
                        order by follow_up_at limit $2 for update skip locked)
      returning l.id, l.organization_id, l.assigned_employee_id, l.name`,
      [FINISHED, limit]
    );
    return rows.map((r) => ({ organizationId: String(r.organization_id), leadId: String(r.id), employeeId: String(r.assigned_employee_id), name: r.name }));
  });
}
