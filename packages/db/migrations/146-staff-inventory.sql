-- Staff Inventory (28 Dec 2026). The owner: a tab in Real estate management where
-- staff add an inventory file, or list a unit by hand, and every staff member of
-- the business sees it.
--
-- staff_inventory_files: the file as it was given, kept and downloaded.
-- staff_inventory_units: one unit, read from a sheet (file_id) or typed in.
--
-- The app reads one business's own; nothing here reaches Bayut or the website.
-- Taking something out keeps the row (removed_at), so nothing is lost by a tap.
-- Additive and safe to run twice.
begin;
set local lock_timeout = '5s';

create table if not exists staff_inventory_files (
  id                      uuid primary key default gen_random_uuid(),
  organization_id         uuid not null references organizations(id) on delete cascade,
  file_name               text not null check (char_length(file_name) between 1 and 200),
  mime                    text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/csv',
                            'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
  size_bytes              integer not null check (size_bytes between 1 and 10485760),
  sha256                  text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes                   bytea not null,
  note                    text check (char_length(note) between 1 and 300),
  added_by_employee_id    uuid references employees(id) on delete set null,
  added_by_admin_id       uuid,
  added_by_name           text not null check (char_length(added_by_name) between 1 and 120),
  created_at              timestamptz not null default now(),
  removed_at              timestamptz,
  removed_by_employee_id  uuid references employees(id) on delete set null,
  removed_by_admin_id     uuid
);
create index if not exists staff_inventory_files_here on staff_inventory_files (organization_id, created_at desc) where removed_at is null;
create unique index if not exists staff_inventory_files_once on staff_inventory_files (organization_id, sha256) where removed_at is null;

create table if not exists staff_inventory_units (
  id                      uuid primary key default gen_random_uuid(),
  organization_id         uuid not null references organizations(id) on delete cascade,
  file_id                 uuid references staff_inventory_files(id) on delete set null,
  building                text check (char_length(building) between 1 and 120),
  unit_no                 text check (char_length(unit_no) between 1 and 40),
  community               text check (char_length(community) between 1 and 120),
  property_type           text check (property_type in ('apartment', 'villa', 'townhouse', 'penthouse', 'office', 'shop', 'warehouse', 'land', 'other')),
  bedrooms                smallint check (bedrooms between 0 and 50),
  bathrooms               smallint check (bathrooms between 0 and 50),
  size_sqft               integer check (size_sqft > 0),
  price_aed               bigint check (price_aed > 0),
  purpose                 text check (purpose in ('sale', 'rent')),
  status                  text not null default 'available' check (status in ('available', 'reserved', 'sold', 'rented')),
  contact                 text check (char_length(contact) between 1 and 200),
  notes                   text check (char_length(notes) between 1 and 2000),
  extra                   jsonb not null default '[]'::jsonb check (jsonb_typeof(extra) = 'array' and jsonb_array_length(extra) <= 40),
  same_key                text,
  added_by_employee_id    uuid references employees(id) on delete set null,
  added_by_admin_id       uuid,
  added_by_name           text not null check (char_length(added_by_name) between 1 and 120),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  removed_at              timestamptz,
  removed_by_employee_id  uuid references employees(id) on delete set null,
  removed_by_admin_id     uuid,
  constraint staff_inventory_units_named check (building is not null or unit_no is not null or community is not null)
);
create index if not exists staff_inventory_units_here on staff_inventory_units (organization_id, updated_at desc) where removed_at is null;
create index if not exists staff_inventory_units_file on staff_inventory_units (file_id) where removed_at is null;
-- One live row per building, unit number and purpose: two people never list the same unit twice.
create unique index if not exists staff_inventory_units_once on staff_inventory_units (organization_id, same_key) where removed_at is null and same_key is not null;

alter table staff_inventory_files enable row level security;
alter table staff_inventory_units enable row level security;
drop policy if exists staff_inventory_files_tenant_isolation on staff_inventory_files;
create policy staff_inventory_files_tenant_isolation on staff_inventory_files
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
drop policy if exists staff_inventory_units_tenant_isolation on staff_inventory_units;
create policy staff_inventory_units_tenant_isolation on staff_inventory_units
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update on staff_inventory_files, staff_inventory_units to nexus_app;
revoke delete on staff_inventory_files, staff_inventory_units from nexus_app;

commit;
