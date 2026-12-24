-- ============================================================
-- 142 — Old history stays history (24 Dec 2026)
-- ============================================================
--
-- 1. A customer writing to a finished chat reopens it (090). The import of a
--    staff member's PAST WhatsApp chats files each chat as finished and then
--    writes its messages, so that rule reopened every one of them: months-old
--    chats stood in the open queue, some as "waiting". A message brought in from
--    the past carries raw_payload.history_context (Meta's own marker, used for
--    old email and Page chats too) and reopens nothing.
-- 2. Chats holding only such messages, that nobody has touched since, go back to
--    finished. No event is written: nobody closed them. A new message from the
--    customer reopens them the ordinary way.
-- 3. social_connections.history: how far back a mailbox or Page has been read,
--    so the next read carries on instead of starting again.
--
-- Additive and safe to re-run.
-- Spec: docs/superpowers/specs/2026-12-24-old-history-and-sync-design.md

begin;
set local lock_timeout = '5s';

drop trigger if exists trg_messages_reopen_resolved on messages;
create trigger trg_messages_reopen_resolved
  after insert on messages
  for each row
  when (new.direction = 'inbound' and not coalesce(new.raw_payload ? 'history_context', false))
  execute function reopen_resolved_conversation_on_inbound();

alter table social_connections add column if not exists history jsonb;

update conversations c
   set status = 'resolved'
 where c.status = 'open'
   and c.snoozed_until is null
   and exists (select 1 from messages m where m.conversation_id = c.id)
   and not exists (select 1 from messages m
                    where m.conversation_id = c.id
                      and not coalesce(m.raw_payload ? 'history_context', false))
   -- Nobody has worked on it since it came in.
   and not exists (select 1 from conversation_events ev
                    where ev.conversation_id = c.id
                      and ev.actor not in ('customer', 'auto-assign', 'system'))
   and not exists (select 1 from conversation_notes n where n.conversation_id = c.id)
   and not exists (select 1 from tasks t where t.conversation_id = c.id and t.status = 'open')
   and not exists (select 1 from scheduled_messages s where s.conversation_id = c.id and s.status = 'pending');

commit;
