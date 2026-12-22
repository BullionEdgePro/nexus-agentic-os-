# Juris Prime growth: from ad click to paid client — design (22 Dec 2026)

## Why
The Client Desk blueprint (Draft 1, 29 Nov 2026, "Client Desk: from ad click to signed engagement") was checked
against Nexus on 22 Dec. The desk itself (services, files, quotes, payment, AI tools) is built. What is missing is
everything before and after it: knowing which ad a client came from, their consent, following up people who went
quiet, catching conflicts, telling clients their file moved, offering the next service, and knowing what each
paying client cost. The owner: "build it all on juris be creative and smart on it".

## Scope: the JurisPrime family only
Every piece here runs only for businesses in the JurisPrime family (`deskFamily()` in
`packages/shared/src/desks/lanes.ts`: `juris-prime` and `juris-prime-legal`). SFS, Zipicka, ABR and every other
business see no change: no new columns shown, no new jobs run for them, no new menu items. A test proves it for
each piece (a non-JurisPrime business gets the old behaviour).

## Non-goals (need outside access; said plainly on screen where relevant)
- Live sync of audiences to Google/Meta/TikTok/LinkedIn and API upload of offline conversions (need ad-account API
  access). Instead: one-click CSV files in each platform's own upload format.
- Meta, TikTok and LinkedIn native lead webhooks (the Nexus Meta app's Page permissions are still in review).
  Instead: their forms reach Nexus through the lead-form link (Zapier/Make), and the parser understands Meta's
  `field_data` shape.
- A payment provider. The payment link stays a link staff paste.
- Sending WhatsApp messages on its own. Every outgoing message is pressed by a person (blueprint P1: a person
  reviews for the first weeks; WhatsApp's 24-hour rule).

## Anti-goals
- Never target or label anyone by type of legal matter. Lists and tasks for the legal lane say "legal enquiry",
  never the matter. Audience files never contain a matter, a service name from the legal lane, or a note.
- Never put a client document, note or summary into anything meant for an ad platform.
- Anyone who opted out (`contacts.reengagement_opted_out` or `email_campaigns_opted_out_at`) or gave no marketing
  consent is left out of every audience file and every follow-up task that is marketing (cross-sell). Follow-ups
  about a quote or a file they asked for are service, not marketing, and still go to staff.

## Pieces

### 1. Ad lead capture (lead forms)
- The lead-form door (`POST /lead-forms/:token`) also reads: `utm_source/medium/campaign/content/term`, click IDs
  (`gclid`, `gbraid`, `wbraid`, `fbclid`, `ttclid`, `li_fat_id`), `consent` (contact) and `marketing_consent`
  (truthy: true/"true"/"yes"/"on"/"1"), and `service` (a desk service name or id).
- It also understands Google Ads' lead-form webhook body (`user_column_data` [{column_id, string_value}] with
  FULL_NAME / FIRST_NAME / LAST_NAME / PHONE_NUMBER / EMAIL, `gcl_id`, `campaign_id`, `adgroup_id`, `creative_id`,
  `lead_id`, `is_test`) and Meta's lead `field_data` [{name, values[]}] (full_name, phone_number, email, plus any
  custom question) as Zapier/Make pass it. A Google test lead (`is_test: true`) is answered 200 and not kept.
  `lead_id` is the lead's external id (a resent lead is kept once).
- Platform is worked out: click id or utm_source → google / meta / tiktok / linkedin; otherwise the form's source
  ("organic", "referral", "website"…). Stored per lead (`captured_leads`), and the contact's first touch is kept
  once (`contacts.first_touch`), never overwritten.
- Consent: `captured_leads.consent_contact_at / consent_marketing_at`; the contact keeps the earliest of each
  (`contacts.consent_contact_at / consent_marketing_at`). On a JurisPrime form, a lead without contact consent
  is refused with "Please tick that we may contact you." (PDPL; the blueprint's four fields).
- JurisPrime only: when the lead names a service that matches one of the business's desk services (by id or by
  name words), Nexus opens a desk file for them at the lane's first step, opened by "ai", with the summary
  "From <form name>: <message>" — unless the contact already has an open file on that lane (then it links to it).
  The lead keeps `service_id` and `file_id`. LinkedIn leads are marked `is_b2b`.
