# JurisPrime Client Desk Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the two JurisPrime businesses a Client Desk in Nexus:
- a Services list;
- client files that move through the steps of each lane;
- quotes and payments;
- AI tools that quote from the list, open files and answer "where is my file?";
- visa routing;
- three copilot questions.

**Architecture:** A separate desk built on the SFS workflow-board pattern:
- shared rules live in `packages/shared/src/desks/`;
- migration 114 adds the tables, with row-level security and named revokes;
- the data layer is `packages/db/src/client-desk.ts`;
- the routes are a Hono file at `apps/api/src/routes/client-desk.ts`;
- the screens live in `apps/web/app/deck/desk/`.

Nothing in the SFS board code changes.

**Tech Stack:** TypeScript, Postgres (raw SQL through `pg`), Hono, Next.js 14, node:test (+ tsx).

**Spec:** `docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md`

## Global Constraints

- **Desk registry**: `juris-prime-legal` gets lanes legal, setup and visa; `juris-prime` gets lane attestation. No other business has a desk.
- **Step ids** (stable; also in a DB check):
  - `L1`–`L7` (legal)
  - `B1`–`B7` (setup)
  - `V1`–`V7` (visa)
  - `A1`–`A6` (attestation)
- **Close reasons**:
  - legal: `completed, passed_to_abr, not_engaged, conflict, no_response`
  - setup: `completed, lost, no_response`
  - visa: `completed, refused, lost, no_response`
  - attestation: `delivered, lost, no_response`
- **Constants**: `STUCK_DAYS = 7`; `QUOTE_EXPIRES_DAYS = 14`.
- **Fees**:
  - Fee kinds are `fixed | range | lawyer_sets | staff_confirms`.
  - Every legal-lane service is `lawyer_sets`.
  - Seeded services are `staff_confirms` (legal: `lawyer_sets`) with an empty `documents` list. No guessed fee or checklist.
- **One open file per contact and lane** (partial unique index). Opening again returns the existing file.
- **No DELETE**: `desk_services` and `client_files` have no DELETE grant; `client_file_moves` is SELECT/INSERT only. Revoke by name.
- **Private fields**: `other_party` and `notes` are never returned by any AI tool.
- **AI-opened files**: the AI only opens files at the first step (L1/B1/V1/A1). Only people move files.
- **Payment link**: must start with `https://` and be at most 500 characters.
- **View as staff**: any write gets 403 with the error "Viewing as staff is look-only here." (same as the board).
- **Missing desk**: 404 with "This business has no desk." when `deskFor(slug)` is null.
- **Migration 114**:
  - applied by hand as owner before deploy;
  - safe to run twice;
  - alters no existing table except appending to `agent_configs.tools` and `organizations.routing_keywords`.
- **Copy**: plain English, short; dates `d Mmm`; money `AED 1,200`.
- **SFS board**: every existing test stays green and unchanged.
- **Commits**: messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Concurrent opens.** The same client sends two messages at once, so the AI calls `open_client_file` twice concurrently. Exactly one file must result: the second call returns `existing: true` (Task 3 real-DB test, Task 5 test).
2. **Shared-number contacts.** The shared number means one phone can be a contact in several businesses. `my_file_status` must read only `ctx.organizationId` + `ctx.contactId` and never another business's file (Task 5 test).
3. **Stale moves.** Two staff move the same file at once with a stale `from`. Answer 409, and the history gets one row (Task 3 real-DB, Task 4 test).
4. **Hostile payment links.** A `javascript:` or `http://` payment link is refused with 400, and the web renders only `https` links (Task 4 test, Task 7 test).
5. **Invalid services.** A legal service saved with a fee, or a `fixed` fee without an amount, is refused: 422 from the API and a check in the DB (Task 2 SQL test, Task 4 test).

---

### Task 1: Shared desk rules

**Files:**
- Create: `packages/shared/src/desks/types.ts`, `packages/shared/src/desks/lanes.ts`, `packages/shared/src/desks/rules.ts`, `packages/shared/src/desks/index.ts`
- Modify: `packages/shared/src/index.ts` (add `export * from "./desks/index.js";`). First check how `workflows` is exported and mirror it.
- Test: `apps/api/test/the-client-desk-rules.test.mjs`

**Interfaces:**
- Produces, in `types.ts`:
  - `LaneId = "legal" | "setup" | "visa" | "attestation"`
  - `FeeKind = "fixed" | "range" | "lawyer_sets" | "staff_confirms"`
  - `DeskStep = { id: string; name: string; plain: string }`
  - `DeskLane = { id: LaneId; name: string; steps: DeskStep[]; closes: { id: string; name: string }[]; quoteStep: string | null; paidStep: string | null }`
  - `Desk = { slug: string; lanes: DeskLane[] }`
  - `DeskService = { id; lane: LaneId; name; feeKind: FeeKind; feeFromAed: number | null; feeToAed: number | null; documents: string[]; turnaroundDays: number | null; nextServiceId: string | null; active: boolean; sort: number }`
  - `DeskFile = { id; contact: { id: string; name: string | null }; lane: LaneId; step: string; inStepSince: string; service: { id: string; name: string } | null; assignee: { id: string; name: string } | null; summary: string | null; quoteAed: number | null; quoteSentAt: string | null; paymentLink: string | null; paidAed: number | null; paidOn: string | null; documentsIn: string[]; documentsRequired: string[]; otherParty: string | null; conflictCheckedAt: string | null; conflictCheckedBy: string | null; engagementSignedOn: string | null; poaIssuedOn: string | null; dueOn: string | null; notes: string | null; openedBy: "ai" | "staff" | "admin"; closedAt: string | null; closedReason: string | null; updatedAt: string }`
  - `DeskBoard = { lanes: LaneId[]; files: DeskFile[]; counts: { unpaidQuotes: number; stuck: number; dueThisWeek: number } }`
  - `ClientFileStatus = { business: string; lane: LaneId; laneName: string; step: string; stepPlain: string; serviceName: string | null; missingDocuments: string[]; quote: { amountAed: number; link: string | null } | null; paid: boolean; note: string | null }`. For a legal file, `quote` is always null; `note` is "A colleague will share the fee and payment details." once `quoteSentAt` is set, and null otherwise.
  - `DeskFile` also carries `nextBookingAt: string | null`: the client's next upcoming booking in this business.
  - `FileFacts = Pick<DeskFile, "lane" | "step" | "quoteAed" | "paidAed" | "paidOn" | "otherParty" | "conflictCheckedAt" | "engagementSignedOn" | "closedAt">`
