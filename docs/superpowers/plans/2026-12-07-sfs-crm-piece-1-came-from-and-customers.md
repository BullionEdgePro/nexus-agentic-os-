# SFS staff CRM — Piece 1: where a customer came from, and the Customers tab — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every chat remembers when the person first wrote and which portal listing (if any) brought them, and the Customers tab lists only real outside customers, with source chips, paging, and a "To confirm" strip for unknown chats on a staff member's own number.

**Architecture:** Migration 117 adds five columns to `conversations` and a trigger on inbound messages that fills them once (all channels, one place, like migration 090's reopen trigger). The "kind" (Bayut, ad, campaign…) is worked out **when read**, by one shared SQL piece used by both the inbox list and the new `listCustomers`, so the inbox chip and the Customers chip can never disagree. A new `/customers` API route and a rewritten Customers page sit on top; the old `/contacts` list stays for the pickers that use it.

**Tech Stack:** Postgres (RLS, plpgsql trigger), `@nexus/db` (pg), Hono API, Next.js 14 web, node:test (`apps/api/test/*.test.mjs` against the throwaway DB; `apps/web/test`).

**Spec:** `docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md` (§1, §8; piece 1 only — pieces 2–4 get their own plans after this ships).

## Global Constraints

- Branch `sfs-staff-crm`, worktree `C:\CLAUDE CODE\nexus-sfs-staff-crm`. Never switch branches in `C:\CLAUDE CODE\nexus-agentic-os`.
- Migration file `packages/db/migrations/117-where-a-customer-came-from.sql`; `schema.sql` is not edited. Column change under `set local lock_timeout = '5s'` like 116. Re-runnable (only fills nulls). Ends with a `do $$` check block that raises if a column is missing.
- Real-DB tests need `AUDIT_TEST_OWNER_URL=postgres://nexus:nexus@localhost:55441/nexus` and `AUDIT_TEST_APP_URL` (app role) and run with `--test-concurrency=1`; apply 117 to that DB by hand (as 113–116) before running them.
- Unassigned chats are the admin's (`conversationVisibleTo`). A staff member never sees a customer outside their book / assigned / collaborator chats.
- Staff never see: lead-score history, memory/erase, CSV export (admin-only, under "More").
- Copy: plain words, house style. Chips: `All · Bayut · dubizzle · Property Finder · Meta ads · Campaign · Staff link · Direct` (a chip with 0 is hidden). Paging line: `Showing 100 of 412 · Show more`. Source line: `Came from Bayut · SFS-1023 · 3 Dec`.
- Errors: failed load = house error (outline + Try again); failed refresh keeps the list under a dated "Couldn't refresh" line.
- Never test on live conversations. Deploy only on the owner's "Deploy it".

## Rulings made while planning (deviations from the spec's letter — tell the owner)

1. **The kind is worked out when read, not stored.** Stored: `first_inbound_at`, the portal + listing id from the first message, the matched unit, and `confirmed_customer_at`. Why: a staff link is attributed *after* the message is stored (`attributeConversation` in `processor.ts`), and Facebook/Instagram/email arrive by other paths — a kind stored at the first message would be wrong for some chats. It still never changes: every input is "first only" (first ad, first link, campaign anchored on `first_inbound_at`).
2. **Rule order follows today's inbox:** portal → ad → staff link → campaign → channel → staff number → WhatsApp. The spec listed campaign before staff link; the inbox already ships the other order and a staff link is a deliberate referral.
3. **"Direct" on the Customers chip** = inbox kinds `staff_number`, `whatsapp`, `facebook`, `instagram`, `email`.
4. **"The business's main number"** = `organizations.whatsapp_phone_number_id`. A chat on a held line equal to it is never "To confirm" (SFS's main number is Atif's line). Deploy-time read-only check: SFS's org number id equals Atif's `whatsapp_phone_number_id`.
5. **Labels stay in `apps/web/lib/chat-source.ts`** (already the single place both screens use), not moved to `packages/shared`.
6. **The trigger is `security definer`** with `search_path = public`, and matches units only inside the chat's own serving business, so a routed chat's unit lookup is not blocked by the inserting tenant's RLS.

## Review Focus

1. A chat that existed before 117 (backfilled) and one that starts after 117 must get the same kind and the same customer verdict.
2. A staff member must never see another agent's customer through the counts, the chip lists, `to_confirm`, search or paging (counts are computed over the viewer's own set).
3. The 2,284 imported Damac contacts (never wrote) must stay out of every count until they reply.
4. Two inbound messages arriving at the same moment for a new chat — `first_inbound_at` set once, to the earlier one's time.
5. A Bayut listing id that exists in two businesses links only to the chat's own business's unit.

