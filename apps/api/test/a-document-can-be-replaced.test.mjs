/**
 * Replace a document (17 Dec 2026): PUT /:slug/documents/:id/file swaps in a
 * new version. The upload is read by the same gate as Add, before any
 * database work; the data layer decides who may (admin or whoever added it).
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

const SFS = { id: "org-sfs", slug: "sfs-international", name: "SFS International", timezone: "Asia/Dubai" };
const A = "00000000-0000-4000-8000-0000000000a1";
const DOC = "00000000-0000-4000-8000-0000000000c1";
const calls = [];
let answer = null;
const nope = (name) => async () => { throw new Error(`${name} is not part of this test`); };

mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => (slug === SFS.slug ? SFS : null),
    replaceDocument: async (org, actor, viewer, id, file) => (calls.push(["replaceDocument", org, actor, viewer, id, file.fileName, file.bytes.byteLength]), answer),
    addDocument: async (org, actor, viewer, owner, file) => (calls.push(["addDocument", owner, file.kind]), { document: { id: "new" } }),
    agreementTemplates: nope("agreementTemplates"),
    dealAgreements: nope("dealAgreements"),
    documentFile: nope("documentFile"),
    listDocuments: nope("listDocuments"),
    removeDocument: nope("removeDocument"),
    saveAgreementTemplate: nope("saveAgreementTemplate"),
    sendAgreement: nope("sendAgreement"),
    startAgreement: nope("startAgreement"),
    updateAgreement: nope("updateAgreement"),
    voidAgreement: nope("voidAgreement"),
  },
});

const { agreementsRoute } = await import("../src/routes/agreements.ts");
const { documentUploadGate } = await import("../src/lib/document-upload.ts");
const STAFF = { sub: "s", role: "employee", employeeId: A, organizationId: SFS.id, organizationSlug: SFS.slug };
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
const form = (withFile = true) => {
  const f = new FormData();
  if (withFile) f.set("file", new File([PDF], "passport v2.pdf", { type: "application/pdf" }));
  f.set("kind", "passport");
  return f;
};
const send = (method, path, body) => {
  const app = new Hono();
  app.use("/:slug/*", documentUploadGate);
  app.use("*", async (c, next) => (c.set("scope", STAFF), next()));
  app.route("/", agreementsRoute);
  return app.request(path, { method, body });
};

beforeEach(() => {
  calls.length = 0;
  answer = null;
});

test("PUT a new file: the replace is asked for with the signed-in person, the id and the file", async () => {
  answer = { document: { id: "v2", fileName: "passport v2.pdf" } };
  const res = await send("PUT", `/${SFS.slug}/documents/${DOC}/file`, form());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { document: { id: "v2", fileName: "passport v2.pdf" } });
  assert.deepEqual(calls, [["replaceDocument", SFS.id, { employeeId: A }, { employeeId: A, seesAll: false }, DOC, "passport v2.pdf", PDF.byteLength]]);
});

test("a refusal says why (400); not found or not theirs is 404; no file is 400", async () => {
  answer = { refused: "Only an admin or whoever added it can replace a document." };
  let res = await send("PUT", `/${SFS.slug}/documents/${DOC}/file`, form());
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /whoever added it/);

  answer = null;
  res = await send("PUT", `/${SFS.slug}/documents/${DOC}/file`, form());
  assert.equal(res.status, 404);

  calls.length = 0;
  res = await send("PUT", `/${SFS.slug}/documents/${DOC}/file`, form(false));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /Choose a file/);
  assert.deepEqual(calls, []);

  res = await send("PUT", `/nobody/documents/${DOC}/file`, form());
  assert.equal(res.status, 404);
});

test("Add still goes to Add: POST /documents/contact/<id> is not taken for a replace", async () => {
  const res = await send("POST", `/${SFS.slug}/documents/contact/${DOC}`, form());
  assert.equal(res.status, 201);
  assert.deepEqual(calls, [["addDocument", { kind: "contact", id: DOC }, "passport"]]);
});

test("the upload gate reads a replace before any database work, as it does for Add", async () => {
  const seen = [];
  const app = new Hono();
  app.use("/:slug/*", documentUploadGate);
  app.all("*", (c) => (seen.push([c.req.method, !!c.get("documentUpload")]), c.text("ok")));
  await app.request(`/${SFS.slug}/documents/${DOC}/file`, { method: "PUT", body: form() });
  await app.request(`/${SFS.slug}/documents/contact/${DOC}`, { method: "POST", body: form() });
  await app.request(`/${SFS.slug}/documents/${DOC}/file`, { method: "POST", body: form() });
  assert.deepEqual(seen, [["PUT", true], ["POST", true], ["POST", false]]);
});
