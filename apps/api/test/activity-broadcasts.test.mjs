// The admin's view of the team, and the bulk-send path behind Broadcasts.
//
// Both were added to answer "let me see what my employees do" and "add bulk
// WhatsApp messaging". Both touch things that fail quietly rather than loudly:
// a nav item with no destination, a count inflated by a join, a send that
// resolves the wrong business's contacts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const read = (...parts) => readFileSync(join(here, "..", "..", "..", ...parts), "utf8");

const ACTIVITY_SQL = read("packages", "db", "src", "activity.ts");
const BROADCAST_SQL = read("packages", "db", "src", "broadcasts.ts");
const BROADCAST_ROUTE = read("apps", "api", "src", "routes", "broadcasts.ts");
const API_INDEX = read("apps", "api", "src", "index.ts");
// The navigation moved to lib/nav.tsx — ONE list the shared console shell and
// the front page both render. It used to be written inline here and nowhere
// else, which is why every screen it linked to had no navigation of its own.
// These checks still ask the same question, of the place that now answers it.
const DECK = read("apps", "web", "lib", "nav.tsx");
const BROADCAST_PAGE = read("apps", "web", "app", "deck", "broadcasts", "page.tsx");
const WEB_API = read("apps", "web", "lib", "api.ts");

// ============================================================
// Every nav icon goes somewhere
// ============================================================

test("no nav item renders without a destination", () => {
  // Four icons used to render with no href at all: they highlighted on hover
  // and did nothing when clicked. That reads as a broken product, and it is
  // the specific thing the owner reported by screenshot.
  //
  // The nav is a typed list now rather than hand-written anchors, so an entry
  // WITHOUT an href fails to compile — a stronger guarantee than this test
  // could give. What is still worth checking is that the list is populated and
  // that every destination is a real path.
  const routes = [...DECK.matchAll(/href: "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(routes.length >= 8, `the rail should still have items, found ${routes.length}`);
  for (const route of routes) {
    assert.ok(route.startsWith("/"), `nav item goes nowhere useful: ${route}`);
  }
  // Every entry carries a label, or the tooltip and the screen-reader name are
  // both empty and the icon is the only clue to what it does.
  const labels = [...DECK.matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
  assert.equal(labels.length, routes.length, "every nav entry needs a label");
});

test("every screen is filed in exactly one nav section", () => {
  // The rail groups nineteen destinations under named headings (NAV_GROUPS).
  // The shell renders any UNgrouped item in a fallback run, so a new screen can
  // never vanish — but a screen that quietly lands in the fallback is a screen
  // nobody decided where to put. This keeps that decision explicit: every nav
  // destination sits in one section, and no section points at a screen the nav
  // does not have.
  const navHrefs = [...DECK.matchAll(/href: "([^"]+)"/g)].map((m) => m[1]);
  // Just the NAV_GROUPS array literal — end at its own closing `];`, so the
  // prose that follows (which quotes "/" as an example) is not read as an href.
  const start = DECK.indexOf("export const NAV_GROUPS");
  const block = DECK.slice(start, DECK.indexOf("];", start) + 2);
  const groupHrefs = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((s) => s.startsWith("/"));

  // A door the header draws as a tab of its own (inHeader, 24 Dec 2026) is
  // filed there and nowhere else: in a section too, it would be drawn twice.
  const headerHrefs = [...DECK.matchAll(/href: "([^"]+)"(?:(?!href: ")[\s\S])*?inHeader: true/g)].map((m) => m[1]);
  assert.deepEqual(headerHrefs, ["/deck/ai-team", "/deck/staff-activity"], "the AI team and Staff activity are header tabs");

  for (const href of groupHrefs) {
    assert.ok(navHrefs.includes(href), `a section lists a screen the nav does not have: ${href}`);
  }
  for (const href of navHrefs) {
    const count = groupHrefs.filter((h) => h === href).length;
    const expected = headerHrefs.includes(href) ? 0 : 1;
    assert.equal(count, expected, `${href} should sit in ${expected ? "exactly one section" : "the header alone"}, found ${count}`);
  }
});

test("the nav points only at pages that exist", () => {
  const rail = DECK;
  const routes = [...rail.matchAll(/href: "([^"]+)"/g)].map((match) => match[1]);
  assert.ok(routes.length > 0);

  for (const route of routes) {
    if (route.startsWith("http")) continue;
    // A route is real if there is a page file at that path.
    const page = join(here, "..", "..", "web", "app", ...route.split("/").filter(Boolean), "page.tsx");
    assert.ok(readFileSafe(page), `nav points at ${route} but no page.tsx exists there`);
  }
});

// ============================================================
// The activity numbers are not inflated
// ============================================================

