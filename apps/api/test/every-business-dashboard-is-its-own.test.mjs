/**
 * Every business's dashboard is its own (19 Dec 2026, owner: "make sure it
 * won't mix their data, it's separated for everyone").
 *
 * Two businesses get the same kinds of rows, each under its own name: an agent,
 * a customer, a listing, a lead, goals, follow-ups, an appointment, a call, a
 * chat with a reply, and a client file. Each of the three dashboards (REM for
 * SFS, the Client Desk one for Juris Prime and Juris Prime Legal, the chat one
 * for Zipicka and ABR) is then read for each business: no name, amount or row of
 * the other business may show, and both read the same counts, since a mix-up
 * would double them. One lead even points at the other business's listing: its
 * price must not show either.
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (136 applied).
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `19121999-0000-4000-8000-${String(n).padStart(12, "0")}`;
const BIZ = {
  ALPHA: { org: id(1), slug: "iso-alpha", phone: "919991", price: 1_111_111, paid: 4_321, base: 100 },
  BRAVO: { org: id(2), slug: "iso-bravo", phone: "919992", price: 2_222_222, paid: 8_765, base: 200 },
};
const admin = { employeeId: null, seesAll: true };
let owner;
let dbTurn;
let lib;

/** One business's rows, every name carrying its tag. */
async function seed(tag) {
  const b = BIZ[tag];
  const n = (k) => id(b.base + k);
  b.agent = n(1);
  b.contact = n(2);
  b.unit = n(3);
  b.conversation = n(4);
  b.file = n(5);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, $2, $3, $4, $5, 'Asia/Dubai')`,
    [b.org, b.slug, `${tag} Business`, b.phone, `8${b.phone}`]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active) values ($1, $2, $3, $4, $5, true)`,
    [b.agent, b.org, `${tag}1`, `${tag} Agent`, `97150${b.phone}1`]
  );
  await owner.query(`insert into contacts (id, organization_id, wa_id, display_name) values ($1, $2, $3, $4)`, [
    b.contact,
    b.org,
    `97155${b.phone}2`,
    `${tag} Customer`,
  ]);
  await owner.query(
    `insert into property_units (id, organization_id, step, reference, community, purpose, price_aed, title)
     values ($1, $2, 'S7', $3, $4, 'sale', $5, $6)`,
    [b.unit, b.org, `${tag}-1`, `${tag} Community`, b.price, `${tag} Villa`]
  );
  const form = (
    await owner.query(
      `insert into lead_forms (organization_id, name, source, mode, token) values ($1, $2, 'Website', 'one', repeat($3, 43)) returning id`,
      [b.org, `${tag} Form`, tag === "ALPHA" ? "A" : "B"]
    )
  ).rows[0].id;
  // A sale closed today on the business's own listing, and an open lead in negotiation.
  await owner.query(
    `insert into captured_leads (organization_id, form_id, name, phone, source, assigned_employee_id, assigned_at, tried_employee_ids, status, unit_id, created_at, status_changed_at)
     values ($1, $2, $3, '971501112233', $6, $4, now(), array[$4]::uuid[], 'sale_closed', $5, now() - interval '2 days', now()),
            ($1, $2, $7, '971501112244', $6, $4, now(), array[$4]::uuid[], 'negotiating', null, now() - interval '1 day', now() - interval '1 day')`,
    [b.org, form, `${tag} Lead`, b.agent, b.unit, `${tag} Source`, `${tag} Second Lead`]
  );
  await owner.query(`insert into lead_goals (organization_id, new_leads, closed_leads, deal_value_aed) values ($1, 5, 2, 3000000)`, [b.org]);
  await owner.query(
    `insert into conversations (id, organization_id, contact_id, status, employee_id, first_inbound_at, opened_at, channel)
     values ($1, $2, $3, 'open', $4, now() - interval '1 day', now() - interval '1 day', 'whatsapp')`,
    [b.conversation, b.org, b.contact, b.agent]
  );
  await owner.query(
    `insert into messages (organization_id, serving_organization_id, conversation_id, contact_id, direction, sender_type, employee_id, body, created_at) values
       ($1, $1, $2, $3, 'inbound', 'contact', null, $5, now() - interval '1 day'),
       ($1, $1, $2, $3, 'outbound', 'human_agent', $4, $6, now() - interval '1 day' + interval '4 minutes')`,
    [b.org, b.conversation, b.contact, b.agent, `${tag} hello`, `${tag} reply`]
  );
  await owner.query(
    `insert into tasks (organization_id, conversation_id, contact_id, employee_id, title, due_at, status)
     values ($1, $2, $3, $4, $5, now() - interval '3 hours', 'open')`,
    [b.org, b.conversation, b.contact, b.agent, `${tag} follow-up`]
  );
  await owner.query(
    `insert into tasks (organization_id, conversation_id, contact_id, employee_id, title, due_at, status, completed_at, completed_by)
     values ($1, $2, $3, $4, $5, now() - interval '1 day', 'done', now() - interval '2 hours', $4)`,
    [b.org, b.conversation, b.contact, b.agent, `${tag} done task`]
  );
  await owner.query(
    `insert into bookings (organization_id, contact_id, employee_id, conversation_id, starts_at, ends_at, status)
     values ($1, $2, $3, $4, now() + interval '1 hour', now() + interval '2 hours', 'confirmed')`,
    [b.org, b.contact, b.agent, b.conversation]
  );
  await owner.query(
    `insert into call_logs (organization_id, conversation_id, contact_id, direction, outcome, logged_by, occurred_at)
     values ($1, $2, $3, 'outbound', 'answered', $4, now() - interval '1 hour')`,
    [b.org, b.conversation, b.contact, `${tag} Caller`]
  );
  await owner.query(
    `insert into client_files (id, organization_id, contact_id, opened_by, lane, step, quote_aed, quote_sent_at, paid_aed, paid_on, created_at)
     values ($1, $2, $3, 'staff', 'attestation', 'A2', $4, now() - interval '2 days', $4,
             ((now() at time zone 'Asia/Dubai')::date - 1), now() - interval '3 days')`,
    [b.file, b.org, b.contact, b.paid]
  );
  await owner.query(
    `insert into client_file_moves (organization_id, file_id, kind, from_step, to_step, by_employee_id, at)
     values ($1, $2, 'open', null, 'A1', $3, now() - interval '3 days')`,
    [b.org, b.file, b.agent]
  );
}

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261221)");
  await owner.query(`delete from organizations where id in ($1, $2)`, [BIZ.ALPHA.org, BIZ.BRAVO.org]);
  await seed("ALPHA");
  await seed("BRAVO");
  // A slip: one of ALPHA's leads points at BRAVO's listing. BRAVO's price and title must stay BRAVO's.
  const form = (await owner.query(`select id from lead_forms where organization_id = $1 limit 1`, [BIZ.ALPHA.org])).rows[0].id;
  await owner.query(
    `insert into captured_leads (organization_id, form_id, name, phone, source, assigned_employee_id, assigned_at, tried_employee_ids, status, unit_id, created_at, status_changed_at)
     values ($1, $2, 'ALPHA Stray Lead', '971501112255', 'ALPHA Source', $3, now(), array[$3]::uuid[], 'qualified', $4, now() - interval '1 day', now() - interval '1 day')`,
    [BIZ.ALPHA.org, form, BIZ.ALPHA.agent, BIZ.BRAVO.unit]
  );
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});

