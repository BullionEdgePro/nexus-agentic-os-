-- ============================================================
-- 123 — Calendar and task plans (16 Dec 2026)
-- ============================================================
--
-- Tasks get a priority, a colour label, a checklist (its progress is the
-- share of items done) and more people than the one who owns it.
-- Appointments get a colour label and remember being moved (rescheduled).
-- The Calendar page shows both by day, week or month.
--
-- Additive and safe to re-run.
-- Spec: docs/superpowers/specs/2026-12-16-calendar-and-tasks-design.md

begin;
set local lock_timeout = '5s';

alter table tasks add column if not exists priority text not null default 'normal';
alter table tasks add column if not exists label text;
alter table tasks add column if not exists checklist jsonb not null default '[]'::jsonb;
alter table tasks add column if not exists helper_employee_ids uuid[] not null default '{}';
alter table tasks drop constraint if exists tasks_priority;
alter table tasks add constraint tasks_priority check (priority in ('low', 'normal', 'high', 'urgent'));
alter table tasks drop constraint if exists tasks_label;
alter table tasks add constraint tasks_label check (label is null or label in ('red', 'amber', 'green', 'blue', 'purple', 'grey'));
alter table tasks drop constraint if exists tasks_checklist_shape;
alter table tasks add constraint tasks_checklist_shape check (jsonb_typeof(checklist) = 'array' and jsonb_array_length(checklist) <= 30);
alter table tasks drop constraint if exists tasks_helpers;
alter table tasks add constraint tasks_helpers check (cardinality(helper_employee_ids) <= 10);
create index if not exists tasks_helpers_gin on tasks using gin (helper_employee_ids);
create index if not exists tasks_due_by_org on tasks (organization_id, due_at) where due_at is not null;

alter table bookings add column if not exists label text;
alter table bookings add column if not exists rescheduled_count integer not null default 0;
alter table bookings add column if not exists rescheduled_at timestamptz;
alter table bookings drop constraint if exists bookings_label;
alter table bookings add constraint bookings_label check (label is null or label in ('red', 'amber', 'green', 'blue', 'purple', 'grey'));

commit;
