# Compact admin inbox — the owner's inbox gets the staff-first treatment

Date: 30 Nov 2026. Owner: "fix the ui and ux effect of nexus inbox make it compact and clean",
then "Yes, build it" to the three pieces below. Builds on the staff-first pieces 1–6 (live
26–27 Nov), which left the admin's inbox as it was (my-queue design §2 anti-goal).

## 1. What the admin meets today (preview, sample data, 30 Nov 2026)

- **Laptop (1366px):** four columns — the app rail, an always-open folder panel (business, ten
  folders, Team member, Tags, Channels, Date range), a 330px chat list, the thread. Names cut off;
  each row is four lines (name, "assigned to" line, preview + time, tags), so about six chats fit.
  The thread header wraps onto two rows plus a labels row.
- **Phone (375px):** stage tabs, the "Inbox" title, the business picker and ten folder pills in
  five rows fill the first screen; the first chat starts halfway down. The admin's bottom bar runs
  off the screen with a loose "3"; in a chat the floating "Ask" covers the message box.

## 2. Goals, anti-goals

Goals: the chats come first for the admin too; rows are shorter; nothing the admin can do today
goes away; phone and laptop both. Anti-goals: no folder, filter or action removed; staff's My
queue unchanged except where a rule is shared; no sideways page scroll at 375, 1024, 1366px.

## 3. Approaches (owner's standing rule: take Claude's recommendation)

- **A. Apply the staff-first pattern to the admin, in three pieces** *(chosen)*: fold the panel,
  one row of folder chips, shorter rows; then the thread header; then the phone fixes.
- B. A new inbox layout from scratch — biggest risk on the most-used screen.
- C. Only hide the folder panel — leaves tall rows and the phone problems.

## 4. Piece 1 — the chat list and filters

- `filtersStartOpen(isStaff, stored)`: a stored "open"/"closed" still wins; otherwise **folded for
  everyone** (was: open for an admin).
- **Admin chips:** with the panel folded the admin gets one row of folder chips above the list,
  in this order: Open, Waiting (awaiting), Unread, Late (SLA breached), Follow-up, Unassigned,
  Human-held, Snoozed, Closed, All — each with its count. The row never wraps; it scrolls
  sideways inside itself (thin scrollbar on a laptop). Staff keep their four My queue chips.
- **The panel** (opened by "Filters") holds the View filters; for an admin its folder list is
  left out, because the chips now hold every folder. Staff's panel is unchanged.
- **Business picker** moves from the panel to the start of the stage bar (it picks whose
  pipeline the bar shows), as a compact select; only when there is more than one business.
- **Rows, three lines at most:** name, late timer, unread count and time on line 1; ✓✓ and the
  preview on line 2; a meta line only when there is something to show — who it is assigned to as
  initials ("AK", full name on hover and for screen readers) or "Unassigned", then the reason or
  stage, the first tag and "+N", and the Human / Closed / Follow-up flags. The separate
  "assigned to" line goes. A staff member's own rows still leave the assignee out.

## 5. Piece 2 — the thread header on a laptop (detail settled when built)

The phone's one-row header (piece 3 of staff-first) used at every width: name, call, done, AI
switch, ⋯ for the rest (customer panel, assign, snooze, Not a customer, ask a colleague, labels).

## 6. Piece 3 — the phone (detail settled when built)

The admin's bottom bar fits the screen (as staff's: a few tabs plus Menu); "Ask" moves up so it
never covers the message box while a chat is open.

## 7. Calls I made (owner can change any)

- Admins start folded too; anyone who opens Filters keeps it open (stored per browser).
- Ten chips in one sideways row rather than a "More" dropdown — every folder stays one tap away.
- Initials for the assignee, not the full name, to keep the row to three lines.
- The stage bar stays (it also carries the Live / Reconnecting sign).

## 8. Testing and rollout

Web tests (node:test, source pins and the pure rules in `lib/inbox-layout.ts`), the whole web
suite and typecheck; a look in the preview as admin and as SFS staff at 375, 1024 and 1366px.
Web only, no migration. Each piece deploys only on the owner's "Deploy it".
