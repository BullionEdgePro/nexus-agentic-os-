# SFS staff CRM, piece 2 — Needs attention for staff Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A staff member's Needs attention lists, live, only what they must act on today about their own customers and units, most urgent first, each with one button to the place to act. A count next to Needs attention in their sidebar comes from the same list.

**Architecture:**
- **Database (`packages/db/src/attention.ts`):** one function, `listAttention`, computes the six kinds of item for one staff member in one business. It reuses piece 1's "who is this viewer's customer" query (`PEOPLE` in `customers.ts`, exported for this) so the two screens never disagree.
- **API:** a new staff-only route `GET /api/organizations/:slug/attention` returns the list.
- **Web:**
  - The Needs attention page shows the new list to staff. The admin view is untouched.
  - A small badge in the sidebar polls the same route.
  - The Customers page learns `?contact=<id>` so "Open person" lands on the profile.

**Tech Stack:** Next.js 14 (apps/web), Hono (apps/api), Postgres with row-level security (packages/db), @nexus/shared types, node:test.

**Spec:** `docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md` §2, plus §0 goals/anti-goals, §1d (whose customer), §3d (clients, tags) and §6 (checks).

## Global Constraints

- Admin Needs attention is unchanged. It keeps using `operator_findings`, `GET /api/operators` and every admin control on `apps/web/app/deck/operators/page.tsx`.
- "Computed live when the page opens (not from the 10-minute sweep), so it is never stale; the sidebar count is the same query's count."
- Not shown to staff: system, WhatsApp health, knowledge, wording-review and agent findings. Also not shown: colleagues, people marked "Not a customer", and people who never wrote.
- "Each item has one button that goes straight to the place to act: Reply (opens the chat), Open follow-up, Open booking, Open unit, Open person. Plus the existing 'snooze' where it exists today."
- Failed loads and refreshes:
  - A failed load shows the house error (`LoadFailed` with Try again).
  - A failed refresh keeps the list under a dated line, "Couldn't refresh — showing what loaded at HH:MM" (the Staff work rule).
- Times and days are Dubai's (`Asia/Dubai`), never the browser's or the server's.
- Keep each Needs attention query under ~200 ms for SFS's ~2,600 contacts.
- No schema change in this piece. Migration 118 stays unused.
- Copy: plain words, no jargon. Compact rows. On a phone, one pane at a time and no sideways scroll at 375 px.
- Line endings: keep each file's existing CRLF/LF style.
- Each commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Test DB: `AUDIT_TEST_OWNER_URL=postgres://nexus:nexus@localhost:55441/nexus`, `AUDIT_TEST_APP_URL=postgres://nexus_app:app@localhost:55441/nexus` (container nexus-cdt-pg, migrations through 117 applied).
- Full API suite: `node --import tsx --experimental-test-module-mocks --test --test-concurrency=1 test/*.test.mjs` from `apps/api`.
- Web suite: `node test/run.mjs` from `apps/web`.

## Rulings made while planning (spec silent or tight)

- **"New" means it first wrote in the last 14 days.**
  - Why: without a bound, every old chat the AI handled alone, and no person ever touched, would sit in item 1 forever.
  - What happens to older ones: an older unanswered chat still shows under item 2 when the customer wrote last.
  - Cost if wrong: an old never-answered customer shows as "waiting" rather than "new".
- **Item 2 keeps today's rule.**
  - The rule: the customer's message is the last one, at least 2 hours old (`WAITING_WARN_HOURS`), chat open or pending, not snoozed, not stored as an `inbound_pitch`.
  - Items 1 and 2 never list the same chat: item 1 wins.
- **Which chats are "theirs" for items 1–2:** they are its assignee or a collaborator, or the chat has no assignee and the person is in their book (`owner_employee_id`). This is §1d's rule applied per chat, so a colleague's chat with the same person never appears.
- **Snooze:** items 1–2 offer "Snooze 1 hour" and "Snooze until tomorrow 9:00" through the existing conversation snooze (`POST /api/conversations/:id/snooze`). The chat's snooze already ends when the customer writes again. Items 3–6 have no snooze today, so they get none.
- **"Open follow-up" and "Open booking"** go to `/deck/tasks` and `/deck/bookings`. Neither page has a link to one item today.
  - Cost: one more tap to find it.
  - Adding those links is left for later.
