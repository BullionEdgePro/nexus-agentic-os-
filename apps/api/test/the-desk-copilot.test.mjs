// The copilot's three client-desk questions (1 Dec 2026): unpaid quotes, stuck
// files, files due. Source pins: each is a hand-written, organization-scoped
// read of client_files, and none reads the other party or the notes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(join(here, "..", "..", "..", "packages", "agents", "src", "bi-copilot.ts"), "utf8");

function entry(id) {
  const start = SRC.indexOf(`id: "${id}"`);
  assert.ok(start >= 0, `${id} exists in QUESTIONS`);
  const next = SRC.indexOf("\n  {\n    id:", start);
  return SRC.slice(start, next < 0 ? undefined : next);
}

for (const id of ["unpaid_quotes", "stuck_files", "files_due"]) {
  test(`${id} reads client_files scoped to the organization`, () => {
    const e = entry(id);
    assert.match(e, /from client_files/);
    assert.match(e, /organization_id = \$1/);
    assert.match(e, /closed_at is null/);
  });
  test(`${id} never reads the other party or the notes`, () => {
    const e = entry(id);
    assert.doesNotMatch(e, /other_party/);
    assert.doesNotMatch(e, /\bnotes\b/);
  });
}

test("the empty answers and descriptions are the agreed words", () => {
  assert.match(entry("unpaid_quotes"), /No unpaid quotes\./);
  assert.match(entry("stuck_files"), /No stuck files\./);
  assert.match(entry("files_due"), /No files due in the next 7 days\./);
  assert.match(entry("unpaid_quotes"), /Client-desk quotes sent and not yet paid, oldest first, with the expired ones flagged/);
  assert.match(entry("stuck_files"), /Client-desk files that have sat on the same step for 7 days or more/);
  assert.match(entry("files_due"), /Client-desk files due in the next 7 days/);
});

test("the thresholds come from the shared rules, used inside the entries", () => {
  assert.match(entry("unpaid_quotes"), /QUOTE_EXPIRES_DAYS\]/);
  assert.match(entry("stuck_files"), /STUCK_DAYS\]/);
});

test("unpaid_quotes: expired is decided in SQL on unfloored time, like quoteStatus", () => {
  const e = entry("unpaid_quotes");
  assert.match(e, /f\.quote_sent_at < now\(\) - \(\$2::integer \* interval '1 day'\)/);
  assert.doesNotMatch(e, /Number\(row\.days_since\) > QUOTE_EXPIRES_DAYS/);
});

test("unpaid_quotes: a quote with no amount is not listed", () => {
  assert.match(entry("unpaid_quotes"), /f\.quote_aed is not null/);
});
