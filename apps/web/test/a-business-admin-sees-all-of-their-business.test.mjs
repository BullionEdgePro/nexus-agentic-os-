/**
 * A staff member can be one business's admin (8 Dec 2026). The owner: "make
 * pooja admin of sfs international realestate only no other company".
 *
 * The API decides what she gets (apps/api/test/a-business-admin-sees-only-their-
 * business.test.mjs). These pin what the screens say: the menu foot names her
 * business's admin, Chat gives her the Unassigned folder and the team-member
 * filter, and the owner turns it on and off on Team.
 * Spec: docs/superpowers/specs/2026-12-08-business-admin-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { railFootLabel, hiddenFolder, showsOwnerFilter } from "@/lib/business-admin";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the menu foot: admin, staff, and a business's own admin", () => {
  assert.deepEqual(railFootLabel("operator", null), { name: "Admin", role: "All businesses" });
  assert.deepEqual(railFootLabel("employee", null), { name: "Staff", role: "Your own work" });
  assert.deepEqual(railFootLabel("employee", { businessAdmin: false, businessName: "SFS International" }), {
    name: "Staff",
    role: "Your own work",
  });
  assert.deepEqual(railFootLabel("employee", { businessAdmin: true, businessName: "SFS International" }), {
    name: "SFS International admin",
    role: "All of SFS International",
  });
  assert.deepEqual(railFootLabel("employee", { businessAdmin: true, businessName: null }), {
    name: "Business admin",
    role: "All of your business",
  });
  // An admin account is never shown as one business's admin.
  assert.deepEqual(railFootLabel("operator", { businessAdmin: true, businessName: "SFS International" }), {
    name: "Admin",
    role: "All businesses",
  });
});

test("Chat's folders: staff lose Unassigned, the admin loses My chats, a business admin keeps both", () => {
  assert.equal(hiddenFolder("e1", false), "unassigned");
  assert.equal(hiddenFolder(null, false), "mine");
  assert.equal(hiddenFolder("e1", true), null);
});

test("the team-member filter is the admin's and the business admin's", () => {
  assert.equal(showsOwnerFilter(null, false), true);
  assert.equal(showsOwnerFilter("e1", false), false);
  assert.equal(showsOwnerFilter("e1", true), true);
});

test("the menu foot reads who is signed in from Me, and the Chat screen uses the rules above", () => {
  const shell = read("app/console-shell.tsx");
  assert.match(shell, /railFootLabel\(role, /);
  assert.match(shell, /getMe\(\)/);
  const inbox = read("app/inbox/page.tsx");
  assert.match(inbox, /hiddenFolder\(myEmployeeId, businessAdmin\)/);
  assert.match(inbox, /showsOwnerFilter\(myEmployeeId, businessAdmin\)/);
  const tabs = read("lib/business-tabs.tsx");
  assert.match(tabs, /setBusinessAdmin\(me\.businessAdmin === true\)/);
});

test("the owner switches it on Team, through the owner-only route", () => {
  const api = read("lib/api.ts");
  assert.match(api, /export function setBusinessAdmin\(/);
  assert.match(api, /\/api\/organizations\/\$\{slug\}\/employees\/\$\{employeeId\}\/business-admin/);
  assert.match(api, /businessAdmin\?: boolean;/);
  const team = read("app/deck/team/team-workspace.tsx");
  assert.match(team, /setBusinessAdmin\(business, member\.id, /);
  assert.match(team, /window\.confirm\(/);
  assert.match(team, /onToggleBusinessAdmin/);
});
