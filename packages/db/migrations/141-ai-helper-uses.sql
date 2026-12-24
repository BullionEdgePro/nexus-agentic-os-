-- ============================================================
-- 141 — The staff helpers leave a count (24 Dec 2026)
-- ============================================================
--
-- The AI team page shows each AI agent's own work. The helpers staff call on
-- demand (a drafted reply, a written listing, an answered question) left no
-- record at all, so the page could say nothing true about them. Each use is now
-- one row: which business, which helper, when.
--
-- NOT WHO ASKED, AND NOT WHAT. This is a count for a page the boss reads, not a
-- way to watch a member of staff, so there is no column to put either in.
--
-- Only added to: the app takes SELECT and INSERT. As 114 found, default
-- privileges give nexus_app every right on a new table, so each is revoked by
-- name first.
--
-- Additive and safe to re-run.
-- Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md

begin;
set local lock_timeout = '5s';

create table if not exists ai_helper_uses (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  helper          text not null,
  at              timestamptz not null default now()
);
alter table ai_helper_uses drop constraint if exists ai_helper_uses_helper;
alter table ai_helper_uses add constraint ai_helper_uses_helper
  check (helper in ('replies', 'writer', 'lister', 'analyst', 'guide'));
create index if not exists ai_helper_uses_by_org on ai_helper_uses (organization_id, at desc);

alter table ai_helper_uses enable row level security;
drop policy if exists ai_helper_uses_tenant_isolation on ai_helper_uses;
create policy ai_helper_uses_tenant_isolation on ai_helper_uses
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');

grant select, insert on ai_helper_uses to nexus_app;
revoke update, delete, truncate, references, trigger on ai_helper_uses from nexus_app;

commit;
