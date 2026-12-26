import { createHash, randomBytes } from "node:crypto";
import {
  AGREEMENT_LINK_DAYS,
  BUILT_IN_TEMPLATES,
  DOCUMENT_MAX_BYTES,
  DOCUMENTS_PER_OWNER,
  cleanFileName,
  fillFields,
  inJurisPrimeFamily,
  isKindFor,
  missingRequired,
  parseFieldValues,
  parseSigners,
  sniffDocument,
  termsReady,
  type Agreement,
  type AgreementField,
  type AgreementForSigning,
  type AgreementStatus,
  type AgreementTemplate,
  type CustomerDocument,
  type DocumentKind,
  type DocumentMime,
  type TemplateField,
} from "@nexus/shared";
import { getPool, withAllTenants, withServingTenant, withTenant } from "./client.js";
import { contactServedBy } from "./contacts.js";
import type { Actor, Viewer } from "./workflow-board.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Customer documents and agreements with e-sign (16 Dec 2026).
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */

const newToken = () => randomBytes(32).toString("base64url");
const employeeOf = (a: Actor) => ("employeeId" in a ? a.employeeId : null);
const adminOf = (a: Actor) => ("adminId" in a ? a.adminId : null);
const me = (v: Viewer) => v.employeeId ?? null;
const iso = (v: Date | string | null) => (v === null ? null : (v instanceof Date ? v : new Date(v)).toISOString());

// ---------------------------------------------------------------- documents

export type DocumentOwner = { kind: "contact" | "unit"; id: string };
export type DocumentUpload = { kind: string; fileName: string; bytes: Uint8Array };

/** Whether the viewer may see a customer's or a unit's papers: an admin, the customer's agent, a deal's agent, the unit's agent. */
async function mayUse(organizationId: string, viewer: Viewer, owner: DocumentOwner): Promise<boolean> {
  const pool = getPool();
  if (owner.kind === "contact") {
    const { rows } = await pool.query<{ owner_employee_id: string | null; deal_agent: boolean }>(
      `select ct.owner_employee_id,
              exists (select 1 from property_deals d
                       where d.contact_id = ct.id and d.organization_id = $1 and d.agent_employee_id = $3::uuid) as deal_agent
         from contacts ct
        where ct.id = $2 and ${contactServedBy("$1")}`,
      [organizationId, owner.id, me(viewer)]
    );
    const c = rows[0];
    return !!c && (viewer.seesAll || (!!me(viewer) && (c.owner_employee_id === me(viewer) || c.deal_agent)));
  }
  const { rows } = await pool.query<{ agent_employee_id: string | null }>(
    `select agent_employee_id from property_units where id = $2 and organization_id = $1`,
    [organizationId, owner.id]
  );
  const u = rows[0];
  return !!u && (viewer.seesAll || (!!me(viewer) && u.agent_employee_id === me(viewer)));
}

type DocRow = {
  id: string;
  kind: DocumentKind;
  file_name: string;
  mime: DocumentMime;
  size_bytes: number;
  uploaded_by_employee_id: string | null;
  uploader: string | null;
  created_at: Date;
  client_file_id?: string | null;
  label?: string | null;
};
const DOC_FIELDS = `d.id, d.kind, d.file_name, d.mime, d.size_bytes, d.uploaded_by_employee_id, e.full_name as uploader, d.created_at, d.client_file_id, d.label`;
const toDocument = (r: DocRow, viewer: Viewer): CustomerDocument => ({
  id: r.id,
  kind: r.kind,
  fileName: r.file_name,
  mime: r.mime,
  sizeBytes: r.size_bytes,
  uploadedBy: r.uploader,
  createdAt: iso(r.created_at)!,
  // Only the AI desk manager's documents (migration 139) carry these.
  ...(r.client_file_id ? { clientFileId: r.client_file_id } : {}),
  ...(r.label ? { label: r.label } : {}),
  canRemove: viewer.seesAll || (!!me(viewer) && r.uploaded_by_employee_id === me(viewer)),
});
const ownerColumn = (o: DocumentOwner) => (o.kind === "contact" ? "contact_id" : "unit_id");