- Produces, in `lanes.ts`:
  - `LANES: Record<LaneId, DeskLane>`, `deskFor(slug: string): Desk | null`, `BUSINESSES_WITH_DESK: readonly string[]`;
  - `deskFamily(slug: string): string[]`. For either JurisPrime slug it returns `["juris-prime-legal", "juris-prime"]`; otherwise `[]`.
  - `businessForLane(slug: string, lane: LaneId): string | null`: the family business whose desk has that lane. From `juris-prime` with `"visa"` it returns `"juris-prime-legal"`; from `sfs-international` it returns null.
- Produces, in `rules.ts`:
  - `STUCK_DAYS = 7`, `QUOTE_EXPIRES_DAYS = 14`
  - `moveProblem(f: FileFacts, to: string): string | null`
  - `closeProblem(lane: LaneId, reason: string): string | null`
  - `quoteStatus(f: { quoteAed: number | null; quoteSentAt: string | null; paidOn: string | null }, now: Date): "none" | "sent" | "expired" | "paid"`
  - `isStuck(f: { inStepSince: string; closedAt: string | null }, now: Date): boolean`
  - `missingDocuments(required: string[], received: string[]): string[]`
  - `formatFee(s: Pick<DeskService, "feeKind" | "feeFromAed" | "feeToAed">): string | null` returns `"AED 350"`, `"AED 1,500 to AED 2,500"`, or null for lawyer_sets/staff_confirms
  - `serviceProblem(s: Pick<DeskService, "lane" | "feeKind" | "feeFromAed" | "feeToAed">): string | null`

Lane steps. Exact copy: the name is shown on the board, and `plain` is what the AI tells the client.

| id | name | plain |
|---|---|---|
| L1 | Enquiry | We have your enquiry and a lawyer will review it. |
| L2 | Facts taken | A lawyer is reviewing the details you shared. |
| L3 | Conflict check | We are running our standard conflict check. |
| L4 | Consultation booked | Your consultation is booked. |
| L5 | Consultation held | Your consultation has taken place; the engagement letter comes next. |
| L6 | Engaged | You are engaged with us; your lawyer will be in touch. |
| L7 | Matter in progress | Your matter is in progress with your lawyer. |
| B1 | Enquiry | We have your enquiry. |
| B2 | Requirements | We are working out your company setup requirements. |
| B3 | Quote sent | Your quote has been sent and is waiting for payment. |
| B4 | Paid | Payment received; we will collect your documents next. |
| B5 | Documents | We are collecting and checking your documents. |
| B6 | Licence in process | Your licence application is in process. |
| B7 | Licence issued | Your licence has been issued. |
| V1 | Enquiry | We have your enquiry. |
| V2 | Eligibility | We are checking eligibility for your visa. |
| V3 | Quote sent | Your quote has been sent and is waiting for payment. |
| V4 | Paid | Payment received; we will collect your documents next. |
| V5 | Documents | We are collecting and checking your documents. |
| V6 | Applied | Your visa application has been submitted. |
| V7 | Issued | Your visa has been issued. |
| A1 | Enquiry | We have your enquiry. |
| A2 | Quote sent | Your quote has been sent and is waiting for payment. |
| A3 | Paid | Payment received; we will collect your documents next. |
| A4 | Documents in | We have received your documents. |
| A5 | In attestation | Your documents are being attested. |
| A6 | Ready | Your documents are ready for collection. |

Lane metadata:

| Lane | Name | quoteStep | paidStep | Closes |
|---|---|---|---|---|
| legal | Legal consultation | null | null | completed "Completed", passed_to_abr "Passed to ABR (court)", not_engaged "Not engaged", conflict "Conflict found", no_response "No response" |
| setup | Business setup | B3 | B4 | completed, lost, no_response |
| visa | Visa services | V3 | V4 | completed, refused "Visa refused", lost, no_response |
| attestation | Attestation & true copy | A2 | A3 | delivered "Delivered", lost, no_response |

`moveProblem` messages, checked in this order:

| Condition | Message |
|---|---|
| The file is closed | "This file is closed." |
| `to` is not a step of the lane | "That step is not on this lane." |
| `to` equals the current step | "The file is already on that step." |
| legal, `to` ≥ L4 without `otherParty` and `conflictCheckedAt` | "Record the conflict check first: the other party and who checked." |
| legal, `to` ≥ L6 without `engagementSignedOn`, `paidAed` and `paidOn` | "Record the signed engagement and the payment first." |
| other lanes, `to` ≥ quoteStep without `quoteAed` | "Add the quote amount first." |
| other lanes, `to` ≥ paidStep without `paidAed` and `paidOn` | "Record the payment first." |

Moving back is always allowed.

`serviceProblem` messages:

