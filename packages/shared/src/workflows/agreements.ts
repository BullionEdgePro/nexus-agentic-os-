/**
 * Customer documents and agreements with e-sign (16 Dec 2026): what a document
 * may be, the three built-in forms (A, B, F), the form builder's rules, the
 * fields an agreement fills from the card, its signers and a signature.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DOCUMENTS_PER_OWNER = 50;
export const CUSTOMER_DOCUMENT_KINDS = ["emirates_id", "passport", "visa", "offer", "contract", "title_deed", "noc", "other"] as const;
export const UNIT_DOCUMENT_KINDS = ["floor_plan", "brochure", "title_deed", "noc", "other"] as const;
export type DocumentKind = (typeof CUSTOMER_DOCUMENT_KINDS)[number] | (typeof UNIT_DOCUMENT_KINDS)[number];
export const DOCUMENT_KIND_WORDS: Record<DocumentKind, string> = {
  emirates_id: "Emirates ID",
  passport: "Passport",
  visa: "Visa",
  offer: "Offer",
  contract: "Contract",
  title_deed: "Title deed",
  noc: "NOC",
  floor_plan: "Floor plan",
  brochure: "Brochure",
  other: "Other",
};
export type DocumentMime = "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
const EXT: Record<DocumentMime, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export type CustomerDocument = {
  id: string;
  kind: DocumentKind;
  fileName: string;
  mime: DocumentMime;
  sizeBytes: number;
  uploadedBy: string | null;
  createdAt: string;
  /** The client file it was put on, and what it is: set on the AI desk manager's documents. */
  clientFileId?: string;
  label?: string;
  canRemove: boolean;
};

