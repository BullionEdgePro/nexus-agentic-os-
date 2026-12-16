# Listing finder — design (16 Dec 2026)

## Why
REM's listing screen filters secondary and rental stock by type, area, price, size and rooms, shows photo cards and an
area map. Nexus's Bayut / dubizzle tab (8 Dec) listed every live listing with a search and a portal filter only.

## What it does (in the Bayut / dubizzle tab, "Live on Bayut and dubizzle")
- Filters: Rent / Sale, type, area (community), price from–to, bedrooms from–to, size from–to, order (newest, price
  up, price down). A range leaves out a listing whose figure is unknown. "Clear filters" resets them.
- Views: **List** (as before), **Photo cards** (grid, cover photo, price, title, place, size), **Areas** (each community
  with its count and price range; tap an area to see its cards; "See on map ↗" opens Google Maps on the area).
- Everyone sees every live listing (the 8 Dec rule); a colleague's card still says who lists it.

## Calls made
- **No pin map.** Listings carry no coordinates (Bayut's import gives none, Nexus cards have none). Areas + a map link
  per area is what can be shown honestly. Pins need a geocoding step — a later piece.
- **File attachments on a listing** (floor plans, brochures) are built with the documents piece, which adds one file
  store for listings and customers.
- No migration; pure rules in `packages/shared/src/portals/live-listings.ts` (`findListings`, `listingAreas`).