export async function addDocument(
  organizationId: string,
  actor: Actor,
  viewer: Viewer,
  owner: DocumentOwner,
  file: DocumentUpload
): Promise<{ document: CustomerDocument } | { refused: string } | null> {
  return withTenant(organizationId, async () => {
    if (!(await mayUse(organizationId, viewer, owner))) return null;
    if (!isKindFor(owner.kind, file.kind)) return { refused: "That kind of document does not belong here." };
    if (file.bytes.byteLength === 0 || file.bytes.byteLength > DOCUMENT_MAX_BYTES) return { refused: "A document can be at most 10 MB." };
    const mime = sniffDocument(file.bytes);
    if (!mime) return { refused: "Only PDF, JPEG, PNG or WebP files can be kept." };
    const pool = getPool();
    const col = ownerColumn(owner);
    const { rows: n } = await pool.query<{ n: number }>(
      `select count(*)::int as n from customer_documents where organization_id = $1 and ${col} = $2 and removed_at is null`,
      [organizationId, owner.id]
    );
    if ((n[0]?.n ?? 0) >= DOCUMENTS_PER_OWNER) {
      return { refused: `A customer or unit keeps at most ${DOCUMENTS_PER_OWNER} documents — remove one first.` };
    }
    const { rows } = await pool.query<DocRow>(
      `with d as (
         insert into customer_documents (organization_id, ${col}, kind, file_name, mime, size_bytes, bytes, uploaded_by_employee_id, uploaded_by_admin_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         returning *)
       select ${DOC_FIELDS} from d left join employees e on e.id = d.uploaded_by_employee_id`,
      [
        organizationId,
        owner.id,
        file.kind,
        cleanFileName(file.fileName, mime),
        mime,
        file.bytes.byteLength,
        Buffer.from(file.bytes),
        employeeOf(actor),
        adminOf(actor),
      ]
    );
    return { document: toDocument(rows[0], viewer) };
  });
}

/**
 * A document the AI desk manager took from a client's WhatsApp (23 Dec 2026):
 * no person uploaded it, and its business is the client file's own. Null, with
 * nothing kept, when the file is not this business's and this client's, the
 * business is outside the JurisPrime family, or the client is at the limit.
 */
export async function addAiDocument(
  organizationId: string,
  doc: {
    contactId: string;
    clientFileId: string;
    kind: DocumentKind;
    fileName: string;
    mime: DocumentMime;
    bytes: Uint8Array;
    label: string | null;
  }
): Promise<string | null> {
  if (doc.bytes.byteLength === 0 || doc.bytes.byteLength > DOCUMENT_MAX_BYTES) return null;
  return withServingTenant(organizationId, async () => {
    const pool = getPool();
    const { rows: orgs } = await pool.query<{ slug: string }>(`select slug from organizations where id = $1`, [organizationId]);
    if (!orgs[0] || !inJurisPrimeFamily(orgs[0].slug)) return null;
    const { rows } = await pool.query<{ id: string }>(
      `insert into customer_documents (organization_id, contact_id, client_file_id, kind, file_name, mime, size_bytes, bytes, label)
       select f.organization_id, f.contact_id, f.id, $4, $5, $6, $7, $8, $9
         from client_files f
        where f.organization_id = $1 and f.id = $2 and f.contact_id = $3
          and (select count(*) from customer_documents d
                where d.organization_id = $1 and d.contact_id = $3 and d.removed_at is null) < $10
       returning id`,
      [
        organizationId,
        doc.clientFileId,
        doc.contactId,
        doc.kind,
        cleanFileName(doc.fileName, doc.mime),
        doc.mime,
        doc.bytes.byteLength,
        Buffer.from(doc.bytes),
        doc.label?.slice(0, 80) ?? null,
        DOCUMENTS_PER_OWNER,
      ]
    );
    return rows[0]?.id ?? null;
  });
}

export async function listDocuments(organizationId: string, viewer: Viewer, owner: DocumentOwner): Promise<CustomerDocument[] | null> {
  if (!UUID.test(owner.id)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    if (!(await mayUse(organizationId, viewer, owner))) return null;
    const { rows } = await getPool().query<DocRow>(
      `select ${DOC_FIELDS} from customer_documents d left join employees e on e.id = d.uploaded_by_employee_id
        where d.organization_id = $1 and d.${ownerColumn(owner)} = $2 and d.removed_at is null
        order by d.created_at desc`,
      [organizationId, owner.id]
    );
    return rows.map((r) => toDocument(r, viewer));
  });
}

async function liveDocument(organizationId: string, documentId: string) {
  const { rows } = await getPool().query<{ contact_id: string | null; unit_id: string | null; uploaded_by_employee_id: string | null }>(
    `select contact_id, unit_id, uploaded_by_employee_id from customer_documents
      where id = $2 and organization_id = $1 and removed_at is null`,
    [organizationId, documentId]
  );
  const d = rows[0];
  if (!d) return null;
  const owner: DocumentOwner = d.contact_id ? { kind: "contact", id: d.contact_id } : { kind: "unit", id: d.unit_id! };
  return { ...d, owner };
}

