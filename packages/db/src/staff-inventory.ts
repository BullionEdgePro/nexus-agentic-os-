import { createHash } from "node:crypto";
import {
  INVENTORY_FILE_KINDS,
  inventoryKey,
  inventoryMime,
  inventoryTitle,
  type InventoryFields,
  type InventoryFile,
  type InventoryRowProblem,
  type InventoryUnit,
} from "@nexus/shared";
import { getPool, withTenant } from "./client.js";
import type { Actor, Viewer } from "./workflow-board.js";

/**
 * Staff Inventory (28 Dec 2026, migration 146): files and units the staff of one
 * business share. Everyone in the business reads all of it; whoever added
 * something, or an admin, changes it or takes it out. Every read and write is
 * filtered by organization_id as well as RLS. Taking out keeps the row.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The newest units a page is given; more than this and the page says so. */
export const INVENTORY_LISTED_MOST = 5000;
const NOT_YOURS = "Only an admin or whoever added it can change it.";

type Refused = { refused: string; status: 400 | 403 | 409 };
const refuse = (status: Refused["status"], refused: string): Refused => ({ refused, status });

const UNIT_COLUMNS = `u.id, u.file_id, u.building, u.unit_no, u.community, u.property_type, u.bedrooms, u.bathrooms, u.size_sqft, u.price_aed, u.purpose,
  u.status, u.contact, u.notes, u.extra, u.added_by_employee_id, u.added_by_admin_id, u.added_by_name, u.created_at, u.updated_at`;

const employeeOf = (a: Actor) => ("employeeId" in a ? a.employeeId : null) ?? null;
const adminOf = (a: Actor) => ("adminId" in a ? a.adminId : null) ?? null;
type Row = Record<string, unknown>;
const isMine = (r: Row, actor: Actor | null) =>
  actor !== null &&
  ((r.added_by_employee_id !== null && r.added_by_employee_id === employeeOf(actor)) || (r.added_by_admin_id !== null && r.added_by_admin_id === adminOf(actor)));

const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const s = (v: unknown) => (v as string | null) ?? null;
const toUnit = (r: Row, actor: Actor | null, seesAll: boolean): InventoryUnit => ({
  id: String(r.id),
  fileId: s(r.file_id),
  building: s(r.building),
  unitNo: s(r.unit_no),
  community: s(r.community),
  propertyType: r.property_type as InventoryUnit["propertyType"],
  bedrooms: n(r.bedrooms),
  bathrooms: n(r.bathrooms),
  sizeSqft: n(r.size_sqft),
  priceAed: n(r.price_aed),
  purpose: r.purpose as InventoryUnit["purpose"],
  status: r.status as InventoryUnit["status"],
  contact: s(r.contact),
  notes: s(r.notes),
  extra: r.extra as InventoryUnit["extra"],
  addedBy: String(r.added_by_name),
  mine: isMine(r, actor),
  createdAt: (r.created_at as Date).toISOString(),
  updatedAt: (r.updated_at as Date).toISOString(),
  canEdit: seesAll || isMine(r, actor),
});

/** The name shown beside what someone adds, kept as it was then. */
async function nameOf(organizationId: string, actor: Actor): Promise<string> {
  const pool = getPool();
  const employee = employeeOf(actor);
  const { rows } = employee
    ? await pool.query<{ name: string }>(`select full_name as name from employees where organization_id = $1 and id = $2`, [organizationId, employee])
    : await pool.query<{ name: string }>(`select full_name as name from admins where id = $1`, [adminOf(actor)]);
  return (rows[0]?.name?.trim() || "An admin").slice(0, 120);
}

/** One change to a business's inventory at a time: two people adding the same unit at once make one row. */
const lock = (organizationId: string) => getPool().query(`select pg_advisory_xact_lock(hashtext('staff-inventory:' || $1::text))`, [organizationId]);

