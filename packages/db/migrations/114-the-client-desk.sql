-- ============================================================
-- The client desk
-- ============================================================
--
-- 1 Dec 2026. JurisPrime Legal runs three lanes of client work (legal
-- consultation L1-L7, business setup B1-B7, visa services V1-V7) and JurisPrime
-- runs one (attestation A1-A6). Like the SFS workflow board (107), the desk is
-- a card per client and lane, moved by staff or by the AI, but with a price
-- list, a quote and a payment link in place of a unit or a deal.
-- Rules (step ids, close reasons, fee kinds): packages/shared/src/desks.
--
-- Every table carries organization_id under the standard tenant policy, so a
-- query that forgets its business still cannot read another one's files. A
-- file's contact may belong to the number's owner business rather than the
-- JurisPrime one (the WhatsApp number is shared), so nothing ties the two.
--
-- FILES CLOSE; THEY ARE NEVER DELETED. A file is completed, lost or passed on;
-- the app role has no DELETE on desk_services or client_files, so "where did
-- that file go" always has an answer. The database's default privileges give
-- nexus_app every right on a new table (as 050 found), so each right a grant
-- leaves out is revoked by name, not just not granted.
--
-- THE HISTORY IS ONLY ADDED TO. client_file_moves takes SELECT and INSERT and
-- nothing else. Who moved a file is at most one person, or the AI; "exactly
-- one" cannot live in the database: when an employee or an admin row goes, ON
-- DELETE SET NULL clears their id, and a check would refuse that.
--
-- ONE OPEN FILE PER CLIENT AND LANE. Two people (or the AI and a person)
-- opening the same client's visa file at once make one card, not two.
--
-- It also seeds the 22 starting services, gives the JurisPrime agents the three
-- desk tools, and adds visa words to JurisPrime Legal's routing keywords so a
-- visa enquiry reaches the business that now runs the visa lane.
--
-- Applied by hand as the owner role, before the code that reads it is deployed.
-- Safe to run twice.

begin;
set local lock_timeout = '5s';

create table if not exists desk_services (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references organizations(id) on delete cascade,
  lane                   text not null check (lane in ('legal', 'setup', 'visa', 'attestation')),
  name                   text not null check (length(btrim(name)) between 1 and 160),
  fee_kind               text not null default 'staff_confirms'
                         check (fee_kind in ('fixed', 'range', 'lawyer_sets', 'staff_confirms')),
  fee_from_aed           numeric(12, 2) check (fee_from_aed >= 0),
  fee_to_aed             numeric(12, 2),
  documents              text[] not null default '{}',
  turnaround_days        int check (turnaround_days between 0 and 365),
  next_service_id        uuid references desk_services(id) on delete set null,
  active                 boolean not null default true,
  sort                   int not null default 0,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  updated_by_employee_id uuid references employees(id) on delete set null,
  updated_by_admin_id    uuid references admins(id) on delete set null,

  -- The same rules as serviceProblem in packages/shared/src/desks.
  constraint desk_services_legal_lawyer_sets check (lane <> 'legal' or fee_kind = 'lawyer_sets'),
  constraint desk_services_fee_shape check (
    case fee_kind
      when 'fixed' then fee_from_aed is not null and fee_to_aed is null
      when 'range' then fee_from_aed is not null and fee_to_aed is not null and fee_to_aed >= fee_from_aed
      else fee_from_aed is null and fee_to_aed is null
    end
  )
);
create unique index if not exists desk_services_one_name on desk_services (organization_id, lane, lower(name));

alter table desk_services enable row level security;
drop policy if exists desk_services_tenant_isolation on desk_services;
create policy desk_services_tenant_isolation on desk_services
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update on desk_services to nexus_app;
revoke delete on desk_services from nexus_app;

