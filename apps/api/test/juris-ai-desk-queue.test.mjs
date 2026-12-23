/**
 * The AI desk manager's queue, worker and triggers (23 Dec 2026), the
 * JurisPrime family only: a sweep every 15 minutes, plus one run per file
 * queued by an event (a client's message or document, a lead form, a person's
 * edit). ABR, SFS and Zipicka queue nothing.
 *
 * No Redis here: BullMQ's Queue is stood in for by a queue that keeps jobs by
 * id, as BullMQ does (a second add with a waiting job's id is dropped), and
 * checks every add's options with BullMQ's own validator, so an id BullMQ
 * would refuse fails here too. Meta and the model are never reached.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (139 applied),
 * run with --test-concurrency=1 and --experimental-test-module-mocks.
 * Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md
 */
import { test, before, after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Hono } from "hono";

const { Job } = await import("bullmq");

// ---------------------------------------------------------------------------
// The stand-in queue
// ---------------------------------------------------------------------------

/** Every add, in order. */
const adds = [];
/** The jobs BullMQ would hold now, by id. */
const jobs = new Map();

class FakeQueue {
  constructor(name) {
    this.name = name;
  }
  async add(name, data, opts = {}) {
    // BullMQ's own check: an id it refuses throws here as it would in production.
    Job.prototype.validateOptions.call({ opts }, { data: JSON.stringify(data) });
    adds.push({ queue: this.name, name, data, opts });
    const id = opts.jobId ?? `auto-${adds.length}`;
    if (jobs.has(id)) return jobs.get(id);
    const job = { id, name, data, opts, state: opts.delay ? "delayed" : "waiting" };
    job.isActive = async () => job.state === "active";
    jobs.set(id, job);
    return job;
  }
  async getJob(id) {
    return jobs.get(id);
  }
}

/** A job ends as BullMQ ends it: gone when removeOnComplete is true, else kept (and its id still taken). */
function finish(id) {
  const job = jobs.get(id);
  if (job.opts.removeOnComplete === true) jobs.delete(id);
  else job.state = "completed";
}
const queued = (name) => [...jobs.values()].filter((j) => j.name === name && j.state !== "completed");

mock.module("bullmq", { namedExports: { Queue: FakeQueue, Job } });
mock.module(new URL("../src/queue/queue.ts", import.meta.url).href, {
  namedExports: { getRedisConnection: () => ({}) },
});
const quiet = () => {};
const warned = [];
mock.module(new URL("../src/lib/logger.ts", import.meta.url).href, {
  namedExports: { logger: { error: (...a) => warned.push(a), warn: (...a) => warned.push(a), info: quiet, debug: quiet } },
});
mock.module(new URL("../src/lib/whatsapp-client.ts", import.meta.url).href, {
  namedExports: {
    sendWhatsAppText: async () => {
      throw new Error("Meta is never reached in this test");
    },
    sendWhatsAppTemplate: async () => {
      throw new Error("Meta is never reached in this test");
    },
    downloadWhatsAppMedia: async () => {
      throw new Error("Meta is never reached in this test");
    },
  },
});
mock.module(new URL("../src/lib/pubsub.ts", import.meta.url).href, {
  namedExports: { publishInboxEvent: async () => {} },
});

const deskQueue = await import("../src/queue/juris-ai-desk-queue.ts");

beforeEach(() => {
  adds.length = 0;
  jobs.clear();
  warned.length = 0;
});

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---------------------------------------------------------------------------
// The queue itself
// ---------------------------------------------------------------------------

test("a burst of runs for one file is one job, and a finished run does not swallow the next", async () => {
  for (let i = 0; i < 5; i += 1) await deskQueue.queueFileRun("org-1", "file-1");
  assert.equal(adds.length, 5);
  assert.ok(adds.every((a) => a.opts.jobId === "file-file-1" && a.opts.attempts === 1));
  assert.equal(queued("file").length, 1);
  finish("file-file-1");
  await deskQueue.queueFileRun("org-1", "file-1");
  assert.equal(queued("file").length, 1, "the run after the finished one gets a job of its own");
  assert.deepEqual(queued("file")[0].data, { organizationId: "org-1", fileId: "file-1" });
});