export async function listStaffInventory(
  organizationId: string,
  viewer: Viewer,
  actor: Actor | null
): Promise<{ files: InventoryFile[]; units: InventoryUnit[]; total: number }> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const files = await pool.query<Row>(
      `select f.id, f.file_name, f.mime, f.size_bytes, f.note, f.added_by_employee_id, f.added_by_admin_id, f.added_by_name, f.created_at,
              (select count(*)::int from staff_inventory_units u where u.organization_id = $1 and u.file_id = f.id and u.removed_at is null) as units
         from staff_inventory_files f
        where f.organization_id = $1 and f.removed_at is null
        order by f.created_at desc, f.id`,
      [organizationId]
    );
    const units = await pool.query<Row>(
      `select ${UNIT_COLUMNS}, count(*) over ()::int as total from staff_inventory_units u
        where u.organization_id = $1 and u.removed_at is null
        order by u.created_at desc, u.building nulls last, u.unit_no nulls last, u.id
        limit $2`,
      [organizationId, INVENTORY_LISTED_MOST]
    );
    return {
      files: files.rows.map((r) => ({
        id: String(r.id),
        fileName: String(r.file_name),
        mime: String(r.mime),
        sizeBytes: Number(r.size_bytes),
        note: s(r.note),
        addedBy: String(r.added_by_name),
        createdAt: (r.created_at as Date).toISOString(),
        units: Number(r.units),
        canEdit: viewer.seesAll || isMine(r, actor),
      })),
      units: units.rows.map((r) => toUnit(r, actor, viewer.seesAll)),
      total: Number(units.rows[0]?.total ?? 0),
    };
  });
}

const values = (f: InventoryFields) => [
  f.building, f.unitNo, f.community, f.propertyType, f.bedrooms, f.bathrooms, f.sizeSqft, f.priceAed, f.purpose, f.status, f.contact, f.notes, JSON.stringify(f.extra), inventoryKey(f),
];

async function insertUnit(organizationId: string, actor: Actor, name: string, fileId: string | null, f: InventoryFields): Promise<Row> {
  const { rows } = await getPool().query<Row>(
    `insert into staff_inventory_units as u (organization_id, building, unit_no, community, property_type, bedrooms, bathrooms, size_sqft, price_aed, purpose, status,
       contact, notes, extra, same_key, file_id, added_by_employee_id, added_by_admin_id, added_by_name)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16, $17, $18, $19) returning ${UNIT_COLUMNS}`,
    [organizationId, ...values(f), fileId, employeeOf(actor), adminOf(actor), name]
  );
  return rows[0];
}

type Twin = Row & { id: string; added_by_name: string };
async function twinOf(organizationId: string, key: string | null, except: string | null = null): Promise<Twin | null> {
  if (key === null) return null;
  const { rows } = await getPool().query<Twin>(
    `select id, added_by_name, added_by_employee_id, added_by_admin_id from staff_inventory_units
      where organization_id = $1 and same_key = $2 and removed_at is null and ($3::uuid is null or id <> $3::uuid)`,
    [organizationId, key, except]
  );
  return rows[0] ?? null;
}

/** One unit typed in by hand. */
export async function addInventoryUnit(organizationId: string, viewer: Viewer, actor: Actor, f: InventoryFields): Promise<InventoryUnit | Refused> {
  return withTenant(organizationId, async () => {
    await lock(organizationId);
    const twin = await twinOf(organizationId, inventoryKey(f));
    if (twin) return refuse(409, `${inventoryTitle(f)} is already on the list, added by ${twin.added_by_name}.`);
    return toUnit(await insertUnit(organizationId, actor, await nameOf(organizationId, actor), null, f), actor, viewer.seesAll);
  });
}

