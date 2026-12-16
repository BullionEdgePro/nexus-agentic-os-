# Matchmaking on the deal card — design (16 Dec 2026)

## Why
The owner's boss asked for REM CRM's features in Nexus for SFS (research: bacora/reports/rem-crm-research-16-dec-2026/report.md). REM's headline is matchmaking: store what a buyer or tenant wants, see the properties that fit. Nexus already has the D4 "Unit matcher" step and `property_deal_units` (units offered to a deal), but staff pick units by hand from memory, and a staff member's board shows only their own units (SEES_UNIT, 5 Dec).

## Goals
- A deal keeps **what they want**: budget from–to (AED), communities, property types, bedrooms from–to. Purpose (rent/sale) already exists.
- The deal window shows **Matches**: open SFS units that fit, best first, each with its reasons ("2 bed · Dubai Hills Estate · AED 138,000, inside budget") and an **Offer** button that links it (existing `property_deal_units`).
- Matches come from the units the viewer can open **plus every listing live on Bayut or dubizzle** (everyone at the business may see those since 8 Dec). Offering a colleague's live listing is allowed; the card already says "1 more unit offered, listed by another agent".

## Non-goals (later pieces)
Multi-unit proposal link · Needs attention line when a new unit fits a deal · match count on board cards · move-in date · off-plan projects.

## Rules (shared, pure: `matchUnits` in packages/shared/src/workflows/matchmaking.ts)
- A candidate is dropped when: purpose differs; it is already offered to this deal; price known and budget max known and price > max × 1.10; price known and budget min known and price < min; type wanted and unit type known and not wanted; bedroom range set and unit bedrooms known and outside it; communities wanted and the unit's place known and contains none of them (case- and space-insensitive substring, either way round, so "Dubai Hills" finds "Dubai Hills Estate").
- A wanted fact the unit does not have (no price, type, bedrooms or place) does not drop it; it is listed as "not known: price".
- `fit`: "fits" when inside budget (or no budget); "stretch" when up to 10% over, with the AED over.
- Order: fits before stretch; fewer unknowns first; then price nearest the budget max (or newest when no budget); then newest change.
- No wants beyond purpose → no matches; the window asks for what they want.

## Data
Migration 120 `120-what-a-buyer-wants.sql` on property_deals: `budget_min_aed numeric(14,2) >= 0`, `want_communities text[] not null default '{}'` (≤10, each ≤100 chars, API), `want_property_types text[] not null default '{}'` (PROPERTY_TYPES), `want_bedrooms_min smallint 0–50`, `want_bedrooms_max smallint 0–50`, check min ≤ max (both set) and budget_min ≤ budget (both set). Additive, no backfill.

## API
- DEAL_CHECKS gains the five fields; min > max is refused with a plain sentence.
- `linkUnit`: a unit the viewer cannot open may be offered when it is live on Bayut or dubizzle (same rule as `liveListings`).
- No new route: the web reads the board and the live listings it already loads.

## Screen (deal window)
"What they want" group above Money: Budget from / to, Communities (comma list), Types (chips), Bedrooms from / to. "Matches" section under it: up to 6 rows, "Show all N"; row = cover, title or place, chips, price line with fit, "listed by X" when not the viewer's, Offer. Offered units leave Matches and appear in Units offered.

## Calls made while building (16 Dec 2026)
- The deal's existing Budget moved from Money into What they want as "Budget up to, AED" (same field, `budget_aed`): one budget, not two.
- Types are ticks (one per property type) rather than chips: the window's other yes/no fields are ticks too.
- Matches follow what the deal has saved, not what is typed and unsaved: an unfinished number never blanks the list. The empty text says "Fill in What they want and Save".
- Live listings are read each time a deal window opens; if they cannot be read (no portal connection) Matches uses the board units alone.
- An offered colleague's live listing shows by name under Units offered and can be removed; it no longer counts as "listed by another agent".
- The range rule (from ≤ to) lives in shared (`rangeRefusal`), used by the API for one save and by the database layer merged with the saved deal; the database also holds a check constraint.
- `matchCandidates` takes `photoUrl(unitId, photoId)`: a photo address needs the unit.
