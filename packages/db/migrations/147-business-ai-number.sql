-- A business's own AI number (28 Dec 2026). The owner: "both juris prime and sfs
-- international make the ai agent work". Every business still points at one
-- shared line, switched off on 6 Oct, and the AI is held out of staff members'
-- own numbers on purpose, so no customer could reach it.
--
-- Kept BESIDE whatsapp_phone_number_id, never in it: thousands of old chats are
-- held by one business and served by another, and what lets them is that both
-- point at the same old line (withServingTenant).
--
-- The key that sends from it is in social_connections (employee_id null), like
-- every other. Additive and safe to run twice.
begin;
set local lock_timeout = '5s';

alter table organizations add column if not exists ai_phone_number_id text;
alter table organizations add column if not exists ai_display_number  text;
alter table organizations add column if not exists ai_connected_at    timestamptz;
alter table organizations add column if not exists ai_paused          boolean not null default false;

-- One number answers for one business.
create unique index if not exists organizations_ai_number_once on organizations (ai_phone_number_id) where ai_phone_number_id is not null;

commit;
