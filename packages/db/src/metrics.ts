import { getPool } from "./client.js";
import type { ConversationMetricInput, OverviewMetrics, SenderType } from "@nexus/shared";
import { NON_PATTERN_INTENTS } from "@nexus/shared";
import { zeroFillDays } from "./days.js";

/**
 * Records one analytics row per handled inbound message: token spend,
 * who resolved it, the classified intent, and time-to-first-response.
 * This is the only writer of conversation_metrics — callers treat a failure
 * here as non-fatal (analytics must never take down the reply pipeline).
 */
export async function recordConversationMetric(input: ConversationMetricInput): Promise<void> {
  await getPool().query(
    `insert into conversation_metrics
       (organization_id, conversation_id, intent, resolved_by,
        input_tokens, output_tokens, first_response_ms, resolution_ms, procedure_id,
        retrieval_outcome, reply_outcome)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      input.organizationId,
      input.conversationId,
      input.intent ?? null,
      input.resolvedBy,
      input.inputTokens,
      input.outputTokens,
      input.firstResponseMs ?? null,
      input.resolutionMs ?? null,
      input.procedureId ?? null,
      input.retrievalOutcome ?? null,
      input.replyOutcome ?? null,
    ]
  );
}

/**
 * Real aggregate snapshot for the command-deck overview. All counts are live;
 * `hasData` is false on a fresh system with no traffic yet, letting the UI
 * fall back to illustrative sample figures until real conversations arrive.
 */
export async function getOverviewMetrics(): Promise<OverviewMetrics> {
  const pool = getPool();
  const [conv, msgs, res, tok, gov, intents, tenants, feed, any, daily, yesterday] = await Promise.all([
    pool.query<{ n: string }>(`select count(*)::text n from conversations where status in ('open','pending')`),
    // Since Dubai midnight: `current_date` is the database's UTC day, which
    // restarted the count at 04:00 Dubai (audit 19 Dec 2026).
    pool.query<{ n: string }>(
      `select count(*)::text n from messages where created_at >= (date_trunc('day', now() at time zone 'Asia/Dubai') at time zone 'Asia/Dubai')`
    ),
    pool.query<{ ai: string; total: string; avgms: string | null }>(
      `select count(*) filter (where resolved_by = 'ai_agent')::text ai,
              count(*)::text total,
              avg(first_response_ms)::int::text avgms
       from conversation_metrics
       where recorded_at >= now() - interval '7 days'`
    ),
    pool.query<{ t: string }>(
      `select coalesce(sum(input_tokens + output_tokens), 0)::text t
       from conversation_metrics where recorded_at >= now() - interval '7 days'`
    ),
    pool.query<{ n: string }>(
      `select count(*)::text n from ai_message_evaluations
       where evaluated_at >= now() - interval '24 hours' and (pii_flagged or hallucination_risk = 'high')`
    ),
    // "What are customers asking about" — so the same exclusion as the F5
    // rollup and the escalation hotspots. unknown is not a subject and
    // inbound_pitch is not a customer; together they are the majority of
    // traffic, and unfiltered they would fill most of a six-slot chart with
    // neither. How much traffic they account for is a real number, but it is a
    // coverage number and it is reported as one — see getIntentCoverage.
    pool.query<{ intent: string | null; c: string }>(
      `select intent, count(*)::text c from conversation_metrics
       where recorded_at >= now() - interval '7 days' and intent is not null
         and intent <> all($1::text[])
       group by intent order by count(*) desc limit 6`,
      [NON_PATTERN_INTENTS]
    ),
    pool.query<{ slug: string; name: string; mc: string; oc: string }>(
      `select o.slug, o.name,
         (select count(*) from messages m where m.organization_id = o.id and m.created_at >= now() - interval '7 days')::text mc,
         (select count(*) from conversations c where c.organization_id = o.id and c.status in ('open','pending'))::text oc
       from organizations o order by o.created_at asc`
    ),
    pool.query<{ org: string; sender_type: SenderType; body: string; created_at: string }>(
      `select o.name org, m.sender_type, m.body, m.created_at
       from messages m join organizations o on o.id = m.organization_id
       where m.direction = 'outbound' and m.body is not null
       order by m.created_at desc limit 5`
    ),
    pool.query<{ n: string }>(`select (select count(*) from messages)::text n`),
    // Conversations per day for the front page's chart (2 Nov 2026): the
    // nightly rollup, summed across businesses, for the last 14 complete days.
    // Today is left out: it is not over, and a half day drawn as a whole one
    // would look like a collapse.
    pool.query<{ day: string; c: string }>(
      `select day::text as day, sum(conversations)::text c
         from agent_quality_daily
        where day >= current_date - 14 and day < current_date
        group by day order by day`
    ),
    pool.query<{ d: string }>(`select (current_date - 1)::text d`),
  ]);

  const total = Number(res.rows[0]?.total ?? 0);
  const ai = Number(res.rows[0]?.ai ?? 0);
  return {
    hasData: Number(any.rows[0]?.n ?? 0) > 0,
    activeConversations: Number(conv.rows[0]?.n ?? 0),
    messagesToday: Number(msgs.rows[0]?.n ?? 0),
    aiResolutionPct: total > 0 ? Math.round((ai / total) * 100) : null,
    avgFirstResponseMs: res.rows[0]?.avgms ? Number(res.rows[0].avgms) : null,
    governanceHolds: Number(gov.rows[0]?.n ?? 0),
    tokensUsed: Number(tok.rows[0]?.t ?? 0),
    intents: intents.rows.map((r) => ({ intent: r.intent ?? "unknown", count: Number(r.c) })),
    tenants: tenants.rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      messageCount: Number(r.mc),
      openConversations: Number(r.oc),
    })),
    feed: feed.rows.map((r) => ({
      org: r.org,
      senderType: r.sender_type,
      body: r.body,
      createdAt: r.created_at,
    })),
    conversationsByDay: zeroFillDays(
      daily.rows.map((r) => ({ day: r.day, conversations: Number(r.c) })),
      yesterday.rows[0]?.d ?? new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
      14
    ),
  };
}

/**
 * Has anything been recorded for this conversation since a given moment?
 *
 * "Accounted for" rather than "replied to", deliberately. Since migration 049
 * every path through the processor writes a metric row — including the
 * deliberate silences, where a person holds the conversation and the agent
 * correctly says nothing. Asking whether a REPLY went out would re-answer those.
 *
 * Used on the webhook-replay path to tell two situations apart that used to be
 * one: Meta redelivering a message already handled, and a retry of a job that
 * died before it handled anything. The first must return; the second must not.
 *
 * The metric rows carry the NUMBER OWNER's organization_id — every
 * recordConversationMetric call in the processor passes `organization.id` — and
 * this is called from inside that same owner's transaction, so it needs no
 * widening. Said out loud because a plain read on this path is how eleven other
 * defects started.
 */
export async function wasAccountedFor(conversationId: string, since: string): Promise<boolean> {
  const { rows } = await getPool().query<{ ok: boolean }>(
    `select true as ok from conversation_metrics
      where conversation_id = $1 and recorded_at >= $2::timestamptz
      limit 1`,
    [conversationId, since]
  );
  return rows.length > 0;
}
