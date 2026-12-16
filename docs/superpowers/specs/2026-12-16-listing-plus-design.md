# Listing plus — Bayut enquiries, Arabic listings, match alerts (16 Dec 2026)

Part of copying REM CRM's listing features into Nexus for SFS International Real
Estate. We copy what the features do and how the work flows, never REM's look,
wording, pictures or data.

## Why

REM sells three listing things Nexus did not have:

1. **Portal leads in the pipeline.** REM pulls Bayut and dubizzle enquiries into
   its leads. SFS staff today read them in Bayut Profolio and type them in.
2. **Arabic listings.** Bayut shows an Arabic title and description beside the
   English; REM fills them. Nexus sent English only.
3. **Notifications for new listings and price changes.** REM tells an agent when
   a listing that fits their buyer appears or gets cheaper.

## What was built

### 1. Bayut enquiries become leads (migration 125)

- The Bayut client asks `GET /v1/leads` (Bayut API reference §7) for one channel
  (email, WhatsApp, phone), buyer and tenant enquiries only
  (`is_lead=1&enquirer_type=end_user`), for the agency, since yesterday in the
  business's own time zone, a page of 100.
- After each Bayut cycle, `runBayutEnquiries` reads each business once in ten
  minutes at most (a Redis key with NX + EX 600), five pages per channel at most,
  inside the same per-minute Bayut call budget as the listing sync.
  - A channel Bayut cannot answer stops only that channel.
  - A refused token or a 429 stops only that business's enquiries, for this run.
  - It never runs before, or in the way of, the listing sync.
- Each enquiry is read by `readBayutEnquiry` (shared). It is dropped when it has no
  id, comes from an agent, or has neither a phone nor an email. A bad email alone
  is dropped, not the whole enquiry.
- `captureBayutEnquiries` keeps each enquiry once (`captured_leads.external_id`,
  unique for each business), under a built-in rule "Bayut enquiries" (`lead_forms.code
  = 'bayut'`, fair rotation, no public link, no QR code, no webhook).
- It finds the listing by Bayut id (imported listing, or the unit's
  `unit_portals.remote_ref`), else by reference. The listing's own agent gets the
  lead first, if still active. A returning customer stays with their agent.
  Otherwise the rule's rotation decides.
- The agent gets a push: "New Bayut lead: name — listing (WhatsApp)".
- On the Leads page, a lead shows its listing ("About …") and how it came ("by
  WhatsApp"). The Bayut rule says enquiries come in by themselves.
- Bayut can also push enquiries to a webhook, registered by emailing
  support@bayut.com. That is optional: reading every ten minutes needs no
  registration.

### 2. Arabic title and description

- "Write it for me" asks for the same listing again in Modern Standard Arabic,
  with the same facts and rules.
- `readListing` keeps the Arabic only when it is mostly Arabic letters, at least
  10 and 50 characters long, and at most 100 and 8,000 characters (Bayut's
  limits). Contact details are taken out the same way as in English. Otherwise
  the English stands alone.
- Units keep `title_ar` and `description_ar` (checked in the database too).
- The add-unit form and the unit window have the two boxes, right to left, filled
  by Write it for me and editable.
- Bayut gets `title.ar` and `description.ar` only when a unit has them. A unit
  without Arabic sends no `ar` key at all, so its fingerprint is unchanged and it
  is not sent again.

### 3. Match alerts

- A database trigger notes a price drop: `price_before_drop_aed`, `price_dropped_at`.
- `takeMatchAlerts` picks listings that are live on Bayut or dubizzle (the same
  rule as offering a colleague's listing), and either:
  - new in the last day, or
  - dropped in the last day and still below the price before the drop.
- Those are matched against open deals with wants by the matchmaking rules
  (`matchUnits`).
- `match_alerts` keeps each deal, listing and kind once. A drop is kept once for
  each new price, so a run every ten minutes never repeats itself. A unit already
  offered to the deal is never sent.
- Run after each Bayut cycle. The deal's agent gets a push that opens the board.
- A deal's Matches mark a listing "New" (new this week) or "Price dropped"
  (cheaper this week).

## Not built (and why)

- **Property Finder leads.** They wait for SFS's Property Finder API access
  (phase 2b).
- **dubizzle's own leads.** dubizzle listings go out through Bayut's API. Their
  enquiries come back on the same `/v1/leads` feed.
- **WhatsApp alerts to agents.** A WhatsApp alert needs a paid template per
  message, so alerts go by push.
- **REM's paid off-plan database.** That is licensed data, not a feature.

## Calls made while building

- Leads are read per channel: the API reference lists `channel` as a filter and
  does not say an unfiltered call returns all three. Cost if wrong: two extra
  calls every ten minutes.
- "Next page" is Bayut's `links.next` when sent, else a full page of 100. Cost if
  wrong: one extra call when a page is exactly full.
- Match alerts only cover listings on a portal. A draft unit of another agent is
  never told to someone who cannot see it.
