-- ============================================================
-- 119 — A staff member can be one business's admin (8 Dec 2026)
-- ============================================================
--
-- The owner: "make pooja admin of sfs international realestate only no other
-- company". An admin account owns every business, so this is a flag on the
-- staff record instead: the person keeps their sign-in and stays a member of
-- their one business, and the flag lifts the "only your own" narrowing inside
-- it (every chat, customer, task, appointment and unit of that business).
--
-- Read from this row on every request (requireAuth), never from the session
-- cookie, so switching it off ends it on the person's next click. Set only by
-- an admin account (PATCH /:slug/employees/:employeeId/business-admin).
--
-- Additive and safe to re-run. Every existing staff member starts without it.
-- Spec: docs/superpowers/specs/2026-12-08-business-admin-design.md

alter table employees add column if not exists is_business_admin boolean not null default false;
