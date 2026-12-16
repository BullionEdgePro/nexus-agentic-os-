-- ============================================================
-- 122 — Leads come in from forms and webhooks (16 Dec 2026)
-- ============================================================
--
-- Lead capture and routing: a business's lead forms (a private link, a QR
-- code, a webhook) and the leads they bring, each given to an agent by the
-- form's rule. A lead becomes a customer (contacts); this keeps who had it,
-- when, and whether they made contact.
--
-- Additive and safe to re-run.
-- Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md

begin;
set local lock_timeout = '5s';

create table if not exists lead_forms (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references organizations(id) on delete cascade,
  token                  text not null unique,
  name                   text not null,
  source                 text not null,
  mode                   text not null default 'rotation',
  agent_ids              uuid[] not null default '{}',
  pass_after_minutes     integer,
  active                 boolean not null default true,
  created_by_employee_id uuid references employees(id) on delete set null,
  created_by_admin_id    uuid references admins(id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
alter table lead_forms drop constraint if exists lead_forms_token_shape;
alter table lead_forms add constraint lead_forms_token_shape check (token ~ '^[A-Za-z0-9_-]{43}$');
alter table lead_forms drop constraint if exists lead_forms_mode;
alter table lead_forms add constraint lead_forms_mode check (mode in ('rotation', 'open', 'one', 'manual'));
alter table lead_forms drop constraint if exists lead_forms_words;
alter table lead_forms add constraint lead_forms_words check (length(name) between 1 and 80 and length(source) between 1 and 60);
alter table lead_forms drop constraint if exists lead_forms_pass_after;
alter table lead_forms add constraint lead_forms_pass_after check (pass_after_minutes is null or pass_after_minutes between 5 and 1440);
create index if not exists lead_forms_by_org on lead_forms (organization_id, created_at desc);

create table if not exists captured_leads (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references organizations(id) on delete cascade,
  form_id               uuid not null references lead_forms(id) on delete cascade,
  contact_id            uuid references contacts(id) on delete set null,
  name                  text not null,
  phone                 text,
  email                 text,
  message               text,
  source                text not null,
  returning_customer    boolean not null default false,
  contact_is_new        boolean not null default false,
  assigned_employee_id  uuid references employees(id) on delete set null,
  assigned_at           timestamptz,
  tried_employee_ids    uuid[] not null default '{}',
  contacted_at          timestamptz,
  created_at            timestamptz not null default now()
);
alter table captured_leads drop constraint if exists captured_leads_reachable;
alter table captured_leads add constraint captured_leads_reachable check (phone is not null or email is not null);
create index if not exists captured_leads_by_org on captured_leads (organization_id, created_at desc);
create index if not exists captured_leads_by_form on captured_leads (form_id, created_at desc);
create index if not exists captured_leads_waiting on captured_leads (organization_id, assigned_employee_id) where contacted_at is null;

alter table lead_forms enable row level security;
drop policy if exists lead_forms_tenant_isolation on lead_forms;
create policy lead_forms_tenant_isolation on lead_forms
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
alter table captured_leads enable row level security;
drop policy if exists captured_leads_tenant_isolation on captured_leads;
create policy captured_leads_tenant_isolation on captured_leads
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update on lead_forms, captured_leads to nexus_app;
revoke delete on lead_forms, captured_leads from nexus_app;

commit;
