/**
 * The guide describes the Nexus people have today (25 Dec 2026). Asked "How do
 * I open a file for a new client?" it told Juris Prime's staff that Nexus does
 * not do client files: its notes were older than the Desk. The menu is the list
 * of what exists, so the notes are held to it and cannot fall behind again.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { NAV, visibleNav } from "@/lib/nav";
import { helpSystemPrompt } from "../../../packages/agents/src/console-help.ts";

const staff = (businessSlug, businessName) =>
  helpSystemPrompt({ role: "employee", fullName: "Test", businessName, businessSlug, facts: [] }).replace(/\s+/g, " ");
const owner = helpSystemPrompt({ role: "operator", fullName: "Owner", businessName: null, businessSlug: null, facts: [] }).replace(/\s+/g, " ");
const missing = (labels, text) => labels.filter((label) => !text.includes(label));

for (const [slug, name] of [["juris-prime", "Juris Prime"], ["sfs-international", "SFS International"], ["zipicka", "Zipicka"], ["abr", "ABR Advocates"]]) {
  test(`every screen in ${name}'s staff menu is in the guide's notes`, () => {
    assert.deepEqual(missing(visibleNav("employee", slug).map((i) => i.label), staff(slug, name)), []);
  });
}

test("every screen in the owner's menu is in the guide's notes", () => {
  assert.deepEqual(missing(NAV.map((i) => i.label), owner), []);
});

test("Juris Prime's staff are told how to open a client file, and nothing about property", () => {
  const text = staff("juris-prime", "Juris Prime");
  assert.match(text, /Open the file/);
  assert.match(text, /Enquiry, Quote sent, Paid, Documents in, In attestation, Ready/);
  assert.doesNotMatch(text, /Bayut|dubizzle|Off-plan|Create property/);
});

test("SFS's staff hear about property and not about the Desk", () => {
  const text = staff("sfs-international", "SFS International");
  assert.match(text, /Bayut \/ dubizzle/);
  assert.doesNotMatch(text, /Open a client file|attestation/i);
});

test("a door staff do not have is not described to them as theirs", () => {
  const text = staff("juris-prime", "Juris Prime");
  assert.doesNotMatch(text, /My campaigns/);
  assert.doesNotMatch(text, /one WhatsApp Business number/i);
  assert.match(text, /Bulk messaging is done by the admins/i);
});

test("the owner is told which menu Bulk messaging is in", () => {
  // Asked on live on 25 Dec 2026, the guide put it in the header.
  assert.match(owner, /side menu, under Marketing: Bulk messaging and Campaigns/);
});
