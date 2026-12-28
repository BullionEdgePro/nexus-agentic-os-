// A staff member must only reach the business they are assigned to — and must
// only be OFFERED what they can actually reach.
//
// Two separate promises, enforced in two different places:
//
//   1. The data boundary. `requireTenantScope` compares the :slug in the path
//      against the organizationSlug signed into the session. That is the real
//      security boundary and it fails closed.
//
//   2. The navigation. Five surfaces are operator-only server side. If the rail
//      offers one of them to an employee, they click it and get an error state.
//      Nothing is leaked — the API refuses correctly — but the product reads as
//      broken, which is its own kind of failure and the one a person actually
//      experiences.
//
// The second promise is kept by two lists in two different applications that
// nothing connected: `operatorOnly` middleware in apps/api/src/index.ts, and
// the `operatorOnly` flag in apps/web/lib/nav.tsx. They had already drifted —
// the API guarded five surfaces, the rail hid three — so an employee saw
// "Customer links", opened it, and watched it fail. This test is the thing that
// connects them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const read = (...p) => readFileSync(join(here, "..", "..", "..", ...p), "utf8");

const INDEX = read("apps", "api", "src", "index.ts");
const NAV = read("apps", "web", "lib", "nav.tsx");
const WEB_API = read("apps", "web", "lib", "api.ts");
const TENANT_SCOPE = read("apps", "api", "src", "middleware", "require-tenant-scope.ts");

// ============================================================
// Which tab calls which endpoint
// ============================================================

