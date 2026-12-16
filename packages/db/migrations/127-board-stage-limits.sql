-- REM's stage limits (16 Dec 2026): an admin sets the most cards a board
-- column should hold; a column holding more turns red. One row per business
-- and step; no row, no limit.
begin;
set local lock_timeout = '5s';

create table if not exists board_stage_limits (
  organization_id  uuid not null references organizations(id) on delete cascade,
  step             text not null,
  max_cards        integer not null check (max_cards between 1 and 500),
  updated_at       timestamptz not null default now(),
  primary key (organization_id, step)
);

alter table board_stage_limits enable row level security;
drop policy if exists board_stage_limits_tenant_isolation on board_stage_limits;
create policy board_stage_limits_tenant_isolation on board_stage_limits
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update, delete on board_stage_limits to nexus_app;

commit;
