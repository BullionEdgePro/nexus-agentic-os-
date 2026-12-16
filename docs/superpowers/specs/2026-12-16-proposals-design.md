# Proposals: many units, one private link, a PDF — design (16 Dec 2026)

## Why
REM lets an agent send a client a branded PDF of one or many properties, choosing what to show, in another
currency or language. Nexus has a private link for one off-market (pocket) unit only. With Matches (piece 1) an agent
offers several units to a deal; the next step is sending them to the client in one go.

## Goals
- From a deal's window: "Send proposal" makes one private link of the units offered to that deal (all, or the ones ticked).
- The client opens it on the phone: a page per unit (photos, price, beds, baths, size, area, description, amenities),
  "I'm interested in this one" per unit, the agent's WhatsApp, the agency's ORN and each listing's permit and agent BRN.
- "Download PDF": the same page prints as a clean PDF (the browser's own Save as PDF, print stylesheet; no new
  server dependency).
- Choices when sending: show price (on by default), currency AED or USD (USD at the fixed peg 3.6725, so the figure is
  exact), page language English or Arabic (the page's own words; descriptions stay as written).
- The deal window shows each proposal: when it was opened, how often, and which units the client marked.

## Non-goals (later)
EUR/GBP (rates move daily: needs a rate source), translating descriptions, SFS logo upload (the business name is used),
off-plan projects in a proposal (piece L3).

## Rules
- Only units offered to the deal, open, same purpose as the deal, and **ready for the portals** (the same rule as a
  pocket link, permit and BRN included: Dubai's advertising rules apply to any advert). A unit that is not ready is
  left out and the sender is told why, in words.
- Only a deal this viewer can see (own-book rule). Links last 30 days, can be revoked, are never deleted.
- The page never shows the owner, the notes, the card's own reference or the building's unit number.
- Photos: a board unit's own photos through the link (token-checked, like pocket photos); a unit brought in from Bayut
  uses Bayut's public photo addresses.

## Data (migration 121-a-proposal-of-units.sql)
`deal_proposals`: id, organization_id, deal_id, token (43 chars), unit_ids uuid[] (1–20), currency ('AED'|'USD'),
language ('en'|'ar'), show_price boolean, created_by_employee_id/admin_id, created_at, expires_at, revoked_at,
first_viewed_at, last_viewed_at, view_count, interested_unit_ids uuid[]. RLS like `unit_pocket_shares`; no delete.

## API
- `POST /:slug/workflow-board/deals/:id/proposals` {unitIds?, currency, language, showPrice} → proposal + token + left-out reasons.
- `GET /:slug/workflow-board/deals/:id/proposals` → list. `DELETE …/proposals/:proposalId` → revoke.
- Public, no sign-in, mounted at `/proposals`: `GET /:token`, `POST /:token/view`, `GET /:token/photos/:unitId/:file`,
  `POST /:token/interest/:unitId`. Same privacy headers and one-answer-for-every-reason as pocket links.

## Screen
Deal window, under Matches: "Send proposal" (currency, language, show price) → link with Copy and Send on WhatsApp;
list of sent proposals with Opened / Interested in. Public page `/proposal/[token]` in Nexus's Cream design, light, phone
first, print stylesheet, `dir="rtl"` for Arabic.

## Calls made while building
- Migration is **121**: the lead routing, calendar and documents pieces are now built on this same branch, after this one.
- A unit already live on Bayut or dubizzle goes in as it is (it passed Bayut's own checks); any other unit must meet the
  portals' rule. A unit for the other purpose (rent vs sale) is left out.
- The client's agent is the deal's agent, else the contact's owner, else the sender; "I'm interested" alerts them by
  phone push (the same alert pocket links use).
- PDF = the browser's Save as PDF with a print stylesheet (two photos a row, four at most, one unit never split).