export async function documentFile(
  organizationId: string,
  viewer: Viewer,
  documentId: string
): Promise<{ fileName: string; mime: DocumentMime; bytes: Uint8Array<ArrayBuffer> } | null> {
  if (!UUID.test(documentId)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    const d = await liveDocument(organizationId, documentId);
    if (!d || !(await mayUse(organizationId, viewer, d.owner))) return null;
    const { rows } = await getPool().query<{ file_name: string; mime: DocumentMime; bytes: Buffer }>(
      `select file_name, mime, bytes from customer_documents where id = $1`,
      [documentId]
    );
    return rows[0] ? { fileName: rows[0].file_name, mime: rows[0].mime, bytes: new Uint8Array(rows[0].bytes) } : null;
  });
}

/** Remove (keep the row, stop serving it): an admin or whoever added it. */
export async function removeDocument(organizationId: string, viewer: Viewer, actor: Actor, documentId: string): Promise<boolean> {
  if (!UUID.test(documentId)) return false; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    const d = await liveDocument(organizationId, documentId);
    if (!d || !(await mayUse(organizationId, viewer, d.owner))) return false;
    if (!viewer.seesAll && d.uploaded_by_employee_id !== me(viewer)) return false;
    const { rowCount } = await getPool().query(
      `update customer_documents set removed_at = now(), removed_by_employee_id = $3, removed_by_admin_id = $4
        where id = $2 and organization_id = $1 and removed_at is null`,
      [organizationId, documentId, employeeOf(actor), adminOf(actor)]
    );
    return (rowCount ?? 0) === 1;
  });
}

/**
 * Replace a file with a new version (17 Dec 2026): an admin or whoever added
 * it. The new file keeps the old one's kind and place; the old row is kept,
 * marked removed, in the same statement, so a swap never counts against the
 * 50-document limit and never leaves both or neither.
 */
export async function replaceDocument(
  organizationId: string,
  actor: Actor,
  viewer: Viewer,
  documentId: string,
  file: { fileName: string; bytes: Uint8Array }
): Promise<{ document: CustomerDocument } | { refused: string } | null> {
  if (!UUID.test(documentId)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    const d = await liveDocument(organizationId, documentId);
    if (!d || !(await mayUse(organizationId, viewer, d.owner))) return null;
    if (!viewer.seesAll && d.uploaded_by_employee_id !== me(viewer)) {
      return { refused: "Only an admin or whoever added it can replace a document." };
    }
    if (file.bytes.byteLength === 0 || file.bytes.byteLength > DOCUMENT_MAX_BYTES) return { refused: "A document can be at most 10 MB." };
    const mime = sniffDocument(file.bytes);
    if (!mime) return { refused: "Only PDF, JPEG, PNG or WebP files can be kept." };
    const { rows } = await getPool().query<DocRow>(
      `with old as (
         update customer_documents set removed_at = now(), removed_by_employee_id = $3, removed_by_admin_id = $4
          where id = $2 and organization_id = $1 and removed_at is null
          returning contact_id, unit_id, kind, client_file_id, label),
       d as (
         insert into customer_documents (organization_id, contact_id, unit_id, kind, file_name, mime, size_bytes, bytes, uploaded_by_employee_id, uploaded_by_admin_id, client_file_id, label)
         select $1, old.contact_id, old.unit_id, old.kind, $5, $6, $7, $8, $3, $4, old.client_file_id, old.label from old
         returning *)
       select ${DOC_FIELDS} from d left join employees e on e.id = d.uploaded_by_employee_id`,
      [
        organizationId,
        documentId,
        employeeOf(actor),
        adminOf(actor),
        cleanFileName(file.fileName, mime),
        mime,
        file.bytes.byteLength,
        Buffer.from(file.bytes),
      ]
    );
    return rows[0] ? { document: toDocument(rows[0], viewer) } : null;
  });
}

// ---------------------------------------------------------------- templates

type TemplateRow = {
  id: string;
  code: "A" | "B" | "F" | null;
  name: string;
  fields: TemplateField[];
  signer_roles: string[];
  terms: string;
  active: boolean;
};
const TEMPLATE_FIELDS = `id, code, name, fields, signer_roles, terms, active`;
const toTemplate = (r: TemplateRow): AgreementTemplate => ({
  id: r.id,
  code: r.code,
  name: r.name,
  fields: r.fields,
  signerRoles: r.signer_roles,
  terms: r.terms,
  active: r.active,
  termsReady: termsReady(r.terms),
});

