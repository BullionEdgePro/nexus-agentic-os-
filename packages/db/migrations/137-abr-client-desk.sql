-- ============================================================
-- ABR Advocates' client desk
-- ============================================================
--
-- 20 Dec 2026. The owner, asked whether ABR Advocates (a law firm, like
-- JurisPrime Legal) should get the client desk: "Yes, add the Desk". ABR's work
-- is court work, so it runs one lane of its own, litigation (C1-C7), in the
-- steps its website gives: a free, confidential review; the strategy;
-- representation before the courts. Rules (step ids, close reasons, the lawyer
-- gates): packages/shared/src/desks.
--
-- 114 let the tables hold four lanes. This lets them hold the fifth:
--   - desk_services.lane and client_files.lane accept 'litigation';
--   - a litigation file's step is C1-C7;
--   - it closes as resolved, settled, not engaged, conflict found or no response;
--   - like a legal service, a litigation service's fee is set by a lawyer.
--
-- It seeds ABR's nine practice areas, as its website lists them, with no fee
-- (a lawyer sets it) and no documents; ABR edits them on the Services panel. A
-- lane is seeded only while ABR has no service on it, so running this again
-- never brings back one an admin has since renamed.
--
-- ABR's AI is NOT given the desk tools here: its agent keeps answering as it
-- does today, and files are opened by staff.
--
-- Applied by hand as the owner role, before the code that reads it is deployed.
-- Safe to run twice.

begin;
set local lock_timeout = '5s';

alter table desk_services drop constraint if exists desk_services_lane_check;
alter table desk_services add constraint desk_services_lane_check
  check (lane in ('legal', 'setup', 'visa', 'attestation', 'litigation'));

alter table desk_services drop constraint if exists desk_services_legal_lawyer_sets;
alter table desk_services add constraint desk_services_legal_lawyer_sets
  check (lane not in ('legal', 'litigation') or fee_kind = 'lawyer_sets');

alter table client_files drop constraint if exists client_files_lane_check;
alter table client_files add constraint client_files_lane_check
  check (lane in ('legal', 'setup', 'visa', 'attestation', 'litigation'));

-- The step: 114 left this check unnamed, so Postgres called it client_files_check.
alter table client_files drop constraint if exists client_files_check;
alter table client_files add constraint client_files_check check (
  step ~ '^(L[1-7]|B[1-7]|V[1-7]|A[1-6]|C[1-7])$'
  and left(step, 1) = case lane
    when 'legal' then 'L'
    when 'setup' then 'B'
    when 'visa' then 'V'
    when 'litigation' then 'C'
    else 'A'
  end
);

alter table client_files drop constraint if exists client_files_closed_together;
alter table client_files add constraint client_files_closed_together check (
  case when closed_at is null then closed_reason is null
  else coalesce(closed_reason = any (case lane
    when 'legal' then array['completed', 'passed_to_abr', 'not_engaged', 'conflict', 'no_response']
    when 'setup' then array['completed', 'lost', 'no_response']
    when 'visa'  then array['completed', 'refused', 'lost', 'no_response']
    when 'litigation' then array['resolved', 'settled', 'not_engaged', 'conflict', 'no_response']
    else              array['delivered', 'lost', 'no_response']
  end), false) end
);

-- ------------------------------------------------------------
-- ABR's starting services: its practice areas, a lawyer sets each fee.
-- ------------------------------------------------------------
insert into desk_services (organization_id, lane, name, fee_kind, documents, sort)
select o.id, 'litigation', v.name, 'lawyer_sets', '{}', v.sort
from organizations o,
     (values
       ('Litigation & Arbitration', 1),
       ('Criminal Law', 2),
       ('Corporate & Commercial', 3),
       ('Family Law', 4),
       ('Real Estate & Property', 5),
       ('Maritime & Transport', 6),
       ('Construction Law', 7),
       ('Intellectual Property', 8),
       ('Banking & Finance', 9)
     ) as v(name, sort)
where o.slug = 'abr' and o.is_active
  and not exists (select 1 from desk_services d where d.organization_id = o.id and d.lane = 'litigation')
on conflict do nothing;

commit;
