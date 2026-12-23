# Juris Prime AI desk manager — design

Date: 23 Dec 2026. Branch `juris-ai-desk`, cut from live `origin/main` 6128134.
Businesses: the JurisPrime family only (`juris-prime`, `juris-prime-legal`; `inJurisPrimeFamily`). ABR, SFS and Zipicka are untouched.

## 1. Intent

The owner asked: "make juris prime to a full agentic ai system, make all features controlled by ai, be reliable and smart doing this."

Shown a design where the AI runs routine work and a lawyer approves the legal steps with one tap, the owner chose **"AI does everything"**. The AI therefore also decides the legal steps: the conflict decision, engaging a client, and closing a file. That choice is the owner's, made after hearing the risk. This design honours it, and puts reliability into rules, logging, undo and a switch, not into human approval.

Today a person drives every step. The AI only answers chats, quotes non-legal fees, opens a file at its first step, tells a client where their file is, and answers the owner's copilot questions. Follow-ups and the conflict check are rules that create tasks or show a list for staff. After this work, the firm's desk runs itself, and staff do the work only a person can do: the actual legal, visa and attestation work, setting legal fees, and anything the AI hands them because it is unsure.

## 2. Goals

1. **Lead to file, untouched.** Every new enquiry from chat, lead form or ad gets a reply, a lane and service, a file, a conflict check where the lane needs one, and an assigned staff member, with no person involved.
2. **Files move themselves.** The AI moves every file on every lane, the legal lane included, when the step's facts are true, and closes files with the right reason.
3. **The AI keeps the client informed and chases.** It sends the step update, asks for missing documents and payment, and stops when the client replies, pays, or opts out.
4. **Documents reach the file.** Photos and PDFs a client sends on WhatsApp are kept, read by the AI, and ticked off on the file.
5. **The owner gets a morning brief** of what came in, moved, closed, is stuck, and is owed, and which ads brought paying clients.
6. **Reliable.** Every AI action is checked by the existing rules before it happens, logged with its reason, and undoable. One switch per business turns it off.

## 3. Non-goals and limits

- **The AI never gives legal advice and never names a legal fee to a client.** This isn't a feature the AI controls; it's a limit on what a law firm may say (UAE: advice comes from a licensed lawyer). The existing rule stays: a legal file's fee is set by a person, and the client is told "a lawyer sets this fee after reviewing the matter".
- It does no legal, visa or attestation work itself (drafting, filing, government portals).
- No payment provider is added in this round (see §10).
- No change to ABR's litigation desk, SFS, or other businesses' agents.
- No new screens beyond the AI log, the switch and the brief (§7).

**Anti-goals (a failure even if it "works"):**
- Messaging a client who opted out, or more than the caps allow.
- Moving a file past a gate whose facts aren't true.
- Acting on a file in the sister business without its own tenant rules.
- An action nobody can see or undo.
- The AI inventing a payment or a document that didn't arrive.

## 4. Approaches considered

1. **Event-driven tools inside the chat agent.** Give the existing chat agent move, close and chase tools so it acts while answering. Cheap, but it only acts when a client writes. Silent files (no reply, quote expired, documents missing) are never handled. Rejected as the only engine.
2. **A scheduled manager plus event triggers (chosen).** A worker job wakes every 15 minutes and on events (a new message, a new lead, a document received, a staff edit). For each open file it builds the file's facts, asks the model for the next action from a fixed menu, checks that action against the desk rules in code, then does it and logs it. Handles both busy and silent files. Every decision has one shape, so it can be logged, capped and undone in one place.
3. **A full multi-agent system** (separate intake, legal, billing and comms agents talking to each other). More moving parts, harder to make reliable, and no benefit at this firm's size. Rejected.

## 5. How it works

### 5.1 The manager loop

- A new worker queue, `juris-ai-desk`, copies the `desk-followup` pattern: a queue file plus a processor with `withJobHeartbeat("juris-ai-desk")`. It runs on cron every 15 minutes, and also as a job keyed by file id, queued after:
  - an inbound message on a contact with an open file (after the chat reply is sent);
  - a lead form or ad lead;
  - a document being stored (§5.4);
  - a staff edit to the file.