// Declared rather than derived: a tab's data source is a fact about the product
// that a regex over JSX would only ever guess at. Each entry is checked against
// apps/web/lib/api.ts below, so this table cannot quietly become fiction.
const TAB_API = {
  "/": "/api/metrics/overview",
  // The AI team (24 Dec 2026): /api/organizations/:slug/ai-team, one business's
  // agents and their work, for an admin account only.
  "/deck/ai-team": "/api/organizations/",
  // Staff activity (24 Dec 2026): what every member of staff did. Admins only,
  // guarded by operatorOnly on the whole /api/activity prefix.
  "/deck/staff-activity": "/api/activity",
  "/inbox": "/api/organizations/",
  "/deck/operators": "/api/operators",
  // Business HQ: every business's website, socials and vault. Admins only,
  // guarded by operatorOnly on the whole /api/hq prefix.
  "/deck/hq": "/api/hq",
  "/deck/tasks": "/api/tasks",
  // The Workspace board. Same endpoint as the list beside it, because it is
  // the same rows asked a different question -- what is owed TODAY rather
  // than what is owed to this contact. Reachable by an employee for the same
  // reason /deck/tasks is: their own commitments are not management
  // information about them, and /api/tasks already restricts a non-operator
  // to their own business.
  "/deck/board": "/api/tasks",
  "/deck/bookings": "/api/bookings",
  // A staff member's own client book. Staff-only rather than operator-only,
  // which is the first entry in this table to run that way: an operator has no
  // employee record, so the endpoint has nothing to key on and refuses them by
  // design. The rail hides it from them for the same reason it hides
  // Broadcasts from staff -- a door that answers "not yours" is worse than no
  // door.
  "/deck/my-clients": "/api/my/clients",
  // Bulk messaging (30 Oct 2026): the admins' alone. It replaced staff "My
  // campaigns" in the rail; the admin chooses the number and the customers.
  // Mounted flat at /api/bulk so `operatorOnly` guards the whole prefix.
  "/deck/bulk": "/api/bulk",
  // A staff member's own channels — mailbox, WhatsApp Business, Facebook,
  // Instagram. Staff-only: /api/connections is a person's own accounts, which
  // an operator has none of (ownerOf returns null → 403).
  "/deck/connections": "/api/connections",
  // A staff member's own settings — name, photo, WhatsApp number, socials.
  // Staff-only like the rest of the book: it edits the person's own employee
  // row, and the socials endpoint under /api/my refuses an operator.
  "/deck/my-settings": "/api/my/social-accounts",
  // Team chat (24 Oct 2026). Both roles: staff talk to their own business's
  // team, scoped inside the handlers like /api/tasks; the admin reads all.
  "/deck/team-chat": "/api/team-chat/threads",
  // Customers. Addressed per organization deliberately rather than through a
  // bare /api/contacts scoped in the handler: every row is a real person, so
  // the :slug puts requireTenantScope in front of the read rather than
  // leaving the only thing between two law firms sharing a phone number to a
  // check somebody has to remember to write.
  //
  // Not operator-only. An employee answering a customer needs to know who
  // they are talking to, and the route pins them to their own business.
  "/deck/customers": "/api/organizations/",
  "/deck/team": "/api/organizations/",
  // What the agent is told to be. Operator-only, and this one is not a
  // judgement call: an edit takes effect on the next message with no review
  // step anywhere, and it changes what the COMPANY says. That belongs with
  // whoever answers for the company rather than everyone who can sign in.
  "/deck/agent": "/api/organizations/",
  "/deck/knowledge": "/api/organizations/",
  // Addressed per organization, exactly like Knowledge, and reachable by an
  // employee for the same reason: it is that business's own material rather
  // than management information about its staff.
  "/deck/procedures": "/api/organizations/",
  // Predictive BI. Sits among the reporting tabs at the end of the rail, but is
  // addressed per organization rather than under /api/quality — so unlike its
  // neighbours it is NOT operator-only. How many customers are expected on
  // Thursday is the business's own operational information, and the person
  // rostering Thursday is the one who needs it.
  "/deck/forecast": "/api/organizations/",
  // The workflow audit (2 Nov 2026): the business's own picture of its own
  // workflow, addressed per organization like the forecast — admins any
  // business with a workflow, staff only their own, which requireTenantScope
  // enforces. Staff-only in the rail, where admins reach it from Business HQ.
  "/deck/workflow": "/api/organizations/",
  // The client desk (1 Dec 2026): a JurisPrime business's own client files,
  // addressed per organization like the workflow audit (/api/organizations/
  // :slug/desk), so requireTenantScope keeps staff to their own business.
  // Staff-only in the rail and only for a business with a desk; admins reach it
  // from Business HQ.
  "/deck/desk": "/api/organizations/",
  // Bayut (5 Dec 2026): /api/organizations/:slug/workflow-board/bayut and the
  // board, for admins and for staff of a business with a workflow (their own
  // listings); requireTenantScope keeps staff to their own business.
  "/deck/bayut": "/api/organizations/",
  // Off-plan and Website (16 Dec 2026): /api/organizations/:slug/offplan-projects and
  // /:slug/website, admins and staff of a business with a workflow (staff read only).
  "/deck/off-plan": "/api/organizations/",
  "/deck/inventory": "/api/organizations/",
  "/deck/website": "/api/organizations/",
  "/deck/leads": "/api/organizations/",
  "/deck/calendar": "/api/organizations/",
  "/deck/agreements": "/api/organizations/",
  // Clients, the property owners (7 Dec 2026): /api/organizations/:slug/workflow-board/clients,
  // admins and staff of a business with a workflow (their own owners).
  "/deck/clients": "/api/organizations/",
  // The marketplace. Operator-only, and the odd one out among the three
  // "material" tabs: Knowledge and How we answer are the business's own
  // material and its own staff are trusted with them, but installing a pack
  // changes what every customer of that business is eventually told — and this
  // screen shows all five businesses at once, which no employee may see. Mounted
  // flat at /api/catalog rather than under /api/organizations/:slug precisely so
  // `operatorOnly` can guard the whole prefix.
  "/deck/catalogue": "/api/catalog",
  // The Channels status board. Operator-only, and mounted flat at /api/channels
  // so `operatorOnly` guards the whole prefix — which is a setup decision for
  // the whole platform, like the marketplace above it, not a staff concern.
  "/deck/channels": "/api/channels",
  // Phone notifications (4 Nov 2026): a person's own phones, addressed by the
  // session rather than a business, so open to staff and admins alike.
  "/deck/notifications": "/api/me/push",
  "/deck/links": "/api/links",
  "/deck/broadcasts": "/api/broadcasts",
  "/deck/activity": "/api/activity",
  "/deck/quality": "/api/quality",
  // The REM-style menu (17 Dec 2026) opens the same screens at a view, a tab
  // or a form: each reads what its screen reads.
  "/deck/leads?tab=settings": "/api/organizations/",
  "/deck/leads?tab=reports": "/api/organizations/",
  "/deck/off-plan?new=1": "/api/organizations/",
  "/deck/agreements?new=1": "/api/organizations/",
  "/deck/connections#mb-title": "/api/connections",
  "/deck/team#tr-sets": "/api/organizations/",
  "/deck/team#tr-teams": "/api/organizations/",
  // A page of notes on what changed: it reads nothing, so it refuses nobody.
  "/deck/whats-new": null,
};

// Routes that serve DIFFERENT CONTENT by role rather than refusing one.
//
// "/" is the only one. An operator gets the cross-tenant metrics overview; an
// employee gets their own workspace, locked to their business, from the same
// href. So the rail is right to show it to both, even though the operator's
// data source is operator-only. This has to be declared explicitly, because
// "the endpoint is operator-only but the tab is visible" is otherwise
// indistinguishable from the bug this file exists to catch.
const ROLE_BRANCHED = new Set(["/"]);

// ============================================================
// Reading the two lists
// ============================================================

