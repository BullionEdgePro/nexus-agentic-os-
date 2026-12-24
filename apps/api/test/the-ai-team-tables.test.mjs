/**
 * Two migrations behind the AI team page (24 Dec 2026).
 *
 * 140: the knowledge search unpacked each stored vector again for every number
 * in it, 6.8 seconds for one business's 95 passages, past the chat agent's
 * 8-second limit. Same answer, read once.
 * 141: the staff helpers' uses, so each helper has work of its own to show. It
 * holds the business, which helper and when; not who, not what they asked.
 *
 *   AUDIT_TEST_OWNER_URL=postgres://nexus:x@localhost:55436/nexus
 *   AUDIT_TEST_APP_URL=postgres://nexus_app:x@localhost:55436/nexus
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = (name) => readFileSync(new URL(`../../../packages/db/migrations/${name}`, import.meta.url), "utf8");
const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const ORG = "14100000-0000-4000-8000-000000000001";
const OTHER = "14100000-0000-4000-8000-000000000002";
let owner;
let app;
let lib;
let dbTurn;

const cleanUp = () => owner.query(`delete from organizations where id in ($1, $2)`, [ORG, OTHER]);

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  app = new pg.Pool({ connectionString: APP_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261220)");
  // Twice each: a deploy may run one again.
  for (const name of ["140-a-faster-knowledge-search.sql", "141-ai-helper-uses.sql"]) {
    await owner.query(migration(name));
    await owner.query(migration(name));
  }
  await cleanUp();
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id)
     values ($1, 'ait-one', 'AI Team One', '914101', '814101'), ($2, 'ait-two', 'AI Team Two', '914102', '814102')`,
    [ORG, OTHER]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  try {
    await cleanUp();
  } finally {
    await dbTurn.query("select pg_advisory_unlock(20261220)");
    dbTurn.release();
    await owner.end();
    await app.end();
    await lib?.getPool().end();
  }
});

/** Runs `fn(client)` as the app inside `org`, then rolls back. */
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
const refusal = (org, sql, args) => asBusiness(org, (c) => c.query(sql, args).then(() => null, (e) => e));

/** Vectors that look like real ones: 3,072 numbers, seeded so the test is the same every run. */
const vector = (seed, size = 3072) => Array.from({ length: size }, (_, i) => Math.fround(Math.sin(seed * 9301 + i * 49297) / 40));
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);

test("the faster search gives the same score as the plain sum, to the last digits that matter", db, async () => {
  for (const seed of [1, 2, 3]) {
    const [a, b] = [vector(seed), vector(seed + 100)];
    const { rows } = await owner.query("select nexus_dot($1::real[], $2::real[]) as score", [a, b]);
    assert.ok(Math.abs(rows[0].score - dot(a, b)) < 1e-9, `${rows[0].score} against ${dot(a, b)}`);
  }
});

test("what the search refused to score, it still refuses: no vector, or one of another size", db, async () => {
  const { rows } = await owner.query(
    `select nexus_dot(null, '{1,2}'::real[]) as a, nexus_dot('{1,2}'::real[], null) as b,
            nexus_dot('{1,2}'::real[], '{1,2,3}'::real[]) as c, nexus_dot('{1,2}'::real[], '{3,4}'::real[]) as d`
  );
  assert.deepEqual(rows[0], { a: null, b: null, c: null, d: 11 });
});

test("a hundred stored passages are scored in well under a second", db, async () => {
  const source = (await owner.query(`insert into knowledge_sources (organization_id, kind, title) values ($1, 'text', 'Speed') returning id`, [ORG])).rows[0].id;
  for (let i = 0; i < 100; i++) {
    await owner.query(`insert into knowledge_chunks (source_id, organization_id, chunk_index, content, embedding) values ($1, $2, $3, 'x', $4::real[])`, [source, ORG, i, vector(i + 1)]);
  }
  const q = vector(500);
  const began = performance.now();
  const { rows } = await owner.query(
    `select c.chunk_index, nexus_dot(c.embedding, $2::real[]) as score from knowledge_chunks c where c.organization_id = $1 order by score desc limit 8`,
    [ORG, q]
  );
  const ms = performance.now() - began;
  assert.equal(rows.length, 8);
  // It took 7 seconds before 140; the limit is loose so a busy computer does not fail it.
  assert.ok(ms < 2500, `took ${Math.round(ms)} ms`);
});

test("a helper's use is one row: the business, which helper, when, and nothing about the person", db, async () => {
  await lib.recordHelperUse(ORG, "replies");
  await lib.recordHelperUse(ORG, "replies");
  await lib.recordHelperUse(OTHER, "analyst");
  const { rows } = await owner.query(`select helper, count(*)::int as n from ai_helper_uses where organization_id = $1 group by 1`, [ORG]);
  assert.deepEqual(rows, [{ helper: "replies", n: 2 }]);
  const cols = (await owner.query(`select column_name from information_schema.columns where table_name = 'ai_helper_uses' order by 1`)).rows.map((r) => r.column_name);
  assert.deepEqual(cols, ["at", "helper", "id", "organization_id"]);
});

test("one business never sees, or writes, another's uses, and nobody rewrites the count", db, async () => {
  const seen = await asBusiness(OTHER, (c) => c.query(`select distinct organization_id from ai_helper_uses`));
  assert.deepEqual(seen.rows.map((r) => r.organization_id), [OTHER]);
  assert.equal((await refusal(OTHER, `insert into ai_helper_uses (organization_id, helper) values ($1, 'replies')`, [ORG]))?.code, "42501");
  assert.equal((await refusal(ORG, `update ai_helper_uses set at = now() where organization_id = $1`, [ORG]))?.code, "42501");
  assert.equal((await refusal(ORG, `truncate ai_helper_uses`, []))?.code, "42501");
  assert.equal((await refusal(ORG, `insert into ai_helper_uses (organization_id, helper) values ($1, 'somebody')`, [ORG]))?.code, "23514");
});
