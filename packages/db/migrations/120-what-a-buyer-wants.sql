-- ============================================================
-- 120 — What a buyer or tenant wants (16 Dec 2026)
-- ============================================================
--
-- Matchmaking: a deal on the SFS board keeps what the person is looking for
-- (budget from–to, communities, property types, bedrooms from–to), and the
-- deal window lists the open units and live listings that fit. Purpose (rent
-- or buy) and the most they pay (budget_aed) were already on the deal.
--
-- The API checks the lists (types known, at most 10 communities); the checks
-- here keep a range the right way round even if two people save at once.
--
-- Additive and safe to re-run. Existing deals want nothing yet.
-- Spec: docs/superpowers/specs/2026-12-16-matchmaking-design.md "Data"

begin;
set local lock_timeout = '5s';

alter table property_deals add column if not exists budget_min_aed numeric(14, 2) check (budget_min_aed >= 0);
alter table property_deals add column if not exists want_communities text[] not null default '{}';
alter table property_deals add column if not exists want_property_types text[] not null default '{}';
alter table property_deals add column if not exists want_bedrooms_min smallint check (want_bedrooms_min between 0 and 50);
alter table property_deals add column if not exists want_bedrooms_max smallint check (want_bedrooms_max between 0 and 50);

alter table property_deals drop constraint if exists property_deals_bedrooms_range;
alter table property_deals add constraint property_deals_bedrooms_range
  check (want_bedrooms_min is null or want_bedrooms_max is null or want_bedrooms_min <= want_bedrooms_max);

alter table property_deals drop constraint if exists property_deals_budget_range;
alter table property_deals add constraint property_deals_budget_range
  check (budget_min_aed is null or budget_aed is null or budget_min_aed <= budget_aed);

commit;
