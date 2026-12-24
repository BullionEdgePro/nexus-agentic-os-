import {
  staffActGroup,
  staffWindow,
  STAFF_ACT_GROUPS,
  type StaffAct,
  type StaffActGroup,
  type StaffActKind,
  type StaffActsPage,
  type StaffNow,
  type StaffPulse,
  type StaffPulsePerson,
  type StaffRange,
} from "@nexus/shared";
import { getPool, withAllTenants } from "./client.js";
import { staffWorkOverview, type PitchCheck } from "./staff-work.js";

/**
 * STAFF ACTIVITY (24 Dec 2026): everything every member of staff did, for the
 * admin account. The route that serves it is behind operatorOnly; every read
 * runs across businesses on purpose and names the one it was asked for.
 *
 * ACTS is the one list of what counts. The heartbeats, the figures and the list
 * are all read from it, so they cannot disagree.
 * Spec: docs/superpowers/specs/2026-12-24-staff-activity-design.md
 */

/**
 * Every piece of work: when, who, whose business, which kind, and what it was
 * about. Only light columns; the words are joined on afterwards, for the few
 * lines a page shows.
 *
 * WHOSE IS A REPLY. sender_id is whoever pressed send in Nexus; without one it
 * was typed on the phone or in the mailbox of employee_id. An admin's reply on
 * somebody's line is the admin's, and is not here. One typed in an account the
 * business shares has neither: it is listed under nobody's name.
 */
