# Juris Prime dashboard, REM style (19 Dec 2026)

Owner: "make the dashboard for juris prime like rem crm". Standing rule: take
the recommended option and proceed; deploy only on "Deploy it".

## Why

SFS has REM's dashboard (17 Dec). Juris Prime and Juris Prime Legal have none:
staff land on My Day and the admin home shows SFS. Their work lives in the
Client Desk (files moving through lane steps, quotes, fees, due dates) and the
inbox, so their dashboard is built from those, not from leads (they have none).

## Approaches

1. **Reuse REM's leads dashboard as is.** Juris Prime has 0 leads, so every card
   would be empty. Rejected.
2. **A desk dashboard in REM's look (chosen).** Same cards, same CSS, same
   period picker; figures come from client files, chats and appointments.
3. One generic dashboard for every business. Bigger, and SFS's is already live
   and tested. Rejected for now.

## What it shows

- Head: greeting, date, Period (7 / 30 / 90 days), Refresh now.
- Needs you now: customers waiting for a reply, unpaid quotes, overdue files,
  stuck files (7+ days in one step), files due today.
- Seven figure cards: Open files, New files, Avg. first reply, Completed,
  Fees collected, Quotes unpaid (AED), Customers waiting. Each with the prior
  period's change where it compares, and a daily trend line.
- Today's agenda (appointments and tasks), File pipeline (open files by lane and
  step), Services (open files and fees per service).
- Due soon: overdue and next-7-days files, oldest date first.
- Live activity (last 7 days of files opened, moved, closed, reopened) and the
  team (files moved, completed and fees per person, last active).
- Funnel for files opened in the period: Opened, Quoted, Paid, Completed.
- This month: fees collected, files completed, files opened.

Everyone in a desk business sees the whole desk (as the desk itself does);
reply times and waiting customers are the person's own for staff.

## Where

- Staff of Juris Prime / Juris Prime Legal: their home page, above My Day.
- Admin home: a business switch above the dashboard (SFS International,
  Juris Prime, Juris Prime Legal); SFS keeps REM's dashboard.
- API: `GET /api/organizations/:slug/desk/dashboard?days=30`.

No migration: reads only.