/** Changes a unit. null: no such unit here. */
export async function changeInventoryUnit(organizationId: string, viewer: Viewer, actor: Actor, id: string, f: InventoryFields): Promise<InventoryUnit | Refused | null> {
  if (!UUID.test(id)) return null;
  return withTenant(organizationId, async () => {
    await lock(organizationId);
    const { rows } = await getPool().query<Row>(
      `select id, added_by_employee_id, added_by_admin_id from staff_inventory_units where organization_id = $1 and id = $2 and removed_at is null for update`,
      [organizationId, id]
    );
    if (!rows[0]) return null;
    if (!viewer.seesAll && !isMine(rows[0], actor)) return refuse(403, NOT_YOURS);
    const twin = await twinOf(organizationId, inventoryKey(f), id);
    if (twin) return refuse(409, `${inventoryTitle(f)} is already on the list, added by ${twin.added_by_name}.`);
    const saved = await getPool().query<Row>(
      `update staff_inventory_units u
          set building = $3, unit_no = $4, community = $5, property_type = $6, bedrooms = $7, bathrooms = $8, size_sqft = $9, price_aed = $10, purpose = $11,
              status = $12, contact = $13, notes = $14, extra = $15::jsonb, same_key = $16, updated_at = now()
        where u.organization_id = $1 and u.id = $2 returning ${UNIT_COLUMNS}`,
      [organizationId, id, ...values(f)]
    );
    return toUnit(saved.rows[0], actor, viewer.seesAll);
  });
}

/** Takes a unit off the list; the row is kept. null: no such unit here. */
export async function removeInventoryUnit(organizationId: string, viewer: Viewer, actor: Actor, id: string): Promise<{ ok: true } | Refused | null> {
  if (!UUID.test(id)) return null;
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<Row>(
      `select id, added_by_employee_id, added_by_admin_id from staff_inventory_units where organization_id = $1 and id = $2 and removed_at is null for update`,
      [organizationId, id]
    );
    if (!rows[0]) return null;
    if (!viewer.seesAll && !isMine(rows[0], actor)) return refuse(403, NOT_YOURS);
    await getPool().query(
      `update staff_inventory_units set removed_at = now(), removed_by_employee_id = $3, removed_by_admin_id = $4 where organization_id = $1 and id = $2`,
      [organizationId, id, employeeOf(actor), adminOf(actor)]
    );
    return { ok: true };
  });
}

