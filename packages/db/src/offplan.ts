import type { OffPlanFields, OffPlanProject, OffPlanRowProblem, OffPlanSheetValue, OffPlanSource, OffPlanStatus, OffPlanType, PaymentPlan } from "@nexus/shared";
import { getPool, withTenant } from "./client.js";

/**
 * REM-style off-plan projects (16 Dec 2026, migration 131): each business's own
 * list. Every read and write is filtered by organization_id as well as RLS.
 * Since 26 Dec 2026 (migration 145) it also comes from a spreadsheet.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = `id, name, developer, area, handover, starting_price_aed, bedrooms, status, plan, brochure_url, notes,
  property_types, cover_url, percent_complete, size_from_sqft, location_text, source, external_ref, source_url, on_website, created_at`;

const toProject = (r: Record<string, unknown>): OffPlanProject => ({
  id: String(r.id),
  name: String(r.name),
  developer: (r.developer as string | null) ?? null,
  area: (r.area as string | null) ?? null,
  handover: (r.handover as string | null) ?? null,
  startingPriceAed: r.starting_price_aed == null ? null : Number(r.starting_price_aed),
  bedrooms: (r.bedrooms as string | null) ?? null,
  status: r.status as OffPlanStatus,
  plan: (r.plan as PaymentPlan | null) ?? null,
  brochureUrl: (r.brochure_url as string | null) ?? null,
  notes: (r.notes as string | null) ?? null,
  propertyTypes: r.property_types as OffPlanType[],
  coverUrl: (r.cover_url as string | null) ?? null,
  percentComplete: r.percent_complete == null ? null : Number(r.percent_complete),
  sizeFromSqft: r.size_from_sqft == null ? null : Number(r.size_from_sqft),
  locationText: (r.location_text as string | null) ?? null,
  source: r.source as OffPlanSource,
  externalRef: (r.external_ref as string | null) ?? null,
  sourceUrl: (r.source_url as string | null) ?? null,
  onWebsite: r.on_website === true,
  createdAt: (r.created_at as Date).toISOString(),
});

/** One change to a business's list at a time, so two people never make the same project twice. */
const lockList = (organizationId: string) => getPool().query(`select pg_advisory_xact_lock(hashtext('offplan:' || $1::text))`, [organizationId]);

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

/**
 * Adds (id null) or changes a project. null: no such project here; "taken":
 * the name is in use; "needs_plan": only a project from a spreadsheet may go
 * without a payment plan.
 */
export async function saveOffPlan(organizationId: string, id: string | null, f: OffPlanFields): Promise<OffPlanProject | null | "taken" | "needs_plan"> {
  if (id !== null && !UUID.test(id)) return null;
  if (id === null && !f.plan) return "needs_plan";
  return withTenant(organizationId, async () => {
    const pool = getPool();
    await lockList(organizationId);
    if (!f.plan) {
      const { rows } = await pool.query(`select source from offplan_projects where organization_id = $1 and id = $2`, [organizationId, id]);
      if (rows[0]?.source === "own") return "needs_plan";
    }
    const clash = await pool.query(`select 1 from offplan_projects where organization_id = $1 and lower(name) = lower($2) and ($3::uuid is null or id <> $3::uuid)`, [
      organizationId,
      f.name,
      id,
    ]);
    if (clash.rowCount) return "taken";
    const values = [organizationId, f.name, f.developer, f.area, f.handover, f.startingPriceAed, f.bedrooms, f.status, f.plan && JSON.stringify(f.plan), f.brochureUrl, f.notes,
      f.propertyTypes ?? [], f.coverUrl ?? null, f.percentComplete ?? null, f.sizeFromSqft ?? null, f.locationText ?? null, f.sourceUrl ?? null, f.onWebsite ?? true];
    const { rows } =
      id === null
        ? await pool.query(
            `insert into offplan_projects (organization_id, name, developer, area, handover, starting_price_aed, bedrooms, status, plan, brochure_url, notes,
               property_types, cover_url, percent_complete, size_from_sqft, location_text, source_url, on_website)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, $18) returning ${COLUMNS}`,
            values
          )
        : await pool.query(
            `update offplan_projects
                set name = $2, developer = $3, area = $4, handover = $5, starting_price_aed = $6, bedrooms = $7, status = $8,
                    plan = $9::jsonb, brochure_url = $10, notes = $11, property_types = $12, cover_url = $13, percent_complete = $14,
                    size_from_sqft = $15, location_text = $16, source_url = $17, on_website = $18, updated_at = now()
              where organization_id = $1 and id = $19 returning ${COLUMNS}`,
            [...values, id]
          );
    return rows[0] ? toProject(rows[0]) : null;
  });
}

