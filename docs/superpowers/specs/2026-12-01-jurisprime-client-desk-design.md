# JurisPrime Client Desk — design

Date: 1 Dec 2026 · Branch `client-desk` (from main 1d15e4c) · Next migration: 114
Source plan: the owner's artifact "Juris Prime Client Desk: from ad click to signed engagement" (Draft 1, 29 Nov 2026).

## 1. Intent

JurisPrime enquiries arrive on the shared WhatsApp number and are answered by an AI agent. After that,
nothing tracks them. There is no list of what was quoted or paid, and no stage for each client's file.
When a client asks "where is my file?", someone has to remember. The owner wants the plan's Client Desk
built inside Nexus under the JurisPrime businesses, and he wants it to be "creative, smart and reliable":

- every enquiry becomes a file that cannot slip through;
- the AI quotes only from a real list of services;
- staff see at a glance what is unpaid, stuck or due;
- clients can ask the AI where their file is and get a true answer.

## 2. Goals, non-goals, anti-goals

**Goals (this build, Phase 1)**
- A **Services list** for each JurisPrime business, holding the lane, the fee (or "a lawyer sets it"),
  the document checklist, the typical turnaround and the next service to suggest.
- **Client files** that move through the steps of their lane. Each file carries its client, its service,
  the assigned person, a quote, a payment, documents and an add-only history of moves.
- A **Desk** screen on laptop and phone for staff and the admin, with the same drag-and-drop feel as the
  SFS board.
- **AI that uses the desk**:
  - it opens a file when it understands what the client needs;
  - it quotes listed fees, and never a legal fee;
  - it answers "where is my file?" from the file's real stage.
- **Visa enquiries routed** to JurisPrime Legal. Today they go nowhere.
- **Copilot questions**: unpaid quotes, stuck files, files due.

**Non-goals for Phase 1** (each is a later phase, see §8): ad-platform lead webhooks, the retargeting
and follow-up loop, ad audiences and offline conversions, payment-provider integration, the weekly ads
analyst.

**Anti-goals** (would make this a failure even if it works):
- the AI gives a legal fee, opinion or outcome;
- matter details (other party, notes) reach the AI's replies, ad platforms or anyone outside the business;
- anything on the live SFS board changes;
- the AI invents a fee that is not on the list;
- duplicate files pile up for the same client and need.

## 3. What exists (checked in code, 1 Dec)

- Two businesses: `juris-prime` (attestation, notary, translation; truecopyattestions.com) and
  `juris-prime-legal` (legal services and business setup; jurisprimelegal.ae).
  - Both answer on the shared number. Neither owns a number.
  - `juris-prime` has 1 staff account. `juris-prime-legal` has none, so the admin works it until staff are added.
- **Switchboard** keywords are database data (`organizations.routing_keywords`). Migration 024 took
  "court / case / lawyer" off juris-prime-legal and gave them to ABR. Court work is ABR's, and the
  website presents ABR as the court partner. "Visa" is in no business's keywords.
- **Agents** take tools by name from `agent_configs.tools`, looked up in `packages/agents/src/tools/registry.ts`.
  - Tools get `organizationId`, `businessSlug`, the contact and the conversation through `ToolContext`.
  - `search_knowledge` already attaches "quote exactly, never improve" constraints to its results
    (`figures-are-quoted-not-improved.test.mjs`).
  - Governance escalates every unsupported price, legal claim or commitment for both firms.
- **SFS board pattern** (migration 107, `packages/shared/src/workflows`, `apps/api/src/routes/workflow-board.ts`,
  `packages/db/src/workflow-board.ts`, `apps/web/app/deck/workflow/board/*`, drag kit `apps/web/app/kit/board.tsx`):
  - per-business tables with `organization_id`, row-level security and named revokes (no DELETE on cards, history insert/select only);
  - an add-only `workflow_moves` history;
  - rules written once in shared code so the board never offers a move the API would refuse;
  - the board is switched on by a slug registry (`workflowFor`);
  - hand-rolled input checks with errors 400 / 404 / 409 / 422;
  - LOOK_ONLY 403 for "View as staff".
- **Nothing exists** for a service list, quotes, payments, UTM or lead webhooks, or multi-step follow-up sequences.
- **Reusable**: `tasks` (owner and due date), `bookings` (consultations), `scheduled_messages`, the copilot's
  fixed questions (`packages/agents/src/bi-copilot.ts`), and the chat details panel in the inbox.

## 4. Approaches