| Condition | Message |
|---|---|
| legal and feeKind ≠ lawyer_sets | "A lawyer sets legal fees; legal services take no fee." |
| fixed without `feeFromAed`, or with `feeToAed` | "A fixed fee needs one amount." |
| range without both amounts, or to < from | "A range needs a from and a to amount, from the lower." |
| lawyer_sets / staff_confirms with any amount | "This fee kind takes no amount." |

- [ ] **Step 1: Write the failing test** `apps/api/test/the-client-desk-rules.test.mjs`, importing from `@nexus/shared`. Check how an existing api test imports shared, e.g. grep `from "@nexus/shared"` in `apps/api/test`. Tests:
  - `deskFor("juris-prime-legal").lanes.map(l=>l.id)` deepEquals `["legal","setup","visa"]`.
  - `deskFor("juris-prime")` → `["attestation"]`.
  - `deskFor("sfs-international") === null`.
  - `businessForLane("juris-prime","visa") === "juris-prime-legal"`.
  - `businessForLane("juris-prime-legal","attestation") === "juris-prime"`.
  - `businessForLane("sfs-international","visa") === null`.
  - `deskFamily("zipicka")` deepEquals `[]`.
  - Every lane's step ids, in order, match the table above. `LANES.legal.steps[3].plain === "Your consultation is booked."`
  - `moveProblem`:
    - legal L3 → L4 without a conflict check → the conflict message;
    - with `otherParty` + `conflictCheckedAt` → null;
    - L5 → L6 without payment → the engagement message;
    - setup B2 → B3 without `quoteAed` → "Add the quote amount first.";
    - B3 → B4 with quote but no payment → "Record the payment first.";
    - B4 → B2 (back) → null;
    - closed file → "This file is closed.";
    - `to: "V3"` on a setup file → "That step is not on this lane.".
  - `closeProblem("legal","passed_to_abr") === null`; `closeProblem("setup","passed_to_abr")` is a string.
  - `quoteStatus`:
    - no quote → "none";
    - sent 13 days ago → "sent";
    - sent 15 days ago → "expired";
    - paidOn set → "paid".
  - `isStuck`: 7 days in step → true; 6 → false; closed → false.
  - `missingDocuments(["Passport","EID"],["EID"])` → `["Passport"]`.
  - `formatFee`:
    - fixed 1200 → "AED 1,200";
    - range 1500/2500 → "AED 1,500 to AED 2,500";
    - lawyer_sets → null.
  - `serviceProblem` returns each message in its table.
- [ ] **Step 2: Run it and see it fail.** Run `cd apps/api && node --import tsx --experimental-test-module-mocks --test test/the-client-desk-rules.test.mjs`. Expected: FAIL (cannot find exports).
- [ ] **Step 3: Implement** the four files with the signatures and copy above. The `deskFor` registry pattern mirrors `packages/shared/src/workflows/index.ts`.
- [ ] **Step 4: Run it and see it pass**, then `npx tsc --noEmit -p packages/shared`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `feat(desk): the client desk's lanes, steps and rules, written once`.

### Task 2: Migration 114 — the desk's tables, seeds, AI tools and visa words

**Files:**
- Create: `packages/db/migrations/114-the-client-desk.sql`
- Modify: `apps/api/test/routing-against-live-keywords.test.mjs` so it also reads 114's juris-prime-legal additions (it reads 008 and 014 today).
- Test: `apps/api/test/the-client-desk-tables.test.mjs`