const ACTS = `
  select m.created_at as at, 'reply' as kind, case when m.sender_id is null then m.employee_id else w.id end as who,
         coalesce(m.serving_organization_id, m.organization_id) as org, coalesce(c.channel, 'whatsapp') as channel,
         m.conversation_id, m.contact_id, null::uuid as unit_id, null::text as what, null::text as detail, 1 as n, m.id::text as ref
    from messages m
    join conversations c on c.id = m.conversation_id
    left join employees w on w.id::text = m.sender_id
   where m.direction = 'outbound' and m.sender_type = 'human_agent' and (m.sender_id is null or w.id is not null)
  union all
  select n.created_at, 'note', w.id, n.organization_id, null, n.conversation_id, null, null, null, left(n.body, 300), 1, 'note:' || n.id
    from conversation_notes n join employees w on w.id::text = n.author
  union all
  select ev.created_at, 'chat', w.id, ev.organization_id, null, ev.conversation_id, null, null, ev.kind, ev.subject_name, 1, 'chat:' || ev.id
    from conversation_events ev join employees w on w.id::text = ev.actor
  union all
  select completed_at, 'task', completed_by, organization_id, null, conversation_id, contact_id, null, null, title, 1, 'task:' || id
    from tasks where completed_at is not null and completed_by is not null
  union all
  select l.occurred_at, 'call', w.id, l.organization_id, null, l.conversation_id, l.contact_id, null, l.outcome, l.notes, 1, 'call:' || l.id
    from call_logs l join employees w on w.id::text = l.logged_by
  union all
  select created_at, 'booking', employee_id, organization_id, null, conversation_id, contact_id, null,
         to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), subject, 1, 'booking:' || id
    from bookings where employee_id is not null
  union all
  select b.created_at, 'campaign', b.employee_id, b.organization_id, b.channel, null, null, null, b.status, coalesce(b.email_subject, t.meta_template_name),
         (select count(*)::int from broadcast_recipients r where r.broadcast_id = b.id), 'campaign:' || b.id
    from broadcasts b left join message_templates t on t.id = b.template_id where b.employee_id is not null
  union all
  select created_at, 'team', author_employee_id, organization_id, null, null, null, null, null, left(body, 300), 1, 'team:' || id
    from team_messages where author_employee_id is not null and not author_is_admin and deleted_at is null
  union all
  select v.at, 'listing', v.by_employee_id, v.organization_id, null, null, d.contact_id, v.unit_id, v.kind,
         case when v.kind = 'closed' then v.closed_reason else v.to_step end, 1, 'listing:' || v.id
    from workflow_moves v left join property_deals d on d.id = v.deal_id where v.by_employee_id is not null
  union all
  -- However many photos of a listing go up in one hour, it is one piece of work.
  select max(created_at), 'photo', uploaded_by_employee_id, organization_id, null, null, null, unit_id, null, null, count(*)::int, 'photo:' || (min(id::text))
    from unit_photos where uploaded_by_employee_id is not null
   group by uploaded_by_employee_id, organization_id, unit_id, date_trunc('hour', created_at)
  union all
  -- One press advertises a listing on both portals.
  select max(changed_at), 'portal', changed_by_employee_id, organization_id, null, null, null, unit_id, case when wanted then 'on' else 'off' end,
         string_agg(portal, ',' order by portal), 1, 'portal:' || unit_id || min(portal)
    from unit_portals where changed_by_employee_id is not null
   group by changed_by_employee_id, organization_id, unit_id, wanted, date_trunc('minute', changed_at)
  union all
  select created_at, 'document', uploaded_by_employee_id, organization_id, null, null, contact_id, unit_id, null, coalesce(label, file_name), 1, 'document:' || id
    from customer_documents where uploaded_by_employee_id is not null
  union all
  select created_at, 'pocket', created_by_employee_id, organization_id, null, null, null, unit_id, null, null, 1, 'pocket:' || id
    from unit_pocket_shares where created_by_employee_id is not null
  union all
  select p.created_at, 'proposal', p.created_by_employee_id, p.organization_id, null, null, d.contact_id, null, null, null, cardinality(p.unit_ids), 'proposal:' || p.id
    from deal_proposals p left join property_deals d on d.id = p.deal_id where p.created_by_employee_id is not null
  union all
  select created_at, 'agreement', created_by_employee_id, organization_id, null, null, contact_id, unit_id, null, title, 1, 'agreement:' || id
    from agreements where created_by_employee_id is not null
  union all
  select v.at, 'file', v.by_employee_id, v.organization_id, null, null, f.contact_id, null, v.kind,
         case when v.kind = 'close' then v.closed_reason else v.to_step end, 1, 'file:' || v.id
    from client_file_moves v join client_files f on f.id = v.file_id where v.by_employee_id is not null
  union all
  select captured_at, 'customer', captured_by_employee_id, organization_id, null, null, id, null, null, null, 1, 'customer:' || id
    from contacts where captured_by_employee_id is not null and captured_at is not null
  union all
  select connected_at, 'connected', employee_id, organization_id, null, null, null, null, provider, display_name, 1, 'connected:' || id
    from social_connections where employee_id is not null`;

const ACROSS = "staff activity: the admin looks across every member of staff";
/** Another program's play business, never the owner's. */
const REAL = `o.slug <> 'review-demo'`;

export interface StaffBeat {
  employeeId: string;
  bin: number;
  kind: StaffActKind;
  channel: string | null;
  n: number;
}

/** How much each person who works here now did, step by step through a range. */
export function staffBeats(organizationId: string | null, range: StaffRange, now: number): Promise<StaffBeat[]> {
  const w = staffWindow(range, now);
  return withAllTenants(ACROSS, async () => {
    const { rows } = await getPool().query<StaffBeat>(
      `select a.who as "employeeId", floor(extract(epoch from a.at - $2::timestamptz) * 1000 / $4)::int as bin, a.kind, a.channel, count(*)::int as n
         from (${ACTS}) a
         join employees e on e.id = a.who and e.is_active
         join organizations o on o.id = e.organization_id
        where a.at >= $2::timestamptz and a.at < $3::timestamptz and ${REAL} and ($1::uuid is null or e.organization_id = $1)
        group by 1, 2, 3, 4
        order by 2`,
      [organizationId, new Date(w.from), new Date(w.to), w.step]
    );
    return rows;
  });
}

