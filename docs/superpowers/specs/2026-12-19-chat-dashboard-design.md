# Zipicka and ABR dashboards, REM style (19 Dec 2026)

Owner: "make it separate dashboard for all the business". SFS has REM's leads
dashboard, Juris Prime and Juris Prime Legal the Client Desk one. Zipicka and
ABR have no leads board and no desk: their work is chats, customers,
appointments and tasks, so their dashboard is built from those.

Owner, mid-task: "add also logo at the head for each business dashboard so we
can see what business is that just be creative" - every dashboard now opens
with its business's mark (drawn in `apps/web/app/dashboard/business-brand.tsx`):
Zipicka a shopping bag with a Z, Juris Prime a notary seal, Juris Prime Legal
the scales of justice, SFS a skyline, ABR a shield with a gavel. The switch
chips carry the small mark too.

## What live has (read-only count, 19 Dec, by the business that served the chat)

Zipicka 160 chats, ABR 2, Juris Prime 72, SFS 2,802 (2,507 of them bulk sends
nobody answered). ABR has no staff, appointments or tasks yet, so its
dashboard is mostly calm empty cards until it is used.

## What it shows

- Head: logo and business, greeting, date, Period (7 / 30 / 90), Refresh now.
- Needs you now: new customers nobody answered, customers waiting (each person
  counted once), tasks past due, appointments today, open chats with nobody on them.
- Seven figures: New chats, New customers, Avg. first reply, Replied in time
  (% within the inbox target), Messages in, Appointments, Customers waiting.
- Today's agenda, Where chats come from (channel, from an ad), When customers
  write (24 hours, the business's clock).
- Tasks due (past due, then 7 days), Team replies (admins) or this month (staff).
- Live activity (new chats, appointments booked, tasks done, chats closed).
- Funnel: started, answered by a person, booked, became a customer. This month.

A chat is the business's when `coalesce(routed_organization_id, organization_id)`
is the business and the customer has written (`first_inbound_at`), as the inbox
counts. Messages by `serving_organization_id`. Admins and business admins see the
whole business; staff their own chats, appointments, tasks and reply times.

## Where

- Admin home: the business switch now lists all five businesses.
- Staff of Zipicka / ABR: their home, above My Day (compact).
- API: `GET /api/organizations/:slug/chat-dashboard?days=30`. No migration.