**Interfaces:**
- Consumes: the step ids, close reasons and fee kinds from Task 1's tables (copied into SQL checks).
- Produces: tables `desk_services`, `client_files`, `client_file_moves`, with the columns below (snake_case of Task 1's fields).

The header comment follows 107's style: what it is and why, cards never deleted, history only added to, "applied by hand as the owner role, before the code that reads it is deployed. Safe to run twice." Wrap it in `begin; set local lock_timeout = '5s'; … commit;`.

**`desk_services`**
- Columns: `id uuid pk default gen_random_uuid()`, `organization_id uuid not null references organizations on delete cascade`, `lane text not null check (lane in ('legal','setup','visa','attestation'))`, `name text not null check (length(btrim(name)) between 1 and 160)`, `fee_kind text not null default 'staff_confirms' check (…4 kinds)`, `fee_from_aed numeric(12,2) check (fee_from_aed >= 0)`, `fee_to_aed numeric(12,2)`, `documents text[] not null default '{}'`, `turnaround_days int check (turnaround_days between 0 and 365)`, `next_service_id uuid references desk_services(id) on delete set null`, `active boolean not null default true`, `sort int not null default 0`, `created_at`/`updated_at timestamptz not null default now()`, `updated_by_employee_id`/`updated_by_admin_id` (same references as 107's `updated_by_*`).
- Table checks mirroring `serviceProblem`: legal ⇒ lawyer_sets; fixed ⇒ from not null and to null; range ⇒ both not null and to ≥ from; lawyer_sets/staff_confirms ⇒ both null.
- Unique index: `(organization_id, lane, lower(name))`.

**`client_files`**
- Identity and ownership: `id`, `organization_id`, `contact_id uuid not null references contacts on delete cascade`, `assigned_employee_id references employees on delete set null`, `opened_by text not null check in ('ai','staff','admin')`.
- Lane, step and service:
  - `lane` (same check as `desk_services`);
  - `step text not null check (step ~ '^(L[1-7]|B[1-7]|V[1-7]|A[1-6])$' and left(step,1) = case lane when 'legal' then 'L' when 'setup' then 'B' when 'visa' then 'V' else 'A' end)`;
  - `service_id references desk_services on delete set null`;
  - `summary text check (length(summary) <= 500)`;
  - `in_step_since timestamptz not null default now()`.
- Quote and payment:
  - `quote_aed numeric(12,2) check (>= 0)`, `quote_sent_at timestamptz`;
  - `payment_link text check (payment_link ~ '^https://' and length(payment_link) <= 500)`;
  - `paid_aed numeric(12,2) check (>= 0)`, `paid_on date`.
- Documents and legal dates:
  - `documents_in text[] not null default '{}'`;
  - `other_party text check (length <= 200)`;
  - `conflict_checked_at timestamptz`, `conflict_checked_by_employee_id`, `conflict_checked_by_admin_id`;
  - `engagement_signed_on date`, `poa_issued_on date`, `due_on date`;
  - `notes text check (length <= 4000)`.
- Closing: `closed_at timestamptz`, `closed_reason text`. A check that `closed_reason` is in the lane's list when `closed_at` is set, and null otherwise.
- Audit: `created_at`, `updated_at`, `created_by_*`, `updated_by_*`, as in 107.
- Indexes:
  - **unique** `client_files_one_open on (organization_id, contact_id, lane) where closed_at is null`;
  - `(organization_id, lane, step) where closed_at is null`;
  - `(organization_id, contact_id)`.

**`client_file_moves`**
- Columns: `id uuid pk`, `organization_id`, `file_id uuid not null references client_files on delete cascade`, `kind text not null check in ('open','move','close','reopen')`, `from_step text`, `to_step text`, `closed_reason text`, `by_employee_id`, `by_admin_id`, `by_ai boolean not null default false`, `at timestamptz not null default now()`.
- Indexes: `(file_id, at)`.

**Security for all three tables**: RLS plus the 107 tenant policy text (copy 107:86-90 with table names changed). Grants:
- `desk_services`, `client_files`: `select, insert, update` + `revoke delete`;
- `client_file_moves`: `select, insert` + `revoke update, delete`.

**Seeds** (`insert … select … from organizations where slug = … and is_active on conflict do nothing`, all with `documents '{}'`):
- **juris-prime-legal**:
  - legal (`lawyer_sets`): Legal consultation; Contract drafting and review; Debt recovery; Legal opinion; Power of attorney (notarised).
  - setup (`staff_confirms`): Mainland company formation; Free zone company formation; Offshore company formation; Trade licence renewal; PRO services.
  - visa (`staff_confirms`): Employment visa; Family visa; Investor visa; Golden visa; Visa renewal; Visa cancellation.
- **juris-prime**:
  - attestation (`staff_confirms`): Degree certificate attestation; Marriage certificate attestation; Birth certificate attestation; Commercial document attestation; True copy attestation; Legal translation.
- `sort` = position in each list.

**AI tools**: for every `agent_configs` row of the organizations `juris-prime` and `juris-prime-legal`, append any of `look_up_service`, `open_client_file`, `my_file_status` that are missing (jsonb, keeping existing order; check `schema.sql:116` for the column and the org key).

**Visa words**: append to `juris-prime-legal`'s `routing_keywords`, in 023's `array(select distinct unnest(… || array[…]))` style:
- 'visa', 'residence visa', 'employment visa', 'family visa', 'investor visa', 'visa renewal', 'visa cancellation', 'entry permit', 'emirates id'
- 'تأشيرة', 'التأشيرة', 'إقامة', 'الإقامة', 'فيزا'

- [ ] **Step 1: Write the failing test** `apps/api/test/the-client-desk-tables.test.mjs`. Pattern: `the-workflow-board-tables.test.mjs`, i.e. source checks always, plus real-DB checks when `AUDIT_TEST_OWNER_URL`/`AUDIT_TEST_APP_URL` are set.
  - **Source checks**:
    - all three tables exist with `organization_id` and a tenant policy;
    - `revoke delete on client_files`, `revoke delete on desk_services`, `revoke update, delete on client_file_moves`;
    - the `client_files_one_open` partial unique index;
    - the `^https://` check;
    - each lane's close reasons appear;
    - the seeds name all 22 services;
    - the three tool names and 'visa' appear.
  - **Real DB**:
    - the migration runs twice without error;
    - the app role cannot delete a `client_files` row;
    - a second open file for the same contact and lane violates the unique index;
    - a legal service with `fee_kind 'fixed'` is refused by the check.
- [ ] **Step 2: Run it** with `cd apps/api && node --import tsx --experimental-test-module-mocks --test test/the-client-desk-tables.test.mjs`. Expected: FAIL (file missing).
- [ ] **Step 3: Write `114-the-client-desk.sql`** as specified, and add 114's visa words to the keyword source list in `routing-against-live-keywords.test.mjs`.
- [ ] **Step 4: Run both tests and the full api suite** (`npm test` in apps/api). Expected: all PASS.
- [ ] **Step 5: Commit** `feat(desk): migration 114 — services, client files and their history; AI tools and visa words for JurisPrime`.

### Task 3: Data layer `packages/db/src/client-desk.ts`

**Files:**
- Create: `packages/db/src/client-desk.ts`
- Modify: `packages/db/src/index.ts` (add `export * from "./client-desk.js";`)
- Test: `apps/api/test/the-client-desk-data.test.mjs` (source pins always; real-DB behaviour when the audit env is set)

**Interfaces:**
- Consumes: Task 1 types and rules (`moveProblem`, `closeProblem`, `serviceProblem`, `isStuck`, `quoteStatus`, `missingDocuments`, `deskFor`, `LANES`), and `Actor`, `Refused`, `MoveResult`, `CloseResult` from `./workflow-board.js`. Reuse them, don't redefine them.
- Produces (every query runs inside `withTenant(organizationId, …)`, as `workflow-board.ts` does):
  - `type DeskBy = Actor | { ai: true }`
  - `type ServiceFields = Partial<Omit<DeskService, "id">>`
  - `type FileFields = Partial<{ serviceId: string | null; assignedEmployeeId: string | null; summary: string | null; quoteAed: number | null; paymentLink: string | null; paidAed: number | null; paidOn: string | null; documentsIn: string[]; otherParty: string | null; conflictChecked: boolean; engagementSignedOn: string | null; poaIssuedOn: string | null; dueOn: string | null; notes: string | null }>`
  - `listServices(organizationId: string, opts?: { activeOnly?: boolean }): Promise<DeskService[]>`, ordered by lane, then sort, then name.
  - `createService(organizationId: string, actor: Actor, fields: ServiceFields & { lane: LaneId; name: string }): Promise<DeskService | Refused>`
  - `updateService(organizationId: string, actor: Actor, id: string, fields: ServiceFields): Promise<DeskService | Refused | null>`. `serviceProblem` runs on the merged row; `lane` cannot change.
  - `getDesk(input: { organizationId: string; slug: string; timezone: string }): Promise<DeskBoard>`. Returns open files, plus files closed in the last 30 days. Each file carries the contact name, assignee, service and `documentsRequired` from its service. Counts are computed with the shared rules:
    - unpaid quotes = `quoteStatus` in sent/expired;
    - stuck;
    - due within 7 days of today in `timezone`.
  - `filesForContact(organizationId: string, contactId: string): Promise<DeskFile[]>`
  - `openFile(organizationId: string, by: DeskBy, input: { contactId: string; lane: LaneId; serviceId?: string | null; summary?: string | null; otherParty?: string | null }): Promise<{ file: DeskFile; existing: boolean } | Refused>`
    - Refuses a lane not on `deskFor(slug)` (read the slug from `organizations`).
    - Inserts at the lane's first step with `on conflict do nothing` on `client_files_one_open`, then selects. `existing` is true when nothing was inserted.
    - Writes an `open` move row only on insert.
    - `opened_by`: 'ai' for `{ai:true}`, 'staff' for an employee, 'admin' for an admin.
  - `updateFile(organizationId: string, actor: Actor, id: string, fields: FileFields): Promise<DeskFile | Refused | { closed: true } | null>`
    - Sets `quote_sent_at = now()` when `quoteAed` goes from null to a number.
    - `conflictChecked: true` stamps `conflict_checked_at = now()` and the actor's id. `false` clears all three.
  - `moveFile(organizationId: string, actor: Actor, id: string, move: { from: string; to: string }): Promise<MoveResult<DeskFile>>`
    - Uses `update … where id = $ and step = $from and closed_at is null`. Zero rows means a re-read: closed gives `{closed:true}`, a different step gives `{moved: currentStep}`.
    - `moveProblem` returns `{refused}`.
    - Sets `in_step_since = now()` and writes a `move` row.
  - `closeFile(organizationId: string, actor: Actor, id: string, close: { reason: string }): Promise<CloseResult>` uses `closeProblem` and writes a `close` row.
  - `reopenFile(organizationId: string, actor: { adminId: string }, id: string): Promise<DeskFile | Refused | null>`
    - Refuses when another open file exists for the same contact and lane: "This client already has an open file on this lane."
    - Writes a `reopen` row.
  - `fileHistory(organizationId: string, id: string): Promise<{ kind: string; from: string | null; to: string | null; reason: string | null; by: string; at: string }[] | null>`. `by` is the person's name, or "AI".
  - `fileStatusForContact(organizationIds: string[], contactId: string): Promise<ClientFileStatus[]>`
    - Runs one `withTenant` read per organization id; the caller passes the JurisPrime family's ids.
    - Open files only. `business` is the organization's slug.
    - `quote` is non-null only for non-legal files with `quote_sent_at` set and `paid_on` null. Legal files follow the `note` rule in Task 1.
    - The SELECT itself must not read `other_party` or `notes` (pinned by a source test).
  - `organizationIdsForSlugs(slugs: string[]): Promise<{ slug: string; id: string }[]>` (active organizations only).
- **Contacts:** on the shared number a contact is usually owned by the number's owner, not the JurisPrime business (migration 106; see `apps/api/test/a-customer-belongs-to-a-business-not-a-number.test.mjs`). Link and read contact names exactly as `workflow-board.ts` does for `property_deals` (`createDeal` and the deal SELECT), including its check that the contact can be reached.
- **`nextBookingAt`:** `getDesk` fills it with the earliest upcoming, not-cancelled booking for the file's contact in this organization. Read the `bookings` columns from migration 031.

- [ ] **Step 1: Write the failing test.**
  - **Source pins**:
    - every exported function uses `withTenant(`;
    - `fileStatusForContact`'s SQL text has no `other_party` or `notes`;
    - `openFile` uses `on conflict` against `client_files_one_open`.
  - **Real-DB tests** (skipped without the audit env; seed an org `juris-prime-legal` and a contact):
    - (a) two concurrent `openFile` calls for the same contact and lane give one row: one `existing:false` and one `existing:true`;
    - (b) `moveFile` with a stale `from` returns `{moved}` and writes no history row;
    - (c) `moveFile` B2 → B3 without a quote returns `{refused:"Add the quote amount first."}`;
    - (d) `fileStatusForContact([A], contact)` never returns business B's file for the same contact, and `fileStatusForContact([A, B], contact)` returns both, each with its `business`. A legal file with a sent quote gives `quote: null` and the colleague note;
    - (e) `closeFile` then `moveFile` returns `{closed:true}`;
    - (f) `updateFile` with `quoteAed` stamps `quote_sent_at`.
- [ ] **Step 2: Run it** with `cd apps/api && node --import tsx --experimental-test-module-mocks --test test/the-client-desk-data.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `client-desk.ts`.** Row mapping follows `workflow-board.ts` (numeric → number, date → `YYYY-MM-DD`, timestamptz → ISO).
- [ ] **Step 4: Run the test and `npx tsc --noEmit -p packages/db`.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(desk): the desk's data layer — one open file per client and lane, moves that cannot race`.

### Task 4: API routes

**Files:**
- Create: `apps/api/src/routes/client-desk.ts`
- Modify: `apps/api/src/index.ts`. Add `app.route("/api/organizations", clientDeskRoute)` next to `workflowBoardRoute` (:355) so it sits behind the same `requireAuth` / `requireTenantScope` / `tenantContext` chain.
- Test: `apps/api/test/the-client-desk-door.test.mjs`. Pattern: `the-workflow-board-door.test.mjs`, i.e. `mock.module("@nexus/db")` plus a Hono request, plus source pins on `index.ts`.

**Interfaces:**
- Consumes: Task 3 functions; Task 1 `deskFor`, `LANES`.
- Produces the HTTP API (all under `/api/organizations/:slug/desk`):

  | Method and path | Who | Answer |
  |---|---|---|
  | `GET ` | staff of slug, admin | `DeskBoard` |
  | `GET /services` | staff, admin | `DeskService[]` |
  | `POST /services` | admin only | 201 `DeskService` |
  | `PATCH /services/:id` | admin only | `DeskService` |
  | `GET /contacts/:contactId/files` | staff, admin | `DeskFile[]` |
  | `POST /files` | staff, admin | body `{contactId, lane, serviceId?, summary?}`; 201 new, 200 existing (`{file, existing}`) |
  | `PATCH /files/:id` | staff, admin | `DeskFile` |
  | `POST /files/:id/move` | staff, admin | body `{from,to}` |
  | `POST /files/:id/close` | staff, admin | body `{reason}` |
  | `POST /files/:id/reopen` | admin only | `DeskFile` |
  | `GET /files/:id/history` | staff, admin | history list |

- Behaviour:
  - `deskBusiness(c)` gives 404 "This business has no desk." when `!deskFor(slug)`.
  - `viewerOf`/`actorOf` are copied from `workflow-board.ts:92-99`. No actor (view-as) on a write gives 403 "Viewing as staff is look-only here.".
  - An admin-only route gives 403 "Only an admin can do this." to staff.
- Validation uses `Check` helpers in the `workflow-board.ts` style (copy the small helpers; don't import them from the board route):
  - `money` ≥ 0 and ≤ 10,000,000;
  - `day` YYYY-MM-DD;
  - `text(max)`;
  - `oneOf`;
  - `httpsLink` (must match `^https://`, length ≤ 500);
  - `documents` (string array, each ≤ 120, at most 40).
- Results map to status codes:

  | Result | Status |
  |---|---|
  | `{moved}` | 409 `{ error: "Someone moved this file — it is now on <step name>.", step }` |
  | `{closed:true}` | 409 "This file is closed." |
  | `{refused}` | 422 `{ error: refused }` |
  | null | 404 |
  | bad body | 400 |

- [ ] **Step 1: Write the failing test** (mock `@nexus/db` returning fixtures):
  - `GET /api/organizations/sfs-international/desk` → 404 with "This business has no desk.";
  - staff `POST /services` → 403;
  - view-as write → 403 look-only;
  - `PATCH /files/x` with `paymentLink: "javascript:alert(1)"` → 400, and with `"http://x"` → 400;
  - `POST /services` legal with `feeKind:"fixed"` where the mock returns `{refused}` → 422;
  - move returning `{moved:"B3"}` → 409 whose body names "Quote sent";
  - `POST /files` returning `existing:true` → 200, new → 201;
  - source pin: `index.ts` mounts `clientDeskRoute` on `/api/organizations`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement the route file** and mount it.
- [ ] **Step 4: Run the test, the full api suite and `npx tsc --noEmit -p apps/api`.** Expected: all PASS.
- [ ] **Step 5: Commit** `feat(desk): the desk's API — admins edit services, staff work files, view-as looks only`.

### Task 5: AI tools and grounding

**Files:**
- Create: `packages/agents/src/tools/desk.ts`
- Modify:
  - `packages/agents/src/index.ts`: `export * from "./tools/desk.js";`
  - `apps/api/src/queue/processor.ts:1363-1366`: build `retrieved` from `GROUNDING_TOOLS` instead of only `search_knowledge`. `retrievalOutcome` (1374) stays `search_knowledge` only.
  - `packages/agents/src/tools/knowledge.ts`: export the existing "quote exactly" constraints text as `QUOTE_EXACTLY` if it is not exported already, and use it in both places.
- Test: `apps/api/test/the-desk-tools.test.mjs`

**Interfaces:**
- Consumes: Task 3 `listServices`, `openFile`, `fileStatusForContact`; Task 1 `deskFor`, `formatFee`, `LANES`; `withServingTenant` as in `tools/bookings.ts`.
- Produces:
  - `GROUNDING_TOOLS: readonly string[] = ["search_knowledge", "look_up_service", "my_file_status"]` (exported from `packages/agents/src/tools/desk.ts`);
  - tools registered on `defaultToolRegistry` named exactly `look_up_service`, `open_client_file`, `my_file_status`.

**`look_up_service`**
- input `{ query: string, lane?: LaneId }`.
- Matches active services of `ctx.organizationId` by lowercase word overlap with the name, top 5.
- Returns `{ found: boolean, services: [{ name, lane, fee: string | null, feeNote: string | null, documents: string[], turnaroundDays: number | null }], constraints: QUOTE_EXACTLY }`.
- feeNote:
  - for `lawyer_sets`: "A lawyer sets this fee after reviewing the matter. Never give a figure.";
  - for `staff_confirms`: "A colleague confirms this fee. Never give a figure.";
  - otherwise null.
- Description: "Look up this business's services: the listed fee, the documents needed and the usual turnaround. Quote only what is returned. For legal matters never give a fee, opinion or outcome."

**`open_client_file`**
- input `{ lane: LaneId, summary: string, other_party?: string }`.
- No `ctx.contactId` gives `{ opened: false, note: "No customer on this conversation." }`.
- The target business is `businessForLane(ctx.businessSlug, lane)`. Null gives `{ opened: false, note: "This business does not handle that." }`.
- Otherwise it calls `openFile(<target org id>, { ai: true }, …)` inside `withServingTenant` for that org, and returns `{ opened: true, existing, step: <first step name> }`. It never echoes `other_party`.
- Description: "Open a client file once you know which service lane the customer needs. Call it once; it returns the existing file if one is open. For legal enquiries pass the other party's name for the conflict check. Never tell the customer about internal steps."

**`my_file_status`**
- input `{}`.
- No contact gives `{ files: [], note: "No customer on this conversation." }`.
- Otherwise it reads the ids of `deskFamily(ctx.businessSlug)` and calls `fileStatusForContact(ids, ctx.contactId)`. It returns `{ files: ClientFileStatus[] }`, or `{ files: [], note: "No open file for this customer." }`.
- Check the PII exemption (`packages/governance/src/index.ts:29-40`, `pii.ts:41`). A payment link inside `my_file_status` output is part of `ragContext` once Task 5's grounding change lands, so it must not trip the personal-data scan. Add a test case if the exemption needs a code change.
- Description: "Check this customer's own open files: the step in plain words, documents still missing, and a sent quote with its payment link. Use it when they ask about their file, documents or payment."

- [ ] **Step 1: Write the failing test.** `mock.module("@nexus/db")` with spies:
  - all three names resolve from `defaultToolRegistry`;
  - `look_up_service` on a `lawyer_sets` service returns `fee: null` and the lawyer feeNote, and on fixed 350 returns `"AED 350"`;
  - `open_client_file` with lane `"attestation"` from `juris-prime-legal` opens on juris-prime's org id;
  - `open_client_file` from a non-desk business gives opened:false;
  - `open_client_file` passes `{ai:true}` and never returns `other_party`;
  - `my_file_status` calls `fileStatusForContact` with exactly the family's org ids and `ctx.contactId`;
  - source pin: `processor.ts` builds `retrieved` with `GROUNDING_TOOLS.includes(call.name)` and still computes `retrievalCalls` from `"search_knowledge"`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement** `desk.ts` and the processor change.
- [ ] **Step 4: Run the test, the full api suite, and `npx tsc --noEmit` in packages/agents and apps/api.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(desk): the agent quotes from the services list, opens files and answers where a file is`.

### Task 6: Copilot questions

**Files:**
- Modify: `packages/agents/src/bi-copilot.ts`, adding three entries to `QUESTIONS` after `top_leads`.
- Test: `apps/api/test/the-desk-copilot.test.mjs`

**Interfaces:**
- Consumes: the Task 2 tables; Task 1 `STUCK_DAYS`, `QUOTE_EXPIRES_DAYS`.
- Produces questions with ids `unpaid_quotes`, `stuck_files`, `files_due`.

| id | describes | Rows | No rows |
|---|---|---|---|
| `unpaid_quotes` | "Client-desk quotes sent and not yet paid, oldest first, with the expired ones flagged" | who, service, amount, days since sent, expired yes/no | "No unpaid quotes." |
| `stuck_files` | "Client-desk files that have sat on the same step for 7 days or more" | who, lane, step, days | "No stuck files." |
| `files_due` | "Client-desk files due in the next 7 days" | who, lane, step, due date | "No files due in the next 7 days." |

The SQL reads `client_files` scoped by `organization_id = $1`, like the existing entries.

- [ ] **Step 1: Write the failing test.** Source pins: the three ids exist, each SQL has `organization_id = $1` and reads `client_files`, and none reads `other_party` or `notes`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it, plus the api suite.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(desk): the copilot answers unpaid quotes, stuck files and files due`.

### Task 7: Web — the Desk screen

**Files:**
- Modify:
  - `apps/web/lib/api.ts`: client functions next to the board ones (:2673+). `getDesk(slug)`, `listDeskServices(slug)`, `createDeskService`, `updateDeskService`, `deskFilesForContact(slug, contactId)`, `openDeskFile(slug, body)`, `updateDeskFile(slug, id, fields)`, `moveDeskFile(slug, id, {from,to})`, `closeDeskFile(slug, id, reason)`, `reopenDeskFile(slug, id)`, `deskFileHistory(slug, id)`, each calling Task 4's paths through `request()`.
  - `apps/web/lib/nav.tsx`:
    - `needsDesk?: boolean` on `NavItem` (doc comment like `needsWorkflow`);
    - an item `{ href: "/deck/desk", label: "Desk", staffOnly: true, needsDesk: true }` with a folder icon, placed in the same group as the Workflow item.
  - `apps/web/app/console-shell.tsx:69-70`: filter `needsDesk` with `deskFor(mySlug)`.
  - `apps/web/app/deck/hq/[slug]/tabs.tsx`: `tabsFor` adds `{ id: "desk", label: "Desk" }` and `{ id: "services", label: "Services" }` when `deskFor(slug)`. Extend `HqTab` and render the panels where the HQ page renders the workflow tab.
- Create in `apps/web/app/deck/desk/`:
  - `page.tsx`: staff use their own slug; the admin gets a business switcher over `BUSINESSES_WITH_DESK`, like `workflow/page.tsx:93-108`.
  - `desk-panel.tsx`: state, fetch, lane chips, Mine/Everyone, search, counts strip, and handling of the 409/422 answers. Refusal text is shown in the existing toast or inline error style the board uses.
  - `desk-view.tsx`: columns per step with `BoardColumn`/`BoardCard`/`useBoardDrag` from `apps/web/app/kit/board.tsx`. Drop targets are greyed when `moveProblem` returns a message. On screens ≤ 760px: lane chips, one step at a time as a list, and a move menu.
  - `file-card.tsx`
  - `file-detail.tsx`
  - `add-file.tsx`: reuse the contact picker from `workflow/board/add-card.tsx`.
  - `desk.css`
- Test: `apps/web/test/the-client-desk-screen.test.mjs` (pattern: `the-workflow-board.test.mjs`).

**Card** (`file-card.tsx`) shows:
- the client name (or "Unknown"), the service name;
- the assignee's initials;
- a quote badge: "AED 1,200 quoted · 5 d", "Quote expired" in amber, or "Paid" in green;
- "N d" in step, and the due date as `d Mmm`;
- amber "Stuck" when `isStuck`;
- amber "N documents missing";
- amber "Unassigned" when there is no assignee;
- "Booked d Mmm" when `nextBookingAt` is set. On a legal file before L4 it shows amber "Booked before conflict check" instead.

**Card detail** (`file-detail.tsx`) has:
- the summary and the service picker (active services of that lane);
- the assignee picker, using `getTeam(slug)` as `board-panel.tsx:94-114` does;
- a quote amount with "Copy link". The payment link is rendered as a link only if it starts with `https://`; otherwise as text;
- paid amount and date;
- document checklist ticks (from `documentsRequired`);
- for legal only: other party, "Conflict check done", engagement signed date, POA issued date;
- due date, notes, move history;
- "Open chat" (link to `/inbox?c=<contactId>`, matching how other screens deep-link a chat), and close with a reason.

- [ ] **Step 1: Write the failing test.**
  - Render tests (`renderToStaticMarkup`) for `FileCard`:
    - a sent quote shows "AED 1,200 quoted";
    - a paid one shows "Paid";
    - 8 days in step shows "Stuck";
    - a legal file on L2 with `nextBookingAt` shows "Booked before conflict check";
    - a `javascript:` payment link in `FileDetail` renders no `<a href="javascript`.
  - Source pins:
    - nav has the Desk item with `needsDesk`;
    - console-shell filters with `deskFor`;
    - `tabsFor` adds Desk and Services only via `deskFor`;
    - `desk-view.tsx` imports from `../../kit/board`;
    - `api.ts` has the 11 functions.
- [ ] **Step 2: Run it** with `cd apps/web && node test/run.mjs test/the-client-desk-screen.test.mjs` (check `run.mjs` for the single-file form). Expected: FAIL.
- [ ] **Step 3: Implement** the files.
- [ ] **Step 4: Run the full web suite and `npx tsc --noEmit -p apps/web`.** Expected: all PASS, and the SFS board tests unchanged.
- [ ] **Step 5: Commit** `feat(desk): the Desk screen — lanes, cards, quotes and payments, on laptop and phone`.

### Task 8: Web — Services editor and "Open a file" from a chat

**Files:**
- Create: `apps/web/app/deck/desk/services-panel.tsx`, used by the HQ "Services" tab.
  - A table per lane (name, fee, documents, turnaround, next service, active).
  - Edit in a row form; add a service; up/down to change order; no delete (switch off instead).
  - Fee kind choices: legal shows "A lawyer sets it" only. The others show fixed / range / "A colleague confirms".
  - Read-only for staff.
- Modify: `apps/web/app/inbox/details-panel.tsx`. For a conversation whose business has a desk, add a "Client files" section:
  - the contact's files from `deskFilesForContact`, as chips (lane · step, linking to `/deck/desk?f=<id>`);
  - "Open a file": a lane select, an optional service select, then `openDeskFile`;
  - "Already open" shown when `existing:true`.
- Test: `apps/web/test/the-desk-services-and-chat.test.mjs`

- [ ] **Step 1: Write the failing test.**
  - Render the services panel with a legal service: the fee kind select offers only "A lawyer sets it".
  - Render as staff: there are no edit buttons.
  - Source pin: `details-panel.tsx` calls `deskFilesForContact` and `openDeskFile` only when `deskFor(slug)`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the full web suite and the typecheck.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(desk): admins keep the services list; a file opens straight from the chat`.

---

## After the tasks (done by the controller, not a task)

- **Preview mock** (outside the repo, in `C:\CLAUDE CODE\bacora\.claude\nexus-mock\`):
  - `desk-mock.mjs` serves Task 4's paths with fake JurisPrime files and imports the real rules from `NEXUS_DESK_WORKTREE` (default `C:/CLAUDE CODE/nexus-client-desk`), as `board-mock.mjs` does;
  - it is chained in the compact mock.
- **Checks in the private test copy**: at 375, 1024 and 1366 pixels, as admin and as JurisPrime staff.
- **Final whole-branch review**, then the owner's "Deploy it". Migration 114 is applied by hand before `deploy.sh`.
