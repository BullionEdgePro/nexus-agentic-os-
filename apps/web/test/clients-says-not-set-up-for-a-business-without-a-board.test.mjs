/**
 * Juris Prime report, 19 Dec 2026: Clients opened for a business with no
 * Workflow board (Juris Prime, Zipicka, ABR) asked the API anyway and showed
 * its 404 as a red "This business has no workflow." with Try again - an error
 * nobody can fix. Like Bayut / dubizzle (C11), the page now says plainly that
 * Clients are not set up for that business, and asks the API nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../app/deck/clients/page.tsx", import.meta.url), "utf8");

test("Clients knows when the business has no board", () => {
  assert.match(page, /const noClientsHere = slug !== null && !\(BUSINESSES_WITH_WORKFLOW as readonly string\[\]\)\.includes\(slug\);/);
});

test("Clients asks the API nothing for a business with no board", () => {
  assert.match(page, /if \(!slug \|\| noClientsHere\) return;/);
});

test("Clients says plainly it is not set up, with no Try again", () => {
  assert.match(page, /\{noClientsHere \? \(\s*<p className="cl-empty">Clients are not set up for \{nameOf\(slug \?\? ""\)\}/);
});
