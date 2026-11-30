/**
 * Compact admin inbox, piece 2 (30 Nov 2026): on a laptop too an open chat's header is one row —
 * the customer panel, Call, Assign, Snooze, Resolve, the AI / Human switch and ⋯ — and ⋯ holds
 * Not a customer, Ask a colleague and the labels row. A narrow thread drops the button words.
 * Phones keep their own folding (staff-first piece 3).
 * Spec: docs/superpowers/specs/2026-11-30-admin-inbox-compact-design.md §5
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = () => readFileSync(new URL("../app/inbox/inbox.css", import.meta.url), "utf8");
// The rules that apply at every width: everything before the first width-bound block.
const base = () => {
  const c = css();
  return c.slice(0, c.indexOf("@container thread"));
};

test("⋯ is there at every width, and the header keeps one row until it is opened", () => {
  const b = base();
  assert.match(b, /^\.ibx-more-btn \{ display: inline-grid; \}/m);
  assert.doesNotMatch(css(), /^\.ibx-more-btn \{ display: none; \}/m);
  assert.match(b, /\.ibx-head-actions \{[^}]*flex-wrap: nowrap;[^}]*\}/);
  assert.match(b, /\.ibx-thread-head\.more-open \.ibx-head-actions \{ flex-wrap: wrap; \}/);
});

test("folded: Not a customer, Ask a colleague and the labels row wait behind ⋯", () => {
  const b = base();
  // Not a customer only while it is off — once on, its "Undo" stays in sight.
  assert.match(
    b,
    /\.ibx-thread-head:not\(\.more-open\) \.ibx-head-actions > \.ibx-notcust:not\(\.on\),\s*\.ibx-thread-head:not\(\.more-open\) \.ibx-ask \{ display: none; \}/
  );
  assert.match(b, /\.ibx-thread-head:not\(\.more-open\) \+ \.ibx-thread-tags \{ display: none; \}/);
  // Snooze shares the .ibx-notcust look but is not under ⋯ on a laptop: it lives in .ibx-snooze.
  assert.doesNotMatch(b, /:not\(\.more-open\)[^{]*\.ibx-snooze[^{]*\{ display: none; \}/);
});

test("a very narrow thread (a 1024px laptop): smaller photo, one-line number, Snooze joins ⋯", () => {
  // Preview, 30 Nov 2026: at 1024px the switch and ⋯ were pushed out of sight.
  const c = css();
  const narrow = /@container thread \(max-width: 600px\) \{([\s\S]*?)\n\}/.exec(c)?.[1] ?? "";
  assert.match(narrow, /\.ibx-thread-head \.ibx-av\.lg \{ width: 32px; height: 32px; \}/);
  assert.match(narrow, /\.ibx-wa \{ white-space: nowrap; overflow: hidden; text-overflow: ellipsis; \}/);
  assert.match(narrow, /\.ibx-who-block \{ flex: 1 1 60px; min-width: 0; \}/);
  assert.match(narrow, /\.ibx-thread-head:not\(\.more-open\) \.ibx-snooze \{ display: none; \}/);
  assert.match(narrow, /\.ibx-assignee \.ibx-ic:last-child \{ display: none; \}/);
});

test("a narrow thread drops the button words: Call joins Assign, Resolve and the switch", () => {
  const c = css();
  const narrow = /@container thread \(max-width: 720px\) \{([\s\S]*?)\n\}/.exec(c)?.[1] ?? "";
  assert.match(narrow, /\.ibx-callbtn span,/);
  assert.match(narrow, /\.ibx-assignee-name,/);
  assert.match(narrow, /\.ibx-resolve span,/);
  assert.match(narrow, /\.ibx-handoff-label \{ display: none; \}/);
});
