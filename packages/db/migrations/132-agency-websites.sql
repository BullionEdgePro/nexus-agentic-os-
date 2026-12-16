-- The agency website (16 Dec 2026): one public page per business, off until an
-- admin switches it on. Its enquiries arrive through a "Website enquiries"
-- lead form, so they follow the business's lead routing.
begin;
set local lock_timeout = '5s';

create table if not exists agency_websites (
  organization_id  uuid primary key references organizations(id) on delete cascade,
  enabled          boolean not null default false,
  headline         text check (char_length(headline) <= 120),
  about            text check (char_length(about) <= 1000),
  lead_form_id     uuid references lead_forms(id) on delete set null,
  updated_at       timestamptz not null default now()
);

alter table agency_websites enable row level security;
drop policy if exists agency_websites_tenant_isolation on agency_websites;
create policy agency_websites_tenant_isolation on agency_websites
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update, delete on agency_websites to nexus_app;

commit;
