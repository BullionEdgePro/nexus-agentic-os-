# Nexus full audit, 19 Dec 2026

Branch `juris-dashboard` (on top of a82081e). Live is d81d6ce. **Nothing here is deployed.**
**No migration** is needed: the next migration is still 137.

What was covered:
- every menu door in `apps/web/lib/nav.tsx`, as the owner and as staff, for all five businesses (Zipicka, Juris Prime, Juris Prime Legal, SFS International, ABR Advocates);
- the local mock (ports 8085 and 3106), with "the mock returned `{}`" kept apart from real bugs;
- read-only checks on live (`default_transaction_read_only=on`).

Every real bug got a failing test first, then the fix.

## New: a dashboard for every business

Before this, Zipicka and ABR had no dashboard. Each now has a **chat dashboard** in the REM look, built from the data those businesses actually have:

- conversations, customers, first-reply times, messages and bookings;
- what is waiting now, the channels customers write on, and the hours they write;
- tasks due, team replies, live activity, a funnel (started → answered → booked → customer) and the month so far.

It follows the same pattern as the other dashboards:
- builder: `buildChatDashboard` (`packages/shared/src/chat-dashboard.ts`);
- loader: `chatDashboard` (`packages/db/src/chat-dashboard.ts`);
- route: `GET /api/organizations/:slug/chat-dashboard`;
- view: `apps/web/app/dashboard/chat-dashboard.tsx`.

It counts a chat for **the business that serves it**, so a chat routed through a shared number counts where it was served. Staff see only their own chats; the owner and a business admin see the whole business. Spec: `2026-12-19-chat-dashboard-design.md`.

**Logos.** Every business dashboard now opens with that business's own emblem and name (`business-brand.tsx`):
- Zipicka: an orange-to-pink bag with a Z;
- Juris Prime: a notary seal;
- Juris Prime Legal: scales;
- SFS: a skyline;
- ABR: a shield and gavel.

The owner's business switch shows the same logos.

Live numbers checked (read-only): Zipicka serves 160 chats, ABR 2, Juris Prime 72, SFS 2,802 (2,507 of them never wrote back to a bulk send, and they are left out).

## Findings

The IDs match the three audit notes in the shared notes folder: A = chat and scheduling, B = menu, people and settings, C = desk, real estate and dashboards.

### Fixed

| # | What was wrong | Fix |
|---|---|---|
| A1 | An inbox link that names only the chat (Needs attention, My Day, Customers) opened on Zipicka for the owner, and a `?business=` was checked before the business list had loaded, then dropped. | The link waits for the list. The chat's details now return `servingSlug`, and the inbox switches to that business. |
| A3 | Staff counts and headings on Follow-ups and Appointments covered the whole business, while the list showed only their own. | `countTasks` and `countBookings` take the employee. |
| A4 | "View as staff" showed the whole business's follow-ups and appointments. | A preview with no staff record counts nobody's (a sentinel id). |
| A5 | `POST /api/tasks` and `POST /api/bookings` accepted a conversation or contact from any business. | Staff may only file into their own business. The contact must be served by it (`contactServedBy`). |
| A6 | Any staff member could create, switch off or delete automations through the API. | Only the owner or a business admin may (403 "Automations are set by the owner."). |
| A7 | The Appointments "today" count used the database's UTC day. | It uses the business's own time zone. |
| A8 | Calendar: after switching business, a slow or failed load kept the previous business's grid. | The grid clears on switch, and late answers are dropped. |
| A9 | Team chat: a late answer for the previous business could overwrite the one now picked. | Late answers are dropped. |
| B1 | "View as staff" made `/api/me` answer 403, so pages fell back onto the wrong business. | `/api/me` answers a preview with the previewed business, and nothing is editable. |
| B2 | Customers ignored `?business=`: the owner's "Chats and notes" from Clients (SFS) opened Zipicka. "Open person" named no business. | One-business pages honour `?business=` when it is one the person can see. "Open person" names its business. |
| B3 | Agent settings: a late answer from the business you left overwrote the one on screen, and Save wrote it into the wrong business. | Late answers are dropped. |
| B4 | Juris staff: an empty Services card linked to the owner-only HQ page (403). | Staff get "Open the desk"; only the owner gets "Set fees and documents". |
| B6 | "Messages today · since midnight" restarted at 04:00 Dubai (`current_date` is UTC). | It counts from Dubai midnight. |
| B8 | A staff member's own customer import went into nobody's book, where they could not see it. Picking a colleague was refused. | Staff import straight into their own book. |
| C1 | The REM dashboard counted the 658 past Bayut "data leads" as live leads (and so did the lead report). | Past leads (`from_history`) are left out everywhere they were counted as live. |
| C2 | REM coaching, the streak and "last active" never saw replies typed in the inbox: those carry `sender_id`, not `employee_id`. The streak also read dates a day off on this PC. | A person's reply is `human_agent` by `coalesce(employee_id, sender_id)`, read by the serving business. Dates come back as text. |
| C3 | "View as staff" for SFS, Zipicka or ABR: the home dashboard switch loaded businesses the preview may not read. | A preview pins its own business's dashboard. |
| C4 | The REM "Active leads" and "Pipeline" sparklines rewrote history: a lead closed today vanished from every past day. | A lead counts on each day it was open. |
| C5 | Staff saw their own month measured against the whole business's goal, with "Behind". | Staff see "your month so far". Goals, "On track" and "Behind" are for the whole-business view. |
| C10 | REM "Active leads" and "Pipeline" said "last N days" for right-now figures. | They say "right now". |
| C12 | Off-plan DELETE with a malformed id gave a 500. | 404, as PUT already did. |