test("an event while the file's run is going queues one more, a minute later", async () => {
  await deskQueue.queueFileRun("org-1", "file-2");
  jobs.get("file-file-2").state = "active";
  await deskQueue.queueFileRun("org-1", "file-2");
  await deskQueue.queueFileRun("org-1", "file-2");
  const again = jobs.get("file-again-file-2");
  assert.ok(again, "one more run");
  assert.equal(again.opts.delay, 60_000);
  assert.equal(queued("file").length, 2);
});

test("an event while the held run (or the follow-up run) is going queues one more, not a run that would stand down", async () => {
  await deskQueue.queueFileRun("org-1", "file-6", deskQueue.AFTER_HOLD_MS);
  jobs.get("file-held-file-6").state = "active";
  await deskQueue.queueFileRun("org-1", "file-6");
  assert.equal(jobs.get("file-file-6"), undefined, "no run now: the lock is held, it would stand down");
  assert.equal(jobs.get("file-again-file-6")?.opts.delay, 60_000, "one more, a minute later");

  // The follow-up itself running: the next event's run goes under the plain id, a minute later.
  jobs.clear();
  await deskQueue.queueFileRun("org-1", "file-7");
  jobs.delete("file-file-7");
  await deskQueue.queueFileRun("org-1", "file-7");
  assert.ok(jobs.get("file-file-7"));
  jobs.get("file-file-7").state = "active";
  await deskQueue.queueFileRun("org-1", "file-7");
  jobs.delete("file-file-7");
  jobs.get("file-again-file-7").state = "active";
  await deskQueue.queueFileRun("org-1", "file-7");
  assert.equal(jobs.get("file-file-7")?.opts.delay, 60_000, "not dropped behind the running follow-up");
});

test("a run that turns active between the check and the add still gets its follow-up", async () => {
  const real = new FakeQueue("juris-ai-desk");
  await real.add("file", { organizationId: "org-1", fileId: "file-8" }, { jobId: "file-file-8" });
  jobs.get("file-file-8").state = "active";
  // The check saw nothing running (it started a moment later); the add then lands on the active id.
  const racing = { add: (...a) => real.add(...a), getJob: async () => undefined };
  await deskQueue.queueFileRun("org-1", "file-8", 0, racing);
  assert.equal(jobs.get("file-again-file-8")?.opts.delay, 60_000, "BullMQ dropped the add; the follow-up is queued instead");
});

test("a person's move waits out the 30-minute hold, beside a waiting run, not inside it", async () => {
  await deskQueue.queueFileRun("org-1", "file-3");
  await deskQueue.queueFileRun("org-1", "file-3", deskQueue.AFTER_HOLD_MS);
  assert.equal(deskQueue.AFTER_HOLD_MS, 31 * 60_000);
  const held = jobs.get("file-held-file-3");
  assert.equal(held.opts.delay, 31 * 60_000);
  assert.equal(held.state, "delayed");
  assert.equal(queued("file").length, 2);
});