- **Item 6 for a client (an owner who is not a customer):** the button is "Open chat" to their tagged chat, until piece 3's Clients tab exists.
- **Bayut problem:** on a portal the unit is wanted on, either:
  - `remote_state = 'refused'`, or
  - `'live'` with a `remote_message` (Bayut refused the last change).
  - `failed` is a connection fault the sync retries, so it is left out.
  - Units with `closed_at` set are left out.
- **Permit:** `permit_expires_on` on or before today + 14 days (Dubai), already past included, unit not closed. There is no Form A expiry column, so Form A is not checked.
- **Viewing:** a `confirmed` booking assigned to them that has not ended yet and starts before the end of tomorrow (Dubai).
- **Follow-up:** an `open` task assigned to them with `due_at` before the end of today (Dubai).
- **Order:** by kind (new customer, waiting, follow-up, viewing, unit, tagged), then by `at` ascending. Within each kind that is the longest wait, the oldest due, the soonest viewing, the earliest expiry or refusal, and the oldest last message.
- **The list is capped at 200 items.** `total` says how many there are, and the page says "Showing 200 of N".
- **Admins calling the staff route get 403.** Admins keep their own view.

## Review Focus

1. **Privacy:** a colleague's chat with the same person must never appear for another staff member.
   - Test: Task 1, `a colleague's chat with your customer is not yours`.
2. **Shared number:** a chat routed from the shared number to SFS appears for SFS staff and nowhere else.
   - Test: Task 1, `a chat routed to this business counts here, not under the number's owner`.
3. **Dubai day edges:**
   - A task due 23:30 Dubai tonight counts. One due 00:30 Dubai tomorrow does not.
   - A viewing at 23:00 Dubai tomorrow counts. One the day after does not.
   - Tests: Task 2, `today and tomorrow are Dubai's`.
4. **Snoozed chats:** a snoozed chat stays out until the customer writes again.
   - Test: Task 1, `a snoozed chat waits until the customer writes again`.
5. **Names:** a person with no name and no number (email or Instagram) is labelled from their address, never "null".
   - Test: Task 1, `a person without a name or number is named by their address`.

---

## File Structure

- `packages/shared/src/types.ts`: add `AttentionKind`, `AttentionItem` and `AttentionList`, next to the Customers types.
- `packages/db/src/customers.ts`: export the existing `PEOPLE` CTE as `VIEWER_PEOPLE_SQL`, with no change to its text.
- `packages/db/src/attention.ts` (new): `listAttention`.
- `packages/db/src/index.ts`: add `export * from "./attention.js";`.
- `apps/api/src/routes/attention.ts` (new) and `apps/api/src/index.ts`: add the route and mount it.
- `apps/web/lib/attention.ts` (new): pure helpers for the button and the line.
- `apps/web/lib/api.ts`: add `getAttention`.
- `apps/web/app/deck/operators/staff-attention.tsx` (new), `staff-attention.css` (new), and `page.tsx`: the staff branch.
- `apps/web/app/attention-badge.tsx` (new) and `apps/web/app/console-shell.tsx`: the sidebar count.
- `apps/web/app/deck/customers/page.tsx`: `?contact=`.
- Tests:
  - `apps/api/test/needs-attention-is-the-staff-members-own.test.mjs` (DB and route).
  - `apps/web/test/needs-attention-for-staff.test.mjs`.
- Practice copy (outside the repo): `C:\CLAUDE CODE\bacora\.claude\nexus-mock\customers-mock.mjs` gets made-up attention items.

---

### Task 1: The list's first two kinds: new customers and customers waiting

**Files:**
- Modify: `packages/shared/src/types.ts` (after `CustomersPage`)
- Modify: `packages/db/src/customers.ts:52` (`const PEOPLE` becomes `export const VIEWER_PEOPLE_SQL`; update its one use)
- Create: `packages/db/src/attention.ts`
- Modify: `packages/db/src/index.ts`
- Test: `apps/api/test/needs-attention-is-the-staff-members-own.test.mjs`

