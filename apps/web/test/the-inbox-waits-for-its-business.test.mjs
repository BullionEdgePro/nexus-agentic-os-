// The inbox waits for its own business (14 Dec 2026). The live logs showed SFS
// staff (Pooja, Atif) asking for Zipicka's chats and inbox settings every time
// they opened the inbox: the inbox remembers "zipicka" as its starting business
// and loaded it before it knew who was signed in. The server refused (correctly)
// and the inbox then switched to SFS, but the person could meet a flash of
// "could not load" and the server logged a blocked cross-business request.
// Now nothing loads until who is asking is known and the chosen business is one
// of theirs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mayLoadBusiness } from "@/lib/business-tabs";

const SFS = [{ slug: "sfs-international" }];
const ALL = [{ slug: "zipicka" }, { slug: "sfs-international" }];

test("nothing loads before we know who is asking", () => {
  assert.equal(mayLoadBusiness(false, [], "zipicka"), false);
  assert.equal(mayLoadBusiness(false, ALL, "zipicka"), false);
});

test("a staff member never loads another business, even the remembered one", () => {
  assert.equal(mayLoadBusiness(true, SFS, "zipicka"), false);
  assert.equal(mayLoadBusiness(true, SFS, "sfs-international"), true);
});

test("someone with no business loads nothing", () => {
  assert.equal(mayLoadBusiness(true, [], "zipicka"), false);
});

test("an admin loads the business they chose", () => {
  assert.equal(mayLoadBusiness(true, ALL, "zipicka"), true);
  assert.equal(mayLoadBusiness(true, ALL, "sfs-international"), true);
});

test("the inbox asks for chats and settings only once its business is allowed", () => {
  const src = readFileSync(new URL("../app/inbox/page.tsx", import.meta.url), "utf8");
  assert.match(src, /mayLoadBusiness\(known, businesses, selectedOrg\)/);
  const load = src.indexOf("loadInboxSettings();");
  assert.ok(load > 0, "the inbox still loads its settings");
  const before = src.slice(Math.max(0, load - 400), load);
  assert.match(before, /if \(!businessReady\) return;/, "the load waits for the business");
  assert.match(before, /\[selectedOrg, businessReady\]|businessReady/);
});
