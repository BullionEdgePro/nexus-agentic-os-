/**
 * Leads (16 Dec 2026): the public lead form a QR code or a link opens, and the
 * Leads page — new leads first with Contacted / Take it, an admin's Give to,
 * and the lead forms with their link, QR code and webhook.
 * Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { LeadFormPage } from "@/app/lead/[token]/lead-form";
import { LeadList, LeadFormsEditor } from "@/app/deck/leads/leads-view";

const lead = (over) => ({
  id: "l1", formName: "Website", source: "Website", name: "Sara Khan", phone: "971501112233", email: null, message: "2 bed in JVC",
  contactId: "c1", returningCustomer: false, mode: "rotation", assignedTo: { id: "e1", name: "Aisha Khan" },
  assignedAt: "2026-12-16T08:00:00Z", contactedAt: null, createdAt: "2026-12-16T08:00:00Z", canTake: false, status: "uncontacted", subStatus: null, temperature: null, amountAed: null, statusChangedAt: "2026-12-16T08:00:00Z", unit: null, channel: null, ...over,
});

test("the public form: the business's name, the fields, a hidden field for bots", () => {
  const html = renderToStaticMarkup(createElement(LeadFormPage, { token: "T".repeat(43), apiUrl: "http://api", businessName: "SFS International", formName: "Open house" }));
  for (const s of ["SFS International", "Open house", "Your name", "Phone or WhatsApp", "Email", "What are you looking for?", "Send"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
  assert.match(html, /name="website"[^>]*tabindex="-1"|tabindex="-1"[^>]*name="website"/);
  const cfg = readFileSync(new URL("../next.config.mjs", import.meta.url), "utf8");
  assert.match(cfg, /source: "\/lead\/:path\*"/);
});

test("new leads first: who, from where, who has it, and the buttons that fit", () => {
  const html = renderToStaticMarkup(
    createElement(LeadList, {
      leads: [
        lead({}),
        lead({ id: "l2", name: "Omar", assignedTo: null, mode: "open", canTake: true }),
        lead({ id: "l3", name: "Lina", returningCustomer: true, contactedAt: "2026-12-16T09:00:00Z" }),
        lead({ id: "l4", name: "Zed", assignedTo: null, mode: "manual" }),
      ],
      viewerId: "e1",
      admin: true,
      team: [{ id: "e1", fullName: "Aisha Khan" }, { id: "e2", fullName: "Bilal" }],
      onTake: () => {}, onContacted: () => {}, onAssign: () => {},
    })
  );
  for (const s of ["Sara Khan", "From Website", "With Aisha Khan", "Contacted", "Take it", "Returning customer", "Give to", "Waiting for someone to take it", "https://wa.me/971501112233"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
});

test("the forms editor: modes in words, link, QR, webhook and how many came this week", () => {
  const html = renderToStaticMarkup(
    createElement(LeadFormsEditor, {
      forms: [
        { id: "f1", token: "T".repeat(43), name: "Website", source: "Website", mode: "rotation", agentIds: [], passAfterMinutes: 30, active: true,
          createdAt: "2026-12-16T08:00:00Z", leadsThisWeek: 4, url: "https://app/lead/x", webhookUrl: "https://api/lead-forms/x" },
      ],
      team: [{ id: "e1", fullName: "Aisha Khan" }],
      onSave: async () => {},
    })
  );
  for (const s of ["New lead form", "Fair rotation", "Everyone can take it", "One agent", "By hand", "Pass on after", "https://app/lead/x",
    "https://api/lead-forms/x", "4 this week", "Every active staff member", "QR code", "Switch off"]) {
    assert.ok(html.includes(s), `missing ${s}`);
  }
});

test("listing plus: a Bayut enquiry shows its listing and how it came; the Bayut rule has no link, QR or webhook", () => {
  const list = renderToStaticMarkup(
    createElement(LeadList, {
      leads: [lead({ source: "Bayut", unit: { id: "u1", title: "2 bed, Bloom Towers" }, channel: "whatsapp" })],
      viewerId: "e1", admin: false, team: [],
      onTake: () => {}, onContacted: () => {}, onAssign: () => {},
    })
  );
  for (const s of ["From Bayut", "About 2 bed, Bloom Towers", "by WhatsApp"]) assert.ok(list.includes(s), `missing ${s}`);
  const editor = renderToStaticMarkup(
    createElement(LeadFormsEditor, {
      forms: [
        { id: "f9", token: "T".repeat(43), name: "Bayut enquiries", source: "Bayut", mode: "rotation", agentIds: [], passAfterMinutes: null, active: true, builtIn: true,
          createdAt: "2026-12-16T08:00:00Z", leadsThisWeek: 2, url: "https://app/lead/b", webhookUrl: "https://api/lead-forms/b" },
      ],
      team: [], onSave: async () => {},
    })
  );
  assert.ok(editor.includes("Bayut enquiries"));
  assert.ok(editor.includes("come in by themselves"), "says where they come from");
  for (const s of ["https://app/lead/b", "https://api/lead-forms/b", "QR code", "Copy link"]) assert.ok(!editor.includes(s), `should not show ${s}`);
});

test("REM's status wall: All and every status, each with its count and AED, and a tap filters", async () => {
  const { StatusWall, leadsShown } = await import("@/app/deck/leads/lead-status-view");
  const { leadTotals } = await import("@nexus/shared");
  const leads = [
    lead({ status: "uncontacted", amountAed: 1400000 }),
    lead({ id: "l2", status: "uncontacted", amountAed: null, source: "Bayut", temperature: "hot" }),
    lead({ id: "l3", status: "interested", amountAed: 2500000, source: "dubizzle", name: "Omar Ali" }),
  ];
  const html = renderToStaticMarkup(createElement(StatusWall, { totals: leadTotals(leads), value: "all", onPick: () => {} }));
  assert.equal((html.match(/class="ld-tile /g) || []).length, 12, "All and the 11 statuses");
  for (const s of ["All", "Un-contacted", "Interested", "Sale closed", "3.9M AED", "1.4M AED", "2.5M AED"]) assert.ok(html.includes(s), `missing ${s}`);
  assert.match(html, /background:#C2410C/i, "each status in its own colour");
  assert.deepEqual(leadsShown(leads, { status: "uncontacted" }).map((l) => l.id), ["l1", "l2"]);
  assert.deepEqual(leadsShown(leads, { source: "portals" }).map((l) => l.id), ["l2", "l3"]);
  assert.deepEqual(leadsShown(leads, { temperature: "hot" }).map((l) => l.id), ["l2"]);
  assert.deepEqual(leadsShown(leads, { q: "omar" }).map((l) => l.id), ["l3"]);
  assert.deepEqual(leadsShown(leads, { q: "050 1112" }).map((l) => l.id), ["l1", "l2", "l3"], "a phone search finds by number");
});

test("each lead shows its status and sub-status pills and hot / warm / cold; its holder or an admin can change them", () => {
  const props = (over) => ({
    leads: [lead({ status: "interested", subStatus: "Viewing scheduled", temperature: "hot", amountAed: 2000000, ...over })],
    viewerId: "e1", admin: false, team: [], onTake: () => {}, onContacted: () => {}, onAssign: () => {}, onStatus: () => {},
  });
  const mine = renderToStaticMarkup(createElement(LeadList, props({})));
  for (const s of ["Interested", "Viewing scheduled", "Hot", "Warm", "Cold", "2,000,000"]) assert.ok(mine.includes(s), `missing ${s}`);
  assert.match(mine, /<select[^>]*aria-label="Status"/);
  assert.match(mine, /<select[^>]*aria-label="Sub-status"/);
  const others = renderToStaticMarkup(createElement(LeadList, props({ assignedTo: { id: "e9", name: "Bilal" } })));
  assert.doesNotMatch(others, /aria-label="Status"/, "someone else's lead: shown, not changeable");
  assert.ok(others.includes("Interested"));
});
