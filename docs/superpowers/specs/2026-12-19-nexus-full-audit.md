# Nexus full audit, 19 Dec 2026

Branch `juris-dashboard` (on top of a82081e). **47c89f5 was deployed live on 19 Dec 2026.** The eight fixes in the second commit are not deployed yet.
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

### Fixed after the first deploy (19 Dec 2026, second commit; not deployed yet)

The first commit (47c89f5) went live on 19 Dec 2026. These eight followed it:

| # | What was wrong | Fix |
|---|---|---|
| A2 | One chat failing to open (for example, just reassigned) replaced the whole chat list with "Could not load conversations" until a reload. | The open chat has its own error, shown in the thread. The list keeps its own error. |
| A5b | `PATCH /api/tasks/:id` let staff complete, move or take a colleague's follow-up. | Staff change only follow-ups that are theirs. The person it is assigned to may close, move or hand it on; a helper may close or move it. The owner and a business admin may change any. |
| B5 | Team: following `?business=` from Business HQ could show Zipicka's people under another business's tab. | Answers for a business no longer on screen are dropped. |
| B7 | A business admin (Pooja) got the plain staff menu, so doors the API gives her were missing. | Statuses & tags, Create off-plan project, Create new template, User roles and Teams are in her menu (rail and phone), and Customers shows her the whole business. Export stays owner-only, as in the API. |
| C7 | In "View as staff", the dashboards showed the business's waiting customers and the "not attributed" reply time. | A preview counts nobody's. |
| C8 | The desk and chat dashboards built a date formatter for every date read, inside loops. | One cached formatter per time zone (`businessDay` in `@nexus/shared`). |
| C9 | "Customers waiting" stopped counting at 200, the attention list's cap. | Waiting customers are counted before the list is cut. |
| C11 | `/deck/bayut` opened SFS, or `?business=`, for every member of staff, so Juris staff got "no access". | Staff open their own business. A business with no Bayut says "Bayut and dubizzle are not set up for …". |

### For the owner to decide

- **C6. REM money adds annual rents and sale prices together.** "Pipeline", "Closed value" and the forecast mix AED 120k-a-year rents with AED 2M sales. Choose one:
  - show sales only;
  - show the two as separate figures;
  - count a rent as one year's rent, as now.

## Tests

- **Web:** 970 of 970 pass (927 before; the new tests cover the dashboards, the logos, late answers, deep links and the business admin's menu).
- **API**, run against local throwaway databases only, never live. On a freshly migrated empty database (`nexus_audit_fresh`), **3,302 of 3,324 pass**.
- The 22 that fail all come from older work and are untouched here:
  - the "Pool leads" door has no endpoint mapping, which breaks the nav-table tests;
  - stylesheet token tests (`--tile-*`, `--col`, `--seg`);
  - source anchors that moved (`ibx-thread-head`, `visibleNav` in console-shell, the `handleSend` slice);
  - the "answer rules" finding screen;
  - 3 unit fixtures that insert `remote_state 'pending'`, which migrations 111 and 113 never allowed. Whether they fail depends on the run order.
- On the shared QA database `nexus_qa`, about 50 more tests fail. Their fixtures insert real slugs such as `sfs-international`, which `nexus_qa` already holds (duplicate key). None of these fail on the fresh database.
- **Typecheck:** clean for `packages/shared`, `packages/db`, `apps/api` and `apps/web`.

## Deploy notes

- No migration.
- Changes are in the API, db and web; there is no new environment setting.
- After deploy:
  - open each business's dashboard as the owner;
  - try "View as staff" for SFS and for Zipicka;
  - open a Needs-attention "Reply" link as the owner and check that it lands in the right business.

## Every dashboard is its own business's (19 Dec 2026, later)

Owner: "make sure it won't mix their data, it's separated for everyone".

| Business | Dashboard | Reads |
|---|---|---|
| SFS International | REM (leads) | its leads, listings, goals, follow-ups, appointments, calls, replies |
| Juris Prime, Juris Prime Legal | Client Desk | its client files, file moves, services, replies |
| Zipicka, ABR | Chat | the chats it served (routed ones in, the other business's out), appointments, follow-ups, replies |

- Two layers keep them apart: every query names the business, and each dashboard runs inside that business's tenant transaction, where the database's row rules hide every other business's rows.
- New test `apps/api/test/every-business-dashboard-is-its-own.test.mjs`: two businesses with the same kinds of rows under different names; each of the five dashboards shows neither the other's names, amounts nor ids, and both read the same counts.
- Found by that test with the row rules switched off: a lead's listing was joined by id alone (REM dashboard and Leads), so a lead pointing at another business's listing would have shown its price and title. Fixed: the join also requires `u.organization_id = l.organization_id` (13 joins). The test now passes with and without the row rules.
- Live, read-only (19 Dec): 0 cross-business links across leads, follow-ups, appointments, desk files and moves, call logs and staff replies.
