# Calendar and task plans (REM piece T) — 16 Dec 2026

## Why
REM CRM sells a calendar (day / week / month, colour labels, done / cancelled /
rescheduled) and tasks with priority, a checklist, several people and progress.
The owner asked for every REM feature in Nexus for SFS. Nexus already had
follow-ups (`tasks`) and appointments (`bookings`) as two lists; this puts both
on one calendar and gives a task a plan.

## What it does
- **Calendar page** (`/deck/calendar`, menu under Work): Day, Week, Month; Back,
  Today, Next. Today is the business's own date from the server, never the
  browser's clock. Week runs Monday–Sunday; month shows whole weeks with days of
  other months dimmed, at most three entries a day and "+N more" (opens the day).
- Each entry: time in the business's zone, title, colour stripe, Urgent / High,
  checklist %, "Moved" if rescheduled, "No show". Done is struck through;
  cancelled and no-show are faded.
- **Who sees what**: staff see their own tasks, tasks they help on, and their own
  appointments; an admin (operator or business admin) sees everyone's.
- **A task's window**: priority (low / normal / high / urgent), colour (red,
  amber, green, blue, purple, grey or none), checklist (≤30 items, ≤140 chars,
  tick / remove / add; progress = share done), helpers (≤10 active staff of the
  same business; the owner is never also a helper), Mark done / Cancel task /
  Open again. Changed by the owner, a helper, or an admin.
- **An appointment's window**: colour; Move to (day, from, to — at most 12 hours,
  confirmed only, never onto a slot the agent already has: "That time is already
  taken"); each move counts (`rescheduled_count`, `rescheduled_at`); Mark done /
  No show / Cancel appointment. The customer is not messaged automatically.

## Data (migration 123)
`tasks`: `priority` (default normal), `label`, `checklist jsonb` (array ≤30),
`helper_employee_ids uuid[]` (≤10, GIN index). `bookings`: `label`,
`rescheduled_count`, `rescheduled_at`. Additive, re-runnable.

## Server
- `GET /api/organizations/:slug/calendar?view=&date=` → `{view, date, today, days, timezone, entries}`;
  fetches a day either side of the range so near-midnight entries are placed by the business's zone.
- `PATCH …/calendar/tasks/:id` (plan), `POST …/calendar/appointments/:id/move`,
  `PATCH …/calendar/appointments/:id` (label). Status changes keep using
  `PATCH /api/tasks/:id` and `PATCH /api/bookings/:id`.

## Not in this piece
- Drag-and-drop on the calendar (the Move fields do the same job on a phone).
- Hour-by-hour time grid; entries are listed in time order per day.
- Showing priority / checklist on the old Follow-ups list (the calendar window is where they are set).
- Sending the customer the new time when an appointment moves.

## Calls made while building
- Rescheduling is a move of a confirmed appointment, counted on the row, not a new status.
- Helpers see the task on their calendar and can change its plan and mark it done.
- Colour labels are six fixed colours, not free text, so they look the same for everyone.
