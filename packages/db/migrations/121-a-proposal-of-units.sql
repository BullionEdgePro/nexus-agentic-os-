-- ============================================================
-- 121 — A proposal of units for one buyer (16 Dec 2026)
-- ============================================================
--
-- Proposals: the units offered to a deal go to the client in one private link
-- (a page per unit, prints as a PDF). The token is the only key; the link lasts
-- 30 days, can be revoked, is never deleted. The client's "I'm interested" is
-- kept per unit. Each unit is checked again on every read: one that closes or
-- stops being ready for the portals drops out of the page.
--
-- Additive and safe to re-run.
-- Spec: docs/superpowers/specs/2026-12-16-proposals-design.md "Data"

begin;
set local lock_timeout = '5s';

create table if not exists deal_proposals (
  id                      uuid primary key default gen_random_uuid(),
  organization_id         uuid not null references organizations(id) on delete cascade,
  deal_id                 uuid not null references property_deals(id) on delete cascade,
  token                   text not null unique,
  unit_ids                uuid[] not null,
  currency                text not null default 'AED',
  language                text not null default 'en',
  show_price              boolean not null default true,
  created_by_employee_id  uuid references employees(id) on delete set null,
  created_by_admin_id     uuid references admins(id) on delete set null,
  created_at              timestamptz not null default now(),
  expires_at              timestamptz not null,
  revoked_at              timestamptz,
  first_viewed_at         timestamptz,
  last_viewed_at          timestamptz,
  view_count              integer not null default 0,
  interested_unit_ids     uuid[] not null default '{}'
);

alter table deal_proposals drop constraint if exists deal_proposals_token_shape;
alter table deal_proposals add constraint deal_proposals_token_shape check (token ~ '^[A-Za-z0-9_-]{43}$');
alter table deal_proposals drop constraint if exists deal_proposals_units;
alter table deal_proposals add constraint deal_proposals_units check (cardinality(unit_ids) between 1 and 20);
alter table deal_proposals drop constraint if exists deal_proposals_currency;
alter table deal_proposals add constraint deal_proposals_currency check (currency in ('AED', 'USD'));
alter table deal_proposals drop constraint if exists deal_proposals_language;
alter table deal_proposals add constraint deal_proposals_language check (language in ('en', 'ar'));
alter table deal_proposals drop constraint if exists deal_proposals_views;
alter table deal_proposals add constraint deal_proposals_views check (view_count >= 0);

create index if not exists deal_proposals_by_deal on deal_proposals (organization_id, deal_id, created_at desc);

alter table deal_proposals enable row level security;
drop policy if exists deal_proposals_tenant_isolation on deal_proposals;
create policy deal_proposals_tenant_isolation on deal_proposals
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update on deal_proposals to nexus_app;
revoke delete on deal_proposals from nexus_app;

commit;
