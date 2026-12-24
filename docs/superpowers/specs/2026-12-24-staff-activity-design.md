# Staff activity: everything every member of staff did, for the admin account

Owner, 24 Dec 2026: "make another tab for this only full admin can see that tab
for all activity of staff put it also on the header next to ai team be creative
also on that". Before it: "make sure for all staff connected account then even
old chat history ... will show on nexus also email fb etc. activity".

## Who sees it

The admin account only. Not staff, not a business's own admin (migration 119),
not the owner's "View as staff". Everything is under `/api/activity`, which the
server refuses to anybody else.

## The idea: a heartbeat for everybody

The AI team is a stage of lights. The staff are heartbeats: one line per person,
flat while nothing happens, a beat for every piece of work, taller for more. All
lines stand on one clock, with "now" at the right edge, and above them the beat
of everybody together.

## What counts as a piece of work

Only what a person did, by the person who did it:

- a reply on any channel, from Nexus, typed on their own phone, or sent from
  their own mailbox. A message brought in from before they connected counts too,
  at its own time;
- a listing added, moved, closed, advertised or taken off; photos (one piece per
  listing per hour, however many); documents; pocket links, proposals, agreements;
- a client file opened or moved; a customer added; a note, a call, a task done, an
  appointment, a campaign, a chat assigned or closed; a team chat message; an
  account connected.

Never: what an AI agent, a timer or an admin did. A reply typed in the Facebook,
Instagram or mailbox a business shares is in the list, named after the account:
Meta does not say who typed it.

A flat line is said for what it is. Somebody with no account connected is "not
connected", never "idle": Nexus cannot see their phone.

## Parts

1. `packages/db/src/staff-activity.ts`: one list of what counts (`ACTS`), used
   by all three reads, so the lines, the figures and the list cannot disagree.
   - `staffPulse(org | null, range)`: per person, per bin, per kind. 24 hours in
     quarter hours, 7 days in hours, 30 days in six hours.
   - `staffActs(org | null, {person, group, before, limit})`: the list, newest
     first, all the way back; each page says whether there is more.
2. `/api/activity/pulse`, `/acts`, `/accounts`, `/now` (the tab's few figures).
3. `/deck/staff-activity`: headline and four figures, the wall of heartbeats,
   the list of everything with its filters and a day to jump to, and beside it
   every connected account: working or not, what to do, and how far back its
   chats go.
4. The tab, beside "AI team": the last 24 hours as one small heartbeat, and how
   many people did something.

It follows the picked business, or all of them. The side menu's "Staff work"
stays: it is where one person's chats are read.
