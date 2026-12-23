// The AI desk manager's tables (23 Dec 2026, migration 139): the off / watch /
// act switch, the AI's action log, and the links from a document to its file.
// The log is only added to: the app may stamp an undo or a resolve on a row,
// never rewrite or delete it.
//
// Database cases run only against the throwaway Postgres (every migration up to
// 138), applying 139 as the owner and acting as the app's own role:
//
//   AUDIT_TEST_OWNER_URL=postgres://nexus:x@localhost:55436/nexus
//   AUDIT_TEST_APP_URL=postgres://nexus_app:x@localhost:55436/nexus
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const MIGRATION = join(here, "..", "..", "..", "packages", "db", "migrations", "139-juris-ai-desk.sql");

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "13900000-0000-4000-8000-000000000001";
const OTHER = "13900000-0000-4000-8000-000000000002";
const LEAD = "13900000-0000-4000-8000-0000000000c1";
const FILE = "13900000-0000-4000-8000-0000000000f1";

let owner;
let app;
let dbTurn;

/** Runs `fn(client)` as nexus_app inside `org`, then rolls back. */
async function asBusiness(org, fn) {
  const client = await app.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.current_org', $1, true)", [org]);
    return await fn(client);
  } finally {
    await client.query("rollback");
    client.release();
  }
}

/** The error a statement raises as nexus_app inside `org`, or null when it succeeds. */
const failure = (org, sql, args = []) =>
  asBusiness(org, async (c) => {
    try {
      await c.query(sql, args);
      return null;
    } catch (err) {
      return err;
    }
  });

const LOG = `insert into ai_desk_actions (organization_id, file_id, action, reason, confidence, result)
             values ($1, $2, 'wait', 'nothing to do yet', 'high', 'watched') returning id`;

