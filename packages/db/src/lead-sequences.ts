import { LEAD_FINISHED, type LeadSequenceFields, type SequenceSource, type SequenceStep } from "@nexus/shared";
import { acrossEveryBusiness, getPool, withTenant } from "./client.js";
import { contactServedBy } from "./contacts.js";

/**
 * REM's email follow-up sequences (16 Dec 2026, migration 129). An admin keeps
 * a business's sequences; the hourly job asks which leads still have a step
 * to go, claims a step before sending it (so it can never go twice) and
 * records how it went.
 */
export type LeadSequence = LeadSequenceFields & { id: string; activeSince: string | null; sent: number; failed: number };

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : null);
/** Bayut, dubizzle and Property Finder leads are the portals' (as the Leads page counts them); the rest came from forms. */
const PORTAL = `l.source ~* '(bayut|dubizzle|property ?finder)'`;
const FINISHED = [...LEAD_FINISHED];

const toSequence = (r: Record<string, unknown>): LeadSequence => ({
  id: String(r.id),
  name: String(r.name),
  source: r.source as SequenceSource,
  active: r.active === true,
  stopWhenContacted: r.stop_when_contacted !== false,
  steps: r.steps as SequenceStep[],
  activeSince: iso(r.active_since),
  sent: Number(r.sent ?? 0),
  failed: Number(r.failed ?? 0),
});

