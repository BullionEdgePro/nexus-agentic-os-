/**
 * Juris Prime as its staff see it (19 Dec 2026).
 *
 * The owner, on "View as staff" for Juris Prime, still had the owner's side menu
 * -- Bayut, sale and rental listings, off-plan -- and the owner's Team page,
 * whose add form could never save (every call goes out as that business's
 * staff, and staff cannot add people). The owner: "make sure the side bar
 * pannel has no realestate things ... only for juris prime", and "why i cant
 * add employee on juris prime".
 *
 * So, for the Juris Prime businesses only (the ones with a client desk): the
 * preview's menu is that business's staff menu, the Team page says why adding
 * is off and shows the staff list, the home opens on that business's dashboard,
 * and Business HQ's chart links straight to Team, already on that business.
 * The owner's own menu, and a preview of SFS, are left as they were.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nav from "@/lib/nav";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const REAL_ESTATE = nav.NAV_GROUPS.find((g) => g.title === "Real estate management").hrefs;
const SFS_ONLY = ["/deck/leads", "/deck/leads?view=pool", "/deck/leads?view=data", "/deck/clients", "/deck/agreements", "/deck/workflow", ...REAL_ESTATE];

test("a preview of either Juris Prime business uses that business's staff menu", () => {
  for (const slug of ["juris-prime", "juris-prime-legal"]) {
    assert.deepEqual(nav.menuScope("operator", null, slug), { role: "employee", slug });
  }
});

test("the owner's own menu, a preview of SFS and staff menus are unchanged", () => {
  assert.deepEqual(nav.menuScope("operator", null, null), { role: "operator", slug: null });
  assert.deepEqual(nav.menuScope("operator", null, "sfs-international"), { role: "operator", slug: null });
  assert.deepEqual(nav.menuScope("operator", null, "zipicka"), { role: "operator", slug: null });
  assert.deepEqual(nav.menuScope("employee", "juris-prime", null), { role: "employee", slug: "juris-prime" });
  assert.deepEqual(nav.menuScope("employee", "sfs-international", "juris-prime"), { role: "employee", slug: "sfs-international" }, "a staff member has no preview");
});

test("that menu has no real-estate door, and has the Desk", () => {
  for (const slug of ["juris-prime", "juris-prime-legal"]) {
    const { role, slug: s } = nav.menuScope("operator", null, slug);
    const hrefs = nav.visibleNav(role, s).map((i) => i.href);
    for (const href of SFS_ONLY) assert.ok(!hrefs.includes(href), `${slug} shows ${href}`);
    assert.ok(hrefs.includes("/deck/desk"), `${slug} has no Desk`);
    const sections = nav.railSections(nav.visibleNav(role, s));
    const titles = [...sections.main, ...sections.more].map((x) => x.title);
    assert.ok(!titles.includes("Real estate management"));
  }
});

test("the side menu, the phone menu and ⌘K all follow the preview", () => {
  const shell = read("app/console-shell.tsx");
  assert.match(shell, /menuScope\(role, mySlug, preview\)/, "the rail");
  assert.match(shell, /<PhoneMenu items=\{visibleNav\(adminMenu\.role, adminMenu\.slug, false, phonePicked\)\}/, "the admin's phone menu");
  assert.match(read("app/command-palette.tsx"), /menuScope\(role, mySlug, preview\)/, "⌘K");
});

test("on a preview the Team page explains and lists the staff instead of an add form that cannot save", () => {
  const page = read("app/deck/team/page.tsx");
  assert.match(page, /<OwnerTeam \/>/);
  const owner = read("app/deck/team/owner-team.tsx");
  assert.match(owner, /viewingAs\(\)/);
  assert.match(owner, /<TeamDirectory slug=/);
  assert.match(owner, /Back to my own view/);
  assert.match(owner, /<TeamWorkspace \/>/);
});

test("Team opens on the business the address names, at the add form", () => {
  const ws = read("app/deck/team/team-workspace.tsx");
  assert.match(ws, /get\("business"\)/);
  assert.match(ws, /id="team-add"/);
});

test("Business HQ's chart links Juris Prime's staff to Team, and only for the desk businesses", () => {
  const chart = read("app/deck/hq/org-chart.tsx");
  assert.match(chart, /BUSINESSES_WITH_DESK\.includes\(slug/);
  assert.match(chart, /\/deck\/team\?business=\$\{slug\}#team-add/);
});

test("on a Juris Prime preview the home opens on that business's dashboard", () => {
  const dash = read("app/dashboard/business-dashboards.tsx");
  assert.match(dash, /viewingAs\(\)/);
});

test("the add form says a name is needed, instead of a pale button and example text that looks filled in", () => {
  for (const file of ["app/deck/team/team-workspace.tsx", "app/deck/team/team-directory.tsx"]) {
    const src = read(file);
    assert.match(src, /placeholder="Type their full name"/, file);
    assert.ok(!src.includes('placeholder="Ivan Cruz"'), file);
    assert.match(src, /Type their full name first: Add to team turns on\./, file);
  }
});