/** The business's templates; Form A, B and F are made the first time they are asked for. */
export async function agreementTemplates(organizationId: string): Promise<AgreementTemplate[]> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    for (const t of BUILT_IN_TEMPLATES) {
      await pool.query(
        `insert into agreement_templates (organization_id, code, name, fields, signer_roles, terms)
         values ($1, $2, $3, $4::jsonb, $5, $6)
         on conflict (organization_id, code) where code is not null do nothing`,
        [organizationId, t.code, t.name, JSON.stringify(t.fields), t.signerRoles, t.terms]
      );
    }
    const { rows } = await pool.query<TemplateRow>(
      `select ${TEMPLATE_FIELDS} from agreement_templates where organization_id = $1 order by code nulls last, name`,
      [organizationId]
    );
    return rows.map(toTemplate);
  });
}

export type TemplateInput = { name: string; fields: TemplateField[]; signerRoles: string[]; terms: string; active: boolean };

/** The form builder's save: a new template (id null) or an edit. Agreements already made keep their own copy. */
export async function saveAgreementTemplate(organizationId: string, templateId: string | null, t: TemplateInput): Promise<AgreementTemplate | null> {
  if (templateId !== null && !UUID.test(templateId)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    const params = [organizationId, t.name, JSON.stringify(t.fields), t.signerRoles, t.terms, t.active];
    const { rows } = templateId
      ? await getPool().query<TemplateRow>(
          `update agreement_templates set name = $2, fields = $3::jsonb, signer_roles = $4, terms = $5, active = $6, updated_at = now()
            where organization_id = $1 and id = $7
            returning ${TEMPLATE_FIELDS}`,
          [...params, templateId]
        )
      : await getPool().query<TemplateRow>(
          `insert into agreement_templates (organization_id, name, fields, signer_roles, terms, active)
           values ($1, $2, $3::jsonb, $4, $5, $6)
           returning ${TEMPLATE_FIELDS}`,
          params
        );
    return rows[0] ? toTemplate(rows[0]) : null;
  });
}

// ---------------------------------------------------------------- agreements

type AgreementRow = {
  id: string;
  title: string;
  status: AgreementStatus;
  fields: AgreementField[];
  terms: string;
  view_token: string;
  created_at: Date;
  sent_at: Date | null;
  signed_at: Date | null;
  created_by_employee_id: string | null;
  deal_agent: string | null;
};
type SignerRow = {
  id: string;
  agreement_id: string;
  role: string;
  name: string;
  phone: string | null;
  email: string | null;
  token: string;
  opened_at: Date | null;
  signed_at: Date | null;
  typed_name: string | null;
  has_signature: boolean;
};
const AGREEMENT_FIELDS = `a.id, a.title, a.status, a.fields, a.terms, a.view_token, a.created_at, a.sent_at, a.signed_at,
  a.created_by_employee_id, d.agent_employee_id as deal_agent`;
const SIGNER_FIELDS = `s.id, s.agreement_id, s.role, s.name, s.phone, s.email, s.token, s.opened_at, s.signed_at, s.typed_name,
  (s.signature is not null) as has_signature`;

const canChange = (r: AgreementRow, viewer: Viewer) =>
  viewer.seesAll || (!!me(viewer) && (r.created_by_employee_id === me(viewer) || r.deal_agent === me(viewer)));

async function loadAgreements(organizationId: string, viewer: Viewer, where: string, params: unknown[]): Promise<Agreement[]> {
  const pool = getPool();
  const { rows } = await pool.query<AgreementRow>(
    `select ${AGREEMENT_FIELDS} from agreements a left join property_deals d on d.id = a.deal_id
      where a.organization_id = $1 and ${where} order by a.created_at desc`,
    [organizationId, ...params]
  );
  if (rows.length === 0) return [];
  const { rows: signers } = await pool.query<SignerRow>(
    `select ${SIGNER_FIELDS} from agreement_signers s where s.agreement_id = any($1::uuid[]) order by s.position`,
    [rows.map((r) => r.id)]
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    fields: r.fields,
    terms: r.terms,
    createdAt: iso(r.created_at)!,
    sentAt: iso(r.sent_at),
    signedAt: iso(r.signed_at),
    viewUrl: `/agreement/${r.view_token}`,
    canChange: canChange(r, viewer),
    signers: signers
      .filter((s) => s.agreement_id === r.id)
      .map((s) => ({
        id: s.id,
        role: s.role,
        name: s.name,
        phone: s.phone,
        email: s.email,
        signedAt: iso(s.signed_at),
        openedAt: iso(s.opened_at),
        // Only until the signer has it open: then it is theirs alone (QA S8).
        url: r.status === "sent" && !s.signed_at && !s.opened_at ? `/sign/${s.token}` : null,
      })),
  }));
}
const loadOne = async (organizationId: string, viewer: Viewer, agreementId: string) =>
  (await loadAgreements(organizationId, viewer, "a.id = $2", [agreementId]))[0] ?? null;