/** The wall: everybody who works here, busiest first, with what they did in the range. */
export async function staffPulse(
  organizationId: string | null,
  range: StaffRange,
  isPitch: PitchCheck = () => false,
  now = Date.now()
): Promise<StaffPulse> {
  const w = staffWindow(range, now);
  const [{ people }, beats, last] = await Promise.all([
    staffWorkOverview(organizationId, isPitch, new Date(now)),
    staffBeats(organizationId, range, now),
    withAllTenants(ACROSS, async () => {
      const { rows } = await getPool().query<{ who: string; at: Date | null }>(
        `select e.id as who, l.at
           from employees e left join (select a.who, max(a.at) as at from (${ACTS}) a group by a.who) l on l.who = e.id
          where e.is_active and ($1::uuid is null or e.organization_id = $1)`,
        [organizationId]
      );
      return new Map(rows.map((r) => [r.who, r.at]));
    }),
  ]);
  const mine = new Map<string, StaffBeat[]>();
  for (const b of beats) mine.set(b.employeeId, [...(mine.get(b.employeeId) ?? []), b]);

  const did = (p: StaffPulsePerson) => p.counts.reduce((sum, c) => sum + c.n, 0);
  return {
    at: new Date(now).toISOString(),
    range,
    from: new Date(w.from).toISOString(),
    to: new Date(w.to).toISOString(),
    people: people
      .map((p): StaffPulsePerson => {
        const own = mine.get(p.employeeId) ?? [];
        const lit = (group: StaffActGroup): Array<[number, number]> => {
          const steps = new Map<number, number>();
          for (const b of own) if (staffActGroup(b.kind, b.channel) === group) steps.set(b.bin, (steps.get(b.bin) ?? 0) + b.n);
          return [...steps];
        };
        const counts = new Map<string, { kind: StaffActKind; channel: string | null; n: number }>();
        for (const b of own) {
          const channel = b.kind === "reply" ? b.channel : null;
          const key = `${b.kind}:${channel}`;
          counts.set(key, { kind: b.kind, channel, n: (counts.get(key)?.n ?? 0) + b.n });
        }
        return {
          employeeId: p.employeeId,
          fullName: p.fullName,
          jobTitle: p.jobTitle,
          businessSlug: p.businessSlug,
          businessName: p.businessName,
          beats: Object.fromEntries(STAFF_ACT_GROUPS.map((g) => [g, lit(g)])) as StaffPulsePerson["beats"],
          counts: [...counts.values()].sort((a, b) => b.n - a.n),
          lastAt: last.get(p.employeeId)?.toISOString() ?? null,
          waiting: p.waiting,
          oldestWaitingAt: p.oldestWaitingAt,
          connected: p.connections.length > 0 || p.whatsappNumber !== null,
        };
      })
      .sort((a, b) => did(b) - did(a) || (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.fullName.localeCompare(b.fullName)),
  };
}

/** The header tab's figures: the last 24 hours, an hour at a time. */
export async function staffNow(organizationId: string | null, now = Date.now()): Promise<StaffNow> {
  const [beats, staff] = await Promise.all([
    staffBeats(organizationId, "day", now),
    withAllTenants(ACROSS, async () => {
      const { rows } = await getPool().query<{ n: number }>(
        `select count(*)::int as n from employees e join organizations o on o.id = e.organization_id
          where e.is_active and ${REAL} and ($1::uuid is null or e.organization_id = $1)`,
        [organizationId]
      );
      return rows[0]!.n;
    }),
  ]);
  const hours = new Array<number>(24).fill(0);
  for (const b of beats) hours[Math.floor(b.bin / 4)]! += b.n;
  return { at: new Date(now).toISOString(), staff, active: new Set(beats.map((b) => b.employeeId)).size, pieces: hours.reduce((a, b) => a + b, 0), beats: hours };
}

export interface StaffActsAsk {
  person?: string | null;
  group?: StaffActGroup | null;
  /** Where the last page ended (`next`), or a time to begin from. */
  before?: string | null;
  limit?: number;
}

/** Everything done, newest first, all the way back. */
export function staffActs(organizationId: string | null, ask: StaffActsAsk = {}): Promise<StaffActsPage> {
  const limit = Math.min(Math.max(ask.limit ?? 60, 1), 200);
  const [at = null, ref = ""] = (ask.before ?? "").split("|");
  if (at && Number.isNaN(Date.parse(at))) return Promise.reject(new Error(`"${ask.before}" is not a place in the list.`));
  return withAllTenants(ACROSS, async () => {
    const { rows } = await getPool().query<{
      ref: string; at: Date; place: string; kind: StaffActKind; channel: string | null; who: string | null; full_name: string | null; is_active: boolean | null;
      slug: string; what: string | null; detail: string | null; contact_id: string | null; conversation_id: string | null; unit_id: string | null; n: number;
    }>(
      `select a.ref, a.at, to_char(a.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as place, a.kind, a.channel, a.who, e.full_name, e.is_active, o.slug,
              a.what, a.detail, a.contact_id, a.conversation_id, a.unit_id, a.n
         from (${ACTS}) a
         left join employees e on e.id = a.who
         join organizations o on o.id = coalesce(e.organization_id, a.org)
        where ${REAL} and ($1::uuid is null or o.id = $1)
          and ($2::uuid is null or a.who = $2)
          and ($3::text is null or $3 = case when a.kind <> 'reply' then 'nexus' when a.channel = 'whatsapp' then 'whatsapp' else 'chats' end)
          and ($4::timestamptz is null or (a.at, a.ref) < ($4::timestamptz, $5::text))
        order by a.at desc, a.ref desc
        limit $6`,
      [organizationId, ask.person ?? null, ask.group ?? null, at || null, ref, limit + 1]
    );
    const shown = rows.slice(0, limit);
    // The words are fetched by id, in reads of their own: joined on above, the
    // access rules had the database walk every message once for each line.
    const some = async <T extends { id: string }>(sql: string, ids: Array<string | null>): Promise<Map<string, T>> => {
      const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
      if (!wanted.length) return new Map();
      return new Map((await getPool().query<T>(sql, [wanted])).rows.map((r) => [r.id, r]));
    };
    const said = await some<{ id: string; body: string | null; old: boolean }>(
      `select id, left(body, 300) as body, coalesce(raw_payload ? 'history_context', false) as old from messages where id = any($1::uuid[])`,
      shown.map((r) => (r.kind === "reply" ? r.ref : null))
    );
    const chats = await some<{ id: string; contact_id: string | null }>(`select id, contact_id from conversations where id = any($1::uuid[])`, shown.map((r) => (r.contact_id ? null : r.conversation_id)));
    const about = (r: (typeof rows)[number]) => r.contact_id ?? chats.get(r.conversation_id ?? "")?.contact_id ?? null;
    const contacts = await some<{ id: string; name: string | null }>(`select id, coalesce(display_name, wa_id) as name from contacts where id = any($1::uuid[])`, shown.map(about));
    const units = await some<{ id: string; name: string | null }>(`select id, coalesce(reference, title) as name from property_units where id = any($1::uuid[])`, shown.map((r) => r.unit_id));
    const last = shown.at(-1);
    return {
      acts: shown.map((r): StaffAct => ({
        id: r.ref,
        at: r.at.toISOString(),
        kind: r.kind,
        channel: r.channel,
        person: r.who ? { id: r.who, name: r.full_name ?? "", left: r.is_active === false } : null,
        businessSlug: r.slug,
        what: r.what,
        detail: r.kind === "reply" ? said.get(r.ref)?.body ?? null : r.detail,
        contact: contacts.get(about(r) ?? "")?.name ?? null,
        conversationId: r.conversation_id,
        unitId: r.unit_id,
        unit: units.get(r.unit_id ?? "")?.name ?? null,
        n: r.n,
        old: said.get(r.ref)?.old ?? false,
      })),
      next: rows.length > limit && last ? `${last.place}|${last.ref}` : null,
    };
  });
}

/** One connected account and what went through it. No key is read here. */
export interface AccountRow {
  id: string;
  organizationId: string;
  provider: string;
  externalId: string;
  name: string | null;
  employeeId: string | null;
  fullName: string | null;
  slug: string;
  businessName: string;
  connectedAt: Date;
  lastSyncedAt: Date | null;
  lastError: string | null;
  hasKey: boolean;
  brought: { messages: number; oldest: string | null; done: boolean } | null;
  lastIn: Date | null;
  lastOut: Date | null;
  inWeek: number;
  outWeek: number;
  oldest: Date | null;
}

/**
 * Every account of the people who work here now, and the business's own, each
 * with the last message in and out and the oldest one in Nexus. A chat is its
 * account's: the number it is on, the mailbox of whoever holds it, the Page.
 */
export function staffAccountRows(organizationId: string | null): Promise<{ accounts: AccountRow[]; without: Array<{ id: string; name: string; businessSlug: string }> }> {
  return withAllTenants(ACROSS, async () => {
    const { rows: accounts } = await getPool().query<AccountRow>(
      `select s.id, s.organization_id as "organizationId", s.provider, s.external_id as "externalId",
              case when s.provider = 'whatsapp' then coalesce(e.whatsapp_number, s.display_name) else s.display_name end as name,
              s.employee_id as "employeeId", e.full_name as "fullName", o.slug, o.name as "businessName",
              s.connected_at as "connectedAt", s.last_synced_at as "lastSyncedAt", s.last_error as "lastError",
              s.access_token_enc is not null as "hasKey",
              case when s.history ? 'brought' then (s.history -> 'brought') || jsonb_build_object('done', coalesce(s.history -> 'done', 'false')) end as brought,
              t.last_in as "lastIn", t.last_out as "lastOut", t.in_week as "inWeek", t.out_week as "outWeek", t.oldest
         from social_connections s
         join organizations o on o.id = s.organization_id
         left join employees e on e.id = s.employee_id
         left join lateral (
           select max(m.created_at) filter (where m.direction = 'inbound') as last_in,
                  max(m.created_at) filter (where m.direction = 'outbound' and m.sender_type = 'human_agent') as last_out,
                  count(*) filter (where m.direction = 'inbound' and m.created_at > now() - interval '7 days')::int as in_week,
                  count(*) filter (where m.direction = 'outbound' and m.sender_type = 'human_agent' and m.created_at > now() - interval '7 days')::int as out_week,
                  min(m.created_at) as oldest
             from conversations c join messages m on m.conversation_id = c.id
            where case
                    when s.provider = 'whatsapp' then c.phone_number_id = s.external_id
                    when s.provider in ('facebook', 'instagram') then c.organization_id = s.organization_id and c.channel = s.provider
                    when s.provider in ('gmail', 'imap') then c.organization_id = s.organization_id and c.channel = 'email' and (s.employee_id is null or c.employee_id = s.employee_id)
                    else false
                  end
         ) t on true
        where ${REAL} and (s.employee_id is null or e.is_active) and ($1::uuid is null or s.organization_id = $1)
        order by o.name, e.full_name nulls last, s.provider`,
      [organizationId]
    );
    const { rows: without } = await getPool().query<{ id: string; name: string; businessSlug: string }>(
      `select e.id, e.full_name as name, o.slug as "businessSlug"
         from employees e join organizations o on o.id = e.organization_id
        where e.is_active and ${REAL} and e.whatsapp_phone_number_id is null and ($1::uuid is null or e.organization_id = $1)
          and not exists (select 1 from social_connections s where s.employee_id = e.id)
        order by o.name, e.full_name`,
      [organizationId]
    );
    return { accounts, without };
  });
}
