# Bayut listings come into Nexus — design

- **Date:** 5 Dec 2026
- **Why:** SFS's staff said "Bayut still not sync on our CRM". The Bayut connection (23 Nov 2026) only sends units that are made in Nexus out to Bayut. It never reads the listings SFS already has on Bayut, which staff made in Profolio. The live SFS board has 0 units, so staff see nothing. The owner chose: **bring their Bayut listings in**.
- **Builds on:** `2026-11-23-bayut-connection-design.md` (the sync, its rules, its call budget) and `docs/reference/bayut-profolio-api.md` (`GET /v1/properties`).

## 1. What staff get

1. An admin switches on **"Bring our Bayut listings onto the board"** in Portal settings, in the Bayut section. The switch shows only while Bayut is connected.
2. Within one sync cycle (every 10 minutes, or right after the switch), every listing SFS has on Bayut or dubizzle appears on the board as a unit card. Each card has:
   - the title, description, price, bedrooms, bathrooms, size, furnishing, type and permit number;
   - the location (city, community, sub-community, building, and the Bayut location itself);
   - the agent, when that Bayut user is linked to a Nexus agent;
   - Bayut's photos;
   - where the listing is live.
   This includes drafts. A listing that is inactive on every portal is not brought in.
3. **Changes made in Profolio** come through on every cycle. When Bayut's `updated_at` changes, the listing fields on the card are copied again. Where it is live, and its permit status, are refreshed every cycle.
4. **A listing that leaves Bayut** keeps its card. The card says it is off Bayut. Nexus never deletes a card.
5. The card has a **"From Bayut"** box, for example: "Live on Bayut and dubizzle · Bayut ref SFS-1023 · Managed in Profolio: change the listing there, and it updates here within 10 minutes."

## 2. The safety rule: Nexus never writes to a listing it brought in

The 23 Nov sync takes off Bayut every listing it holds a ref for that is not "wanted and ready" (rule 1). So a brought-in listing is **never** given a ref on `unit_portals`. Its Bayut id lives in a separate column, `property_units.bayut_import_id`. That keeps it out of everything the sync acts on:
- `bayutUnitsToSync` (wanted or ref)
- `bayutUnitsHeld` (ref)
- removals, sends, rejections and permit checks

Nexus therefore never creates, updates, publishes or removes it. On top of that:
- **The Bayut and dubizzle switches on a brought-in card cannot be turned on.** `setUnitPortal` refuses with: "This listing is on Bayut already, managed in Profolio. Change it there; turning it on here would put it on Bayut twice." Turning a switch off is still allowed.
- The state list is read only as GETs, and those already count against the 40-a-minute budget.
- A listing whose Bayut id is a ref Nexus itself holds is one Nexus made. It is never brought in, so it never ends up on the board twice.

### 2a. Taking a listing off Bayut, from Nexus (owner's voice notes, 5 Dec)

Bayut moved SFS to "listings only through the API" on 4 Dec, and Profolio now refuses deletes with "go to your CRM". So a brought-in card has a **"Take off Bayut"** button.
- It asks for confirmation first, naming the listing and the portals. No credits are involved.
- It calls `DELETE /v1/properties/{id}` with the portals the listing is live or in draft on. This is Bayut's soft delete: the listing becomes inactive.
- It runs at once, inside the call budget, and the result shows on the card: "Taken off Bayut on 5 Dec", or Bayut's words if it refuses.
- It is the only write Nexus ever makes to a brought-in listing, and it is only ever made because a person asked.
- It needs the same right as turning a portal switch on that card.
- A 404 means the listing is already gone: the card records it as off Bayut.

### 2b. The Bayut tab (admins)

An admin-only **Bayut** entry in the menu opens `/deck/workflow/bayut`. It shows:
- the connection;
- the "bring listings in" switch and "Check Bayut now", which queues a cycle;
- counts of live on Bayut, live on dubizzle, draft, and off;
- a searchable list of every Bayut listing on the board, both the ones Nexus made and the ones brought in. Each row has the cover photo, the reference, the title, the price, the agent, the state on each portal and the permit status, and opens the card. A brought-in row also has "Take off Bayut".