async function dealSeen(organizationId: string, viewer: Viewer, dealId: string): Promise<boolean> {
  const { rows } = await getPool().query<{ agent_employee_id: string | null }>(
    `select agent_employee_id from property_deals where id = $2 and organization_id = $1`,
    [organizationId, dealId]
  );
  return !!rows[0] && (viewer.seesAll || (!!me(viewer) && rows[0].agent_employee_id === me(viewer)));
}

export async function dealAgreements(organizationId: string, viewer: Viewer, dealId: string): Promise<Agreement[] | null> {
  if (!UUID.test(dealId)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    if (!(await dealSeen(organizationId, viewer, dealId))) return null;
    return loadAgreements(organizationId, viewer, "a.deal_id = $2", [dealId]);
  });
}

type DealFacts = {
  contact_id: string | null;
  client_name: string | null;
  client_phone: string | null;
  client_email: string | null;
  agent_name: string | null;
  agent_brn: string | null;
  agent_phone: string | null;
  agency_name: string;
  agency_orn: string | null;
  timezone: string | null;
  unit_id: string | null;
  reference: string | null;
  building: string | null;
  community: string | null;
  property_type: string | null;
  bedrooms: number | null;
  size_sqft: string | null;
  price_aed: string | null;
  owner_name: string | null;
  owner_phone: string | null;
  owner_email: string | null;
};

const DEAL_FACTS = `
  select d.contact_id, c.display_name as client_name, c.wa_id as client_phone,
         case when c.channel = 'email' then c.external_id end as client_email,
         e.full_name as agent_name, e.brn as agent_brn, e.whatsapp_number as agent_phone,
         o.name as agency_name, ps.orn as agency_orn, o.timezone,
         u.id as unit_id, u.reference, u.building, u.community, u.property_type, u.bedrooms,
         u.size_sqft::text as size_sqft, u.price_aed::text as price_aed,
         -- A colleague's live listing may be on this deal; its owner stays the
         -- colleague's, as on the board, so the form leaves them blank (26 Dec 2026).
         case when own.seen then oc.display_name end as owner_name, case when own.seen then oc.wa_id end as owner_phone,
         case when own.seen and oc.channel = 'email' then oc.external_id end as owner_email
    from property_deals d
    join organizations o on o.id = d.organization_id
    left join contacts c on c.id = d.contact_id
    left join employees e on e.id = d.agent_employee_id
    left join portal_settings ps on ps.organization_id = d.organization_id
    left join lateral (
      select u.* from property_deal_units du join property_units u on u.id = du.unit_id
       where du.deal_id = d.id order by du.added_at limit 1) u on true
    left join contacts oc on oc.id = u.owner_contact_id
    left join lateral (
      select ($3::boolean or u.agent_employee_id = $4::uuid or u.created_by_employee_id = $4::uuid or oc.owner_employee_id = $4::uuid) as seen) own on true
   where d.id = $2 and d.organization_id = $1`;

const digits = (v: string | null) => (v ? v.replace(/\D/g, "") || null : null);
const plainNumber = (v: string | null) => (v === null ? null : String(Number(v)));

