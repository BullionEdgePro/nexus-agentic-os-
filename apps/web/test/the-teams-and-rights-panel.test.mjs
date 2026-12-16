/**
 * REM's teams and permission sets (16 Dec 2026), the admin's screen on Team:
 * teams with their leader and members, permission sets with their rights in
 * plain words, and one picker per member of staff for their set.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TeamsAndRights } from "@/app/deck/team/teams-and-rights";

const LINA = { id: "e1", fullName: "Lina Leader" };
const AMIR = { id: "e2", fullName: "Amir Agent" };
const render = (props) =>
  renderToStaticMarkup(createElement(TeamsAndRights, { staff: [LINA, AMIR], teams: [], sets: [], onSaveTeam() {}, onDeleteTeam() {}, onSaveSet() {}, onDeleteSet() {}, onGiveSet() {}, ...props }));

test("empty, it explains teams and permission sets and offers to make each", () => {
  const html = render({});
  assert.match(html, /Teams/);
  assert.match(html, /Permission sets/);
  assert.match(html, />New team</);
  assert.match(html, />New permission set</);
  assert.match(html, /leader sees the team&#x27;s leads/);
});

test("a team shows its leader and members by name; a set shows its rights in plain words", () => {
  const html = render({
    teams: [{ id: "t1", name: "Marina", leaderId: "e1", memberIds: ["e1", "e2"] }],
    sets: [{ id: "s1", name: "Sales manager", permissions: ["see_all_leads", "assign_leads"], staffIds: ["e2"] }],
  });
  assert.match(html, /Marina/);
  assert.match(html, /Led by Lina Leader/);
  assert.match(html, /Amir Agent/);
  assert.match(html, /Sales manager/);
  assert.match(html, /See every lead · Hand leads to others/);
  assert.match(html, /aria-label="Permission set for Amir Agent"/);
  assert.match(html, /<option value="s1" selected="">Sales manager<\/option>/);
});

test("the owner's Team and a business admin's Team both show it", () => {
  assert.match(readFileSync(new URL("../app/deck/team/team-workspace.tsx", import.meta.url), "utf8"), /<TeamsAndRightsPanel/);
  assert.match(readFileSync(new URL("../app/deck/team/team-directory.tsx", import.meta.url), "utf8"), /admin \? <TeamsAndRightsPanel/);
});
