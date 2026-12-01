// The client desk's tables (1 Dec 2026, migration 114): the price list, the
// client files and their move history, plus the starting services, the AI's
// desk tools and JurisPrime Legal's visa words. Every table keeps one
// business's rows to that business; files close and are never deleted; the
// history is only ever added to; one open file per client and lane.
//
// The source checks always run. The database cases run only against the
// throwaway Postgres (schema.sql plus every migration), applying 114 as the
// owner and acting as the app's own role, `nexus_app`:
//
//   AUDIT_TEST_OWNER_URL=postgres://nexus:x@localhost:55433/nexus
//   AUDIT_TEST_APP_URL=postgres://nexus_app:x@localhost:55433/nexus
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const MIGRATION = join(root, "packages", "db", "migrations", "114-the-client-desk.sql");
const SQL = readFileSync(MIGRATION, "utf8");
const CODE = SQL.replace(/^\s*--[^\n]*$/gm, "").trim();
const TABLES = ["desk_services", "client_files", "client_file_moves"];

const SERVICES = [
  "Legal consultation", "Contract drafting and review", "Debt recovery", "Legal opinion", "Power of attorney (notarised)",
  "Mainland company formation", "Free zone company formation", "Offshore company formation", "Trade licence renewal", "PRO services",
  "Employment visa", "Family visa", "Investor visa", "Golden visa", "Visa renewal", "Visa cancellation",
  "Degree certificate attestation", "Marriage certificate attestation", "Birth certificate attestation",
  "Commercial document attestation", "True copy attestation", "Legal translation",
];

test("the migration is one bounded transaction, safe to run twice", () => {
  assert.match(CODE, /^begin;\s*set local lock_timeout = '5s';/);
  assert.match(CODE, /commit;$/);
  for (const t of TABLES) assert.match(CODE, new RegExp(`create table if not exists ${t} \\(`), t);
  assert.doesNotMatch(CODE, /create table (?!if not exists)/);
  assert.doesNotMatch(CODE, /create (unique )?index (?!if not exists)/);
  for (const m of CODE.matchAll(/create policy (\w+) on/g)) {
    assert.match(CODE, new RegExp(`drop policy if exists ${m[1]} on`), `${m[1]} is not dropped first`);
  }
  // Every seed insert skips what is already there.
  const inserts = [...CODE.matchAll(/insert into desk_services[\s\S]*?;/g)];
  assert.equal(inserts.length, 4);
  for (const i of inserts) assert.match(i[0], /on conflict do nothing;$/);
  // And seeds a lane only while the business has no service on it, so a re-run
  // never brings back a service an admin renamed (final review 5). Per lane, not
  // per business: JurisPrime Legal's three lanes are three inserts in a row.
  for (const i of inserts) {
    const lane = i[0].match(/select o\.id, '(\w+)'/)[1];
    assert.match(
      i[0],
      new RegExp(`and not exists \\(select 1 from desk_services d where d\\.organization_id = o\\.id and d\\.lane = '${lane}'\\)\\s+on conflict do nothing;$`),
      lane
    );
  }
});

