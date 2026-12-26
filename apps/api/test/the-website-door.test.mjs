/**
 * The agency website's routes (16 Dec 2026). The admin's switch: only the
 * owner or a business admin; switching on the first time makes a "Website
 * enquiries" lead form. The public site: the business's page, photos of shown
 * units only, and an enquiry that lands in Leads through that form.
 */
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { Hono } from "hono";

const SFS = { id: "org-sfs", slug: "sfs-international", name: "SFS International" };
const U = "00000000-0000-4000-8000-0000000000c1";
const PH = "00000000-0000-4000-8000-0000000000c2";
const TOKEN = "T".repeat(43);
const calls = [];
let settings;
let site;
let unitTold = null;
let builds = 0;
let limited = false;

mock.module("@nexus/db", {
  exports: {
    findOrganizationBySlug: async (slug) => (slug === SFS.slug ? SFS : null),
    websiteSettings: async () => settings,
    saveWebsiteSettings: async (org, f, formId) => (calls.push(["save", f.enabled, formId]), (settings = { ...f, leadFormId: formId ?? settings.leadFormId })),
    // One website form, made once even when two saves race (REM polish, 17 Dec 2026).
    ensureWebsiteLeadForm: async (org, actor) => (calls.push(["form", "Website enquiries", "Website", actor]), "form-1"),
    publicWebsite: async (slug) => (builds++, slug === SFS.slug ? site : null),
    websitePhoto: async (slug, unit, photo) => (unit === U && photo === PH ? new Uint8Array([1, 2, 3]) : null),
    websiteProjectName: async (slug, id) => (id === U ? "Lagoon Views" : null),
    websiteUnitTitle: async (slug, unit) => (unit === U ? "2BR in Marina" : null),
    captureLead: async (token, lead, about) => (calls.push(["lead", token, lead.name, lead.message]), (unitTold = about?.unitId ?? null), { assignedTo: null, source: "Website", returningCustomer: false }),
  },
});
mock.module(new URL("../src/lib/public-limit.ts", import.meta.url).href, {
  exports: { LEADS_PER_SENDER: 10, overPublicLimit: async () => limited },
});
mock.module(new URL("../src/services/push-dispatcher.ts", import.meta.url).href, { exports: { notifyNewLead: async () => undefined } });

const { websiteRoute, websitePublicRoute, forgetWebsitePages } = await import("../src/routes/agency-website.ts");

