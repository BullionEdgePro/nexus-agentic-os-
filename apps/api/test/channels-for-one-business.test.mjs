// The Channels screen for one business (20 Dec 2026).
//
// The owner: "make sure ... each business has different features and dash
// board". Live check: Channels opened for Juris Prime said "+971 50 480 5436 was
// switched off ... 4 of 14 connected" -- every business's staff counted
// together, SFS's twelve among them. Now the screen asks for the business the
// admin is on (?business=), and WhatsApp's row counts that business's staff
// only. With no business it is the whole platform, as before.
//
// channelStatuses runs for real; the wiring is pinned as text, as in
// a-staff-number-is-that-persons-line.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { channelStatuses } from "../src/lib/channels.ts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), "utf8");

test("the route hands the asked business to the WhatsApp standing", () => {
  const route = read("../src/routes/channels.ts");
  assert.match(route, /c\.req\.query\("business"\)/);
  assert.match(route, /whatsAppStanding\(business\)/);
  // Only a slug's shape reaches the database.
  assert.match(route, /\/\^\[a-z0-9-\]\+\$\/\.test\(/);
});

test("the standing counts one business's staff and its own retired line when asked", () => {
  const db = read("../../../packages/db/src/retired-numbers.ts");
  assert.match(db, /export async function whatsAppStanding\(business\?: string\)/);
  // Both queries narrow to that business.
  const narrowed = db.match(/and o\.slug = \$1/g) ?? [];
  assert.equal(narrowed.length, 3, "the retired line and the staff count and the AI numbers, each");
});

test("a business with nobody on its team says so, not '0 of 0 connected'", () => {
  const retired = { displayNumber: "+971 50 480 5436", retiredAt: "2026-11-01T00:00:00.000Z" };
  const wa = channelStatuses({ retiredSharedNumber: retired, staffWithOwnNumber: 0, activeStaff: 0 }).find(
    (c) => c.channel === "whatsapp"
  );
  assert.doesNotMatch(wa.summary, /0 of 0/);
  assert.match(wa.summary, /nobody on the team/i);
  assert.equal(wa.canSend, false);
});
