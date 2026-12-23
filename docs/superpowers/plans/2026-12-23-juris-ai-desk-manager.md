# Juris Prime AI Desk Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI desk manager that runs the JurisPrime client desk itself — assigns, moves, closes, decides conflicts, quotes fixed fees, messages and chases clients, files WhatsApp documents, and sends a morning brief — with every action checked by code rules, logged, undoable, and behind an off / watch / act switch.

**Architecture:** Pure decision rules in `@nexus/shared`; facts, log and undo in `@nexus/db`; the model call in `@nexus/agents` (picks one action from a fixed menu, as `bi-copilot.ts` does); an API service runs one file at a time (lock → facts → decide → check → act → log), fed by a 15-minute BullMQ cron plus per-file jobs queued on events. Web adds one dashboard card and file-window lines.

**Tech Stack:** TypeScript monorepo (Hono API, BullMQ worker, Next.js web, Postgres with RLS), Anthropic SDK 0.32.1 via `completeText`, node:test.

**Spec:** `docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md`

## Global Constraints

- JurisPrime family only (`juris-prime`, `juris-prime-legal`; `inJurisPrimeFamily(slug)`). Every new entry point returns null / 404 / no-op for any other business. ABR, SFS, Zipicka behave exactly as before.
- Migration is `packages/db/migrations/139-juris-ai-desk.sql`, additive and safe to re-run (`if not exists`, `drop constraint if exists` before `add`), with explicit `revoke` on new tables as migration 138 does; app role gets no DELETE and no UPDATE on `ai_desk_actions` except the `undone_*` columns.
- Switch `organizations.ai_desk_manager` ∈ `off | watch | act`, default `off`. Only a person changes it. `watch` logs decisions with `result = 'watched'` and changes nothing and sends nothing.
- The AI never records `paidAed` / `paidOn`, never sets or names a legal-lane fee, never moves into or out of a work step (setup B6, B7; visa V6, V7; attestation A5, A6; legal L7) and never closes `completed`, `delivered` or `refused`.
- Message caps: ≤1 AI chase message per contact per Dubai day; ≤4 AI messages per file per step; none 21:00–09:00 Asia/Dubai; none to an opted-out contact or a chat in human handover / `ai_paused_until`; ≤30 AI messages per business per rolling hour. WhatsApp only; outside the 24-hour window the AI waits (plan call: no template sends in this build — the spec allows waiting when no template is approved).
- Every outgoing AI message passes `evaluateOutgoingMessage`; a flagged message is not sent and becomes `hand_to_person`.
- Strict conflict rules (code, not model): other party's normalised full name = a family client's normalised full name → conflict; new client's normalised full name = other party on an open family file → conflict; `other_party`-only matches are never a conflict by themselves. Normalise = lowercase, strip punctuation, collapse spaces.
- Staff move/close/reassign → AI leaves that file's step alone for 30 minutes. Staff fact edits (paid, documents, quote, other party) queue the file at once. An undone AI action pauses the AI on that file for 48 hours. An open hand-off pauses it until resolved.
- Confidence `low`, model failure, timeout, unparseable output, or a refused check → `hand_to_person`. Never a guess.
- Copy rules: English only; client messages never name another client; a conflict close tells the client only that the firm cannot act on this matter.
- Edit CRLF files (e.g. `apps/web/lib/api.ts`, `apps/api/src/index.ts`, `packages/db/src/index.ts`) with Python `newline=''`, never sed.
- API tests: `cd apps/api && node --import tsx --experimental-test-module-mocks --test --test-concurrency=1 test/<file>.test.mjs`, DB tests need `AUDIT_TEST_OWNER_URL` / `AUDIT_TEST_APP_URL` (local DB `C:\CLAUDE CODE\nexus-test-pg`, port 55436). Web: `cd apps/web && npm test`. Typecheck: `npm run typecheck` at root. Baseline: 16 API failures exist before this work; the count must not grow.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Two runs (cron + event) for the same file at once → exactly one decision acts; the other sees the lock and does nothing (Task 6 test `two runs on one file act once`).
2. A file in the sister JurisPrime business (shared number) → facts and writes run under that file's own business tenant, never the other's (Task 4 test `facts for a sister-business file read under its own tenant`).
3. The model returns an action for a file that closed or moved since the facts were read → `moveFile`'s optimistic `from` refuses; logged `refused`, no message sent (Task 6 test `stale decision is refused and sends nothing`).
4. A client sends ten photos in one minute → ten documents stored, one manager run queued per file (job id deduplicated), not ten (Task 8 test `burst of media queues one run`).
5. Switch flipped to `off` while jobs are queued → queued jobs do nothing (Task 6 test `off at run time does nothing`).