test("every table keeps a business's rows to that business", () => {
  for (const t of TABLES) {
    assert.match(CODE, new RegExp(`create table if not exists ${t} \\([\\s\\S]*?organization_id\\s+uuid not null references organizations\\(id\\) on delete cascade`), t);
    assert.match(CODE, new RegExp(`alter table ${t} enable row level security;`), t);
    const policy = CODE.slice(CODE.indexOf(`create policy ${t}_tenant_isolation on ${t}`));
    assert.ok(policy.length < CODE.length, `${t} has no tenant policy`);
    const body = policy.slice(0, policy.indexOf(";"));
    assert.match(body, /using \(organization_id::text = current_setting\('app\.current_org', true\)/, t);
    assert.match(body, /with check \(organization_id::text = current_setting\('app\.current_org', true\)/, t);
  }
});

test("files are never deleted and the history is only added to", () => {
  assert.match(CODE, /grant select, insert, update on desk_services to nexus_app;/);
  assert.match(CODE, /grant select, insert, update on client_files to nexus_app;/);
  assert.match(CODE, /grant select, insert on client_file_moves to nexus_app;/);
  assert.doesNotMatch(CODE, /grant [^;]*delete[^;]* on (desk_services|client_files|client_file_moves)/);
  assert.doesNotMatch(CODE, /grant [^;]*update[^;]* on client_file_moves/);
  assert.match(CODE, /revoke delete on desk_services from nexus_app;/);
  assert.match(CODE, /revoke delete on client_files from nexus_app;/);
  assert.match(CODE, /revoke update, delete on client_file_moves from nexus_app;/);
  // TRUNCATE skips row-level security and "no DELETE"; REFERENCES and TRIGGER are
  // not the app's to use either (final review 5).
  assert.match(CODE, /revoke truncate, references, trigger on desk_services, client_files, client_file_moves from nexus_app;/);
  assert.doesNotMatch(CODE, /grant [^;]*(truncate|references|trigger)[^;]* on (desk_services|client_files|client_file_moves)/);
});

test("one open file per client and lane; the payment link is https and short", () => {
  assert.match(CODE, /create unique index if not exists client_files_one_open on client_files \(organization_id, contact_id, lane\) where closed_at is null;/);
  assert.match(CODE, /create unique index if not exists \w+ on desk_services \(organization_id, lane, lower\(name\)\);/);
  assert.match(CODE, /payment_link\s+text check \(payment_link ~ '\^https:\/\/' and length\(payment_link\) <= 500\)/);
});

test("each lane's steps and close reasons are in the checks", () => {
  assert.match(CODE, /\^\(L\[1-7\]\|B\[1-7\]\|V\[1-7\]\|A\[1-6\]\)\$/);
  for (const r of ["completed", "passed_to_abr", "not_engaged", "conflict", "no_response", "lost", "refused", "delivered"]) {
    assert.match(CODE, new RegExp(`'${r}'`), r);
  }
  assert.match(CODE, /when 'legal'\s+then array\['completed', 'passed_to_abr', 'not_engaged', 'conflict', 'no_response'\]/);
  assert.match(CODE, /when 'setup'\s+then array\['completed', 'lost', 'no_response'\]/);
  assert.match(CODE, /when 'visa'\s+then array\['completed', 'refused', 'lost', 'no_response'\]/);
  assert.match(CODE, /else\s+array\['delivered', 'lost', 'no_response'\]/);
  for (const k of ["fixed", "range", "lawyer_sets", "staff_confirms"]) assert.match(CODE, new RegExp(`'${k}'`), k);
  assert.match(CODE, /lane <> 'legal' or fee_kind = 'lawyer_sets'/);
});

test("the starting services, the AI's tools and the visa words are in", () => {
  for (const name of SERVICES) assert.ok(CODE.includes(`('${name}',`), name);
  assert.equal(SERVICES.length, 22);
  for (const tool of ["look_up_service", "open_client_file", "my_file_status"]) assert.match(CODE, new RegExp(`'${tool}'`), tool);
  assert.match(CODE, /update agent_configs/);
  assert.match(CODE, /update organizations set routing_keywords = array\(\s*select distinct unnest\(routing_keywords \|\| array\[[^\]]*'visa'[^\]]*'فيزا'[^\]]*\]\)\s*\) where slug = 'juris-prime-legal' and is_active;/);
});