1. **Own desk, SFS pattern — chosen.** New tables and shared rules for the desk, built the same way as
   the SFS board and reusing its drag kit and UI pieces. The live SFS board isn't touched. Cost: some
   parallel code next to the board.
2. **Generalise the SFS board into one engine.** Less duplicated code, but it means rewriting types,
   check constraints and routes that SFS uses live. Rejected as too risky for the gain.
3. **Tags, tasks and a knowledge page only.** Fast, but quotes, payments and stages would not be
   tracked, and the AI could not answer file status truthfully. Rejected: not reliable.

The owner's standing rule is to go with the recommendation (option 1). He can override it.

## 5. Phase 1 design

### 5.1 Businesses and lanes

A shared registry, `packages/shared/src/desks/`, maps a business slug to its desk (like `workflowFor`):

| Business | Lanes |
|---|---|
| `juris-prime-legal` | Legal consultation · Business setup · Visa services |
| `juris-prime` | Attestation & true copy (also covers translation) |

Steps per lane (ids are stable and kept in a check constraint; labels can change):

| Lane | Steps (in order) | Ways a file closes |
|---|---|---|
| Legal consultation (L) | L1 Enquiry · L2 Facts taken · L3 Conflict check · L4 Consultation booked · L5 Consultation held · L6 Engaged · L7 Matter in progress | completed · passed to ABR (court) · not engaged · conflict · no response |
| Business setup (B) | B1 Enquiry · B2 Requirements · B3 Quote sent · B4 Paid · B5 Documents · B6 Licence in process · B7 Licence issued | completed · lost · no response |
| Visa services (V) | V1 Enquiry · V2 Eligibility · V3 Quote sent · V4 Paid · V5 Documents · V6 Applied · V7 Issued | completed · refused · lost · no response |
| Attestation (A) | A1 Enquiry · A2 Quote sent · A3 Paid · A4 Documents in · A5 In attestation · A6 Ready | delivered · lost · no response |

**Gates.** The rules live in shared code. The board greys out moves the API would refuse with 422, and the message names what is missing.
- **Legal**:
  - L4 or later needs a conflict check: the other party's name, who checked, and when.
  - L6 or later needs the engagement signed date and a payment (amount and date).
  - The power of attorney is a date field shown at L6 or later.
- **Setup, Visa, Attestation**:
  - "Quote sent" needs a quote amount.
  - "Paid" or later needs a payment (amount and date).
- **Documents** never block a move. The card shows "N documents missing" in amber, because the
  documents needed vary from case to case.
- **Moving back** to an earlier step is allowed. A closed file can be reopened only by the admin.
- **Stuck**: a file in the same step for 7 or more days (a constant in shared rules) shows an amber "stuck" badge.

### 5.2 Services list

- **Table** `desk_services`:
  - `organization_id`, `lane`, `name`, `fee_kind` (fixed / range / lawyer_sets / staff_confirms),
    `fee_from_aed`, `fee_to_aed`, `documents` (text[]), `turnaround_days`, `next_service_id`
    (for cross-sell), `active`, `sort`, plus created and updated by.
  - The legal lane must be `lawyer_sets` (check constraint and API rule).
- **Who edits**: the admin, on Business HQ → "Services" (add, edit, re-order, switch off; no hard
  delete). Staff can read it.
- **Seed**: service names and document checklists from the two websites' service pages. Every fee
  starts as `staff_confirms` until the firm enters its fees. No fee is guessed.

### 5.3 Client files

- **Table** `client_files`:
  - `organization_id`, `contact_id` (NOT NULL), `lane`, `step`, `service_id`, `assigned_employee_id`,
    `summary` (what the client needs, in one or two lines);
  - quote fields: `quote_aed`, `quote_sent_at`, `payment_link` (https only);
  - payment fields: `paid_aed`, `paid_on`;
  - `documents_in` (the checklist items received);
  - legal-only private fields: `other_party`, `conflict_checked_by`, `conflict_checked_at`,
    `engagement_signed_on`, `poa_issued_on`;
  - `due_on`, `notes` (private), `closed_at`, `closed_reason`, `in_step_since`, created and updated by.
- **One open file per contact and lane** (partial unique index), so the AI and staff cannot create
  duplicates. Opening the same thing again returns the existing file. The service is optional, because
  the AI often opens a file before the service is clear.
- **The contact is often owned by someone else.** On the shared number, a contact usually belongs to
  the number's owner, not to the JurisPrime business (migration 106). Files link and read contacts
  the way `property_deals` already does.