**Interfaces:**
- Produces, in @nexus/shared:
  ```ts
  export type AttentionKind = "new_customer" | "waiting" | "follow_up" | "viewing" | "unit" | "tagged";
  export interface AttentionItem {
    kind: AttentionKind;
    /** What the button opens: conversation id (new_customer, waiting), task id, booking id, unit id, or contact id (tagged). */
    id: string;
    /** The chat for Reply, Snooze and a client's "Open chat"; null for follow-ups without one, viewings without one, units. */
    conversationId: string | null;
    /** Person label, task title, or unit reference. */
    name: string;
    /** Where the person came from (new_customer, waiting, tagged customer); null otherwise. */
    chip: CustomerChip | null;
    /** unit: "refused" | "permit"; null for every other kind. */
    problem: "refused" | "permit" | null;
    /** Bayut's reason (refused), the tag(s) (tagged), the booking subject (viewing); else null. */
    reason: string | null;
    /** ISO time the item is ordered and worded by (see Rulings → Order). */
    at: string;
    /** tagged only: the person is a client (owns a unit), not a customer. */
    isClient: boolean;
  }
  export interface AttentionList { items: AttentionItem[]; total: number; checkedAt: string }
  ```
- Produces, in @nexus/db: `listAttention(organizationId: string, viewer: string): Promise<AttentionList>`. Run it inside `withTenant(organizationId, …)`. `viewer` is the employee id.

- [ ] **Step 1: Write the failing tests.**
  - Copy the fixture pattern of `a-customer-says-where-they-came-from.test.mjs`: its own org ids, `newChat`, `say`, a table-by-table cleanup across both orgs, `withTenant`.
  - Give the fixtures their own id prefix, `98989898-…`.
  - Fixtures: employees ME and COLLEAGUE in ORG, and a second business OTHER_ORG. Each chat gets `first_inbound_at` from the 117 trigger when `say` inserts the inbound message.
  - Tests (each calls `lib.withTenant(ORG, () => lib.listAttention(ORG, ME))`):
    - `a new customer nobody has answered is first, with where they came from`
      - Chat assigned to ME. The customer wrote "Hi, I saw it on bayut.com" 30 minutes ago. The AI replied (`sender = 'ai_agent'`, outbound).
      - Expect one item: `kind 'new_customer'`, `id` = chat id, `conversationId` = chat id, `chip 'bayut'`, `at` = the inbound time.
    - `a person's reply ends "new"`
      - Same as above, then ME replies (`sender 'human_agent'`).
      - Expect no `new_customer` item.
    - `a customer who wrote last and waited 2 hours is waiting on you`
      - ME replied 5 h ago, the customer wrote 3 h ago.
      - Expect `kind 'waiting'`, `at` = the customer's message time.
      - The same at 1 h ago: expect nothing.
    - `an old chat nobody answered is waiting, not new`
      - First inbound 20 days ago, customer last, no person reply.
      - Expect `kind 'waiting'`, and no `new_customer` for it.
    - `a colleague's chat with your customer is not yours`
      - The contact's `owner_employee_id` = ME. Their chat is assigned to COLLEAGUE, and the customer is waiting.
      - Expect nothing for ME.
      - Then make ME a collaborator on it (`collaborator_ids`): expect the item.
    - `an unassigned chat of a person in your book is yours`
      - Expect the item.
    - `a chat routed to this business counts here, not under the number's owner`
      - The chat's `organization_id` = OTHER_ORG and `routed_organization_id` = ORG, assigned to ME.
      - Expect the item for ME in ORG.
      - Expect `listAttention(OTHER_ORG, ME)` (in OTHER_ORG's tenant) to have none.
    - `colleagues, "not a customer" and people waiting to be confirmed are left out`
      - Three waiting chats assigned to ME:
        - one whose `wa_id` is COLLEAGUE's `whatsapp_number`;
        - one with `contacts.not_a_customer_at` set;
        - one on ME's own line (`phone_number_id` = ME's `whatsapp_phone_number_id`), direct, unconfirmed.
      - Expect no items.
    - `a snoozed chat waits until the customer writes again`
      - Set `snoozed_until` to now + 1 day and `snoozed_at` to now − 1 min: expect nothing.
      - Then `say` a new inbound message: expect the item.
    - `a chat stored as a sales pitch is left out`
      - Insert `lead_assessments (conversation_id, category = 'inbound_pitch', …)` with the columns that table requires.
      - Expect nothing.
    - `a closed chat is left out`
      - `status = 'closed'`: expect nothing.
    - `a person without a name or number is named by their address`
      - Contact with `display_name` null, `wa_id` null, `external_id 'buyer@example.com'`, channel email.
      - Expect `name 'buyer@example.com'`.

