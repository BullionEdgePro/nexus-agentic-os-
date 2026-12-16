/**
 * REM's email follow-up sequences (16 Dec 2026): admins see "Email follow-ups"
 * on the Leads page — each sequence with who it is for, on or off, its emails
 * and how many went — and can write one: a name, which leads, one to five
 * emails each with a day, subject and message.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FollowUpsCard, FollowUpEditor, STARTER_STEPS } from "@/app/deck/leads/follow-ups-card";

const SEQ = {
  id: "00000000-0000-4000-8000-0000000000a1", name: "Bayut welcome", source: "bayut", active: true,
  steps: [{ delayDays: 0, subject: "Thanks, {name}", body: "Hi" }, { delayDays: 2, subject: "Still looking?", body: "Hi" }],
  activeSince: "2026-12-16T00:00:00Z", sent: 12, failed: 1,
};
const card = (props) => renderToStaticMarkup(createElement(FollowUpsCard, { sequences: [], onSave() {}, onDelete() {}, ...props }));
const editor = (props) => renderToStaticMarkup(createElement(FollowUpEditor, { initial: null, onSave() {}, onCancel() {}, ...props }));

test("with none yet, the card says what follow-ups do and offers to write one", () => {
  const html = card({});
  assert.match(html, /Email follow-ups/);
  assert.match(html, /No follow-ups yet/);
  assert.match(html, />New follow-up</);
});

test("each sequence shows who it is for, on or off, its days and how many went", () => {
  const html = card({ sequences: [SEQ, { ...SEQ, id: "b", name: "Forms", source: "form", active: false, sent: 0, failed: 0 }] });
  assert.match(html, /Bayut welcome/);
  assert.match(html, /Bayut \/ dubizzle leads/);
  assert.match(html, />On</);
  assert.match(html, />Off</);
  assert.match(html, /2 emails · days 0, 2/);
  assert.match(html, /12 sent · 1 failed/);
  assert.match(html, /aria-label="Edit Bayut welcome"/);
});

test("a new follow-up starts off, with three ready-written emails to change", () => {
  assert.equal(STARTER_STEPS.length, 3);
  assert.deepEqual(STARTER_STEPS.map((s) => s.delayDays), [0, 2, 7]);
  const html = editor({});
  assert.doesNotMatch(html, /type="checkbox"[^>]*checked/);
  assert.equal((html.match(/aria-label="Subject of email \d"/g) ?? []).length, 3);
  assert.match(html, /\{name\}/);
  assert.match(html, /Only leads that come in after you switch it on get it/);
  assert.match(html, />Add an email</);
});

test("five emails is the most: no Add button then; an existing one can be deleted", () => {
  const five = { ...SEQ, steps: Array.from({ length: 5 }, (_, i) => ({ delayDays: i, subject: `S${i}`, body: "B" })) };
  const html = editor({ initial: five, onDelete() {} });
  assert.doesNotMatch(html, />Add an email</);
  assert.match(html, />Delete</);
  assert.doesNotMatch(editor({}), />Delete</);
});

test("the Leads page shows the card to admins only, under the report email", () => {
  const page = readFileSync(new URL("../app/deck/leads/page.tsx", import.meta.url), "utf8");
  assert.match(page, /\{admin \|\| isOperator \|\| businessAdmin \? \(\s*<FollowUpsCard/);
  assert.ok(page.indexOf("<ReportEmailCard") < page.indexOf("<FollowUpsCard"));
});
