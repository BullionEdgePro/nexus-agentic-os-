/**
 * Every door of the admin's menu opens on the picked business (24 Dec 2026).
 *
 * The menu hands each page its business (?business=juris-prime, 19 Dec 2026).
 * Opening all 29 of Juris Prime's doors on a test copy showed ten that threw it
 * away. Six opened on Zipicka: Team chat (where the owner would have typed into
 * Zipicka's room), Bulk messaging, Campaigns, Agent settings, Agent quality and
 * Catalogue. Four opened on all five businesses at once: Tasks, Appointments,
 * Staff work and the Workspace.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const APP = new URL("../app/", import.meta.url);
const read = (path) => readFileSync(new URL(path, APP), "utf8").replace(/\r\n/g, "\n");
const page = (name) => read(`deck/${name}/page.tsx`);

test("no screen starts on a fixed business", () => {
  const screens = readdirSync(APP, { recursive: true }).map((f) => String(f).replaceAll("\\", "/")).filter((f) => f.endsWith(".tsx"));
  assert.ok(screens.length > 80, `only ${screens.length} screens found`);
  for (const file of screens) {
    const src = read(file);
    assert.doesNotMatch(src, /useState<BusinessSlug[^>]*>\((?:"[a-z]|TENANTS\[0\])/, `${file} starts on a fixed business`);
    assert.doesNotMatch(src, /setBusiness\("[a-z]/, `${file} chooses a fixed business`);
  }
});

test("a page about one business opens on the picked one, and asks for nothing before it knows which", () => {
  for (const name of ["agent", "quality", "bulk", "broadcasts", "team-chat", "catalogue"]) {
    const src = page(name);
    assert.match(src, /= usePageBusiness\("zipicka"\);/, `${name} does not read the picked business`);
    assert.match(src, /if \(!ready\) return;|\{ready \?|!ready/, `${name} does not wait for it`);
  }
  // Bulk is built anew for each business, so it is simply not built until then.
  assert.match(page("bulk"), /\{ready \? <BulkFor key=\{business\} business=\{business\} \/> : null\}/);
});

test("a page that can also show every business opens on the picked one too", () => {
  for (const name of ["tasks", "bookings", "activity", "board"]) {
    const src = page(name);
    assert.match(src, /= usePageBusinessOrAll\(\);/, `${name} does not read the picked business`);
    assert.match(src, /if \(!ready\) return;/, `${name} asks for all of them first`);
  }
  assert.match(page("activity"), /\{ready \? <ResponseTimes business=\{business\} \/> : null\}/);
  const tabs = readFileSync(new URL("../lib/business-tabs.tsx", import.meta.url), "utf8");
  assert.match(tabs, /chosen \?\? askedBusiness\(asked, visible\.businesses\) \?\? ""/, "none named is all of them; staff are never taken to another business");
});

test("the Workspace: the business in the link wins over the view this browser remembers", () => {
  assert.match(page("board"), /typeof saved\.business === "string" && !new URLSearchParams\(window\.location\.search\)\.get\("business"\)/);
});

test("Agent quality and Campaigns drop a late answer for the business just left", () => {
  for (const name of ["quality", "broadcasts"]) {
    const src = page(name);
    assert.match(src, /asked\.current = slug;/, name);
    assert.match(src, /if \(asked\.current !== slug\) return;/, name);
  }
  // The answer to a question about one business does not stay under the next one's name.
  assert.match(page("quality"), /void load\(business\);\n    setReply\(null\);/);
});
