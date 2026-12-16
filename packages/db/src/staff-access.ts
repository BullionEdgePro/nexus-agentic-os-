import type { PermissionKey, PermissionSetFields, TeamFields } from "@nexus/shared";
import { getPool, withTenant } from "./client.js";

/**
 * REM's teams and permission sets (16 Dec 2026, migration 130). Each function
 * runs in one transaction (withTenant), so a team's members change together
 * or not at all. Staff from another business are never touched: every write
 * is filtered by organization_id.
 */
export type StaffTeam = TeamFields & { id: string };
export type PermissionSet = PermissionSetFields & { id: string; staffIds: string[] };

export async function listTeams(organizationId: string): Promise<StaffTeam[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select t.id, t.name, t.leader_employee_id,
              coalesce(array_agg(e.id order by e.full_name) filter (where e.id is not null), '{}') as members
         from staff_teams t
         left join employees e on e.team_id = t.id and e.organization_id = t.organization_id
        where t.organization_id = $1
        group by t.id
        order by t.name`,
      [organizationId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      leaderId: r.leader_employee_id ? String(r.leader_employee_id) : null,
      memberIds: (r.members as unknown[]).map(String),
    }));
  });
}

/** Adds (id null) or changes a team. Its members move into it (out of any other team); staff dropped from it are in no team. */
export async function saveTeam(organizationId: string, id: string | null, fields: TeamFields): Promise<StaffTeam | null | "not-staff" | "taken"> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const staff = await pool.query(`select count(*)::int as n from employees where organization_id = $1 and id = any($2::uuid[])`, [organizationId, fields.memberIds]);
    if (staff.rows[0].n !== fields.memberIds.length) return "not-staff";
    const clash = await pool.query(`select 1 from staff_teams where organization_id = $1 and lower(name) = lower($2) and id is distinct from $3::uuid`, [
      organizationId,
      fields.name,
      id,
    ]);
    if (clash.rowCount) return "taken";
    const saved = id
      ? await pool.query(`update staff_teams set name = $3, leader_employee_id = $4 where organization_id = $1 and id = $2 returning id`, [
          organizationId,
          id,
          fields.name,
          fields.leaderId,
        ])
      : await pool.query(`insert into staff_teams (organization_id, name, leader_employee_id) values ($1, $2, $3) returning id`, [
          organizationId,
          fields.name,
          fields.leaderId,
        ]);
    if (!saved.rows[0]) return null;
    const teamId = String(saved.rows[0].id);
    await pool.query(`update employees set team_id = null where organization_id = $1 and team_id = $2 and not (id = any($3::uuid[]))`, [
      organizationId,
      teamId,
      fields.memberIds,
    ]);
    await pool.query(`update employees set team_id = $2 where organization_id = $1 and id = any($3::uuid[])`, [organizationId, teamId, fields.memberIds]);
    // A leader moved into this team no longer leads the team they left.
    await pool.query(
      `update staff_teams t set leader_employee_id = null
         from employees e
        where t.organization_id = $1 and e.id = t.leader_employee_id and e.team_id is distinct from t.id`,
      [organizationId]
    );
    return { id: teamId, ...fields };
  });
}

export async function deleteTeam(organizationId: string, id: string): Promise<boolean> {
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(`delete from staff_teams where organization_id = $1 and id = $2`, [organizationId, id]);
    return (rowCount ?? 0) > 0;
  });
}

export async function listPermissionSets(organizationId: string): Promise<PermissionSet[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select p.id, p.name, p.permissions,
              coalesce(array_agg(e.id order by e.full_name) filter (where e.id is not null), '{}') as staff
         from permission_sets p
         left join employees e on e.permission_set_id = p.id and e.organization_id = p.organization_id
        where p.organization_id = $1
        group by p.id
        order by p.name`,
      [organizationId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      permissions: r.permissions as PermissionKey[],
      staffIds: (r.staff as unknown[]).map(String),
    }));
  });
}

export async function savePermissionSet(organizationId: string, id: string | null, fields: PermissionSetFields): Promise<PermissionSet | null | "taken"> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const clash = await pool.query(`select 1 from permission_sets where organization_id = $1 and lower(name) = lower($2) and id is distinct from $3::uuid`, [
      organizationId,
      fields.name,
      id,
    ]);
    if (clash.rowCount) return "taken";
    const { rows } = id
      ? await pool.query(`update permission_sets set name = $3, permissions = $4::text[] where organization_id = $1 and id = $2 returning id`, [
          organizationId,
          id,
          fields.name,
          fields.permissions,
        ])
      : await pool.query(`insert into permission_sets (organization_id, name, permissions) values ($1, $2, $3::text[]) returning id`, [
          organizationId,
          fields.name,
          fields.permissions,
        ]);
    if (!rows[0]) return null;
    const staff = await pool.query(`select id from employees where organization_id = $1 and permission_set_id = $2`, [organizationId, rows[0].id]);
    return { id: String(rows[0].id), ...fields, staffIds: staff.rows.map((r) => String(r.id)) };
  });
}

export async function deletePermissionSet(organizationId: string, id: string): Promise<boolean> {
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(`delete from permission_sets where organization_id = $1 and id = $2`, [organizationId, id]);
    return (rowCount ?? 0) > 0;
  });
}

/** Gives one member of staff a permission set (null: none). False when either is not this business's. */
export async function setStaffPermissionSet(organizationId: string, employeeId: string, setId: string | null): Promise<boolean> {
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(
      `update employees set permission_set_id = $3
        where organization_id = $1 and id = $2
          and ($3::uuid is null or exists (select 1 from permission_sets p where p.id = $3 and p.organization_id = $1))`,
      [organizationId, employeeId, setId]
    );
    return (rowCount ?? 0) > 0;
  });
}

/** One member of staff's rights and, if they lead a team, its members. Read on each request, so a change applies at once. */
export async function staffAccess(organizationId: string, employeeId: string): Promise<{ permissions: PermissionKey[]; ledTeamMemberIds: string[] }> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select coalesce(p.permissions, '{}') as permissions,
              coalesce((select array_agg(m.id) from staff_teams t join employees m on m.team_id = t.id
                         where t.organization_id = $1 and t.leader_employee_id = e.id and m.is_active), '{}') as team
         from employees e
         left join permission_sets p on p.id = e.permission_set_id
        where e.organization_id = $1 and e.id = $2 and e.is_active`,
      [organizationId, employeeId]
    );
    if (!rows[0]) return { permissions: [], ledTeamMemberIds: [] };
    return { permissions: rows[0].permissions as PermissionKey[], ledTeamMemberIds: (rows[0].team as unknown[]).map(String) };
  });
}