- **Assignment**: a new file starts unassigned and shows "Unassigned" in amber.
- **History**: `client_file_moves` is add-only (from, to, who, when, and the reason when closing),
  following the `workflow_moves` pattern. There is no DELETE grant on files. A wrong file is closed as
  "no response" or "lost".
- **Quote status is computed, not stored**: none → sent → paid. A quote is expired when it was sent
  more than 14 days ago and is still unpaid (a shared constant).
- **Privacy**: everyone on the business's staff sees its desk (small team, cover for each other). The
  admin sees both JurisPrime desks. `other_party` and `notes` never leave the console: no AI tool
  returns them and no export includes them.

### 5.4 The Desk screen

- **Staff**: a "Desk" item in the menu for businesses that have a desk (a `needsDesk` flag next to
  `needsWorkflow`).
- **Admin**: Business HQ tabs "Desk" and "Services" for both JurisPrime businesses.
- **Layout**:
  - lane chips across the top (Legal · Setup · Visa, or Attestation), with one column per step and drag to move;
  - a "Mine / Everyone" switch and a search box;
  - a strip of counts: Unpaid quotes · Stuck · Due this week.
- **Card**: client name, service, the assigned person's initials, a quote or paid badge
  ("AED 1,200 quoted, 5 days" or "Paid"), days in step, the due date, and amber badges for stuck and
  for missing documents.
- **Card detail**: a summary and service picker, assignee, the quote and payment section (amount,
  "Copy link", mark paid), the document checklist ticks, the legal conflict check and engagement
  fields, notes, the move history, and an "Open chat" link.
- **"Open a file"** can start from the inbox chat details panel (one click, lane and service picked
  there) or from the desk's "Add file" (pick a contact).
- **Phone**: the same as the compact SFS board. Lane chips, one step at a time as a list, and the move
  menu instead of drag.
- **View as staff** is look-only (403 LOOK_ONLY on writes), as on the SFS board.

### 5.5 The AI uses the desk

The agent gets three new tools, appended to the two JurisPrime agents' `agent_configs.tools` by
migration 114, only if they are missing. Each tool's description carries its own rules, so the live
prompts, which staff may have edited in the app, are not rewritten.

- **`look_up_service`**: returns the services that match the client's need, from the list, with the
  fee as listed, the documents and the turnaround.
  - It carries the same "quote exactly, never improve" constraints as `search_knowledge`.
  - For `lawyer_sets` and `staff_confirms` it returns no number, only "a lawyer sets the fee after
    review" or "a colleague will confirm the fee".
- **`open_client_file`**: called once the agent knows the lane and the need.
  - It creates a file in the first step with a one-line summary. For legal enquiries it also stores the
    other party's name for the conflict check.
  - It returns the existing open file instead of a duplicate.
  - It never moves a file past the first step: only people move files.
- **`my_file_status`**: reads the current customer's own open files only, using the contact from
  `ToolContext`.
  - It reads across **both JurisPrime businesses** (the "JurisPrime family"). A chat stays with the
    business it was first routed to, so a one-business read would wrongly answer "no file" for a
    client whose visa file sits on the other desk.
  - It returns the lane, the step in plain words, and the documents still missing.
  - It returns the quote (amount and link) only for non-legal files, and only once a quote has been
    sent.
  - **For legal files it never returns an amount or a link**, even one a lawyer set. It says "a
    colleague will share the fee and payment details".
  - It never returns `other_party`, `notes` or any other client's file.
- **`open_client_file`** also works across the family. If the lane belongs to the sister business, the
  file opens on that business's desk (a visa file asked for in an attestation chat lands on JurisPrime
  Legal's desk).

**Governance** still escalates unsupported claims for both firms. What changes is what counts as
support: the reply checker today counts only `search_knowledge` results. The outputs of
`look_up_service` and `my_file_status` are added to that evidence, so a listed fee or a true file
status is supported, and the payment link in a file status is not flagged as personal data.

**Bookings.** The AI keeps its existing consultation booking. A legal file whose client has an
upcoming booking shows "Booked d Mmm". While that file is before L4, the card also shows
"Booked before conflict check" in amber, so staff run the check before the meeting.

### 5.6 Visa routing

Migration 114 adds visa words to `juris-prime-legal`'s `routing_keywords`, appending only those not
already there, in the 023 append style.
- English: visa, residence visa, employment visa, family visa, investor visa, visa renewal, visa
  cancellation, entry permit, emirates id.