---

### Task 1: Migration 139

**Files:**
- Create: `packages/db/migrations/139-juris-ai-desk.sql`
- Modify: `packages/db/schema.sql` (if the repo keeps it in step — the drift check compares it; follow how 138 did it)
- Test: `apps/api/test/juris-ai-desk-tables.test.mjs`

**Interfaces:**
- Produces: `organizations.ai_desk_manager text not null default 'off'` check in (off, watch, act); `client_files.conflict_decision text` check in (clear, conflict), `conflict_reason text` (≤2000), `conflict_decided_by_ai boolean not null default false`, `ai_paused_until timestamptz`, `updated_by_ai boolean not null default false`, `ai_hold_until timestamptz` (the 30-minute staff hold); `customer_documents.client_file_id uuid references client_files(id) on delete set null`, `label text` (≤80); table `ai_desk_actions (id uuid pk, organization_id uuid not null fk, file_id uuid fk client_files on delete cascade, action text not null check in (assign, move, close, set_facts, conflict_decision, send_quote, message_client, hand_to_person, wait), input jsonb not null default '{}', reason text not null, confidence text not null check in (high, medium, low), result text not null check in (done, refused, handed, failed, watched), refused_why text, model text, at timestamptz not null default now(), undone_at timestamptz, undone_by_employee_id uuid fk employees, undone_by_admin_id uuid, resolved_at timestamptz)`; index on (organization_id, at desc) and (file_id, at desc); RLS policy as 138's tables.

- [ ] **Step 1: Write the failing test** — `juris-ai-desk-tables.test.mjs` with tests: `139 adds the switch defaulting to off` (insert an org, read `ai_desk_manager` = 'off'; update to 'bogus' throws check violation); `ai_desk_actions is append-only for the app role` (as app role: insert ok, `delete` throws permission denied, `update ... set reason` throws, `update ... set undone_at = now()` succeeds); `ai_desk_actions is tenant-scoped` (row of org A invisible under `app.current_org` = org B); `customer_documents links to a file` (insert with `client_file_id`, delete the file row as owner → link set null); `139 runs twice cleanly` (apply file twice as owner, no error).
- [ ] **Step 2: Run it** — Expected: FAIL (column/table does not exist).
- [ ] **Step 3: Write the migration** per Interfaces; column-level `grant update (undone_at, undone_by_employee_id, undone_by_admin_id, resolved_at) on ai_desk_actions to nexus_app`.
- [ ] **Step 4: Apply to the local test DB and run the test** — Expected: PASS.
- [ ] **Step 5: Commit** — `git add packages/db/migrations/139-juris-ai-desk.sql apps/api/test/juris-ai-desk-tables.test.mjs (+schema.sql)`; message "Migration 139: AI desk manager switch, log and file links".

### Task 2: Desk writes accept the AI as actor

**Files:**
- Modify: `packages/db/src/client-desk.ts` (`updateFile`, `moveFile`, `closeFile`, `reopenFile`, `fileHistory`, `DeskFile` read)
- Modify: `packages/db/src/desk-growth.ts` (`markClientTold` unchanged; no other change)
- Test: `apps/api/test/juris-ai-desk-writes.test.mjs`