- [ ] **Step 2: Run them and watch them fail.**
  - Run: `cd apps/api && node --import tsx --experimental-test-module-mocks --test --test-concurrency=1 test/needs-attention-is-the-staff-members-own.test.mjs`
  - Expected: FAIL, `lib.listAttention is not a function`.

- [ ] **Step 3: Implement `listAttention` for kinds `new_customer` and `waiting`** in `packages/db/src/attention.ts`.
  - The query:
    - Start from `VIEWER_PEOPLE_SQL` with params `[organizationId, viewer, null, null, null]`, keeping `is_customer` rows.
    - Join each person's chats where:
      - `coalesce(routed_organization_id, organization_id) = $1`;
      - `status in ('open', 'pending')`;
      - `${NOT_SNOOZED_SQL}`;
      - there is no `inbound_pitch` assessment;
      - and the chat is theirs: `employee_id = $2` or `$2 = any(collaborator_ids)`, or `employee_id is null` and the contact's `owner_employee_id = $2`.
    - Use the same "last message" lateral and tiebreak as `unansweredConversations` in `apps/api/src/services/operators.ts`.
  - Classifying each chat:
    - `new_customer`: `first_inbound_at > now() - interval '14 days'` and no `human_agent` message. `at = first_inbound_at`.
    - Otherwise `waiting`: the last sender is `'contact'` and it is older than 2 hours. `at` = that message's time.
  - Fields:
    - `name` follows `customerLabel` in operators.ts: display name, else `+wa_id`, else `external_id`, else `"A customer"`.
    - `chip` = the person's chip from `VIEWER_PEOPLE_SQL`.
  - Sort with a `KIND_ORDER` array matching the Interfaces block, then by `at`.
  - Return `{ items: sorted.slice(0, 200), total, checkedAt: new Date().toISOString() }`.
  - Move `NOT_SNOOZED_SQL` only if it is not already exported from `conversations.ts`. It is exported, so import it.

- [ ] **Step 4: Run the tests and see them pass.** Same command. Expected: all pass. Then run piece 1's `a-customer-says-where-they-came-from.test.mjs` and `the-customers-route-is-the-viewers-own.test.mjs`: they still pass, which shows the rename left the Customers query unchanged.

- [ ] **Step 5: Commit.** Message: `feat(attention): a staff member's new and waiting customers, computed live`.

### Task 2: Follow-ups due and viewings soon

**Files:**
- Modify: `packages/db/src/attention.ts`
- Test: `apps/api/test/needs-attention-is-the-staff-members-own.test.mjs`