function apiOperatorOnlyPrefixes() {
  // app.use("/api/quality/*", operatorOnly)  ->  /api/quality
  const found = [...INDEX.matchAll(/app\.use\(\s*"([^"]+)"\s*,\s*operatorOnly\s*\)/g)];
  assert.ok(found.length >= 5, `expected the operatorOnly registrations, found ${found.length}`);
  return found.map((m) => m[1].replace(/\/\*$/, ""));
}

function navEntries() {
  // Each entry is `href: "...", label: "...", icon: (...), operatorOnly?: true`.
  // Split on href so a flag is read against the entry it belongs to, not the
  // next one along.
  const chunks = NAV.split(/href:\s*"/).slice(1);
  return chunks.map((chunk) => {
    const href = chunk.slice(0, chunk.indexOf('"'));
    const label = (chunk.match(/label:\s*"([^"]+)"/) ?? [, "?"])[1];
    return { href, label, operatorOnly: /operatorOnly:\s*true/.test(chunk) };
  });
}

const OPERATOR_ONLY = apiOperatorOnlyPrefixes();
const ENTRIES = navEntries();

/**
 * Tabs whose route enforces operator-only IN THE HANDLER, not by middleware.
 *
 * The middleware form guards a whole prefix, which is why the derivation
 * above can read it off index.ts. It cannot be used for a route mounted under
 * /api/organizations, because that prefix also carries Knowledge, Procedures,
 * Team and Customers -- all deliberately reachable by an employee. Guarding
 * the prefix to protect one route would lock the person doing the job out of
 * four screens that are theirs.
 *
 * So the claim is made here and VERIFIED against the route's source below,
 * rather than trusted. A file listed here that does not actually refuse an
 * employee fails, which is the property the middleware form gets for free.
 */
const HANDLER_OPERATOR_ONLY = {
  "/deck/ai-team": "ai-team.ts",
  "/deck/agent": "agent.ts",
};

/**
 * Screens for an admin, which a business's own admin (migration 119) also
 * opens (businessAdminToo in the menu). Hidden from ordinary staff on the rail;
 * the route refuses them in its handler -- an operator or seesWholeBusiness --
 * and that claim is checked against the route's source below, like the table
 * above.
 */
const HANDLER_ADMINS_ONLY = {
  "/deck/leads?tab=settings": "leads.ts",
  "/deck/off-plan?new=1": "offplan.ts",
  "/deck/agreements?new=1": "agreements.ts",
  "/deck/team#tr-sets": "staff-access.ts",
  "/deck/team#tr-teams": "staff-access.ts",
};

// "Refuses an ordinary staff member": an operator-only surface, or an admins'
// screen whose handler refuses them. A page that reads nothing refuses nobody.
const isOperatorOnly = (path, href) =>
  (path !== null && OPERATOR_ONLY.some((prefix) => path.startsWith(prefix))) ||
  Boolean(href && (HANDLER_OPERATOR_ONLY[href] || HANDLER_ADMINS_ONLY[href]));

test("a route claiming to refuse employees in its handler really does", () => {
  // Without this the table above is a note. With it, the note is a test.
  for (const [href, file] of Object.entries(HANDLER_OPERATOR_ONLY)) {
    const source = read("apps", "api", "src", "routes", file);
    assert.match(
      source,
      /scope.role !== "operator"/,
      `${href} is listed as operator-only in its handler, but ${file} never checks the role`
    );
    assert.match(source, /403/, `${file} checks the role and does not refuse`);
  }
});

test("an admins' screen refuses ordinary staff in its handler, and the menu marks it for admins", () => {
  for (const [href, file] of Object.entries(HANDLER_ADMINS_ONLY)) {
    const route = read("apps", "api", "src", "routes", file);
    // leads.ts asks through the check the lead routes share (26 Dec 2026).
    const source = /from "\.\.\/lib\/lead-access\.js"/.test(route) && /accessOf\(/.test(route) ? route + read("apps", "api", "src", "lib", "lead-access.ts") : route;
    assert.match(source, /seesWholeBusiness\(/, `${href}: ${file} never asks whether this is the business's admin`);
    assert.match(source, /403/, `${href}: ${file} asks and does not refuse`);
    const entry = NAV.slice(NAV.indexOf(`href: "${href}"`), NAV.indexOf("}", NAV.indexOf(`href: "${href}"`)));
    assert.match(entry, /businessAdminToo:\s*true/, `${href} is listed for admins but the menu does not open it to a business admin`);
  }
});

// ============================================================
// The tables must describe the real product
// ============================================================

test("every navigation entry is classified", () => {
  // A new tab must be given a data source here, which is the moment somebody
  // has to decide whether an employee may see it. Forgetting defaults to
  // "visible to everyone" in the product and silence in the tests, so the
  // omission has to fail.
  for (const entry of ENTRIES) {
    assert.ok(entry.href in TAB_API, `nav entry "${entry.label}" (${entry.href}) has no TAB_API mapping`);
  }
  assert.equal(ENTRIES.length, Object.keys(TAB_API).length, "TAB_API has entries the rail does not");
});

test("every declared endpoint is one the web client really calls", () => {
  // Keeps TAB_API honest. A renamed route would otherwise leave this file
  // asserting a relationship between two things that no longer exist, and
  // passing.
  for (const [href, path] of Object.entries(TAB_API)) {
    if (path === null) continue; // a page that reads nothing
    assert.ok(WEB_API.includes(path), `TAB_API says ${href} calls ${path}, absent from lib/api.ts`);
  }
});

// ============================================================
// The rail must not offer what the API will refuse
// ============================================================

test("no employee is offered a tab the API will refuse", () => {
  const offered = ENTRIES.filter((entry) => !entry.operatorOnly && !ROLE_BRANCHED.has(entry.href))
    .filter((entry) => isOperatorOnly(TAB_API[entry.href], entry.href));

  assert.deepEqual(
    offered.map((entry) => entry.label),
    [],
    "these tabs are visible to employees but operator-only server side — they open to an error"
  );
});

test("no tab is hidden from employees that they could actually use", () => {
  // The opposite drift, and quieter: nobody reports a tab they were never
  // shown. Follow-ups is the case that matters — it is the working surface of
  // the person doing the work, deliberately reachable by employees and narrowed
  // to their business inside the route.
  const hidden = ENTRIES.filter((entry) => entry.operatorOnly)
    .filter((entry) => !isOperatorOnly(TAB_API[entry.href], entry.href));

  assert.deepEqual(
    hidden.map((entry) => entry.label),
    [],
    "these tabs are hidden from employees but the API would have served them"
  );
});

test("the counts match, so neither list can drift alone", () => {
  const railHides = ENTRIES.filter((entry) => entry.operatorOnly).length;
  const apiRefuses = ENTRIES.filter(
    (entry) => isOperatorOnly(TAB_API[entry.href], entry.href) && !ROLE_BRANCHED.has(entry.href)
  ).length;
  assert.equal(railHides, apiRefuses, `rail hides ${railHides}, API refuses ${apiRefuses}`);
});

// ============================================================
// The boundary underneath it all
// ============================================================

test("the rail is filtered by role at render time", () => {
  // visibleNav moved to lib/nav.tsx with the menu itself (Dec 2026).
  const SHELL = read("apps", "web", "lib", "nav.tsx");
  // The flag existed on three entries and was read by nothing at all for a
  // while. A flag nobody reads is worse than no flag, because it reads like a
  // control.
  // The property, not the spelling. A second copy of this assertion in
  // activity-broadcasts.test.mjs pinned the same expression, and both went red
  // together the day the rail also learned to hide staff-only screens from the
  // operator -- one correct change, two failing tests, neither describing a
  // fault. What has to be true is that the rail branches on the role and drops
  // the other role's entries.
  // The filtering lives in visibleNav since 4 Nov 2026, shared by the dock and
  // the phone Menu so the two cannot disagree.
  const start = SHELL.indexOf("export function visibleNav(");
  const filtering = SHELL.slice(start, SHELL.indexOf("\nexport function", start + 1));
  assert.match(filtering, /role === "operator"/);
  assert.ok(/!item\.operatorOnly/.test(filtering), "employees are shown operator screens again");
  assert.ok(/!item\.staffOnly/.test(filtering), "the operator is shown a staff-only desk again");
});

test("scope comes from the signed session, never from the request", () => {
  // The URL says which business; the cookie says which business you may have.
  // Comparing them is the entire boundary. Reading the org from a header, a
  // query parameter or a body field would let the caller pick their own answer.
  assert.match(TENANT_SCOPE, /slug !== scope\.organizationSlug/);
  assert.match(TENANT_SCOPE, /return deny\(/);
  // An unknown caller must degrade to "employee of no business", not operator.
  assert.match(TENANT_SCOPE, /\?\?\s*\{\s*sub:\s*"unknown",\s*role:\s*"employee"\s*\}/);
});

test("a tenant route with no slug is refused rather than allowed through", () => {
  // The dangerous default. `requireTenantScope` is mounted on a :slug pattern,
  // so a route landing there without one means the wiring changed underneath
  // it — and an employee reaching an unscoped tenant route is the failure this
  // whole file is about.
  assert.match(TENANT_SCOPE, /if \(!slug\) return deny\(/);
  console.log(`PASS: ${ENTRIES.length} tabs classified, ${OPERATOR_ONLY.length} operator-only API surfaces`);
});