- Arabic: تأشيرة, إقامة, فيزا.

`routing-against-live-keywords.test.mjs` is updated to read 114. Before going live, check the live
keywords of SFS (golden visa) and every other business. Where two businesses share a word, the
existing margin rule shows the menu, which is acceptable.

### 5.7 Copilot

Three fixed questions are added to `bi-copilot.ts`, for desk businesses only:
- `unpaid_quotes`: quotes sent and unpaid, oldest first, with the expired ones flagged;
- `stuck_files`: files in the same step for 7 days or more;
- `files_due`: files due in the next 7 days.

### 5.8 Reliability

- Rules are written once in `packages/shared/src/desks/` and used by both the API and the web.
- Every step id and closing reason is a database check constraint.
- Row-level security on every table, plus named revokes (no DELETE).
- Add-only move history. A race on a move gets 409.
- Migration 114 is safe to run twice and changes no existing table except appending to
  `agent_configs.tools` and `routing_keywords`.
- Tests:
  - node:test source and rule tests;
  - Hono route tests with mocked `@nexus/db`;
  - web render tests;
  - real-database tests that run when the audit test database is set.
  - The SFS board's tests must stay green and unchanged.
- The preview mock (`bacora/.claude/nexus-mock/`) gets a `desk-mock.mjs` so the desk can be checked in
  the private test copy at 375, 1024 and 1366 pixels, as admin and as staff.

### 5.9 Rollout

- It is built in pieces:
  1. services and tables;
  2. the desk screen;
  3. the AI tools, visa routing and copilot.
- Each piece is tested on its own.
- Migration 114 is applied by hand before `deploy.sh`, as with 107–113.
- It goes live only on the owner's "Deploy it".
- After going live, the owner or firm:
  - enters fees in Services;
  - adds staff accounts for JurisPrime Legal;
  - checks the live routing keywords.

## 6. Calls made for the owner (override any)

1. Option 1: a separate desk on the SFS pattern.
2. Litigation stays with ABR; a legal file can close as "passed to ABR (court)".
3. Visa goes to JurisPrime Legal, next to business setup.
4. Attestation lives on the Juris Prime business, with the same desk code.
5. Fees start blank ("a colleague will confirm") until the firm fills them in. The AI never quotes a legal fee.
6. Payments: staff paste a link from any provider and mark the file paid. There is no provider integration yet.
7. The AI opens files at the first step only. Only people move them.
8. Everyone on a business's staff sees its whole desk.
9. "Stuck" means 7 days in one step, and a quote expires after 14 days.
10. One open file per client per lane, and the service is optional.
11. The AI keeps booking consultations, and the card warns when a booking comes before the conflict check.
12. File status and file opening work across both JurisPrime businesses.
13. The AI never relays a legal fee or a legal payment link.
14. The live agent instructions are not rewritten. Once the firm enters fees, a sample reply is tested
    (`dry-run-reply`). If the agent still refuses to quote listed fees, its wording is updated in the
    app's agent settings with the owner's OK.
15. Seeded services have names only, with empty checklists. No document list is guessed.

## 7. Left to the builder

- Exact component split and file names.
- Exact copy on cards and empty states (plain English, the house style).
- Badge colours from the existing tokens.
- The order of fields in card detail.
- Whether the strip counts are computed in SQL or in the API.

## 8. Later phases (outline only; each gets its own design)

- **Phase 2, leads in.**
  - A per-business lead webhook with a secret token (website forms, Google Ads lead form, and TikTok
    and LinkedIn via their webhook or export).
  - A `lead_touches` table holding source, campaign, ad, click id and consent.
  - Duplicate check by phone. A file opens at step 1.
  - Click-to-WhatsApp `referral` data read from the existing webhook.
  - The first message to a new lead needs an approved WhatsApp template.
  - Meta lead ads need the `leads_retrieval` permission through App Review.
- **Phase 3, follow-up loop.** R3 (WhatsApp day 1, 3 and 7) and R4 (quote unpaid: a staff call task
  on day 3, a reminder before expiry), built on `scheduled_messages` and `tasks`. Templates are used
  outside the 24-hour window, opt-out is honoured everywhere, and matter types never appear in a message.
- **Phase 4, ad audiences and offline conversions** (Google Ads API, Meta Marketing API). Needs the
  firm's ad-account access.
- **Phase 5, the weekly ads analyst and cost per paying client.**
