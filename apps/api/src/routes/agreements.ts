import { Hono, type Context } from "hono";
import { parseTemplate, type DocumentKind } from "@nexus/shared";
import {
  addDocument,
  agreementTemplates,
  dealAgreements,
  documentFile,
  findOrganizationBySlug,
  listDocuments,
  removeDocument,
  replaceDocument,
  saveAgreementTemplate,
  sendAgreement,
  startAgreement,
  updateAgreement,
  voidAgreement,
  type Actor,
  type DocumentOwner,
  type Viewer,
} from "@nexus/db";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";
import { readDocumentUpload } from "../lib/document-upload.js";

/**
 * Customer documents, agreement forms (A / B / F and the business's own) and
 * agreements on a deal (16 Dec 2026). Signing itself is public: agreements-public.ts.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */
export const agreementsRoute = new Hono();

const scopeOf = (c: Context) => (c.get("scope") as SessionScope | undefined) ?? { sub: "unknown", role: "employee" as const };
const isAdmin = (scope: SessionScope) => scope.role === "operator" || seesWholeBusiness(scope);
const viewerOf = (scope: SessionScope): Viewer =>
  scope.role === "operator" ? { employeeId: null, seesAll: true } : { employeeId: scope.employeeId ?? null, seesAll: seesWholeBusiness(scope) };
const actorOf = (scope: SessionScope): Actor | null =>
  scope.role === "operator" ? (scope.adminId ? { adminId: scope.adminId } : null) : scope.employeeId ? { employeeId: scope.employeeId } : null;

const ADMINS_ONLY = "Only an admin can change the agreement forms.";
const NOT_YOURS = "That is not yours to see.";
const OWNER_KINDS = new Set(["contact", "unit"]);

async function body(c: Context): Promise<Record<string, unknown>> {
  const raw = await c.req.json().catch(() => null);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}
const ownerOf = (c: Context): DocumentOwner | null => {
  const kind = c.req.param("kind") ?? "";
  return OWNER_KINDS.has(kind) ? { kind: kind as DocumentOwner["kind"], id: c.req.param("ownerId") ?? "" } : null;
};
/** A file name in a download header: plain ASCII for old browsers, the real name for the rest. */
function attachment(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

// ---------------------------------------------------------------- documents

agreementsRoute.get("/:slug/documents/:kind/:ownerId", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const owner = ownerOf(c);
  if (!owner) return c.json({ error: "Not found" }, 404);
  const documents = await listDocuments(org.id, viewerOf(scopeOf(c)), owner);
  return documents ? c.json({ documents }) : c.json({ error: NOT_YOURS }, 404);
});

agreementsRoute.post("/:slug/documents/:kind/:ownerId", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const owner = ownerOf(c);
  if (!owner) return c.json({ error: "Not found" }, 404);
  const scope = scopeOf(c);
  const actor = actorOf(scope);
  if (!actor) return c.json({ error: "Sign in again to add a document." }, 403);
  const upload = await readDocumentUpload(c);
  if (!upload.ok) return c.json({ error: upload.error }, upload.status);
  if (!upload.file) return c.json({ error: "Choose a file to add." }, 400);
  const added = await addDocument(org.id, actor, viewerOf(scope), owner, {
    kind: upload.kind as DocumentKind,
    fileName: upload.file.name,
    bytes: new Uint8Array(await upload.file.arrayBuffer()),
  });
  if (!added) return c.json({ error: NOT_YOURS }, 404);
  if ("refused" in added) return c.json({ error: added.refused }, 400);
  return c.json({ document: added.document }, 201);
});

agreementsRoute.get("/:slug/documents/:id", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const file = await documentFile(org.id, viewerOf(scopeOf(c)), c.req.param("id"));
  if (!file) return c.json({ error: NOT_YOURS }, 404);
  // Always a download, never shown inline: a document is never run as a page here.
  return c.body(file.bytes, 200, {
    "content-type": file.mime,
    "content-disposition": attachment(file.fileName),
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  });
});

