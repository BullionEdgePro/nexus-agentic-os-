/**
 * An admin connects like staff (3 Nov 2026, spec
 * 2026-11-03-admin-connections-design.md §2): Connections is in the admin's
 * sidebar too, an admin picks which business they are connecting for, and every
 * call names it. Staff see no picker and no change.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

import { connectionsPath, setConnectionsBusiness } from "@/lib/api";
import { INSTRUCTIONS } from "@/app/deck/team/whatsapp-readiness";
import { BusinessPicker, connectingFor } from "@/app/deck/my-clients/connections";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Connections is in both sidebars", () => {
  const nav = read("lib/nav.tsx");
  const at = nav.indexOf('href: "/deck/connections"');
  const item = nav.slice(at, nav.indexOf("icon:", at));
  assert.doesNotMatch(item, /staffOnly|operatorOnly/);
});

test("an admin's calls name the business; staff's never do", () => {
  setConnectionsBusiness(null);
  assert.equal(connectionsPath("/api/connections/gmail/start"), "/api/connections/gmail/start");
  setConnectionsBusiness("sfs-international");
  assert.equal(connectionsPath("/api/connections/gmail/start"), "/api/connections/gmail/start?business=sfs-international");
  assert.equal(connectionsPath("/api/connections?x=1"), "/api/connections?x=1&business=sfs-international");
  setConnectionsBusiness(null);
  const api = read("lib/api.ts");
  assert.equal((api.match(/request\("\/api\/connections/g) ?? []).length, 0, "a connections call bypasses connectionsPath");
  // 19 since 5 Nov 2026: the admins' list of numbers nobody holds.
  assert.equal((api.match(/request\(connectionsPath\("\/api\/connections/g) ?? []).length, 19);
});

test("the picker is a labelled choice of every business", () => {
  const html = renderToStaticMarkup(
    createElement(BusinessPicker, {
      businesses: [
        { slug: "sfs-international", name: "SFS International" },
        { slug: "zipicka", name: "Zipicka" },
      ],
      value: "zipicka",
      onChange: () => undefined,
    })
  );
  assert.match(html, /<label class="cnx-business"><span>Connect for<\/span><select>/);
  assert.match(html, /<option value="sfs-international">SFS International<\/option>/);
  assert.match(html, /<option value="zipicka" selected="">Zipicka<\/option>/);
});

test("only an admin sees the picker, and an unchosen business shows no cards", () => {
  const panel = read("app/deck/my-clients/connections.tsx");
  assert.match(panel, /businesses \? \(\s*<BusinessPicker/);
  assert.match(panel, /Choose a business to connect your accounts for\./);
});

// Found in the browser check: on a computer an admin had used, a staff member's
// calls still named the admin's business — the choice was restored before
// anyone knew who was asking.
test("a remembered business is applied only once the server says this is an admin", () => {
  const panel = read("app/deck/my-clients/connections.tsx");
  assert.match(panel, /if \(!data\.businesses\) setConnectionsBusiness\(null\);/);
  // The menu's business is read only after that answer (25 Dec 2026).
  assert.match(panel, /if \(!known\) return;\s*const slug = connectingFor\(focus, known\);/);
  assert.doesNotMatch(panel, /setConnectionsBusiness\(localStorage\.getItem/);
});

test("an admin's seat says Admin on the Team screen", () => {
  const team = read("app/deck/team/team-workspace.tsx");
  assert.match(team, /member\.adminId && member\.jobTitle !== "Admin" \? " · Admin" : ""/);
  assert.match(read("lib/api.ts"), /export interface TeamMember \{[\s\S]*?adminId\?: string \| null;/);
});

// Deferred minors of the final review, fixed 3 Nov 2026.
test("switching business never shows the last one's figures", () => {
  const panel = read("app/deck/my-clients/connections.tsx");
  // A slower, older load cannot overwrite a newer one.
  assert.match(panel, /const ticket = \+\+loadTicket\.current;/);
  assert.match(panel, /if \(ticket !== loadTicket\.current\) return null;/);
  // The cards start over for each business (the WhatsApp history card reads once).
  assert.match(panel, /<Fragment key=\{business \?\? "mine"\}>/);
});

// Found on live, 25 Dec 2026: the side menu said Zipicka and the address said
// ?business=zipicka, but the page connected for Juris Prime, the business this
// browser had remembered from an earlier visit. A WhatsApp number connected then
// would have landed in the wrong business's inbox.
test("Connections connects for the business the side menu is on, never an older choice", () => {
  const all = [{ slug: "juris-prime" }, { slug: "sfs-international" }, { slug: "zipicka" }];
  assert.equal(connectingFor("zipicka", all), "zipicka");
  // All businesses: the admin chooses. Nothing is remembered on the side.
  assert.equal(connectingFor(null, all), null);
  // A business this admin is not offered is never connected for.
  assert.equal(connectingFor("sfs-international", [{ slug: "zipicka" }]), null);
  const panel = read("app/deck/my-clients/connections.tsx");
  assert.doesNotMatch(panel, /nexus-connections-business/);
  // A switch in the side menu while the page is open is followed.
  assert.match(panel, /\}, \[focus\]\);/);
});

test("the picker on Connections moves the side menu too, so the two never disagree", () => {
  const panel = read("app/deck/my-clients/connections.tsx");
  const choose = panel.slice(panel.indexOf("const choose = "), panel.indexOf("useEffect(", panel.indexOf("const choose = ")));
  assert.match(choose, /url\.searchParams\.set\("business", slug\)/);
  assert.match(choose, /url\.searchParams\.delete\("business"\)/);
  assert.match(choose, /setFocusBusiness\(slug\)/);
});

// 25 Dec 2026: the message the owner pastes to staff left out the two things
// that decide whether their messages arrive, and WhatsApp asks for old chats once.
test("the message for staff says which app, to share old chats, and what never arrives", () => {
  const text = INSTRUCTIONS;
  assert.match(text, /green WhatsApp Business app/);
  assert.match(text, /Share chat history ON/);
  assert.match(text, /WhatsApp for Windows: those messages do not reach Nexus/);
});
