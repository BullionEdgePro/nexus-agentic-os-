-- REM's monthly goals on the dashboard (17 Dec 2026): a business's targets for
-- new leads, closed leads and closed deal value each month. One row per
-- business; empty columns mean "no target set". Audit:
-- docs/superpowers/specs/2026-12-17-rem-dashboard-audit.md
begin;
set local lock_timeout = '5s';

create table if not exists lead_goals (
  organization_id  uuid primary key references organizations(id) on delete cascade,
  new_leads        integer check (new_leads is null or new_leads between 0 and 1000000),
  closed_leads     integer check (closed_leads is null or closed_leads between 0 and 1000000),
  deal_value_aed   numeric(16, 0) check (deal_value_aed is null or deal_value_aed between 0 and 100000000000),
  updated_at       timestamptz not null default now()
);

alter table lead_goals enable row level security;
drop policy if exists lead_goals_tenant_isolation on lead_goals;
create policy lead_goals_tenant_isolation on lead_goals
  using (
    organization_id::text = current_setting('app.current_org', true)
    or current_setting('app.tenant_scope', true) = 'all'
  )
  with check (
    organization_id::text = current_setting('app.current_org', true)
    or current_setting('app.tenant_scope', true) = 'all'
  );

grant select, insert, update, delete on lead_goals to nexus_app;

commit;