- It runs per business inside `withTenant`. A contact served on the shared number uses `withServingTenant`, as the desk already does.
- **Per file**, it builds a **facts sheet** in code:
  - lane, step and days on the step;
  - the gates' fields: quote, paid amount and date, other party, conflict decision, engagement date, documents in and missing;
  - the last 20 messages;
  - whether the 24-hour window is open, opted-out status and handover status;
  - the assignee, past AI actions on this file, and the quote age.
- It sends the facts sheet to the model and asks for **one structured decision** from a fixed menu (§5.2), with a written reason and a confidence of high, medium or low.
- **Code then checks the decision before acting:**
  - `moveProblem` and `closeProblem` (unchanged rules);
  - caps (§5.6);
  - opt-out and handover;
  - a policy table (§5.5).
- A refused or low-confidence decision becomes a **hand to a person** action: a task for the assignee, or the owner if nobody is assigned, with the AI's reason.
- One decision per file per run. A file that just moved is looked at again on the next event or run. This keeps each step small and visible.

### 5.2 The action menu

| Action | Does | Uses |
|---|---|---|
| `assign` | Sets the file's staff member (§5.3) | `updateFile.assignedEmployeeId` |
| `move` | Next step (or back) | `moveFile` with `{ai:true}` |
| `close` | Close with a reason from the lane's list | `closeFile` with `{ai:true}` |
| `set_facts` | Records facts the AI read from the chat or documents: `otherParty`, `documentsIn`, `engagementSignedOn`, `dueOn` | `updateFile` with `{ai:true}` |
| `conflict_decision` | Runs `deskConflicts`, then records **clear** or **conflict** with reasons (§5.7) | new columns |
| `send_quote` | Non-legal lanes only, and only when the service's fee is one fixed amount: sets the quote from the services list and sends it. A range or "staff confirms" fee is handed to a person (builder-check call). | `updateFile.quoteAed` + send |
| `message_client` | Step update, document request, payment reminder, or a quote follow-up | send helper (§5.6) |
| `hand_to_person` | Task with the reason; pauses the AI on this file until the task is done | tasks |
| `wait` | Nothing to do now; optional "look again after" time | — |

The model never writes SQL and never calls a database function directly. It picks from this menu, and code does the rest. This is the copilot's proven pattern (`bi-copilot.ts`).

### 5.3 Assigning staff

- The AI picks among the business's active staff, by fewest open files, with a preference for staff who have handled that lane before.
- Files and contacts stay with one person: if the contact already has `owner_employee_id`, the file goes to them.
- This fixes the current gap where lead-form files open unassigned.
- The existing `auto_assign` setting is not required: the manager's switch covers it.

### 5.4 Documents from WhatsApp

- When a client sends a photo or PDF on a contact with an open file, the media is fetched from Meta right away (Meta keeps it about 30 days). It is stored in `customer_documents`, which gains an optional `client_file_id`.
- The AI reads the file with Claude's image and PDF input and labels it. Labels come from the lane's document list (`missingDocuments` names). Signed engagement letters and payment receipts count as documents too.
- A label with high confidence ticks the document on the file (`set_facts.documentsIn`). A lower-confidence label leaves the file unticked and adds a note. A signed engagement letter sets `engagementSignedOn` to its date when that date can be read.
- Staff see the stored document on the file and can open it. Size limit: 10 MB, the same as the existing upload.

### 5.5 Legal steps, decided by the AI (owner's choice)

- **Facts taken (L2):** the AI moves here when it has read the matter type and the other party's name from the chat.
- **Conflict check (L3 to L4):** `conflict_decision` (§5.7). If the result is clear, it records the decision and moves on. If the result is a conflict, it closes with reason `conflict` and tells the client politely that the firm can't act. It never names the other client.
- **Consultation booked and held (L4, L5):** uses the existing booking tool and calendar. "Held" is set from the appointment time passing with no cancellation.
- **Engaged (L6):** only when `engagementSignedOn`, `paidAed` and `paidOn` are all true, as today's gate demands. The AI can supply the signed date from a document. **The fee amount and the payment are always entered by a person** (see §3 and the open question in §10).
- **Close:** `completed` when a person marks the matter done (the AI does not judge legal work finished), `not_engaged` after a quote or consultation with no engagement for 21 days, `no_response` after the chase caps are used up, `passed_to_abr` when the matter is litigation (§5.9).

### 5.5a Work steps and outcome closes (builder-check call)