/** Shows a project on the agency website, or takes it off. */
export async function setOffPlanOnWebsite(organizationId: string, id: string, on: boolean): Promise<OffPlanProject | null> {
  if (!UUID.test(id)) return null;
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `update offplan_projects set on_website = $3, updated_at = now() where organization_id = $1 and id = $2 returning ${COLUMNS}`,
      [organizationId, id, on]
    );
    return rows[0] ? toProject(rows[0]) : null;
  });
}

/**
 * Saves a spreadsheet's projects in one go (26 Dec 2026): a row is the project
 * with its reference, else the one with its name, else a new one. What the
 * sheet left empty keeps what the project already has.
 */
export async function loadOffPlanRows(
  organizationId: string,
  rows: { line: number; value: OffPlanSheetValue }[]
): Promise<{ added: number; updated: number; problems: OffPlanRowProblem[] }> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    await lockList(organizationId);
    const here = await pool.query<{ id: string; name: string; external_ref: string | null }>(
      `select id, name, external_ref from offplan_projects where organization_id = $1`,
      [organizationId]
    );
    const byRef = new Map(here.rows.flatMap((r) => (r.external_ref ? [[r.external_ref.toLowerCase(), r] as const] : [])));
    const byName = new Map(here.rows.map((r) => [r.name.toLowerCase(), r]));
    const result = { added: 0, updated: 0, problems: [] as OffPlanRowProblem[] };
    for (const { line, value: v } of rows) {
      const known = v.externalRef ? byRef.get(v.externalRef.toLowerCase()) : undefined;
      const named = byName.get(v.name.toLowerCase());
      const no = (problem: string) => result.problems.push({ line, name: v.name, problem });
      if (known && named && named.id !== known.id) {
        no("Another project already has that name.");
        continue;
      }
      if (!known && named?.external_ref && v.externalRef && named.external_ref.toLowerCase() !== v.externalRef.toLowerCase()) {
        no(`A project with that name is here already, with the reference ${named.external_ref}.`);
        continue;
      }
      const at = known ?? named;
      const values = [
        organizationId, v.name, v.developer, v.area, v.handover, v.startingPriceAed, v.bedrooms, v.status, v.plan && JSON.stringify(v.plan), v.brochureUrl,
        v.notes, v.propertyTypes, v.coverUrl, v.percentComplete, v.sizeFromSqft, v.locationText, v.sourceUrl, v.onWebsite, v.externalRef,
      ];
      if (at) {
        await pool.query(
          `update offplan_projects
              set name = $2, developer = coalesce($3, developer), area = coalesce($4, area), handover = coalesce($5, handover),
                  starting_price_aed = coalesce($6, starting_price_aed), bedrooms = coalesce($7, bedrooms), status = coalesce($8, status),
                  plan = coalesce($9::jsonb, plan), brochure_url = coalesce($10, brochure_url), notes = coalesce($11, notes),
                  property_types = case when cardinality($12::text[]) = 0 then property_types else $12::text[] end,
                  cover_url = coalesce($13, cover_url), percent_complete = coalesce($14, percent_complete), size_from_sqft = coalesce($15, size_from_sqft),
                  location_text = coalesce($16, location_text), source_url = coalesce($17, source_url), on_website = coalesce($18, on_website),
                  external_ref = coalesce($19, external_ref), updated_at = now()
            where organization_id = $1 and id = $20`,
          [...values, at.id]
        );
        result.updated += 1;
        byName.delete(at.name.toLowerCase());
      } else {
        await pool.query(
          `insert into offplan_projects (organization_id, name, developer, area, handover, starting_price_aed, bedrooms, status, plan, brochure_url, notes,
             property_types, cover_url, percent_complete, size_from_sqft, location_text, source_url, on_website, external_ref, source)
           values ($1, $2, $3, $4, $5, $6, $7, coalesce($8, 'selling'), $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17, coalesce($18, true), $19, 'sheet')`,
          values
        );
        result.added += 1;
      }
      // Later rows are checked against what this one just saved; a new project's id is not needed for that.
      byName.set(v.name.toLowerCase(), { id: at?.id ?? `row ${line}`, name: v.name, external_ref: v.externalRef ?? at?.external_ref ?? null });
    }
    return result;
  });
}

export async function deleteOffPlan(organizationId: string, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(`delete from offplan_projects where organization_id = $1 and id = $2`, [organizationId, id]);
    return (rowCount ?? 0) > 0;
  });
}