const cleanUp = () => owner.query(`delete from organizations where id in ($1, $2)`, [ORG, OTHER]);

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  app = new pg.Pool({ connectionString: APP_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261201)");
  await cleanUp();
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'aid-one', 'AI Desk One', '913901', '813901', 'Asia/Dubai'),
            ($2, 'aid-two', 'AI Desk Two', '913902', '813902', 'Asia/Dubai')`,
    [ORG, OTHER]
  );
  await owner.query(`insert into contacts (id, organization_id, wa_id, display_name) values ($1, $2, '971507000139', 'Client one')`, [LEAD, ORG]);
  await owner.query(`insert into client_files (id, organization_id, contact_id, opened_by, lane, step) values ($1, $2, $3, 'staff', 'visa', 'V1')`, [FILE, ORG, LEAD]);
});

after(async () => {
  if (db.skip) return;
  await cleanUp();
  if (dbTurn) {
    await dbTurn.query("select pg_advisory_unlock(20261201)");
    dbTurn.release();
  }
  await app.end();
  await owner.end();
});

test("139 adds the switch defaulting to off", db, async () => {
  const { rows } = await owner.query("select ai_desk_manager from organizations where id = $1", [ORG]);
  assert.equal(rows[0].ai_desk_manager, "off");
  for (const mode of ["watch", "act", "off"]) {
    await owner.query("update organizations set ai_desk_manager = $2 where id = $1", [ORG, mode]);
  }
  await assert.rejects(owner.query("update organizations set ai_desk_manager = 'bogus' where id = $1", [ORG]), { code: "23514" });
});

test("139 gives a file its AI columns and checks them", db, async () => {
  const { rows } = await owner.query(
    "select conflict_decision, conflict_reason, conflict_decided_by_ai, ai_paused_until, updated_by_ai, ai_hold_until from client_files where id = $1",
    [FILE]
  );
  assert.deepEqual(rows[0], {
    conflict_decision: null, conflict_reason: null, conflict_decided_by_ai: false,
    ai_paused_until: null, updated_by_ai: false, ai_hold_until: null,
  });
  const set = (col, value) => failure(ORG, `update client_files set ${col} = $2 where id = $1`, [FILE, value]);
  assert.equal(await set("conflict_decision", "clear"), null);
  assert.equal(await set("conflict_decision", "conflict"), null);
  assert.equal((await set("conflict_decision", "maybe"))?.code, "23514");
  assert.equal(await set("conflict_reason", "x".repeat(2000)), null);
  assert.equal((await set("conflict_reason", "x".repeat(2001)))?.code, "23514");
});

test("ai_desk_actions is append-only for the app role", db, async () => {
  await asBusiness(ORG, async (c) => {
    const { rows } = await c.query(LOG, [ORG, FILE]);
    const refused = async (sql) => {
      await c.query("savepoint s");
      await assert.rejects(c.query(sql, [rows[0].id]), { code: "42501" }, sql);
      await c.query("rollback to savepoint s");
    };
    await refused("delete from ai_desk_actions where id = $1");
    await refused("update ai_desk_actions set reason = 'rewritten' where id = $1");
    await refused("update ai_desk_actions set result = 'done' where id = $1");
    const stamped = await c.query(
      "update ai_desk_actions set undone_at = now(), undone_by_employee_id = null, undone_by_admin_id = gen_random_uuid(), resolved_at = now() where id = $1",
      [rows[0].id]
    );
    assert.equal(stamped.rowCount, 1);
  });
  assert.equal((await failure(ORG, "truncate ai_desk_actions"))?.code, "42501");
});

test("ai_desk_actions takes only its own actions, confidences and results", db, async () => {
  const insert = (action, confidence, result) =>
    failure(ORG, `insert into ai_desk_actions (organization_id, action, reason, confidence, result) values ($1, $2, 'r', $3, $4)`, [ORG, action, confidence, result]);
  for (const a of ["assign", "move", "close", "set_facts", "conflict_decision", "send_quote", "message_client", "hand_to_person", "wait"]) {
    assert.equal(await insert(a, "medium", "done"), null, a);
  }
  for (const r of ["done", "refused", "handed", "failed", "watched"]) assert.equal(await insert("wait", "low", r), null, r);
  assert.equal((await insert("pay", "high", "done"))?.code, "23514");
  assert.equal((await insert("wait", "certain", "done"))?.code, "23514");
  assert.equal((await insert("wait", "high", "maybe"))?.code, "23514");
});

test("ai_desk_actions is tenant-scoped", db, async () => {
  const { rows } = await owner.query(LOG, [ORG, FILE]);
  const count = (org) => asBusiness(org, async (c) => (await c.query("select id from ai_desk_actions where id = $1", [rows[0].id])).rowCount);
  assert.equal(await count(ORG), 1);
  assert.equal(await count(OTHER), 0);
  assert.match(String((await failure(OTHER, LOG, [ORG, FILE]))?.message), /row-level security/);
});

test("customer_documents links to a file", db, async () => {
  const file = "13900000-0000-4000-8000-0000000000f2";
  await owner.query(`insert into client_files (id, organization_id, contact_id, opened_by, lane, step) values ($1, $2, $3, 'staff', 'setup', 'B1')`, [file, ORG, LEAD]);
  const { rows } = await owner.query(
    `insert into customer_documents (organization_id, contact_id, kind, file_name, mime, size_bytes, bytes, client_file_id, label)
     values ($1, $2, 'other', 'passport.pdf', 'application/pdf', 1, '\\x00', $3, 'Passport') returning id`,
    [ORG, LEAD, file]
  );
  await assert.rejects(owner.query("update customer_documents set label = $2 where id = $1", [rows[0].id, "x".repeat(81)]), { code: "23514" });
  await owner.query("delete from client_files where id = $1", [file]);
  const after = await owner.query("select client_file_id, label from customer_documents where id = $1", [rows[0].id]);
  assert.deepEqual(after.rows[0], { client_file_id: null, label: "Passport" });
});

test("139 runs twice cleanly", db, async () => {
  const sql = readFileSync(MIGRATION, "utf8");
  await owner.query(sql);
  await owner.query(sql);
  // A re-run takes nothing from the undo columns and gives nothing back.
  assert.equal(await failure(ORG, "update ai_desk_actions set undone_at = now()"), null);
  assert.equal((await failure(ORG, "update ai_desk_actions set reason = 'x'"))?.code, "42501");
});

// Final review, finding 16: organizations is the hottest table, so it is locked last
// and held for the shortest time inside the migration's transaction.
test("139 alters the organizations table last", () => {
  const statements = readFileSync(MIGRATION, "utf8")
    .replace(/--.*$/gm, "")
    .split(";")
    .map((x) => x.trim().replace(/\s+/g, " "))
    .filter((x) => x && x !== "begin" && x !== "commit" && !x.startsWith("set local"));
  const onOrgs = statements.map((x, i) => (/^alter table organizations\b/i.test(x) ? i : -1)).filter((i) => i >= 0);
  assert.equal(onOrgs.length, 3, "the switch: its column and its check");
  assert.deepEqual(onOrgs, [statements.length - 3, statements.length - 2, statements.length - 1], "and nothing after them");
});
