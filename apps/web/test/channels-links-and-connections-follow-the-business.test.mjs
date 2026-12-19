/**
 * Channels, Customer links and Connections follow the business the admin is on
 * (20 Dec 2026).
 *
 * The owner: "make sure ... each business has different features and dash
 * board". Live check with Juris Prime picked in the side menu:
 *  - Channels said SFS's switched-off number and "4 of 14 connected" (every
 *    business's staff), and listed every business's mailbox;
 *  - Customer links listed every business's link;
 *  - Connections warned about SFS's unheld number +971 58 848 3731.
 * Now each takes the picked business: Channels asks for its standing and shows
 * its mailbox, Customer links shows its link, and the unheld-numbers warning
 * (numbers that belong to no business) shows only on All businesses.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("Channels asks for the picked business's standing", () => {
  const page = read("app/deck/channels/page.tsx");
  assert.match(page, /const picked = useFocusBusiness\(true\)/);
  assert.match(page, /getChannels\(picked\)/);
  assert.match(page, /\}, \[picked\]\);/);
  const api = read("lib/api.ts");
  assert.match(api, /export function getChannels\(business\?: string \| null\)/);
  assert.match(api, /\/api\/channels\$\{business \? `\?business=\$\{encodeURIComponent\(business\)\}` : ""\}/);
});

test("Channels shows only the picked business's mailbox", () => {
  const page = read("app/deck/channels/page.tsx");
  assert.match(page, /<BusinessMailboxes only=\{picked\} \/>/);
  const box = read("app/deck/channels/business-mailboxes.tsx");
  assert.match(box, /export function BusinessMailboxes\(\{ only \}: \{ only\?: string \| null \}\)/);
  assert.match(box, /TENANTS\.filter\(\(t\) => !only \|\| t\.slug === only\)/);
});

test("Customer links shows only the picked business's link", () => {
  const page = read("app/deck/links/page.tsx");
  assert.match(page, /const picked = useFocusBusiness\(true\)/);
  assert.match(page, /const shown = picked \? links\.filter\(\(link\) => link\.slug === picked\) : links;/);
  assert.match(page, /\{shown\.map\(\(link\) =>/);
});

test("the unheld-numbers warning shows only on All businesses", () => {
  const cnx = read("app/deck/my-clients/connections.tsx");
  assert.match(cnx, /const focus = useFocusBusiness\(true\)/);
  assert.match(cnx, /businesses && focus === null \? <UnheldNumbers \/> : null/);
});
