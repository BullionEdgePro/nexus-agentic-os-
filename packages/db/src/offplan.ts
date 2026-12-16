import type { OffPlanFields, OffPlanProject, OffPlanStatus, PaymentPlan } from "@nexus/shared";
import { getPool, withTenant } from "./client.js";

/**
 * REM-style off-plan projects (16 Dec 2026, migration 131): each business's own
 * list. Every read and write is filtered by organization_id as well as RLS.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = `id, name, developer, area, handover, starting_price_aed, bedrooms, status, plan, brochure_url, notes`;

const toProject = (r: Record<string, unknown>): OffPlanProject => ({
  id: String(r.id),
  name: String(r.name),
  developer: (r.developer as string | null) ?? null,
  area: (r.area as string | null) ?? null,
  handover: (r.handover as string | null) ?? null,
  startingPriceAed: r.starting_price_aed == null ? null : Number(r.starting_price_aed),
  bedrooms: (r.bedrooms as string | null) ?? null,
  status: r.status as OffPlanStatus,
  plan: r.plan as PaymentPlan,
  brochureUrl: (r.brochure_url as string | null) ?? null,
  notes: (r.notes as string | null) ?? null,
});

export async function listOffPlan(organizationId: string): Promise<OffPlanProject[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select ${COLUMNS} from offplan_projects where organization_id = $1
        order by (status in ('sold_out', 'completed')), handover nulls last, name`,
      [organizationId]
    );
    return rows.map(toProject);
  });
}

/** Adds (id null) or changes a project. null: no such project here; "taken": the name is in use. */
export async function saveOffPlan(organizationId: string, id: string | null, f: OffPlanFields): Promise<OffPlanProject | null | "taken"> {
  if (id !== null && !UUID.test(id)) return null;
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const clash = await pool.query(`select 1 from offplan_projects where organization_id = $1 and lower(name) = lower($2) and ($3::uuid is null or id <> $3::uuid)`, [
      organizationId,
      f.name,
      id,
    ]);
    if (clash.rowCount) return "taken";
    const values = [organizationId, f.name, f.developer, f.area, f.handover, f.startingPriceAed, f.bedrooms, f.status, JSON.stringify(f.plan), f.brochureUrl, f.notes];
    const { rows } =
      id === null
        ? await pool.query(
            `insert into offplan_projects (organization_id, name, developer, area, handover, starting_price_aed, bedrooms, status, plan, brochure_url, notes)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11) returning ${COLUMNS}`,
            values
          )
        : await pool.query(
            `update offplan_projects
                set name = $2, developer = $3, area = $4, handover = $5, starting_price_aed = $6, bedrooms = $7, status = $8,
                    plan = $9::jsonb, brochure_url = $10, notes = $11, updated_at = now()
              where organization_id = $1 and id = $12 returning ${COLUMNS}`,
            [...values, id]
          );
    return rows[0] ? toProject(rows[0]) : null;
  });
}

export async function deleteOffPlan(organizationId: string, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(`delete from offplan_projects where organization_id = $1 and id = $2`, [organizationId, id]);
    return (rowCount ?? 0) > 0;
  });
}