/** Replace a file with a new version (17 Dec 2026): an admin or whoever added it. */
agreementsRoute.put("/:slug/documents/:id/file", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const scope = scopeOf(c);
  const actor = actorOf(scope);
  if (!actor) return c.json({ error: "Sign in again to replace a document." }, 403);
  const upload = await readDocumentUpload(c);
  if (!upload.ok) return c.json({ error: upload.error }, upload.status);
  if (!upload.file) return c.json({ error: "Choose a file to put in its place." }, 400);
  const replaced = await replaceDocument(org.id, actor, viewerOf(scope), c.req.param("id"), {
    fileName: upload.file.name,
    bytes: new Uint8Array(await upload.file.arrayBuffer()),
  });
  if (!replaced) return c.json({ error: NOT_YOURS }, 404);
  if ("refused" in replaced) return c.json({ error: replaced.refused }, 400);
  return c.json({ document: replaced.document });
});

agreementsRoute.delete("/:slug/documents/:id", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const scope = scopeOf(c);
  const actor = actorOf(scope);
  if (!actor) return c.json({ error: "Sign in again to remove a document." }, 403);
  const removed = await removeDocument(org.id, viewerOf(scope), actor, c.req.param("id"));
  return removed ? c.json({ ok: true }) : c.json({ error: "Only an admin or whoever added it can remove a document." }, 403);
});

// ---------------------------------------------------------------- forms

agreementsRoute.get("/:slug/agreement-templates", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  return c.json({ templates: await agreementTemplates(org.id), admin: isAdmin(scopeOf(c)) });
});

async function saveTemplate(c: Context, templateId: string | null) {
  const org = await findOrganizationBySlug(c.req.param("slug") ?? "");
  if (!org) return c.json({ error: "Organization not found" }, 404);
  if (!isAdmin(scopeOf(c))) return c.json({ error: ADMINS_ONLY }, 403);
  const raw = await body(c);
  const parsed = parseTemplate(raw);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  const saved = await saveAgreementTemplate(org.id, templateId, { ...parsed.template, active: raw.active !== false });
  return saved ? c.json({ template: saved }, templateId ? 200 : 201) : c.json({ error: "That form is not in this business." }, 404);
}
agreementsRoute.post("/:slug/agreement-templates", (c) => saveTemplate(c, null));
agreementsRoute.patch("/:slug/agreement-templates/:id", (c) => saveTemplate(c, c.req.param("id")));

// ---------------------------------------------------------------- agreements

agreementsRoute.get("/:slug/deals/:dealId/agreements", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const agreements = await dealAgreements(org.id, viewerOf(scopeOf(c)), c.req.param("dealId"));
  return agreements ? c.json({ agreements }) : c.json({ error: NOT_YOURS }, 404);
});

agreementsRoute.post("/:slug/deals/:dealId/agreements", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const scope = scopeOf(c);
  const actor = actorOf(scope);
  if (!actor) return c.json({ error: "Sign in again to start an agreement." }, 403);
  const { templateId } = await body(c);
  if (typeof templateId !== "string" || !templateId) return c.json({ error: "Pick a form." }, 400);
  const made = await startAgreement(org.id, actor, viewerOf(scope), c.req.param("dealId"), templateId);
  if (!made) return c.json({ error: NOT_YOURS }, 404);
  if ("refused" in made) return c.json({ error: made.refused }, 400);
  return c.json({ agreement: made }, 201);
});

agreementsRoute.patch("/:slug/agreements/:id", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const { values, signers } = await body(c);
  const changed = await updateAgreement(org.id, viewerOf(scopeOf(c)), c.req.param("id"), { values, signers });
  if (!changed) return c.json({ error: NOT_YOURS }, 404);
  if ("refused" in changed) return c.json({ error: changed.refused }, 400);
  return c.json({ agreement: changed });
});

agreementsRoute.post("/:slug/agreements/:id/send", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const sent = await sendAgreement(org.id, viewerOf(scopeOf(c)), c.req.param("id"));
  if (!sent) return c.json({ error: NOT_YOURS }, 404);
  if ("refused" in sent) return c.json({ error: sent.refused }, 400);
  return c.json({ agreement: sent });
});

agreementsRoute.post("/:slug/agreements/:id/void", async (c) => {
  const org = await findOrganizationBySlug(c.req.param("slug"));
  if (!org) return c.json({ error: "Organization not found" }, 404);
  const voided = await voidAgreement(org.id, viewerOf(scopeOf(c)), c.req.param("id"));
  return voided ? c.json({ ok: true }) : c.json({ error: "Only a draft or a sent agreement can be voided — a signed one stays." }, 400);
});
