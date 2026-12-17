# REM polish: open fixes + REM layout across Nexus (17 Dec 2026)

Branch `rem-polish` (from c00e48e, live). Owner: "fix need to fix then i want overall like rem layout, themes, ui and ux etc. be creative and reliable on that".
Execution: native (owner's standing rule), TDD for every behaviour change, one fresh review at the end, show the owner before any deploy.

## Global constraints
- English only. Never copy REM's logo, name, photos, wording or paid data.
- Copy REM's colours (already in deck.css), Inter, layout patterns: dense tables, KPI cards, pill chips, team cards, tabs.
- Next migration 133. Nothing deployed until the owner says "Deploy it".
- Phone first: every table becomes cards under 760 px.

## Part F: open fixes (from the 16 + 17 Dec QA leftovers)
| # | Fix | Proof |
|---|---|---|
| F1 | Leads tiles count ALL the viewer's leads, not only the 200 loaded: server totals per status (count + AED) sent with the list | db test: 201 leads → totals 201 |
| F2 | A lead's AED budget can be cleared back to empty | api test: amountAed null accepted |
| F3 | "Send now" on the report email no longer skips that morning's scheduled report | db test: manual send leaves the due check alone |
| F4 | Report wording: status table says "all time", daily chart says "last N days" | web copy |
| F5 | Follow-up card warns when the business has no mailbox connected | web test |
| F6 | Follow-ups skip addresses on the business's email opt-out list | db test |
| F7 | "Off-plan" title: no spaced hyphen | copy |
| F8 | Double taps: Take it, Stop link, calendar status buttons wait for the first tap | web (busy guard) |
| F9 | Task checklist: quick ticks are queued, none lost | web test of the queue helper |
| F10 | Proposal over 20 units says only 20 were sent | web copy + test |
| F11 | Local numbers (05x, 5x) make a +971 dial / WhatsApp link | shared test |
| F12 | Two admins saving at once: website switch-on makes one "Website enquiries" form (migration 133 unique index + on conflict), team save is one transaction | db test |
| F13 | Stage limits count every card in the column, not only the ones a search shows | web test |

## Part L: REM layout, themes, UI and UX
| # | Change |
|---|---|
| L1 | Page titles REM size: 26 px semibold Inter with a one-line grey subtitle, instead of 44 px two-liners. One rule in console-shell.css + deck.css |
| L2 | A shared REM table style (`.rem-table`): white card, small-caps grey header, 52 px rows, hover tint, pills, sticky header; cards under 760 px |
| L3 | Leads page in REM's three tabs: **Leads** (tiles + filters + table) · **Reports** · **Settings** (forms, follow-ups, report email). The table: Lead (name, phone), Source, Status + sub-status pills, Hot/Warm/Cold, AED, Agent avatar, Created, Last activity. Clicking a row opens a right-hand lead panel with the existing status controls and actions |
| L4 | Tasks page REM-style: four KPI cards (Open, Overdue, Due today, Done this week %), table with status pill, priority pill, helpers' avatars, due date, checklist progress bar |
| L5 | Teams REM-style: a card per team with the leader badge, members list with avatars, navy "Edit" button; permission sets as a table |
| L6 | Avatars: initials in a coloured circle, one colour per person, used in tables, teams, tasks |
| L7 | Buttons: REM's rounded rectangles everywhere (kit-pill keeps the pill only for chips/filters) |

## Review focus
1. Staff see only what they saw before (tables must not widen anyone's view).
2. A lead's row panel acts on the right lead after the list reloads.
3. Phone width: tables fold into cards, no sideways scroll.
4. Totals: hidden/finished statuses counted the same way as the tiles did.
5. Night/dark: none in REM; Nexus keeps light only for the console (as now).