const STAFF = { sub: "s", role: "employee", employeeId: "e1", organizationId: SFS.id, organizationSlug: SFS.slug };
const BIZ_ADMIN = { ...STAFF, businessAdmin: true };
const OWNER = { sub: "o", role: "operator", adminId: "a1" };
const admin = (scope, method, path, body) => {
  const app = new Hono();
  app.use("*", async (c, next) => (c.set("scope", scope), next()));
  app.route("/", websiteRoute);
  return app.request(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
};
const pub = (method, path, body) => {
  const app = new Hono();
  app.route("/", websitePublicRoute);
  return app.request(path, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
};

beforeEach(() => {
  forgetWebsitePages();
  builds = 0;
  limited = false;
  calls.length = 0;
  settings = { enabled: false, headline: null, about: null, leadFormId: null };
  site = { businessName: "SFS International", headline: null, about: null, orn: "123", leadToken: TOKEN, listings: [], offPlan: [] };
});

test("staff of the business see the website and its link; only the owner or a business admin changes it", async () => {
  assert.deepEqual(await (await admin(STAFF, "GET", "/sfs-international/website")).json(), { settings, path: "/site/sfs-international", canEdit: false });
  assert.equal((await admin({ ...STAFF, organizationId: "org-other" }, "GET", "/sfs-international/website")).status, 403);
  assert.equal((await admin(STAFF, "PUT", "/sfs-international/website", { enabled: true })).status, 403);
  const got = await (await admin(BIZ_ADMIN, "GET", "/sfs-international/website")).json();
  assert.deepEqual(got, { settings, path: "/site/sfs-international", canEdit: true });
});

test("switching on the first time makes the Website enquiries form; later saves reuse it", async () => {
  assert.equal((await admin(OWNER, "PUT", "/sfs-international/website", { enabled: true, headline: "Homes" })).status, 200);
  assert.deepEqual(calls[0], ["form", "Website enquiries", "Website", { adminId: "a1" }]);
  assert.deepEqual(calls[1], ["save", true, "form-1"]);
  calls.length = 0;
  await admin(OWNER, "PUT", "/sfs-international/website", { enabled: false });
  assert.deepEqual(calls, [["save", false, null]]);
  assert.equal((await admin(OWNER, "PUT", "/sfs-international/website", { enabled: "on" })).status, 400);
});

test("the public site: the page, photos of shown units only, nothing for a site that is off", async () => {
  const res = await pub("GET", "/sfs-international");
  assert.equal(res.status, 200);
  assert.equal((await res.json()).businessName, "SFS International");
  assert.equal("leadToken" in (await (await pub("GET", "/sfs-international")).json()), false, "the form's key stays server-side");
  assert.equal((await pub("GET", "/nope")).status, 404);
  const photo = await pub("GET", `/sfs-international/photos/${U}/${PH}.jpg`);
  assert.equal(photo.status, 200);
  assert.equal(photo.headers.get("content-type"), "image/jpeg");
  assert.equal((await pub("GET", `/sfs-international/photos/${U}/${U}.jpg`)).status, 404);
});

test("an enquiry lands in Leads, naming the listing it was about", async () => {
  const res = await pub("POST", "/sfs-international/enquiry", { name: "Sara Khan", phone: "+971 50 111 2233", message: "Is it free in March?", unitId: U });
  assert.equal(res.status, 201);
  assert.deepEqual(calls.at(-1), ["lead", TOKEN, "Sara Khan", "About 2BR in Marina: Is it free in March?"]);
  assert.equal((await pub("POST", "/sfs-international/enquiry", { phone: "+971501112233" })).status, 400);
  assert.equal((await pub("POST", "/sfs-international/enquiry", { name: "Bot", phone: "1", website: "spam.test" })).status, 200, "a bot is thanked, nothing kept");
  site = { ...site, leadToken: null }; forgetWebsitePages(); // a minute later
  assert.equal((await pub("POST", "/sfs-international/enquiry", { name: "Sara", phone: "+971501112233" })).status, 404);
});

test("the listing's own agent is told apart from the rule: the enquiry says which listing it is (26 Dec 2026)", async () => {
  unitTold = null;
  await pub("POST", "/sfs-international/enquiry", { name: "Sara", phone: "+971501112233", unitId: U });
  assert.equal(unitTold, U);
  await pub("POST", "/sfs-international/enquiry", { name: "Sara", phone: "+971501112233", unitId: "99999999-9999-4999-8999-999999999999" });
  assert.equal(unitTold, null, "a listing the website does not show is never passed on");
});

test("the public page is built at most once a minute; the owner's save shows at once", async () => {
  assert.equal((await pub("GET", "/sfs-international")).status, 200);
  assert.equal((await pub("GET", "/sfs-international")).status, 200);
  assert.equal(builds, 1);
  assert.equal((await admin(OWNER, "PUT", "/sfs-international/website", { enabled: true, headline: "New", about: null })).status, 200);
  await pub("GET", "/sfs-international");
  assert.equal(builds, 2);
});

test("an enquiry over the sender's limit is refused before the site is built", async () => {
  limited = true;
  const res = await pub("POST", "/sfs-international/enquiry", { name: "Sam", phone: "+971501234567", message: "Hi" });
  assert.equal(res.status, 429);
  assert.equal(builds, 0);
  assert.equal(calls.length, 0);
});

test("the page carries the first 24 off-plan projects and how many there are; the rest are asked for (26 Dec 2026)", async () => {
  site = { ...site, offPlan: Array.from({ length: 60 }, (_, i) => ({ id: String(i), name: `P${i}` })) };
  const page = await (await pub("GET", "/sfs-international")).json();
  assert.equal(page.offPlan.length, 24);
  assert.equal(page.offPlanTotal, 60);
  const all = await pub("GET", "/sfs-international/off-plan");
  assert.equal(all.status, 200);
  assert.equal((await all.json()).projects.length, 60);
  assert.equal(builds, 1, "both come from the one built page");
  assert.equal((await pub("GET", "/nope/off-plan")).status, 404);
});

test("an enquiry about an off-plan project names it, only when the website shows it (26 Dec 2026)", async () => {
  await pub("POST", "/sfs-international/enquiry", { name: "Sara", phone: "+971501112233", message: "Any 2 beds?", projectId: U });
  assert.deepEqual(calls.at(-1), ["lead", TOKEN, "Sara", "About the off-plan project Lagoon Views: Any 2 beds?"]);
  assert.equal(unitTold, null);
  await pub("POST", "/sfs-international/enquiry", { name: "Sara", phone: "+971501112233", message: "Hi", projectId: PH });
  assert.equal(calls.at(-1)[3], "Hi");
});