/** A safe name: no folders or control characters, at most 200 characters, its ending kept. */
function fileName(raw: string): string {
  const base = (raw.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").replace(/\s+/g, " ").trim();
  const ext = /\.[a-z0-9]{1,5}$/i.exec(base)?.[0] ?? "";
  return `${base.slice(0, base.length - ext.length).slice(0, 200 - ext.length) || "inventory"}${ext}`;
}

export type InventoryFileAdded = { fileId: string; added: number; updated: number; problems: InventoryRowProblem[] };

/**
 * Attaches a file and lists its units, all or nothing. A unit the same person
 * (or, for an admin, anyone) listed before is updated by the newer sheet, an empty
 * cell leaving what was there; a colleague's is left alone, and said.
 */
export async function addInventoryFile(
  organizationId: string,
  viewer: Viewer,
  actor: Actor,
  file: { name: string; bytes: Uint8Array; note: string | null },
  rows: { line: number; sheet: string | null; value: InventoryFields; hasStatus: boolean }[]
): Promise<InventoryFileAdded | Refused> {
  const mime = inventoryMime(file.name, file.bytes);
  if (!mime) return refuse(400, `That file is not one Nexus can keep. Use ${INVENTORY_FILE_KINDS}.`);
  const sha = createHash("sha256").update(file.bytes).digest("hex");
  return withTenant(organizationId, async () => {
    const pool = getPool();
    await lock(organizationId);
    const same = await pool.query<{ file_name: string; added_by_name: string }>(
      `select file_name, added_by_name from staff_inventory_files where organization_id = $1 and sha256 = $2 and removed_at is null`,
      [organizationId, sha]
    );
    if (same.rows[0]) return refuse(409, `This file is already here: ${same.rows[0].file_name}, added by ${same.rows[0].added_by_name}.`);
    const name = await nameOf(organizationId, actor);
    const made = await pool.query<{ id: string }>(
      `insert into staff_inventory_files (organization_id, file_name, mime, size_bytes, sha256, bytes, note, added_by_employee_id, added_by_admin_id, added_by_name)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
      [organizationId, fileName(file.name), mime, file.bytes.byteLength, sha, Buffer.from(file.bytes), file.note, employeeOf(actor), adminOf(actor), name]
    );
    const fileId = String(made.rows[0].id);
    const result: InventoryFileAdded = { fileId, added: 0, updated: 0, problems: [] };
    // Every unit already here, read once: a long sheet is not a query for each row to look it up.
    const here = await pool.query<Twin & { same_key: string }>(
      `select id, same_key, added_by_name, added_by_employee_id, added_by_admin_id from staff_inventory_units
        where organization_id = $1 and same_key is not null and removed_at is null`,
      [organizationId]
    );
    const twins = new Map<string, Twin>(here.rows.map((r) => [r.same_key, r]));
    for (const { line, sheet, value: f, hasStatus } of rows) {
      const twin = twins.get(inventoryKey(f) ?? "");
      if (!twin) {
        await insertUnit(organizationId, actor, name, fileId, f);
        result.added += 1;
      } else if (viewer.seesAll || isMine(twin, actor)) {
        await pool.query(
          `update staff_inventory_units
              set community = coalesce($3, community), property_type = coalesce($4, property_type), bedrooms = coalesce($5, bedrooms), bathrooms = coalesce($6, bathrooms),
                  size_sqft = coalesce($7, size_sqft), price_aed = coalesce($8, price_aed), status = case when $9::boolean then $10 else status end,
                  contact = coalesce($11, contact), notes = coalesce($12, notes),
                  extra = case when jsonb_array_length($13::jsonb) = 0 then extra else $13::jsonb end, file_id = $14, updated_at = now()
            where organization_id = $1 and id = $2`,
          [organizationId, twin.id, f.community, f.propertyType, f.bedrooms, f.bathrooms, f.sizeSqft, f.priceAed, hasStatus, f.status, f.contact, f.notes, JSON.stringify(f.extra), fileId]
        );
        result.updated += 1;
      } else {
        result.problems.push({ line, sheet, name: inventoryTitle(f), problem: `Already on the list, added by ${twin.added_by_name}. It was left as it is.` });
      }
    }
    return result;
  });
}

/** A file as it was given, for anyone in the business. */
export async function inventoryFileBytes(organizationId: string, id: string): Promise<{ fileName: string; mime: string; bytes: Buffer } | null> {
  if (!UUID.test(id)) return null;
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ file_name: string; mime: string; bytes: Buffer }>(
      `select file_name, mime, bytes from staff_inventory_files where organization_id = $1 and id = $2 and removed_at is null`,
      [organizationId, id]
    );
    return rows[0] ? { fileName: rows[0].file_name, mime: rows[0].mime, bytes: rows[0].bytes } : null;
  });
}

/** Takes a file out, with the units on the list that came from it. null: no such file here. */
export async function removeInventoryFile(organizationId: string, viewer: Viewer, actor: Actor, id: string): Promise<{ ok: true; units: number } | Refused | null> {
  if (!UUID.test(id)) return null;
  return withTenant(organizationId, async () => {
    const pool = getPool();
    await lock(organizationId);
    const { rows } = await pool.query<Row>(
      `select id, added_by_employee_id, added_by_admin_id from staff_inventory_files where organization_id = $1 and id = $2 and removed_at is null for update`,
      [organizationId, id]
    );
    if (!rows[0]) return null;
    if (!viewer.seesAll && !isMine(rows[0], actor)) return refuse(403, NOT_YOURS);
    const by = [organizationId, id, employeeOf(actor), adminOf(actor)];
    await pool.query(`update staff_inventory_files set removed_at = now(), removed_by_employee_id = $3, removed_by_admin_id = $4 where organization_id = $1 and id = $2`, by);
    const units = await pool.query(
      `update staff_inventory_units set removed_at = now(), removed_by_employee_id = $3, removed_by_admin_id = $4 where organization_id = $1 and file_id = $2 and removed_at is null`,
      by
    );
    return { ok: true, units: units.rowCount ?? 0 };
  });
}