/** Start an agreement on a deal from a template: fields and signers filled from the card. */
export async function startAgreement(
  organizationId: string,
  actor: Actor,
  viewer: Viewer,
  dealId: string,
  templateId: string
): Promise<Agreement | { refused: string } | null> {
  if (!UUID.test(dealId) || !UUID.test(templateId)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    if (!(await dealSeen(organizationId, viewer, dealId))) return null;
    const pool = getPool();
    const { rows: tr } = await pool.query<TemplateRow>(
      `select ${TEMPLATE_FIELDS} from agreement_templates where id = $2 and organization_id = $1`,
      [organizationId, templateId]
    );
    const template = tr[0];
    if (!template || !template.active) return { refused: "That form is not in use." };
    const { rows } = await pool.query<DealFacts>(DEAL_FACTS, [organizationId, dealId, viewer.seesAll, me(viewer)]);
    const f = rows[0];
    if (!f) return null;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: f.timezone || "Asia/Dubai" }).format(new Date());
    const fields = fillFields(template.fields, {
      agreement_date: today,
      agency_name: f.agency_name,
      agency_orn: f.agency_orn,
      agent_name: f.agent_name,
      agent_brn: f.agent_brn,
      client_name: f.client_name,
      client_phone: f.client_phone,
      client_email: f.client_email,
      owner_name: f.owner_name,
      owner_phone: f.owner_phone,
      unit_reference: f.reference,
      building: f.building,
      community: f.community,
      property_type: f.property_type,
      bedrooms: f.bedrooms,
      size_sqft: plainNumber(f.size_sqft),
      price_aed: plainNumber(f.price_aed),
    });
    const person = (role: string) => {
      const r = role.toLowerCase();
      if (/buyer|tenant|client/.test(r)) return { name: f.client_name, phone: f.client_phone, email: f.client_email };
      if (/owner|seller|landlord/.test(r)) return { name: f.owner_name, phone: f.owner_phone, email: f.owner_email };
      if (/agent/.test(r)) return { name: f.agent_name, phone: digits(f.agent_phone), email: null };
      return { name: null, phone: null, email: null };
    };
    const { rows: made } = await pool.query<{ id: string }>(
      `insert into agreements (organization_id, template_id, title, deal_id, unit_id, contact_id, fields, terms, view_token,
                               created_by_employee_id, created_by_admin_id)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11) returning id`,
      [
        organizationId,
        template.id,
        template.name,
        dealId,
        f.unit_id,
        f.contact_id,
        JSON.stringify(fields),
        template.terms,
        newToken(),
        employeeOf(actor),
        adminOf(actor),
      ]
    );
    const agreementId = made[0].id;
    for (const [i, role] of template.signer_roles.entries()) {
      const p = person(role);
      // A role nobody on the card fills is named after itself until the agent writes the person in;
      // sending refuses it while it still is.
      await pool.query(
        `insert into agreement_signers (organization_id, agreement_id, position, role, name, phone, email, token)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [organizationId, agreementId, i, role, (p.name ?? "").trim().slice(0, 100) || role, p.phone, p.email, newToken()]
      );
    }
    return loadOne(organizationId, viewer, agreementId);
  });
}

async function agreementRow(organizationId: string, agreementId: string) {
  const { rows } = await getPool().query<AgreementRow>(
    `select ${AGREEMENT_FIELDS} from agreements a left join property_deals d on d.id = a.deal_id
      where a.organization_id = $1 and a.id = $2`,
    [organizationId, agreementId]
  );
  return rows[0] ?? null;
}
const SENT = "This agreement has been sent for signing and can no longer be changed.";

/** Correct a draft's values or signers. */
export async function updateAgreement(
  organizationId: string,
  viewer: Viewer,
  agreementId: string,
  change: { values?: unknown; signers?: unknown }
): Promise<Agreement | { refused: string } | null> {
  if (!UUID.test(agreementId)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const row = await agreementRow(organizationId, agreementId);
    if (!row || !canChange(row, viewer)) return null;
    if (row.status !== "draft") return { refused: SENT };
    if (change.values !== undefined) {
      const parsed = parseFieldValues(row.fields, change.values);
      if ("error" in parsed) return { refused: parsed.error };
      await pool.query(`update agreements set fields = $2::jsonb where id = $1 and status = 'draft'`, [agreementId, JSON.stringify(parsed.fields)]); // QA m9
    }
    if (change.signers !== undefined) {
      const { rows: roles } = await pool.query<{ role: string }>(
        `select role from agreement_signers where agreement_id = $1 order by position`,
        [agreementId]
      );
      const parsed = parseSigners(change.signers, roles.map((r) => r.role));
      if ("error" in parsed) return { refused: parsed.error };
      for (const s of parsed.signers) {
        await pool.query(
          `update agreement_signers s set name = $3, phone = $4, email = $5
            where s.agreement_id = $1 and s.role = $2 and exists (select 1 from agreements a where a.id = $1 and a.status = 'draft')`,
          [agreementId, s.role, s.name, s.phone, s.email]
        );
      }
    }
    return loadOne(organizationId, viewer, agreementId);
  });
}

/** Freeze a complete draft and open its signing links. */
export async function sendAgreement(organizationId: string, viewer: Viewer, agreementId: string): Promise<Agreement | { refused: string } | null> {
  if (!UUID.test(agreementId)) return null; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const row = await agreementRow(organizationId, agreementId);
    if (!row || !canChange(row, viewer)) return null;
    if (row.status !== "draft") return { refused: SENT };
    if (!termsReady(row.terms)) {
      // A draft started before an admin pasted the form's terms takes them now (QA W1).
      const { rows: t } = await pool.query<{ terms: string }>(
        `select t.terms from agreements a join agreement_templates t on t.id = a.template_id where a.id = $1`,
        [agreementId]
      );
      if (t[0] && termsReady(t[0].terms)) {
        await pool.query(`update agreements set terms = $2 where id = $1 and status = 'draft'`, [agreementId, t[0].terms]);
        row.terms = t[0].terms;
      }
    }
    if (!termsReady(row.terms)) {
      return { refused: "The terms are not filled in yet — an admin pastes them into this form's template (Agreements → Templates)." };
    }
    const missing = missingRequired(row.fields);
    if (missing.length) return { refused: `Fill in: ${missing.join(", ")}.` };
    const { rows: signers } = await pool.query<{ role: string; name: string; phone: string | null; email: string | null }>(
      `select role, name, phone, email from agreement_signers where agreement_id = $1 order by position`,
      [agreementId]
    );
    for (const s of signers) {
      if (s.name === s.role) return { refused: `Give the ${s.role}'s name.` };
      if (!s.phone && !s.email) return { refused: `Give the ${s.role}'s phone or email, so the link can reach them.` };
    }
    const hash = createHash("sha256")
      .update(JSON.stringify({ title: row.title, fields: row.fields.map((x) => [x.label, x.value]), terms: row.terms }))
      .digest("hex");
    await pool.query(`update agreements set status = 'sent', sent_at = now(), content_hash = $2 where id = $1 and status = 'draft'`, [agreementId, hash]);
    await pool.query(`update agreement_signers set expires_at = now() + make_interval(days => $2) where agreement_id = $1`, [
      agreementId,
      AGREEMENT_LINK_DAYS,
    ]);
    return loadOne(organizationId, viewer, agreementId);
  });
}