/** What a file really is, from its first bytes; null for anything else. */
export function sniffDocument(b: Uint8Array): DocumentMime | null {
  const at = (i: number, ...xs: number[]) => xs.every((x, j) => b[i + j] === x);
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return "application/pdf";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

/** A safe file name: no folders or control characters, at most 200 characters, the right extension. */
export function cleanFileName(raw: string, mime: DocumentMime): string {
  const base = (raw.split(/[\\/]/).pop() ?? "")
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const ext = EXT[mime];
  const stem = (base.replace(/\.[A-Za-z0-9]{1,5}$/, "") || "document").slice(0, 200 - ext.length - 1);
  return `${stem}.${ext}`;
}

export function isKindFor(owner: "contact" | "unit", kind: unknown): kind is DocumentKind {
  return ((owner === "contact" ? CUSTOMER_DOCUMENT_KINDS : UNIT_DOCUMENT_KINDS) as readonly unknown[]).includes(kind);
}

// ---------------------------------------------------------------- agreements

export const FIELD_TYPES = ["text", "longtext", "number", "money", "date"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export type TemplateField = { key: string; label: string; type: FieldType; required: boolean };
export type AgreementField = TemplateField & { value: string };
export type AgreementStatus = "draft" | "sent" | "signed" | "void";
export const AGREEMENT_LINK_DAYS = 30;
const FIELDS_MAX = 60;
const ROLES_MAX = 6;
const TERMS_MAX = 20000;

export type AgreementTemplate = {
  id: string;
  code: "A" | "B" | "F" | null;
  name: string;
  fields: TemplateField[];
  signerRoles: string[];
  terms: string;
  active: boolean;
  termsReady: boolean;
};

export type AgreementSigner = {
  id: string;
  role: string;
  name: string;
  phone: string | null;
  email: string | null;
  signedAt: string | null;
  openedAt: string | null;
  /** Only to staff, only while the agreement is out for signing. */
  url: string | null;
};
export type Agreement = {
  id: string;
  title: string;
  status: AgreementStatus;
  fields: AgreementField[];
  terms: string;
  signers: AgreementSigner[];
  createdAt: string;
  sentAt: string | null;
  signedAt: string | null;
  viewUrl: string;
  canChange: boolean;
};

/** What a signer sees on their link. */
export type AgreementForSigning = {
  businessName: string;
  title: string;
  fields: AgreementField[];
  terms: string;
  status: AgreementStatus;
  contentHash: string | null;
  me: { role: string; name: string; signedAt: string | null } | null;
  signers: { id: string; role: string; name: string; signedAt: string | null; typedName: string | null; hasSignature: boolean }[];
};

const PLACEHOLDER = "PASTE THE TERMS HERE";
const placeholderTerms = (form: string) =>
  `${PLACEHOLDER}\n\nAn admin pastes the current terms of DLD's ${form} here once (Agreements → Templates → ${form} → Terms). Nexus does not include DLD's official wording, and an agreement cannot be sent for signing until this is replaced.`;

/** Terms are ready when they are there and no longer the placeholder. */
export const termsReady = (terms: string) => terms.trim().length >= 40 && !terms.includes(PLACEHOLDER);

const f = (key: string, label: string, type: FieldType = "text", required = false): TemplateField => ({ key, label, type, required });
const AGENCY = [f("agreement_date", "Date", "date", true), f("agency_name", "Agency", "text", true), f("agency_orn", "Agency ORN"), f("agent_name", "Agent", "text", true), f("agent_brn", "Agent BRN")];
const PROPERTY = [f("unit_reference", "Unit reference"), f("building", "Building", "text", true), f("community", "Community", "text", true), f("property_type", "Property type"), f("bedrooms", "Bedrooms", "number"), f("size_sqft", "Size (sq ft)", "number"), f("title_deed_number", "Title deed number")];

export const BUILT_IN_TEMPLATES: { code: "A" | "B" | "F"; name: string; fields: TemplateField[]; signerRoles: string[]; terms: string }[] = [
  {
    code: "A",
    name: "Form A — Seller and agent (listing)",
    fields: [
      ...AGENCY,
      f("owner_name", "Owner", "text", true),
      f("owner_phone", "Owner phone"),
      f("owner_id_number", "Owner Emirates ID or passport"),
      ...PROPERTY,
      f("price_aed", "Asking price (AED)", "money", true),
      f("commission_percent", "Commission (%)", "number", true),
      f("contract_start", "Agreement starts", "date", true),
      f("contract_end", "Agreement ends", "date", true),
      f("exclusive", "Exclusive (yes / no)"),
    ],
    signerRoles: ["Owner", "Agent"],
    terms: placeholderTerms("Form A"),
  },
  {
    code: "B",
    name: "Form B — Buyer and agent",
    fields: [
      ...AGENCY,
      f("client_name", "Buyer", "text", true),
      f("client_phone", "Buyer phone"),
      f("client_email", "Buyer email"),
      f("client_id_number", "Buyer Emirates ID or passport"),
      f("requirement", "What the buyer is looking for", "longtext"),
      f("budget_aed", "Budget (AED)", "money"),
      f("commission_percent", "Commission (%)", "number", true),
      f("contract_start", "Agreement starts", "date", true),
      f("contract_end", "Agreement ends", "date", true),
    ],
    signerRoles: ["Buyer", "Agent"],
    terms: placeholderTerms("Form B"),
  },
  {
    code: "F",
    name: "Form F — Buyer and seller (MOU)",
    fields: [
      ...AGENCY,
      f("owner_name", "Seller", "text", true),
      f("owner_phone", "Seller phone"),
      f("client_name", "Buyer", "text", true),
      f("client_phone", "Buyer phone"),
      ...PROPERTY,
      f("price_aed", "Sale price (AED)", "money", true),
      f("deposit_aed", "Deposit (AED)", "money", true),
      f("transfer_date", "Transfer by", "date", true),
      f("mortgage", "Mortgage (yes / no, bank)"),
      f("conditions", "Special conditions", "longtext"),
    ],
    signerRoles: ["Seller", "Buyer", "Agent"],
    terms: placeholderTerms("Form F"),
  },
];

const slug = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "field";

/** The form builder: a template's name, fields, signer roles and terms. */
export function parseTemplate(raw: unknown): { template: { name: string; fields: TemplateField[]; signerRoles: string[]; terms: string } } | { error: string } {
  const o = (raw ?? {}) as Record<string, unknown>;
  const name = typeof o.name === "string" ? o.name.trim() : "";
  if (!name || name.length > 80) return { error: "Give the form a name of up to 80 characters." };
  if (!Array.isArray(o.fields) || o.fields.length === 0) return { error: "A form needs at least one field." };
  if (o.fields.length > FIELDS_MAX) return { error: `A form holds at most ${FIELDS_MAX} fields.` };
  const fields: TemplateField[] = [];
  const keys = new Set<string>();
  for (const r of o.fields) {
    const x = (r ?? {}) as Record<string, unknown>;
    const label = typeof x.label === "string" ? x.label.trim() : "";
    if (!label || label.length > 80) return { error: "Every field needs a label of up to 80 characters." };
    const type = (FIELD_TYPES as readonly unknown[]).includes(x.type) ? (x.type as FieldType) : null;
    if (!type) return { error: `"${label}" needs a type: text, long text, number, money or date.` };
    let key = typeof x.key === "string" && /^[a-z0-9_]{1,40}$/.test(x.key) ? x.key : slug(label);
    for (let n = 2; keys.has(key); n++) key = `${slug(label).slice(0, 36)}_${n}`;
    keys.add(key);
    fields.push({ key, label, type, required: x.required === true });
  }
  const roles = Array.isArray(o.signerRoles) ? [...new Set(o.signerRoles.filter((r): r is string => typeof r === "string").map((r) => r.trim()).filter(Boolean))] : [];
  if (roles.length === 0) return { error: "Say who signs it — at least one signer." };
  if (roles.length > ROLES_MAX || roles.some((r) => r.length > 40)) return { error: `At most ${ROLES_MAX} signers, each named in up to 40 characters.` };
  const terms = typeof o.terms === "string" ? o.terms.trim() : "";
  if (terms.length > TERMS_MAX) return { error: `Terms are limited to ${TERMS_MAX} characters.` };
  return { template: { name, fields, signerRoles: roles, terms } };
}

/** Fill a template's fields from what the card knows. */
export function fillFields(fields: TemplateField[], known: Record<string, string | number | null | undefined>): AgreementField[] {
  return fields.map((x) => {
    const v = known[x.key];
    return { ...x, value: v === null || v === undefined ? "" : String(v) };
  });
}

/** New values for an agreement's fields; only known keys, each checked against its type. */
export function parseFieldValues(fields: AgreementField[], raw: unknown): { fields: AgreementField[] } | { error: string } {
  const o = (raw ?? {}) as Record<string, unknown>;
  const out: AgreementField[] = [];
  for (const x of fields) {
    const v = x.key in o ? (typeof o[x.key] === "string" || typeof o[x.key] === "number" ? String(o[x.key]).trim() : null) : x.value;
    if (v === null) return { error: `"${x.label}" is not a value.` };
    if (v.length > (x.type === "longtext" ? 4000 : 200)) return { error: `"${x.label}" is too long.` };
    if (v && (x.type === "number" || x.type === "money") && !/^\d+(\.\d+)?$/.test(v.replace(/,/g, ""))) return { error: `"${x.label}" should be a number.` };
    if (v && x.type === "date" && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)))) return { error: `"${x.label}" should be a date.` };
    out.push({ ...x, value: x.type === "number" || x.type === "money" ? v.replace(/,/g, "") : v });
  }
  return { fields: out };
}