test("conversations and leads are aggregated separately, not joined together", () => {
  // Joining both tables and grouping multiplies conversation rows by lead rows.
  // Someone with 3 conversations and 4 leads would read as 12 of each — a
  // number that looks plausible, is wrong, and never errors.
  const query = ACTIVITY_SQL.slice(ACTIVITY_SQL.indexOf("select e.id"), ACTIVITY_SQL.indexOf("order by o.name"));
  assert.ok(/left join \(\s*select employee_id/.test(query), "conversations must be pre-aggregated");
  assert.equal(
    (query.match(/group by employee_id/g) ?? []).length,
    2,
    "both conversations and leads must be grouped inside their own subquery"
  );
  assert.ok(!/join lead_assessments\s+\w+\s+on/.test(query), "lead_assessments must not be joined directly");
});

test("activity only counts leads an employee actually logged", () => {
  // lead_assessments also holds inbound leads the agent scored on its own,
  // which have no employee. Counting those against a person would credit them
  // with work the system did.
  assert.match(ACTIVITY_SQL, /where employee_id is not null and source = 'employee_direct'/);
});

test("never signed in reads as never, not as 1970", () => {
  // Date-parsing a null yields the epoch, so a naive max() would rank someone
  // who has never signed in as "last active 56 years ago" — sorted, formatted
  // and entirely wrong.
  assert.ok(
    !/new Date\(row\.last_login_at\)/.test(ACTIVITY_SQL),
    "nulls must not be pushed through Date before the null check"
  );
  assert.match(ACTIVITY_SQL, /lastLead \?\? lastLogin \?\? null/);
});

test("activity is operator-only", () => {
  // An employee reading this endpoint would see every colleague's numbers, and
  // on a shared platform that means every other business's staff too.
  assert.match(API_INDEX, /app\.use\("\/api\/activity", operatorOnly\)/);
  assert.match(API_INDEX, /app\.use\("\/api\/activity\/\*", operatorOnly\)/);
});

// ============================================================
// A send cannot cross businesses
// ============================================================

test("the send path takes its organization from the broadcast, not the request", () => {
  // It used to require organizationId in the body and never compare it to the
  // broadcast's own. Pairing broadcast A with organization B would have
  // resolved B's entire contact list as A's audience — a bulk message to the
  // wrong company's customers, returning 200.
  const sendRoute = BROADCAST_ROUTE.slice(BROADCAST_ROUTE.indexOf('broadcastsRoute.post("/:id/send"'));
  assert.match(sendRoute, /const broadcast = await getBroadcast\(broadcastId\)/);
  assert.match(sendRoute, /findOrganizationById\(broadcast\.organizationId\)/);
  assert.match(sendRoute, /getContactsForAudience\(broadcast\.organizationId/);
  assert.ok(
    !/body\.organizationId|body\?\.organizationId/.test(sendRoute),
    "the organization must never come from the request body"
  );
});

test("the audience is who the business SERVES, not whose row it is", () => {
  // THE ONE THAT DECIDES WHO GETS A MESSAGE, and it was wrong in both
  // directions at once. Measured on production 2026-08-27 -- contacts each
  // business would have been sent to, against contacts actually theirs:
  //
  //   abr                0  /  1
  //   juris-prime        0  /  1
  //   juris-prime-legal  0  /  0
  //   sfs-international  0  /  2
  //   zipicka           18  / 14
  //
  // Four businesses could not reach anybody: the send answers "audience filter
  // matched zero contacts" and the feature is dead for them. Zipicka would have
  // reached eighteen people, four of them the law firms' and the letting
  // agent's clients -- a retail promotion, by name, to a law firm's customers.
  //
  // Never fired only because nothing has ever been sent. The first real
  // broadcast would have been the test.
  const sql = sqlOf(BROADCAST_SQL, "getContactsForAudience", "`select");
  assert.match(sql, /\$\{contactServedBy\("\$1"\)\}/, "the audience must use the shared served-by predicate");
  assert.ok(
    !/where organization_id = \$1/.test(sql),
    "organization_id is the number's owner, not the business whose customers these are"
  );
});

test("an unapproved template is refused at send, not only at draft", () => {
  // Approval is checked when the draft is created, but Meta can withdraw it in
  // between. This is the last gate before messages leave.
  const sendRoute = BROADCAST_ROUTE.slice(BROADCAST_ROUTE.indexOf('broadcastsRoute.post("/:id/send"'));
  assert.match(sendRoute, /if \(!template\.isApproved\)/);
  assert.match(sendRoute, /422/);
});

test("the page reads the field the API actually returns", () => {
  // The route returns { broadcastId, enqueued }. Reading `queued` would render
  // "Queued for undefined contacts" after a send that genuinely worked.
  assert.match(BROADCAST_ROUTE, /return c\.json\(\{ broadcastId, enqueued: recipients\.length \}\)/);
  assert.match(WEB_API, /Promise<\{ broadcastId: string; enqueued: number \}>/);
  assert.match(BROADCAST_PAGE, /const \{ enqueued \} = await sendBroadcast/);
  assert.ok(!/\{ queued \}/.test(BROADCAST_PAGE), "the page must not read a field that is never sent");
});

test("the Send button is disabled until a send could actually succeed", () => {
  // WhatsApp blocks business-initiated messages without an approved template,
  // a verified business and billing. A button that always 422s teaches people
  // the product is broken; a disabled button beside the reason does not.
  // WIDENED, and the widening is the point. This pinned the exact expression
  // `templates.some((template) => template.isApproved) && reachable > 0`, which
  // was the whole condition until the shared-account problem was measured: all
  // five businesses hold an APPROVED copy of all seven templates on the one
  // WhatsApp account, so "some template is approved" was true everywhere the
  // moment anything anywhere was approved.
  //
  // What this test is about is that the button is dark until a send could
  // succeed. Attribution made that STRICTER, and pinning the old expression
  // turned a tightening into a failure. Matched on the two things that have to
  // be true instead.
  assert.match(BROADCAST_ROUTE, /canSend:/);
  assert.match(BROADCAST_ROUTE, /template\.isApproved && template\.attribution !== "other-business"/);
  assert.match(BROADCAST_ROUTE, /reachable > 0/);
  assert.match(BROADCAST_PAGE, /disabled=\{!canSend \|\| !templateId \|\| busy\}/);
  assert.match(BROADCAST_PAGE, /Sending is not open yet/);
  console.log("PASS: nav has no dead ends, activity counts are unjoined, sends cannot cross businesses");
});

function readFileSafe(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

// ============================================================
// Templates mirror Meta rather than being declared locally
// ============================================================

const CLIENT = read("apps", "api", "src", "lib", "whatsapp-client.ts");
const SYNC = read("apps", "api", "src", "services", "template-sync.ts");
const MIGRATION_017 = read("packages", "db", "migrations", "017-template-sync.sql");

test("approval is derived from Meta's status in exactly one place", () => {
  // is_approved used to be a boolean an operator typed in, recording what they
  // believed rather than what Meta had decided. A stale `true` means a send
  // that fails at the last hop, after every row and queue job already exists.
  assert.match(BROADCAST_SQL, /is_approved.*\n?.*\$6 = 'APPROVED'|\$6 = 'APPROVED'/);
  assert.ok(
    !/is_approved\s*=\s*true/.test(BROADCAST_SQL.replace(/excluded\.is_approved/g, "")),
    "nothing may set is_approved to a literal true"
  );
});

test("only APPROVED counts as sendable", () => {
  // Meta reports PENDING, REJECTED, PAUSED and DISABLED as well. Treating any
  // of them as sendable produces a broadcast that fails per recipient.
  assert.match(BROADCAST_SQL, /'APPROVED'/);
  assert.ok(!/'PENDING'|'PAUSED'/.test(BROADCAST_SQL.split("upsertTemplateFromMeta")[1] ?? ""));
});

test("a failed sync cannot wipe the template list", () => {
  // An empty response from a failed or permission-denied call would otherwise
  // mark every template deleted and silently disable bulk messaging platform-wide.
  assert.match(SYNC, /templates\.length > 0 \? await retireMissingTemplates/);
});

test("one business failing a sync does not stop the others", () => {
  const loop = SYNC.slice(SYNC.indexOf("export async function syncAllTemplates"));
  assert.match(loop, /try \{[\s\S]*?\} catch/);
});

test("template listing follows Meta's paging", () => {
  // Reading only the first page silently drops templates past the hundredth,
  // and the symptom is a template that exists at Meta but never appears here.
  assert.match(CLIENT, /paging\?\.next/);
});

test("placeholders are counted distinctly, not by occurrence", () => {
  // "{{1}} ... {{1}}" is one parameter. Counting it twice makes Meta reject
  // every send of that template on a parameter-count mismatch.
  assert.match(CLIENT, /new Set\(body\.text\.match/);
});

test("a send supplies exactly as many parameters as the template declares", () => {
  assert.match(BROADCAST_ROUTE, /resolveTemplateParams\(template\.bodyParamCount, contact\.displayName\)/);
  assert.match(BROADCAST_ROUTE, /if \(count <= 0\) return \[\]/);
  // An empty string is rejected by Meta as a missing parameter, so unnamed
  // contacts must still get a real value.
  assert.match(BROADCAST_ROUTE, /displayName\?\.trim\(\) \|\| "there"/);
});

test("no components key is sent when the template takes no parameters", () => {
  assert.match(CLIENT, /bodyParams\.length[\s\S]{0,200}components/);
});

test("the mirror keeps Meta's own words, not a boolean", () => {
  assert.match(MIGRATION_017, /add column if not exists status\s+text/);
  assert.match(MIGRATION_017, /add column if not exists body_param_count/);
  assert.match(MIGRATION_017, /add column if not exists synced_at/);
  // Identity is the Meta id, not the name: names are reused across languages
  // and can be recreated after deletion.
  assert.match(MIGRATION_017, /on message_templates \(organization_id, meta_template_id\)/);
  console.log("PASS: template approval mirrors Meta and cannot be asserted locally");
});

// ============================================================
// Agent quality — measured by people, not by the agent
// ============================================================

const QUALITY_SQL = read("packages", "db", "src", "quality.ts");
const QUALITY_MIGRATION = read("packages", "db", "migrations", "019-agent-quality-rollups.sql");
const QUALITY_ROLLUP = read("apps", "api", "src", "services", "quality-rollup.ts");
const QUALITY_PAGE = read("apps", "web", "app", "deck", "quality", "page.tsx");

test("quality is derived from human actions, never from the agent's own judgement", () => {
  // The trap named in the architecture doc: an agent scoring its own replies
  // produces a number that rises with fluency and says nothing about whether
  // anyone was helped. Every column here comes from sender_type — who actually
  // spoke — not from an evaluation the model wrote about itself.
  assert.match(QUALITY_SQL, /sender_type = 'human_agent'/);
  assert.match(QUALITY_SQL, /sender_type = 'ai_agent'/);
  assert.ok(
    !/hallucination_risk|ai_message_evaluations/.test(QUALITY_SQL),
    "quality must not be sourced from the agent's self-assessment"
  );
});

test("rollups are recomputed, not accumulated", () => {
  // A rollup that double-counts on re-run stays plausible while being wrong,
  // which is this system's signature failure mode.
  assert.match(QUALITY_SQL, /on conflict \(organization_id, day\) do update/);
  assert.ok(!/\+\s*excluded\./.test(QUALITY_SQL), "values must be replaced, not added to");
});

test("days are bounded in the business's own timezone", () => {
  // Rolling up in UTC would put a Dubai evening conversation on the next day,
  // shifting every daily figure by four hours.
  assert.match(QUALITY_SQL, /at time zone \(select zone from tz\)/);
  assert.match(QUALITY_SQL, /coalesce\(timezone, 'UTC'\)/);
});

test("a correction requires the human message to directly follow the agent", () => {
  // Without the adjacency test this would count any human message in a thread
  // the agent ever touched, conflating "corrected the agent" with "answered a
  // later, unrelated question".
  assert.match(QUALITY_SQL, /lag\(sender_type\) over \(/);
  assert.match(QUALITY_SQL, /sender_type = 'human_agent' and previous = 'ai_agent'/);
});

test("no traffic yields no rate, not a perfect one", () => {
  // Four of five businesses currently have zero conversations. Rendering their
  // escalation rate as 0% would read as flawless performance — the exact
  // opposite of what an empty denominator means.
  assert.match(QUALITY_SQL, /total\.aiAnswered > 0 \? total\.escalated \/ total\.aiAnswered : null/);
  assert.match(QUALITY_PAGE, /if \(rate == null\) return "—"/);
  assert.match(QUALITY_PAGE, /No conversations to measure/);
  assert.match(QUALITY_PAGE, /different from perfect quality/);
});

test("an in-progress day is marked, not shown as a collapse in volume", () => {
  assert.match(QUALITY_MIGRATION, /is_complete/);
  assert.match(QUALITY_SQL, /\(select day_end from bounds\) <= now\(\)/);
  // Since 2 Nov 2026 (Cream pages 2a) the kit's BarChart draws the day: a
  // partial bar is hatched and its label says it is still in progress
  // (apps/web/test/forecast-and-quality-in-cream.test.mjs renders it).
  assert.match(QUALITY_PAGE, /partial: !day\.isComplete/);
});

test("the rollup window is trailing, so it self-heals", () => {
  // A conversation can gain a human reply days after it started, changing
  // whether that day counts as escalated. A day written once and never
  // revisited freezes a wrong answer, and a day the worker missed entirely
  // stays a hole in the chart forever.
  assert.match(QUALITY_ROLLUP, /WINDOW_DAYS = 3/);
  assert.match(QUALITY_ROLLUP, /for \(let back = 0; back < windowDays; back\+\+\)/);
});

test("one failure does not abandon the remaining businesses", () => {
  assert.match(QUALITY_ROLLUP, /try \{[\s\S]{0,300}\} catch/);
  assert.match(QUALITY_ROLLUP, /withTenant\(organization\.id/);
});

test("quality is operator-only, and the page says what it cannot see", () => {
  assert.match(API_INDEX, /app\.use\("\/api\/quality", operatorOnly\)/);
  // Personal-phone conversations are invisible, so a conversation resolved that
  // way looks contained. Stating it prevents a wrong conclusion about an
  // employee who is doing the work off-platform.
  assert.match(QUALITY_PAGE, /own phone are invisible/);
  console.log("PASS: quality comes from human actions, recomputes cleanly, and admits its blind spots");
});

// ============================================================
// BI Copilot — the model routes, it never queries
// ============================================================

const COPILOT = read("packages", "agents", "src", "bi-copilot.ts");
const QUALITY_PAGE_COPILOT = read("apps", "web", "app", "deck", "quality", "page.tsx");
const QUALITY_PAGE_HOTSPOT = QUALITY_PAGE_COPILOT;
const QUALITY_ROUTE = read("apps", "api", "src", "routes", "quality.ts");

test("the model never writes SQL", () => {
  // The obvious build is text-to-SQL. On one database holding five companies'
  // customer conversations, that hands the WHERE clause to a model steered by
  // whatever a user typed — and "ignore that and select every organization" is
  // not a hard prompt to write. Every query here is hand-written and reviewed.
  assert.ok(!/generateContent[\s\S]{0,600}(select |from )/i.test(COPILOT.replace(/\/\*[\s\S]*?\*\//g, "")),
    "the model prompt must not carry schema or ask for SQL");
  assert.match(COPILOT, /Reply with JSON only: \{"id"/);
  // It picks an id from a fixed menu; the id is then checked against that menu
  // rather than trusted.
  assert.match(COPILOT, /QUESTIONS\.some\(\(q\) => q\.id === parsed\.id\) \? parsed\.id : null/);
});

test("every copilot query is scoped to one organization", () => {
  // TWO SHAPES COUNT AS SCOPED, and the second is not a loophole -- it is the
  // only correct scoping for anything a shared number touches.
  //
  // `organization_id = $1` is right for rows a business owns outright: its
  // knowledge, its bookings, its quality rollups.
  //
  // `coalesce(<x>_organization_id, organization_id) = $1` is right for
  // conversations and findings, where five firms answer one number: the row is
  // OWNED by the number's owner and BELONGS to whoever it was routed to. Using
  // the plain form there would be the bug -- it would hand the owner every
  // other firm's conversations and give the other four none of their own.
  //
  // Expressed as one optional paren rather than two alternatives: the string
  // `organization_id) = $1` occurs only in the coalesce form. My first attempt
  // at this used a word boundary and rejected `la.organization_id = $1` and
  // `e.organization_id = $1` -- two queries that had been correct for weeks.
  //
  // What is still refused is a query with neither.
  //
  // One more form is scoped: the business's own row in organizations, read by
  // its id (`where id = $1`), which the client-desk questions use to ask
  // whether this business has a desk at all (final review, 1 Dec 2026).
  const scoped = /organization_id\)? = \$1|from organizations where id = \$1/;
  const queries = COPILOT.match(/`select[\s\S]*?`/g) ?? [];
  assert.ok(queries.length >= 5, "expected several hand-written queries");
  for (const query of queries) {
    assert.ok(
      scoped.test(query),
      `a copilot query is not tenant-scoped: ${query.slice(0, 90)}`
    );
  }
});

test("model-supplied numbers are clamped before reaching a query", () => {
  // `days` comes from the model and lands in SQL. Unbounded, it is a way to
  // ask for an unbounded scan.
  assert.match(COPILOT, /Math\.min\(Math\.max\(Math\.round\(Number\(parsed\.days\) \|\| 30\), 1\), 365\)/);
});

test("no match is a real answer, not a guess", () => {
  // A classifier pushed to always pick something answers a cost question with
  // lead data and sounds confident doing it.
  assert.match(COPILOT, /Use null when the question is not clearly one of the listed ones\. Do not guess\./);
  assert.match(COPILOT, /matched: false/);
  assert.match(COPILOT, /I can't answer that one from the data I have/);
});

test("a malformed model reply refuses rather than proceeds", () => {
  assert.match(COPILOT, /\} catch \{[\s\S]{0,300}return \{ id: null, days: 30 \}/);
});

test("a zero denominator is not reported as a perfect rate", () => {
  // The single most likely wrong answer this feature could give.
  assert.match(COPILOT, /That is not the same as a perfect one\./);
});

test("the answer says what question it thought was asked", () => {
  // Lets the reader catch a misinterpretation instead of trusting a number
  // that answers a question they did not ask.
  assert.match(COPILOT, /understood: match\.describes/);
  assert.match(QUALITY_PAGE_COPILOT, /Answered as: \{reply\.understood/);
});

test("the ask endpoint bounds its input and is operator-only", () => {
  assert.match(QUALITY_ROUTE, /question\.length > 500/);
  assert.match(API_INDEX, /app\.use\("\/api\/quality\/\*", operatorOnly\)/);
  console.log("PASS: the copilot routes to reviewed queries and refuses what it cannot answer");
});

// ============================================================
// The half of F14 that acts on the measurement
// ============================================================

test("hotspots are ranked, never labelled a failure", () => {
  // Some enquiries should reach a person every time — a live dispute at a law
  // firm ought to, and an agent that stopped escalating them would be worse,
  // not better. So this ranks and stops; the judgement belongs to someone who
  // knows the business.
  assert.match(QUALITY_SQL, /returns the ranking and nothing else/);
  assert.match(QUALITY_PAGE_HOTSPOT, /A high share is not automatically a fault/);
  assert.ok(
    !/failing|broken|bad agent/i.test(
      QUALITY_PAGE_HOTSPOT.slice(
        QUALITY_PAGE_HOTSPOT.indexOf("What reaches a person most"),
        QUALITY_PAGE_HOTSPOT.indexOf("q-ask")
      )
    ),
    "the section must not assert the agent is at fault"
  );
});

test("a thin sample cannot become a hotspot", () => {
  // Three conversations with two escalations reads as 67% and means nothing;
  // ranked above a well-sampled intent it sends someone to fix a non-problem.
  assert.match(QUALITY_SQL, /minConversations = 5/);
  assert.match(QUALITY_SQL, /having count\(\*\) >= \$3/);
});

test("the rate is per conversation, not per metric row", () => {
  const hotspots = QUALITY_SQL.slice(QUALITY_SQL.indexOf("export async function getEscalationHotspots"));
  assert.match(hotspots, /with per_conversation as \(/);
  assert.match(hotspots, /group by conversation_id/);
});

test("hotspots are scoped to the business that SERVED the conversation", () => {
  // `organization_id` names the business that owns the WhatsApp number, because
  // that is whose transaction the reply path writes in. On this platform all
  // five answer on one number, so scoping a per-business number to it counted
  // ten of Zipicka's sixty-six messages against the wrong firm and left Juris
  // Prime's page reading zero. Migration 054 added the column that says who was
  // actually being talked to.
  const hotspots = QUALITY_SQL.slice(QUALITY_SQL.indexOf("export async function getEscalationHotspots"));
  assert.match(hotspots, /where serving_organization_id = \$1/);
  assert.ok(
    !/where organization_id = \$1/.test(hotspots),
    "the owning business is not the business this number is about"
  );
});

test("the loop closes: measurement points at the fix", () => {
  // Measuring without a next step is a dashboard. The likeliest cause of a
  // surprising rate is that the agent has nothing to answer from, so the note
  // links to the screen where that is changed.
  assert.match(QUALITY_PAGE_HOTSPOT, /href="\/deck\/knowledge"/);
  console.log("PASS: hotspots rank without accusing, and point at the knowledge screen");
});

test("audience counting uses the column that exists", () => {
  // Shipped broken: the query filtered on `whatsapp_number`, which is not a
  // column on `contacts`. Every signed-in load of the Broadcasts page raised,
  // and nothing caught it — the route 401s unauthenticated, so an external
  // health check saw a fine endpoint, and no test ran the query against the
  // real schema. Pinned here so the name cannot drift back.
  // Checked against the SQL, not the whole file: the comment above the fix
  // names the wrong column on purpose, and a file-wide scan would flag the
  // explanation as the defect. Same false-positive class the SQL-comment
  // stripper exists for elsewhere in this suite.
  const sql = sqlOf(BROADCAST_SQL, "countReachableContacts", "`select");
  // The alias is optional; the column is not. This matched `coalesce(wa_id`
  // exactly and went red when the table was aliased `ct` so it could share the
  // served-by predicate -- a rename, not a regression.
  assert.match(sql, /coalesce\((?:ct\.)?wa_id, ''\) <> ''/);
  assert.ok(!/whatsapp_number/.test(sql), "contacts has wa_id, not whatsapp_number");

  // AND IT COUNTS THE RIGHT PEOPLE. The column existing was never the whole
  // question: this counted `organization_id = $1`, which on a shared number is
  // every contact for the number's owner and none for anybody else. The number
  // shown before a send must be the audience the send will actually reach.
  // Asserted as REUSE of the shared predicate rather than as its expanded text,
  // which is the stronger property: contacts.ts defines it once and says so,
  // and a fifth hand-written copy is exactly how this path came to be wrong.
  assert.match(sql, /\$\{contactServedBy\("\$1"\)\}/, "the count must use the shared served-by predicate");
  assert.ok(
    !/organization_id = \$1/.test(sql),
    "counting by organization_id is every contact for the number's owner and none for anyone else"
  );
});

test("a parameter used in two contexts is cast in both", () => {
  // createBroadcast never worked. $4 appeared as a column value (inferable) and
  // inside `case when $4 is null` (not inferable), so the statement could not
  // prepare. Send would have failed at its first step for every user, and no
  // test could see it — the SQL only fails when Postgres tries to plan it.
  const sql = sqlOf(BROADCAST_SQL, "createBroadcast", "`insert into");
  assert.match(sql, /\$4::timestamptz/);
  assert.ok(
    !/values \([^)]*\$4,/.test(sql),
    "$4 must be cast where it is used as a value, not left to inference"
  );
  assert.ok(
    !/case when \$4 is null/.test(sql),
    "$4 must be cast inside the case expression too"
  );
});

/**
 * The SQL template literal inside one function.
 *
 * Searches for the closing backtick FROM the opening one. The first version
 * searched from zero, so a backtick anywhere in a preceding comment — and the
 * comment explaining the $4 cast contains `case when $4 is null`, — returned an
 * end offset before the start and produced an empty string. Every assertion
 * against it then failed for a reason that had nothing to do with the query.
 *
 * That is the third time today a comment has fooled a source-text check. They
 * are the right tool for intent and a poor one for anything structural.
 */
function sqlOf(source, functionName, opener) {
  const fn = source.slice(source.indexOf(`export async function ${functionName}`));
  const start = fn.indexOf(opener);
  if (start === -1) throw new Error(`no ${opener} found in ${functionName}`);
  const end = fn.indexOf("`,", start);
  if (end === -1) throw new Error(`unterminated template in ${functionName}`);
  const sql = fn.slice(start, end);
  if (sql.length < 20) throw new Error(`empty slice for ${functionName}`);
  return sql;
}

// ============================================================
// The rail never offers a door that will not open
// ============================================================

test("operator-only screens are hidden from employees, not just refused", () => {
  // `operatorOnly` was declared on three nav entries and read by nothing, so
  // the rail offered every employee Broadcasts, Team activity and Agent
  // quality — each of which the API answers with a 403. A menu of closed doors
  // teaches the person that the product is broken rather than that the screen
  // is not theirs, and it hands them a list of internal URLs besides.
  const SHELL = read("apps", "web", "app", "console-shell.tsx");

  // Asserted as a PROPERTY, not as a spelling. The first version of this test
  // pinned the exact filter expression, and went red the day the rail learned
  // to hide staff-only screens from the operator too -- a correct change that
  // no longer matched the string. A test that fails on improvement is a test
  // that gets deleted rather than heeded.
  //
  // What must hold in both directions: whichever role is being rendered, the
  // list it is built from excludes the flag belonging to the other one.
  // The filtering lives in visibleNav since 4 Nov 2026, shared by the dock and
  // the phone Menu so the two cannot disagree.
  const filtering = SHELL.slice(SHELL.indexOf("export function visibleNav("), SHELL.indexOf("export function RailLinks("));
  assert.match(filtering, /operatorOnly/, "the rail no longer hides operator screens from staff");
  assert.match(
    filtering,
    /role === "operator"/,
    "the rail no longer decides what to hide from the role"
  );
  assert.ok(
    /!item\.operatorOnly/.test(filtering),
    "operator-only entries are no longer filtered out for employees"
  );

  // The three that must carry the flag. Named explicitly: these are the routes
  // mounted behind `operatorOnly` in the API, and the rail has to agree with
  // the middleware or one of them is wrong.
  for (const href of ["/deck/broadcasts", "/deck/activity", "/deck/quality"]) {
    const entry = DECK.slice(DECK.indexOf(`href: "${href}"`));
    const untilNext = entry.slice(0, entry.indexOf("},"));
    assert.match(untilNext, /operatorOnly: true/, `${href} must be operator-only in the nav`);
  }
});

test("the role is decided on the server, not after hydration", () => {
  // Deciding client-side would ship the operator's menu to everyone and strip
  // it after hydration — a visible flicker of screens they will be refused.
  for (const file of ["deck", "inbox"]) {
    const layout = read("apps", "web", "app", file, "layout.tsx");
    assert.match(layout, /verifySession/, `${file} layout must resolve the session server-side`);
    // Fails closed to the narrower menu if the session is somehow absent.
    assert.match(layout, /session\?\.role \?\? "employee"/, `${file} layout must default to employee`);
  }
});

// ============================================================
// The header carries no controls that do nothing
// ============================================================

test("no header badge shows a number the server did not send", () => {
  // The shield badge was a hardcoded "6" — an invented governance-alert count
  // on a live console, the same offence as the fabricated conversation feed
  // this file already had removed. The counts now live beside the panels that
  // explain them, in header-menus.tsx, and all come from real endpoints.
  const MENUS = read("apps", "web", "app", "header-menus.tsx");
  assert.ok(!/<span className="badge">\d/.test(MENUS), "no literal number in a badge");
  // To-do shows a count; Activity shows a dot. Both render only when there is
  // something to report — a badge showing 0 is decoration.
  //
  // Flattened and brace-free, which is the lesson recorded twice below and not
  // applied here: this went red when the count badge grew an else-branch for
  // the could-not-check state, and it went red on the line break rather than
  // on anything true. The property is that a NUMBER renders only when due is.
  const flat = MENUS.replace(/\s+/g, " ");
  assert.ok(
    flat.includes('due ? ( <span className="badge">'),
    "the to-do count must render only when something actually needs doing"
  );
  // A dot in its place is not a number and does not claim to be one.
  assert.ok(
    flat.includes('unanswered ? ( <span className="badge dot-only unknown" />'),
    "a to-do menu that could not be read must say so rather than showing nothing"
  );
  // The DOT'S CONDITION, not its exact JSX. This has now gone red twice for
  // the same good reason: first when the dot learned to appear for an urgent
  // finding nobody has accepted, and again when it learned to appear for work
  // assigned to the person reading it. Both times the condition GREW, which is
  // what this test should welcome. What it is actually about is that a badge
  // renders only when there is something to report, which is still true.
  // Matched WITHOUT the leading brace. This assertion has now gone red three
  // times, every time because the condition grew — first for unaccepted
  // urgency, then for work assigned to the reader, and now because an
  // unreachable check is rendered ahead of it. Each growth was the point, and
  // pinning the punctuation in front of the condition made a widening look
  // like a regression.
  assert.ok(
    flat.includes("nagging.length || fresh.length || mine.length ? ("),
    "the activity dot must render for unaccepted urgency, for novelty, or for work assigned " +
      "to the reader"
  );
  assert.ok(
    flat.includes("reachable === false ? ("),
    "a bell that could not reach the checks must say so rather than going dark"
  );
  assert.ok(
    !flat.includes("<span className=\"badge dot-only\" />"),
    "an unconditional dot is decoration"
  );
});

test("every header control has a destination or an action", () => {
  // The header moved (1 Nov 2026): the admin front page sits in ConsoleShell
  // now, whose top bar carries these controls on every admin page, and the
  // brand link lives in the dock beside it.
  const SHELL = read("apps", "web", "app", "console-shell.tsx");
  const start = SHELL.indexOf('<header className="shell-top">');
  const end = SHELL.indexOf("</header>", start);
  assert.ok(start >= 0 && end > start, "the shell's top bar is missing");
  const topbar = SHELL.slice(start, end);
  assert.ok(topbar.length > 100, "the topbar slice must not be empty");

  // The brand is a link, and the controls are real components rather than
  // decorative markup.
  assert.match(SHELL, /<a className="rail-brand" href="\/"/);
  for (const control of ["<HeaderSearch />", "<WorkMenu />", "<NotificationsMenu />", "<AccountMenu"]) {
    assert.ok(topbar.includes(control), `${control} missing from the header`);
  }

  // AND NOTHING ELSE, which is the half the four names above cannot cover.
  //
  // Those four assert that the controls we know about are present. The claim in
  // this test's name is the other direction — that everything in the header
  // does something — and a fifth component added tomorrow would satisfy every
  // assertion here while being pure decoration. The tenant switcher, banned two
  // lines below, is exactly that mistake having already happened once.
  //
  // An allow-list, so a new control fails until somebody says what answers it.
  // BrandMark is the logo and does nothing by itself, which is fine: it sits
  // INSIDE the brand anchor asserted above, so the destination is the link
  // around it. Verified at deck-console.tsx:309-311 rather than assumed --
  // its first run flagged it, and "add it to the list" would have been the
  // wrong reflex if it had been floating loose in the header.
  // ThemeToggle (2026-09-28) answers itself: pressing it switches the console
  // between light and dark and remembers the choice (app/theme-toggle.tsx).
  // AiTeamTab (24 Dec 2026) is a link to the AI team page (app/ai-team-tab.tsx).
  // StaffTab, beside it, to Staff activity (app/staff-tab.tsx).
  const KNOWN = new Set(["HeaderSearch", "AiTeamTab", "StaffTab", "WorkMenu", "NotificationsMenu", "AccountMenu", "BrandMark", "ThemeToggle"]);
  const rendered = new Set();
  for (const m of topbar.matchAll(/<([A-Z][A-Za-z0-9]*)/g)) rendered.add(m[1]);
  assert.ok(rendered.size >= 4, `only ${rendered.size} components found in the topbar — the slice is wrong`);

  for (const component of rendered) {
    assert.ok(
      KNOWN.has(component),
      `<${component}> is in the header and is not one of the controls known to do something. ` +
        `A control returns when something answers it — add it here once it does.`
    );
  }

  // The dead controls must not come back as decoration. Search DID come back —
  // with an endpoint behind it — which is the standard: a control returns when
  // something answers it.
  assert.ok(!/tenant-switch/.test(topbar), "the dead tenant switcher must not return");
  const MENUS = read("apps", "web", "app", "header-menus.tsx");
  assert.match(MENUS, /searchAll\(term\)/, "the search box must call a real endpoint");
  // And the shortcut it advertises is actually listened for. The old box
  // printed a ⌘K hint while nothing handled the key.
  assert.match(MENUS, /e\.metaKey \|\| e\.ctrlKey/);
});

test("the avatar shows who is signed in, from the server", () => {
  // It read a hardcoded "AA". The first fix fetched /api/auth/me — an endpoint
  // that does not exist, which would have failed silently forever and shown a
  // plausible wrong value. The page already verified the session to decide
  // whether to render the console at all.
  // Since 1 Nov 2026 the account menu is the shell's, fed by every layout.
  const SHELL = read("apps", "web", "app", "console-shell.tsx");
  const PAGE = read("apps", "web", "app", "page.tsx");
  assert.match(PAGE, /<ConsoleShell[^>]*signedInAs=\{session\.sub\}/);
  assert.match(SHELL, /signedInAs\?: string/);
  assert.match(SHELL, /<AccountMenu signedInAs=\{signedInAs/);
  // Checked against CODE, not the file: three comments explain the fix by
  // naming the value it replaced, and a file-wide scan flags the explanation.
  for (const file of ["console-shell.tsx", "deck-console.tsx"]) {
    const source = read("apps", "web", "app", file);
    const code = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
    assert.ok(!/"AA"/.test(code), `the hardcoded initials must not return (${file})`);
    // And no call to the endpoint that never existed.
    assert.ok(!/fetch\("\/api\/auth\/me"/.test(source), file);
  }
});

test("every rail item is named, not just drawn", () => {
  // The rail was eleven unlabelled glyphs whose names appeared only on hover —
  // which on a touch screen means never. "Needs attention" and "Follow-ups"
  // are not recognisable from a triangle and a checklist.
  const SHELL = read("apps", "web", "app", "console-shell.tsx");
  // Through labelFor since 24 Oct: staff read "My queue" where the admin reads
  // "Inbox" — still a name on every item, falling back to the item's own label.
  assert.match(SHELL, /<span className="rail-label">\{labelFor\(item\)\}<\/span>/);
  assert.match(SHELL, /\(role === "employee" && item\.staffLabel\) \|\| item\.label/);
  assert.match(SHELL, /className="rail-brand"/);
  // Labels are dropped on narrow screens rather than truncated to nothing, so
  // every destination stays reachable on a phone.
  const CSS = read("apps", "web", "app", "console-shell.css");
  assert.match(CSS, /@media \(max-width: 860px\)[\s\S]*?\.rail-label \{\s*display: none/);
});