/** Void a draft or sent agreement; its links stop working. A signed one stays signed. */
export async function voidAgreement(organizationId: string, viewer: Viewer, agreementId: string): Promise<boolean> {
  if (!UUID.test(agreementId)) return false; // a bad id in the address finds nothing (QA S1)
  return withTenant(organizationId, async () => {
    const row = await agreementRow(organizationId, agreementId);
    if (!row || !canChange(row, viewer)) return false;
    const { rowCount } = await getPool().query(
      `update agreements set status = 'void', voided_at = now() where id = $1 and status in ('draft', 'sent')`,
      [agreementId]
    );
    return (rowCount ?? 0) === 1;
  });
}

// ---------------------------------------------------------------- the signer's side (no sign-in)

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

async function signingView(agreementId: string, myToken: string | null): Promise<AgreementForSigning> {
  const pool = getPool();
  const { rows } = await pool.query<{
    title: string;
    fields: AgreementField[];
    terms: string;
    status: AgreementStatus;
    content_hash: string | null;
    business: string;
  }>(
    `select a.title, a.fields, a.terms, a.status, a.content_hash, o.name as business
       from agreements a join organizations o on o.id = a.organization_id where a.id = $1`,
    [agreementId]
  );
  const a = rows[0];
  const { rows: signers } = await pool.query<SignerRow>(
    `select ${SIGNER_FIELDS} from agreement_signers s where s.agreement_id = $1 order by s.position`,
    [agreementId]
  );
  const mine = myToken ? signers.find((s) => s.token === myToken) : undefined;
  return {
    businessName: a.business,
    title: a.title,
    fields: a.fields,
    terms: a.terms,
    status: a.status,
    contentHash: a.content_hash,
    me: mine ? { role: mine.role, name: mine.name, signedAt: iso(mine.signed_at) } : null,
    signers: signers.map((s) => ({
      id: s.id,
      role: s.role,
      name: s.name,
      signedAt: iso(s.signed_at),
      typedName: s.typed_name,
      hasSignature: s.has_signature,
    })),
  };
}

async function signerByToken(token: string) {
  if (!TOKEN.test(token)) return null;
  const { rows } = await getPool().query<{ id: string; agreement_id: string; organization_id: string }>(
    `select s.id, s.agreement_id, s.organization_id
       from agreement_signers s join agreements a on a.id = s.agreement_id
      where s.token = $1 and a.status in ('sent', 'signed') and (s.expires_at > now() or s.signed_at is not null)`,
    [token]
  );
  return rows[0] ?? null;
}

