# REM dashboard audit (17 Dec 2026)

Read signed in to crm.remapp.ae/dashboard (SFS's own REM account, v4.9.11), in Edge, read-only.
The SFS account is almost empty there, so most cards showed their empty state; the
layout, controls and measured styles are what we copy. Our own words only: no REM
logo, name, photos or wording.

## Page frame

- Top bar: one search for leads, data leads, properties and pipelines; a soft
  secondary pill (distress deal); the primary pill "Add lead"; bell; language; avatar.
- Side menu groups: (top) Dashboard, Off plan, Calendar, Tasks · Clients management
  (Pipelines, Automations, Leads, Pool leads, Data leads, Templates & media,
  Statuses/tags) · Real estate management (listings, off-plan, publish requests,
  contracts, form builder, documents) · Reports (lead, engagement, agent, team,
  pipeline, activity, task, meetings, property, portal, custom) · Integrations ·
  User management (users, roles, teams) · Administration (dynamic dashboards,
  settings, support). Profile card at the bottom with name and email.
- A dismissible setup-guide banner over the dashboard (icon, title, % done,
  "Continue setup", "don't show again").

## Dashboard, top to bottom

1. Head: a small caps date line (weekday · date · time zone), a greeting with the
   person's name, one line under it; on the right a period picker (last 30 days)
   and "Refresh now".
2. Pending actions panel: one wide glass panel listing what needs the person now;
   when nothing does, one calm "all caught up" line.
3. Seven figure cards in one row: active leads, total pipeline (AED), pipeline of
   the period (AED), average response time, commission, closed in period, revenue.
   Each: small caps label with ⓘ, big figure, change vs the prior period (green
   arrow), a short coloured trend line, and "View records →".
4. Three cards: today's agenda (events, meetings, reminders, tasks) · lead pipeline
   (leads by stage for the period) · month goals (days remaining, targets for
   calls, closed leads and deal value; points to Settings when none are set).
5. Lead activity queue (Hot ≤ 5 days, Warm 6–30, Cold > 30 days since last
   activity, as pill tabs with counts; "View all") · user activity (All / Mine, last
   7 days).
6. Live activity monitor: auto-refresh switch with interval; Leads (recently
   created / recently updated, expand); latest activity with type chips (calls,
   meetings, status, notes, messages, reminders, files, new leads, tasks);
   agents with no recent activity (15 min, 30 min, 1 h, 2 h, 4 h, custom; search;
   "n of m" badge).
7. Commission this month (earned, closed deals, pending, forecast, % of monthly
   target, "On track" badge) · my funnel (conversion new → won) · coaching corner
   (response streak, call quality, on-time replies, showings per week, tip of the
   day with an action).
8. Revenue trajectory (closed sales vs monthly goal, weekly line, last 12 weeks,
   actual vs target legend) · top performers (selected period).
9. Lead source return (spend vs revenue, "Open report") · risks and alerts (hot or
   warm leads about to cool today).
10. Listings spotlight (properties with linked leads; All listings, Create property).

Every card has an ⓘ with a one-line explanation.

## Measured look

| Part | Value |
|---|---|
| Font | Inter everywhere |
| Page | #F4F7FB with soft blue/peach/mint glows; header band gradient 135° #E8F4FC → #F0F7FC → #F8FBFF |
| Card | white 90 %, 1 px white 70 % border, radius 24 px (big) / 20 px (figure), padding 24 / 16, shadow `0 8px 24px -12px rgba(15,23,42,.12)` + inset top highlight |
| Card title | 16 px / 600 / #0F172A; subtitle 12 px #64748B |
| Figure label | 10 px / 600 / caps / +0.4 px / #64748B |
| Figure | 22 px / 700 / −0.55 px / #0F172A |
| Greeting | 28 px / 600 / −0.7 px; date line 12 px / 600 / caps / +0.6 px / #64748B |
| Primary button | pill, #1C9EEB, white 12 px / 700, glow `0 4px 14px rgba(28,158,235,.34)` |
| Soft button | pill, #E8F1F8, 1 px #C8DCE9, text #0B4F72 |
| Quiet button | pill, white 60 %, 1 px rgba(15,23,42,.1), text #475569 |
| Search | white pill, 1 px #E2E8F0, 12 px |
| Menu item | 14 px / 500 / #475569, radius 12, 8×12 padding; active #0369A1 / 600 on #F0F9FF |

Buttons are pills in REM, so Nexus keeps pills (the 17 Dec plan's "rounded
rectangles" item is dropped).

## What Nexus can show honestly

| REM part | Nexus | Data |
|---|---|---|
| Date line, greeting, period, refresh | build | — |
| Pending actions | build | overdue tasks, customers waiting, my uncontacted leads, follow-ups due |
| Figure cards ×7 | build 7 | active leads, pipeline AED, new leads, avg first reply, won in period, won AED, customers waiting |
| Agenda / pipeline / goals | build | calendar entries; lead statuses; NEW monthly goals |
| Hot / warm / cold queue | build | lead last activity |
| User activity, latest activity, idle agents | build | lead status changes, notes, messages, tasks |
| Commission | as "Won this month" | Nexus has no commission rates |
| Funnel | build | statuses new → won |
| Coaching | build without call quality | replies, viewings, streak |
| Revenue trajectory, top performers | build | won AED per week vs goal |
| Lead source return | leads and won per source, no spend | Nexus has no ad spend |
| Risks and alerts | build | leads cooling today, overdue, long waits |
| Listings spotlight | build | units with most leads |
