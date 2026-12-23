/**
 * Documents from WhatsApp (23 Dec 2026): a Juris client's photo or PDF lands on
 * their open file, labelled, and in act mode a sure label is ticked. The Meta
 * download and the label model are stubs: no real call.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (139 applied),
 * run with --test-concurrency=1 and --experimental-test-module-mocks.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md §5.4
 */
import { test, before, after, mock } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const quiet = () => {};
mock.module(new URL("../src/lib/logger.ts", import.meta.url), {
  exports: { logger: { error: quiet, warn: quiet, info: quiet, debug: quiet } },
});
mock.module(new URL("../src/lib/whatsapp-client.ts", import.meta.url), {
  exports: {
    downloadWhatsAppMedia: async () => {
      throw new Error("the real download is never reached");
    },
  },
});

const id = (n) => `17000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STAFF = id(11);
const ADMIN = id(14);
const SVC_VISA = id(21);
const admin = { adminId: ADMIN };
const NUMBER = "917000";
const SEES_ALL = { seesAll: true, employeeId: null };

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PDF = new TextEncoder().encode("%PDF-1.4 test");

let owner;
let dbTurn;
let lib;
let agents;
let service;
let LEGAL;
let PRIME;
let SFS;
let modes = [];
const createdOrgs = [];
const contacts = [];
let seq = 0;

async function contact(org) {
  seq += 1;
  const { rows } = await owner.query(
    `insert into contacts (organization_id, wa_id, display_name) values ($1, $2, $3) returning id`,
    [org, `9715077700${String(seq).padStart(2, "0")}`, `AIDoc Client ${seq}`]
  );
  contacts.push(rows[0].id);
  return rows[0].id;
}

/** A client with a file (visa at the legal firm, attestation at Juris Prime), and the chat their files arrive in. */
async function client(org = LEGAL, { open = true, owns = org, routed = org } = {}) {
  const contactId = await contact(owns);
  if (owns !== org) {
    await owner.query(`update contacts set served_organization_ids = array[$2, $3]::uuid[] where id = $1`, [contactId, owns, org]);
  }
  const file = open ? (await lib.openFile(org, admin, { contactId, ...(org === LEGAL ? { lane: "visa", serviceId: SVC_VISA } : { lane: "attestation" }) })).file : null;
  const { rows } = await owner.query(
    `insert into conversations (organization_id, contact_id, routed_organization_id) values ($1, $2, $3) returning id`,
    [owns, contactId, routed]
  );
  return { contactId, file, conversationId: rows[0].id, owns };
}

async function inbound(c, { type = "image", mime = "image/jpeg", filename } = {}) {
  seq += 1;
  const { rows } = await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, status, message_type, raw_payload)
     values ($1, $2, $3, 'inbound', 'contact', 'delivered', $4, $5::jsonb) returning id`,
    [c.owns, c.conversationId, c.contactId, type, JSON.stringify({ [type]: { id: `media-${seq}`, mime_type: mime, ...(filename ? { filename } : {}) } })]
  );
  return rows[0].id;
}

/** Stubs for Meta and the model; `calls` records what reached them. */
function stubs(answer, bytes = JPEG) {
  const calls = { download: [], label: [] };
  return {
    calls,
    download: async (phoneNumberId, mediaId) => {
      calls.download.push({ phoneNumberId, mediaId });
      return { bytes: bytes.slice().buffer, mimeType: "application/octet-stream" };
    },
    label: async (input) => {
      calls.label.push(input);
      return answer;
    },
  };
}

async function send(org, c, deps, message = {}) {
  const messageId = await inbound(c, message);
  return service.fileInboundDocument({ organizationId: org, conversationId: c.conversationId, messageId, contactId: c.contactId }, deps);
}

const fileRow = async (fileId) =>
  (await owner.query(`select documents_in, engagement_signed_on::text as signed, paid_aed, paid_on from client_files where id = $1`, [fileId])).rows[0];
const documents = async (contactId) =>
  (await owner.query(`select * from customer_documents where contact_id = $1 order by created_at`, [contactId])).rows;
const actions = async (fileId) =>
  (await owner.query(`select organization_id, action, input, result, reason from ai_desk_actions where file_id = $1 order by at, id`, [fileId])).rows;