- The hosted form page (`/lead/<token>`) for a JurisPrime business shows the four blueprint fields: name, WhatsApp
  number, service (a list of the business's active desk services) and a required consent tick ("You may contact me
  about my enquiry"), plus an optional marketing tick. It passes the page's own UTM and click-id query values on
  with the lead. Other businesses' form pages are unchanged.
- Click-to-WhatsApp ads: `recordAdReferral` also keeps `ctwa_clid` (Meta's click id for offline conversions).
- The admin Leads page shows, on a JurisPrime lead, where it came from: platform, campaign, ad, a "consent ✓"
  chip, and the file it opened.

### 2. Follow-ups, conflict search, Tell the client (desk)
- **Follow-up plan** (an hourly job, JurisPrime only; dedupe in `desk_followups (file_id, kind)` so each fires
  once). It never messages a client; it makes a task for the file's assigned staff member (or, unassigned, no
  employee, so admins see it):
  - Enquiry still at the lane's first step: day 1 ("Check in with <name> — send the checklist"), day 3
    ("Second follow-up: answer their questions"), day 7 ("Last follow-up, then close as no response").
    Kinds `enquiry_d1`, `enquiry_d3`, `enquiry_d7`. Not for a contact who opted out.
  - Quote sent, not paid: day 3 ("Call <name> about their AED <quote> quote") with priority high, day 10
    ("Quote expires in 4 days — last reminder"). Kinds `quote_d3`, `quote_d10`.
  - Delivered (closed as the lane's delivered/completed reason) and the service has a `next_service`: 7 days later
    ("Offer <next service> to <name>") — only with marketing consent and no opt-out. Kind `cross_sell`.
  - Legal lane task titles never name the matter: "legal enquiry".
  - Each task's notes carry the suggested words to send (plain, never pushy), and the WhatsApp 24-hour rule.
- **Conflict search**: when a legal file's other party is set (or on request), Nexus searches the JurisPrime family's
  contacts (display name) and other files (other party, client name) for a close match (case-insensitive, word
  match, ignoring "LLC", "FZE", "Ltd" etc.). The file detail shows "Possible conflict: <name> is a client (file
  …)" or "No match among past clients", with Mark conflict checked still pressed by a person.
- **Tell the client**: after a file moves step, the file detail offers "Tell the client" with the step's client
  sentence written in (editable). Pressing it sends it in the client's chat if WhatsApp's 24-hour window is open
  (the same path Quick messages use), else says "The 24-hour window is closed — call them, or they will hear it
  when they next write." The file remembers the step its client was told about (`client_files.client_told_step / client_told_at`; a file's history stays append-only).

### 3. Where clients come from (dashboard, spend, exports)
- **Ad spend**: an admin enters each month's spend per platform (google, meta, tiktok, linkedin) in AED
  (`ad_spend`).
- **Where clients come from** card on the JurisPrime dashboard, for a chosen period (this month / last month /
  90 days): per platform — leads, files opened, paid files, fees collected, spend, cost per lead, **cost per paying
  client**, median time to first contact (lead `created_at` → `contacted_at`), and quotes unpaid after 3 and 14
  days. Also by service lane, and a cross-sell rate (clients with a second paid file within 90 days).
- **Copilot**: questions "cost per client by platform" and "where do clients come from" answer from the same
  figures.
- **Exports** (admin only, CSV, JurisPrime only):
  - Google Ads offline conversions: paid files whose lead has a gclid/gbraid/wbraid — Google's import columns
    `Google Click ID, Conversion Name, Conversion Time, Conversion Value, Conversion Currency` (name "Paid client",
    value = paid AED, AED, time in `yyyy-MM-dd HH:mm:ssZ`).
  - Meta offline conversions: paid clients with consent — SHA-256 of normalised phone (digits) and email, value,
    currency, event time, event name "Purchase", fbclid/ctwa_clid when known.
  - Audience lists (customer-match format: hashed phone + hashed email, nothing else): R3 enquired and quiet,
    R4 quoted not paid, R6 paying clients (for cross-sell), R7 lookalike seed (paying clients), and an exclusion
    list (paid clients, for acquisition ads). Only marketing consent and no opt-out. Generic names only.
  - Every export marks what it is in its file name and is logged in activity.

## Data (migration 138-juris-growth.sql)
- `captured_leads`: platform, utm_source/medium/campaign/content/term, click_id, click_id_kind, ad_campaign_id,
  ad_group_id, ad_id, consent_contact_at, consent_marketing_at, service_id, file_id, is_b2b.
- `contacts`: first_touch jsonb, consent_contact_at, consent_marketing_at.
- `client_files`: client_told_step, client_told_at.
- `desk_followups` (organization_id, file_id, kind, task_id, created_at; unique (file_id, kind)).
- `ad_spend` (organization_id, month (first day), platform, amount_aed; unique (organization_id, month, platform)).
- RLS like every business table; nexus_app may select/insert/update; no delete except ad_spend rows (an admin can
  remove a wrong month).

## Calls made while building (owner: "go with my recommendation")
- Tasks, not automatic WhatsApp: safe for the quality rating and the 24-hour rule; staff press send.
- CSV exports instead of ad-platform APIs: works today with no ad-account access; same data the APIs would take.
- Both JurisPrime businesses get it (the blueprint covers both); legal privacy rules applied to the legal lanes.
