/**
 * Compact admin inbox, piece 1 (30 Nov 2026): the admin's chats come first too — the folder
 * panel starts folded for everyone, the admin gets one sideways row of folder chips, the
 * business picker sits at the start of the stage bar, and rows are three lines at most with
 * the assignee as initials on the meta line.
 * Spec: docs/superpowers/specs/2026-11-30-admin-inbox-compact-design.md §4
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as layout from "@/lib/inbox-layout";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const page = () => read("app/inbox/page.tsx");
const css = () => read("app/inbox/inbox.css");

test("the folder panel starts folded for everyone; a stored choice still wins", () => {
  const { filtersStartOpen } = layout;
  assert.equal(filtersStartOpen(false, null), false, "an admin should now start folded");
  assert.equal(filtersStartOpen(true, null), false);
  assert.equal(filtersStartOpen(false, "open"), true);
  assert.equal(filtersStartOpen(true, "open"), true);
  assert.equal(filtersStartOpen(false, "closed"), false);
  assert.equal(filtersStartOpen(false, "junk"), false);
});

test("the admin gets one row of folder chips, every folder in the owner's order", () => {
  const p = page();
  const m = /const ADMIN_CHIPS: \[FolderKey, string\]\[\] = \[([\s\S]*?)\];/.exec(p);
  assert.ok(m, "no ADMIN_CHIPS list");
  const keys = [...m[1].matchAll(/\["(\w+)", "([^"]+)"\]/g)].map((x) => `${x[1]}:${x[2]}`);
  assert.deepEqual(keys, [
    "open:Open", "awaiting:Waiting", "unread:Unread", "late:Late", "followup:Follow-up",
    "unassigned:Unassigned", "human:Human-held", "snoozed:Snoozed", "resolved:Closed", "all:All",
  ]);
  // Rendered for an admin, beside the staff's own chips — never both.
  assert.match(p, /\{myEmployeeId \? QUEUE_CHIPS : ADMIN_CHIPS\}|\(myEmployeeId \? QUEUE_CHIPS : ADMIN_CHIPS\)\.map/);
  assert.match(p, /className=\{`ibx-chips\$\{myEmployeeId \? "" : " ibx-chips-row"\}`\}/);
  assert.match(p, /aria-label=\{myEmployeeId \? "My queue" : "Folders"\}/);
});

test("the admin's chip row never wraps: it scrolls sideways inside itself, a mouse wheel too", () => {
  const c = css();
  assert.match(c, /\.ibx-chips\.ibx-chips-row \{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;[^}]*\}/);
  assert.match(c, /\.ibx-chips-row \.ibx-chip \{[^}]*flex: 0 0 auto;[^}]*\}/);
  // No scrollbar line; a soft fade says there is more — ONLY while there is
  // more (6 Dec 2026, the owner: "why this also cut, i cant see whole tab"):
  // an always-on fade made the last chip look cut even at the end of the row.
  assert.match(c, /\.ibx-chips\.ibx-chips-row \{[^}]*scrollbar-width: none;[^}]*\}/);
  assert.doesNotMatch(c, /\.ibx-chips\.ibx-chips-row \{[^}]*mask-image:/);
  assert.match(c, /\.ibx-chips\.ibx-chips-row\[data-more\] \{[^}]*mask-image:/);
  assert.doesNotMatch(c, /\.ibx-stagebar-track \{[^}]*mask-image:/);
  assert.match(c, /\.ibx-stagebar-track\[data-more\] \{[^}]*mask-image:/);
  assert.match(page(), /data-more=\{chipsMore \? "" : undefined\}/);
  assert.match(page(), /data-more=\{stagesMore \? "" : undefined\}/);
  // A plain mouse wheel moves the row sideways (no sideways scrollbar to grab).
  const p = page();
  assert.match(p, /onWheel=\{myEmployeeId \? undefined : wheelSideways\}/);
  assert.match(p, /function wheelSideways\(e: React\.WheelEvent<HTMLElement>\)/);
});

test("no chat open: the customer panel is left out, the empty thread takes its room", () => {
  const p = page();
  assert.match(p, /\$\{detailsOpen && activeConversation \? "" : " no-details"\}/);
});

test("the panel leaves out its folder list for an admin (the chips hold every folder)", () => {
  const p = page();
  assert.match(p, /\{known && myEmployeeId \? \(\s*<div className="ibx-folders"/);
});

test("the business picker sits at the start of the stage bar, only with more than one business", () => {
  const p = page();
  const bar = /<nav className="ibx-stagebar"[\s\S]*?<\/nav>/.exec(p)?.[0] ?? "";
  assert.match(bar, /known && businesses\.length > 1 \? \(\s*<select[\s\S]*?className="ibx-stage-biz"[\s\S]*?aria-label="Business"/);
  assert.ok(bar.indexOf("ibx-stage-biz") < bar.indexOf("ibx-stagebar-track"), "the picker should come before the stage tabs");
  // Moved, not copied: the panel no longer carries its own picker.
  assert.doesNotMatch(p, /className="ibx-biz-sel"/);
});

test("a row is three lines at most: the time moves up beside the name", () => {
  const p = page();
  const top = /<span className="ibx-convo-top">([\s\S]*?)<\/span>\s*\{\/\*|<span className="ibx-convo-top">([\s\S]*?)<span className="ibx-convo-mid">/.exec(p);
  assert.ok(top, "no row top line");
  assert.match(top[0], /className="ibx-convo-time"/, "the time should sit on the name line");
  const mid = /<span className="ibx-convo-mid">([\s\S]*?)<\/span>\s*\n/.exec(p)?.[1] ?? "";
  assert.doesNotMatch(mid, /ibx-convo-time/);
  // The separate "assigned to" line is gone.
  assert.doesNotMatch(p, /className="ibx-convo-sub"/);
});

test("the assignee is initials at the end of the preview line (full name on hover), or Unassigned", () => {
  const p = page();
  assert.match(p, /showsAssignee\(conversation, myEmployeeId\)/);
  // On line 2, so a chat with no tags or flags is two lines, not three.
  const mid = /<span className="ibx-convo-mid">([\s\S]*?)<span className="ibx-convo-meta">|<span className="ibx-convo-mid">([\s\S]*?)\) : null\}\s*<\/span>\s*\{\(conversation\.leadCategory/.exec(p)?.[0] ?? "";
  assert.match(mid, /ibx-row-who/, "the initials should sit on the preview line");
  assert.doesNotMatch(p, /\{showsAssignee\(conversation, myEmployeeId\) \|\|/, "the assignee no longer opens the meta line");
  assert.match(
    p,
    /<span\s+className="ibx-row-who"\s+title=\{`Assigned to \$\{conversation\.assignedEmployeeName\}`\}\s+aria-label=\{`Assigned to \$\{conversation\.assignedEmployeeName\}`\}\s*>\s*\{initials\(conversation\.assignedEmployeeName\)\}/
  );
  assert.match(p, /<span className="ibx-row-who none">Unassigned<\/span>/);
  // One tag, then "+N".
  assert.match(p, /conversation\.tags\.slice\(0, 1\)\.map/);
  assert.match(p, /conversation\.tags\.length > 1 \?[\s\S]{0,160}\+\{conversation\.tags\.length - 1\}/);
  const c = css();
  assert.match(c, /\.ibx-row-who \{[^}]*\}/);
  assert.match(c, /\.ibx-row-who\.none \{[^}]*\}/);
});