/** A signer opens their link. Null for every reason it should not open. */
export async function agreementForSigner(token: string): Promise<{ organizationId: string; agreementId: string; view: AgreementForSigning } | null> {
  return withAllTenants("agreement signing link: the token names its business", async () => {
    const s = await signerByToken(token);
    if (!s) return null;
    return { organizationId: s.organization_id, agreementId: s.agreement_id, view: await signingView(s.agreement_id, token) };
  });
}

/**
 * The signing page, open in a person's browser, says so (QA m11: reading the
 * link no longer counts — a WhatsApp preview reads it too). From then on staff
 * no longer see that signer's link (QA S8).
 */
export async function markSignerOpened(token: string): Promise<boolean> {
  return withAllTenants("agreement signing link: opened", async () => {
    const s = await signerByToken(token);
    if (!s) return false;
    await getPool().query(`update agreement_signers set opened_at = coalesce(opened_at, now()) where id = $1`, [s.id]);
    return true;
  });
}

export type Signed = { complete: boolean; organizationId: string; title: string; signerName: string; notifyEmployeeId: string | null };

/** A signer signs. "signed" when they (or the agreement) already had; null when the link does not work. */
export async function signAgreement(
  token: string,
  signature: { typedName: string; png: string },
  context: { ip: string | null; userAgent: string | null }
): Promise<Signed | "signed" | null> {
  return withAllTenants("agreement signing link: the token names its business", async () => {
    const pool = getPool();
    const s = await signerByToken(token);
    if (!s) return null;
    // One signature at a time per agreement, so the last one is always seen as the last.
    const { rows: lock } = await pool.query<{ status: AgreementStatus; title: string; created_by_employee_id: string | null; deal_agent: string | null }>(
      `select a.status, a.title, a.created_by_employee_id, d.agent_employee_id as deal_agent
         from agreements a left join property_deals d on d.id = a.deal_id
        where a.id = $1 for update of a`,
      [s.agreement_id]
    );
    const a = lock[0];
    if (!a || a.status !== "sent") return a?.status === "signed" ? "signed" : null;
    const { rows: done } = await pool.query<{ typed_name: string }>(
      `update agreement_signers
          set signed_at = now(), typed_name = $2, signature = decode($3, 'base64'), signed_ip = $4, signed_user_agent = $5
        where id = $1 and signed_at is null
        returning typed_name`,
      [s.id, signature.typedName, signature.png, context.ip?.slice(0, 64) ?? null, context.userAgent?.slice(0, 300) ?? null]
    );
    if (done.length === 0) return "signed";
    const { rows: left } = await pool.query<{ n: number }>(
      `select count(*)::int as n from agreement_signers where agreement_id = $1 and signed_at is null`,
      [s.agreement_id]
    );
    const complete = (left[0]?.n ?? 1) === 0;
    if (complete) await pool.query(`update agreements set status = 'signed', signed_at = now() where id = $1 and status = 'sent'`, [s.agreement_id]);
    return {
      complete,
      organizationId: s.organization_id,
      title: a.title,
      signerName: done[0].typed_name,
      notifyEmployeeId: a.deal_agent ?? a.created_by_employee_id,
    };
  });
}

/** The copy for staff (the agreement's own view link): everything, with each signature. */
export async function agreementByViewToken(viewToken: string): Promise<AgreementForSigning | null> {
  if (!TOKEN.test(viewToken)) return null;
  return withAllTenants("agreement copy link: the token names its business", async () => {
    const { rows } = await getPool().query<{ id: string }>(`select id from agreements where view_token = $1 and status <> 'void'`, [viewToken]);
    return rows[0] ? signingView(rows[0].id, null) : null;
  });
}

/** A signer's drawn signature, for a page opened with any working link of the same agreement. */
export async function signatureImage(token: string, signerId: string): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!TOKEN.test(token) || !/^[0-9a-f-]{36}$/i.test(signerId)) return null;
  return withAllTenants("agreement signature: the token names its business", async () => {
    const pool = getPool();
    const viaView = await pool.query<{ id: string }>(`select id from agreements where view_token = $1 and status <> 'void'`, [token]);
    const agreementId = viaView.rows[0]?.id ?? (await signerByToken(token))?.agreement_id;
    if (!agreementId) return null;
    const { rows } = await pool.query<{ signature: Buffer | null }>(
      `select signature from agreement_signers where id = $1 and agreement_id = $2`,
      [signerId, agreementId]
    );
    return rows[0]?.signature ? new Uint8Array(rows[0].signature) : null;
  });
}
