-- ============================================================
-- 139 — Juris Prime AI desk manager: switch, log and file links (23 Dec 2026)
-- ============================================================
--
-- What the AI desk manager is built on, for the JurisPrime family only:
--   - a switch per business (off / watch / act, off until a person changes it);
--   - a file remembers its conflict decision and when the AI must leave it alone;
--   - a client's document can belong to one file, with a short label;
--   - every AI decision is logged (ai_desk_actions).
--
-- THE LOG IS ONLY ADDED TO. The app takes SELECT and INSERT, and UPDATE of the
-- undone_* and resolved_at stamps alone; no DELETE. As 114 found, default
-- privileges give nexus_app every right on a new table, so each is revoked by
-- name first.
--
-- Additive and safe to re-run. Other businesses keep the switch off and leave
-- the new columns empty.
-- Spec: docs/superpowers/specs/2026-12-23-juris-ai-desk-manager-design.md

begin;
set local lock_timeout = '5s';

alter table client_files add column if not exists conflict_decision      text;
alter table client_files add column if not exists conflict_reason        text;
alter table client_files add column if not exists conflict_decided_by_ai boolean not null default false;
alter table client_files add column if not exists ai_paused_until        timestamptz;
alter table client_files add column if not exists updated_by_ai          boolean not null default false;
-- The 30 minutes the AI leaves a step alone after staff move, close or reassign.
alter table client_files add column if not exists ai_hold_until          timestamptz;
alter table client_files drop constraint if exists client_files_conflict_decision;
alter table client_files add constraint client_files_conflict_decision
  check (conflict_decision is null or conflict_decision in ('clear', 'conflict'));
alter table client_files drop constraint if exists client_files_conflict_reason;
alter table client_files add constraint client_files_conflict_reason
  check (length(conflict_reason) <= 2000);

alter table customer_documents add column if not exists client_file_id uuid references client_files(id) on delete set null;
alter table customer_documents add column if not exists label          text;
alter table customer_documents drop constraint if exists customer_documents_label;
alter table customer_documents add constraint customer_documents_label check (length(label) <= 80);
create index if not exists customer_documents_client_file_idx on customer_documents (client_file_id) where client_file_id is not null;

create table if not exists ai_desk_actions (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references organizations(id) on delete cascade,
  file_id               uuid references client_files(id) on delete cascade,
  action                text not null,
  input                 jsonb not null default '{}',
  reason                text not null,
  confidence            text not null,
  result                text not null,
  refused_why           text,
  model                 text,
  at                    timestamptz not null default now(),
  undone_at             timestamptz,
  undone_by_employee_id uuid references employees(id) on delete set null,
  undone_by_admin_id    uuid,
  resolved_at           timestamptz
);
alter table ai_desk_actions drop constraint if exists ai_desk_actions_action;
alter table ai_desk_actions add constraint ai_desk_actions_action check (action in (
  'assign', 'move', 'close', 'set_facts', 'conflict_decision', 'send_quote', 'message_client', 'hand_to_person', 'wait'
));
alter table ai_desk_actions drop constraint if exists ai_desk_actions_confidence;
alter table ai_desk_actions add constraint ai_desk_actions_confidence check (confidence in ('high', 'medium', 'low'));
alter table ai_desk_actions drop constraint if exists ai_desk_actions_result;
alter table ai_desk_actions add constraint ai_desk_actions_result
  check (result in ('done', 'refused', 'handed', 'failed', 'watched'));
create index if not exists ai_desk_actions_by_org on ai_desk_actions (organization_id, at desc);
create index if not exists ai_desk_actions_by_file on ai_desk_actions (file_id, at desc);

alter table ai_desk_actions enable row level security;
drop policy if exists ai_desk_actions_tenant_isolation on ai_desk_actions;
create policy ai_desk_actions_tenant_isolation on ai_desk_actions
  using (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all')
  with check (organization_id::text = current_setting('app.current_org', true) or current_setting('app.tenant_scope', true) = 'all');
grant select, insert on ai_desk_actions to nexus_app;
revoke update, delete, truncate, references, trigger on ai_desk_actions from nexus_app;
-- After the revoke: revoking UPDATE on the table also takes the column grants.
grant update (undone_at, undone_by_employee_id, undone_by_admin_id, resolved_at) on ai_desk_actions to nexus_app;

-- The switch, last: organizations is read by every request, so its exclusive
-- lock is taken at the end and held only until the commit just below.
alter table organizations add column if not exists ai_desk_manager text not null default 'off';
alter table organizations drop constraint if exists organizations_ai_desk_manager;
alter table organizations add constraint organizations_ai_desk_manager
  check (ai_desk_manager in ('off', 'watch', 'act'));

commit;
