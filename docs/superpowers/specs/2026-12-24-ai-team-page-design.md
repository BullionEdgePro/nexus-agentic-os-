# The AI team page: one per business (24 Dec 2026)

## Why

The owner: "make sure the page for ai system is separated for each of the business then it
has a good dash board showing each ai agentic agent showing their own work and has a good
graphics and design to my boss will be impress like in a futuristic one".

A boss opens it, sees one business, sees every AI agent that business has, and sees what each
one really did. Nothing on it is invented: an agent with no work says why.

## What it is

- `/deck/ai-team`, opened from its own tab in the header, beside the search (the owner, 24 Dec
  2026: "put ai team tab on the header not in the side bar be creative and it only show for
  admin account"). It is in no side menu and no phone menu; Ctrl+K still finds it.
- For the ADMIN ACCOUNT only: not staff, not a business's own admin (migration 119), and not in
  "View as staff". The server refuses the others too.
- It follows the picked business like every other page (`?business=`). The owner's switch is the
  console's shared one (lib/business-tabs.tsx) with each business's real logo. Juris Prime and Juris Prime Legal are two pages, two sets of numbers.
- Data: `GET /api/organizations/:slug/ai-team`, read under the business's own tenant. Two reads
  widen on purpose, each filtered to the business it SERVES, because the row lives with the
  number's owner: reply checks and Needs attention findings.

## The tab

A small live stage, not a menu item: a star over a floor ring with one light per agent, lit only
if that agent worked in the last 24 hours and taller for more work, beside the words "AI team"
and one true status ("4 working", "1 needs fixing"). It wears the picked business's own colours.
On the page itself the room rises to meet the tab, so the tab reads as the door of the room.
What it shows is what the page last read (lib/ai-team-pulse.ts, kept per business); it asks for
itself only when that is older than five minutes, and with nothing read yet it shows no number.

## The agents

An agent is on a business's page when the business has it, or it has ever worked there.

| Crew | Agents |
| --- | --- |
| Talks to customers | Chat agent, Safety checker, Memory keeper |
| Runs the work | Lead scorer; Desk manager, Document reader, Follow-up reminder (JurisPrime family); Listings sync (SFS); Chat sharer (where it is on or has worked) |
| Learns and keeps watch | Knowledge reader, Rule learner, Watchtower, Website guard, Forecaster |
| Helps the staff | Reply helper, Message writer, Listing writer (businesses with a listings board), Data analyst, Nexus guide |

`kind`: "ai" uses a model; "auto" follows fixed rules. The page says which.

## States, each with one plain sentence

- working: did work in the last 24 hours, or it is a watcher whose last run is on time.
- ready: on, nothing to do now.
- waiting: needs something only people can give (a WhatsApp line, pages to read).
- off: switched off.
- trouble: its schedule has stopped, or it is failing.

A schedule that serves every business says nothing about one of them. So the listings sync
answers for this business's own Bayut key, the knowledge reader for this business's own pages,
and the website guard for this website's own last check.

Work counts are records in the database, 30 days and ever, by Dubai day. No customer's name
leaves the read: the feed says "Scored a message: high, wants to buy", never whose.

Tried is not done. Left out of the counts: a reply the safety checker's model never read, a file
the desk manager's model gave no answer on, a website check that could not run, and a document
staff put in place of one the AI filed. A quote the send rules held back is told as "not sent".
A website check has passed only when Business HQ has no warning about it, in Business HQ's words.

On-demand helpers left no record until now. `ai_helper_uses` (migration 141) records a use:
the business, which helper, when. Not who, not what they asked. Written after the helper has
answered, and never able to fail the answer or hold it back more than a second.

## The look

A dark mission-control screen in both themes. The light source is the business's own colour.

1. The stage: the business's real logo on a white plate, floating over a tilted, slowly turning
   floor; one column of light per agent around it, taller for more work in 30 days (log scale,
   said on the page). AI agents are the brand's light with a round top; automatic workers are
   ice white with a square top. An agent with nothing to show is an unlit ring. Names and
   figures stand left and right with a thin line to their light.
2. Each business its own room: Juris Prime a guilloche seal and stamped certificates; Juris
   Prime Legal a coin edge and a wall of law books; SFS a plot plan and the Dubai skyline;
   Zipicka a barcode ring and parcels; ABR a star floor and a colonnade.
3. Four figures, and "the one thing that would wake N agents" when several wait for the same.
4. A card per agent (state, figure, 30 daily bars, last thing done), and beside them the ten
   newest pieces of work. Pointing at a light or a name lights both, and says under the picture
   what that agent did last.
5. A card or a light opens the agent's own panel: what it does, what it never does, its
   figures, its bars, its latest work, a link to its screen.

Pulses run only to agents that worked in the last 24 hours. No motion under reduced motion.
Works at 400 px wide. Body text 15 px or more, nothing under 13 px. It reads again every minute.

## Also on this branch

- Migration 140: `nexus_dot` reads each stored vector once instead of once per number. On live
  the same 92 matches came back in 0.14 s instead of 6.8 s, so the chat agent's 8 s limit no
  longer drops it to word search.
- Ten pages did not follow the picked business. Agent settings, Agent quality, Bulk messaging,
  Campaigns, Catalogue and Team chat always opened on Zipicka; Tasks, Appointments, Staff work and
  the Workspace on all five businesses at once. They now open on the business picked in the menu,
  and Agent quality and Campaigns drop a late answer for a business no longer on screen. Checked by
  opening every menu door of every business (158) and reading which business each one asked for.

## Approaches weighed

- A picture or PDF for the boss: quick, but out of date the next day.
- One page with all businesses side by side: the owner asked for them apart.
- A 3D library: heavy for one page; SVG and CSS 3D do it with nothing to download. Chosen.