---

### Task 1: Migration 117 — columns, portal reader, first-inbound trigger, backfill

**Files:**
- Create: `packages/db/migrations/117-where-a-customer-came-from.sql`
- Test: `apps/api/test/a-customer-says-where-they-came-from.test.mjs` (real DB; fixtures as `an-admin-sees-every-staff-chat.test.mjs`, own org id `97979797-0000-4000-8000-000000000001`, own advisory lock 20261102 shared with other DB tests)

**Interfaces:**
- Produces (SQL):
  - `conversations.first_inbound_at timestamptz`, `origin_portal text check (origin_portal in ('bayut','dubizzle','property_finder'))`, `origin_portal_ref text` (≤80), `origin_unit_id uuid references property_units(id) on delete set null`, `confirmed_customer_at timestamptz`; index on `(origin_unit_id) where origin_unit_id is not null`.
  - `portal_in_message(body text) returns table(portal text, ref text)` — immutable, case-insensitive, first rule wins: Bayut link `bayut\.com/property/details-([0-9]+)` → ref digits; else `bayut` anywhere → (`bayut`, null); Property Finder link `propertyfinder\.ae/\S*-([0-9]+)` → ref digits; else `property ?finder` → null ref; dubizzle `dubizzle\.com/s/([A-Za-z0-9]+)` → ref code; else `dubizzle` → null ref. No match → no row.
  - `note_first_inbound()` trigger function + `trg_messages_note_first_inbound` (after insert on messages, for each row, when `new.direction = 'inbound'`): `update conversations set first_inbound_at = new.created_at, origin_portal, origin_portal_ref, origin_unit_id … where id = new.conversation_id and (first_inbound_at is null or new.created_at < first_inbound_at)` — the earliest message wins even when two arrive together and are stored out of order (the portal fields are rewritten with it). Unit match (Bayut only): a `property_units` row of `coalesce(c.routed_organization_id, c.organization_id)` whose `bayut_import->>'bayutId' = ref` or with a `unit_portals` row (`portal='bayut'`, `remote_ref = ref`); first by `created_at`. When a unit is matched and the contact's `owner_employee_id` is null, set it to the unit's `agent_employee_id` (if not null).
  - `fill_first_inbound() returns integer` — the backfill, called by the migration and by tests: for every conversation with `first_inbound_at is null` and an inbound message, the same fill from its earliest inbound message; plus `confirmed_customer_at = now()` where `confirmed_customer_at is null` and the chat has an outbound `sender_type = 'human_agent'` message. Returns rows filled.
- Grants: function execute to `nexus_app`; no new table, so no new policy.

