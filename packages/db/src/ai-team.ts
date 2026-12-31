import {
  AI_HELPERS,
  AI_TEAM_DAYS,
  JUDGE_UNAVAILABLE,
  businessDay,
  checkProblem,
  type AiAgentKey,
  type AiHelper,
  BAYUT_ACCOUNT_OFF,
  type AiTeamBayutKey,
  type AiTeamBeat,
  type AiTeamCheck,
  type AiTeamCounts,
  type AiTeamMoment,
  type AiTeamWork,
  type HqCheckState,
  type ScheduledJob,
} from "@nexus/shared";
import { acrossEveryBusiness, getPool, isolated, withAllTenants, withServingTenant, withTenant } from "./client.js";
import { listJobHeartbeats } from "./heartbeats.js";
import { latestHqChecks } from "./hq.js";

/**
 * THE AI TEAM'S FIGURES (24 Dec 2026), for one business: what each of its AI
 * agents recorded doing. Counts and codes only; the states and the words are
 * made in @nexus/shared ai-team.ts, and no customer's name, message or alert
 * title is read at all.
 *
 * WHOSE WORK IT IS. On a shared WhatsApp number a chat is stored under the
 * number's owner and belongs to the business it was routed to
 * (serving_organization_id). Row level security already lets a business read the
 * messages and scores it served. It does not for reply checks, alerts and chat
 * hand-outs, so those are read across businesses, in that one read, and each
 * names the business it wants. Nothing else here is.
 *
 * Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md
 */

const DAY_MS = 24 * 3600e3;
const LATEST = 8;

/** A document the reader filed itself: staff who swap in a better scan are named on theirs. What became of it later does not undo the work. */
const FILED_BY_AI = `organization_id = $1 and label is not null and client_file_id is not null and uploaded_by_employee_id is null and uploaded_by_admin_id is null`;
/** Enquiries the sync brought in, by its own form's code: a form somebody named "Bayut" is not its work, and nor are the past ones. */
const FROM_BAYUT = `captured_leads l join lead_forms f on f.id = l.form_id where l.organization_id = $1 and f.code = 'bayut' and not l.from_history`;
/** A reply the safety checker really read ($2 is its "my model was away" note). */
const READ_BY_JUDGE = `coalesce(m.serving_organization_id, m.organization_id) = $1 and e.hallucination_risk is not null and strpos(coalesce(e.notes, ''), $2) = 0`;

/** Every piece of work, as (agent, at): what this business may read as itself. $1 is the business. */
const OWN_WORK = `
  select 'chat' as agent, m.created_at as at from messages m
   where coalesce(m.serving_organization_id, m.organization_id) = $1
     and m.sender_type = 'ai_agent' and m.direction = 'outbound'
     -- The desk manager's messages are stored alike, with no sender: not chat replies.
     and m.sender_id is not null
  union all select 'memory', updated_at from contact_memory where organization_id = $1
  -- 'employee_direct' is a lead a member of staff typed in, not one the scorer marked.
  union all select 'scorer', created_at from lead_assessments where serving_organization_id = $1 and source = 'inbound'
  -- 'failed' is the model giving no answer, or the write not going through: tried, not done.
  union all select 'desk', at from ai_desk_actions where organization_id = $1 and result <> 'failed'
  union all select 'reader', created_at from customer_documents where ${FILED_BY_AI}
  union all select 'followups', created_at from desk_followups where organization_id = $1
  union all select 'bayut', l.created_at from ${FROM_BAYUT}
  union all select 'knowledge', last_checked_at from knowledge_sources where organization_id = $1 and last_checked_at is not null
  union all select 'learning', created_at from procedures where organization_id = $1 and source = 'inferred'
  union all select 'guard', ran_at from hq_checks where organization_id = $1 and ok is not null
  union all select 'forecaster', made_at from forecasts where organization_id = $1`;