Some steps record work only a person or a government office does: setup B6 Licence in process / B7 Licence issued, visa V6 Applied / V7 Issued, attestation A5 In attestation / A6 Ready, legal L7 Matter in progress, and the closes `completed`, `delivered`, `refused`. No data says these happened, and a wrong "your visa is issued" can't be taken back. **Call: staff move these steps and make these closes (one tap, as today); the AI then tells the client automatically, chases nothing on them, and flags any such file that has sat 7 days.** The AI never moves into or out of them on chat evidence alone.

### 5.9 Passed to ABR (builder-check call)

There is no cross-business handover today, and ABR stays untouched. **Call: the AI closes the file `passed_to_abr`, tells the client a partner litigation firm will contact them, and puts the file on the "AI needs a person" list for the owner to introduce them.** No write into ABR's tenant.

### 5.6 Messaging the client

- One send helper, built from `tellClient`:
  - inside the 24-hour window, a free-text message;
  - outside it, only an approved WhatsApp template (from template sync); with no approved template, the AI waits;
  - the sender is recorded as `ai_agent`.
- **This reverses blueprint rule P1** ("nothing is sent without a person pressing it"). That reversal is the owner's "AI does everything" choice, and it is written here so nobody restores P1 by accident.
- Every outgoing message goes through the existing reply judge (`evaluateOutgoingMessage`). A message the judge flags is not sent; it becomes `hand_to_person`.
- **Caps:**
  - at most 1 chase message per client per day and 4 per file per step;
  - never between 21:00 and 09:00 Dubai time;
  - never to an opted-out contact or a chat on human handover;
  - never more than 30 AI messages per business per hour (a runaway stop).
- The step update uses the step's `plain` sentence, as "Tell the client" does today, with the AI allowed to add one sentence that fits the chat.

### 5.7 Conflict decision

- Runs `deskConflicts` on the other party's name.
- If there are **no matches**, the decision is **clear**.
- The check runs both ways (builder-check call): the other party's name against family clients and other parties (today's `deskConflicts`), **and** the new client's own name against the other party on every family file (a reverse conflict: our new client is someone we act against).
- If there **are matches**, the model gets the matches (names, which business, kind of match, dates, open or closed) and the facts. It decides whether any match is the same person or company in a related matter, and writes the reason.
- **Code rules, not the model's call:**
  - the other party's normalised full name (case, spaces, punctuation ignored) equals the full name of a family client: always a **conflict**;
  - the new client's normalised full name equals the other party on an open family file: always a **conflict**;
  - a match only of kind `other_party` (the same opponent on another file) is never a conflict by itself: the model may still judge it.
- New file columns: `conflict_decision` (clear | conflict), `conflict_reason` (text, staff-only), `conflict_decided_by_ai`. The existing `conflict_checked_at` is stamped.
- The sister business's matches still show only its name (the privacy rule from 22 Dec).

### 5.8 Morning brief

At 08:00 Dubai time, the owner gets a short brief for each Juris business:
- new leads, and where they came from;
- files moved and closed by the AI;
- conflicts found;
- stuck files, and money waiting (quotes unpaid);
- hand-offs waiting for a person;
- yesterday's AI messages count;
- the best ad.

It is shown on the Juris dashboard and also emailed via the existing email report path. Builder's call: reuse the REM email report sender if it fits.

## 6. Reliability rules

1. **Rules in code beat the model.** Gates, close reasons, caps, opt-out, quiet hours and the always-conflict rule are code. The model only picks among actions the code then checks.
2. **Every AI action is logged** in a new table `ai_desk_actions`:
   - columns: `id`, `organization_id`, `file_id`, `action`, `input` (jsonb), `reason`, `confidence`, `result` (done | refused | handed | failed), `refused_why`, `model`, `at`, `undone_at`, `undone_by_*`;
   - append-only for the app role, like `client_file_moves`;
   - `client_file_moves.by_ai` is still set for moves.
3. **Undo.** On the file and in the AI log, staff can undo the AI's last action:
   - a move goes back one step;
   - a close becomes a reopen (staff allowed for AI closes; admin-only stays for human closes);
   - `set_facts` restores the old values, which are kept in `input`;
   - a sent message can't be unsent, so its undo only stops further chasing.
   An undone file is paused for the AI for 48 hours.