- [ ] **Step 1: Write the failing tests** (`test(...)` names):
  - `"portal_in_message reads the three portals' real shapes"` — asserts via `select * from portal_in_message($1)`:
    `https://www.bayut.com/property/details-12345678.html` → `bayut`,`12345678`; `See this BAYUT.COM/property/details-7.html thanks` → `bayut`,`7`; `Hi, I found this home on Property Finder. Please check it out… https://www.propertyfinder.ae/en/plp/buy/villa-for-sale-dubai-the-valley-alana-98765` → `property_finder`,`98765`; `Hi, check out this property I found on Property Finder.` → `property_finder`,null; `https://dubizzle.com/s/DaBOTLP` → `dubizzle`,`DaBOTLP`; `saw it on bayut` → `bayut`,null; `Hello` → 0 rows; null body → 0 rows.
  - `"the first inbound message is remembered once"` — insert 2 inbound + 1 outbound; `first_inbound_at` = first inbound's `created_at`; a later inbound with a Bayut link does not change `origin_portal` (stays null).
  - `"an earlier message stored second still counts as the first"` — insert inbound "Hello" at `now()`, then inbound with a Bayut link at `now() - 1 minute` → `first_inbound_at` = the earlier time, `origin_portal = 'bayut'`.
  - `"a Bayut link names the unit and gives the customer to its agent"` — unit with `bayut_import = '{"bayutId":"555"}'`, `agent_employee_id = AGENT`; first message `https://www.bayut.com/property/details-555.html` → `origin_unit_id` = unit, `origin_portal_ref = '555'`, contact `owner_employee_id = AGENT`; a second contact already owned by OTHER keeps OTHER.
  - `"a listing id in another business is not this chat's unit"` — same `bayutId` on a unit of a second org → `origin_unit_id` stays null.
  - `"the backfill fills old chats the same way and confirms chats a person answered"` — null the five columns on a fixture chat, `select fill_first_inbound()` → same values back; a staff-number chat with a `human_agent` outbound gets `confirmed_customer_at`; one with only `ai_agent` outbound stays null; running it again returns 0.
