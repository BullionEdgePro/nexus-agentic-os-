-- ============================================================
-- 118 — A unit is added once (7 Dec 2026)
-- ============================================================
--
-- SFS staff CRM piece 3: staff add a unit in one sitting (owner, then unit,
-- then Save). On a slow phone network Save is tapped twice, or the page sends
-- again after a timeout. Each sitting carries a one-time key; the server keeps
-- it on the unit and answers a repeat with the unit it already made, so a
-- double tap never puts two copies of a listing on Bayut.
--
-- Additive and safe to re-run. Old units have no key.
-- Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §3c

alter table property_units add column if not exists add_key text;

create unique index if not exists property_units_add_key
  on property_units (organization_id, add_key)
  where add_key is not null;
