/**
 * REM's side menu, the Nexus way (17 Dec 2026). The owner sent REM's sidebar
 * ("for side dashboard side panel you also do this all? and all features has
 * inside of it"): named sections that fold, a coloured tile on every door, a
 * pin on hover, a logo with a pill, and a profile foot with the version and a
 * changelog. Every door opens a real Nexus page or tab -- Pool and Data leads
 * are the Leads list narrowed, Sale and Rental listings the Bayut page
 * filtered, Create property the Add a unit form. Nexus keeps its own logo.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nav from "@/lib/nav";
import * as links from "@/lib/menu-links";
import * as news from "@/lib/whats-new";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const { NAV, NAV_GROUPS } = nav;
const door = (href) => NAV.find((i) => i.href === href);

test("the sections read like REM's, top to bottom", () => {
  assert.deepEqual(
    NAV_GROUPS.map((g) => g.title),
    ["Main", "Clients management", "Real estate management", "Document builder", "Reports", "Marketing", "AI agent", "Integrations", "User management", "Administration"],
  );
});

test("every door sits in exactly one section, and every section's door exists", () => {
  // The AI team stands in the header instead (24 Dec 2026, the-ai-team-tab.test.mjs).
  assert.deepEqual(NAV.filter((i) => i.inHeader).map((i) => i.href), ["/deck/ai-team", "/deck/staff-activity"]);
  for (const item of nav.sideDoors(NAV)) {
    const homes = NAV_GROUPS.filter((g) => g.hrefs.includes(item.href)).map((g) => g.title);
    assert.equal(homes.length, 1, `${item.href} is in ${homes.length} sections`);
  }
  for (const g of NAV_GROUPS) for (const href of g.hrefs) assert.ok(door(href), `${g.title} names ${href}, which is no door`);
});

test("REM's doors, each landing on a real Nexus page or tab", () => {
  const expected = [
    ["/", "Dashboard", "Main"],
    ["/deck/leads", "Leads", "Clients management"],
    ["/deck/leads?view=pool", "Pool leads", "Clients management"],
    ["/deck/leads?view=data", "Data leads", "Clients management"],
    ["/deck/leads?tab=settings", "Statuses & tags", "Clients management"],
    ["/deck/bayut", "Bayut / dubizzle", "Real estate management"],
    ["/deck/bayut?purpose=sale", "Sale listings", "Real estate management"],
    ["/deck/bayut?purpose=rent", "Rental listings", "Real estate management"],
    ["/deck/workflow?add=unit", "Create property", "Real estate management"],
    ["/deck/off-plan", "Off-plan", "Real estate management"],
    ["/deck/off-plan?new=1", "Create off-plan project", "Real estate management"],
    ["/deck/website", "Website", "Real estate management"],
    ["/deck/agreements", "Agreements", "Document builder"],
    ["/deck/agreements?new=1", "Create new template", "Document builder"],
    ["/deck/leads?tab=reports", "Lead reports", "Reports"],
    ["/deck/connections#mb-title", "Real estate integrations", "Integrations"],
    ["/deck/team#tr-sets", "User roles", "User management"],
    ["/deck/team#tr-teams", "Teams", "User management"],
    ["/deck/whats-new", "What's new", "Administration"],
  ];
  for (const [href, label, section] of expected) {
    assert.equal(door(href)?.label, label, href);
    assert.ok(NAV_GROUPS.find((g) => g.title === section).hrefs.includes(href), `${href} not in ${section}`);
  }
});

test("each role is offered only doors it can open", () => {
  const staff = nav.visibleNav("employee", "sfs-international").map((i) => i.href);
  for (const href of ["/deck/leads?view=pool", "/deck/leads?view=data", "/deck/leads?tab=reports", "/deck/bayut?purpose=sale", "/deck/workflow?add=unit", "/deck/connections#mb-title", "/deck/whats-new"]) {
    assert.ok(staff.includes(href), `SFS staff miss ${href}`);
  }
  // Admin-only forms and settings stay off a staff menu.
  for (const href of ["/deck/leads?tab=settings", "/deck/off-plan?new=1", "/deck/agreements?new=1", "/deck/team#tr-sets", "/deck/team#tr-teams"]) {
    assert.ok(!staff.includes(href), `staff offered ${href}`);
  }
  // A business with no workflow drawn gets none of the real-estate doors.
  const other = nav.visibleNav("employee", "zipicka").map((i) => i.href);
  assert.ok(!other.some((h) => /leads|bayut|off-plan|workflow|agreements|mb-title/.test(h)), other.join(" "));
  const admin = nav.visibleNav("operator", null).map((i) => i.href);
  for (const href of ["/deck/leads?tab=settings", "/deck/off-plan?new=1", "/deck/agreements?new=1", "/deck/team#tr-sets", "/deck/workflow?add=unit"]) {
    assert.ok(admin.includes(href), `admin misses ${href}`);
  }
  assert.ok(!admin.includes("/deck/connections#mb-title"), "an admin has no Bayut seat of their own to connect");
  // Staff see Inbox as Chat, as before.
  assert.equal(nav.visibleNav("employee", "sfs-international").find((i) => i.href === "/inbox").label, "Chat");
});

test("the highlighted door follows the address, query and all", () => {
  const { activeHref } = nav;
  assert.equal(activeHref("/deck/leads", "?view=pool"), "/deck/leads?view=pool");
  assert.equal(activeHref("/deck/leads", "?view=data&business=sfs-international"), "/deck/leads?view=data");
  assert.equal(activeHref("/deck/leads", "?tab=reports"), "/deck/leads?tab=reports");
  assert.equal(activeHref("/deck/leads", ""), "/deck/leads");
  assert.equal(activeHref("/deck/leads", "?view=everything"), "/deck/leads");
  assert.equal(activeHref("/deck/bayut", "?purpose=rent"), "/deck/bayut?purpose=rent");
  // A #hash door never steals the highlight from its page.
  assert.equal(activeHref("/deck/team", ""), "/deck/team");
  assert.equal(activeHref("/deck/tasks"), "/deck/tasks");
  assert.equal(activeHref("/"), "/");
  assert.equal(activeHref("/deck/whats-new"), "/deck/whats-new");
});

test("sections fold like REM's: the day's work open, the rest one tap away, and the reader's choice kept", () => {
  const { sectionStartsOpen, railSections } = nav;
  assert.equal(sectionStartsOpen("Main", ["/"], "/deck/tasks", {}), true);
  assert.equal(sectionStartsOpen("Clients management", ["/deck/leads"], "/", {}), true);
  assert.equal(sectionStartsOpen("Real estate management", ["/deck/bayut"], "/", {}), true);
  assert.equal(sectionStartsOpen("Reports", ["/deck/forecast"], "/", {}), false);
  assert.equal(sectionStartsOpen("Reports", ["/deck/forecast"], "/", { Reports: true }), true);
  assert.equal(sectionStartsOpen("Clients management", ["/deck/leads"], "/", { "Clients management": false }), false);
  // The page being shown is never hidden inside a folded section.
  assert.equal(sectionStartsOpen("Reports", ["/deck/forecast"], "/deck/forecast", { Reports: false }), true);
  const { main, more } = railSections(NAV.filter((i) => ["/", "/deck/leads", "/deck/forecast", "/deck/hq"].includes(i.href)));
  assert.deepEqual(main.map((s) => s.title), ["Main", "Clients management"]);
  assert.deepEqual(more.map((s) => s.title), ["Reports", "Administration"]);
});

test("pins: kept per browser, only doors this person has, no repeats, at most eight", () => {
  const { readPins, togglePin } = nav;
  assert.deepEqual(readPins(null, ["/a"]), []);
  assert.deepEqual(readPins("not json", ["/a"]), []);
  assert.deepEqual(readPins('{"a":1}', ["/a"]), []);
  assert.deepEqual(readPins('["/a","/gone","/a",7,"/b"]', ["/a", "/b"]), ["/a", "/b"]);
  const many = JSON.stringify(Array.from({ length: 12 }, (_, i) => `/p${i}`));
  assert.equal(readPins(many, Array.from({ length: 12 }, (_, i) => `/p${i}`)).length, 8);
  assert.deepEqual(togglePin(["/a"], "/b"), ["/a", "/b"]);
  assert.deepEqual(togglePin(["/a", "/b"], "/a"), ["/b"]);
  assert.deepEqual(togglePin(Array.from({ length: 8 }, (_, i) => `/p${i}`), "/new").length, 8, "a ninth pin is refused, not swapped in");
});

test("every door wears a soft coloured tile, varied within a section, each readable", () => {
  const css = read("app/console-shell.css");
  const tones = new Set(NAV.map((i) => nav.toneOf(i.href)));
  assert.ok(tones.size >= 6, `only ${tones.size} tile colours`);
  for (const g of NAV_GROUPS.filter((g) => g.hrefs.length >= 3)) {
    assert.ok(new Set(g.hrefs.map(nav.toneOf)).size >= 2, `${g.title} is one colour`);
  }
  const lum = (hex) =>
    [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  for (const tone of [...tones, "other"]) {
    const m = new RegExp(`\\.rail-icon\\[data-tone="${tone}"\\]\\s*\\{([^}]*)\\}`).exec(css);
    assert.ok(m, `no tile for ${tone}`);
    const bg = /--tile-bg:\s*(#[0-9a-f]{6})/i.exec(m[1])?.[1];
    const ink = /--tile-ink:\s*(#[0-9a-f]{6})/i.exec(m[1])?.[1];
    assert.ok(bg && ink, `${tone} lacks --tile-bg or --tile-ink`);
    const [x, y] = [lum(bg), lum(ink)].sort((a, b) => b - a);
    assert.ok((x + 0.05) / (y + 0.05) >= 3, `${tone}: icon on tile below 3:1`);
  }
});

test("the rail draws REM's pieces: folding headings, pins, the Nexus logo with its pill, and the profile foot", () => {
  const S = read("app/console-shell.tsx");
  assert.match(S, /<button\s+type="button"\s+className="rail-group"[^>]*aria-expanded=\{open\}/);
  assert.match(S, /className="rail-pin"[^>]*aria-pressed=\{pinned\}/);
  assert.match(S, /aria-label=\{`\$\{pinned \? "Unpin" : "Pin"\} \$\{labelFor\(item\)\}`\}/);
  assert.match(S, /title: "Pinned"/);
  assert.match(S, /activeHref\(pathname, search\)/);
  assert.match(S, /className="rail-brand-pill"/);
  assert.match(S, /className="rail-foot-version"/);
  assert.match(S, /href="\/deck\/whats-new"/);
  assert.match(S, /NEXUS_VERSION/);
  // Not REM's mark or name: Nexus draws its own.
  const brand = /<a className="rail-brand"[\s\S]*?<\/a>/.exec(S)?.[0] ?? "";
  assert.match(brand, /<span className="rail-wordmark">Nexus<\/span>/);
  assert.doesNotMatch(brand, /rem/i);
  // Storage can throw: every touch in the rail's links is guarded.
  const start = S.indexOf("export function RailLinks");
  const rail = S.slice(start, S.indexOf("\nfunction ", start));
  const storage = rail.split("localStorage").length - 1;
  const guarded = (rail.match(/try \{[^}]*localStorage/g) ?? []).length;
  assert.ok(storage >= 2 && guarded === storage, `localStorage used ${storage}× but guarded ${guarded}×`);
});

test("the pages answer the menu's links", () => {
  assert.deepEqual(links.leadPageFromSearch("?view=pool"), { view: "pool", tab: "leads" });
  assert.deepEqual(links.leadPageFromSearch("?view=data&business=x"), { view: "data", tab: "leads" });
  assert.deepEqual(links.leadPageFromSearch("?tab=reports"), { view: "live", tab: "reports" });
  assert.deepEqual(links.leadPageFromSearch("?tab=settings"), { view: "live", tab: "settings" });
  assert.deepEqual(links.leadPageFromSearch("?view=x&tab=y"), { view: "live", tab: "leads" });
  assert.equal(links.purposeFromSearch("?purpose=sale"), "sale");
  assert.equal(links.purposeFromSearch("?purpose=rent"), "rent");
  assert.equal(links.purposeFromSearch("?purpose=lease"), null);
  assert.equal(links.asksForNew("?new=1"), true);
  assert.equal(links.asksForNew("?new=0"), false);
  assert.equal(links.asksToAddUnit("?add=unit"), true);
  assert.equal(links.asksToAddUnit(""), false);

  assert.match(read("app/deck/leads/page.tsx"), /leadPageFromSearch\(window\.location\.search\)/);
  assert.match(read("app/deck/bayut/page.tsx"), /purposeFromSearch\(window\.location\.search\)/);
  assert.match(read("app/deck/off-plan/page.tsx"), /asksForNew\(window\.location\.search\)/);
  assert.match(read("app/deck/agreements/page.tsx"), /asksForNew\(window\.location\.search\)/);
  // The new form opens below the list: bring it into view and put the cursor in it (17 Dec QA).
  assert.match(read("app/deck/agreements/page.tsx"), /scrollIntoView\(/);
  assert.match(read("app/deck/agreements/page.tsx"), /\.focus\(\{ preventScroll: true \}\)/);
  assert.match(read("app/deck/workflow/board/board-panel.tsx"), /asksToAddUnit\(window\.location\.search\)/);
  assert.match(read("lib/workflow/board-link.ts"), /params\.get\("add"\) === "unit"/);
  assert.match(read("lib/api.ts"), /captured-leads\?view=\$\{view \?\? "live"\}/);
});

test("the leads page switches between live, pool and data leads in place", () => {
  const P = read("app/deck/leads/page.tsx");
  assert.match(P, /aria-label="Which leads"/);
  for (const w of ["Live leads", "Pool leads", "Data leads"]) assert.ok(P.includes(`"${w}"`), w);
  assert.match(P, /getLeads\(slug, view\)/);
});

test("What's new: newest first, and the version is the newest release", () => {
  const { RELEASES, NEXUS_VERSION } = news;
  assert.ok(RELEASES.length >= 3);
  const dates = RELEASES.map((r) => r.date);
  assert.deepEqual(dates, [...dates].sort().reverse());
  for (const r of RELEASES) {
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(r.title && r.points.length > 0, r.date);
  }
  assert.equal(NEXUS_VERSION, RELEASES[0].date.replaceAll("-", "."));
  assert.match(read("app/deck/whats-new/page.tsx"), /RELEASES\.map/);
  // PageHead already wraps `about` in a <p>; a <p> inside it broke the page (hydration error, 17 Dec QA).
  assert.doesNotMatch(read("app/deck/whats-new/page.tsx"), /about=\{<p>/);
});
