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

// --- 8 Dec 2026, the owner: "pooja can add new staff member on sfs international also see all
// posting in bayut and dubizle" -------------------------------------------------------------------

import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { BayutListingsView } from "@/app/deck/bayut/view";

const SETTINGS = {
  bayut: { saved: true, agencyName: "Sfs International Real Estate", tokenEnding: null, checkedAt: "2026-12-04T14:48:00.000Z", checkError: null },
  bayutImport: { on: true, ranAt: "2026-12-05T08:00:00.000Z", cards: 3 },
};
const EMPTY_BOARD = {
  viewer: { employeeId: "e1", seesAll: true }, units: [], deals: [], hidden: {}, hotWaiting: [],
  closed30: { let: 0, sold: 0, won: 0, commissionAed: 0 }, today: "2026-12-08", portalFeed: null,
};
const bayutPage = (props) =>
  renderToStaticMarkup(
    createElement(BayutListingsView, {
      slug: "sfs-international", live: [], tab: "live", onTab: () => {},
      settings: SETTINGS, board: EMPTY_BOARD, timezone: "Asia/Dubai", message: "", photoSrc: () => "", cardHref: () => "",
      onImport: () => {}, onCheckNow: () => {}, onRefresh: () => {}, onTakeOff: async () => true, ...props,
    })
  );

test("Bayut / dubizzle: a business admin's page speaks of every listing, and the switch stays the owner's", () => {
  const admin = bayutPage({ canSwitch: false, seesAll: true });
  // One page of tabs since 26 Dec 2026: the same name for her and for an agent.
  assert.match(admin, /aria-label="My properties"/);
  assert.doesNotMatch(admin, /Your listings|your listings/);
  assert.match(admin, /disabled=""/, "the switch is not hers");
  assert.match(admin, /Nothing is live on Bayut or dubizzle right now/);

  const staff = bayutPage({ canSwitch: false });
  assert.match(staff, /aria-label="My properties"/);
  assert.match(staff, /None of your listings is live right now/);

  const page = read("app/deck/bayut/page.tsx");
  assert.match(page, /seesAll=\{isOperator \|\| businessAdmin\}/);
  assert.match(page, /canSwitch=\{isOperator\}/);
});

test("Team: their business's admin adds a colleague and gives a newcomer a first sign-in", () => {
  const api = read("lib/api.ts");
  assert.match(api, /canGiveFirstCode\?: boolean;/);
  const dir = read("app/deck/team/team-directory.tsx");
  assert.match(dir, /getMe\(\)/);
  assert.match(dir, /addTeamMember\(slug, /);
  assert.match(dir, /issueAccessCode\(slug, member\.id\)/);
  assert.match(dir, /m\.canGiveFirstCode \?/);
  assert.match(dir, /Shown once/);
  // The owner's: never offered here.
  assert.doesNotMatch(dir, /removeTeamMember|setBusinessAdmin|restoreTeamMember/);
});
