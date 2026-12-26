-- ============================================================
-- 144 — One Leads screen (26 Dec 2026)
-- ============================================================
--
-- The owner: "remove Pool leads, Data leads, My clients, Customers and all leads
-- comes to lead segment"; the funnel "new lead, contacted (WhatsApp, call,
-- email), no answer, follow up, interested, never answer, not interested,
-- negotiations, closed, agent, junk"; "keep easy drag and drop … tap pop up to
-- write comment when changing lead status".
--
-- 1. The five statuses that funnel adds. A business with no real-estate workflow
--    (Juris Prime) keeps its own list, so the check allows both.
-- 2. A date to follow up on, and whether its reminder went out.
-- 3. Comments and every move on a lead, with who and when. Never changed or
--    deleted by Nexus: the app may only read and add.
-- 4. SFS International's leads on a status its funnel no longer has are moved to
--    the nearest one, each with a comment saying what it was.
--
-- Safe to run twice. Apply as the owner, by hand, BEFORE deploy.sh.
-- Spec: docs/superpowers/specs/2026-12-26-one-leads-screen-design.md

begin;
set local lock_timeout = '5s';

alter table captured_leads drop constraint if exists captured_leads_status;
alter table captured_leads add constraint captured_leads_status check (status in (
  'uncontacted', 'contacted', 'interested', 'not_interested', 'call_booked', 'meeting_planned',
  'follow_up_done', 'negotiating', 'qualified', 'booked_elsewhere', 'sale_closed',
  'no_answer', 'follow_up', 'never_answer', 'agent', 'junk'));

-- A lead made from a chat is reached in that chat: someone on Facebook or
-- Instagram has neither a number nor an email.
alter table captured_leads drop constraint if exists captured_leads_reachable;
alter table captured_leads add constraint captured_leads_reachable
  check (phone is not null or email is not null or external_id like 'chat:%');

alter table captured_leads add column if not exists follow_up_at timestamptz;
alter table captured_leads add column if not exists follow_up_reminded_at timestamptz;
create index if not exists captured_leads_follow_up_due on captured_leads (follow_up_at)
  where follow_up_at is not null and follow_up_reminded_at is null;
create index if not exists captured_leads_by_holder on captured_leads (organization_id, assigned_employee_id, status);

create table if not exists lead_notes (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  lead_id          uuid not null references captured_leads(id) on delete cascade,
  -- Who wrote it; both empty when Nexus did.
  employee_id      uuid references employees(id) on delete set null,
  admin_id         uuid,
  -- Their name as it was, so an old comment still says who wrote it.
  author           text not null,
  kind             text not null default 'comment' check (kind in ('comment', 'status', 'given', 'added')),
  body             text check (char_length(body) <= 2000),
  from_status      text,
  to_status        text,
  sub_status       text,
  created_at       timestamptz not null default now()
);
create index if not exists lead_notes_by_lead on lead_notes (lead_id, created_at desc);

alter table lead_notes enable row level security;
drop policy if exists lead_notes_tenant_isolation on lead_notes;
create policy lead_notes_tenant_isolation on lead_notes
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert on lead_notes to nexus_app;
-- Default privileges give nexus_app every right on a new table: a lead's history is only ever added to.
revoke update, delete, truncate, references, trigger on lead_notes from nexus_app;

with moving as (
  select l.id, l.organization_id, l.status as was, l.sub_status as was_sub,
         case
           when l.status in ('call_booked', 'meeting_planned', 'follow_up_done') then 'follow_up'
           when l.status = 'qualified' then 'negotiating'
           when l.status = 'booked_elsewhere' then 'not_interested'
           when l.status = 'uncontacted' and l.sub_status in ('Tried, no answer', 'Switched off') then 'no_answer'
           else l.status
         end as now_status,
         case
           when l.status = 'booked_elsewhere' then 'Booked elsewhere'
           when l.status = 'contacted' and l.sub_status = 'WhatsApp sent' then 'WhatsApp'
           when l.status = 'contacted' and l.sub_status = 'Email sent' then 'Email'
           when l.status = 'contacted' and l.sub_status = 'Call back later' then 'Call'
           when l.status in ('interested', 'not_interested', 'negotiating', 'sale_closed') then l.sub_status
         end as now_sub
    from captured_leads l join organizations o on o.id = l.organization_id
   where o.slug = 'sfs-international'
     and (l.status in ('call_booked', 'meeting_planned', 'follow_up_done', 'qualified', 'booked_elsewhere')
          or (l.status = 'uncontacted' and l.sub_status is not null)
          or (l.status = 'contacted' and l.sub_status in ('WhatsApp sent', 'Email sent', 'Call back later')))
), noted as (
  insert into lead_notes (organization_id, lead_id, author, kind, body, from_status, to_status, sub_status)
  select m.organization_id, m.id, 'Nexus', 'status',
         'Moved when the new statuses came in. It was "' || case m.was
           when 'call_booked' then 'Call booked' when 'meeting_planned' then 'Meeting planned' when 'follow_up_done' then 'Follow-up done'
           when 'qualified' then 'Qualified' when 'booked_elsewhere' then 'Booked elsewhere' when 'contacted' then 'Contacted' else 'Un-contacted' end
           || '"' || coalesce(', ' || m.was_sub, '') || '.',
         m.was, m.now_status, m.now_sub
    from moving m
  returning lead_id
)
update captured_leads l set status = m.now_status, sub_status = m.now_sub
  from moving m where l.id = m.id;

commit;
