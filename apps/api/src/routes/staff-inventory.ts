import { Hono, type Context } from "hono";
import {
  addInventoryFile,
  addInventoryUnit,
  changeInventoryUnit,
  findOrganizationBySlug,
  inventoryFileBytes,
  listStaffInventory,
  removeInventoryFile,
  removeInventoryUnit,
  type Actor,
  type Viewer,
} from "@nexus/db";
import { INVENTORY_UNITS_MOST, parseInventoryRows, parseInventoryUnit } from "@nexus/shared";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";
import { readDocumentUpload } from "../lib/document-upload.js";

/**
 * Staff Inventory (28 Dec 2026, migration 146): files and units the staff of a
 * business share. Every staff member of the business reads all of it and adds to
 * it; whoever added something, or an admin, changes it. Nothing goes to Bayut or
 * the website from here.
 */
export const staffInventoryRoute = new Hono();

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };
const SIGN_IN = "Sign in again to change the inventory.";

type Access = { org: { id: string }; viewer: Viewer; actor: Actor | null };
/** The business and who is asking; or the answer to give. */
async function access(c: Context): Promise<Access | Response> {
  const org = await findOrganizationBySlug(c.req.param("slug") ?? "");
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const scope = scopeOf(c);
  if (scope.role === "operator") return { org, viewer: { employeeId: null, seesAll: true }, actor: scope.adminId ? { adminId: scope.adminId } : null };
  if (scope.organizationId !== org.id) return c.json({ error: "Organization not found" }, 403);
  return { org, viewer: { employeeId: scope.employeeId ?? null, seesAll: seesWholeBusiness(scope) }, actor: scope.employeeId ? { employeeId: scope.employeeId } : null };
}
/** The same, for a change: it is always somebody's. */
async function writer(c: Context): Promise<(Access & { actor: Actor }) | Response> {
  const a = await access(c);
  if (a instanceof Response) return a;
  return a.actor ? { ...a, actor: a.actor } : c.json({ error: SIGN_IN }, 403);
}
const json = (c: Context) => c.req.json().catch(() => null);

staffInventoryRoute.get("/:slug/staff-inventory", async (c) => {
  const a = await access(c);
  if (a instanceof Response) return a;
  return c.json({ ...(await listStaffInventory(a.org.id, a.viewer, a.actor)), canManageAll: a.viewer.seesAll });
});

staffInventoryRoute.post("/:slug/staff-inventory/files", async (c) => {
  const a = await writer(c);
  if (a instanceof Response) return a;
  const upload = await readDocumentUpload(c);
  if (!upload.ok) return c.json({ error: upload.error }, upload.status);
  if (!upload.file || upload.file.size === 0) return c.json({ error: "Choose a file to add." }, 400);
  const note = upload.note.replace(/\u0000/g, "").trim();
  if (note.length > 300) return c.json({ error: "Keep the note under 300 characters." }, 400);
  let raw: unknown = [];
  try {
    raw = upload.rows ? JSON.parse(upload.rows) : [];
  } catch {
    raw = null;
  }
  if (!Array.isArray(raw)) return c.json({ error: "The units in that file could not be read." }, 400);
  if (raw.length > INVENTORY_UNITS_MOST) return c.json({ error: `List up to ${INVENTORY_UNITS_MOST.toLocaleString("en-US")} units at a time.` }, 400);
  const checked = parseInventoryRows(raw);
  const added = await addInventoryFile(
    a.org.id,
    a.viewer,
    a.actor,
    { name: upload.file.name, bytes: new Uint8Array(await upload.file.arrayBuffer()), note: note || null },
    checked.rows
  );
  if ("refused" in added) return c.json({ error: added.refused }, added.status);
  return c.json({ ...added, problems: [...checked.problems, ...added.problems] }, 201);
});

staffInventoryRoute.get("/:slug/staff-inventory/files/:id", async (c) => {
  const a = await access(c);
  if (a instanceof Response) return a;
  const file = await inventoryFileBytes(a.org.id, c.req.param("id"));
  if (!file) return c.json({ error: "File not found" }, 404);
  const ascii = file.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  // Always a download, never shown inline: a file is never run as a page here.
  return c.body(new Uint8Array(file.bytes), 200, {
    "content-type": file.mime,
    "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });
});

staffInventoryRoute.delete("/:slug/staff-inventory/files/:id", async (c) => {
  const a = await writer(c);
  if (a instanceof Response) return a;
  const done = await removeInventoryFile(a.org.id, a.viewer, a.actor, c.req.param("id"));
  if (!done) return c.json({ error: "File not found" }, 404);
  return "refused" in done ? c.json({ error: done.refused }, done.status) : c.json(done);
});

async function saveUnit(c: Context, id: string | null) {
  const a = await writer(c);
  if (a instanceof Response) return a;
  const parsed = parseInventoryUnit(await json(c));
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const unit = id === null ? await addInventoryUnit(a.org.id, a.viewer, a.actor, parsed.value) : await changeInventoryUnit(a.org.id, a.viewer, a.actor, id, parsed.value);
  if (!unit) return c.json({ error: "Unit not found" }, 404);
  return "refused" in unit ? c.json({ error: unit.refused }, unit.status) : c.json({ unit }, id === null ? 201 : 200);
}
staffInventoryRoute.post("/:slug/staff-inventory/units", (c) => saveUnit(c, null));
staffInventoryRoute.put("/:slug/staff-inventory/units/:id", (c) => saveUnit(c, c.req.param("id")));

staffInventoryRoute.delete("/:slug/staff-inventory/units/:id", async (c) => {
  const a = await writer(c);
  if (a instanceof Response) return a;
  const done = await removeInventoryUnit(a.org.id, a.viewer, a.actor, c.req.param("id"));
  if (!done) return c.json({ error: "Unit not found" }, 404);
  return "refused" in done ? c.json({ error: done.refused }, done.status) : c.json(done);
});
