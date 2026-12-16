-- REM's teams and permission sets (16 Dec 2026). A member of staff is in at
-- most one team; its leader sees the team's leads. A permission set is a
-- named bundle of rights; a member of staff has at most one. Neither changes
-- what an admin sees.
begin;
set local lock_timeout = '5s';

create table if not exists staff_teams (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references organizations(id) on delete cascade,
  name                text not null check (char_length(name) between 1 and 60),
  leader_employee_id  uuid references employees(id) on delete set null,
  created_at          timestamptz not null default now(),
  unique (organization_id, name)
);

create table if not exists permission_sets (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  name             text not null check (char_length(name) between 1 and 60),
  permissions      text[] not null default '{}'
                   check (permissions <@ array['see_all_leads', 'assign_leads', 'manage_lead_settings']::text[]),
  created_at       timestamptz not null default now(),
  unique (organization_id, name)
);

alter table employees add column if not exists team_id uuid references staff_teams(id) on delete set null;
alter table employees add column if not exists permission_set_id uuid references permission_sets(id) on delete set null;

alter table staff_teams enable row level security;
drop policy if exists staff_teams_tenant_isolation on staff_teams;
create policy staff_teams_tenant_isolation on staff_teams
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
alter table permission_sets enable row level security;
drop policy if exists permission_sets_tenant_isolation on permission_sets;
create policy permission_sets_tenant_isolation on permission_sets
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update, delete on staff_teams, permission_sets to nexus_app;

commit;
