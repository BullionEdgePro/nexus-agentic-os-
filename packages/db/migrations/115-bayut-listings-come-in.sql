-- ============================================================
-- Bayut listings come in
-- ============================================================
--
-- 5 Dec 2026. Until now Nexus only sent its own units to Bayut. A business may
-- now bring the listings it already has on Bayut (made in Profolio) onto the
-- board: each becomes a unit card, kept up to date from Bayut on every sync
-- cycle, and never written back. Its Bayut id lives here, NOT on unit_portals,
-- so the Bayut sync (113) — which takes off Bayut every listing it holds a ref
-- for that is not wanted and ready — never acts on it.
--
-- property_units.bayut_import holds what the card's "From Bayut" box shows
-- (Bayut's reference, each portal's state, the permit status, photo URLs,
-- Bayut's last change, when Nexus last saw it, whether it has left Bayut).
--
-- Safe to run twice. Apply as the owner, by hand, BEFORE deploy.sh.
-- Spec: docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md §6

begin;
set local lock_timeout = '5s';

alter table property_units add column if not exists bayut_import_id text;
alter table property_units add column if not exists bayut_import jsonb;
alter table property_units add column if not exists bayut_imported_at timestamptz;

alter table property_units drop constraint if exists property_units_bayut_import_id;
alter table property_units add constraint property_units_bayut_import_id
  check (bayut_import_id is null or (char_length(bayut_import_id) between 1 and 64));
alter table property_units drop constraint if exists property_units_bayut_import_pair;
alter table property_units add constraint property_units_bayut_import_pair
  check ((bayut_import_id is null) = (bayut_import is null));

create unique index if not exists property_units_one_per_bayut_listing
  on property_units (organization_id, bayut_import_id) where bayut_import_id is not null;

alter table portal_settings add column if not exists bayut_import_on boolean not null default false;
alter table portal_settings add column if not exists bayut_import_ran_at timestamptz;

commit;