**Interfaces:**
- Consumes: Task 1 columns.
- Produces: `updateFile(org, by: DeskBy, id, fields)`, `moveFile(org, by: DeskBy, id, {from,to})`, `closeFile(org, by: DeskBy, id, {reason})` — `{ai:true}` writes set `updated_by_ai = true` and null `updated_by_*`; person writes set `updated_by_ai = false` and, for move/close/`assignedEmployeeId`, set `ai_hold_until = now() + 30 min`. `reopenFile(org, actor: {adminId} | {employeeId}, id)` — an employee may reopen only a file whose last close move has `by_ai = true`. `updateFile` with `{ai:true}` refuses (`{refused}`) any of `paidAed`, `paidOn`, `paymentLink`, and `quoteAed` on a lawyer lane. `DeskFile` gains `conflictDecision`, `conflictReason` (staff readers only), `conflictDecidedByAi`, `aiPausedUntil`, `aiHoldUntil`. New `setConflictDecision(org, by: DeskBy, id, {decision: "clear"|"conflict", reason: string}): Promise<DeskFile | Refused | null>` stamps `conflict_checked_at` and `conflict_decided_by_ai`.

- [ ] **Step 1: Write the failing tests** — `AI moves a file and history says AI` (open as AI, `moveFile(org,{ai:true},id,{from:"A1",to:"A2"})` after setting a quote as a person → moved; `fileHistory` last line by "AI"); `AI may not record a payment` (`updateFile(org,{ai:true},id,{paidAed:500,paidOn:"2026-12-23"})` → `{refused}` and row unchanged); `AI may not set a legal fee` (legal-lane file, `quoteAed` → refused); `a person's move holds the AI for 30 minutes` (`aiHoldUntil` ≈ now+30m); `staff can reopen an AI close but not a person's close`; `setConflictDecision records clear and stamps the check` (`conflictCheckedAt` set, `conflictDecidedByAi` true); `the gates still apply to the AI` (AI move A1→A3 with no paid → `{refused}` with the existing gate words).
- [ ] **Step 2: Run** — Expected: FAIL (type/arg mismatch or refusals missing).
- [ ] **Step 3: Implement** the signature changes; update every existing caller (routes pass `Actor`, which is still a `DeskBy`); keep `logMove`'s `by_ai`.
- [ ] **Step 4: Run this test, the existing desk tests (`the-client-desk-*.test.mjs`, `juris-desk-follows-up.test.mjs`) and `npm run typecheck`** — Expected: PASS.
- [ ] **Step 5: Commit** — "Desk writes take the AI as actor, with its limits in the data layer".

### Task 3: The decision rules (pure)

**Files:**
- Create: `packages/shared/src/desks/ai-manager.ts`; export from `packages/shared/src/desks/index.ts`
- Test: `apps/api/test/juris-ai-desk-rules.test.mjs`

