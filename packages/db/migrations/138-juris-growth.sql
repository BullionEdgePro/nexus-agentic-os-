-- ============================================================
-- 138 — Juris Prime growth: from ad click to paid client (22 Dec 2026)
-- ============================================================
--
-- The Client Desk blueprint's missing pieces, for the JurisPrime family only:
--   - a lead keeps the ad it came from (platform, UTM, click id) and the
--     client's consent; a contact keeps its first touch and earliest consent;
--   - a lead that names a service opens (or links to) a desk file;
--   - a file remembers the last step its client was told about;
--   - follow-up tasks fire once per file and kind (desk_followups);
--   - an admin enters monthly ad spend per platform (ad_spend), so cost per
--     paying client can be worked out.
--
-- Additive and safe to re-run. Other businesses' rows simply leave the new
-- columns empty.
-- Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md

begin;
set local lock_timeout = '5s';

alter table captured_leads add column if not exists platform             text;
alter table captured_leads add column if not exists utm_source           text;
alter table captured_leads add column if not exists utm_medium           text;
alter table captured_leads add column if not exists utm_campaign         text;
alter table captured_leads add column if not exists utm_content          text;
alter table captured_leads add column if not exists utm_term             text;
alter table captured_leads add column if not exists click_id             text;
alter table captured_leads add column if not exists click_id_kind        text;
alter table captured_leads add column if not exists ad_campaign_id       text;
alter table captured_leads add column if not exists ad_group_id          text;
alter table captured_leads add column if not exists ad_id                text;
alter table captured_leads add column if not exists consent_contact_at   timestamptz;
alter table captured_leads add column if not exists consent_marketing_at timestamptz;
alter table captured_leads add column if not exists service_id           uuid references desk_services(id) on delete set null;
alter table captured_leads add column if not exists file_id              uuid references client_files(id) on delete set null;
alter table captured_leads add column if not exists is_b2b               boolean not null default false;

alter table captured_leads drop constraint if exists captured_leads_platform;
alter table captured_leads add constraint captured_leads_platform
  check (platform is null or platform in ('google', 'meta', 'tiktok', 'linkedin', 'organic', 'referral', 'other'));
alter table captured_leads drop constraint if exists captured_leads_click_kind;
alter table captured_leads add constraint captured_leads_click_kind
  check (click_id_kind is null or click_id_kind in ('gclid', 'gbraid', 'wbraid', 'fbclid', 'ctwa_clid', 'ttclid', 'li_fat_id'));
alter table captured_leads drop constraint if exists captured_leads_ad_words;
alter table captured_leads add constraint captured_leads_ad_words check (
  coalesce(length(utm_source), 0) <= 200 and coalesce(length(utm_medium), 0) <= 200 and
  coalesce(length(utm_campaign), 0) <= 200 and coalesce(length(utm_content), 0) <= 200 and
  coalesce(length(utm_term), 0) <= 200 and coalesce(length(click_id), 0) <= 500 and
  coalesce(length(ad_campaign_id), 0) <= 80 and coalesce(length(ad_group_id), 0) <= 80 and coalesce(length(ad_id), 0) <= 80
);
create index if not exists captured_leads_by_platform on captured_leads (organization_id, platform, created_at desc);
create index if not exists captured_leads_by_file on captured_leads (file_id) where file_id is not null;

alter table contacts add column if not exists first_touch          jsonb;
alter table contacts add column if not exists consent_contact_at   timestamptz;
alter table contacts add column if not exists consent_marketing_at timestamptz;

-- "Tell the client" (22 Dec 2026): the file remembers the last step its client
-- was told about. Kept on the file, not the move: a file's history is
-- append-only (114 revokes update on client_file_moves), and re-running 114
-- must never take this away.
alter table client_files add column if not exists client_told_step text;
alter table client_files add column if not exists client_told_at   timestamptz;

create table if not exists desk_followups (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  file_id         uuid not null references client_files(id) on delete cascade,
  kind            text not null,
  task_id         uuid references tasks(id) on delete set null,
  created_at      timestamptz not null default now(),
  unique (file_id, kind)
);
alter table desk_followups drop constraint if exists desk_followups_kind;
alter table desk_followups add constraint desk_followups_kind
  check (kind in ('enquiry_d1', 'enquiry_d3', 'enquiry_d7', 'quote_d3', 'quote_d10', 'cross_sell'));
create index if not exists desk_followups_by_org on desk_followups (organization_id, created_at desc);

create table if not exists ad_spend (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references organizations(id) on delete cascade,
  month                  date not null,
  platform               text not null,
  amount_aed             numeric(12, 2) not null,
  updated_by_employee_id uuid references employees(id) on delete set null,
  updated_by_admin_id    uuid references admins(id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (organization_id, month, platform)
);
alter table ad_spend drop constraint if exists ad_spend_platform;
alter table ad_spend add constraint ad_spend_platform check (platform in ('google', 'meta', 'tiktok', 'linkedin'));
alter table ad_spend drop constraint if exists ad_spend_amount;
alter table ad_spend add constraint ad_spend_amount check (amount_aed >= 0 and amount_aed <= 10000000);
alter table ad_spend drop constraint if exists ad_spend_first_day;
alter table ad_spend add constraint ad_spend_first_day check (extract(day from month) = 1);

alter table desk_followups enable row level security;
drop policy if exists desk_followups_tenant_isolation on desk_followups;
create policy desk_followups_tenant_isolation on desk_followups
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
alter table ad_spend enable row level security;
drop policy if exists ad_spend_tenant_isolation on ad_spend;
create policy ad_spend_tenant_isolation on ad_spend
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update on desk_followups, ad_spend to nexus_app;
grant delete on ad_spend to nexus_app;
revoke delete on desk_followups from nexus_app;
-- As 114 does for its tables: the default privileges would otherwise give these too.
revoke truncate, references, trigger on desk_followups, ad_spend from nexus_app;

commit;
