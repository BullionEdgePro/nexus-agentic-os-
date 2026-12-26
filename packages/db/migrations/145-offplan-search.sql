-- Off-plan search like Bayut's (26 Dec 2026). A project gains what a buyer
-- searches by: property types, a photo, how much is built, a size, the full
-- location, and whether the website shows it. Projects may now come from a
-- spreadsheet, whose rows can have no payment plan ("Plan on request").
-- 'dev_connect' is kept for the day Bayut offers one; nothing writes it yet.
-- Every column is optional or has a default, so projects already here stay as
-- they are. Safe to run twice.
begin;
set local lock_timeout = '5s';

alter table offplan_projects alter column plan drop not null;
alter table offplan_projects
  add column if not exists property_types text[] not null default '{}'
    check (property_types <@ array['apartment', 'villa', 'townhouse', 'penthouse', 'duplex', 'office', 'other']::text[]),
  add column if not exists cover_url text check (cover_url ~* '^https://' and char_length(cover_url) <= 1000),
  add column if not exists percent_complete smallint check (percent_complete between 0 and 100),
  add column if not exists size_from_sqft integer check (size_from_sqft > 0),
  add column if not exists location_text text check (char_length(location_text) <= 200),
  add column if not exists source text not null default 'own' check (source in ('own', 'sheet', 'dev_connect')),
  add column if not exists external_ref text check (char_length(external_ref) between 1 and 120),
  add column if not exists source_url text check (source_url ~* '^https://' and char_length(source_url) <= 1000),
  add column if not exists on_website boolean not null default true;

-- One project per reference, so loading the same sheet again updates it.
create unique index if not exists offplan_projects_external_ref
  on offplan_projects (organization_id, lower(external_ref)) where external_ref is not null;

commit;