create table if not exists client_files (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references organizations(id) on delete cascade,

  -- The client. May be a customer this business serves on a shared number but
  -- does not own, so nothing checks the contact belongs to this business.
  contact_id             uuid not null references contacts(id) on delete cascade,
  assigned_employee_id   uuid references employees(id) on delete set null,
  opened_by              text not null check (opened_by in ('ai', 'staff', 'admin')),

  lane                   text not null check (lane in ('legal', 'setup', 'visa', 'attestation')),
  step                   text not null check (
                           step ~ '^(L[1-7]|B[1-7]|V[1-7]|A[1-6])$'
                           and left(step, 1) = case lane when 'legal' then 'L' when 'setup' then 'B' when 'visa' then 'V' else 'A' end
                         ),
  service_id             uuid references desk_services(id) on delete set null,
  summary                text check (length(summary) <= 500),
  in_step_since          timestamptz not null default now(),

  quote_aed              numeric(12, 2) check (quote_aed >= 0),
  quote_sent_at          timestamptz,
  payment_link           text check (payment_link ~ '^https://' and length(payment_link) <= 500),
  paid_aed               numeric(12, 2) check (paid_aed >= 0),
  paid_on                date,

  documents_in           text[] not null default '{}',
  other_party            text check (length(other_party) <= 200),
  conflict_checked_at    timestamptz,
  conflict_checked_by_employee_id uuid references employees(id) on delete set null,
  conflict_checked_by_admin_id    uuid references admins(id) on delete set null,
  engagement_signed_on   date,
  poa_issued_on          date,
  due_on                 date,
  notes                  text check (length(notes) <= 4000),

  closed_at              timestamptz,
  closed_reason          text,

  created_by_employee_id uuid references employees(id) on delete set null,
  created_by_admin_id    uuid references admins(id) on delete set null,
  updated_by_employee_id uuid references employees(id) on delete set null,
  updated_by_admin_id    uuid references admins(id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),

  -- Closed with one of the lane's own reasons, or open with none.
  constraint client_files_closed_together check (
    case when closed_at is null then closed_reason is null
    else coalesce(closed_reason = any (case lane
      when 'legal' then array['completed', 'passed_to_abr', 'not_engaged', 'conflict', 'no_response']
      when 'setup' then array['completed', 'lost', 'no_response']
      when 'visa'  then array['completed', 'refused', 'lost', 'no_response']
      else              array['delivered', 'lost', 'no_response']
    end), false) end
  )
);
-- One open file per client and lane: two people opening the same one make one card.
create unique index if not exists client_files_one_open on client_files (organization_id, contact_id, lane) where closed_at is null;
create index if not exists client_files_open_by_step on client_files (organization_id, lane, step) where closed_at is null;
create index if not exists client_files_by_contact on client_files (organization_id, contact_id);

alter table client_files enable row level security;
drop policy if exists client_files_tenant_isolation on client_files;
create policy client_files_tenant_isolation on client_files
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert, update on client_files to nexus_app;
revoke delete on client_files from nexus_app;

create table if not exists client_file_moves (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references organizations(id) on delete cascade,
  file_id                uuid not null references client_files(id) on delete cascade,
  kind                   text not null check (kind in ('open', 'move', 'close', 'reopen')),
  from_step              text,
  to_step                text,
  closed_reason          text,
  by_employee_id         uuid references employees(id) on delete set null,
  by_admin_id            uuid references admins(id) on delete set null,
  by_ai                  boolean not null default false,
  at                     timestamptz not null default now()
);
create index if not exists client_file_moves_by_file on client_file_moves (file_id, at);

alter table client_file_moves enable row level security;
drop policy if exists client_file_moves_tenant_isolation on client_file_moves;
create policy client_file_moves_tenant_isolation on client_file_moves
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert on client_file_moves to nexus_app;
revoke update, delete on client_file_moves from nexus_app;

-- TRUNCATE skips row-level security and the "no DELETE" above, and REFERENCES
-- and TRIGGER are not the app's to use: revoked by name, as the default
-- privileges grant them (final review, 1 Dec 2026).
revoke truncate, references, trigger on desk_services, client_files, client_file_moves from nexus_app;

