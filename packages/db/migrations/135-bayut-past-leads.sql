-- Past Bayut leads (17 Dec 2026). The owner: "make also the staff all previous
-- leads from their bayut account ... came into nexus sfs international".
-- The live read only asks Bayut for enquiries since yesterday, so everything
-- older never came in. Nexus now walks back through Bayut month by month, in
-- the background, inside the call budget, and keeps where it got to here.
--
-- A lead brought in this way keeps its real Bayut date and is marked
-- from_history: it is never passed on to another agent for being untouched,
-- never sent a follow-up email, never pushed, and not counted as "needs you".

alter table captured_leads add column if not exists from_history boolean not null default false;

create table if not exists bayut_lead_history (
  organization_id  uuid primary key references organizations(id) on delete cascade,
  -- The last day of the next month-window to read (Bayut's created_to), walking back.
  next_to          date not null,
  channel          text not null default 'email' check (channel in ('email', 'whatsapp', 'phone')),
  page             integer not null default 1 check (page between 1 and 10000),
  -- Leads found in the window being read, and how many whole windows in a row had none.
  window_found     integer not null default 0 check (window_found >= 0),
  empty_windows    integer not null default 0 check (empty_windows >= 0),
  imported         integer not null default 0 check (imported >= 0),
  started_at       timestamptz not null default now(),
  done_at          timestamptz,
  last_error       text check (last_error is null or char_length(last_error) <= 500),
  updated_at       timestamptz not null default now()
);

alter table bayut_lead_history enable row level security;
drop policy if exists bayut_lead_history_tenant_isolation on bayut_lead_history;
create policy bayut_lead_history_tenant_isolation on bayut_lead_history
  using (
    organization_id::text = current_setting('app.current_org', true)
    or current_setting('app.tenant_scope', true) = 'all'
  )
  with check (
    organization_id::text = current_setting('app.current_org', true)
    or current_setting('app.tenant_scope', true) = 'all'
  );
grant select, insert, update, delete on bayut_lead_history to nexus_app;
revoke truncate, references, trigger on bayut_lead_history from nexus_app;

-- Who got each Bayut lead on Bayut, so a member of staff who connects their
-- Bayut profile later can collect the ones nobody could be matched to.
alter table captured_leads add column if not exists bayut_agent_name text check (bayut_agent_name is null or char_length(bayut_agent_name) <= 200);
alter table captured_leads add column if not exists bayut_agent_email text check (bayut_agent_email is null or char_length(bayut_agent_email) <= 320);

-- "Connect my Bayut" (17 Dec 2026): a member of staff picks their own Bayut
-- profile. When its email is theirs it links at once; otherwise it waits here
-- for an admin, so nobody can take a colleague's leads by picking their name.
create table if not exists bayut_link_requests (
  organization_id  uuid not null references organizations(id) on delete cascade,
  employee_id      uuid not null references employees(id) on delete cascade,
  bayut_user_id    integer not null check (bayut_user_id > 0),
  bayut_user_name  text check (bayut_user_name is null or char_length(bayut_user_name) <= 200),
  requested_at     timestamptz not null default now(),
  primary key (organization_id, employee_id)
);
alter table bayut_link_requests enable row level security;
drop policy if exists bayut_link_requests_tenant_isolation on bayut_link_requests;
create policy bayut_link_requests_tenant_isolation on bayut_link_requests
  using (
    organization_id::text = current_setting('app.current_org', true)
    or current_setting('app.tenant_scope', true) = 'all'
  )
  with check (
    organization_id::text = current_setting('app.current_org', true)
    or current_setting('app.tenant_scope', true) = 'all'
  );
grant select, insert, update, delete on bayut_link_requests to nexus_app;
revoke truncate, references, trigger on bayut_link_requests from nexus_app;
