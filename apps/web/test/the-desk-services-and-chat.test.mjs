/**
 * The Services editor and "Client files" in the chat (1 Dec 2026): admins keep
 * the services list the AI quotes from; a file opens straight from a chat.
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ServiceForm, ServicesView, feeChoices } from "@/app/deck/desk/services-panel";
import { tabsFor } from "@/app/deck/hq/[slug]/tabs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const render = (component, props) => renderToStaticMarkup(createElement(component, props));

const service = (over = {}) => ({
  id: "s1",
  lane: "legal",
  name: "Contract review",
  feeKind: "lawyer_sets",
  feeFromAed: null,
  feeToAed: null,
  documents: ["Contract"],
  turnaroundDays: 3,
  nextServiceId: null,
  active: true,
  sort: 1,
  ...over,
});
const lanes = [
  { id: "setup", name: "Company setup" },
  { id: "legal", name: "Legal" },
];

test("a legal service offers only 'A lawyer sets it' as its fee kind", () => {
  assert.deepEqual(feeChoices("legal").map((c) => c.label), ["A lawyer sets it"]);
  assert.deepEqual(feeChoices("setup").map((c) => c.label), ["Fixed", "Range", "A colleague confirms"]);
  const html = render(ServiceForm, { service: service(), lane: "legal", others: [], onSave() {}, onCancel() {}, message: "" });
  assert.match(html, /A lawyer sets it/);
  assert.doesNotMatch(html, /A colleague confirms/);
  assert.doesNotMatch(html, />Fixed</);
});

test("an admin sees Edit, Add and reorder; staff see none of them", () => {
  const list = [service({ lane: "setup", id: "a", name: "Mainland LLC", feeKind: "fixed", feeFromAed: 1200 }), service()];
  const props = { lanes, services: list, onEdit() {}, onAdd() {}, onMove() {}, onToggle() {}, editing: null, message: "" };
  const admin = render(ServicesView, { ...props, canEdit: true });
  assert.match(admin, />Edit</);
  assert.match(admin, /Add a service/);
  assert.match(admin, /Move up/);
  assert.match(admin, /AED 1,200/);
  assert.match(admin, /A lawyer sets it/);
  const staff = render(ServicesView, { ...props, canEdit: false });
  assert.doesNotMatch(staff, />Edit</);
  assert.doesNotMatch(staff, /Add a service/);
  assert.doesNotMatch(staff, /Move up/);
  assert.doesNotMatch(staff, /Switch off/);
  assert.match(staff, /Mainland LLC/);
});

test("the Services tab follows Desk, only where there is a desk", () => {
  const ids = tabsFor("juris-prime-legal").map((t) => t.id);
  assert.equal(ids.indexOf("services"), ids.indexOf("desk") + 1);
  assert.deepEqual(tabsFor("juris-prime").at(-1), { id: "services", label: "Services" });
  assert.ok(!tabsFor("sfs-international").some((t) => t.id === "services"));
  assert.match(read("app/deck/hq/[slug]/tabs.tsx"), /ServicesPanel/);
});

test("the chat's Client files section is gated on the business having a desk", () => {
  const src = read("app/inbox/details-panel.tsx");
  assert.match(src, /deskFor\(/);
  assert.match(src, /deskFilesForContact/);
  assert.match(src, /openDeskFile/);
  assert.match(src, /Client files/);
  assert.match(src, /Already open/);
  assert.match(src, /\/deck\/desk\?f=/);
  // the calls live inside a component that renders only for a business with a desk
  assert.match(src, /const desk = deskFor\(slug\);\s*\n\s*if \(!desk\) return null;/);
  assert.match(read("app/deck/desk/desk-panel.tsx"), /get\("f"\)/);
});
