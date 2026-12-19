/**
 * Compact admin inbox, piece 3 (30 Nov 2026): on a phone the admin gets the staff's pattern —
 * four tabs at the bottom (Inbox, Team, Attention, Overview) and a Menu with every page, in place
 * of a dock that ran off the screen — and nothing floats over an open chat's message box: on a
 * phone the tabs and Ask step aside (as team chat does), on a laptop Ask sits above the box.
 * Spec: docs/superpowers/specs/2026-11-30-admin-inbox-compact-design.md §6
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the admin's phone tabs: Inbox, Team, Attention, Overview", () => {
  const T = read("app/mobile-tabs.tsx");
  const m = /const ADMIN_TABS = \[([\s\S]*?)\n\];/.exec(T);
  assert.ok(m, "no ADMIN_TABS");
  const tabs = [...m[1].matchAll(/href: "([^"]+)",\s*label: "([^"]+)"/g)].map((x) => `${x[1]} ${x[2]}`);
  assert.deepEqual(tabs, ["/inbox Inbox", "/deck/team-chat Team", "/deck/operators Attention", "/ Overview"]);
  assert.match(T, /export function MobileTabs\(\{ role \}: \{ role: "operator" \| "employee" \}\)/);
  assert.match(T, /\(role === "operator" \? ADMIN_TABS : TABS\)\.map\(/);
  // Staff keep theirs.
  assert.match(T, /\{ href: "\/inbox", label: "Chat",/);
});

test("the shell gives both roles their tabs, and the admin a phone Menu with View as staff", () => {
  const S = read("app/console-shell.tsx");
  assert.match(S, /<MobileTabs role=\{role\} \/>/);
  assert.doesNotMatch(S, /role === "employee" \? <MobileTabs \/> : null/);
  const admin = /role === "operator" \? \(\s*<div className="shell-phone-tools shell-phone-tools-admin">([\s\S]*?)<\/div>/.exec(S);
  assert.ok(admin, "no phone tools for the admin");
  // The owner's list, or a Juris Prime preview's staff list (menuScope, 19 Dec 2026).
  assert.match(admin[1], /<PhoneMenu items=\{visibleNav\(adminMenu\.role, adminMenu\.slug, false, phonePicked\)\} focus=\{phonePicked\} \/>/);
  assert.match(S, /const adminMenu = menuScope\("operator", null, preview\);/);
  assert.match(admin[1], /<ViewAsStaff \/>/);
  assert.match(admin[1], /<ThemeToggle compact \/>/);
  assert.match(admin[1], /<SoundToggle \/>/);
});

test("on a phone View as staff lives in that row; its banner stays where it was", () => {
  const css = read("app/console-shell.css");
  const phone = css.slice(css.indexOf("/* Staff phones: light/dark and mute"));
  assert.match(phone, /\.deck-root\.shell \.shell-main > :is\(\.vas-open, \.vas-pick\) \{ display: none; \}/);
  assert.match(phone, /\.deck-root\.shell \.shell-phone-tools \.vas-banner \{ display: none; \}/);
  assert.match(phone, /\.deck-root\.shell \.shell-phone-tools-admin \{[^}]*flex-wrap: wrap;[^}]*\}/);
});

test("an open chat on a phone is the whole screen: the tabs, Ask and the Menu row step aside", () => {
  const css = read("app/inbox/inbox.css");
  const phone = css.slice(css.indexOf("@media (max-width: 760px)"));
  // Preview, 30 Nov 2026: the Menu row sat over the chat header for both roles.
  assert.match(phone, /body:has\(\.ibx\.has-thread\) :is\(\.mtabs, \.as-open, \.shell-phone-tools\) \{ display: none; \}/);
});

test("an open chat on a laptop: Ask sits above the message box, measured as it grows", () => {
  const css = read("app/inbox/inbox.css");
  assert.match(css, /body:has\(\.ibx\.has-thread\) \.as-open \{ bottom: max\(22px, var\(--ibx-composer-space, 22px\)\); \}/);
  const page = read("app/inbox/page.tsx");
  assert.match(page, /ref=\{composeWrapRef\}/);
  assert.match(page, /root\.style\.setProperty\("--ibx-composer-space", `\$\{/);
  assert.match(page, /new ResizeObserver\(sync\)/);
  assert.match(page, /root\.style\.removeProperty\("--ibx-composer-space"\)/);
});