**Interfaces:**
- Produces:
  - `type AiAction = "assign"|"move"|"close"|"set_facts"|"conflict_decision"|"send_quote"|"message_client"|"hand_to_person"|"wait"`
  - `type AiDecision = { action: AiAction; reason: string; confidence: "high"|"medium"|"low"; to?: string; closeReason?: string; employeeId?: string; facts?: { otherParty?: string; documentsIn?: string[]; engagementSignedOn?: string; dueOn?: string }; message?: string; messageKind?: "step_update"|"documents"|"payment"|"quote_followup"|"conflict"|"abr"; lookAgainAfter?: string }`
  - `type FileFacts` (built in Task 4): `{ fileId, organizationId, businessSlug, lane: LaneId, step, closed: boolean, daysOnStep, quoteAed, quoteSentAt, paidAed, paidOn, otherParty, conflictCheckedAt, conflictDecision, engagementSignedOn, documentsIn: string[], documentsMissing: string[], assignedEmployeeId, contactName, contactOwnerEmployeeId, optedOut: boolean, handover: boolean, aiPausedUntil, aiHoldUntil, windowOpen: boolean, aiMessagesToday: number, aiMessagesThisStep: number, aiMessagesBusinessLastHour: number, openHandOff: boolean, service: { id, name, feeKind, feeAed } | null, recentMessages: {from:"client"|"business", text, at}[], conflictMatches: DeskConflictMatch[] | null, reverseMatches: { name: string; fileId: string; open: boolean }[] | null, staff: { id, name, openFiles: number, lanesHandled: LaneId[] }[], appointment: { at: string; cancelled: boolean } | null }`
  - `WORK_STEPS: Record<LaneId, string[]>` = setup ["B6","B7"], visa ["V6","V7"], attestation ["A5","A6"], legal ["L7"], litigation [].
  - `PERSON_ONLY_CLOSES = ["completed","delivered","refused"]`
  - `checkDecision(facts: FileFacts, d: AiDecision, now: Date): { ok: true } | { refused: string }` — order: closed/paused/hold/handover/open-hand-off → refuse (except `wait`); low confidence → refuse "unsure"; work-step and person-only-close rules; `send_quote` only non-legal lane with `service.feeKind === "fixed"`; `set_facts` never carries payment keys; `message_client` caps and quiet hours (`isQuietHour(now)`), `windowOpen`, opt-out; `move` / `close` run `moveProblem` / `closeProblem` with facts mapped to the file shape.
  - `strictConflict(facts): { conflict: true; why: string } | null` — the two code rules from Global Constraints.
  - `normaliseName(s: string): string`
  - `isQuietHour(now: Date): boolean` — Asia/Dubai 21:00–08:59.
  - `dubaiDay(now: Date): string` — `YYYY-MM-DD` in Asia/Dubai.