/** The same, for rows kept under the number's owner. $2 is JUDGE_UNAVAILABLE. */
const SERVED_WORK = `
  select 'judge' as agent, e.evaluated_at as at from ai_message_evaluations e
    join messages m on m.id = e.message_id
   where ${READ_BY_JUDGE}
  union all select 'watchtower', f.first_seen_at from operator_findings f
             where coalesce(f.serving_organization_id, f.organization_id) = $1
  union all select 'assigner', v.created_at from conversation_events v
              join conversations c on c.id = v.conversation_id
             where v.kind = 'assigned' and v.actor = 'auto-assign'
               and coalesce(c.routed_organization_id, c.organization_id) = $1`;

const perDay = (work: string) => `
  select agent, to_char(at at time zone 'Asia/Dubai', 'YYYY-MM-DD') as day, count(*)::int as n, max(at) as last
    from (${work}) w group by 1, 2`;

const COUNTED: AiAgentKey[] = [
  "chat", "judge", "memory", "scorer", "assigner", "desk", "reader", "followups", "bayut",
  "knowledge", "learning", "watchtower", "guard", "forecaster",
];

type DayRow = { agent: string; day: string; n: number; last: string };
type LatestRow = { agent: string; at: string; code: string; detail: string | null };
const iso = (v: unknown): string => new Date(v as string).toISOString();

/** The first of the thirty Dubai days that every "30 days" on the page covers. */
const firstDay = (now: Date): string => businessDay(now.getTime() - (AI_TEAM_DAYS - 1) * DAY_MS, "Asia/Dubai");

/** A website check as the page tells it: passed only when Business HQ has no warning about it. */
function websiteCheck(row: HqCheckState & { kind: string }, now: Date): AiTeamCheck {
  const data = (row.data ?? {}) as Record<string, unknown>;
  const problem = checkProblem(row.kind as Parameters<typeof checkProblem>[0], row, now);
  const until = data.validTo ?? data.expiresAt;
  return {
    kind: row.kind,
    ok: row.ok === null ? null : row.ok && problem === null,
    ranAt: row.ranAt,
    ms: typeof data.ms === "number" ? data.ms : null,
    until: typeof until === "string" ? until : null,
    score: typeof data.mobile === "number" ? data.mobile : null,
    problem,
  };
}

/** Rows of (agent, day, n) as each agent's thirty-day and all-time work. */
function gather(rows: DayRow[], keys: readonly AiAgentKey[], now: Date): Partial<Record<AiAgentKey, AiTeamWork>> {
  const first = firstDay(now);
  const out: Partial<Record<AiAgentKey, AiTeamWork>> = {};
  for (const key of keys) out[key] = { recent: 0, all: 0, lastAt: null, byDay: {} };
  for (const r of rows) {
    const w = out[r.agent as AiAgentKey];
    if (!w) continue;
    w.all += r.n;
    if (r.day >= first) {
      w.recent += r.n;
      w.byDay[r.day] = r.n;
    }
    const at = iso(r.last);
    if (!w.lastAt || at > w.lastAt) w.lastAt = at;
  }
  return out;
}

