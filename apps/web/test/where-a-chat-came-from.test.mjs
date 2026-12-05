/**
 * Where a chat came from, and an admin's inbox that holds every staff chat
 * (5 Dec 2026).
 *
 * The owner: "add the tab also where we can find out where is that came from
 * facebook, email, whatsapp etc be smart on it", and "lets the admin can
 * monitor all the employees chat to their client". The server now works out
 * each chat's source and leaves empty imported chats out; the page offers a
 * "Came from" filter with counts, tags each row, and asks for the chat a link
 * points at so a brand-new customer's empty chat still opens.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SOURCE_KINDS, sourceLabel, sourceTag } from "@/lib/chat-source";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("every source has a plain name, most specific first", () => {
  assert.deepEqual(SOURCE_KINDS, ["ad", "campaign", "staff_link", "staff_number", "whatsapp", "facebook", "instagram", "email"]);
  assert.equal(sourceLabel("ad"), "Facebook / Instagram ad");
  assert.equal(sourceLabel("campaign"), "Reply to a campaign");
  assert.equal(sourceLabel("staff_link"), "A staff member's link");
  assert.equal(sourceLabel("staff_number"), "A staff member's own number");
  assert.equal(sourceLabel("whatsapp"), "WhatsApp");
  assert.equal(sourceLabel("facebook"), "Facebook Messenger");
  assert.equal(sourceLabel("instagram"), "Instagram");
  assert.equal(sourceLabel("email"), "Email");
});

test("a row's tag names the ad, the campaign or the person when there is one", () => {
  assert.equal(sourceTag({ kind: "ad", detail: "Damac Lagoons from AED 1.5M" }), "Ad · Damac Lagoons from AED 1.5M");
  assert.equal(sourceTag({ kind: "ad", detail: null }), "Ad");
  assert.equal(sourceTag({ kind: "campaign", detail: "damac_lagoons_launch" }), "Campaign · damac_lagoons_launch");
  assert.equal(sourceTag({ kind: "staff_link", detail: "Pooja" }), "Pooja's link");
  assert.equal(sourceTag({ kind: "staff_number", detail: "Atif Ali" }), "Atif Ali's number");
  assert.equal(sourceTag({ kind: "whatsapp", detail: null }), null, "the plain case needs no tag; the channel icon says it");
  assert.equal(sourceTag(undefined), null);
});

test("the inbox offers a Came from filter with counts, and tags each row", () => {
  const page = read("app/inbox/page.tsx");
  assert.match(page, /<span>Came from<\/span>/);
  assert.match(page, /aria-label="Filter by where the chat came from"/);
  assert.match(page, /sourceCounts\[kind\]/);
  assert.match(page, /c\.source\?\.kind === sourceFilter/);
  assert.match(page, /sourceTag\(conversation\.source\)/);
});

test("the list asks for the chat a link points at, so an empty new chat still opens", () => {
  const store = read("lib/store.ts");
  assert.match(store, /api\.getConversations\(get\(\)\.selectedOrg, get\(\)\.includeConversationId\)/);
  const api = read("lib/api.ts");
  const at = api.indexOf("export function getConversations(");
  assert.match(api.slice(at, at + 400), /with=\$\{encodeURIComponent\(include\)\}/);
  const page = read("app/inbox/page.tsx");
  assert.match(page, /includeConversation\(conversation\)/);
});
