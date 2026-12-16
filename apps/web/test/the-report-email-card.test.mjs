/**
 * REM's scheduled email report (16 Dec 2026): admins see "Email this report"
 * under the lead reports — Off / every morning / every Monday, up to five
 * addresses, Save and Send now — and the last send or the reason it failed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReportEmailCard } from "@/app/deck/leads/report-email-card";

const render = (props) =>
  renderToStaticMarkup(createElement(ReportEmailCard, { schedule: { frequency: "off", recipients: [], lastSentAt: null, lastError: null }, timezone: "Asia/Dubai", onSave() {}, onSendNow() {}, ...props }));

test("the three choices, the addresses field and both buttons are there", () => {
  const html = render({});
  for (const label of ["Off", "Every morning", "Every Monday"]) assert.match(html, new RegExp(`>${label}<`));
  assert.match(html, /aria-label="Email addresses, up to 5"/);
  assert.match(html, />Save</);
  assert.match(html, />Send now</);
  assert.match(html, /8:00/);
});

test("a saved schedule shows its addresses and the last send; a failure shows its reason", () => {
  const ok = render({ schedule: { frequency: "weekly", recipients: ["boss@sfs.ae", "ops@sfs.ae"], lastSentAt: "2026-12-14T04:05:00Z", lastError: null } });
  assert.match(ok, /value="boss@sfs.ae, ops@sfs.ae"/);
  assert.match(ok, /aria-pressed="true"[^>]*>Every Monday</);
  assert.match(ok, /Last sent 14 Dec/);
  const failed = render({ schedule: { frequency: "daily", recipients: ["boss@sfs.ae"], lastSentAt: null, lastError: "This business has no mailbox connected to send from. Connect one in Channels." } });
  assert.match(failed, /role="alert"[^>]*>[^<]*no mailbox connected/);
});

test("the Leads page shows the card to admins only, under the reports", () => {
  const page = readFileSync(new URL("../app/deck/leads/page.tsx", import.meta.url), "utf8");
  assert.match(page, /\{admin \|\| isOperator \|\| businessAdmin \? \(\s*<ReportEmailCard/);
});

test("a Send now failure that is also the saved reason is said once, not twice", () => {
  const reason = "This business has no mailbox connected to send from. Connect one in Channels.";
  const html = render({ schedule: { frequency: "weekly", recipients: ["a@b.ae"], lastSentAt: null, lastError: reason }, message: reason });
  assert.equal(html.split("no mailbox connected").length - 1, 1);
});

test("the chosen pill and Save have a colour of their own (a status-less pill is otherwise white on white)", () => {
  const css = readFileSync(new URL("../app/deck/leads/leads.css", import.meta.url), "utf8");
  assert.match(css, /\.ld-email \.ld-pill\.on \{ background: #052844; color: #fff; \}/);
  assert.match(css, /\.ld-email \.ld-pill\.ld-save \{ background: #0A66C2; color: #fff; \}/);
  assert.match(render({}), /class="ld-pill ld-save"/);
});
