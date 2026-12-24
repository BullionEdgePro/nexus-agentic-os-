/**
 * Audit 19 Dec 2026 (B7): a business admin (Pooja at SFS) is a member of staff
 * whose record says she runs the business. The API already lets her set lead
 * statuses and tags, add off-plan projects and agreement templates, and run
 * roles and teams, but the menu drew the plain staff list, so those doors were
 * missing. They are hers now; the owner-only doors stay the owner's.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { visibleNav } from "@/lib/nav";

// AI team (24 Dec 2026): her own business's agents and their work, as /api/organizations/:slug/ai-team serves her.
const ADMIN_DOORS = ["/deck/ai-team", "/deck/leads?tab=settings", "/deck/off-plan?new=1", "/deck/agreements?new=1", "/deck/team#tr-sets", "/deck/team#tr-teams"];
const hrefs = (items) => items.map((item) => item.href);

test("SFS's business admin gets the admin doors the API grants her", () => {
  const admin = hrefs(visibleNav("employee", "sfs-international", true));
  for (const door of ADMIN_DOORS) assert.ok(admin.includes(door), door);
});

test("plain staff do not, and owner-only doors stay the owner's", () => {
  const staff = hrefs(visibleNav("employee", "sfs-international"));
  for (const door of ADMIN_DOORS) assert.ok(!staff.includes(door), door);
  const admin = hrefs(visibleNav("employee", "sfs-international", true));
  const ownerOnly = hrefs(visibleNav("operator", null)).filter((h) => !ADMIN_DOORS.includes(h) && !staff.includes(h));
  for (const door of ownerOnly) assert.ok(!admin.includes(door), door);
});

test("the rail and the phone menu ask Me whether she is the business's admin", () => {
  const shell = readFileSync(new URL("../app/console-shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /visibleNav\(menu\.role, menu\.slug, adminDoors, picked\)/);
  assert.match(shell, /visibleNav\("employee", me\?\.organizationSlug \?\? null, adminDoors\)/);
});

test("on Customers she sees the whole business's list, as the API serves it", () => {
  const page = readFileSync(new URL("../app/deck/customers/page.tsx", import.meta.url), "utf8");
  assert.match(page, /isOperator=\{isOperator \|\| businessAdmin\}/);
});
