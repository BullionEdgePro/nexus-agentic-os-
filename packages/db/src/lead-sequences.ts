import { LEAD_FINISHED, type LeadSequenceFields, type SequenceSource, type SequenceStep } from "@nexus/shared";
import { acrossEveryBusiness, getPool, withTenant } from "./client.js";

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

/** Adds (id null) or changes a sequence. Switching it on starts the clock: only leads from then on get it. */
export async function saveSequence(organizationId: string, id: string | null, fields: LeadSequenceFields): Promise<LeadSequence | null> {
  return withTenant(organizationId, async () => {
    const steps = JSON.stringify(fields.steps);
    const { rows } = id
      ? await getPool().query(
          `update lead_email_sequences
              set name = $3, source = $4, steps = $5::jsonb, updated_at = now(),
                  active_since = case when $6 and not active then now() else active_since end,
                  active = $6
            where organization_id = $1 and id = $2
          returning *`,
          [organizationId, id, fields.name, fields.source, steps, fields.active]
        )
      : await getPool().query(
          `insert into lead_email_sequences (organization_id, name, source, steps, active, active_since)
           values ($1, $2, $3, $4::jsonb, $5, case when $5 then now() end)
           returning *`,
          [organizationId, fields.name, fields.source, steps, fields.active]
        );
    return rows[0] ? toSequence(rows[0]) : null;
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
 * Every lead that still has a step to go, across businesses: an active
 * sequence, a lead that came in after it was switched on, with an email, not
 * unsubscribed, not finished, from the sequence's source. Oldest leads first.
 */
export async function sequenceWork(limit = 200): Promise<SequenceWork[]> {
  return acrossEveryBusiness("email sequences: which leads still have a follow-up to go", async () => {
    const { rows } = await getPool().query(
      `select s.organization_id, o.name as business, s.id as sequence_id, s.steps,
              l.id as lead_id, l.name as lead_name, l.email, l.created_at, l.assigned_employee_id,
              e.full_name as agent_name, coalesce(u.title, u.reference) as listing, l.unsubscribe_token,
              coalesce((select array_agg(x.step order by x.step) from lead_sequence_sends x
                         where x.sequence_id = s.id and x.lead_id = l.id), '{}') as sent_steps
         from lead_email_sequences s
         join organizations o on o.id = s.organization_id
         join captured_leads l on l.organization_id = s.organization_id
         left join employees e on e.id = l.assigned_employee_id
         left join property_units u on u.id = l.unit_id
        where s.active and s.active_since is not null
          and l.created_at >= s.active_since
          and l.email is not null and l.email <> ''
          and l.email_opted_out_at is null
          and l.status <> all($2::text[])
          and (s.source = 'all' or (s.source = 'bayut' and ${PORTAL}) or (s.source = 'form' and not ${PORTAL}))
          and (select count(*) from lead_sequence_sends x where x.sequence_id = s.id and x.lead_id = l.id) < jsonb_array_length(s.steps)
        order by l.created_at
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