/** The required fields still empty, by label. */
export const missingRequired = (fields: AgreementField[]) => fields.filter((x) => x.required && !x.value.trim()).map((x) => x.label);

export type SignerInput = { role: string; name: string; phone: string | null; email: string | null };
/** One signer per role, each with a name and a way to send them the link. */
export function parseSigners(raw: unknown, roles: string[]): { signers: SignerInput[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: "Say who signs." };
  const out: SignerInput[] = [];
  for (const role of roles) {
    const x = (raw.find((r) => (r as { role?: unknown })?.role === role) ?? {}) as Record<string, unknown>;
    const name = typeof x.name === "string" ? x.name.trim() : "";
    if (!name || name.length > 100) return { error: `Give the ${role}'s name.` };
    let phone = typeof x.phone === "string" ? x.phone.replace(/\D/g, "") : "";
    if (/^05\d{8}$/.test(phone)) phone = `971${phone.slice(1)}`;
    if (phone && (phone.length < 8 || phone.length > 15)) return { error: `The ${role}'s phone number does not look right.` };
    const email = typeof x.email === "string" && x.email.trim() ? x.email.trim().toLowerCase() : "";
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: `The ${role}'s email does not look right.` };
    out.push({ role, name, phone: phone || null, email: email || null });
  }
  return { signers: out };
}

export const SIGNATURE_MAX_BYTES = 300 * 1024;
/** What a signer sends: their typed name, the drawn signature (PNG data URL) and their agreement. */
export function parseSignature(raw: unknown): { typedName: string; png: string } | { error: string } {
  const o = (raw ?? {}) as Record<string, unknown>;
  if (o.agree !== true) return { error: "Tick that you agree to sign electronically." };
  const typedName = typeof o.typedName === "string" ? o.typedName.trim().replace(/\s+/g, " ") : "";
  if (typedName.length < 2 || typedName.length > 100) return { error: "Type your full name." };
  const m = typeof o.signature === "string" ? /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(o.signature) : null;
  if (!m) return { error: "Draw your signature in the box." };
  const bytes = Math.floor((m[1].length * 3) / 4);
  if (bytes > SIGNATURE_MAX_BYTES) return { error: "That signature is too large — clear it and sign again." };
  if (!m[1].startsWith("iVBORw0KGgo")) return { error: "Draw your signature in the box." };
  return { typedName, png: m[1] };
}

/** The WhatsApp message that carries a signing link. */
export function signingMessage(p: { firstName: string; title: string; url: string; businessName: string; agentFirstName: string | null }): string {
  return `Hi ${p.firstName}, please review and sign "${p.title}" from ${p.businessName}: ${p.url}${p.agentFirstName ? ` — ${p.agentFirstName}` : ""}`;
}