### Still open: quick follow-ups (no owner decision needed)

| # | What is wrong | Suggested fix |
|---|---|---|
| A2 | One chat failing to open (for example, just reassigned) replaces the whole chat list with "Could not load conversations" until the page is reloaded. | Give the thread its own error in `lib/store.ts`; keep `loadError` for the list. |
| A5b | `PATCH /api/tasks/:id` lets staff complete or reassign a colleague's follow-up. | Check that the task is theirs, or that they see the whole business. |
| B5 | Team: following `?business=` from Business HQ can show Zipicka's people under another business's tab (a race between two loads). | Read `?business=` before the first load, or drop late answers. |
| B7 | A business admin (Pooja) gets the plain staff menu, so doors the API already gives her are missing: Statuses & tags, off-plan, templates, roles and teams, and Customers export. | `visibleNav` takes `businessAdmin`. |
| C7 | In "View as staff", the desk and REM dashboards show the business's waiting customers and reply time. | Scope those figures to nobody in a preview. |
| C8 | The desk and chat dashboards build `Intl.DateTimeFormat` inside loops (slow on long periods). | Cache one formatter per time zone. |
| C9 | "Customers waiting" tops out at 200, the attention list's cap. | Count separately from the capped list. |
| C11 | `/deck/bayut` ignores which business a member of staff belongs to when picking the business. | Use `mySlug` for staff. |

### For the owner to decide

- **C6. REM money adds annual rents and sale prices together.** "Pipeline", "Closed value" and the forecast mix AED 120k-a-year rents with AED 2M sales. Choose one:
  - show sales only;
  - show the two as separate figures;
  - count a rent as one year's rent, as now.

## Tests

- **Web:** 959 of 959 pass (927 before; the new tests cover the dashboards, the logos, late answers and deep links).
- **API**, run against local throwaway databases only, never live. On a freshly migrated empty database (`nexus_audit_fresh`), **3,301 of 3,320 pass**.
- The 19 that fail are the ones that already fail on the live commit d81d6ce:
  - the "Pool leads" door has no endpoint mapping, which breaks the nav-table tests;
  - stylesheet token tests (`--tile-*`, `--col`, `--seg`);
  - source anchors that moved (`ibx-thread-head`, `visibleNav` in console-shell, the `handleSend` slice);
  - the "answer rules" finding screen.
- On the shared QA database `nexus_qa`, about 50 more tests fail. Their fixtures insert real slugs such as `sfs-international`, which `nexus_qa` already holds (duplicate key), and older unit fixtures hit the `unit_portals_remote_state` constraint there. None of these fail on the fresh database.
- **Typecheck:** clean for `packages/shared`, `packages/db`, `apps/api` and `apps/web`.

## Deploy notes

- No migration.
- Changes are in the API, db and web; there is no new environment setting.
- After deploy:
  - open each business's dashboard as the owner;
  - try "View as staff" for SFS and for Zipicka;
  - open a Needs-attention "Reply" link as the owner and check that it lands in the right business.
