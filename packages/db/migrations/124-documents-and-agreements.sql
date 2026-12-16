-- ============================================================
-- 124 — Customer documents and agreements with e-sign (16 Dec 2026)
-- ============================================================
--
-- customer_documents: a customer's papers (ID, offer, contract …) and a unit's
--   attachments (floor plan, brochure …), stored like unit photos. Removing one
--   keeps the row; a removed file is no longer served.
-- agreement_templates: Form A / B / F and the business's own forms — fields,
--   signer roles and terms (the form builder).
-- agreements: one filled form, frozen when sent for signing.
-- agreement_signers: one private signing link per signer, and what they signed.
--
-- Additive and safe to re-run. Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md

begin;
set local lock_timeout = '5s';

create table if not exists customer_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  contact_id uuid references contacts(id) on delete cascade,
  unit_id uuid references property_units(id) on delete cascade,
  kind text not null,
  file_name text not null,
  mime text not null,
  size_bytes integer not null,
  bytes bytea not null,
  uploaded_by_employee_id uuid references employees(id) on delete set null,
  uploaded_by_admin_id uuid,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by_employee_id uuid references employees(id) on delete set null,
  removed_by_admin_id uuid
);
alter table customer_documents drop constraint if exists customer_documents_one_owner;
alter table customer_documents add constraint customer_documents_one_owner check ((contact_id is null) <> (unit_id is null));
alter table customer_documents drop constraint if exists customer_documents_kind;
alter table customer_documents add constraint customer_documents_kind check (kind in
  ('emirates_id', 'passport', 'visa', 'offer', 'contract', 'title_deed', 'noc', 'floor_plan', 'brochure', 'other'));
alter table customer_documents drop constraint if exists customer_documents_file;
alter table customer_documents add constraint customer_documents_file check (
  char_length(file_name) between 1 and 200
  and mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')
  and size_bytes between 1 and 10485760);
create index if not exists customer_documents_by_contact on customer_documents (contact_id, created_at desc) where removed_at is null;
create index if not exists customer_documents_by_unit on customer_documents (unit_id, created_at desc) where removed_at is null;

create table if not exists agreement_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  code text,
  name text not null,
  fields jsonb not null default '[]'::jsonb,
  signer_roles text[] not null default '{}',
  terms text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table agreement_templates drop constraint if exists agreement_templates_shape;
alter table agreement_templates add constraint agreement_templates_shape check (
  char_length(name) between 1 and 80
  and jsonb_typeof(fields) = 'array' and jsonb_array_length(fields) between 1 and 60
  and cardinality(signer_roles) between 1 and 6
  and char_length(terms) <= 20000
  and (code is null or code in ('A', 'B', 'F')));
create unique index if not exists agreement_templates_one_builtin on agreement_templates (organization_id, code) where code is not null;

create table if not exists agreements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  template_id uuid references agreement_templates(id) on delete set null,
  title text not null,
  deal_id uuid references property_deals(id) on delete set null,
  unit_id uuid references property_units(id) on delete set null,
  contact_id uuid references contacts(id) on delete set null,
  fields jsonb not null,
  terms text not null default '',
  status text not null default 'draft',
  view_token text not null unique,
  content_hash text,
  created_by_employee_id uuid references employees(id) on delete set null,
  created_by_admin_id uuid,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  signed_at timestamptz,
  voided_at timestamptz
);
alter table agreements drop constraint if exists agreements_shape;
alter table agreements add constraint agreements_shape check (
  char_length(title) between 1 and 120
  and status in ('draft', 'sent', 'signed', 'void')
  and jsonb_typeof(fields) = 'array'
  and char_length(view_token) = 43
  and char_length(terms) <= 20000);
create index if not exists agreements_by_deal on agreements (deal_id, created_at desc);
create index if not exists agreements_by_org on agreements (organization_id, created_at desc);

create table if not exists agreement_signers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  agreement_id uuid not null references agreements(id) on delete cascade,
  position integer not null,
  role text not null,
  name text not null,
  phone text,
  email text,
  token text not null unique,
  expires_at timestamptz,
  opened_at timestamptz,
  signed_at timestamptz,
  typed_name text,
  signature bytea,
  signed_ip text,
  signed_user_agent text
);
alter table agreement_signers drop constraint if exists agreement_signers_shape;
alter table agreement_signers add constraint agreement_signers_shape check (
  char_length(role) between 1 and 40
  and char_length(name) between 1 and 100
  and char_length(token) = 43
  and (signature is null or octet_length(signature) <= 307200));
create index if not exists agreement_signers_by_agreement on agreement_signers (agreement_id, position);

alter table customer_documents enable row level security;
alter table agreement_templates enable row level security;
alter table agreements enable row level security;
alter table agreement_signers enable row level security;
drop policy if exists customer_documents_tenant_isolation on customer_documents;
create policy customer_documents_tenant_isolation on customer_documents
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
drop policy if exists agreement_templates_tenant_isolation on agreement_templates;
create policy agreement_templates_tenant_isolation on agreement_templates
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
drop policy if exists agreements_tenant_isolation on agreements;
create policy agreements_tenant_isolation on agreements
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
drop policy if exists agreement_signers_tenant_isolation on agreement_signers;
create policy agreement_signers_tenant_isolation on agreement_signers
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update on customer_documents, agreement_templates, agreements, agreement_signers to nexus_app;
revoke delete on customer_documents, agreement_templates, agreements, agreement_signers from nexus_app;

commit;
