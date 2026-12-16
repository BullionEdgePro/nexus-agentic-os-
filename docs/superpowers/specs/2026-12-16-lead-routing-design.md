# Lead capture and lead routing — design (16 Dec 2026)

## Why
REM takes leads from web forms, QR codes and webhooks (Zapier, Google Ads, a website) and hands each to an agent by a
rule per source: everyone can pick, fair rotation, one agent, or by hand — and passes a lead nobody touched to the next
agent. Nexus routes WhatsApp chats (round-robin by shift, weighted by load) but has no way in for a lead that is not a
WhatsApp message.

## What it does
- **Lead forms** (admin, Leads page): name, source label ("Website", "Google Ads", "Open house QR"…), how leads are
  given out, which agents (none ticked = every active staff member), and "pass on after N minutes if untouched".
  Each form has a private link (also a QR code to print) and the same link takes a JSON POST (Zapier, Google Ads lead
  form webhook, the business's own website).
- **Modes**: *Fair rotation* (fewest untouched leads, then whoever got one longest ago); *Everyone can take it* (first
  to press Take it); *One agent*; *By hand* (an admin assigns).
- **A lead** (name, phone and/or email, message) becomes a customer in Nexus (same phone = same customer; a customer
  who already has an agent stays with that agent — the lead says "returning customer"), with the form's source as
  "Came from". The agent gets a phone alert.
- **Leads page**: new leads first; the agent presses *Contacted* once they have called or written. In rotation, a
  lead not marked within the form's time goes to the next agent (each agent once, then round again), and they are alerted.
- **Safety**: a form takes at most 60 leads an hour; a hidden field catches bots; the form shows nothing of the
  business but its name; links can be switched off.

## Data (migration 122-leads-come-in.sql)
`lead_forms` (token, name, source, mode, agent_ids, pass_after_minutes, active) and `captured_leads` (form, contact,
name, phone, email, message, source, assigned_employee_id, assigned_at, tried_employee_ids, contacted_at,
returning). RLS like every business table; no delete.

## Not in this piece
A WhatsApp message to the agent (WhatsApp only allows a business to start a chat with an approved template — the phone
alert is used); office-hours windows per form (rotation already skips nobody; the pass-on timer covers absence).

## Calls made while building
- A captured lead with a phone becomes a WhatsApp customer (wa_id = the digits; a UAE 05x number gets 971); with only
  an email, an email customer. The message goes into the customer's notes ("From <form>: …").
- In fair rotation the "load" is the agent's leads not yet marked Contacted.
- Pass-on runs every 5 minutes in the worker; a returning customer's lead is never passed on (it belongs to their agent).
- When there is nobody else to pass to, the lead's clock restarts instead of being re-read every sweep.
- The Leads page sits in the menu under Work, next to Bayut / dubizzle.