- [ ] **Step 2: Run to verify it fails** — `cd apps/api && node --import tsx --test --test-concurrency=1 test/a-customer-says-where-they-came-from.test.mjs` → FAIL (`function portal_in_message does not exist`).
- [ ] **Step 3: Write the migration** in the 116 style (header comment quoting the owner's ask, `begin; set local lock_timeout='5s'` for the column change, functions + trigger after, `select fill_first_inbound();` as its own step, then the `do $$` check). Apply it twice to the test DB container (second run must change nothing).
- [ ] **Step 4: Run to verify it passes** — same command → PASS; then `node --import tsx --test --test-concurrency=1 test/an-admin-sees-every-staff-chat.test.mjs` → still PASS.
- [ ] **Step 5: Commit** `feat(customers): migration 117 — a chat remembers when they first wrote and the listing that brought them`.

### Task 2: One shared "came from" SQL piece; the inbox uses it and knows the portals

**Files:**
- Create: `packages/db/src/chat-source.ts`
- Modify: `packages/db/src/conversations.ts:146-215` (replace the inline `case` + `fi`/`camp`/`held` laterals), `packages/db/src/index.ts` (export), `packages/shared/src/types.ts:185-200`, `apps/web/lib/chat-source.ts`
- Test: extend `apps/api/test/a-customer-says-where-they-came-from.test.mjs`; `apps/web/test/chat-source-knows-the-portals.test.mjs`

**Interfaces:**
- Produces:
  - `ConversationSourceKind` gains `"bayut" | "dubizzle" | "property_finder"` (first in the union).
  - `chatSourceJoins(c: string, orgParam: string): string` — the `left join lateral` pieces (campaign anchored on `c.first_inbound_at`: sent at or before it and within the 30 days before it, or any time if it is null; held line; matched unit `u.reference`; business number `org.whatsapp_phone_number_id`), aliases `src_camp`, `src_held`, `src_unit`, `src_org`.
  - `CHAT_SOURCE_KIND(c: string): string` and `CHAT_SOURCE_DETAIL(c: string): string` — SQL expressions. Kind order: `c.origin_portal` → `'ad'` → `'staff_link'` → `'campaign'` → channel (`facebook`/`instagram`/`email`) → `'staff_number'` → `'whatsapp'`. Detail for a portal = matched unit's `reference`, else null; the others as today.
  - `NEEDS_CONFIRMING(c: string): string` — SQL boolean: kind is `staff_number` and `c.phone_number_id is distinct from src_org.whatsapp_phone_number_id` and `c.confirmed_customer_at is null`.
  - Web: `SOURCE_KINDS` starts `"bayut","dubizzle","property_finder"`; labels `Bayut`, `dubizzle`, `Property Finder`; `sourceTag` → `Bayut · SFS-1023` / `Bayut` (same for the other two).
  - Shared (`packages/shared/src/types.ts`): `type CustomerChip = "bayut"|"dubizzle"|"property_finder"|"ad"|"campaign"|"staff_link"|"direct"` — the one definition web and db both import.
  - Web: `CUSTOMER_CHIPS` in the chip order of Global Constraints with labels (`ad` → `Meta ads`, `direct` → `Direct`), `chipFor(kind: ConversationSourceKind): CustomerChip`.

- [ ] **Step 1: Write the failing tests** — API: `"the inbox says a chat came from Bayut, with the unit's reference"` (`getConversationsForOrganization` row `source = { kind: "bayut", detail: <unit reference> }`), `"a portal chat with no matched unit says Bayut alone"` (`detail: null`). Web: `sourceTag({kind:"bayut",detail:"SFS-1023"}) === "Bayut · SFS-1023"`, `sourceLabel("property_finder") === "Property Finder"`, `chipFor("staff_number") === "direct"`, `chipFor("ad") === "ad"`, `CUSTOMER_CHIPS.map(c => c.label)` equals the Global Constraints list without `All`.
- [ ] **Step 2: Run to verify they fail** — API command of Task 1; `cd apps/web && npm test` → the new file FAILs.
- [ ] **Step 3: Implement** `chat-source.ts` and switch `getConversationsForOrganization` to it (same columns out: `source_kind`, `source_detail`); update the type and the web helpers.
- [ ] **Step 4: Run to verify** — both commands PASS, and `an-admin-sees-every-staff-chat.test.mjs` still PASS (its six existing kinds unchanged). `npx tsc -p packages/db --noEmit`, `-p apps/api`, `-p apps/web` clean.
- [ ] **Step 5: Commit** `feat(inbox): one came-from rule for every screen, and it knows Bayut, dubizzle and Property Finder`.

### Task 3: `listCustomers` — who is a customer, who sees them, chips, paging

**Files:**
- Create: `packages/db/src/customers.ts`
- Modify: `packages/db/src/index.ts`
- Test: `apps/api/test/the-customers-tab-is-only-customers.test.mjs` (real DB, own org `98989898-…01`)

**Interfaces:**
- Consumes: Task 2's `chatSourceJoins`, `CHAT_SOURCE_KIND`, `CHAT_SOURCE_DETAIL`, `NEEDS_CONFIRMING`.
- Produces:
  ```ts
  // CustomerChip and ConversationSource come from @nexus/shared (Task 2)
  export type CustomerFilter = CustomerChip | "all" | "nobodys" | "to_confirm";
  export interface CustomerRow {
    contactId: string; name: string | null; waId: string | null;
    conversationId: string;                 // the person's first chat in this business (where they came from)
    source: ConversationSource; chip: CustomerChip; firstWroteAt: string;
    unit: { id: string; reference: string } | null;
    lastMessageAt: string | null; tags: string[]; nextFollowUpAt: string | null;
  }
  export interface CustomerList {
    rows: CustomerRow[]; total: number;
    counts: Record<CustomerChip, number> & { all: number };
    toConfirm: number; nobodys: number | null;   // nobodys: null for staff
  }
  export async function listCustomers(organizationId: string, opts: {
    viewer: string | null; filter?: CustomerFilter; search?: string; limit?: number; offset?: number;
  }): Promise<CustomerList>;
  export async function confirmCustomer(organizationId: string, contactId: string, viewer: string | null): Promise<number>; // chats confirmed
  ```
- Rules (from spec §1d; the plan pins them):
  - The person's **origin chat** = their earliest conversation in this business (`coalesce(routed_organization_id, organization_id) = org`) with `first_inbound_at` set; its kind/detail/unit are the row's.
  - **Customer** = has ≥1 such chat that is not `NEEDS_CONFIRMING`; `not_a_customer_at is null`; digits of `wa_id` not equal to the digits of any **active** employee's `whatsapp_number` (≥8 digits, the `looksLikeAColleague` rule); and if they own a unit in this business (`property_units.owner_contact_id`), only when the origin chip is `bayut|dubizzle|property_finder|ad|campaign`.
  - **To confirm** = passes everything except that all their written chats are `NEEDS_CONFIRMING`. Listed only under `filter: "to_confirm"`; counted in `toConfirm`; never in `counts`.
  - **Staff viewer** sees a person when `owner_employee_id = viewer` or one of their chats in this business has `employee_id = viewer` or `viewer = any(collaborator_ids)`. Admin (`viewer` null) sees all. `counts`, `total`, `toConfirm`, paging are all over the viewer's set.
  - **Nobody's yet** (admin only) = `owner_employee_id is null` and none of their chats in this business has an `employee_id`.
  - Search: name `ilike`, or digits ≥3 matched against `wa_id`; a local `05…` search also matches `9715…` (as Staff work). `counts` ignore the filter but honour search.
  - Order `last_message_at desc nulls last`, then `contactId`; `limit` default 100, max 200; `offset` default 0.
  - `tags` = distinct union of `conversations.tags` in this business; `nextFollowUpAt` = earliest `due_at` of open tasks on their chats in this business.
  - `confirmCustomer` sets `confirmed_customer_at = now()` on that person's `NEEDS_CONFIRMING` chats in this business that the viewer may see; returns how many.

- [ ] **Step 1: Write the failing tests** — fixtures: business number = `ORG_NUMBER`; ATIF holds `ORG_NUMBER`; POOJA holds her own line; RIDA has no line; plus contacts:
  `bayutLead` (Bayut link to a unit whose agent is POOJA; chat assigned POOJA), `adLead` (ad_referral, unassigned), `campaignLead` (Bulk sent 1 h before they wrote, on ORG_NUMBER, unassigned), `linkLead` (referred_by RIDA, chat assigned RIDA), `mainDirect` (plain "Hello" on ORG_NUMBER, unassigned), `poojaFriend` (plain "Hello" on Pooja's line, assigned POOJA, no human reply), `imported` (contact + empty chat), `notCustomer` (wrote, then `not_a_customer_at`), `colleague` (wrote from RIDA's `whatsapp_number`), `ownerOnly` (wrote "Hello" on ORG_NUMBER, owns a unit), `ownerFromBayut` (owns a unit, came by a Bayut link to a unit whose agent is ATIF, so the trigger books them to ATIF). Tests:
  - `"admin sees only real customers"` — `rows` contactIds = {bayutLead, adLead, campaignLead, linkLead, mainDirect, ownerFromBayut}; `counts` = `{bayut:2, ad:1, campaign:1, staff_link:1, direct:1, dubizzle:0, property_finder:0, all:6}`; `toConfirm` 1 (poojaFriend); `nobodys` 3 (adLead, campaignLead, mainDirect).
  - `"a staff member sees their own book and their chats, nobody else's"` — POOJA rows = {bayutLead}, POOJA counts `all` 1; RIDA rows = {linkLead}; ATIF rows = {ownerFromBayut}; none of them ever sees adLead; POOJA `nobodys` is null.
  - `"a chat on a staff member's own number waits to be confirmed"` — POOJA `filter:"to_confirm"` → [poojaFriend], `toConfirm` 1; after `confirmCustomer(org, poojaFriend, POOJA)` → returns 1, she is in `rows` under `direct`, `toConfirm` 0.
  - `"a chat on the business's main number counts at once"` — mainDirect in admin rows without confirming.
  - `"a staff member cannot confirm someone else's chat"` — `confirmCustomer(org, poojaFriend, RIDA)` → 0, still to confirm.
  - `"the list pages and says how many there are"` — 3 extra direct customers; `limit:2` → 2 rows, `total` 9; `offset:8` → 1 row.
  - `"search finds a local 05 number"` — `search: "05" + <local digits of mainDirect>` → [mainDirect].
  - `"the chip and the inbox agree"` — for every admin row, `row.source.kind` equals the inbox `source.kind` of `row.conversationId`.
- [ ] **Step 2: Run to verify it fails** — `cd apps/api && node --import tsx --test --test-concurrency=1 test/the-customers-tab-is-only-customers.test.mjs` → FAIL (`listCustomers is not a function`).
- [ ] **Step 3: Implement `customers.ts`** — one query with a CTE for the viewer's people + their origin chat; a second, cheap, for `counts`/`toConfirm`/`nobodys` over the same CTE (no repeated rules: build the CTE once as a string).
- [ ] **Step 4: Run to verify it passes**; then measure: seed 3,000 contacts in the test org (a loop in the test's `before` behind `process.env.MEASURE`), `explain analyze` the admin and a staff call → each under ~200 ms; note the numbers in the commit body. Add an index in 117 only if needed (then re-apply 117).
- [ ] **Step 5: Commit** `feat(customers): the Customers list is real outside customers, by where they came from`.

### Task 4: API — `GET /:slug/customers`, confirm, not a customer

**Files:**
- Modify: `apps/api/src/routes/contacts.ts`
- Test: `apps/api/test/the-customers-route-is-the-viewers-own.test.mjs` (route-level, the mock/source style used by `a-bare-id-route-restricts-itself.test.mjs`)

**Interfaces:**
- Consumes: `listCustomers`, `confirmCustomer`, existing `markNotACustomer(contactId, reason, by)`, the file's `ownedBy(c)` (staff → their employeeId, admin → null).
- Produces:
  - `GET /:slug/customers?filter=<CustomerFilter>&q=<text>&offset=<n>` → `200 CustomerList`. Unknown `filter` → `400 { error: "Unknown filter" }`. `filter=nobodys` from staff → `400`.
  - `POST /:slug/customers/:contactId/confirm` → `200 { confirmed: n }`; `n === 0` → `404 { error: "Not found" }`.
  - `POST /:slug/customers/:contactId/not-a-customer` → staff only for a person in their set (check with `listCustomers`'s visibility rule via a small `customerVisibleTo(org, contactId, viewer): Promise<boolean>` exported from `customers.ts`), then `markNotACustomer(contactId, "marked", <actor name>)` → `200 { ok: true }`; not visible → `404`.
  - `GET /:slug/contacts` unchanged (pickers use it).

- [ ] **Step 1: Write the failing tests** — the routes exist with those paths; viewer is `ownedBy(c)`, never a query parameter; `filter` is validated against the list; a staff `nobodys` is refused; not-a-customer checks visibility before `markNotACustomer`.
- [ ] **Step 2: Run to verify it fails** — `cd apps/api && node --import tsx --test test/the-customers-route-is-the-viewers-own.test.mjs` → FAIL.
- [ ] **Step 3: Implement** the three routes in `contacts.ts`.
- [ ] **Step 4: Run to verify** — PASS; whole API suite `cd apps/api && npm test -- --test-concurrency=1` with the two env vars → all pass except the known Windows-only `mirror.sh is itself executable`.
- [ ] **Step 5: Commit** `feat(customers): a Customers route that only ever shows the viewer's own`.

### Task 5: The Customers page

**Files:**
- Modify: `apps/web/app/deck/customers/page.tsx`, `apps/web/app/deck/customers/customers.css`
- Create: `apps/web/app/deck/customers/customer-list.tsx` (chips, To confirm strip, rows, paging), `apps/web/lib/customers.ts` (fetch helpers + `cameFromLine`)
- Test: `apps/web/test/the-customers-tab-is-only-customers.test.mjs`

**Interfaces:**
- Consumes: `GET/POST` routes of Task 4; `CUSTOMER_CHIPS`, `chipFor`, `sourceLabel` (Task 2); `CustomerList` shape (Task 3).
- Produces: `cameFromLine(source: ConversationSource, unitRef: string | null, firstWroteAt: string): string` → `Came from Bayut · SFS-1023 · 3 Dec` (Dubai date, `d MMM`; `· <ref>` only when given; for `staff_link` → `Came from Rida's link · 3 Dec`; for direct kinds → `Came from WhatsApp · 3 Dec` using `sourceLabel`).

Screen (spec §1e):
- Top: chips with counts (`All 6 · Bayut 2 · …`), 0 hidden; admin also `Nobody's yet N` when N > 0. Search box (name or number).
- Staff with `toConfirm > 0`: strip `3 chats on your number to confirm · Review` → that list, each row with **Customer** and **Not a customer** buttons (POST, then refetch; failure shows the reason inline and keeps the row).
- Row: name (or number), source chip (`sourceTag`, or the label), last message time, tags (read-only in piece 1), next follow-up if any. Nothing else.
- Footer: `Showing 100 of 412 · Show more` (appends the next page; hidden when all shown).
- Detail panel: keep today's contact details, chats (open in Inbox), follow-ups; add `cameFromLine` and the unit (link to its card on the Workflow board, using the board's existing unit link); tags read-only. Lead-score history and memory/erase move under a **More** fold rendered for admins only. CSV export button admin-only.
- Loading/error: house error with Try again; a failed refresh keeps the list with `Couldn't refresh · <time>`.
- Phone: one pane at a time, as Staff work.

- [ ] **Step 1: Write the failing tests** — `cameFromLine` cases above (fixed date `2026-12-03T08:00:00Z` → `3 Dec`); the page fetches `/customers` (not `/contacts`); the chip labels come from `CUSTOMER_CHIPS`; `Nobody's yet` and CSV export and the More fold sit behind the admin check; `Showing ` + ` of ` + `Show more` present; the To confirm strip calls `/confirm` and `/not-a-customer`.
- [ ] **Step 2: Run to verify it fails** — `cd apps/web && npm test` → the new file FAILs.
- [ ] **Step 3: Implement** the page, list component and helpers in the existing Customers styles (`customers.css`, cream theme).
- [ ] **Step 4: Verify** — web suite PASS; `npx tsc -p apps/web --noEmit` clean; `npm run build -w apps/web` OK. Then check on the practice copy (preview, never live data): admin and a staff login, laptop and phone width — chips/counts, To confirm → Customer moves the row, Show more, detail Came-from line, More fold hidden for staff. Screenshots saved to the scratchpad for the report.
- [ ] **Step 5: Commit** `feat(customers): the Customers tab — where each customer came from, chips, To confirm, paging`.

### Task 6: Whole-piece check and hand-off for deploy

- [ ] **Step 1:** Fresh whole-branch review (most capable model) with this plan's Review Focus and the Rulings list.
- [ ] **Step 2:** Fix Critical/Important findings test-first; full API (`--test-concurrency=1`, env vars) and web suites green; `tsc` ×3 clean; `next build` OK.
- [ ] **Step 3:** Write the deploy notes in the shared notes folder: backup → apply 117 by hand (it waits ≤5 s for the lock; re-run if it times out) → `deploy.sh` → checks PASS, 0 log errors → read-only spot checks: SFS org number id = Atif's line id (Ruling 4); count of SFS conversations with `first_inbound_at` vs with an inbound message (must be equal); SFS customer counts per chip (admin). Then stop for the owner's "Deploy it".
