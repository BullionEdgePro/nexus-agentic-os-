-- REM-style off-plan projects (16 Dec 2026). Each business keeps its own list
-- of off-plan projects and their payment plans; staff read it, an admin keeps
-- it. No outside project data is loaded.
begin;
set local lock_timeout = '5s';

create table if not exists offplan_projects (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references organizations(id) on delete cascade,
  name                  text not null check (char_length(name) between 1 and 120),
  developer             text check (char_length(developer) <= 80),
  area                  text check (char_length(area) <= 80),
  handover              text check (handover ~ '^20[0-9]{2}-Q[1-4]$'),
  starting_price_aed    bigint check (starting_price_aed > 0),
  bedrooms              text check (char_length(bedrooms) <= 40),
  status                text not null default 'selling' check (status in ('launching', 'selling', 'sold_out', 'completed')),
  plan                  jsonb not null,
  brochure_url          text check (brochure_url ~* '^https://'),
  notes                 text check (char_length(notes) <= 2000),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (organization_id, name)
);
create index if not exists offplan_projects_org on offplan_projects (organization_id, name);

alter table offplan_projects enable row level security;
drop policy if exists offplan_projects_tenant_isolation on offplan_projects;
create policy offplan_projects_tenant_isolation on offplan_projects
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update, delete on offplan_projects to nexus_app;

commit;