after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id in ($1, $2)`, [BIZ.ALPHA.org, BIZ.BRAVO.org]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261221)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const KINDS = {
  "REM (SFS)": (b) => lib.remDashboard(b.org, admin, 30),
  "Client Desk (Juris Prime)": (b) => lib.deskDashboard(b.org, "juris-prime", admin, 30),
  "Client Desk (Juris Prime Legal)": (b) => lib.deskDashboard(b.org, "juris-prime-legal", admin, 30),
  "chat (Zipicka)": (b) => lib.chatDashboard(b.org, "zipicka", admin, 30),
  "chat (ABR)": (b) => lib.chatDashboard(b.org, "abr", admin, 30),
};
const other = (tag) => (tag === "ALPHA" ? "BRAVO" : "ALPHA");
/** Figures that are counts, not money or times: identical rows must give identical counts. */
const counts = (d) =>
  Object.fromEntries(d.figures.filter((f) => !["pipeline", "revenue", "collected", "outstanding", "response"].includes(f.key)).map((f) => [f.key, f.value]));

for (const [kind, read] of Object.entries(KINDS)) {
  test(`the ${kind} dashboard shows each business only its own rows`, db, async () => {
    const seen = {};
    for (const tag of ["ALPHA", "BRAVO"]) {
      const dashboard = await read(BIZ[tag]);
      const text = JSON.stringify(dashboard);
      const them = BIZ[other(tag)];
      assert.ok(!text.includes(other(tag)), `${tag}'s ${kind} dashboard shows something of ${other(tag)}'s`);
      assert.ok(!text.includes(String(them.price)), `${tag}'s ${kind} dashboard shows ${other(tag)}'s listing price`);
      assert.ok(!text.includes(String(them.paid)), `${tag}'s ${kind} dashboard shows ${other(tag)}'s payment`);
      assert.ok(!text.includes(them.org) && !text.includes(them.agent) && !text.includes(them.contact), `${tag}'s ${kind} dashboard holds an id of ${other(tag)}'s`);
      seen[tag] = dashboard;
    }
    // The stray lead aside (REM only), both businesses hold the same rows, so a mix-up would show as a difference.
    if (kind.startsWith("REM")) {
      const fig = (d, key) => d.figures.find((f) => f.key === key)?.value;
      assert.equal(fig(seen.ALPHA, "revenue"), BIZ.ALPHA.price, "ALPHA's sales are ALPHA's own");
      assert.equal(fig(seen.BRAVO, "revenue"), BIZ.BRAVO.price, "BRAVO's sales are BRAVO's own");
      assert.equal(fig(seen.ALPHA, "active"), 2, "ALPHA: the open lead and the stray lead");
      assert.equal(fig(seen.BRAVO, "active"), 1, "BRAVO: its own open lead only");
    } else {
      assert.deepEqual(counts(seen.ALPHA), counts(seen.BRAVO));
      if (kind.startsWith("Client Desk")) {
        const fig = (d, key) => d.figures.find((f) => f.key === key)?.value;
        assert.equal(fig(seen.ALPHA, "collected"), BIZ.ALPHA.paid);
        assert.equal(fig(seen.BRAVO, "collected"), BIZ.BRAVO.paid);
      }
    }
  });
}

test("a staff member's dashboard is their own business's, even read with the other business's id", db, async () => {
  // The route takes the business from the address and the person from the session; the guard
  // (requireTenantScope) refuses another business's address. Underneath, a staff id from ALPHA
  // read against BRAVO finds nothing of ALPHA's and is nobody in BRAVO.
  const stray = { employeeId: BIZ.ALPHA.agent, seesAll: false };
  for (const read of [
    () => lib.remDashboard(BIZ.BRAVO.org, stray, 30),
    () => lib.chatDashboard(BIZ.BRAVO.org, "zipicka", stray, 30),
    () => lib.deskDashboard(BIZ.BRAVO.org, "juris-prime", stray, 30),
  ]) {
    const text = JSON.stringify(await read());
    assert.ok(!text.includes("ALPHA"), "nothing of ALPHA's");
    assert.ok(!text.includes("BRAVO Lead") && !text.includes("BRAVO follow-up"), "and none of BRAVO's own leads or follow-ups as if they were this person's");
  }
});

test("a lead's listing is read only from the lead's own business, in the code as well as by the database", async () => {
  // The database's row rules hide another business's listing; the queries say it too, so a
  // read that ever runs without those rules (an owner connection, a report job) still cannot mix.
  const { readFileSync } = await import("node:fs");
  for (const file of ["rem-dashboard.ts", "lead-capture.ts"]) {
    const src = readFileSync(new URL(`../../../packages/db/src/${file}`, import.meta.url), "utf8");
    const joins = src.match(/join property_units u on [^\n`]*/g) ?? [];
    assert.ok(joins.length > 0, `${file} reads listings`);
    for (const j of joins) assert.match(j, /u\.organization_id = l\.organization_id/, `${file}: ${j}`);
  }
});
