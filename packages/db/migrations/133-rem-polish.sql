-- REM polish (17 Dec 2026).
-- 1. A lead's AED can be cleared: amount_set marks an amount someone typed (or
--    cleared), so a cleared lead no longer falls back to its listing's price.
-- 2. A manual "Send now" of the lead report is kept apart from the scheduled
--    send, so pressing it before 8:00 does not skip the morning report.
-- Safe to run twice; gives up after 5 seconds if a table is busy.
begin;
set local lock_timeout = '5s';

alter table captured_leads add column if not exists amount_set boolean not null default false;
update captured_leads set amount_set = true where amount_aed is not null and amount_set = false;

alter table lead_report_schedules add column if not exists last_manual_at timestamptz;

commit;