const tasksFor = async (contactId) => (await owner.query(`select title from tasks where contact_id = $1`, [contactId])).rows;
const mode = (org, m) => owner.query(`update organizations set ai_desk_manager = $2 where id = $1`, [org, m]);

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261201)");
  const { rows: made } = await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'juris-prime-legal', 'AIDoc Legal', $4, '817000', 'Asia/Dubai'),
            ($2, 'juris-prime', 'AIDoc Prime', $4, '817000', 'Asia/Dubai'),
            ($3, 'sfs', 'AIDoc SFS', '917002', '817002', 'Asia/Dubai')
     on conflict (slug) do nothing returning id`,
    [id(1), id(2), id(3), NUMBER]
  );
  createdOrgs.push(...made.map((r) => r.id));
  const orgs = (await owner.query(`select id, slug, ai_desk_manager, whatsapp_phone_number_id from organizations
                                    where slug in ('juris-prime-legal', 'juris-prime', 'sfs')`)).rows;
  const orgId = (slug) => orgs.find((r) => r.slug === slug).id;
  [LEGAL, PRIME, SFS] = ["juris-prime-legal", "juris-prime", "sfs"].map(orgId);
  modes = orgs.map((r) => [r.id, r.ai_desk_manager]);
  await owner.query(`delete from contacts where wa_id like '9715077700%'`);
  await owner.query(`insert into employees (id, organization_id, employee_code, full_name) values ($1, $2, 'AIDOC1', 'Jana')`, [STAFF, LEGAL]);
  await owner.query(`insert into admins (id, email, full_name, password_hash, is_active) values ($1, 'aidoc-admin@localhost.test', 'AIDoc Admin', 'x', true)`, [ADMIN]);
  await owner.query(
    `insert into desk_services (id, organization_id, lane, name, fee_kind, fee_from_aed, documents)
     values ($1, $2, 'visa', 'AIDoc Family visa', 'fixed', 1500, '{Passport,Photo,"Emirates ID"}')`,
    [SVC_VISA, LEGAL]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  agents = await import("@nexus/agents");
  service = await import("../src/services/ai-desk-documents.ts");
  await mode(LEGAL, "act");
  await mode(PRIME, "act");
});

after(async () => {
  if (db.skip) return;
  for (const [org, m] of modes) await mode(org, m);
  await owner.query(`delete from contacts where id = any($1::uuid[])`, [contacts]);
  await owner.query(`delete from desk_services where id = $1`, [SVC_VISA]);
  await owner.query(`delete from employees where id = $1`, [STAFF]);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  if (createdOrgs.length) await owner.query(`delete from organizations where id = any($1::uuid[])`, [createdOrgs]);
  await dbTurn.query("select pg_advisory_unlock(20261201)");
  dbTurn.release();
  await owner.end();
  await lib.getPool().end();
});

test("stores a passport photo and ticks it", db, async () => {
  const c = await client();
  const deps = stubs({ label: "Passport", confidence: "high" });
  const out = await send(LEGAL, c, deps);
  assert.deepEqual(out, { stored: true, fileId: c.file.id, label: "Passport" });
  assert.deepEqual(deps.calls.download.map((d) => d.phoneNumberId), [NUMBER]);
  assert.deepEqual(deps.calls.label[0].labels, ["Passport", "Photo", "Emirates ID"]);
  assert.equal(deps.calls.label[0].mime, "image/jpeg", "the type comes from the bytes");

  const [doc, ...more] = await documents(c.contactId);
  assert.equal(more.length, 0);
  assert.deepEqual(
    [doc.organization_id, doc.client_file_id, doc.kind, doc.label, doc.mime, doc.uploaded_by_employee_id, doc.uploaded_by_admin_id],
    [LEGAL, c.file.id, "other", "Passport", "image/jpeg", null, null]
  );
  assert.deepEqual((await fileRow(c.file.id)).documents_in, ["Passport"]);
  const [row] = await actions(c.file.id);
  assert.deepEqual([row.action, row.result], ["set_facts", "done"]);
  assert.deepEqual(row.input, { before: { documentsIn: [] }, facts: { documentsIn: ["Passport"] } });
  const listed = await lib.listDocuments(LEGAL, SEES_ALL, { kind: "contact", id: c.contactId });
  assert.equal(listed.length, 1, "staff see it on the client");
  assert.deepEqual([listed[0].clientFileId, listed[0].label], [c.file.id, "Passport"], "the file window reads which file and what it is");

  // Sent again: stored again, ticked once, nothing more logged.
  await send(LEGAL, c, deps);
  assert.deepEqual((await fileRow(c.file.id)).documents_in, ["Passport"]);
  assert.equal((await actions(c.file.id)).length, 1);
});

test("documents arriving together all get ticked", db, async () => {
  const c = await client();
  await Promise.all(["Passport", "Photo", "Emirates ID"].map((label) => send(LEGAL, c, stubs({ label, confidence: "high" }))));
  assert.deepEqual([...(await fileRow(c.file.id)).documents_in].sort(), ["Emirates ID", "Passport", "Photo"]);
  assert.equal((await documents(c.contactId)).length, 3);
});

test("a low-confidence label stores but does not tick", db, async () => {
  const c = await client();
  for (const confidence of ["low", "medium"]) {
    const out = await send(LEGAL, c, stubs({ label: "Passport", confidence }));
    assert.equal(out.stored, true);
  }
  // No answer at all still keeps the document.
  assert.deepEqual(await send(LEGAL, c, stubs(null)), { stored: true, fileId: c.file.id, label: null });
  assert.equal((await documents(c.contactId)).length, 3);
  assert.deepEqual((await fileRow(c.file.id)).documents_in, []);
  assert.deepEqual(await actions(c.file.id), []);
});

test("a receipt asks a person to check payment and records no payment", db, async () => {
  const c = await client();
  await lib.updateFile(LEGAL, admin, c.file.id, { assignedEmployeeId: STAFF });
  const out = await send(LEGAL, c, stubs({ label: "payment receipt", confidence: "high" }));
  assert.deepEqual(out, { stored: true, fileId: c.file.id, label: "payment receipt" });
  const f = await fileRow(c.file.id);
  assert.deepEqual([f.paid_aed, f.paid_on, f.documents_in], [null, null, []]);
  const [row, ...more] = await actions(c.file.id);
  assert.equal(more.length, 0);
  assert.deepEqual([row.action, row.result], ["hand_to_person", "handed"]);
  assert.match(row.reason, /check payment/i);
  const tasks = (await owner.query(`select title from tasks where contact_id = $1`, [c.contactId])).rows;
  assert.equal(tasks.length, 1);

  // While that hand-off waits, the AI leaves the file alone: stored, not ticked.
  await send(LEGAL, c, stubs({ label: "Passport", confidence: "high" }));
  assert.deepEqual((await fileRow(c.file.id)).documents_in, []);
  assert.equal((await documents(c.contactId)).length, 2);

  // Payment already recorded by staff: the receipt is only a document.
  const paid = await client();
  await lib.updateFile(LEGAL, admin, paid.file.id, { paidAed: 1500, paidOn: "2026-12-01" });
  await send(LEGAL, paid, stubs({ label: "payment receipt", confidence: "high" }));
  assert.deepEqual(await actions(paid.file.id), []);
});

test("two receipts make one payment check and one task", db, async () => {
  const c = await client();
  await lib.updateFile(LEGAL, admin, c.file.id, { assignedEmployeeId: STAFF });
  // A hand-off about something else does not stand in for the payment check.
  await lib.recordAiAction(LEGAL, { fileId: c.file.id, action: "hand_to_person", input: {}, reason: "something else", confidence: "high", result: "handed" });
  const receipt = () => send(LEGAL, c, stubs({ label: "payment receipt", confidence: "high" }));
  await Promise.all([receipt(), receipt()]);
  await receipt();
  const checks = (await actions(c.file.id)).filter((a) => /check payment/i.test(a.reason));
  assert.equal(checks.length, 1);
  assert.equal((await tasksFor(c.contactId)).length, 1);
  assert.equal((await documents(c.contactId)).length, 3, "every receipt is still kept");

  // Once a person has resolved it, a new receipt is asked about again.
  await owner.query(`update ai_desk_actions set resolved_at = now() where file_id = $1`, [c.file.id]);
  await receipt();
  assert.equal((await actions(c.file.id)).filter((a) => /check payment/i.test(a.reason)).length, 2);
});

test("a service that lists these names in its own casing is matched", db, async () => {
  await owner.query(`update desk_services set documents = '{Passport,"Payment Receipt","Signed Engagement Letter"}' where id = $1`, [SVC_VISA]);
  try {
    const c = await client();
    await send(LEGAL, c, stubs({ label: "Signed Engagement Letter", confidence: "high", signedOn: "2026-12-01" }));
    const f = await fileRow(c.file.id);
    assert.deepEqual([f.signed, f.documents_in], ["2026-12-01", ["Signed Engagement Letter"]]);

    await send(LEGAL, c, stubs({ label: "Payment Receipt", confidence: "high" }));
    assert.deepEqual((await fileRow(c.file.id)).documents_in, ["Signed Engagement Letter"], "a receipt is never ticked");
    assert.deepEqual((await actions(c.file.id)).map((a) => [a.action, a.result]), [["set_facts", "done"], ["hand_to_person", "handed"]]);
  } finally {
    await owner.query(`update desk_services set documents = '{Passport,Photo,"Emirates ID"}' where id = $1`, [SVC_VISA]);
  }
});

test("a signed engagement letter with a date sets the engagement date", db, async () => {
  const c = await client();
  const out = await send(LEGAL, c, stubs({ label: "signed engagement letter", confidence: "high", signedOn: "2026-12-01" }, PDF), {
    type: "document",
    mime: "application/pdf",
    filename: "letter.pdf",
  });
  assert.equal(out.stored, true);
  assert.equal((await fileRow(c.file.id)).signed, "2026-12-01");
  const [doc] = await documents(c.contactId);
  assert.deepEqual([doc.file_name, doc.mime], ["letter.pdf", "application/pdf"]);
  const [row] = await actions(c.file.id);
  assert.deepEqual(row.input, { before: { engagementSignedOn: null }, facts: { engagementSignedOn: "2026-12-01" } });
  assert.deepEqual(await lib.undoAiAction(LEGAL, (await lib.aiActions(LEGAL, { since: new Date(0), limit: 100 })).find((a) => a.fileId === c.file.id).id, admin), { undone: true });
  assert.equal((await fileRow(c.file.id)).signed, null);

  // A date in the future is not a signing date.
  const later = await client();
  await send(LEGAL, later, stubs({ label: "signed engagement letter", confidence: "high", signedOn: "2999-01-01" }));
  assert.equal((await fileRow(later.file.id)).signed, null);
});

test("watch mode stores and labels but does not tick", db, async () => {
  await mode(LEGAL, "watch");
  try {
    const c = await client();
    const out = await send(LEGAL, c, stubs({ label: "Passport", confidence: "high" }));
    assert.deepEqual(out, { stored: true, fileId: c.file.id, label: "Passport" });
    assert.equal((await documents(c.contactId))[0].label, "Passport");
    assert.deepEqual((await fileRow(c.file.id)).documents_in, []);
    await send(LEGAL, c, stubs({ label: "payment receipt", confidence: "high" }));
    assert.deepEqual((await actions(c.file.id)).map((a) => [a.action, a.result]), [["set_facts", "watched"], ["hand_to_person", "watched"]]);
  } finally {
    await mode(LEGAL, "act");
  }
});

test("a file at the sister business is written under that business", db, async () => {
  // The client wrote to the shared number, held by the legal firm; their file is Juris Prime's.
  const c = await client(PRIME, { owns: LEGAL, routed: PRIME });
  const out = await send(LEGAL, c, stubs({ label: "payment receipt", confidence: "high" }));
  assert.deepEqual(out, { stored: true, fileId: c.file.id, label: "payment receipt" });
  assert.equal((await documents(c.contactId))[0].organization_id, PRIME);
  assert.equal((await actions(c.file.id))[0].organization_id, PRIME);

  // addAiDocument refuses a business that is not the file's.
  const refused = await lib.addAiDocument(LEGAL, {
    contactId: c.contactId, clientFileId: c.file.id, kind: "other", fileName: "x.jpg", mime: "image/jpeg", bytes: JPEG, label: null,
  });
  assert.equal(refused, null);
});

test("ignores a 12 MB file and a .docx", db, async () => {
  const c = await client();
  const big = new Uint8Array(12 * 1024 * 1024);
  big.set(JPEG);
  const tooBig = stubs({ label: "Passport", confidence: "high" }, big);
  assert.deepEqual(await send(LEGAL, c, tooBig), { stored: false });
  const docx = stubs({ label: "Passport", confidence: "high" });
  const word = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  assert.deepEqual(await send(LEGAL, c, docx, { type: "document", mime: word, filename: "a.docx" }), { stored: false });
  assert.equal(docx.calls.download.length, 0, "not even fetched");
  // Named as a photo, but the bytes are not one; and a sticker is not a document.
  assert.deepEqual(await send(LEGAL, c, stubs(null, new Uint8Array([0x50, 0x4b, 3, 4]))), { stored: false });
  assert.deepEqual(await send(LEGAL, c, stubs(null), { type: "sticker", mime: "image/webp" }), { stored: false });
  assert.deepEqual([...tooBig.calls.label, ...docx.calls.label], []);
  assert.deepEqual(await documents(c.contactId), []);
});

test("does nothing for SFS", db, async () => {
  const c = await client(SFS, { open: false });
  await mode(SFS, "act");
  const deps = stubs({ label: "Passport", confidence: "high" });
  assert.deepEqual(await send(SFS, c, deps), { stored: false });
  assert.deepEqual([deps.calls.download, await documents(c.contactId)], [[], []]);
});

test("does nothing with the switch off, no open file, or another person's chat", db, async () => {
  const deps = stubs({ label: "Passport", confidence: "high" });
  const noFile = await client(LEGAL, { open: false });
  assert.deepEqual(await send(LEGAL, noFile, deps), { stored: false });

  const a = await client();
  const b = await client();
  const messageId = await inbound(a);
  const out = await service.fileInboundDocument(
    { organizationId: LEGAL, conversationId: a.conversationId, messageId, contactId: b.contactId },
    deps
  );
  assert.deepEqual(out, { stored: false });

  await mode(LEGAL, "off");
  try {
    assert.deepEqual(await send(LEGAL, a, deps), { stored: false });
  } finally {
    await mode(LEGAL, "act");
  }
  assert.equal(deps.calls.download.length, 0);
});

/** An Anthropic-shaped stub that records the request. */
function model(text) {
  const sent = [];
  return { sent, client: { messages: { create: async (params, options) => (sent.push({ params, options }), { content: [{ type: "text", text }] }) } } };
}

test("the label call sends the file and accepts only a listed label", async () => {
  const { labelDocument } = await import("@nexus/agents");
  const labels = ["Passport"];
  const image = model('```json\n{"label":"passport","confidence":"high"}\n```');
  assert.deepEqual(await labelDocument({ bytes: JPEG, mime: "image/jpeg", labels }, { client: image.client }), { label: "Passport", confidence: "high" });
  const [{ params }] = image.sent;
  assert.equal(params.model, process.env.NEXUS_DOC_LABEL_MODEL ?? "claude-haiku-4-5");
  assert.deepEqual(params.messages[0].content[0], {
    type: "image",
    source: { type: "base64", media_type: "image/jpeg", data: Buffer.from(JPEG).toString("base64") },
  });
  assert.match(params.system, /signed engagement letter/);
  assert.match(params.system, /payment receipt/);

  const pdf = model('{"label":"signed engagement letter","confidence":"high","signedOn":"2026-12-01"}');
  assert.deepEqual(await labelDocument({ bytes: PDF, mime: "application/pdf", labels }, { client: pdf.client }), {
    label: "signed engagement letter",
    confidence: "high",
    signedOn: "2026-12-01",
  });
  assert.equal(pdf.sent[0].params.messages[0].content[0].type, "document");

  const odd = model('{"label":"Bank statement","confidence":"certain","signedOn":"1 Dec"}');
  assert.deepEqual(await labelDocument({ bytes: JPEG, mime: "image/jpeg", labels }, { client: odd.client }), { label: null, confidence: "low" });
  assert.equal(await labelDocument({ bytes: JPEG, mime: "image/jpeg", labels }, { client: model("no idea").client }), null);
  const down = { messages: { create: async () => { throw new Error("529"); } } };
  assert.equal(await labelDocument({ bytes: JPEG, mime: "image/jpeg", labels }, { client: down }), null);
});

test("replacing an AI-filed document keeps its file and its label", db, async () => {
  const c = await client();
  await send(LEGAL, c, stubs({ label: "Passport", confidence: "high" }));
  const [old] = await documents(c.contactId);
  const out = await lib.replaceDocument(LEGAL, admin, SEES_ALL, old.id, { fileName: "passport-v2.pdf", bytes: PDF });
  assert.deepEqual([out.document.clientFileId, out.document.label], [c.file.id, "Passport"]);
  const [now, ...more] = await lib.listDocuments(LEGAL, SEES_ALL, { kind: "contact", id: c.contactId });
  assert.equal(more.length, 0);
  assert.deepEqual([now.fileName, now.clientFileId, now.label], ["passport-v2.pdf", c.file.id, "Passport"]);
});

// ---------------------------------------------------------------------------
// Final review fixes (23 Dec 2026)
// ---------------------------------------------------------------------------

test("finding 3: a person ticking paid answers the receipt's payment check, and the AI is no longer stood down", db, async () => {
  const c = await client();
  await lib.updateFile(LEGAL, admin, c.file.id, { assignedEmployeeId: STAFF });
  // Another hand-off on the file is not the payment check: it stays.
  const other = await lib.recordAiAction(LEGAL, { fileId: c.file.id, action: "hand_to_person", input: {}, reason: "something else", confidence: "high", result: "handed" });
  await send(LEGAL, c, stubs({ label: "payment receipt", confidence: "high" }));
  const check = (await owner.query(`select id from ai_desk_actions where file_id = $1 and input->>'check' = 'payment'`, [c.file.id])).rows[0].id;
  // Saving something else resolves nothing.
  await lib.updateFile(LEGAL, admin, c.file.id, { notes: "Called the client." });
  assert.equal((await owner.query(`select resolved_at from ai_desk_actions where id = $1`, [check])).rows[0].resolved_at, null);

  await lib.updateFile(LEGAL, { employeeId: STAFF }, c.file.id, { paidAed: 1500, paidOn: "2026-12-22" });
  const stamps = (await owner.query(`select id, resolved_at from ai_desk_actions where id in ($1, $2)`, [check, other])).rows;
  assert.ok(stamps.find((r) => r.id === check).resolved_at, "the payment check is answered");
  assert.equal(stamps.find((r) => r.id === other).resolved_at, null, "the other hand-off is not");
  await owner.query(`update ai_desk_actions set resolved_at = now() where id = $1`, [other]);
  assert.equal((await lib.buildFileFacts(LEGAL, c.file.id, new Date())).openHandOff, false, "a run is no longer stood down");
});

test("finding 7: the AI's document write only adds; a tick made at the same moment stays", db, async () => {
  const c = await client();
  await lib.updateFile(LEGAL, admin, c.file.id, { documentsIn: ["Emirates ID"] });
  // The document job ticks the passport...
  await lib.recordDocumentFacts(LEGAL, c.file.id, { label: "Passport", watch: false });
  assert.deepEqual((await fileRow(c.file.id)).documents_in, ["Emirates ID", "Passport"]);
  // ...while a run that read the file before it writes what it saw plus a photo.
  const written = await lib.updateFile(LEGAL, { ai: true }, c.file.id, { documentsIn: ["Emirates ID", "Photo"] });
  assert.deepEqual(written.documentsIn, ["Emirates ID", "Passport", "Photo"]);
  assert.deepEqual((await fileRow(c.file.id)).documents_in, ["Emirates ID", "Passport", "Photo"]);
  // A person may still take a tick off.
  await lib.updateFile(LEGAL, admin, c.file.id, { documentsIn: ["Emirates ID"] });
  assert.deepEqual((await fileRow(c.file.id)).documents_in, ["Emirates ID"]);
});
