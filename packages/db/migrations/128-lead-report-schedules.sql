-- REM's scheduled email report (16 Dec 2026): per business, Off / every
-- morning / every Monday and up to five addresses. The hourly job sends the
-- lead report from the business mailbox and records when (or why not).
begin;
set local lock_timeout = '5s';

create table if not exists lead_report_schedules (
  organization_id  uuid primary key references organizations(id) on delete cascade,
  frequency        text not null default 'off' check (frequency in ('off', 'daily', 'weekly')),
  recipients       text[] not null default '{}' check (cardinality(recipients) <= 5),
  last_sent_at     timestamptz,
  last_error       text,
  updated_at       timestamptz not null default now()
);

alter table lead_report_schedules enable row level security;
drop policy if exists lead_report_schedules_tenant_isolation on lead_report_schedules;
create policy lead_report_schedules_tenant_isolation on lead_report_schedules
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update, delete on lead_report_schedules to nexus_app;

commit;
