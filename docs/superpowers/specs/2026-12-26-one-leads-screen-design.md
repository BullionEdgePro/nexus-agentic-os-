# One Leads screen, a simpler dashboard, My properties, off-plan search (26 Dec 2026)

The owner's list, before staff-own-leads (e73e8155) is deployed. Real-estate businesses only
(`BUSINESSES_WITH_WORKFLOW`, today SFS); Juris Prime, Zipicka and ABR keep their screens.
Agent = signed-in staff member. Admin = the owner or a business admin. A team leader keeps seeing their team.

## 1. Leads (migration 144)
- One door, `/deck/leads`. Pool leads, Data leads, My clients and Customers leave the menu.
  The one list holds portal leads, website and form leads, past Bayut leads and WhatsApp chat customers.
- An agent gets only leads they hold (and open-form leads they may take). Leads nobody holds: admin only.
- Funnel, in this order: New lead, Contacted (WhatsApp / Call / Email), No answer, Follow up, Interested,
  Never answer, Not interested, Negotiations, Closed, Agent, Junk.
  Keys kept: uncontacted, contacted, interested, not_interested, negotiating, sale_closed.
  New keys: no_answer, follow_up, never_answer, agent, junk. Old keys are mapped, old words kept as a comment.
- Board: a column per status, drag a card to move it. The drop opens a window: how contacted / follow-up date /
  a comment. Cancel puts the card back. Every comment and move is kept with who and when on the lead.
- Chat customers of the business become leads (form code `chats`), past ones marked as past; the lead follows the chat's agent.

## 2. Dashboard
Four parts: active listings, leads, leads forecast, agent performance forecast; plus what is due today.
Forecasts are plain sums, explained on the card: pace of the last 28 days, and a chance per status.

## 3. My properties
One door `/deck/bayut` ("My properties"; admin: "Properties"). Tabs: Add property, All live, Sale, Rent, Not live.
Agents see only their own listings everywhere in their account; admins see all, with an agent filter.

## 4. Off-plan (migration 145)
Bayut publishes no Dev Connect link for a CRM (its API reference has none; see docs/reference). Not scraped.
So: the agency's own off-plan listings on Bayut come in by themselves; an admin loads many projects at once from
a spreadsheet; one search (place, developer, type, bedrooms, price, handover, plan, % complete) in the CRM and on the website.