-- ------------------------------------------------------------
-- The starting price list. Staff fill in fees and documents later; until then
-- every legal service is "lawyer sets" and every other one "staff confirms".
-- sort is the position in each list.
--
-- A lane is seeded only while the business has no service on it, so running
-- this again never brings back a service an admin has since renamed (final
-- review, 1 Dec 2026). Per lane, not per business: JurisPrime Legal's three
-- lanes are three inserts in a row, and the first would stop the other two.
-- ------------------------------------------------------------
insert into desk_services (organization_id, lane, name, fee_kind, documents, sort)
select o.id, 'legal', v.name, 'lawyer_sets', '{}', v.sort
from organizations o,
     (values
         ('Legal consultation', 1),
         ('Contract drafting and review', 2),
         ('Debt recovery', 3),
         ('Legal opinion', 4),
         ('Power of attorney (notarised)', 5)
     ) as v(name, sort)
where o.slug = 'juris-prime-legal' and o.is_active
  and not exists (select 1 from desk_services d where d.organization_id = o.id and d.lane = 'legal')
on conflict do nothing;

insert into desk_services (organization_id, lane, name, fee_kind, documents, sort)
select o.id, 'setup', v.name, 'staff_confirms', '{}', v.sort
from organizations o,
     (values
         ('Mainland company formation', 1),
         ('Free zone company formation', 2),
         ('Offshore company formation', 3),
         ('Trade licence renewal', 4),
         ('PRO services', 5)
     ) as v(name, sort)
where o.slug = 'juris-prime-legal' and o.is_active
  and not exists (select 1 from desk_services d where d.organization_id = o.id and d.lane = 'setup')
on conflict do nothing;

insert into desk_services (organization_id, lane, name, fee_kind, documents, sort)
select o.id, 'visa', v.name, 'staff_confirms', '{}', v.sort
from organizations o,
     (values
         ('Employment visa', 1),
         ('Family visa', 2),
         ('Investor visa', 3),
         ('Golden visa', 4),
         ('Visa renewal', 5),
         ('Visa cancellation', 6)
     ) as v(name, sort)
where o.slug = 'juris-prime-legal' and o.is_active
  and not exists (select 1 from desk_services d where d.organization_id = o.id and d.lane = 'visa')
on conflict do nothing;

insert into desk_services (organization_id, lane, name, fee_kind, documents, sort)
select o.id, 'attestation', v.name, 'staff_confirms', '{}', v.sort
from organizations o,
     (values
         ('Degree certificate attestation', 1),
         ('Marriage certificate attestation', 2),
         ('Birth certificate attestation', 3),
         ('Commercial document attestation', 4),
         ('True copy attestation', 5),
         ('Legal translation', 6)
     ) as v(name, sort)
where o.slug = 'juris-prime' and o.is_active
  and not exists (select 1 from desk_services d where d.organization_id = o.id and d.lane = 'attestation')
on conflict do nothing;

-- ------------------------------------------------------------
-- The AI's desk tools, appended to each JurisPrime agent that lacks them
-- (existing order kept, nothing added twice).
-- ------------------------------------------------------------
update agent_configs ac
set tools = ac.tools || (
  select coalesce(jsonb_agg(t.name order by t.ord), '[]'::jsonb)
  from unnest(array['look_up_service', 'open_client_file', 'my_file_status']) with ordinality as t(name, ord)
  where not (ac.tools ? t.name)
)
where ac.organization_id in (select id from organizations where slug in ('juris-prime', 'juris-prime-legal'))
  and jsonb_typeof(ac.tools) = 'array'
  and not (ac.tools ?& array['look_up_service', 'open_client_file', 'my_file_status']);

-- ------------------------------------------------------------
-- Visa words for JurisPrime Legal, which runs the visa lane.
-- ------------------------------------------------------------
update organizations set routing_keywords = array(
  select distinct unnest(routing_keywords || array[
    'visa', 'residence visa', 'employment visa', 'family visa', 'investor visa',
    'visa renewal', 'visa cancellation', 'entry permit', 'emirates id',
    'تأشيرة', 'التأشيرة', 'إقامة', 'الإقامة', 'فيزا'
  ])
) where slug = 'juris-prime-legal' and is_active;

commit;
