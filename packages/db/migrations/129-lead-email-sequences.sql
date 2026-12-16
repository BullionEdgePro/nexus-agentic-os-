-- REM's email follow-up sequences (16 Dec 2026): an admin writes 1-5 steps;
-- each lead with an email that comes in while the sequence is on gets them in
-- turn, until it is finished or unsubscribes. A step is claimed before it is
-- sent (unique per sequence, lead and step), so it can never go twice.
begin;
set local lock_timeout = '5s';

alter table captured_leads add column if not exists email_opted_out_at timestamptz;
alter table captured_leads add column if not exists unsubscribe_token uuid not null default gen_random_uuid();
create unique index if not exists captured_leads_unsubscribe_token on captured_leads (unsubscribe_token);

create table if not exists lead_email_sequences (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  name             text not null check (char_length(name) between 1 and 80),
  source           text not null default 'all' check (source in ('all', 'bayut', 'form')),
  active           boolean not null default false,
  steps            jsonb not null check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) between 1 and 5),
  -- Leads that came in from this moment on get it: switching it on never mails the old book.
  active_since     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
-- Launch review (16 Dec 2026): by default a lead an agent has contacted gets no more automatic emails.
alter table lead_email_sequences add column if not exists stop_when_contacted boolean not null default true;
create index if not exists lead_email_sequences_by_org on lead_email_sequences (organization_id);

create table if not exists lead_sequence_sends (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  sequence_id      uuid not null references lead_email_sequences(id) on delete cascade,
  lead_id          uuid not null references captured_leads(id) on delete cascade,
  step             integer not null check (step between 0 and 4),
  claimed_at       timestamptz not null default now(),
  sent_at          timestamptz,
  error            text,
  unique (sequence_id, lead_id, step)
);
create index if not exists lead_sequence_sends_by_lead on lead_sequence_sends (lead_id);

alter table lead_email_sequences enable row level security;
drop policy if exists lead_email_sequences_tenant_isolation on lead_email_sequences;
create policy lead_email_sequences_tenant_isolation on lead_email_sequences
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
alter table lead_sequence_sends enable row level security;
drop policy if exists lead_sequence_sends_tenant_isolation on lead_sequence_sends;
create policy lead_sequence_sends_tenant_isolation on lead_sequence_sends
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update, delete on lead_email_sequences, lead_sequence_sends to nexus_app;

commit;
