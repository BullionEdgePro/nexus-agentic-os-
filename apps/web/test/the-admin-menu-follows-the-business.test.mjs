/**
 * The admin's side menu follows the business being looked at (19 Dec 2026).
 *
 * On Juris Prime's dashboard the owner still had Bayut, sale and rental
 * listings, off-plan and the agency website in the side menu -- SFS's real
 * estate, under another business. The owner: "the realestate will showing on
 * juris prime business ... make if everything for all business separated
 * dashboard and features access".
 *
 * So the admin's menu has a Business picker (All businesses, or one). The
 * dashboard switch and any page opened for a business (?business=) set it too,
 * and it is remembered in this browser. With one business picked:
 *  - only that business's doors show: real estate only where there is a
 *    workflow (SFS), the client Desk only where there is a desk (Juris Prime);
 *  - every door opens on that business (?business=, ?dashboard= for the home).
 * "All businesses" is the owner's whole menu, as before.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nav from "@/lib/nav";
import * as focus from "@/lib/focus-business";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const REAL_ESTATE = nav.NAV_GROUPS.find((g) => g.title === "Real estate management").hrefs;
const SFS_ONLY = ["/deck/leads", "/deck/leads?view=pool", "/deck/leads?view=data", "/deck/leads?tab=settings", "/deck/leads?tab=reports", "/deck/clients", "/deck/agreements", "/deck/agreements?new=1", ...REAL_ESTATE];
const hrefs = (slug) => nav.visibleNav("operator", null, false, slug).map((i) => i.href);

test("Juris Prime picked: no real-estate or leads door, and its Desk", () => {
  for (const slug of ["juris-prime", "juris-prime-legal"]) {
    const doors = hrefs(slug);
    for (const href of SFS_ONLY) assert.ok(!doors.includes(href), `${slug} should not offer ${href}`);
    assert.ok(doors.includes("/deck/desk"), `${slug} has its Desk`);
    for (const href of ["/", "/inbox", "/deck/customers", "/deck/knowledge", "/deck/agent", "/deck/bulk"]) assert.ok(doors.includes(href), `${slug} keeps ${href}`);
  }
});

test("Zipicka picked: no real estate, no Desk", () => {
  const doors = hrefs("zipicka");
  for (const href of [...SFS_ONLY, "/deck/desk"]) assert.ok(!doors.includes(href), `zipicka should not offer ${href}`);
  assert.ok(doors.includes("/inbox"));
});

// ABR Advocates got the Desk on 20 Dec 2026 (its own litigation lane), still no real estate.
test("ABR picked: its Desk, no real estate", () => {
  const doors = hrefs("abr");
  for (const href of SFS_ONLY) assert.ok(!doors.includes(href), `abr should not offer ${href}`);
  assert.ok(doors.includes("/deck/desk"));
  assert.ok(doors.includes("/inbox"));
});

test("SFS picked: its real estate, no Desk", () => {
  const doors = hrefs("sfs-international");
  for (const href of REAL_ESTATE) assert.ok(doors.includes(href), `SFS keeps ${href}`);
  assert.ok(!doors.includes("/deck/desk"));
});

test("All businesses: the owner's whole menu, as before", () => {
  assert.deepEqual(hrefs(null), nav.visibleNav("operator", null).map((i) => i.href));
  assert.ok(hrefs(null).includes("/deck/bayut"));
});

test("staff menus do not change with a picked business", () => {
  assert.deepEqual(
    nav.visibleNav("employee", "juris-prime", false, "sfs-international").map((i) => i.href),
    nav.visibleNav("employee", "juris-prime").map((i) => i.href),
  );
});

test("every door opens on the picked business", () => {
  assert.equal(focus.focusHref("/", "juris-prime"), "/?dashboard=juris-prime");
  assert.equal(focus.focusHref("/inbox", "juris-prime"), "/inbox?business=juris-prime");
  assert.equal(focus.focusHref("/deck/leads?view=pool", "sfs-international"), "/deck/leads?view=pool&business=sfs-international");
  assert.equal(focus.focusHref("/deck/team#tr-sets", "abr"), "/deck/team?business=abr#tr-sets");
  assert.equal(focus.focusHref("/deck/team#tr-sets", null), "/deck/team#tr-sets");
});

test("the business comes from the address, then this browser", () => {
  assert.equal(focus.focusFromAddress("/deck/clients", "?business=juris-prime"), "juris-prime");
  assert.equal(focus.focusFromAddress("/", "?dashboard=abr"), "abr");
  assert.equal(focus.focusFromAddress("/deck/clients", "?dashboard=abr"), undefined, "only the home reads ?dashboard=");
  assert.equal(focus.focusFromAddress("/deck/clients", "?business=nobody"), undefined);
  assert.equal(focus.focusFromAddress("/deck/clients", ""), undefined);
  assert.equal(focus.readFocus("zipicka"), "zipicka");
  assert.equal(focus.readFocus("nobody"), null);
  assert.equal(focus.readFocus(null), null);
});

test("the rail, the phone Menu and the search all use the picked business", () => {
  const shell = read("app/console-shell.tsx");
  assert.match(shell, /const visible = visibleNav\(menu\.role, menu\.slug, adminDoors, picked\);/);
  assert.match(shell, /href=\{focusHref\(item\.href, picked\)\}/);
  assert.match(shell, /<PhoneMenu items=\{visibleNav\(adminMenu\.role, adminMenu\.slug, false, phonePicked\)\} focus=\{phonePicked\} \/>/);
  assert.match(read("app/phone-menu.tsx"), /href=\{focusHref\(item\.href, focus \?\? null\)\}/);
  assert.match(read("app/command-palette.tsx"), /visibleNav\(as, slug, false, picked\)/);
});

test("the rail has the Business picker, and the dashboard switch sets it", () => {
  const shell = read("app/console-shell.tsx");
  assert.match(shell, /<select className="rail-business" aria-label="Business"/);
  assert.match(shell, /<option value="">All businesses<\/option>/);
  const dash = read("app/dashboard/business-dashboards.tsx");
  assert.match(dash, /setFocusBusiness\(next \|\| null\);/);
  // The home hands it the side menu's business (20 Dec 2026), read by useFocusBusiness.
  assert.match(dash, /\{ picked \}: \{ picked: string \| null \}/);
});

test("picking All businesses on a page for one business sticks (live check, 20 Dec 2026)", () => {
  // The address still named SFS when the choice was saved, so the menu read it
  // back and stayed on SFS. The address is cleared first, then the choice saved.
  const shell = read("app/console-shell.tsx");
  const pick = shell.slice(shell.indexOf("const pickBusiness = "), shell.indexOf("const pickBusiness = ") + 900);
  assert.match(pick, /url\.searchParams\.delete\("dashboard"\);\s*window\.history\.replaceState\(null, "", url\);\s*setFocusBusiness\(next\);/);
});
