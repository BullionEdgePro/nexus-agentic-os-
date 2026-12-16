-- Lead statuses like REM CRM (16 Dec 2026): a status and a sub-status, hot /
-- warm / cold, and an AED amount on every lead, so Leads and the dashboard can
-- show REM's coloured tiles with a count and an AED total, and the reports can
-- say how long leads sit in each status. The list of statuses lives in
-- packages/shared/src/workflows/lead-status.ts; the check below repeats it.
begin;
set local lock_timeout = '5s';

alter table captured_leads add column if not exists status text not null default 'uncontacted';
alter table captured_leads add column if not exists sub_status text;
alter table captured_leads add column if not exists temperature text;
alter table captured_leads add column if not exists amount_aed numeric(14, 0);
alter table captured_leads add column if not exists status_changed_at timestamptz;

alter table captured_leads drop constraint if exists captured_leads_status;
alter table captured_leads add constraint captured_leads_status check (status in (
  'uncontacted', 'contacted', 'interested', 'not_interested', 'call_booked', 'meeting_planned',
  'follow_up_done', 'negotiating', 'qualified', 'booked_elsewhere', 'sale_closed'));
alter table captured_leads drop constraint if exists captured_leads_temperature;
alter table captured_leads add constraint captured_leads_temperature check (temperature is null or temperature in ('hot', 'warm', 'cold'));
alter table captured_leads drop constraint if exists captured_leads_amount;
alter table captured_leads add constraint captured_leads_amount check (amount_aed is null or amount_aed >= 0);

-- Leads already marked contacted are Contacted; every lead's status dates from
-- its last known move.
update captured_leads set status = 'contacted' where contacted_at is not null and status = 'uncontacted';
update captured_leads set status_changed_at = coalesce(contacted_at, created_at) where status_changed_at is null;
alter table captured_leads alter column status_changed_at set default now();
alter table captured_leads alter column status_changed_at set not null;

create index if not exists captured_leads_by_status on captured_leads (organization_id, status);

commit;