4. **Switch.** A new column `organizations.ai_desk_manager` with three values:
   - `off`: the default on deploy.
   - `watch`: the manager decides and logs "would do", but does nothing. This shows the owner its judgement on real files first.
   - `act`: the manager acts.
   The owner sets it on the Juris dashboard. **Recommended rollout: `watch` for 2–3 days, then `act`** (the owner moves the switch; the AI never does).
5. **"AI needs a person" list (builder-check call).** Juris Prime has no staff yet and tasks can only go to staff. Every hand-off is a row in a list on the Juris dashboard that admins see, with the AI's reason; it is also a task for the file's assignee when one exists, and it is counted in the morning brief. Once staff are added, hand-offs go to them first.
6. **Unsure means a person.** Low confidence, model failure, a timeout, or a refused action leads to `hand_to_person`, never a guess. If the model is down, the manager does nothing and the job heartbeat shows it.
7. **One file, one decision at a time.** A per-file lock (advisory lock on the file id) stops two runs racing. `moveFile`'s optimistic `from` check stays.
8. **People win.** If a staff member moves, closes or reassigns a file, the AI leaves that step alone for 30 minutes (it never moves a file straight back). A staff edit of facts (paid, documents, quote, other party) is a trigger instead: the manager looks at the file at once. Any open task on the file assigned by `hand_to_person` pauses the AI on that file.

## 7. What people see

- **Juris dashboard:**
  - the switch (off / watch / act);
  - the morning brief card;
  - an "AI actions" list: today's actions with reason, an Undo button and a "would do" badge in watch mode.
- **File window:**
  - history lines show "AI" with the reason;
  - the conflict decision and its reason;
  - documents the AI stored, with their labels;
  - an Undo button on the last AI action.
- **Staff tasks:** hand-offs from the AI, with its reason.

## 8. Data changes (migration 139)

- `organizations.ai_desk_manager` text check (off | watch | act), default `off`.
- `client_files`: `conflict_decision`, `conflict_reason`, `conflict_decided_by_ai`, `ai_paused_until`, plus `updated_by_ai` (bool).
- `customer_documents.client_file_id` (nullable FK) and `label`.
- New table `ai_desk_actions`, with RLS like the other desk tables, insert and select for the app role, and update only for `undone_*`.
- `desk_followups.kind` check: no new kinds needed. The manager replaces the follow-up tasks for Juris when the switch is `act`, and the old job skips Juris then.
- DB write API: `moveFile`, `closeFile` and `updateFile` accept `DeskBy` (`Actor | {ai:true}`); `logMove` already supports `by_ai`.

## 9. Testing

- **Unit tests** for:
  - the facts sheet builder;
  - the decision checker (every refusal path);
  - caps and quiet hours;
  - the always-conflict rule;
  - undo of each action kind.
- **Database tests** on the local test DB (`C:\CLAUDE CODE\nexus-test-pg`):
  - AI moves, closes and updates log correctly;
  - tenant isolation between the two Juris businesses;
  - append-only log.
- **Model tests** with a stand-in model returning fixed decisions, plus a small set of recorded real-shaped files run against the real model in a manual check (not in CI).
- **Watch mode** on live is the final check before `act`.

## 10. Open questions for the owner

1. **Payments.** Nexus has no payment provider; staff type the paid amount and date. Until a payment is recorded, setup, visa and attestation files stop at their paid step and legal files can't be engaged. Choices: staff tick "paid" with one tap and the AI does the rest; the AI reads payment receipt photos and records the payment when the amount matches the quote; or a payment provider confirms payments automatically (a separate build needing the firm's account).
   **Owner's answer (23 Dec): "Staff tick paid".** A person records the paid amount and date with one tap (the existing fields); the AI never records a payment. A receipt photo is stored and labelled as a document only, and a file whose client says they paid (or sent a receipt) while nothing is recorded goes on the "AI needs a person" list as "check payment". The moment staff tick paid, the manager runs on that file (staff-edit trigger, §5.1) and does the rest: moves it, thanks the client, asks for documents. A payment provider stays a later, separate build.

## 11. Left to the builder

- Prompt wording.
- The exact facts-sheet layout.
- Which model, from the Juris agents' `agent_configs.model` (current Sonnet), with Haiku for document labels if quality allows.
- Queue concurrency.
- Brief layout.
- Undo button placement.
