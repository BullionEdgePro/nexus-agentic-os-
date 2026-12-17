import { getPool, withTenant } from "./client.js";

/**
 * "Connect my Bayut" (17 Dec 2026). Bayut gives an agency one company token,
 * not a login per agent, so a member of staff connects by naming their own
 * Bayut profile under it: at once when the profile's email is theirs (the API
 * decides that), else as a request an admin says yes to in Portal settings.
 * Migration 135.
 */

export type MyBayut = {
  email: string | null;
  link: { bayutUserId: number; bayutUserName: string | null } | null;
  request: { bayutUserId: number; bayutUserName: string | null; requestedAt: string } | null;
  /** Bayut profiles already linked to a colleague: not theirs to pick. */
  takenUserIds: number[];
  /** Bayut leads that are theirs in Nexus, and how many of those came from before. */
  leads: { bayut: number; past: number };
};

export type BayutLinkRequest = { employeeId: string; employeeName: string; bayutUserId: number; bayutUserName: string | null; requestedAt: string };

export async function myBayut(organizationId: string, employeeId: string): Promise<MyBayut> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const me = (await pool.query(`select email from employees where organization_id = $1 and id = $2`, [organizationId, employeeId])).rows[0];
    const link = (await pool.query(`select bayut_user_id, bayut_user_name from bayut_agents where organization_id = $1 and employee_id = $2`, [organizationId, employeeId])).rows[0];
    const request = (
      await pool.query(`select bayut_user_id, bayut_user_name, requested_at from bayut_link_requests where organization_id = $1 and employee_id = $2`, [organizationId, employeeId])
    ).rows[0];
    const taken = await pool.query(
      `select distinct bayut_user_id from bayut_agents where organization_id = $1 and employee_id <> $2 order by bayut_user_id`,
      [organizationId, employeeId]
    );
    const leads = (
      await pool.query(
        `select count(*)::int as bayut, count(*) filter (where l.from_history)::int as past
           from captured_leads l join lead_forms f on f.id = l.form_id
          where l.organization_id = $1 and l.assigned_employee_id = $2 and f.code = 'bayut'`,
        [organizationId, employeeId]
      )
    ).rows[0];
    return {
      email: me?.email ? String(me.email).trim().toLowerCase() : null,
      link: link ? { bayutUserId: Number(link.bayut_user_id), bayutUserName: link.bayut_user_name ?? null } : null,
      request: request
        ? { bayutUserId: Number(request.bayut_user_id), bayutUserName: request.bayut_user_name ?? null, requestedAt: new Date(request.requested_at).toISOString() }
        : null,
      takenUserIds: taken.rows.map((r) => Number(r.bayut_user_id)),
      leads: { bayut: leads.bayut, past: leads.past },
    };
  });
}

export async function requestBayutLink(organizationId: string, employeeId: string, user: { bayutUserId: number; bayutUserName: string | null }): Promise<void> {
  await withTenant(organizationId, async () => {
    await getPool().query(
      `insert into bayut_link_requests (organization_id, employee_id, bayut_user_id, bayut_user_name)
       values ($1, $2, $3, left($4, 200))
       on conflict (organization_id, employee_id) do update
         set bayut_user_id = excluded.bayut_user_id, bayut_user_name = excluded.bayut_user_name, requested_at = now()`,
      [organizationId, employeeId, user.bayutUserId, user.bayutUserName]
    );
  });
}

export async function cancelBayutLinkRequest(organizationId: string, employeeId: string): Promise<void> {
  await withTenant(organizationId, async () => {
    await getPool().query(`delete from bayut_link_requests where organization_id = $1 and employee_id = $2`, [organizationId, employeeId]);
  });
}

/** For the admin's Portal settings: who asked to be linked to which Bayut profile. */
export async function bayutLinkRequests(organizationId: string): Promise<BayutLinkRequest[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select r.employee_id, e.full_name, r.bayut_user_id, r.bayut_user_name, r.requested_at
         from bayut_link_requests r join employees e on e.id = r.employee_id
        where r.organization_id = $1 and e.is_active
        order by r.requested_at`,
      [organizationId]
    );
    return rows.map((r) => ({
      employeeId: String(r.employee_id),
      employeeName: r.full_name,
      bayutUserId: Number(r.bayut_user_id),
      bayutUserName: r.bayut_user_name ?? null,
      requestedAt: new Date(r.requested_at).toISOString(),
    }));
  });
}

/**
 * Once linked: the Bayut leads nobody could be matched to that Bayut gave this
 * person (by their email, or the Bayut name they are linked by) become theirs.
 * Only leads with no one on them; how many moved.
 */
export async function claimBayutLeads(organizationId: string, employeeId: string): Promise<number> {
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(
      `update captured_leads l
          set assigned_employee_id = $2, assigned_at = now(), tried_employee_ids = array[$2::uuid]
         from employees e left join bayut_agents ba on ba.organization_id = e.organization_id and ba.employee_id = e.id
        where e.organization_id = $1 and e.id = $2 and e.is_active
          and l.organization_id = $1 and l.assigned_employee_id is null
          and ((l.bayut_agent_email is not null and lower(l.bayut_agent_email) = lower(trim(e.email)))
               or (l.bayut_agent_name is not null and ba.bayut_user_name is not null and lower(l.bayut_agent_name) = lower(trim(ba.bayut_user_name))))`,
      [organizationId, employeeId]
    );
    return rowCount ?? 0;
  });
}