test("the sweep is every 15 minutes, two runs at once at most, and watched by its heartbeat", async () => {
  await deskQueue.scheduleJurisAiDesk();
  assert.equal(adds[0].queue, "juris-ai-desk");
  assert.equal(adds[0].name, "sweep");
  assert.deepEqual(adds[0].opts.repeat, { pattern: "*/15 * * * *" });
  const worker = read("src/worker.ts");
  assert.match(worker, /new Worker\(JURIS_AI_DESK_QUEUE, processJurisAiDeskJob, \{ connection: getRedisConnection\(\), concurrency: 2 \}\)/);
  assert.match(worker, /^scheduleJurisAiDesk\(\)$/m);
  assert.match(worker, /jurisAiDeskWorker\.close\(\)/);
  assert.match(read("src/queue/juris-ai-desk-processor.ts"), /withJobHeartbeat\("juris-ai-desk"/);
  const { SCHEDULED_JOBS, JOB_STALE_AFTER_SECONDS } = await import("@nexus/shared");
  assert.ok(SCHEDULED_JOBS.includes("juris-ai-desk"));
  assert.ok(JOB_STALE_AFTER_SECONDS["juris-ai-desk"] > JOB_STALE_AFTER_SECONDS.operators);
});

test("the message pipeline calls the hook after the reply, without waiting on it", () => {
  const processor = read("src/queue/processor.ts");
  const answer = processor.slice(processor.indexOf("async function answerOneMessage"), processor.indexOf("type ServingDecision"));
  const hook = answer.indexOf("aiDeskAfterInbound(");
  assert.ok(hook > 0, "the pipeline calls the AI desk hook");
  assert.ok(hook > answer.indexOf("const pending = deferred.memory"), "after the reply's transaction has closed");
  assert.match(answer, /void Promise\.resolve\(\)\s*\.then\(\(\) => aiDeskAfterInbound\(aiDesk\)\)\s*\.catch\(/, "not awaited, and not even a synchronous throw escapes");
  assert.match(read("src/routes/lead-forms-public.ts"), /if \(got\.fileId\) await aiDeskAfterLead\(got\.organizationId, got\.fileId\)/);
});

// ---------------------------------------------------------------------------
// The database
// ---------------------------------------------------------------------------

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `14800000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const STAFF = id(11);
const STAFF_2 = id(12);
const ADMIN = id(14);
const SVC_VISA = id(21);
const admin = { adminId: ADMIN };
const NUMBER = "914800";
const WA = "97150746800";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

let owner;
let dbTurn;
let lib;
let processor;
let triggers;
let documents;
let routes;
let tenancy;
let LEGAL; // juris-prime-legal
let PRIME; // juris-prime
let ABR;
let SFS;
let modes = [];
let followupsBefore = [];
const createdOrgs = [];
const contacts = [];
const formIds = [];
let seq = 0;

const mode = (org, m) => owner.query(`update organizations set ai_desk_manager = $2 where id = $1`, [org, m]);

async function contact(org, name) {
  seq += 1;
  const { rows } = await owner.query(`insert into contacts (organization_id, wa_id, display_name) values ($1, $2, $3) returning id`, [
    org,
    `${WA}${String(seq).padStart(2, "0")}`,
    name ?? `AIQ Client ${seq}`,
  ]);
  contacts.push(rows[0].id);
  return rows[0].id;
}

/** A client of `org` with an open file, and the chat their messages arrive in. */
async function client(org, lane, { owns = org, routed = org } = {}) {
  const contactId = await contact(owns);
  if (owns !== org) await owner.query(`update contacts set served_organization_ids = array[$2, $3]::uuid[] where id = $1`, [contactId, owns, org]);
  const made = await lib.openFile(org, admin, { contactId, lane, ...(lane === "visa" ? { serviceId: SVC_VISA } : {}) });
  assert.ok(made.file, `a ${lane} file opened`);
  const { rows } = await owner.query(
    `insert into conversations (organization_id, contact_id, routed_organization_id) values ($1, $2, $3) returning id`,
    [owns, contactId, routed]
  );
  return { contactId, file: made.file, conversationId: rows[0].id, owns };
}

async function inbound(c, type = "text") {
  seq += 1;
  const payload = type === "text" ? { text: { body: "Hello" } } : { [type]: { id: `aiq-media-${seq}`, mime_type: "image/jpeg" } };
  const { rows } = await owner.query(
    `insert into messages (organization_id, conversation_id, contact_id, direction, sender_type, status, message_type, body, raw_payload)
     values ($1, $2, $3, 'inbound', 'contact', 'delivered', $4, $5, $6::jsonb) returning id`,
    [c.owns, c.conversationId, c.contactId, type, type === "text" ? "Hello" : null, JSON.stringify(payload)]
  );
  return rows[0].id;
}

const row = async (fileId) => (await owner.query(`select * from client_files where id = $1`, [fileId])).rows[0];
const hook = (c, messageId, messageType) =>
  triggers.aiDeskAfterInbound({ conversationId: c.conversationId, contactId: c.contactId, messageId, messageType });

/** A route call as a person, in the request's own tenant transaction, as index.ts mounts it. */
function as(scope) {
  const app = new Hono();
  app.use("*", async (c, next) => {
    c.set("scope", scope);
    await next();
  });
  app.use("/:slug/*", tenancy.tenantContext);
  app.route("/", routes.clientDeskRoute);
  return app;
}
const ADMIN_SCOPE = { sub: "o", role: "operator", adminId: ADMIN };
const send = async (path, method, body) => {
  const res = await as(ADMIN_SCOPE).request(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  await triggers.aiDeskTriggersSettled();
  return res;
};

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261201)");
  const { rows: made } = await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'juris-prime-legal', 'AIQ Legal', $5, '814800', 'Asia/Dubai'),
            ($2, 'juris-prime', 'AIQ Prime', $5, '814800', 'Asia/Dubai'),
            ($3, 'abr', 'AIQ ABR', '914801', '814801', 'Asia/Dubai'),
            ($4, 'sfs', 'AIQ SFS', '914802', '814802', 'Asia/Dubai')
     on conflict (slug) do nothing returning id`,
    [id(1), id(2), id(3), id(4), NUMBER]
  );
  createdOrgs.push(...made.map((r) => r.id));
  const orgs = (await owner.query(`select id, slug, ai_desk_manager from organizations where slug in ('juris-prime-legal', 'juris-prime', 'abr', 'sfs')`)).rows;
  const orgId = (slug) => orgs.find((r) => r.slug === slug).id;
  [LEGAL, PRIME, ABR, SFS] = ["juris-prime-legal", "juris-prime", "abr", "sfs"].map(orgId);
  modes = orgs.map((r) => [r.id, r.ai_desk_manager]);
  await owner.query(`delete from contacts where wa_id like '${WA}%'`);
  await owner.query(`delete from employees where id in ($1, $2)`, [STAFF, STAFF_2]);
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, is_active) values ($1, $3, 'AIQ1', 'Jana', true), ($2, $3, 'AIQ2', 'Peter', true)`,
    [STAFF, STAFF_2, LEGAL]
  );
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  await owner.query(`insert into admins (id, email, full_name, password_hash, is_active) values ($1, 'aiq-admin@localhost.test', 'AIQ Admin', 'x', true)`, [ADMIN]);
  await owner.query(`delete from desk_services where id = $1`, [SVC_VISA]);
  await owner.query(
    `insert into desk_services (id, organization_id, lane, name, fee_kind, fee_from_aed, documents)
     values ($1, $2, 'visa', 'AIQ Zircon visa', 'fixed', 1500, '{Passport,Photo}')`,
    [SVC_VISA, LEGAL]
  );
  followupsBefore = (await owner.query(`select id from desk_followups`)).rows.map((r) => r.id);
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
  processor = await import("../src/queue/juris-ai-desk-processor.ts");
  triggers = await import("../src/services/ai-desk-triggers.ts");
  documents = await import("../src/services/ai-desk-documents.ts");
  routes = await import("../src/routes/client-desk.ts");
  tenancy = await import("../src/middleware/tenant-context.ts");
  for (const org of [LEGAL, PRIME, ABR, SFS]) await mode(org, "off");
});

after(async () => {
  if (db.skip) return;
  for (const [org, m] of modes) await mode(org, m);
  const { rows: made } = await owner.query(`select id, task_id from desk_followups where not (id = any($1::uuid[]))`, [followupsBefore]);
  await owner.query(`delete from desk_followups where id = any($1::uuid[])`, [made.map((r) => r.id)]);
  await owner.query(`delete from tasks where id = any($1::uuid[])`, [made.map((r) => r.task_id).filter(Boolean)]);
  if (formIds.length) {
    await owner.query(`delete from captured_leads where form_id = any($1::uuid[])`, [formIds]);
    await owner.query(`delete from lead_forms where id = any($1::uuid[])`, [formIds]);
  }
  const all = [...contacts, ...(await owner.query(`select id from contacts where wa_id like '${WA}%'`)).rows.map((r) => r.id)];
  await owner.query(`delete from customer_documents where contact_id = any($1::uuid[])`, [all]);
  await owner.query(`delete from conversations where contact_id = any($1::uuid[])`, [all]);
  await owner.query(`delete from contacts where id = any($1::uuid[])`, [all]);
  await owner.query(`delete from desk_services where id = $1`, [SVC_VISA]);
  await owner.query(`delete from employees where id in ($1, $2)`, [STAFF, STAFF_2]);
  await owner.query(`delete from admins where id = $1`, [ADMIN]);
  if (createdOrgs.length) await owner.query(`delete from organizations where id = any($1::uuid[])`, [createdOrgs]);
  await dbTurn.query("select pg_advisory_unlock(20261201)");
  dbTurn.release();
  await owner.end();
  await lib.getPool().end();
});

test("sweep queues open files of watch/act businesses only", db, async () => {
  await mode(LEGAL, "act");
  await mode(PRIME, "off");
  const legal = await client(LEGAL, "visa");
  const prime = await client(PRIME, "attestation");
  const abrContact = await contact(ABR);
  const abr = (await lib.openFile(ABR, admin, { contactId: abrContact, lane: "litigation" })).file;
  const sweep = { name: "sweep", data: {} };
  const ran = [];
  const deps = { manageFile: async (...a) => void ran.push(a) };

  await processor.runJurisAiDeskJob(sweep, deps);
  let files = queued("file").map((j) => j.data.fileId);
  assert.ok(files.includes(legal.file.id), "the act business's open file");
  assert.ok(!files.includes(prime.file.id), "not a business switched off");
  assert.ok(!files.includes(abr.id), "never ABR");
  assert.deepEqual(jobs.get(`file-${legal.file.id}`).data, { organizationId: LEGAL, fileId: legal.file.id });
  assert.equal(ran.length, 0, "the sweep queues runs; it does not run the manager itself");
  const beat = await owner.query(`select runs from job_heartbeats where job = 'juris-ai-desk'`);
  assert.ok(beat.rows[0]?.runs >= 1, "its heartbeat says it ran");

  await mode(PRIME, "watch");
  jobs.clear();
  await processor.runJurisAiDeskJob(sweep, deps);
  files = queued("file").map((j) => j.data.fileId);
  assert.ok(files.includes(prime.file.id), "watch mode is looked at too");
  assert.ok(files.includes(legal.file.id));
  assert.ok(!files.includes(abr.id));
});

test("one business whose files cannot be read does not stop the sweep for the other", db, async () => {
  const sent = [];
  await assert.rejects(
    processor.runJurisAiDeskJob(
      { name: "sweep", data: {} },
      {
        businesses: async () => ["org-broken", "org-fine"],
        filesToManage: async (org) => {
          if (org === "org-broken") throw new Error("the read failed");
          return ["f-1", "f-2"];
        },
        queueFileRun: async (org, fileId) => void sent.push([org, fileId]),
      }
    ),
    /AI desk sweep: 1 business failed \(2 runs queued\)\. org-broken: the read failed/
  );
  assert.deepEqual(sent, [["org-fine", "f-1"], ["org-fine", "f-2"]]);
  const beat = await owner.query(`select last_error from job_heartbeats where job = 'juris-ai-desk'`);
  assert.match(beat.rows[0].last_error, /org-broken/, "the heartbeat records the failure");
});

test("a file job runs the manager for that one file", db, async () => {
  const ran = [];
  await processor.runJurisAiDeskJob({ name: "file", data: { organizationId: LEGAL, fileId: "f-1" } }, { manageFile: async (...a) => void ran.push(a) });
  assert.equal(ran.length, 1);
  assert.deepEqual(ran[0].slice(0, 2), [LEGAL, "f-1"]);
  // As the worker calls it: BullMQ's lock token second, never read as anything. SFS: the real manager does nothing.
  await processor.processJurisAiDeskJob({ name: "file", data: { organizationId: SFS, fileId: id(99) } }, "bullmq-lock-token");
  assert.equal(adds.length, 0);
});

test("burst of media queues one run", db, async () => {
  await mode(LEGAL, "act");
  const c = await client(LEGAL, "visa");
  const messageIds = [];
  for (let i = 0; i < 10; i += 1) {
    const messageId = await inbound(c, "image");
    messageIds.push(messageId);
    void hook(c, messageId, "image");
  }
  await triggers.aiDeskTriggersSettled();
  const docs = queued("document");
  assert.equal(docs.length, 10, "one filing job per photo");
  assert.deepEqual(docs.map((j) => j.id).sort(), messageIds.map((m) => `doc-${m}`).sort());
  for (const j of docs) {
    assert.deepEqual(j.opts.removeOnComplete, { age: 86_400 }, "kept a day, so a redelivered webhook files nothing twice");
    assert.equal(j.data.conversationId, c.conversationId);
  }
  assert.equal(queued("file").length, 0, "the run waits for the documents to be filed");

  const stubs = {
    download: async () => ({ bytes: JPEG.slice().buffer, mimeType: "application/octet-stream" }),
    label: async () => ({ label: "Photo", confidence: "low" }),
  };
  const deps = { fileInboundDocument: (input) => documents.fileInboundDocument(input, stubs) };
  for (const j of docs) {
    await processor.runJurisAiDeskJob(j, deps);
    finish(j.id);
  }
  const stored = await owner.query(`select count(*)::int as n from customer_documents where client_file_id = $1`, [c.file.id]);
  assert.equal(stored.rows[0].n, 10, "ten documents stored");
  const fileAdds = adds.filter((a) => a.name === "file");
  assert.equal(fileAdds.length, 10);
  assert.ok(fileAdds.every((a) => a.opts.jobId === `file-${c.file.id}`), "the same job id each time");
  assert.equal(queued("file").length, 1, "one manager run for the file");

  // Meta redelivers one of the photos: no second filing job.
  await hook(c, messageIds[0], "image");
  assert.equal([...jobs.values()].filter((j) => j.name === "document").length, 10);
});

test("a document that cannot be filed still queues the file's run, and the job says it failed", db, async () => {
  await mode(LEGAL, "act");
  const c = await client(LEGAL, "visa");
  const messageId = await inbound(c, "image");
  await hook(c, messageId, "image");
  const [doc] = queued("document");
  await assert.rejects(
    processor.runJurisAiDeskJob(doc, {
      fileInboundDocument: async () => {
        throw new Error("Meta said no");
      },
    }),
    /Meta said no/
  );
  assert.ok(jobs.get(`file-${c.file.id}`), "the message still reaches the manager");
});

test("a client's message queues its file's run; off, SFS and ABR queue nothing", db, async () => {
  await mode(LEGAL, "watch");
  const c = await client(LEGAL, "visa");
  await hook(c, await inbound(c), "text");
  assert.deepEqual(jobs.get(`file-${c.file.id}`)?.data, { organizationId: LEGAL, fileId: c.file.id });
  assert.equal(queued("document").length, 0, "a text is not a document");

  // A shared-number chat served by the sister business runs that business's file.
  await mode(PRIME, "act");
  const sister = await client(PRIME, "attestation", { owns: LEGAL, routed: PRIME });
  await hook(sister, await inbound(sister), "text");
  assert.deepEqual(jobs.get(`file-${sister.file.id}`)?.data, { organizationId: PRIME, fileId: sister.file.id });

  jobs.clear();
  adds.length = 0;
  await mode(LEGAL, "off");
  await hook(c, await inbound(c), "text");
  await hook(c, await inbound(c, "image"), "image");
  assert.equal(adds.length, 0, "switched off: nothing");

  const sfsContact = await contact(SFS);
  const sfsChat = (await owner.query(`insert into conversations (organization_id, contact_id) values ($1, $2) returning id`, [SFS, sfsContact])).rows[0].id;
  const sfs = { contactId: sfsContact, conversationId: sfsChat, owns: SFS };
  await hook(sfs, await inbound(sfs), "text");
  await hook(sfs, await inbound(sfs, "image"), "image");
  const abrContact = await contact(ABR);
  await lib.openFile(ABR, admin, { contactId: abrContact, lane: "litigation" });
  const abrChat = (await owner.query(`insert into conversations (organization_id, contact_id) values ($1, $2) returning id`, [ABR, abrContact])).rows[0].id;
  const abr = { contactId: abrContact, conversationId: abrChat, owns: ABR };
  await hook(abr, await inbound(abr), "text");
  assert.equal(adds.length, 0, "SFS and ABR: nothing");

  // The hook never throws, whatever it is given.
  await triggers.aiDeskAfterInbound({ conversationId: "not-a-uuid", contactId: "x", messageId: "y", messageType: "text" });
  assert.equal(adds.length, 0);
  assert.ok(warned.length > 0, "a failure is logged");
});

test("a person's PATCH queues the file", db, async () => {
  await mode(LEGAL, "act");
  const c = await client(LEGAL, "visa");
  const path = `/juris-prime-legal/desk/files/${c.file.id}`;

  let res = await send(path, "PATCH", { documentsIn: ["Passport"] });
  assert.equal(res.status, 200);
  const now = jobs.get(`file-${c.file.id}`);
  assert.ok(now, "a fact edit queues the file at once");
  assert.equal(now.opts.delay, 5_000, "in five seconds: the person's edit commits with the request, after the route answers");
  assert.deepEqual((await row(c.file.id)).documents_in, ["Passport"], "and the edit itself is kept");
  assert.deepEqual(now.data, { organizationId: LEGAL, fileId: c.file.id });

  // A reassignment holds the AI off for 30 minutes; the run comes after it.
  jobs.clear();
  res = await send(path, "PATCH", { assignedEmployeeId: STAFF_2 });
  assert.equal(res.status, 200);
  assert.equal(jobs.get(`file-${c.file.id}`), undefined, "no run now: it would stand down");
  assert.equal(jobs.get(`file-held-${c.file.id}`)?.opts.delay, 31 * 60_000);

  // Half an hour on, the form sends the same assignee with a note: nothing is
  // reassigned and nothing held, so the edit runs at once.
  await owner.query(`update client_files set ai_hold_until = null where id = $1`, [c.file.id]);
  jobs.clear();
  res = await send(path, "PATCH", { assignedEmployeeId: STAFF_2, notes: "Called" });
  assert.equal(res.status, 200);
  assert.ok(jobs.get(`file-${c.file.id}`));

  // A move and a close wait out the hold too.
  jobs.clear();
  res = await send(`${path}/move`, "POST", { from: "V1", to: "V2" });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(jobs.get(`file-held-${c.file.id}`)?.opts.delay, 31 * 60_000);
  jobs.clear();
  res = await send(`${path}/close`, "POST", { reason: "lost" });
  assert.equal(res.status, 200);
  assert.equal(jobs.get(`file-held-${c.file.id}`)?.opts.delay, 31 * 60_000);

  // Refused or not found: nothing.
  jobs.clear();
  adds.length = 0;
  res = await send(path, "PATCH", { notes: "Closed now" });
  assert.equal(res.status, 409);
  assert.equal(adds.length, 0);

  // ABR's desk: a person's edit queues nothing.
  await mode(ABR, "act"); // not a value a person can set for ABR; even so, nothing
  const abrContact = await contact(ABR);
  const abr = (await lib.openFile(ABR, admin, { contactId: abrContact, lane: "litigation" })).file;
  res = await send(`/abr/desk/files/${abr.id}`, "PATCH", { notes: "Hearing set" });
  assert.equal(res.status, 200);
  assert.equal(adds.length, 0);
  await mode(ABR, "off");
});

test("a lead form that opens a file queues it", db, async () => {
  await mode(LEGAL, "act");
  const form = await lib.createLeadForm(LEGAL, { employeeId: STAFF }, { name: "AIQ visa ads", source: "Google Ads", mode: "manual", agentIds: [], passAfterMinutes: null, active: true });
  formIds.push(form.id);
  const got = await lib.captureLead(form.token, { name: "Lina Lead", phone: `${WA}99`, email: null, message: "Visa please", consentContact: true, service: "zircon visa" });
  assert.ok(got.fileId, "the lead opened a file and says which");
  const file = (await owner.query(`select organization_id from client_files where id = $1`, [got.fileId])).rows[0];
  assert.equal(file.organization_id, LEGAL);
  await triggers.aiDeskAfterLead(got.organizationId, got.fileId);
  await triggers.aiDeskTriggersSettled(); // the route awaits the switch check; the add to Redis is fired, not awaited
  assert.deepEqual(jobs.get(`file-${got.fileId}`)?.data, { organizationId: LEGAL, fileId: got.fileId });

  jobs.clear();
  await mode(LEGAL, "off");
  await triggers.aiDeskAfterLead(got.organizationId, got.fileId);
  await triggers.aiDeskTriggersSettled(); // the route awaits the switch check; the add to Redis is fired, not awaited
  assert.equal(jobs.size, 0, "switched off: nothing");
});

test("follow-up tasks stop for Juris in act mode", db, async () => {
  const due = async () => {
    const c = await client(LEGAL, "visa");
    await owner.query(`update client_files set created_at = now() - interval '25 hours', in_step_since = now() - interval '25 hours' where id = $1`, [c.file.id]);
    return c.file.id;
  };
  const made = async (fileId) => (await owner.query(`select kind from desk_followups where file_id = $1`, [fileId])).rows.map((r) => r.kind);

  await mode(LEGAL, "act");
  const inAct = await due();
  await lib.runDeskFollowUps(new Date());
  assert.deepEqual(await made(inAct), [], "the AI does the chasing in act mode");

  await mode(LEGAL, "watch");
  const inWatch = await due();
  await lib.runDeskFollowUps(new Date());
  assert.deepEqual(await made(inWatch), ["enquiry_d1"], "watch keeps the old chases");

  await mode(LEGAL, "off");
  const inOff = await due();
  await lib.runDeskFollowUps(new Date());
  assert.deepEqual(await made(inOff), ["enquiry_d1"], "so does off");
});