// ---------------------------------------------------------------------------
// Against a real Postgres
// ---------------------------------------------------------------------------

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "11400000-0000-4000-8000-000000000001";
const OTHER = "11400000-0000-4000-8000-000000000002";
const LEAD = "11400000-0000-4000-8000-0000000000c1";
const FILE = "11400000-0000-4000-8000-0000000000f1";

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

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  app = new pg.Pool({ connectionString: APP_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261201)");
  await owner.query(SQL);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'cd-legal', 'Desk Legal', '911401', '811401', 'Asia/Dubai'),
            ($2, 'cd-other', 'Desk Other', '911402', '811402', 'Asia/Dubai')`,
    [ORG, OTHER]
  );
  await owner.query(`insert into contacts (id, organization_id, wa_id, display_name) values ($1, $2, '971507000114', 'Client one')`, [LEAD, ORG]);
  await owner.query(`insert into client_files (id, organization_id, contact_id, opened_by, lane, step) values ($1, $2, $3, 'staff', 'visa', 'V1')`, [FILE, ORG, LEAD]);
});

after(async () => {
  if (db.skip) return;
  await owner.query(`delete from organizations where id in ($1, $2)`, [ORG, OTHER]);
  if (dbTurn) {
    await dbTurn.query("select pg_advisory_unlock(20261201)");
    dbTurn.release();
  }
  await app.end();
  await owner.end();
});

test("the migration runs twice without error", db, async () => {
  await owner.query(SQL);
  await owner.query(SQL);
});

test("another business neither sees nor writes this one's files", db, async () => {
  const seen = await asBusiness(OTHER, (c) => c.query("select id from client_files where id = $1", [FILE]));
  assert.equal(seen.rowCount, 0);
  const err = await failure(OTHER, `insert into client_files (organization_id, contact_id, opened_by, lane, step) values ($1, $2, 'ai', 'setup', 'B1')`, [ORG, LEAD]);
  assert.match(String(err?.message), /row-level security/);
});

test("files are never deleted and the history is only added to", db, async () => {
  assert.equal((await failure(ORG, `delete from client_files where id = $1`, [FILE]))?.code, "42501");
  assert.equal((await failure(ORG, `delete from desk_services`))?.code, "42501");
  const ok = await failure(ORG, `insert into client_file_moves (organization_id, file_id, kind, to_step, by_ai) values ($1, $2, 'open', 'V1', true)`, [ORG, FILE]);
  assert.equal(ok, null);
  assert.equal((await failure(ORG, `update client_file_moves set to_step = 'V2'`))?.code, "42501");
  assert.equal((await failure(ORG, `delete from client_file_moves`))?.code, "42501");
  for (const table of ["desk_services", "client_files", "client_file_moves"]) {
    assert.equal((await failure(ORG, `truncate ${table}`))?.code, "42501", `truncate ${table}`);
  }
});

test("a second open file for the same client and lane is refused; another lane or a closed one is fine", db, async () => {
  const dup = await failure(ORG, `insert into client_files (organization_id, contact_id, opened_by, lane, step) values ($1, $2, 'ai', 'visa', 'V2')`, [ORG, LEAD]);
  assert.equal(dup?.code, "23505");
  const other = await failure(ORG, `insert into client_files (organization_id, contact_id, opened_by, lane, step) values ($1, $2, 'ai', 'setup', 'B1')`, [ORG, LEAD]);
  assert.equal(other, null);
  const closed = await failure(
    ORG,
    `insert into client_files (organization_id, contact_id, opened_by, lane, step, closed_at, closed_reason) values ($1, $2, 'ai', 'visa', 'V7', now(), 'completed')`,
    [ORG, LEAD]
  );
  assert.equal(closed, null);
});

test("the checks refuse a step of another lane, a foreign close reason and a plain-http link", db, async () => {
  const insert = (cols, vals) =>
    failure(ORG, `insert into client_files (organization_id, contact_id, opened_by, ${cols}) values ($1, $2, 'ai', ${vals})`, [ORG, LEAD]);
  assert.equal((await insert("lane, step", "'setup', 'V1'"))?.code, "23514");
  assert.equal((await insert("lane, step, closed_at, closed_reason", "'attestation', 'A6', now(), 'refused'"))?.code, "23514");
  assert.equal((await insert("lane, step, closed_reason", "'attestation', 'A6', 'delivered'"))?.code, "23514");
  assert.equal((await insert("lane, step, payment_link", "'setup', 'B3', 'http://pay.example/x'"))?.code, "23514");
  assert.equal((await insert("lane, step, payment_link", "'setup', 'B3', 'https://pay.example/x'")), null);
});

test("a legal service with a fixed fee is refused; the fee shapes hold", db, async () => {
  const svc = (lane, kind, from, to) =>
    failure(ORG, `insert into desk_services (organization_id, lane, name, fee_kind, fee_from_aed, fee_to_aed) values ($1, $2, 'T ' || gen_random_uuid(), $3, $4, $5)`, [ORG, lane, kind, from, to]);
  assert.equal((await svc("legal", "fixed", 500, null))?.code, "23514");
  assert.equal((await svc("legal", "lawyer_sets", null, null)), null);
  assert.equal((await svc("setup", "fixed", 500, 600))?.code, "23514");
  assert.equal((await svc("setup", "range", 600, 500))?.code, "23514");
  assert.equal((await svc("setup", "range", 500, 600)), null);
  assert.equal((await svc("setup", "staff_confirms", 500, null))?.code, "23514");
});
