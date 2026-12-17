/**
 * Documents and agreements are kept (16 Dec 2026): a customer's papers and a
 * unit's attachments, only for the people who should see them, removed without
 * being lost; Form A / B / F filled from the deal, sent only when complete,
 * signed on each signer's own link, frozen once sent.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (124 applied),
 * run with --test-concurrency=1.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `12412412-0000-4000-8000-${String(n).padStart(12, "0")}`;
const SFS = id(1);
const AISHA = id(11);
const BILAL = id(12);
const SARA = id(21);
const OMAR = id(22);
const UNIT = id(31);
const DEAL = id(41);
const admin = { employeeId: null, seesAll: true };
const asAisha = { employeeId: AISHA, seesAll: false };
const asBilal = { employeeId: BILAL, seesAll: false };
const aisha = { employeeId: AISHA };
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 10, 37, 37, 69, 79, 70]);
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const TERMS = "1. The seller and the buyer agree to the sale of the property described above on these terms.";

let owner;
let dbTurn;
let lib;

const onSara = { kind: "contact", id: SARA };
const onUnit = { kind: "unit", id: UNIT };
const passport = (over = {}) => ({ kind: "passport", fileName: "Sara passport.pdf", bytes: PDF, ...over });
const formF = async () => (await lib.agreementTemplates(SFS)).find((t) => t.code === "F");

async function clear() {
  await owner.query(`delete from agreement_signers where organization_id = $1`, [SFS]);
  await owner.query(`delete from agreements where organization_id = $1`, [SFS]);
  await owner.query(`delete from agreement_templates where organization_id = $1`, [SFS]);
  await owner.query(`delete from customer_documents where organization_id = $1`, [SFS]);
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = $1`, [SFS]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'doc-sfs', 'SFS International', '912401', '812401', 'Asia/Dubai')`,
    [SFS]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active, brn)
     values ($1, $3, 'DO1', 'Aisha Khan', '971500000021', true, '34623'), ($2, $3, 'DO2', 'Bilal', '971500000022', true, null)`,
    [AISHA, BILAL, SFS]
  );
  await owner.query(
    `insert into contacts (id, organization_id, wa_id, display_name, owner_employee_id)
     values ($1, $3, '971501110001', 'Sara Khan', $4), ($2, $3, '971501110002', 'Omar Ali', null)`,
    [SARA, OMAR, SFS, AISHA]
  );
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, community, building, property_type, bedrooms, purpose, price_aed,
                                 size_sqft, agent_employee_id, owner_contact_id, title)
     values ($1, $2, 'S7', 'SFS-U1', 'Jumeirah Village Circle', 'Bloom Towers', 'apartment', 2, 'sale', 1450000, 1200, $3, $4, 'Bright 2-bed')`,
    [UNIT, SFS, AISHA, OMAR]
  );
  await owner.query(`insert into property_deals (id, organization_id, contact_id, step, purpose, agent_employee_id) values ($1, $2, $3, 'D5', 'sale', $4)`, [DEAL, SFS, SARA, AISHA]);
  await owner.query(`insert into property_deal_units (organization_id, deal_id, unit_id) values ($1, $2, $3)`, [SFS, DEAL, UNIT]);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

beforeEach(async () => {
  if (db.skip) return;
  await clear();
});

after(async () => {
  if (db.skip) return;
  try {
    await clear();
    await owner.query(`delete from property_deal_units where organization_id = $1`, [SFS]);
    await owner.query(`delete from property_deals where organization_id = $1`, [SFS]);
    await owner.query(`delete from property_units where organization_id = $1`, [SFS]);
    await owner.query(`delete from contacts where organization_id = $1`, [SFS]);
    await owner.query(`delete from organizations where id = $1`, [SFS]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

test("a customer's papers: their agent and an admin, never another agent; removing keeps the row", db, async () => {
  const added = await lib.addDocument(SFS, aisha, asAisha, onSara, passport());
  assert.equal(added.document.fileName, "Sara passport.pdf");
  assert.equal(added.document.mime, "application/pdf");
  assert.equal((await lib.listDocuments(SFS, admin, onSara)).length, 1);
  assert.equal(await lib.listDocuments(SFS, asBilal, onSara), null);
  assert.equal(await lib.addDocument(SFS, { employeeId: BILAL }, asBilal, onSara, passport()), null);
  const file = await lib.documentFile(SFS, asAisha, added.document.id);
  assert.deepEqual([...file.bytes], [...PDF]);
  assert.equal(await lib.documentFile(SFS, asBilal, added.document.id), null);

  assert.equal(await lib.removeDocument(SFS, asBilal, { employeeId: BILAL }, added.document.id), false);
  assert.equal(await lib.removeDocument(SFS, asAisha, aisha, added.document.id), true);
  assert.deepEqual(await lib.listDocuments(SFS, asAisha, onSara), []);
  assert.equal(await lib.documentFile(SFS, admin, added.document.id), null);
  const row = (await owner.query(`select removed_at, removed_by_employee_id from customer_documents where id = $1`, [added.document.id])).rows[0];
  assert.ok(row.removed_at);
  assert.equal(row.removed_by_employee_id, AISHA);
});

test("only real PDFs and pictures, the right kind for the place, and 50 at most", db, async () => {
  assert.match((await lib.addDocument(SFS, aisha, asAisha, onSara, passport({ bytes: new Uint8Array([0x4d, 0x5a, 1, 2, 3]) }))).refused, /PDF, JPEG, PNG or WebP/);
  assert.match((await lib.addDocument(SFS, aisha, asAisha, onUnit, passport())).refused, /kind/);
  assert.ok((await lib.addDocument(SFS, aisha, asAisha, onUnit, passport({ kind: "floor_plan", fileName: "plan.pdf" }))).document);
  for (let i = 0; i < 49; i++) {
    await owner.query(
      `insert into customer_documents (organization_id, unit_id, kind, file_name, mime, size_bytes, bytes) values ($1, $2, 'other', 'x.pdf', 'application/pdf', 4, '\\x25504446')`,
      [SFS, UNIT]
    );
  }
  assert.match((await lib.addDocument(SFS, aisha, asAisha, onUnit, passport({ kind: "brochure" }))).refused, /50/);
});

test("Form A, B and F appear once per business; the form builder saves its own", db, async () => {
  await lib.agreementTemplates(SFS);
  const list = await lib.agreementTemplates(SFS);
  assert.deepEqual(list.filter((t) => t.code).map((t) => t.code).sort(), ["A", "B", "F"]);
  assert.ok(list.every((t) => !t.termsReady));
  const f = list.find((t) => t.code === "F");
  const edited = await lib.saveAgreementTemplate(SFS, f.id, { name: f.name, fields: f.fields, signerRoles: f.signerRoles, terms: TERMS, active: true });
  assert.ok(edited.termsReady);
  const own = await lib.saveAgreementTemplate(SFS, null, { name: "Viewing form", fields: [{ key: "visitor", label: "Visitor", type: "text", required: true }], signerRoles: ["Visitor"], terms: "", active: true });
  assert.equal(own.code, null);
  assert.equal((await lib.agreementTemplates(SFS)).length, 4);
});

test("an agreement fills from the deal; it is sent only when complete, then frozen", db, async () => {
  const f = await formF();
  assert.equal(await lib.startAgreement(SFS, { employeeId: BILAL }, asBilal, DEAL, f.id), null);
  const a = await lib.startAgreement(SFS, aisha, asAisha, DEAL, f.id);
  const value = (k) => a.fields.find((x) => x.key === k).value;
  assert.equal(value("client_name"), "Sara Khan");
  assert.equal(value("owner_name"), "Omar Ali");
  assert.equal(value("building"), "Bloom Towers");
  assert.equal(value("price_aed"), "1450000");
  assert.equal(value("agent_brn"), "34623");
  assert.equal(value("agency_name"), "SFS International");
  assert.deepEqual(a.signers.map((s) => [s.role, s.name, s.phone]), [["Seller", "Omar Ali", "971501110002"], ["Buyer", "Sara Khan", "971501110001"], ["Agent", "Aisha Khan", "971500000021"]]);
  assert.equal(a.status, "draft");
  assert.ok(a.signers.every((s) => s.url === null), "no links before it is sent");

  assert.match((await lib.sendAgreement(SFS, asAisha, a.id)).refused, /terms/i);
  await lib.saveAgreementTemplate(SFS, f.id, { name: f.name, fields: f.fields, signerRoles: f.signerRoles, terms: TERMS, active: true });
  const b = await lib.startAgreement(SFS, aisha, asAisha, DEAL, f.id);
  assert.match((await lib.sendAgreement(SFS, asAisha, b.id)).refused, /Deposit/);
  await lib.updateAgreement(SFS, asAisha, b.id, { values: { deposit_aed: "145000", transfer_date: "2027-01-31" } });
  const sent = await lib.sendAgreement(SFS, asAisha, b.id);
  assert.equal(sent.status, "sent");
  assert.ok(sent.signers.every((s) => /^\/sign\/[A-Za-z0-9_-]{43}$/.test(s.url)));
  assert.match((await lib.updateAgreement(SFS, asAisha, b.id, { values: { deposit_aed: "1" } })).refused, /sent/);
  const hash = (await owner.query(`select content_hash from agreements where id = $1`, [b.id])).rows[0].content_hash;
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal((await lib.dealAgreements(SFS, asAisha, DEAL)).length, 2);
  assert.equal(await lib.dealAgreements(SFS, asBilal, DEAL), null);
});

test("each signer signs on their own link; the last signature completes it; void and expired links are gone", db, async () => {
  const f = await formF();
  await lib.saveAgreementTemplate(SFS, f.id, { name: f.name, fields: f.fields, signerRoles: f.signerRoles, terms: TERMS, active: true });
  const a = await lib.startAgreement(SFS, aisha, asAisha, DEAL, f.id);
  await lib.updateAgreement(SFS, asAisha, a.id, { values: { deposit_aed: "145000", transfer_date: "2027-01-31" } });
  const sent = await lib.sendAgreement(SFS, asAisha, a.id);
  const tokens = sent.signers.map((s) => s.url.slice(6));

  const seen = await lib.agreementForSigner(tokens[0]);
  assert.equal(seen.view.me.role, "Seller");
  assert.equal(seen.view.terms, TERMS);
  // QA m11: reading the page does not count as opened (a link preview reads it); the page says so itself.
  assert.equal((await owner.query(`select opened_at from agreement_signers where token = $1`, [tokens[0]])).rows[0].opened_at, null);
  assert.equal(await lib.markSignerOpened(tokens[0]), true);
  assert.ok((await owner.query(`select opened_at from agreement_signers where token = $1`, [tokens[0]])).rows[0].opened_at);
  // QA S8: once the signer has it open, staff no longer see that signer's link.
  const afterOpen = (await lib.dealAgreements(SFS, asAisha, DEAL)).find((x) => x.id === a.id);
  assert.equal(afterOpen.signers[0].url, null);
  assert.ok(afterOpen.signers[0].openedAt);
  assert.ok(afterOpen.signers[1].url, "the others still have theirs to send");

  const ctx = { ip: "203.0.113.9", userAgent: "test" };
  assert.equal((await lib.signAgreement(tokens[0], { typedName: "Omar Ali", png: PNG }, ctx)).complete, false);
  assert.equal(await lib.signAgreement(tokens[0], { typedName: "Omar Ali", png: PNG }, ctx), "signed");
  assert.equal((await lib.signAgreement(tokens[1], { typedName: "Sara Khan", png: PNG }, ctx)).complete, false);
  const last = await lib.signAgreement(tokens[2], { typedName: "Aisha Khan", png: PNG }, ctx);
  assert.equal(last.complete, true);
  assert.equal(last.notifyEmployeeId, AISHA);
  const done = (await lib.dealAgreements(SFS, asAisha, DEAL))[0];
  assert.equal(done.status, "signed");
  assert.ok(done.signers.every((s) => s.signedAt && s.url === null));

  const copy = await lib.agreementByViewToken(done.viewUrl.slice("/agreement/".length));
  assert.deepEqual(copy.signers.map((s) => [s.typedName, s.hasSignature]), [["Omar Ali", true], ["Sara Khan", true], ["Aisha Khan", true]]);
  const signerId = (await owner.query(`select id from agreement_signers where token = $1`, [tokens[1]])).rows[0].id;
  assert.ok((await lib.signatureImage(done.viewUrl.slice("/agreement/".length), signerId)).length > 20);
  assert.equal(await lib.signatureImage("x".repeat(43), signerId), null);
  assert.equal(await lib.voidAgreement(SFS, asAisha, a.id), false, "a signed agreement cannot be voided");

  const v = await lib.startAgreement(SFS, aisha, asAisha, DEAL, f.id);
  await lib.updateAgreement(SFS, asAisha, v.id, { values: { deposit_aed: "1", transfer_date: "2027-01-31" } });
  const vs = await lib.sendAgreement(SFS, asAisha, v.id);
  assert.equal(await lib.voidAgreement(SFS, asAisha, v.id), true);
  assert.equal(await lib.agreementForSigner(vs.signers[0].url.slice(6)), null);

  const x = await lib.startAgreement(SFS, aisha, asAisha, DEAL, f.id);
  await lib.updateAgreement(SFS, asAisha, x.id, { values: { deposit_aed: "1", transfer_date: "2027-01-31" } });
  const xs = await lib.sendAgreement(SFS, asAisha, x.id);
  await owner.query(`update agreement_signers set expires_at = now() - interval '1 minute' where agreement_id = $1`, [x.id]);
  assert.equal(await lib.agreementForSigner(xs.signers[0].url.slice(6)), null);
  assert.equal(await lib.signAgreement(xs.signers[0].url.slice(6), { typedName: "Omar Ali", png: PNG }, ctx), null);
});

test("QA S1: an address with a bad id finds nothing, never a server error", db, async () => {
  const actor = { employeeId: AISHA };
  assert.equal(await lib.listDocuments(SFS, admin, { kind: "contact", id: "abc" }), null);
  assert.equal(await lib.documentFile(SFS, admin, "abc"), null);
  assert.equal(await lib.removeDocument(SFS, admin, actor, "abc"), false);
  assert.equal(await lib.saveAgreementTemplate(SFS, "abc", { name: "X", fields: [], signerRoles: ["buyer"], terms: "t", active: true }), null);
  assert.equal(await lib.dealAgreements(SFS, admin, "abc"), null);
  assert.equal(await lib.startAgreement(SFS, actor, admin, "abc", "abc"), null);
  assert.equal(await lib.startAgreement(SFS, actor, admin, DEAL, "abc"), null);
  assert.equal(await lib.updateAgreement(SFS, admin, "abc", { values: {}, signers: [] }), null);
  assert.equal(await lib.sendAgreement(SFS, admin, "abc"), null);
  assert.equal(await lib.voidAgreement(SFS, admin, "abc"), false);
});

test("QA W1: a draft started before the terms were pasted takes them when sent", db, async () => {
  const f = await formF();
  const a = await lib.startAgreement(SFS, aisha, asAisha, DEAL, f.id);
  await lib.updateAgreement(SFS, asAisha, a.id, { values: { deposit_aed: "145000", transfer_date: "2027-01-31" } });
  assert.match((await lib.sendAgreement(SFS, asAisha, a.id)).refused, /terms/i);
  await lib.saveAgreementTemplate(SFS, f.id, { name: f.name, fields: f.fields, signerRoles: f.signerRoles, terms: TERMS, active: true });
  const sent = await lib.sendAgreement(SFS, asAisha, a.id);
  assert.equal(sent.status, "sent");
  assert.equal(sent.terms, TERMS);
});

test("QA m10: a signer keeps their signed copy after the 30 days", db, async () => {
  const f = await formF();
  await lib.saveAgreementTemplate(SFS, f.id, { name: f.name, fields: f.fields, signerRoles: f.signerRoles, terms: TERMS, active: true });
  const a = await lib.startAgreement(SFS, aisha, asAisha, DEAL, f.id);
  await lib.updateAgreement(SFS, asAisha, a.id, { values: { deposit_aed: "1", transfer_date: "2027-01-31" } });
  const token = (await lib.sendAgreement(SFS, asAisha, a.id)).signers[0].url.slice(6);
  await lib.signAgreement(token, { typedName: "Omar Ali", png: PNG }, { ip: null, userAgent: null });
  await owner.query(`update agreement_signers set expires_at = now() - interval '1 day' where agreement_id = $1`, [a.id]);
  const seen = await lib.agreementForSigner(token);
  assert.ok(seen && seen.view.me.signedAt, "they still see what they signed");
  assert.equal(await lib.signAgreement(token, { typedName: "Omar Ali", png: PNG }, { ip: null, userAgent: null }), "signed");
});

test("replace a file: whoever added it, or an admin, puts a new version in its place; the old one is kept out of sight", db, async () => {
  const first = (await lib.addDocument(SFS, aisha, asAisha, onSara, passport())).document;
  const png = new Uint8Array(Buffer.from(PNG, "base64"));

  // Another agent cannot see Sara's papers at all, so cannot replace them.
  assert.equal(await lib.replaceDocument(SFS, { employeeId: BILAL }, asBilal, first.id, { fileName: "x.png", bytes: png }), null);

  const replaced = await lib.replaceDocument(SFS, aisha, asAisha, first.id, { fileName: "Sara passport renewed.png", bytes: png });
  assert.equal(replaced.document.fileName, "Sara passport renewed.png");
  assert.equal(replaced.document.kind, "passport", "keeps the same kind");
  assert.equal(replaced.document.mime, "image/png");
  assert.notEqual(replaced.document.id, first.id);
  assert.equal(replaced.document.canRemove, true);

  const list = await lib.listDocuments(SFS, asAisha, onSara);
  assert.deepEqual(list.map((d) => d.id), [replaced.document.id], "only the new version shows");
  assert.equal(await lib.documentFile(SFS, asAisha, first.id), null);
  assert.deepEqual([...(await lib.documentFile(SFS, asAisha, replaced.document.id)).bytes], [...png]);
  const old = (await owner.query(`select removed_at, removed_by_employee_id from customer_documents where id = $1`, [first.id])).rows[0];
  assert.ok(old.removed_at, "the old version's row stays, marked removed");
  assert.equal(old.removed_by_employee_id, AISHA);

  // An admin (here a business admin who sees the whole business) may replace anyone's.
  const byAdmin = await lib.replaceDocument(SFS, { employeeId: BILAL }, admin, replaced.document.id, { fileName: "final.pdf", bytes: PDF });
  assert.equal(byAdmin.document.fileName, "final.pdf");
  // A replaced (removed) version can no longer be replaced.
  assert.equal(await lib.replaceDocument(SFS, aisha, asAisha, replaced.document.id, { fileName: "late.pdf", bytes: PDF }), null);
});

test("replace a file: only the one who added it among staff; real files only; works at the 50 limit", db, async () => {
  // Aisha is Sara's agent but did not add this one: Bilal added it as an admin.
  const byBilal = (await lib.addDocument(SFS, { employeeId: BILAL }, admin, onSara, passport())).document;
  assert.match((await lib.replaceDocument(SFS, aisha, asAisha, byBilal.id, { fileName: "a.pdf", bytes: PDF })).refused, /admin or whoever added it/);

  const mine = (await lib.addDocument(SFS, aisha, asAisha, onUnit, passport({ kind: "floor_plan", fileName: "plan.pdf" }))).document;
  assert.match((await lib.replaceDocument(SFS, aisha, asAisha, mine.id, { fileName: "a.exe", bytes: new Uint8Array([0x4d, 0x5a, 1, 2]) })).refused, /PDF, JPEG, PNG or WebP/);
  assert.match((await lib.replaceDocument(SFS, aisha, asAisha, mine.id, { fileName: "empty.pdf", bytes: new Uint8Array() })).refused, /10 MB/);
  for (let i = 0; i < 49; i++) {
    await owner.query(
      `insert into customer_documents (organization_id, unit_id, kind, file_name, mime, size_bytes, bytes) values ($1, $2, 'other', 'x.pdf', 'application/pdf', 4, '\\x25504446')`,
      [SFS, UNIT]
    );
  }
  const swapped = await lib.replaceDocument(SFS, aisha, asAisha, mine.id, { fileName: "plan v2.pdf", bytes: PDF });
  assert.equal(swapped.document.fileName, "plan v2.pdf", "a swap keeps the count the same, so the limit does not block it");
  assert.equal(swapped.document.kind, "floor_plan");
  assert.equal(await lib.replaceDocument(SFS, aisha, asAisha, "not-a-uuid", { fileName: "a.pdf", bytes: PDF }), null);
});