export async function listSequences(organizationId: string): Promise<LeadSequence[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select s.*,
              (select count(*) from lead_sequence_sends x where x.sequence_id = s.id and x.sent_at is not null) as sent,
              (select count(*) from lead_sequence_sends x where x.sequence_id = s.id and x.error is not null) as failed
         from lead_email_sequences s
        where s.organization_id = $1
        order by s.created_at`,
      [organizationId]
    );
    return rows.map(toSequence);
  });
}

/**
 * Adds (id null) or changes a sequence. Switching it on starts the clock: only
 * leads from then on get it. Once it has sent, its emails can be reworded and
 * re-timed but not added or removed ("steps_locked"): sends are kept by
 * position, so a new email in the middle would resend an old one.
 */
export async function saveSequence(organizationId: string, id: string | null, fields: LeadSequenceFields): Promise<LeadSequence | null | "steps_locked"> {
  return withTenant(organizationId, async () => {
    const steps = JSON.stringify(fields.steps);
    const { rows } = id
      ? await getPool().query(
          `update lead_email_sequences s
              set name = $3, source = $4, steps = $5::jsonb, updated_at = now(),
                  active_since = case when $6 and not s.active then now() else s.active_since end,
                  active = $6, stop_when_contacted = $7
            where s.organization_id = $1 and s.id = $2
              and (jsonb_array_length(s.steps) = jsonb_array_length($5::jsonb)
                   or not exists (select 1 from lead_sequence_sends x where x.sequence_id = s.id))
          returning *`,
          [organizationId, id, fields.name, fields.source, steps, fields.active, fields.stopWhenContacted !== false]
        )
      : await getPool().query(
          `insert into lead_email_sequences (organization_id, name, source, steps, active, active_since, stop_when_contacted)
           values ($1, $2, $3, $4::jsonb, $5, case when $5 then now() end, $6)
           returning *`,
          [organizationId, fields.name, fields.source, steps, fields.active, fields.stopWhenContacted !== false]
        );
    if (rows[0]) return toSequence(rows[0]);
    if (!id) return null;
    const there = await getPool().query(`select 1 from lead_email_sequences where organization_id = $1 and id = $2`, [organizationId, id]);
    return (there.rowCount ?? 0) > 0 ? "steps_locked" : null;
  });
}

export async function deleteSequence(organizationId: string, id: string): Promise<boolean> {
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(`delete from lead_email_sequences where organization_id = $1 and id = $2`, [organizationId, id]);
    return (rowCount ?? 0) > 0;
  });
}

export type SequenceWork = {
  organizationId: string;
  business: string;
  sequenceId: string;
  steps: SequenceStep[];
  leadId: string;
  leadName: string | null;
  email: string;
  createdAt: string;
  agentId: string | null;
  agentName: string | null;
  listing: string | null;
  unsubscribeToken: string;
  sentSteps: number[];
};

/**
 * The leads with a follow-up due now, across businesses, the longest-waiting
 * first (launch review, 16 Dec 2026). A lead qualifies under an active
 * sequence it came in after, with an email, not unsubscribed, not finished,
 * from the sequence's source - and, when the sequence says so, not yet
 * contacted. Each lead follows one sequence (the one it has started, else the
 * one for its source, else the one for everyone); each person one lead (their
 * first enquiry), and never again once another of their enquiries has had a
 * follow-up from the business. Only due steps come back, so leads further on
 * in their sequence never crowd out a new lead's first email.
 */
export async function sequenceWork(limit = 500): Promise<SequenceWork[]> {
  return acrossEveryBusiness("email sequences: which leads have a follow-up due", async () => {
    const { rows } = await getPool().query(
      `with eligible as (
         select distinct on (l.id)
                s.organization_id, o.name as business, s.id as sequence_id, s.steps,
                l.id as lead_id, l.name as lead_name, l.email, l.created_at, l.assigned_employee_id, l.unit_id,
                l.unsubscribe_token,
                (select count(*) from lead_sequence_sends x where x.sequence_id = s.id and x.lead_id = l.id)::int as sent_count
           from lead_email_sequences s
           join organizations o on o.id = s.organization_id and o.is_active
           join captured_leads l on l.organization_id = s.organization_id
          where s.active and s.active_since is not null
            and l.created_at >= s.active_since
            and not l.from_history
            and l.email is not null and l.email <> ''
            and l.email_opted_out_at is null
            -- Added by hand, or only chatted: they never sent an enquiry (26 Dec 2026).
            and not exists (select 1 from lead_forms f where f.id = l.form_id and f.code in ('hand', 'chats'))
            -- Left the business's campaign emails, or bounced: no follow-ups either (REM polish, 17 Dec 2026).
            and not exists (
              select 1 from contacts ct
               where ${contactServedBy("l.organization_id")}
                 and lower(nullif(trim(ct.attributes->>'email'), '')) = lower(trim(l.email))
                 and (ct.email_campaigns_opted_out_at is not null or ct.email_bounced_at is not null))
            and l.status <> all($2::text[])
            and (not s.stop_when_contacted or (l.status = 'uncontacted' and l.contacted_at is null))
            and (s.source = 'all' or (s.source = 'bayut' and ${PORTAL}) or (s.source = 'form' and not ${PORTAL}))
            and not exists (
              select 1 from lead_sequence_sends x join captured_leads l2 on l2.id = x.lead_id
               where x.organization_id = l.organization_id and x.lead_id <> l.id and lower(l2.email) = lower(l.email))
          order by l.id,
                   exists (select 1 from lead_sequence_sends x where x.sequence_id = s.id and x.lead_id = l.id) desc,
                   (s.source = 'all'), s.created_at
       ),
       one_per_person as (
         select distinct on (e.organization_id, lower(e.email)) e.*
           from eligible e
          order by e.organization_id, lower(e.email), e.created_at, e.lead_id
       ),
       due as (
         select p.*, p.created_at + make_interval(days => (p.steps -> p.sent_count ->> 'delayDays')::int) as due_at
           from one_per_person p
          where p.sent_count < jsonb_array_length(p.steps)
       )
       select d.*, e.full_name as agent_name, coalesce(u.title, u.reference) as listing,
              coalesce((select array_agg(x.step order by x.step) from lead_sequence_sends x
                         where x.sequence_id = d.sequence_id and x.lead_id = d.lead_id), '{}') as sent_steps
         from due d
         left join employees e on e.id = d.assigned_employee_id
         left join property_units u on u.id = d.unit_id
        where d.due_at <= now()
        order by d.due_at, d.lead_id
        limit $1`,
      [limit, FINISHED]
    );
    return rows.map((r) => ({
      organizationId: String(r.organization_id),
      business: String(r.business),
      sequenceId: String(r.sequence_id),
      steps: r.steps as SequenceStep[],
      leadId: String(r.lead_id),
      leadName: (r.lead_name as string | null) ?? null,
      email: String(r.email),
      createdAt: iso(r.created_at) as string,
      agentId: r.assigned_employee_id ? String(r.assigned_employee_id) : null,
      agentName: (r.agent_name as string | null) ?? null,
      listing: (r.listing as string | null) ?? null,
      unsubscribeToken: String(r.unsubscribe_token),
      sentSteps: (r.sent_steps as number[]).map(Number),
    }));
  });
}

/** Claims one step for one lead before it is sent. False: it was already claimed (sent, failed or in flight). */
export async function claimSequenceStep(organizationId: string, sequenceId: string, leadId: string, step: number): Promise<boolean> {
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(
      `insert into lead_sequence_sends (organization_id, sequence_id, lead_id, step) values ($1, $2, $3, $4)
       on conflict (sequence_id, lead_id, step) do nothing`,
      [organizationId, sequenceId, leadId, step]
    );
    return (rowCount ?? 0) > 0;
  });
}

/** How a claimed step went: sent (null) or the reason it failed. A failed step is not tried again. */
export async function finishSequenceStep(organizationId: string, sequenceId: string, leadId: string, step: number, error: string | null): Promise<void> {
  await withTenant(organizationId, async () => {
    await getPool().query(
      error === null
        ? `update lead_sequence_sends set sent_at = now(), error = null where sequence_id = $1 and lead_id = $2 and step = $3`
        : `update lead_sequence_sends set error = $4 where sequence_id = $1 and lead_id = $2 and step = $3`,
      error === null ? [sequenceId, leadId, step] : [sequenceId, leadId, step, error.slice(0, 500)]
    );
  });
}