## 3. Where the card lands

- Rent listings land on **S6 Rent units**. Sale listings land on **S7 Sale units**.
- They do **not** land on S9 or S10 (Listing & ads, Portals + social). Those steps require a Form A date and a permit expiry, which Bayut does not give, and the board refuses every edit to a card on those steps without them (`KEEP_PERMIT`, constraint `property_units_permit_to_advertise`). Staff can add those dates and move the card on, the same way as any other card.
- Where it is live shows on the card two ways:
  - the "From Bayut" box;
  - the `live_on` chips. `bayut` and `dubizzle` are added or removed by what Bayut says. Other chips are left alone.

## 4. How a Bayut listing becomes a card (`fromBayutListing`, shared, pure)

| Card | From Bayut |
|---|---|
| reference | `<building, else the deepest location name> · <Bayut reference>` (≤ 120 chars). Falls back to the Bayut reference, then to `Bayut <id>`. |
| purpose | `purpose` (a string or `{en}`): contains "rent" → rent, else "sale"/"buy" → sale. Neither → the listing is skipped. |
| price_aed | `price`. For rent, converted to a year: monthly ×12, weekly ×52, daily ×365, yearly as is. |
| title / description | `title.en` / `description.en` (strings accepted too) |
| bedrooms | −1 (studio) → 0, clamped 0–50 |
| bathrooms | clamped 0–50 |
| size_sqft | `area` |
| furnishing | furnished / unfurnished / semi-furnished → `semi_furnished` |
| property_type | category slug or title: apartment(s), hotel-apartments, residential-floor → apartment; villa(s), villa-compound, commercial-villas → villa; townhouse(s) → townhouse; penthouse → penthouse; office(s) → office; shop(s), showrooms → shop; warehouse(s), factories → warehouse; *plot*, *land* → land; anything else → other |
| permit_number | `permit.number` (or `permit_number`) |
| city / community / sub_community / building | breadcrumb `[UAE, emirate, area, community, sub, building…]` → city = emirate, community = area, sub_community = level 4, building = the last level beyond 4 |
| bayut_location_id / name | `location.id` and the breadcrumb joined with " › " (≤ 300 chars), the same form the location picker saves |
| agent | `user_detail.id` (or `user_id`) → the Nexus agent linked to that Bayut user, else none |
| the "From Bayut" box | Bayut id, Bayut reference, each portal's state (`active` / `draft` / `inactive`), permit status, up to 30 photo URLs (the main one first), Bayut's `updated_at`, and when Nexus last saw it |

On later cycles, only the fields Bayut owns are rewritten: the listing fields above, and the agent only when Bayut's user changed. Stage, notes, owner, documents, the Form A date, the permit expiry and cheques are Nexus's own and are never touched.

## 5. When it runs

- It runs inside the Bayut cycle, only for a business with the switch on.
- The sync already reads Bayut's whole state list (`GET /properties?agency_id`, 100 a page). That one read now carries each listing's full fields, so bringing listings in costs **no extra Bayut calls**.
- The list is read whenever the business has listings Nexus made **or** the switch is on.
- "Off Bayut" is written only when the whole list was read and the listing was missing from it.
- If a run reads only part of the list, the import does what it can with what was read.
- A unit's own job (30 seconds after an edit) never runs the import.
- The settings show when listings were last brought in and how many cards come from Bayut.

## 6. Data (migration 115)

- `property_units`:
  - `bayut_import_id text`, unique per business
  - `bayut_import jsonb`: the box's facts
  - `bayut_imported_at timestamptz`
- `portal_settings`:
  - `bayut_import_on boolean not null default false`
  - `bayut_import_ran_at timestamptz`

The migration is safe to run twice, and is applied as the owner before deploying.

## 7. Not in this piece

- Taking a brought-in listing over, so that it is edited in Nexus and sent from Nexus.
- Copying Bayut's photos into Nexus's own photo store.
- Bayut leads.
- Property Finder listings.
