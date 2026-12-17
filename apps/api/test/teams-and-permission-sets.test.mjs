/**
 * REM's teams and permission sets (16 Dec 2026). A team has a name, a leader
 * and members; its leader sees the team's leads. A permission set is a named
 * bundle of rights an admin gives staff: see every lead, hand leads to others,
 * run the lead settings. An agent with neither sees only their own leads.
 * Pure half here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PERMISSIONS, leadActor, leadViewer, parsePermissionSet, parseTeam } from "@nexus/shared";

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b2";

test("the rights are a fixed list, each with words an admin understands", () => {
  assert.deepEqual(PERMISSIONS.map((p) => p.key), ["see_all_leads", "assign_leads", "manage_lead_settings"]);
  for (const p of PERMISSIONS) assert.ok(p.label.length > 8 && p.help.length > 8);
});

test("a team has a name, an optional leader who is one of its members, and staff ids", () => {
  const ok = parseTeam({ name: " Marina sales ", leaderId: A, memberIds: [A, B, A] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, { name: "Marina sales", leaderId: A, memberIds: [A, B] });
  assert.deepEqual(parseTeam({ name: "X", leaderId: null, memberIds: [] }).value, { name: "X", leaderId: null, memberIds: [] });
  assert.equal(parseTeam({ name: "", leaderId: null, memberIds: [] }).ok, false);
  assert.equal(parseTeam({ name: "X", leaderId: A, memberIds: [B] }).ok, false, "the leader is in the team");
  assert.equal(parseTeam({ name: "X", leaderId: null, memberIds: ["nope"] }).ok, false);
});

test("a permission set has a name and only known rights", () => {
  const ok = parsePermissionSet({ name: "Sales manager", permissions: ["assign_leads", "manage_lead_settings", "assign_leads"] });
  assert.deepEqual(ok.value, { name: "Sales manager", permissions: ["assign_leads", "manage_lead_settings"] });
  assert.equal(parsePermissionSet({ name: "X", permissions: ["delete_everything"] }).ok, false);
  assert.equal(parsePermissionSet({ name: " ", permissions: [] }).ok, false);
});

test("what a member of staff sees of the leads: own, own team's as its leader, or all with the right", () => {
  assert.deepEqual(leadViewer({ employeeId: A, admin: false, permissions: [], ledTeamMemberIds: [] }), { employeeId: A, seesAll: false, team: [] });
  assert.deepEqual(leadViewer({ employeeId: A, admin: false, permissions: [], ledTeamMemberIds: [A, B] }), { employeeId: A, seesAll: false, team: [B] });
  assert.deepEqual(leadViewer({ employeeId: A, admin: false, permissions: ["see_all_leads"], ledTeamMemberIds: [] }), { employeeId: A, seesAll: true, team: [] });
  assert.deepEqual(leadViewer({ employeeId: null, admin: true, permissions: [], ledTeamMemberIds: [] }), { employeeId: null, seesAll: true, team: [] });
});

test("seeing every lead is not changing them: only an admin acts on anyone's lead; a leader acts on their team's", () => {
  const A = "00000000-0000-4000-8000-0000000000a1";
  const B = "00000000-0000-4000-8000-0000000000b2";
  assert.deepEqual(leadActor({ employeeId: A, admin: false, permissions: ["see_all_leads"], ledTeamMemberIds: [] }), { employeeId: A, seesAll: false, team: [] });
  assert.deepEqual(leadActor({ employeeId: A, admin: false, permissions: ["see_all_leads"], ledTeamMemberIds: [A, B] }), { employeeId: A, seesAll: false, team: [B] });
  assert.deepEqual(leadActor({ employeeId: null, admin: true, permissions: [], ledTeamMemberIds: [] }), { employeeId: null, seesAll: true, team: [] });
});

// ---- the database half: set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL (130 applied) -----------

import { before, after, beforeEach } from "node:test";
const OWNER_URL = process.env.AUDIT_TEST_OWNER_URL;
const APP_URL = process.env.AUDIT_TEST_APP_URL;
const db = { skip: !(OWNER_URL && APP_URL) && "set AUDIT_TEST_OWNER_URL and AUDIT_TEST_APP_URL" };
const ORG = "13013013-0000-4000-8000-000000000001";
const OTHER = "13013013-0000-4000-8000-000000000002";
const LEADER = "13013013-0000-4000-8000-0000000000a1";
const AGENT = "13013013-0000-4000-8000-0000000000a2";
const LONER = "13013013-0000-4000-8000-0000000000a3";
const STRANGER = "13013013-0000-4000-8000-0000000000b1";
let owner;
let dbTurn;
let lib;
let form;

before(async () => {
  if (db.skip) return;
  const pg = (await import("pg")).default;
  owner = new pg.Pool({ connectionString: OWNER_URL });
  dbTurn = await owner.connect();
  await dbTurn.query("select pg_advisory_lock(20261102)");
  await owner.query(`delete from organizations where id = any($1::uuid[])`, [[ORG, OTHER]]);
  await owner.query(
    `insert into organizations (id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id, timezone)
     values ($1, 'team-a', 'Team A', '913001', '813001', 'Asia/Dubai'), ($2, 'team-b', 'Team B', '913002', '813002', 'Asia/Dubai')`,
    [ORG, OTHER]
  );
  await owner.query(
    `insert into employees (id, organization_id, employee_code, full_name, whatsapp_number, is_active) values
       ($1, $5, 'TL', 'Lina Leader', '971500000131', true), ($2, $5, 'AG', 'Amir Agent', '971500000132', true),
       ($3, $5, 'LO', 'Lone Agent', '971500000133', true), ($4, $6, 'ST', 'Other Business', '971500000134', true)`,
    [LEADER, AGENT, LONER, STRANGER, ORG, OTHER]
  );
  const f = await owner.query(`insert into lead_forms (organization_id, name, source, mode, token) values ($1, 'Website', 'Website', 'one', repeat('T', 43)) returning id`, [ORG]);
  form = f.rows[0].id;
  for (const [name, holder] of [["Leader's lead", LEADER], ["Agent's lead", AGENT], ["Loner's lead", LONER]]) {
    await owner.query(`insert into captured_leads (organization_id, form_id, name, phone, source, assigned_employee_id) values ($1, $2, $3, '971501112233', 'Website', $4)`, [
      ORG,
      form,
      name,
      holder,
    ]);
  }
  process.env.DATABASE_URL = APP_URL;
  lib = await import("@nexus/db");
});
beforeEach(async () => {
  if (db.skip) return;
  await owner.query(`update employees set team_id = null, permission_set_id = null where organization_id = $1`, [ORG]);
  await owner.query(`delete from staff_teams where organization_id = $1`, [ORG]);
  await owner.query(`delete from permission_sets where organization_id = $1`, [ORG]);
});
after(async () => {
  if (db.skip) return;
  try {
    await owner.query(`delete from organizations where id = any($1::uuid[])`, [[ORG, OTHER]]);
  } finally {
    if (dbTurn) {
      await dbTurn.query("select pg_advisory_unlock(20261102)");
      dbTurn.release();
    }
    await owner?.end();
    await lib?.getPool().end();
  }
});

const viewerFor = async (employeeId) => {
  const a = await lib.staffAccess(ORG, employeeId);
  return leadViewer({ employeeId, admin: false, ...a });
};
const names = async (employeeId) => (await lib.capturedLeads(ORG, await viewerFor(employeeId))).map((l) => l.name).sort();

test("a team leader sees their team's leads; a member sees only their own; someone outside sees only theirs", db, async () => {
  const team = await lib.saveTeam(ORG, null, { name: "Marina", leaderId: LEADER, memberIds: [LEADER, AGENT] });
  assert.equal(typeof team, "object");
  assert.deepEqual(await names(LEADER), ["Agent's lead", "Leader's lead"]);
  assert.deepEqual(await names(AGENT), ["Agent's lead"]);
  assert.deepEqual(await names(LONER), ["Loner's lead"]);
  const report = await lib.leadReport(ORG, await viewerFor(LEADER), 7);
  assert.equal(report.byStatus.reduce((n, s) => n + s.leads, 0), 2);
});

test("a team takes only this business's staff, a name only once, and moving people keeps one team each", db, async () => {
  assert.equal(await lib.saveTeam(ORG, null, { name: "Bad", leaderId: null, memberIds: [STRANGER] }), "not-staff");
  const a = await lib.saveTeam(ORG, null, { name: "Marina", leaderId: LEADER, memberIds: [LEADER, AGENT] });
  assert.equal(await lib.saveTeam(ORG, null, { name: "marina", leaderId: null, memberIds: [] }), "taken");
  await lib.saveTeam(ORG, null, { name: "Downtown", leaderId: null, memberIds: [LEADER] });
  const teams = await lib.listTeams(ORG);
  const marina = teams.find((t) => t.id === a.id);
  assert.deepEqual(marina.memberIds, [AGENT]);
  assert.equal(marina.leaderId, null, "a leader who moved away no longer leads it");
  assert.deepEqual(teams.find((t) => t.name === "Downtown").memberIds, [LEADER]);
  assert.equal(await lib.deleteTeam(ORG, a.id), true);
  const left = await owner.query(`select team_id from employees where id = $1`, [AGENT]);
  assert.equal(left.rows[0].team_id, null);
});

test("a permission set with 'see every lead' opens all leads to the staff given it; taking it away closes them", db, async () => {
  const set = await lib.savePermissionSet(ORG, null, { name: "Sales manager", permissions: ["see_all_leads", "manage_lead_settings"] });
  assert.deepEqual(await names(LONER), ["Loner's lead"]);
  assert.equal(await lib.setStaffPermissionSet(ORG, LONER, set.id), true);
  assert.deepEqual(await names(LONER), ["Agent's lead", "Leader's lead", "Loner's lead"]);
  assert.deepEqual((await lib.listPermissionSets(ORG))[0].staffIds, [LONER]);
  assert.equal(await lib.setStaffPermissionSet(ORG, STRANGER, set.id), false, "not this business's staff");
  await lib.deletePermissionSet(ORG, set.id);
  assert.deepEqual(await names(LONER), ["Loner's lead"]);
});

test("a team leader can move their team's leads and sees per-agent figures for the team only", db, async () => {
  await lib.saveTeam(ORG, null, { name: "Marina", leaderId: LEADER, memberIds: [LEADER, AGENT] });
  const leader = await viewerFor(LEADER);
  const [agentLead] = (await lib.capturedLeads(ORG, leader)).filter((l) => l.name === "Agent's lead");
  assert.equal(await lib.setLeadStatus(ORG, leader, agentLead.id, { status: "contacted" }), true);
  const [lonerLead] = await lib.capturedLeads(ORG, await viewerFor(LONER));
  assert.equal(await lib.setLeadStatus(ORG, leader, lonerLead.id, { status: "contacted" }), false, "not their team's");
  const report = await lib.leadReport(ORG, leader, 7);
  assert.deepEqual(report.agents.map((a) => a.name).sort(), ["Amir Agent", "Lina Leader"]);
  assert.equal(report.days.length, 7);
  assert.deepEqual((await lib.leadReport(ORG, await viewerFor(AGENT), 7)).agents, []);
});

test("two admins saving the same new team at the same instant: one team, the other told the name is taken (REM polish, 17 Dec 2026)", db, async () => {
  await owner.query(`update employees set team_id = null where organization_id = $1`, [ORG]);
  await owner.query(`delete from staff_teams where organization_id = $1`, [ORG]);
  const results = await Promise.all([1, 2, 3].map(() => lib.saveTeam(ORG, null, { name: "Downtown", leaderId: null, memberIds: [AGENT] })));
  assert.equal(results.filter((r) => typeof r === "object" && r).length, 1);
  assert.equal(results.filter((r) => r === "taken").length, 2);
  const n = await owner.query(`select count(*)::int as n from staff_teams where organization_id = $1`, [ORG]);
  assert.equal(n.rows[0].n, 1);
});