- [ ] **Step 1: Write the failing tests** — one test per refusal path, e.g. `refuses a move into a work step` (setup file at B5, `{action:"move",to:"B6",confidence:"high"}` → refused); `refuses a person-only close`; `refuses low confidence`; `refuses a quote on a range fee`; `refuses a second chase on the same Dubai day` (`aiMessagesToday:1`); `refuses at 21:30 Dubai and allows at 09:00` (`new Date("2026-12-23T17:30:00Z")` quiet, `"2026-12-24T05:00:00Z"` not); `refuses when the window is closed`; `refuses at 30 business messages this hour`; `refuses payment keys in set_facts`; `allows wait even when paused`; `strictConflict flags opponent who is our client` (match `{how:"client", name:"Ahmed  Al-Rashid"}` vs otherParty "ahmed al rashid" → conflict); `strictConflict flags our client named as an opponent on an open file`; `strictConflict ignores an other_party-only match`; `a move through a gate uses the existing gate words` (A2→A3 no payment → refused text equals `moveProblem`'s).
- [ ] **Step 2: Run** — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** per Interfaces (no I/O).
- [ ] **Step 4: Run** — Expected: PASS; typecheck clean.
- [ ] **Step 5: Commit** — "AI desk manager: decision rules".

### Task 4: Facts, log, undo and lists (DB)

**Files:**
- Create: `packages/db/src/ai-desk.ts`; export from `packages/db/src/index.ts` (CRLF)
- Test: `apps/api/test/juris-ai-desk-data.test.mjs`

**Interfaces:**
- Consumes: Task 1, Task 2, Task 3 types; `deskConflicts` (desk-growth.ts); `openWindowConversations`; `fileHistory`.
- Produces:
  - `getAiDeskMode(org): Promise<"off"|"watch"|"act">`, `setAiDeskMode(org, mode, by: Actor): Promise<void>` (refuses non-family orgs by returning without change and the route 404s)
  - `filesToManage(org, now): Promise<string[]>` — open files of the org, not paused, not on hold, ordered by oldest last AI look.
  - `buildFileFacts(org, fileId, now): Promise<FileFacts | null>` — reads under the file's own tenant (`withTenant(org)`; the contact via `withServingTenant` as the desk does); `recentMessages` last 20 of the contact's latest conversation; `reverseMatches` from a new `reverseConflicts(org, fileId)` (client name vs `other_party` across the family via `acrossEveryBusiness`, normalised whole-name equality and word overlap ≥2).
  - `recordAiAction(org, row: { fileId, action, input, reason, confidence, result, refusedWhy?, model? }): Promise<string>` (returns id)
  - `aiActions(org, opts: { since: Date; limit: number }): Promise<AiActionRow[]>`; `aiNeedsPerson(org): Promise<AiActionRow[]>` (result `handed`, `resolved_at` null); `resolveHandOff(org, actionId, by: Actor)`
  - `undoAiAction(org, actionId, by: Actor): Promise<{ undone: true } | { refused: string } | null>` — move → move back one step (as the person, through `moveFile`); close → `reopenFile`; set_facts / conflict_decision → restore `input.before`; assign → restore previous assignee; message_client → only marks undone; sets `client_files.ai_paused_until = now()+48h`; refuses if not the file's latest AI `done` action.
  - `withFileLock<T>(fileId, fn: () => Promise<T>): Promise<T | "locked">` — `pg_try_advisory_xact_lock(hashtext(fileId))`.

- [ ] **Step 1: Write the failing tests** — `facts carry the gates, documents and caps` (seed a visa file with quote, two AI messages today → `aiMessagesToday` 2, `documentsMissing` from the lane list); `facts for a sister-business file read under its own tenant` (file in juris-prime, contact on the juris-prime-legal number → facts built, no RLS error, no row from the other org); `reverse conflict finds our client named as an opponent`; `undo a move goes back and pauses the AI 48 hours`; `undo refuses an older action`; `needs-person lists unresolved hand-offs only`; `setAiDeskMode refuses SFS`; `two locks on one file: second gets "locked"`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS; typecheck clean.
- [ ] **Step 5: Commit** — "AI desk manager: facts, action log, undo, hand-off list".

### Task 5: The decider (model call)

**Files:**
- Create: `packages/agents/src/desk-manager.ts`; export from `packages/agents/src/index.ts`
- Test: `apps/api/test/juris-ai-desk-decider.test.mjs`

**Interfaces:**
- Consumes: `FileFacts`, `AiDecision`, `LANES`; `completeText` (anthropic-text.ts).
- Produces: `decideNextAction(facts: FileFacts, opts?: { model?: string; complete?: typeof completeText }): Promise<{ decision: AiDecision; model: string } | null>` — one `completeText` call (`maxTokens` 700, `timeoutMs` 25000, model = `opts.model ?? process.env.NEXUS_DESK_MANAGER_MODEL ?? "claude-sonnet-5"`); system prompt states the menu, the lane's steps with `plain` text, the never-rules from Global Constraints, and asks for a single JSON object; facts are serialised without `conflictReason`/notes; output parsed with a strict shape check (unknown action, missing reason, bad confidence → null). `labelDocument` is NOT here (Task 7).
- Produces: `conflictJudgement(facts, opts?) : Promise<{ conflict: boolean; reason: string; confidence: "high"|"medium"|"low" } | null>` — used only when `strictConflict` returned null and there are matches.

- [ ] **Step 1: Write the failing tests** (inject `complete` stub) — `parses a move decision`; `returns null on prose, unknown action, or missing reason`; `returns null when the model fails` (stub returns null); `the prompt names the never-rules` (captured system text contains "Never record a payment" and "Never give legal advice"); `the prompt leaves out the conflict reason and notes`; `conflictJudgement parses a clear judgement`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — "AI desk manager: decider".

### Task 6: The runner (one file, end to end)

**Files:**
- Create: `apps/api/src/services/ai-desk-runner.ts`
- Create: `apps/api/src/lib/ai-send.ts`
- Modify: `apps/api/src/lib/tell-client.ts` (accept `senderType: "human_agent" | "ai_agent"`, default human)
- Test: `apps/api/test/juris-ai-desk-runner.test.mjs`

**Interfaces:**
- Consumes: Tasks 2–5; `evaluateOutgoingMessage` (as processor.ts calls it); `tellClient`; `listServices`; `createTask` (as desk-growth.ts uses it).
- Produces:
  - `sendAsAi(org, fileId, text): Promise<{ sent: true } | { held: string }>` — judge first; flagged → `{held}`; then `tellClient({ ..., sender: {id:null,name:"AI",employeeId:null}, senderType:"ai_agent" })`; on success `markClientTold` when the message is a step update.
  - `manageFile(org, fileId, now = new Date(), deps = defaultDeps): Promise<{ result: "done"|"refused"|"handed"|"failed"|"watched"|"skipped"; action?: AiAction }>` — `getAiDeskMode` (off → skipped); `withFileLock` ("locked" → skipped); `buildFileFacts`; if `conflictMatches`/`reverseMatches` present and no decision yet and step is the lane's conflict step: `strictConflict` → else `conflictJudgement`; otherwise `decideNextAction`; `checkDecision`; refused or null → `hand_to_person` (creates a task for the assignee if any, records `handed`); watch → record `watched`, stop; act → execute: assign→`updateFile({ai:true},{assignedEmployeeId})`; move→`moveFile`; close→`closeFile` then the close message (conflict / abr wording); set_facts→`updateFile` with `input.before` saved; conflict_decision→`setConflictDecision` (conflict → also `closeFile(...,"conflict")`); send_quote→`updateFile({quoteAed: service.feeAed})` then quote message; message_client→`sendAsAi`; wait→record only. Record `done` / `refused` (stale optimistic move) / `failed` (thrown error, logged, never rethrown).
  - Assignment pick when the model chooses `assign` without `employeeId` or with one not in `facts.staff`: contact owner if any, else fewest `openFiles`, ties to most `lanesHandled` match.
  - `deps` = `{ decide, judge, send, now }` for tests.

- [ ] **Step 1: Write the failing tests** (stubs for decide/judge/send; real DB) — `off at run time does nothing`; `watch records would-do and changes nothing`; `act moves the file and logs done`; `stale decision is refused and sends nothing` (move the file as a person between facts and act → `refused`, send stub never called); `two runs on one file act once` (`Promise.all` of two `manageFile` → one `done`, one `skipped`); `unsure becomes a hand-off task`; `a judge-flagged message is held and handed`; `a strict conflict closes the file and sends the conflict wording without naming anyone` (sent text has no match name); `a range fee is handed, not quoted`; `a thrown error is logged failed and does not throw`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, plus existing `the-client-desk-door.test.mjs`** (tell-client route still sends as a person) — Expected: PASS.
- [ ] **Step 5: Commit** — "AI desk manager: runner and AI sending".

### Task 7: Documents from WhatsApp

**Files:**
- Create: `packages/agents/src/document-label.ts` (export from index)
- Create: `apps/api/src/services/ai-desk-documents.ts`
- Modify: `packages/db/src/agreements.ts` (`addDocument` accepts optional `clientFileId`, `label`, and an AI uploader with both uploader columns null)
- Test: `apps/api/test/juris-ai-desk-documents.test.mjs`

**Interfaces:**
- Produces: `labelDocument(input: { bytes: Uint8Array; mime: string; labels: string[] }, opts?: { client?: unknown }): Promise<{ label: string | null; confidence: "high"|"medium"|"low"; signedOn?: string } | null>` — one Anthropic Messages call with an `image` or `document` (PDF) content block, model `NEXUS_DOC_LABEL_MODEL ?? "claude-haiku-4-5"`; label must be one of `labels` + `"signed engagement letter"`, `"payment receipt"`, else null.
- Produces: `fileInboundDocument(input: { organizationId: string; conversationId: string; messageId: string; contactId: string }, deps?): Promise<{ stored: boolean; fileId?: string; label?: string | null }>` — only for JurisPrime family orgs with mode ≠ off and an open file for the contact; `getInboundMediaRef` → `downloadWhatsAppMedia`; skips mime outside pdf/jpeg/png/webp or > 10 MB; `addDocument(... kind "client document", clientFileId)`; `labelDocument` with the lane's document names; in `act` mode a high-confidence label adds it to `documentsIn` (`updateFile({ai:true})`) and a signed engagement letter with `signedOn` sets `engagementSignedOn`; a payment receipt never sets payment, it records a `hand_to_person` "check payment" row; returns `fileId` so Task 8 can queue a run.

- [ ] **Step 1: Write the failing tests** (mock `downloadWhatsAppMedia` and the label client) — `stores a passport photo and ticks it`; `a low-confidence label stores but does not tick`; `a receipt asks a person to check payment and records no payment`; `watch mode stores and labels but does not tick`; `ignores a 12 MB file and a .docx`; `does nothing for SFS`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, plus the existing agreements/document tests** — Expected: PASS.
- [ ] **Step 5: Commit** — "AI desk manager: WhatsApp documents reach the file".

### Task 8: Queue, worker and triggers

**Files:**
- Create: `apps/api/src/queue/juris-ai-desk-queue.ts`, `apps/api/src/queue/juris-ai-desk-processor.ts`
- Modify: `apps/api/src/worker.ts`; `apps/api/src/queue/processor.ts` (after the reply is sent, and after an inbound media message is recorded); `packages/db/src/lead-capture.ts` caller site in the API (where a lead form opens a file) or the route that calls it; `apps/api/src/routes/client-desk.ts` (after PATCH / move by a person); `packages/db/src/desk-growth.ts` (`runDeskFollowUps` skips orgs whose `ai_desk_manager = 'act'`)
- Test: `apps/api/test/juris-ai-desk-queue.test.mjs`

**Interfaces:**
- Produces: `JURIS_AI_DESK_QUEUE = "juris-ai-desk"`; `scheduleJurisAiDesk()` — repeat `{ pattern: "*/15 * * * *" }` job "sweep"; `queueFileRun(organizationId, fileId, delayMs = 0)` — job id `file:${fileId}` (BullMQ drops duplicates while one waits), attempts 1; processor: "sweep" → for each family org with mode ≠ off, `filesToManage` → `queueFileRun`; "file" → `manageFile`; wrapped in `withJobHeartbeat("juris-ai-desk")`; worker concurrency 2.
- Triggers call `queueFileRun` only for family orgs with an open file on the contact; inbound media first calls `fileInboundDocument` then queues.

- [ ] **Step 1: Write the failing tests** (mock the queue `add`) — `sweep queues open files of watch/act businesses only`; `burst of media queues one run` (ten media messages → `add` called with the same job id; queue mock dedups by id → one job); `a person's PATCH queues the file`; `follow-up tasks stop for Juris in act mode` (`runDeskFollowUps` creates none for an act org, still for watch/off).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, plus `juris-desk-follows-up.test.mjs`** — Expected: PASS.
- [ ] **Step 5: Commit** — "AI desk manager: queue, worker and triggers".

### Task 9: Morning brief

**Files:**
- Modify: `packages/db/src/ai-desk.ts` (add `morningBrief`)
- Create: `apps/api/src/services/ai-desk-brief.ts`; cron in `juris-ai-desk-queue.ts` (`pattern: "0 4 * * *"` = 08:00 Dubai)
- Test: `apps/api/test/juris-ai-desk-brief.test.mjs`

**Interfaces:**
- Produces: `morningBrief(org, now): Promise<{ date: string; newLeads: number; leadsBySource: {source:string;count:number}[]; moved: number; closed: number; conflicts: number; stuck: number; unpaidQuotes: { count: number; aed: number }; needsPerson: number; aiMessages: number; bestAd: { name: string; paidClients: number } | null }>` (yesterday, Dubai day); `sendMorningBrief(org)` — renders text + simple HTML and sends to the business's lead-report recipients through `resolveCampaignMailbox` / `sendFromMailbox` (as `lead-report-mail.ts`); no recipients or mailbox error → logged, not thrown.
- [ ] **Step 1: Write the failing tests** — `brief counts yesterday's AI moves, closes, conflicts and hand-offs`; `brief uses the Dubai day` (an action at 2026-12-22T21:00Z counts on 23 Dec); `send without recipients does not throw`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** — "AI desk manager: morning brief".

### Task 10: API routes

**Files:**
- Create: `apps/api/src/routes/juris-ai-desk.ts`; mount in `apps/api/src/index.ts` (CRLF) beside `jurisGrowthRoute`
- Test: `apps/api/test/juris-ai-desk-door.test.mjs`

**Interfaces:**
- Produces (all under `/api/organizations/:slug/desk/ai`, 404 for non-family slugs, session required):
  - `GET /mode` → `{ mode }` (staff and admins); `PUT /mode` body `{ mode }` → admins only (owner or business admin), 400 on other values.
  - `GET /actions?since=today` → `{ actions: AiActionRow[] }` (newest first, max 200).
  - `POST /actions/:id/undo` → `{ undone: true }` | 409 `{ error }`; staff and admins (not "view as staff").
  - `GET /needs-person` → `{ items }`; `POST /needs-person/:id/resolve` → `{ resolved: true }`.
  - `GET /brief` → `morningBrief` for yesterday.
- [ ] **Step 1: Write the failing tests** — `SFS gets 404 on every AI route`; `staff can read but not change the mode` (403); `admin sets watch` (then GET returns watch); `bad mode is 400`; `undo of an older action is 409 with words`; `view as staff cannot undo` (403).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — Expected: PASS; typecheck clean.
- [ ] **Step 5: Commit** — "AI desk manager: API".

### Task 11: Screens

**Files:**
- Create: `apps/web/app/dashboard/ai-desk-card.tsx`
- Modify: `apps/web/app/dashboard/desk-dashboard.tsx` (render the card for JurisPrime family only), `apps/web/app/deck/desk/file-detail.tsx` (AI lines with reason, conflict decision, AI-stored documents with labels, Undo on the latest AI action), `apps/web/lib/api.ts` (CRLF: `getAiDeskMode`, `setAiDeskMode`, `getAiDeskActions`, `undoAiDeskAction`, `getAiNeedsPerson`, `resolveAiNeedsPerson`, `getAiDeskBrief`), the dashboard CSS file the card's neighbours use
- Test: `apps/web/test/juris-ai-desk-card.test.mjs` (follow the existing web test style for `where-clients`)

**Interfaces:**
- Card shows: the switch as three buttons "Off" / "Watch" / "Act" (admins only can press; staff see the current mode as text), one line under it: Off "The AI desk manager is off.", Watch "Watching: the AI shows what it would do and changes nothing.", Act "Acting: the AI runs the desk. Every action can be undone."; the brief (yesterday) as tiles; "AI needs a person" list with Resolve; "Today's AI actions" with reason, a "Would do" badge for `watched`, and Undo.
- [ ] **Step 1: Write the failing tests** — `card renders the three mode buttons for an admin and text for staff`; `watched actions show "Would do"`; `undo calls the API and removes the button`; `card is absent for SFS`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run `npm test` in apps/web and `npm run typecheck`** — Expected: PASS.
- [ ] **Step 5: Commit** — "AI desk manager: dashboard card and file window".
