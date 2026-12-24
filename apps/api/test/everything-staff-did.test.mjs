/**
 * Staff activity (24 Dec 2026): everything every member of staff did, and only
 * what they did. The owner: "all activity of staff", "even old chat history".
 * Spec: docs/superpowers/specs/2026-12-24-staff-activity-design.md
 *
 * Real database: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { staffActGroup, staffWindow, STAFF_RANGES } from "@nexus/shared";

const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };

const id = (n) => `14260000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ORG, OTHER, PIA, NED, LEFT, OUT, ADMIN] = [1, 2, 11, 12, 13, 14, 19].map(id);
const NOW = new Date();
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
let owner;
let nx;
const rows = async (sql, params) => (await owner.query(sql, params)).rows;

test("a range is whole steps, its last one holds now, and its days start at midnight in Dubai", () => {
  for (const now of ["2026-12-24T15:07:00Z", "2026-12-24T20:00:00Z", "2026-12-24T19:59:59.999Z"].map(Date.parse)) {
    for (const [range, { bins, step }] of Object.entries(STAFF_RANGES)) {
      const w = staffWindow(range, now);
      assert.equal(w.to - w.from, bins * step);
      assert.ok(w.to > now && now >= w.to - step, `${range}: now is in the last step`);
      const midnight = Date.parse("2026-12-23T20:00:00Z"); // 00:00 on 24 December in Dubai
      assert.equal(Math.abs(midnight - w.from) % step, 0, `${range}: midnight is the edge of a step`);
    }
  }
  assert.deepEqual([staffActGroup("reply", "whatsapp"), staffActGroup("reply", "email"), staffActGroup("photo", null)], ["whatsapp", "chats", "nexus"]);
});

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  await owner.query(`delete from organizations where id = any($1)`, [[ORG, OTHER]]);
  for (const [org, slug, n] of [[ORG, "acts-one", 1], [OTHER, "acts-two", 2]]) {
    await owner.query(`insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone) values ($1, $2, $2, $3, $3, 'Asia/Dubai')`, [org, slug, `91426000${n}`]);
  }
  for (const [who, org, name, active] of [[PIA, ORG, "Pia", true], [NED, ORG, "Ned", true], [LEFT, ORG, "Lee", false], [OUT, OTHER, "Olga", true]]) {
    await owner.query(`insert into employees (id, organization_id, employee_code, full_name, is_active) values ($1, $2, $4, $4, $3)`, [who, org, active, name]);
  }
  const chat = async (n, org, channel, name) => {
    await owner.query(`insert into contacts (id, organization_id, channel, wa_id, external_id, display_name) values ($1, $2, $3, $4, $5, $6)`, [id(n), org, channel, channel === "whatsapp" ? `97150000${n}` : null, channel === "whatsapp" ? null : `x${n}`, name]);
    await owner.query(`insert into conversations (id, organization_id, contact_id, channel, status) values ($1, $2, $1, $3, 'open')`, [id(n), org, channel]);
  };
  await chat(101, ORG, "whatsapp", "Ada");
  await chat(102, ORG, "facebook", "Ben");
  await chat(103, OTHER, "whatsapp", "Cy");
  await chat(104, ORG, "email", "Dee");
  const say = (n, org, chatN, at, sender, employee, body, o = {}) =>
    owner.query(
      `insert into messages (id, organization_id, conversation_id, contact_id, direction, sender_type, sender_id, employee_id, message_type, body, status, created_at, raw_payload)
       values ($1, $2, $3, $3, $4, $5, $6, $7, 'text', $8, 'sent', $9, $10)`,
      [id(n), org, id(chatN), o.direction ?? "outbound", o.type ?? "human_agent", sender, employee, body, at, o.old ? '{"history_context": {}}' : null]
    );
  await say(201, ORG, 101, ago(5), null, PIA, "Typed on her phone");
  await say(202, ORG, 101, ago(5), NED, PIA, "Ned, from Nexus, on Pia's line");
  await say(203, ORG, 101, ago(6), ADMIN, PIA, "The admin, on Pia's line");
  await say(204, ORG, 101, ago(7), null, PIA, "The AI", { type: "ai_agent" });
  await say(205, ORG, 101, ago(8), null, null, "The customer", { direction: "inbound", type: "contact" });
  await say(206, ORG, 102, ago(200), null, null, "Typed in Messenger");
  await say(207, OTHER, 103, ago(10), null, OUT, "Another business");
  await say(208, ORG, 104, ago(60 * 24 * 90), null, PIA, "An old email of hers", { old: true });
  await say(209, ORG, 101, ago(60 * 24 * 3), null, LEFT, "Somebody who has left");
  // Work inside Nexus.
  await owner.query(`insert into property_units (id, organization_id, step, reference) values ($1, $2, 'S5', 'ACT-1')`, [id(301), ORG]);
  await owner.query(`insert into workflow_moves (organization_id, unit_id, kind, to_step, by_employee_id, at) values ($1, $2, 'created', 'S5', $3, $4)`, [ORG, id(301), PIA, ago(60 * 26)]);
  // Five photos in one go, all in the same hour.
  const hour = new Date(NOW.getTime() - 60 * 60_000 * 27);
  hour.setUTCMinutes(10, 0, 0);
  for (let i = 0; i < 5; i++) {
    await owner.query(`insert into unit_photos (organization_id, unit_id, position, bytes, width, height, size, uploaded_by_employee_id, created_at) values ($1, $2, $3, '\\x00', 800, 600, 1, $4, $5)`, [ORG, id(301), i, PIA, new Date(hour.getTime() + i * 1000)]);
  }
  await owner.query(`insert into unit_portals (organization_id, unit_id, portal, wanted, changed_at, changed_by_employee_id) values ($1, $2, 'bayut', true, $3, $4), ($1, $2, 'dubizzle', true, $3, $4)`, [ORG, id(301), ago(60 * 25), PIA]);
  await owner.query(`insert into conversation_notes (organization_id, conversation_id, author, author_name, body, created_at) values ($1, $2, $3, 'Ned', 'Call him on Sunday', $4)`, [ORG, id(101), NED, ago(30)]);
  await owner.query(`insert into tasks (organization_id, contact_id, employee_id, title, status, completed_at, completed_by, created_at) values ($1, $2, $3, 'Send the brochure', 'done', $4, $5, $6), ($1, $2, $3, 'Not done yet', 'open', null, null, $6)`, [ORG, id(101), PIA, ago(40), NED, ago(500)]);
  process.env.DATABASE_URL = APP_URL;
  nx = await import("@nexus/db");
});
after(async () => {
  if (db.skip) return;
  await owner.query(`delete from organizations where id = any($1)`, [[ORG, OTHER]]);
  await owner.end();
  await nx.getPool().end();
});

const all = async (org, o = {}) => {
  const out = [];
  let before = null;
  for (let page = 0; page < 40; page++) {
    const got = await nx.staffActs(org, { limit: 3, ...o, before });
    out.push(...got.acts);
    if (!got.next) return out;
    before = got.next;
  }
  throw new Error("The list never ended");
};
const line = (a) => `${a.person?.name ?? "shared"}: ${a.kind}${a.channel ? ` ${a.channel}` : ""}${a.what ? ` ${a.what}` : ""}${a.n > 1 ? ` x${a.n}` : ""}${a.detail ? ` "${a.detail}"` : ""}`;

test("the list has every piece of work once, by whoever did it, all the way back", db, async () => {
  const acts = await all(ORG);
  assert.deepEqual(acts.slice(0, 2).map(line).sort(), ['Ned: reply whatsapp "Ned, from Nexus, on Pia\'s line"', 'Pia: reply whatsapp "Typed on her phone"'], "two at the very same moment, both there");
  assert.deepEqual(acts.slice(2).map(line), [
    'Ned: note "Call him on Sunday"',
    'Ned: task "Send the brochure"',
    'shared: reply facebook "Typed in Messenger"',
    'Pia: portal on "bayut,dubizzle"',
    'Pia: listing created "S5"',
    "Pia: photo x5",
    'Lee: reply whatsapp "Somebody who has left"',
    'Pia: reply email "An old email of hers"',
  ]);
  assert.equal(new Set(acts.map((a) => a.id)).size, acts.length);
  assert.deepEqual(acts.map((a) => a.old).filter(Boolean).length, 1);
  assert.equal(acts.at(-1).old, true, "brought in from before, at its own time");
  assert.equal(acts.find((a) => a.person?.name === "Lee").person.left, true);
  const photos = acts.find((a) => a.kind === "photo");
  assert.deepEqual([photos.unit, photos.unitId, photos.businessSlug], ["ACT-1", id(301), "acts-one"]);
  const reply = acts.find((a) => a.detail === "Typed on her phone");
  assert.deepEqual([reply.contact, reply.conversationId], ["Ada", id(101)]);
});

test("it can be asked for one person, one kind of work, or from a day", db, async () => {
  assert.deepEqual((await all(ORG, { person: NED })).map((a) => a.kind).sort(), ["note", "reply", "task"]);
  assert.deepEqual((await all(ORG, { group: "whatsapp" })).map((a) => a.person.name).sort(), ["Lee", "Ned", "Pia"]);
  assert.deepEqual((await all(ORG, { group: "chats" })).map((a) => a.channel), ["facebook", "email"]);
  assert.ok((await all(ORG, { group: "nexus" })).every((a) => a.kind !== "reply"));
  const from = await nx.staffActs(ORG, { limit: 50, before: ago(60 * 24 * 30) });
  assert.deepEqual(from.acts.map((a) => a.detail), ["An old email of hers"]);
  await assert.rejects(nx.staffActs(ORG, { limit: 3, before: "yesterday" }), /not a place in the list/);
});

test("one business's work never shows under another", db, async () => {
  assert.deepEqual((await all(OTHER)).map(line), ['Olga: reply whatsapp "Another business"']);
  const names = new Set((await all(null)).map((a) => a.businessSlug));
  assert.ok(names.has("acts-one") && names.has("acts-two"), "and with none picked, both are there");
});

test("the heartbeats are the same pieces of work, each at its own time", db, async () => {
  for (const range of ["day", "week", "month"]) {
    const w = staffWindow(range, Date.now());
    const beats = await nx.staffBeats(ORG, range, Date.now());
    const total = (who) => beats.filter((b) => b.employeeId === who).reduce((sum, b) => sum + b.n, 0);
    const listed = (await all(ORG)).filter((a) => Date.parse(a.at) >= w.from);
    for (const who of [PIA, NED]) assert.equal(total(who), listed.filter((a) => a.person?.id === who).length, `${range} ${who}`);
    assert.ok(beats.every((b) => Number.isInteger(b.bin) && b.bin >= 0 && b.bin < w.bins), range);
  }
  const day = await nx.staffBeats(ORG, "day", Date.now());
  assert.ok(day.filter((b) => b.employeeId === NED && b.kind === "reply").every((b) => b.bin >= 94), "five minutes ago is at the right edge");
  assert.deepEqual([...new Set((await nx.staffBeats(ORG, "week", Date.now())).map((b) => b.employeeId))].sort(), [PIA, NED].sort(), "people who work here now");
});

test("the page and the header's tab say the same about the last 24 hours", db, async () => {
  const pulse = await nx.staffPulse(ORG, "day");
  const now = await nx.staffNow(ORG);
  const did = (p) => p.counts.reduce((sum, c) => sum + c.n, 0);
  assert.deepEqual(pulse.people.map((p) => p.fullName), ["Ned", "Pia"]);
  assert.deepEqual([now.staff, now.active, now.pieces], [2, 2, pulse.people.reduce((sum, p) => sum + did(p), 0)]);
  assert.equal(now.beats.length, 24);
  assert.equal(now.beats.reduce((a, b) => a + b, 0), now.pieces);
  const pia = pulse.people.find((p) => p.fullName === "Pia");
  assert.deepEqual(pia.beats.whatsapp.length, 1);
  assert.equal(pia.connected, false, "nothing of hers is connected: her line is flat for that reason");
  assert.equal(Date.parse(pia.lastAt), Date.parse(ago(5)));
});