/** The newest few of each agent's pieces of work, as codes. */
const OWN_LATEST = `
  (select 'chat' as agent, m.created_at as at, 'reply' as code, null::text as detail from messages m
    where coalesce(m.serving_organization_id, m.organization_id) = $1 and m.sender_type = 'ai_agent'
      and m.direction = 'outbound' and m.sender_id is not null order by m.created_at desc limit ${LATEST})
  union all (select 'memory', updated_at, 'note', null from contact_memory where organization_id = $1 order by updated_at desc limit ${LATEST})
  union all (select 'scorer', created_at, priority, category from lead_assessments
              where serving_organization_id = $1 and source = 'inbound' order by created_at desc limit ${LATEST})
  -- A quote the send rules held back is saved as done, with "sent": false.
  union all (select 'desk', at, case when input->>'noAnswer' = 'true' then 'unreached'
                                     when result = 'done' and input->>'sent' = 'false' then 'held' else result end, action
               from ai_desk_actions where organization_id = $1 order by at desc limit ${LATEST})
  union all (select 'reader', created_at, 'label', label from customer_documents where ${FILED_BY_AI} order by created_at desc limit ${LATEST})
  union all (select 'followups', created_at, kind, null from desk_followups where organization_id = $1 order by created_at desc limit ${LATEST})
  union all (select 'bayut', l.created_at, 'enquiry', null from ${FROM_BAYUT} order by l.created_at desc limit ${LATEST})
  union all (select 'knowledge', max(last_checked_at), 'read', count(*)::text from knowledge_sources
              where organization_id = $1 and last_checked_at is not null group by date_trunc('hour', last_checked_at) order by 2 desc limit ${LATEST})
  union all (select 'learning', created_at, 'rule', null from procedures where organization_id = $1 and source = 'inferred' order by created_at desc limit ${LATEST})
  union all (select 'forecaster', max(made_at), 'run', count(*)::text from forecasts
              where organization_id = $1 group by date_trunc('hour', made_at) order by 2 desc limit ${LATEST})`;

const SERVED_LATEST = `
  (select 'judge' as agent, e.evaluated_at as at, e.hallucination_risk as code, null::text as detail
     from ai_message_evaluations e join messages m on m.id = e.message_id
    where ${READ_BY_JUDGE} order by e.evaluated_at desc limit ${LATEST})
  union all (select 'watchtower', f.first_seen_at, 'found', f.operator from operator_findings f
              where coalesce(f.serving_organization_id, f.organization_id) = $1 order by f.first_seen_at desc limit ${LATEST})
  union all (select 'watchtower', f.resolved_at, 'solved', f.operator from operator_findings f
              where coalesce(f.serving_organization_id, f.organization_id) = $1 and f.resolved_at is not null order by f.resolved_at desc limit ${LATEST})
  union all (select 'assigner', v.created_at, 'given', null from conversation_events v join conversations c on c.id = v.conversation_id
              where v.kind = 'assigned' and v.actor = 'auto-assign' and coalesce(c.routed_organization_id, c.organization_id) = $1
              order by v.created_at desc limit ${LATEST})`;

/**
 * The helpers' uses; null before migration 141 is applied. Code reaches the
 * server before its migration when a deploy is interrupted, and this page must
 * then say "not counted", never "none".
 */
async function helperWork(organizationId: string, now: Date): Promise<{ work: Partial<Record<AiAgentKey, AiTeamWork | null>>; latest: Partial<Record<AiAgentKey, AiTeamMoment[]>> }> {
  try {
    return await isolated(async () => {
      const uses = `select helper as agent, at from ai_helper_uses where organization_id = $1`;
      const days = await getPool().query<DayRow>(perDay(uses), [organizationId]);
      const last = await getPool().query<{ agent: string; at: string }>(
        `select agent, at from (select helper as agent, at, row_number() over (partition by helper order by at desc) as r
                                  from ai_helper_uses where organization_id = $1) u where r <= ${LATEST}`,
        [organizationId]
      );
      const latest: Partial<Record<AiAgentKey, AiTeamMoment[]>> = {};
      for (const r of last.rows) (latest[r.agent as AiAgentKey] ??= []).push({ at: iso(r.at), code: "used" });
      return { work: gather(days.rows, AI_HELPERS, now), latest };
    });
  } catch (err) {
    if ((err as { code?: string }).code !== "42P01") throw err; // undefined_table
    return { work: Object.fromEntries(AI_HELPERS.map((h) => [h, null])), latest: {} };
  }
}

