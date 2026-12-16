-- Listing plus (16 Dec 2026): Bayut enquiries become leads; a listing's Arabic
-- title and description for Bayut; a price drop is remembered so the agents of
-- matching buyers hear of it.
-- Spec: docs/superpowers/specs/2026-12-16-listing-plus-design.md
begin;
set local lock_timeout = '5s';

-- A rule Nexus keeps for itself (code 'bayut'): shown on the Leads page, never a public link.
alter table lead_forms add column if not exists code text;
create unique index if not exists lead_forms_one_per_code on lead_forms (organization_id, code) where code is not null;

-- Where a lead came from outside a form, the listing it asked about, and how it asked.
alter table captured_leads add column if not exists external_id text;
alter table captured_leads add column if not exists unit_id uuid references property_units(id) on delete set null;
alter table captured_leads add column if not exists channel text;
alter table captured_leads drop constraint if exists captured_leads_channel;
alter table captured_leads add constraint captured_leads_channel check (channel is null or channel in ('email', 'whatsapp', 'phone'));
create unique index if not exists captured_leads_one_per_external on captured_leads (organization_id, external_id) where external_id is not null;

-- Bayut takes an Arabic title (at most 100) and description (at most 8000) beside the English.
alter table property_units add column if not exists title_ar text;
alter table property_units add column if not exists description_ar text;
alter table property_units drop constraint if exists property_units_arabic_lengths;
alter table property_units add constraint property_units_arabic_lengths
  check ((title_ar is null or length(title_ar) <= 100) and (description_ar is null or length(description_ar) <= 8000));

-- The price before the last drop, and when it dropped.
alter table property_units add column if not exists price_before_drop_aed numeric;
alter table property_units add column if not exists price_dropped_at timestamptz;

create or replace function property_units_price_drop() returns trigger language plpgsql as $$
begin
  if new.price_aed is not null and old.price_aed is not null and new.price_aed < old.price_aed then
    new.price_before_drop_aed := old.price_aed;
    new.price_dropped_at := now();
  end if;
  return new;
end $$;
drop trigger if exists property_units_price_drop on property_units;
create trigger property_units_price_drop before update of price_aed on property_units
  for each row execute function property_units_price_drop();

-- Each buyer hears of a listing once, and of each drop once.
create table if not exists match_alerts (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  deal_id         uuid not null references property_deals(id) on delete cascade,
  listing_key     text not null,
  kind            text not null check (kind in ('new', 'price_drop')),
  price_aed       numeric,
  employee_id     uuid references employees(id) on delete set null,
  created_at      timestamptz not null default now()
);
create unique index if not exists match_alerts_once on match_alerts (deal_id, listing_key, kind, coalesce(price_aed, 0));
create index if not exists match_alerts_by_deal on match_alerts (organization_id, deal_id, created_at desc);
alter table match_alerts enable row level security;
drop policy if exists match_alerts_tenant_isolation on match_alerts;
create policy match_alerts_tenant_isolation on match_alerts
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert on match_alerts to nexus_app;

commit;