**Interfaces:**
- Consumes `listAttention` and `AttentionItem` from Task 1.
- Adds kinds `follow_up` (`id` = task id, `name` = task title, `at` = `due_at`, `conversationId` = task's or null) and `viewing` (`id` = booking id, `name` = the contact's label, `reason` = `subject`, `at` = `starts_at`, `conversationId` = booking's or null).

- [ ] **Step 1: Write the failing tests.**
  - `your follow-ups due today or late are listed, a colleague's are not`
    - Open tasks: ME due 2 days ago, ME due later today, ME due in 3 days, COLLEAGUE due yesterday, ME done yesterday.
    - Expect two `follow_up` items, the late one first.
  - `today and tomorrow are Dubai's`
    - Compute the times from the current Dubai date, in the test, with `Intl.DateTimeFormat` and `timeZone: "Asia/Dubai"`.
    - Follow-ups, ME, open:
      - due at 23:30 Dubai today is included;
      - due at 00:30 Dubai tomorrow is not.
    - Viewings, ME, confirmed:
      - starting 23:00 Dubai tomorrow is included;
      - starting 09:00 Dubai the day after tomorrow is not.
  - `a viewing that has ended, was cancelled or is a colleague's is not listed`
    - Expect none of those three.
  - `viewings come after follow-ups, soonest first`
    - Two viewings, today and tomorrow, plus one late follow-up.
    - Expect the order `follow_up`, `viewing` (today), `viewing` (tomorrow).

- [ ] **Step 2: Run and watch them fail.** Same command. Expected: FAIL (no `follow_up` or `viewing` items).

- [ ] **Step 3: Add the two queries.**
  - The day's end comes from `(date_trunc('day', now() at time zone 'Asia/Dubai') + interval 'N day') at time zone 'Asia/Dubai'`:
    - N = 1 for follow-ups (`due_at <` it);
    - N = 2 for viewings (`starts_at <` it and `ends_at > now()`).
  - Filters: `tasks.employee_id = $2 and status = 'open' and due_at is not null`, and `bookings.employee_id = $2 and status = 'confirmed'`.
  - Both also need `organization_id = $1`.

- [ ] **Step 4: Run and see them pass.** Same command. Expected: all Task 1 and Task 2 tests pass.

- [ ] **Step 5: Commit.** Message: `feat(attention): follow-ups due today and viewings today or tomorrow, by Dubai's day`.

### Task 3: Unit problems and tagged people

**Files:**
- Modify: `packages/db/src/attention.ts`
- Test: `apps/api/test/needs-attention-is-the-staff-members-own.test.mjs`

**Interfaces:**
- Adds kinds:
  - `unit`: `id` = unit id, `name` = `reference`, `problem`, `reason` = Bayut's `remote_message` for refused, and `at`. For refused, `at` = `synced_at`, falling back to `changed_at`. For permit, `at` = `permit_expires_on` at 00:00 Dubai, as ISO.
  - `tagged`: `id` = contact id, `conversationId` = the most recent chat in this business carrying the tag, `reason` = the matching tag names joined with " · " in the order Urgent, To do, `at` = that chat's `last_message_at`, `isClient`.

- [ ] **Step 1: Write the failing tests.** The fixtures insert `property_units` rows with the columns 107 requires, and `unit_portals` rows.
  - `a unit Bayut refused shows Bayut's reason`
    - ME's unit, `bayut` wanted, `remote_state 'refused'`, `remote_message 'Permit number does not match'`.
    - Expect `{ kind: 'unit', problem: 'refused', reason: 'Permit number does not match' }`.
  - `a live unit whose last change Bayut refused is listed`
    - `remote_state 'live'` with a message.
  - `a failed send, an unwanted portal, a colleague's unit and a closed unit are not listed`
  - `a permit ending within 14 days or already ended is listed; one ending in 20 days is not`
  - `a customer of yours tagged Urgent or To do is listed until the tag goes`
    - Tag 'urgent' in lower case still counts. 'Hot' alone does not.
    - Expect `reason 'Urgent'`, `isClient false`, `chip` set.
    - Remove the tag: expect none.
  - `an owner of a unit you are agent on, tagged To do, is a client item`
    - The owner has no customer chat origin: a direct chat on the main number that a person answered, and they own ME's unit.
    - Expect `isClient true` and `conversationId` = the tagged chat.
  - `a colleague's customer tagged Urgent is not yours`
  - `the full order is new, waiting, follow-up, viewing, unit, tagged`
    - One of each; assert the `kind` sequence.

- [ ] **Step 2: Run and watch them fail.** Same command. Expected: FAIL.

- [ ] **Step 3: Add the two queries.**
  - Units:
    - `property_units u` where `u.organization_id = $1 and u.agent_employee_id = $2 and u.closed_at is null`;
    - refused comes from `unit_portals` with `wanted and (remote_state = 'refused' or (remote_state = 'live' and remote_message is not null))`, at most one item per unit (prefer `bayut`);
    - permit: `permit_expires_on <= (now() at time zone 'Asia/Dubai')::date + 14`;
    - a unit can have both problems, giving two items.
  - Tagged:
    - The people are this viewer's `is_customer` people (`VIEWER_PEOPLE_SQL`) plus clients.
    - Clients are contacts that are `owner_contact_id` of a unit in this business where either `agent_employee_id = $2` or the contact's `owner_employee_id = $2`.
    - A person counts when any of their chats in this business has a tag equal, ignoring case, to `urgent` or `to do`.
    - `isClient` = not a customer for this viewer but a client.

- [ ] **Step 4: Run and see them pass.**
  - Same command. Expected: all pass.
  - Then time it: run `explain analyze` on each of the four queries in the test DB, with SFS's sizes simulated by inserting 2,600 contacts and chats in a `before` hook of a separate test, `listAttention is fast enough`, which asserts that the whole call takes under 500 ms on the laptop test DB.
  - Record the measured time in the ledger.

- [ ] **Step 5: Commit.** Message: `feat(attention): unit problems and people tagged Urgent or To do`.

### Task 4: The route

**Files:**
- Create: `apps/api/src/routes/attention.ts`
- Modify: `apps/api/src/index.ts` (mount next to `contactsRoute`: `app.route("/api/organizations", attentionRoute);`)
- Test: `apps/api/test/needs-attention-is-the-staff-members-own.test.mjs` (route section). Follow how `the-customers-route-is-the-viewers-own.test.mjs` exercises `contactsRoute` with a fake scope.

**Interfaces:**
- Consumes `listAttention` (Tasks 1–3).
- Produces `GET /api/organizations/:slug/attention` → `200 AttentionList` for an employee of that business. An operator gets `403 { error: "Needs attention for staff is a staff member's own list." }`. An unknown slug gets `404 { error: "Organization not found" }`.

- [ ] **Step 1: Write the failing tests.**
  - `the route lists the signed-in staff member's own items`: employee scope ME gets ME's items, and COLLEAGUE gets theirs.
  - `an admin is sent to the admin view`: 403.
  - `the route answers no-store`: header `cache-control: no-store`.
- [ ] **Step 2: Run and watch them fail.** Expected: 404, because the route is not mounted.
- [ ] **Step 3: Implement.**
  - The viewer is `scope.employeeId` from the session, never a request parameter.
  - Tenancy comes from the existing `/api/organizations/:slug/*` middleware (`requireTenantScope`, `tenantContext`).
  - Do not call `withTenant` again in the handler if `tenantContext` already opened it. Check how `contactsRoute`'s `/:slug/customers` calls `listCustomers` and do the same.
- [ ] **Step 4: Run and see them pass.**
  - Then run the full API suite.
  - Expected: the only failures are the 9 that also fail on base 52bad81, listed in `sfs-crm-piece-1-report.md`.
  - Also expected to pass: the route-usage audit test, which checks every web `request()` path has a route.
- [ ] **Step 5: Commit.** Message: `feat(attention): staff-only route for a staff member's own list`.

### Task 5: Web helpers: the button and the line

**Files:**
- Create: `apps/web/lib/attention.ts`
- Modify: `apps/web/lib/api.ts` (add `export function getAttention(orgSlug: BusinessSlug): Promise<AttentionList>`, requesting `` `/api/organizations/${orgSlug}/attention?` ``. The path ends in `?` for the route-usage audit, as in piece 1.)
- Test: `apps/web/test/needs-attention-for-staff.test.mjs`

**Interfaces:**
- `attentionAction(item: AttentionItem): { label: string; href: string }`
- `attentionLine(item: AttentionItem, now?: Date): { text: string; late: boolean }`

- [ ] **Step 1: Write the failing tests** with exact values. Take `NOW = new Date("2026-12-07T10:00:00Z")`, which is 14:00 in Dubai.
  - Actions:
    - `new_customer` → `{ label: "Reply", href: "/inbox?conversation=c1" }`, and the same for `waiting`.
    - `follow_up` → `{ "Open follow-up", "/deck/tasks" }`.
    - `viewing` → `{ "Open booking", "/deck/bookings" }`.
    - `unit` (id u1) → `{ "Open unit", "/deck/workflow?card=u1" }`.
    - `tagged` customer (id p1) → `{ "Open person", "/deck/customers?contact=p1" }`.
    - `tagged` client (conversationId c9) → `{ "Open chat", "/inbox?conversation=c9" }`.
    - Ids are URI-encoded.
  - Lines:
    - `new_customer`, at 3 h before NOW → `"New customer · waiting 3h"`, late false.
      - at 26 h before NOW → `"New customer · waiting 1d"`, late true (24 h or more is late).
    - `waiting`, at 5 h before NOW → `"Waiting on you · 5h"`, late false.
      - at 30 h before NOW → `"Waiting on you · 1d"`, late true (24 h or more is late, today's `WAITING_URGENT_HOURS`).
    - `follow_up`:
      - at 2 days before NOW → `"Follow-up overdue 2d"`, late true;
      - at `2026-12-07T13:00:00Z` → `"Follow-up due 17:00"`, late false.
    - `viewing`:
      - at `2026-12-07T11:30:00Z` → `"Viewing today 15:30"`;
      - at `2026-12-08T07:00:00Z` → `"Viewing tomorrow 11:00"`.
    - `unit`:
      - refused, reason "Permit number does not match" → `"Bayut refused it: Permit number does not match"`, late true;
      - refused with no reason → `"Bayut refused it: no reason given"`;
      - permit, at `2026-12-15T20:00:00Z` → `"Permit ends 16 Dec"`, late false;
      - permit, at a past date → `"Permit ended 2 Dec"`, late true.
    - `tagged`, reason "Urgent · To do" → `"Tagged Urgent · To do"`, late false.
    - Durations: under 60 minutes uses "m", under 24 hours uses "h", otherwise whole days "d" (rounded down).
  - Source check: `api.ts` exports `getAttention(` and requests `/attention?`.

- [ ] **Step 2: Run and watch them fail.**
  - Run: `cd apps/web && node test/run.mjs test/needs-attention-for-staff.test.mjs`. If the runner takes no file argument, run the whole suite.
  - Expected: FAIL, module not found.
- [ ] **Step 3: Implement both helpers.**
  - Use `Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", … })` for clock and date.
  - "today" and "tomorrow" compare Dubai dates.
- [ ] **Step 4: Run and see them pass.** Same command. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(attention): the button and the line for each item`.

### Task 6: The staff page, snooze, and "Open person"

**Files:**
- Create: `apps/web/app/deck/operators/staff-attention.tsx`, `apps/web/app/deck/operators/staff-attention.css`
- Modify: `apps/web/app/deck/operators/page.tsx`. Read `isOperator` from `usePageBusiness`, as the Customers page does. For staff, render `<StaffAttention business={business} />` under the same `PageHead` title "Needs attention" with staff wording in `about`. Leave the admin tree untouched.
- Modify: `apps/web/app/deck/customers/page.tsx` (`?contact=<id>`)
- Test: `apps/web/test/needs-attention-for-staff.test.mjs`

**Interfaces:**
- Consumes `getAttention`, `attentionAction`, `attentionLine`, the existing `snoozeConversation(conversationId, until)`, `CUSTOMER_CHIPS` and `sourceLabel` from `@/lib/chat-source`, and `PageLoading` and `LoadFailed`.

- [ ] **Step 1: Write the failing source tests.**
  - `staff see their own list; the admin view is unchanged`
    - `page.tsx` renders `StaffAttention` only when `!isOperator`.
    - The admin markers are still present: `getNotReported(`, `dismissFinding(`, `describeSweep(`.
  - `the staff list is live and has one button per item`
    - `staff-attention.tsx` calls `getAttention(` and `attentionAction(`.
    - It renders the action as a single `<a className="kit-btn"`.
    - It does not call `getFindings(`.
  - `a failed load shows the error alone; a failed refresh keeps the list with the time`
    - `LoadFailed` is used, with the same `loadedKey !== key` guard as `customer-list.tsx`.
    - The text `Couldn't refresh — showing what loaded` is present.
  - `the list re-reads every two minutes and after a snooze`
    - `setInterval(` with `120_000`.
    - `snoozeConversation(` followed by a reload.
  - `snooze is offered only on chats`: snooze buttons render only for kinds `new_customer` and `waiting`.
  - `an empty list says so with the time it was checked`
    - The text `Nothing needs you right now`, followed by the checked-at time.
  - `Customers opens a person from ?contact=`
    - The Customers page reads `contact` from `useSearchParams` and opens that profile through `getContact(`.
- [ ] **Step 2: Run and watch them fail.** Web suite. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - Each row shows:
    - the name;
    - the source chip when `chip` is set (classes `cu-src cu-src-<chip>`, reusing the Customers CSS);
    - the line (class `.late` when late);
    - the one button;
    - for chats, a quiet "Snooze ▾" with "1 hour" and "Tomorrow 9:00". The second is computed in Dubai and must be at least 5 minutes ahead, per `snoozeWindowError`.
  - A snooze failure shows under that row only.
  - When `total > items.length`, show "Showing 200 of N".
  - On phones: one column, the button under the line, no sideways scroll at 375 px.
  - Customers `?contact=`:
    - Once `ready`, call `getContact(business, id)` and show the profile.
    - The profile header reads the person from the contact detail when no list row is selected.
    - A failure shows the page's existing error line "That customer could not be opened."
- [ ] **Step 4: Run and see them pass.**
  - Web suite; expected: all pass.
  - Run `tsc` for web.
  - Then update older tests that pinned the old staff findings view, if any fail. Each change needs a `Ruling:` in the ledger.
- [ ] **Step 5: Commit.** Message: `feat(attention): staff Needs attention shows their own list, live, with one button each`.

### Task 7: The sidebar count

**Files:**
- Create: `apps/web/app/attention-badge.tsx`
- Modify: `apps/web/app/console-shell.tsx`, where the rail renders `TeamChatBadge` for `/deck/team-chat`. Render `<AttentionBadge slug={…} />` beside `/deck/operators` when `role === "employee"`. Pass the staff member's `organizationSlug` the way `CommandPalette` gets `mySlug`.
- Test: `apps/web/test/needs-attention-for-staff.test.mjs`

**Interfaces:**
- `AttentionBadge({ slug }: { slug: string | null })`.
  - It calls `getAttention(slug)` on mount and every 120 s.
  - It shows `total` when above 0.
  - It shows nothing while loading and nothing on failure. A dark badge is never shown as if it were a real 0. On failure it keeps the last good number with a `title` saying "Could not check — showing the last count".

- [ ] **Step 1: Write the failing source tests.**
  - `the sidebar count is the same list's count`
    - The badge calls `getAttention(` and renders `total`.
    - `console-shell.tsx` renders `AttentionBadge` only for `role === "employee"` beside `/deck/operators`.
  - `a failed check keeps the last count and says so`: the `title` text is present.
- [ ] **Step 2: Run and watch them fail.** Web suite. Expected: FAIL.
- [ ] **Step 3: Implement**, copying `TeamChatBadge`'s look.
- [ ] **Step 4: Run and see them pass.** Web suite and web `tsc`. Expected: PASS.
- [ ] **Step 5: Commit.** Message: `feat(attention): staff sidebar shows how many things need them`.

### Task 8: The practice copy, then every check

**Files:**
- Modify (outside the repo): `C:\CLAUDE CODE\bacora\.claude\nexus-mock\customers-mock.mjs`. Add `GET /api/organizations/:slug/attention` for the signed-in mock staff member, with made-up people only:
  - two new customers (one from Bayut, one from a Meta ad);
  - one waiting customer;
  - one late follow-up;
  - one viewing today;
  - one Bayut-refused unit;
  - one permit ending;
  - one tagged client.
  - `?fail=N` makes the next N loads fail, as on customers.
  - `POST /api/conversations/:id/snooze` returns ok and drops the item.
  - The mock rejects an admin with 403.

- [ ] **Step 1:** Start `nexus-mock-api-crm` and `nexus-web-crm` with preview_start. Sign in as staff at `http://localhost:8085/__dev/sign-in-as?as=sfs&next=/deck/operators`.
- [ ] **Step 2: Check on a laptop.** Each item must be:
  - in the order from the spec, with the right line and button;
  - and each button must land on the right page. "Open person" opens the profile.
  - Check also:
    - snooze drops the chat;
    - `?fail=1` shows the house error and Try again recovers;
    - a failed refresh keeps the list with the dated line;
    - the sidebar count equals the list total.
  - Take screenshots into the notes folder as `sfs-crm-attention-1..N-*.jpg`.
- [ ] **Step 3: Check the phone at 375 px.** One column, no sideways scroll (`document.documentElement.scrollWidth <= 375`), and the button is reachable.
- [ ] **Step 4: Check the admin.** Sign in as admin and open `/deck/operators`. It looks exactly as before: findings, sweep line, not-reported.
- [ ] **Step 5: Run every check.**
  - Web suite.
  - API full suite. Expected: only the 9 base failures.
  - `tsc` for shared, db, api and web.
  - `next build`.
- [ ] **Step 6: Write up.**
  - Write `sfs-crm-piece-2-report.md` in the notes folder: what changes, checks, rulings, and deploy steps.
  - Deploy steps:
    1. Fast-forward main and push.
    2. Pull and back up on the VPS.
    3. Run `deploy.sh`. There is no migration.
    4. Read-only timing: `explain analyze` of the four queries for one SFS staff member, each under ~200 ms.
  - Commit any test-only fixes.

---

## Self-review notes

- **Spec coverage:**
  - Items 1–6: Tasks 1–3.
  - One button each: Tasks 5–6.
  - Snooze: Task 6.
  - Computed live, and the sidebar count from the same query: Tasks 4 and 7.
  - Hidden kinds stay hidden: the staff page never reads findings (Task 6 test).
  - House error and dated refresh: Task 6.
  - Admin unchanged: Tasks 6 and 8.
  - Speed: Task 3 Step 4 and the Task 8 deploy step.
- **Names used across tasks:** `listAttention`, `AttentionItem`, `AttentionList`, `getAttention`, `attentionAction`, `attentionLine`, `AttentionBadge`, `VIEWER_PEOPLE_SQL`.