/** The website guard's newest runs, each as "passed of made" by the checks' own rule, on the day it was made. */
async function guardRuns(organizationId: string, now: Date): Promise<LatestRow[]> {
  const { rows } = await getPool().query<{ kind: string; ran_at: string; ok: boolean | null; data: unknown; error: string | null }>(
    `select kind, ran_at, ok, data, error from hq_checks where organization_id = $1 and ran_at >= $2 order by ran_at desc`,
    [organizationId, new Date(now.getTime() - (LATEST + 1) * DAY_MS).toISOString()]
  );
  const runs = new Map<string, AiTeamCheck[]>();
  for (const r of rows) {
    const check = websiteCheck({ kind: r.kind, ok: r.ok, data: r.data, error: r.error, ranAt: iso(r.ran_at) }, new Date(r.ran_at));
    const hour = check.ranAt.slice(0, 13);
    runs.set(hour, [...(runs.get(hour) ?? []), check]);
  }
  return [...runs.values()]
    .slice(0, LATEST)
    .map((run) => ({ agent: "guard", at: run[0]!.ranAt, code: "morning", detail: `${run.filter((c) => c.ok).length} of ${run.length}` }));
}

/** One business's AI agents, as figures; null when there is no such business. */
export async function aiTeamCounts(organizationId: string, now: Date = new Date()): Promise<AiTeamCounts | null> {
  return withTenant(organizationId, async () => {
    const db = getPool();
    const org = (
      await db.query(
        `select o.slug, o.name, o.ai_desk_manager, o.auto_assign, a.is_active as chat_on, a.model as chat_model
           from organizations o left join agent_configs a on a.organization_id = o.id
          where o.id = $1 order by a.is_active desc nulls last limit 1`,
        [organizationId]
      )
    ).rows[0];
    if (!org) return null;

    const own = await db.query<DayRow>(perDay(OWN_WORK), [organizationId]);
    const ownLatest = await db.query<LatestRow>(OWN_LATEST, [organizationId]);
    const guard = await guardRuns(organizationId, now);
    const small = (
      await db.query(
        `select (select count(*)::int from client_files where organization_id = $1 and closed_at is null) as open_files,
                (select count(*)::int from ai_desk_actions where organization_id = $1 and result = 'handed' and resolved_at is null) as handed,
                (select count(*)::int from contact_memory where organization_id = $1 and expires_at > now()) as notes,
                (select count(*)::int from procedures where organization_id = $1 and is_active) as rules_on,
                (select count(*)::int from procedures where organization_id = $1 and dismissed_at is null
                    and (proposed_steps is not null or (not is_active and source = 'inferred'))) as rules_waiting,
                (select count(*)::int from knowledge_sources where organization_id = $1) as pages,
                (select count(*)::int from knowledge_sources where organization_id = $1 and status = 'failed') as failing,
                (select count(*)::int from knowledge_chunks where organization_id = $1) as passages,
                (select max(last_checked_at) from knowledge_sources where organization_id = $1) as checked_at,
                (select count(*)::int from forecasts where organization_id = $1 and metric = 'conversations' and actual is not null) as scored,
                (select count(*)::int from forecasts where organization_id = $1 and metric = 'conversations'
                    and actual between interval_low and interval_high) as in_range`,
        [organizationId]
      )
    ).rows[0];
    const since = new Date(`${firstDay(now)}T00:00:00+04:00`).toISOString(); // Dubai has no summer time
    const priorities = { urgent: 0, high: 0, normal: 0, low: 0 };
    for (const r of (
      await db.query<{ priority: keyof typeof priorities; n: number }>(
        `select priority, count(*)::int as n from lead_assessments
          where serving_organization_id = $1 and source = 'inbound' and created_at >= $2 group by 1`,
        [organizationId, since]
      )
    ).rows) priorities[r.priority] = r.n;
    const next = (
      await db.query<NonNullable<AiTeamCounts["forecast"]["next"]>>(
        `select to_char(target_day, 'YYYY-MM-DD') as day, predicted::float8 as predicted, interval_low::float8 as low, interval_high::float8 as high
           from forecasts where organization_id = $1 and metric = 'conversations' and actual is null
            and target_day > ($2::timestamptz at time zone 'Asia/Dubai')::date
          order by target_day, horizon_days limit 1`,
        [organizationId, now.toISOString()]
      )
    ).rows[0];
    const portals = (
      await db.query<{ portal: string; live: number; refused: number }>(
        `select portal, count(*) filter (where remote_state = 'live')::int as live, count(*) filter (where remote_state = 'refused')::int as refused
           from unit_portals where organization_id = $1 and portal in ('bayut', 'dubizzle') group by 1 order by 1`,
        [organizationId]
      )
    ).rows;
    // What is said about the key, never the key, nor Bayut's words about it.
    const bayutKey = (
      await db.query<{ key: AiTeamBayutKey }>(
        `select case when bayut_token_sealed is null then 'none'
                     when bayut_check_error like 'Could not reach Bayut%' then 'unreachable'
                     when bayut_check_error like $2 || '%' then 'account-off'
                     when bayut_check_error is not null then 'refused'
                     when bayut_checked_at is null or bayut_agency_id is null then 'unchecked'
                     else 'working' end as key
           from portal_settings where organization_id = $1`,
        [organizationId, BAYUT_ACCOUNT_OFF]
      )
    ).rows[0]?.key ?? "none";

    // Rows kept under the shared number's owner, and who holds a number: each
    // question names this business, and the view is one business's again after.
    const served = await acrossEveryBusiness("AI team page: work this business was served, and whether its number reaches the AI", async () => {
      const days = await db.query<DayRow>(perDay(SERVED_WORK), [organizationId, JUDGE_UNAVAILABLE]);
      const latest = await db.query<LatestRow>(SERVED_LATEST, [organizationId, JUDGE_UNAVAILABLE]);
      const judged = (
        await db.query<AiTeamCounts["judged"]>(
          `select count(*) filter (where risk = 'low')::int as low, count(*) filter (where risk = 'medium')::int as medium,
                  count(*) filter (where risk = 'high')::int as high, count(*) filter (where pii_flagged)::int as personal,
                  count(*) filter (where missed and evaluated_at >= $3)::int as missed
             from (select case when strpos(coalesce(e.notes, ''), $2) = 0 then e.hallucination_risk end as risk,
                          strpos(coalesce(e.notes, ''), $2) > 0 as missed, e.pii_flagged, e.evaluated_at
                     from ai_message_evaluations e join messages m on m.id = e.message_id
                    where coalesce(m.serving_organization_id, m.organization_id) = $1 and e.hallucination_risk is not null) j`,
          [organizationId, JUDGE_UNAVAILABLE, new Date(now.getTime() - DAY_MS).toISOString()]
        )
      ).rows[0]!;
      const alerts = (
        await db.query<{ kind: string; open: number; urgent: number; solved: number }>(
          `select f.operator as kind, count(*) filter (where f.resolved_at is null and f.dismissed_at is null)::int as open,
                  count(*) filter (where f.resolved_at is null and f.dismissed_at is null and f.severity = 'urgent')::int as urgent,
                  count(*) filter (where f.resolved_at >= $2)::int as solved
             from operator_findings f where coalesce(f.serving_organization_id, f.organization_id) = $1 group by 1`,
          [organizationId, since]
        )
      ).rows;
      const line = (
        await db.query<{ live: boolean }>(
          `select exists (
             select 1 from organizations o
              where o.id = $1 and o.is_active and ((o.ai_phone_number_id is not null and not o.ai_paused) or (
                coalesce(o.whatsapp_phone_number_id, '') <> ''
                and not exists (select 1 from retired_whatsapp_numbers r where r.phone_number_id = o.whatsapp_phone_number_id)
                and not exists (select 1 from employees e where e.whatsapp_phone_number_id = o.whatsapp_phone_number_id and e.is_active)))
           ) as live`,
          [organizationId]
        )
      ).rows[0]!.live;
      return { days: days.rows, latest: latest.rows, judged, alerts, line };
    });

    const helpers = await helperWork(organizationId, now);
    const latest: Partial<Record<AiAgentKey, AiTeamMoment[]>> = { ...helpers.latest };
    for (const r of [...ownLatest.rows, ...guard, ...served.latest]) {
      (latest[r.agent as AiAgentKey] ??= []).push({ at: iso(r.at), code: r.code, detail: r.detail });
    }
    for (const list of Object.values(latest)) list.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).splice(LATEST);

    const beats: Partial<Record<ScheduledJob, AiTeamBeat>> = {};
    for (const b of await listJobHeartbeats()) {
      beats[b.job as ScheduledJob] = { lastFinishedAt: b.lastFinishedAt ? iso(b.lastFinishedAt) : null, lastErrorAt: b.lastErrorAt ? iso(b.lastErrorAt) : null };
    }
    const checks = Object.values(await latestHqChecks(organizationId)).map((c) => websiteCheck(c!, now));
    const open = served.alerts.filter((a) => a.open > 0).sort((a, b) => b.open - a.open || a.kind.localeCompare(b.kind));

    return {
      slug: org.slug,
      name: org.name,
      now: now.toISOString(),
      line: served.line,
      chatOn: org.chat_on === true,
      chatModel: org.chat_model ?? null,
      deskMode: org.ai_desk_manager === "act" || org.ai_desk_manager === "watch" ? org.ai_desk_manager : "off",
      openFiles: small.open_files,
      handed: small.handed,
      autoAssign: org.auto_assign === true,
      work: { ...gather([...own.rows, ...served.days], COUNTED, now), ...helpers.work },
      latest,
      beats,
      judged: served.judged,
      notes: small.notes,
      rules: { on: small.rules_on, waiting: small.rules_waiting },
      knowledge: { pages: small.pages, passages: small.passages, failing: small.failing, lastCheckedAt: small.checked_at ? iso(small.checked_at) : null },
      priorities,
      alerts: {
        open: open.reduce((n, a) => n + a.open, 0),
        urgent: open.reduce((n, a) => n + a.urgent, 0),
        solved: served.alerts.reduce((n, a) => n + a.solved, 0),
        kinds: open.map((a) => ({ kind: a.kind, n: a.open })),
      },
      checks,
      forecast: { next: next ?? null, scored: small.scored, inRange: small.in_range },
      portals,
      bayutKey,
    };
  });
}

/**
 * Adds one use. Somebody is waiting for their answer behind it, so it gives up
 * after a second (a table held by a deploy's migration, say); the limit is this
 * one statement's, and a failure's rollback takes it back too.
 */
async function addUse(insert: string, values: unknown[]): Promise<void> {
  const db = getPool();
  await db.query("set local statement_timeout = '1s'");
  await db.query(insert, values);
  await db.query("set local statement_timeout to default");
}

/** One use of a staff helper: the business, which helper, now. Not who, not what they asked. */
export async function recordHelperUse(organizationId: string, helper: AiHelper): Promise<void> {
  await isolated(() =>
    withServingTenant(organizationId, () => addUse(`insert into ai_helper_uses (organization_id, helper) values ($1, $2)`, [organizationId, helper]))
  );
}

/** One use of the reply helper inside a chat: it is the business the chat belongs to, not the owner of a shared number. */
export async function recordHelpInChat(conversationId: string): Promise<void> {
  await isolated(() =>
    withAllTenants("AI team page: which business a helped chat belongs to", () =>
      addUse(
        `insert into ai_helper_uses (organization_id, helper)
         select coalesce(routed_organization_id, organization_id), 'replies' from conversations where id = $1`,
        [conversationId]
      )
    )
  );
}
