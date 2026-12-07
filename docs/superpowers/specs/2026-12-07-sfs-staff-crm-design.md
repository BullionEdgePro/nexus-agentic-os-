# SFS staff CRM: real customers, owners as clients, list-on-save, AI help — design

- **Date:** 7 Dec 2026
- **Why (owner's words):** "change the nexus dashboard for sfs staff, make it more reliable … like a professional CRM, don't put any unnecessary things … make my staff work faster and reliable." Four asks:
  1. Needs attention shows only the important matters about customers (Bayut and other outside customers).
  2. The Customers tab holds only real customers who came from outside (Bayut, Meta, dubizzle, other outside sources), never staff or personal contacts.
  3. Clients = property owners. They come in when staff add a unit on Workflow: form 1 owner details, form 2 unit information; saving publishes to Bayut and dubizzle. Staff can tag people (urgent, to do, …).
  4. An AI helper in the unit form for title, description and pricing.
- **Agreed in conversation (owner, 7 Dec):** who counts as a customer = **"anyone from outside"** (option picked); the Needs attention list in §3 ("yes"); parts 3–4 and the build order ("Yes, write it"). Owner's standing rule: take Claude's recommended option at choice points; deploys need the owner's "Deploy it".
- **Builds on:** `2026-12-06` inbox monitor (conversation `source` in `packages/db/src/conversations.ts` `getConversationsForOrganization`, migration 116 `conversations.ad_referral`), `2026-12-05-bayut-listings-come-in-design.md`, the Bayut connection (`apps/api/src/services/bayut-sync.ts`, `packages/shared/src/portals/*`), the workflow board (`apps/web/app/deck/workflow/board/*`, `apps/api/src/routes/workflow-board.ts`), Needs attention (`apps/web/app/deck/operators/page.tsx`, `apps/api/src/routes/operators.ts`), Customers (`apps/web/app/deck/customers/page.tsx`, `apps/api/src/routes/contacts.ts`, `packages/db/src/contacts.ts`).

## 0. Goals, non-goals, anti-goals

**Goals**
- A staff member's Customers tab, Needs attention and Clients tab each show only what is theirs to act on, with nothing extra.
- Adding a unit is one sitting: owner, unit, photos, papers, text, Save — and it is on Bayut if it is complete.
- Every number and list is exact (reliability first): a customer is never lost, never shown twice, never shown to the wrong person.

**Non-goals (this design)**
- Admin screens stay as they are (admin Needs attention, admin inbox, Staff work). Admins get the new Customers filters and the Clients tab, nothing else changes for them.
- Property Finder publishing (still waiting for PF's API documents). PF *leads* are recognised (§1).
- Arabic listing text, AI photo editing, outside market price data.
- Changing the 151 listings brought in from Bayut (`bayut_import_id` cards) — they keep their 5 Dec rules.
- Other businesses (Zipicka, Juris Prime): the Clients tab and two-step unit form appear only for businesses that use the real-estate workflow board. The "came from" record and Customers rule apply to every business (they are correct everywhere).

**Anti-goals (a failure even if it works)**
- A real customer disappearing from a staff member's Customers tab or Needs attention.
- An incomplete, wrong or duplicate listing going to Bayut; publishing anything the staff member did not knowingly ask for.
- The AI writing a fact that was not entered (a view, an amenity, a price, a date).
- The same owner created twice; an owner shown as a "customer".
- More buttons, panels or numbers than a staff member needs.

## 1. Piece 1 — where a customer came from, and the Customers tab

### 1a. The record (new, on `conversations`, migration 117)
*Claude's call after the builder check:* the record sits on the **conversation**, not the contact, because a conversation belongs to one business while a contact can be served by several (`served_organization_ids`). "When did this person first write to *this* business, and from where" is then exact per business. For a person, the Customers views use their earliest conversation in that business that has `first_inbound_at`.
- `origin_kind` text: `bayut` | `dubizzle` | `property_finder` | `meta_ad` | `campaign` | `staff_link` | `direct`.
- `origin_detail` text (≤200): the portal reference / ad headline / campaign name / staff member's name.
- `origin_unit_id` uuid null → `property_units(id)` on delete set null: the unit the portal message named, when Nexus can match it.
- `first_inbound_at` timestamptz: when this person first wrote to the business from outside (null = never wrote).
- Set **once**, on the person's first inbound message, in the worker's inbound paths (both `answerOneMessage` and the staff-number path, the same places `recordAdReferral` runs). Never overwritten afterwards. Written with `where first_inbound_at is null` so two workers can't race.

### 1b. How the kind is decided (first matching rule wins)
1. **Portal** — the first message carries a portal's ready-made text or link: `bayut.com`/"Bayut" → `bayut`; `dubizzle.com`/"dubizzle" → `dubizzle`; `propertyfinder.ae`/"Property Finder" → `property_finder`. The listing reference in it is matched to a unit (Nexus-made unit refs on `unit_portals`, `property_units.bayut_import_id`, or the unit reference) → `origin_unit_id`.
   - **Real shapes, from SFS's own chats (read-only check, 7 Dec, owner's OK):** every portal message so far was a customer sending the listing link, not a portal form:
     - Bayut: the bare link `https://www.bayut.com/property/details-<number>.html`, no other text. `<number>` is the Bayut listing id → match `property_units.bayut_import->>'bayutId'` (present on all 151 brought-in units) or the Bayut id Nexus stored when it sent the unit.
     - Property Finder: "Hi, I found this home on Property Finder. Please check it out…" or "Hi, check out this property I found on Property Finder." + `https://www.propertyfinder.ae/en/plp/buy/<type>-for-sale-dubai-<area>-<number>`. No PF connection yet, so no unit match.
     - dubizzle: a short link `https://dubizzle.com/s/<code>`. Nexus must not open the link to resolve it, so no unit match.
     - Fixtures: these three shapes plus variants (link with text before/after, `bayut.com` without `www`, upper case). Match the domain, not the wording.
2. **Meta ad** — the conversation has `ad_referral` (migration 116).
3. **Campaign** — the same rule the inbox uses: a Bulk send to this contact on the same channel within 30 days before the first inbound.
4. **Staff link** — `referred_by_employee_id` on the conversation.
5. **Direct** — anything else (referral, walk-in, someone who found the number).
   - *Claude's call (personal contacts):* a `direct` chat that arrives on a **staff member's own number** is held as **"To confirm"**: it is not counted as a customer and stays out of Needs attention until that staff member taps **"Customer"** (or "Not a customer"). A "To confirm" strip with the count sits at the top of their Customers tab. On the business's main number, `direct` counts as a customer at once. Portal, Meta ad, campaign and staff-link chats are customers at once on any number. Stored as `conversations.confirmed_customer_at` (null = not yet).
- The inbox's computed `source` gains the three portal kinds, reading `origin_kind` when it is a portal, so the inbox tag and the Customers chip always agree. One shared label function in `packages/shared`.

### 1c. Backfill (in migration 117, after the columns)
- For every existing conversation with at least one inbound message: `first_inbound_at` = its first inbound message time, and the kind from the same rules applied to that first message. Conversations with no inbound message stay null.
- Existing `direct` chats on staff members' own numbers are backfilled as **confirmed** (`confirmed_customer_at` = migration time) when a person has already replied in them; otherwise "To confirm". So no customer a staff member is already working with disappears on day one.
- Re-runnable (only fills nulls). Takes a backup first like every migration.

### 1d. Who is on the Customers tab
A contact is a **customer** when all hold:
- one of their conversations in this business has `first_inbound_at` set and is a confirmed customer (§1b rule 5) (they actually wrote from outside — imported lists such as the 2,284 Damac owners stay out until they reply; then they are `campaign` if a Bulk send reached them in the 30 days before, else `direct`);
- `not_a_customer_at is null`;
- not a colleague (their WhatsApp id is not an active employee's `whatsapp_number` — reuse `looksLikeAColleague`);
- not an owner-only person: a contact that owns a unit (§3) is a **client** and shows on Clients; it also shows on Customers only if its `origin_kind` is a portal, `meta_ad` or `campaign` (they also came to rent/buy).
- *Claude's call (whose customer it is):* a staff member sees a customer when **any** of these holds: the customer is in their book (`owner_employee_id`), or one of the customer's chats in this business is assigned to them or they are a collaborator on it (`conversationVisibleTo`, the rule today's staff Needs attention and inbox already use). A customer with no book owner and no assigned chat is seen by admins (and stays in admin Needs attention as today) — never silently by nobody: admin Customers gets a "Nobody's yet" chip with the count.
- **Portal lead with no book owner:** when `origin_unit_id` is set and the contact has no `owner_employee_id`, the unit's agent becomes the book owner (so a Bayut lead lands with the agent of that listing). Chat routing is not changed by this.

### 1e. The Customers tab (staff and admin)
- **Filter chips with counts** at the top: All · Bayut · dubizzle · Property Finder · Meta ads · Campaign · Staff link · Direct (a chip with 0 is hidden). Search by name or number (local 05… numbers found, as on Staff work).
- **Each row:** name, source chip (with the unit's short reference when matched), last message time, tags (§3d), next follow-up if any. Nothing else.
- **Detail panel:** contact details, source line ("Came from Bayut · SFS-1023 · 3 Dec"), the unit they asked about (opens the card), tags, notes, chats (open in Inbox), follow-ups. Lead-score history and memory/erase stay, but folded under "More" for admins only. CSV export stays admin-only.
- Sorted by last message, newest first. The list is paged (no silent 100 cap): "Showing 100 of 412 · Show more".

## 2. Piece 2 — Needs attention for staff

Staff open Needs attention and see **only what they must act on today, about their own customers and units, most urgent first**. Admin Needs attention is unchanged.

Items (in this order of urgency within the list, then by how long it has waited):
1. **New customer not answered yet** — a customer (§1d) whose conversation has no reply from a person yet. Shows the source chip and how long they have waited. (An AI reply does not count as answered by a person.)
2. **Customer waiting on you** — the customer's message is the last one and no person has replied (today's customer-waiting rule, limited to §1d customers).
3. **Follow-up due or late** — their tasks due today or overdue.
4. **Viewing today or tomorrow** — bookings assigned to them.
5. **Unit problem** — on a unit where they are the agent: Bayut refused it (shows Bayut's reason), or the Trakheesi permit expires within 14 days (and Form A, if an expiry is stored).
6. **Tagged Urgent or To do** — their customers or clients carrying either tag (§3d), until the tag is removed.

- Not shown to staff: system, WhatsApp health, knowledge, wording-review and agent findings (admin-only, as today); colleagues; "Not a customer"; people who never wrote.
- **Each item has one button** that goes straight to the place to act: Reply (opens the chat), Open follow-up, Open booking, Open unit, Open person. Plus the existing "snooze" where it exists today.
- **Computed live when the page opens** (not from the 10-minute sweep), so it is never stale; the sidebar count is the same query's count. The admin view keeps using `operator_findings`.
- A failed load shows the house error (outline + Try again); a failed refresh keeps the list under a dated "Couldn't refresh" line (the Staff work rule).

## 3. Piece 3 — add a unit in two steps, list on Save, Clients, tags

### 3a. Step 1 — Owner
- Search box: finds owners among the staff member's own clients, and an **exact phone match across the whole business** (so the same owner is never created twice; if found outside their book: "Already an SFS client — linked", without showing the other agent's notes).
- Or **New owner:** name (required), mobile (required, normalised to +971…; WhatsApp assumed), email (optional), notes (optional). Created as a contact in the staff member's book; no message is sent to the owner.
- "Next" goes to step 2. Back keeps what was typed.

### 3b. Step 2 — Unit (everything Bayut needs, in groups)
- **Basics:** rent or sale, property type, bedrooms, bathrooms, size (sq ft), furnishing, price (AED; yearly rent or asking price), cheques (rent).
- **Location:** community/building via the existing Bayut location search (sets the Bayut location id), unit reference.
- **Papers:** Form A signed date, Trakheesi permit number, permit expiry.
- **Photos:** at least 3 (existing upload with automatic JPEG conversion); first photo = cover; drag to reorder.
- **Title & description** (with the AI helper, §4).
- **Agent:** defaults to the person adding it; only admins can pick someone else.
- A small "What's still missing" line updates as fields fill in, using the same checks the server uses (`moveProblem`, `portalProblems`, `bayutProblems` — one source of truth, no second copy of the rules in the form).

### 3c. Save
- The button says what will happen:
  - **"Save and list on Bayut"** when every check passes and Bayut is connected — the unit is created on **S9 Listing & ads** with the owner linked, and Bayut is switched on for it (Bayut alone, which carries dubizzle on SFS's plan — commit a139a38). The send is queued at once. The card then shows "Sending to Bayut…" → "Live on Bayut" or Bayut's refusal reason. Credits/plan rules are Bayut's; Nexus shows its answer.
  - **"Save as draft"** when something is missing — the unit is created on **S5 Classify unit** with a banner "Missing: 2 photos, permit expiry" and a **List on Bayut** button that re-runs the checks and does the same as above once complete.
- *Claude's call (skipping S6–S8):* "Save and list" goes from S5 straight to S9, which the board's own rules already allow (`moveProblem` needs only classification, Form A date and a valid permit — all collected in step 2). The move is recorded in `workflow_moves` like any other, with the note "Listed from the add form". The rent/sale paperwork of S6/S7 (cheques, Ejari-ready, title deed, owner documents) is **not blocking**: it shows on the card as a "Papers to collect" checklist the agent ticks later. Bayut does not need it.
- The "What's still missing" line and the draft banner evaluate `portalProblems` **as if the card were on S9**, so a draft on S5 never shows "move the card to Listing & ads" as missing.
- Unit + owner link + fields + photos are saved together: if any part fails, nothing is half-saved and the form keeps everything typed, with the reason.
- Saving twice (double tap, slow network) never makes two units: the form sends a one-time key; the server returns the first unit for a repeated key.
- If Bayut's rules change after SFS's open question to Bayut (Exposure plan), only the Bayut call changes; this flow stays.

### 3d. Clients tab (owners) and tags
- **Clients** (new sidebar item, real-estate businesses only, next to Customers): every contact that owns at least one unit. Staff see clients in their book or owning a unit they are agent on; admins see all.
  - Row: name, phone, units as status chips (Draft · Live on Bayut · Refused · Let · Sold), tags, last contact.
  - Detail: contact details, units (open the card), chats, tags, notes.
- *Claude's call after the builder check (tags stay where they are):* tags remain on **conversations** (`conversations.tags`, per business), so nothing leaks between businesses, saved Bulk customer lists (`packages/db/src/segments.ts`) keep working unchanged, and Zipicka/Juris Prime see no change. On Customers and Clients a person shows the **union** of their conversation tags in this business; tagging a person there writes to their most recent conversation in this business (every contact has one — `ensureContactForServingBusiness` opens it); removing a tag removes it from all their conversations in this business. No tag migration.
- **Quick tags** offered first: Urgent, To do, Call back, Viewing booked, Hot, Not interested. Any other text is allowed. Urgent and To do feed Needs attention (§2 item 6).

## 4. Piece 4 — AI helper in step 2

- **"Write it for me"** next to Title & description: sends the facts entered so far (type, purpose, rooms, size, furnishing, community/building, amenities ticked, price, availability) to the existing Claude writer (`apps/api/src/lib/message-writer.ts`, `NEXUS_WRITER_MODEL`). Returns:
  - a title of 10–100 characters (Bayut's limit),
  - a plain-text description of at least 50 characters (Bayut takes plain text), in English.
  - Both fill the fields for the staff member to edit; nothing is saved until they press Save.
- **Rules for the writer:** use only the facts given; never add views, amenities, distances, prices, dates or claims that were not entered; no ALL CAPS or emoji; no phone numbers or links (Bayut rejects contact details in text).
- Disabled until at least type, purpose, bedrooms (or "studio"/commercial) and community are filled ("Fill type, rooms and community first").
- Limit 30 writes per person per hour; on failure: "Couldn't write it — try again", the form is untouched.
- **Price check** (no AI): under the price field, SFS's own listings (Nexus units + brought-in Bayut listings) of the same purpose, type, community and bedrooms: "12 SFS listings like this: AED 85k – 140k, middle 110k · yours is above the middle". Fewer than 3 matches: "Not enough SFS listings like this to compare." Never an outside market figure, never a suggested price.

## 5. Approaches considered

1. **Build on what Nexus already has (chosen).** Add the "came from" record to conversations (per business), keep tags on conversations, reuse the board's units, owner link, checks and Bayut sync, reuse the Claude writer. One copy of every customer and unit; the rules that decide "complete for Bayut" stay in one place. Delivered in 4 pieces, each deployed on its own.
2. **A separate CRM section** (its own customers/owners/listings tables and screens). Cleaner to design from scratch, but it keeps a second copy of the same people and units that would drift from the inbox and the board — against "reliable".
3. **Only reshape the screens (filters in the browser, no new columns).** Fast, but it can't tell an imported list from a real customer or a Bayut lead from a direct one, so the Customers rule in §1d would be guesswork.

Owner chose 1 (standing rule: Claude's recommendation; stated in conversation 7 Dec).

## 6. Build order, releases and checks

1. Piece 1 (migration 117: origin columns on conversations, backfill; Customers tab).
2. Piece 2 (Needs attention for staff).
3. Piece 3 (two-step add unit, list on Save, Clients, tags in inbox).
4. Piece 4 (AI helper, price check).

- Each piece: tests written first; web + API test suites green; `tsc` clean; checked on the practice copy (mock) on laptop and phone — never on live conversations; a fresh review of the piece; then deploy **only on the owner's "Deploy it"** (backup, migration by hand if any, `deploy.sh`, checks PASS, 0 log errors).
- Migration 117 is the only schema change across the four pieces if possible; if piece 3 needs a column (one-time save key), it goes in 118.

## 7. Left to the builder

- Exact SQL shapes, indexes and query plans (keep the Customers and Needs attention queries under ~200 ms for SFS's ~2,600 contacts).
- Where the shared portal-message matcher lives and its tests (fixtures from real samples, §1b).
- Screen layout within the existing Nexus design (compact rows, house error states, phone layout one pane at a time).
- How the live Needs attention query is split per item type.
- Copy wording, within the house style (plain words, no jargon).

## 8. Do portal leads reach Nexus? (answered by the read-only live check, 7 Dec)

- **Only partly.** Of SFS's 16 staff records, only **4 numbers are connected to Nexus**: Atif (the main number, ending 5436), Keshav (0420), Nouman (3848), Pooja (4305). The other agents with Bayut users (Abdul Basit, Ali Sajjad, Aqib, Azizullah, Jehanzeb, Kirthi, Rida, Rinal, Shahnawaz, SFS Official) have no line in Nexus, so a customer who taps WhatsApp on *their* listing reaches the agent's own phone, not Nexus.
- **What reached Nexus so far:** 8 messages carrying a portal link (Bayut 4, Property Finder 3, dubizzle 1) from about 5 people, 23 Oct – 10 Nov, **all on Keshav's line** — which Meta cut off on 13 Nov. None since. That fits: SFS's Bayut account was inactive until 1 Dec and listings go out through the API only since 4–7 Dec.
- **Volume is real on the connected lines:** in the last 30 days, Atif 48, Nouman 35, Keshav 30, Pooja 28 conversations had a customer message.
- *Claude's call:* **piece 1 goes ahead as designed.** It labels every portal lead that reaches Nexus, matches Bayut links to the unit, and gives the listing's agent the customer. It cannot see leads that never reach Nexus; the fix for that is outside the code (§9): connect each listing agent's WhatsApp number to Nexus, the way Nouman's and Pooja's are, and reconnect Keshav. A Bayut **lead import** (Bayut sending lead details by API or email) would be a later piece, and only if Bayut's Profolio docs offer it. Not part of this design.
- **Staff-record clean-up seen in the check (admin task, not code):** "Pooja" exists twice with the same number; Amira and Kirthi share a number ending 1415; "SFS Official" carries Atif's main number. The colleague rule (§1d) still works, but staff work counts and the agent picker may show doubles until an admin tidies them.

## 9. Open items outside this design

- SFS's question to Bayut about the Exposure-based plan (sent 7 Dec). Until answered, "list on Bayut" sends Bayut alone, which carries dubizzle.
- **For portal leads to show up (§8):** connect each listing agent's WhatsApp number to Nexus (11 agents have none), and reconnect Keshav's line (cut off since 13 Nov). Owner/staff task.
- Pooja has no Bayut user, so her units can't pass `bayutProblems` until a Profolio user is made and linked (an admin task in Portal settings).
