-- ============================================================
-- 117 — Where a customer came from (7 Dec 2026)
-- ============================================================
--
-- The owner: "2nd customer tab remove all unnecessary contact … make only
-- customer from bayut, meta, dubizzle, came for outsource not the staff or
-- someone contact be smart to do that".
--
-- To tell a real outside customer from an imported list, a colleague or a
-- friend, a chat must know WHEN the person first wrote (an import never did)
-- and WHICH portal listing their first message named. Those two facts are lost
-- once the first message scrolls away, so they are kept here, once:
--
--   first_inbound_at       when the person first wrote in this chat
--   origin_portal          bayut | dubizzle | property_finder, from that message
--   origin_portal_ref      the listing id / short code it carried
--   origin_unit_id         the unit that listing is, in this chat's own business
--   confirmed_customer_at  a staff member said "this is a customer" (a chat on
--                          their own number that nothing else explains)
--
-- Everything else about where a chat came from (an ad, a staff link, a
-- campaign) is already recorded and is worked out when read, by one shared SQL
-- piece (packages/db/src/chat-source.ts), so the inbox and Customers agree.
--
-- Kept by a trigger on every inbound message, whatever the channel (WhatsApp,
-- Messenger, Instagram, email), like 090's reopen trigger. The earliest message
-- wins, even if two arrive together and are stored out of order. A Bayut link
-- matched to a unit hands the customer to that unit's agent when nobody holds
-- them yet (spec §1d: a Bayut lead lands with the listing's agent).
--
-- Real message shapes come from SFS's own chats (read-only check, 7 Dec):
--   https://www.bayut.com/property/details-<id>.html
--   "Hi, I found this home on Property Finder…" + propertyfinder.ae/…-<id>
--   https://dubizzle.com/s/<code>
--
-- Safe to run twice (only fills what is empty). Apply as the owner, by hand,
-- BEFORE deploy.sh. Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §1

-- The columns need a brief exclusive lock on conversations; wait at most 5 s
-- instead of queueing every inbox read behind it (as 106, 115, 116). If it
-- times out, simply run the file again.
begin;
set local lock_timeout = '5s';

alter table conversations add column if not exists first_inbound_at timestamptz;
alter table conversations add column if not exists origin_portal text;
alter table conversations add column if not exists origin_portal_ref text;
alter table conversations add column if not exists origin_unit_id uuid references property_units(id) on delete set null;
alter table conversations add column if not exists confirmed_customer_at timestamptz;

alter table conversations drop constraint if exists conversations_origin_portal;
alter table conversations add constraint conversations_origin_portal
  check (origin_portal is null or origin_portal in ('bayut', 'dubizzle', 'property_finder'));
alter table conversations drop constraint if exists conversations_origin_portal_ref;
alter table conversations add constraint conversations_origin_portal_ref
  check (origin_portal_ref is null or char_length(origin_portal_ref) <= 80);

commit;

create index if not exists idx_conversations_origin_unit
  on conversations (origin_unit_id) where origin_unit_id is not null;

comment on column conversations.first_inbound_at is
  'When the person first wrote in this chat (earliest inbound message). Null = they never wrote (an import, a campaign nobody answered).';
comment on column conversations.origin_portal is
  'The portal their first message named: bayut, dubizzle or property_finder. Null = none.';
comment on column conversations.origin_unit_id is
  'The unit the first message''s Bayut link is, in this chat''s own business.';
comment on column conversations.confirmed_customer_at is
  'When a staff member confirmed a chat on their own number is a customer (or the backfill found a person had replied).';

-- ------------------------------------------------------------
-- Which portal a message names, and the listing id it carries.
-- First rule wins: Bayut, then Property Finder, then dubizzle. The domain or
-- the portal's name decides, never the wording around it.
-- ------------------------------------------------------------
create or replace function portal_in_message(body text)
returns table (portal text, ref text)
language sql immutable parallel safe
as $fn$
  select p.portal, left(p.ref, 80)
    from (
      select
        case
          when body ~* 'bayut' then 'bayut'
          when body ~* 'property ?finder' then 'property_finder'
          when body ~* 'dubizzle' then 'dubizzle'
        end as portal,
        case
          when body ~* 'bayut' then (regexp_match(body, 'bayut\.com/property/details-([0-9]+)', 'i'))[1]
          when body ~* 'property ?finder' then (regexp_match(body, 'propertyfinder\.ae/[^[:space:]]*-([0-9]+)', 'i'))[1]
          when body ~* 'dubizzle' then (regexp_match(body, 'dubizzle\.com/s/([A-Za-z0-9]+)', 'i'))[1]
        end as ref
    ) p
   where p.portal is not null
$fn$;

-- ------------------------------------------------------------
-- Keep one message as a chat's first, if it is earlier than what is kept.
-- Used by the trigger (each new inbound message) and the backfill below.
-- Security definer: the unit lookup is by the chat's OWN serving business, and
-- must not depend on which tenant the inserting job happens to run as.
-- ------------------------------------------------------------
create or replace function note_first_inbound_of(conv_id uuid, body text, at timestamptz)
returns boolean
language plpgsql security definer set search_path = public
as $fn$
declare
  v_org uuid;
  v_contact uuid;
  v_portal text;
  v_ref text;
  v_unit uuid;
  v_agent uuid;
  v_kept integer;
begin
  select coalesce(c.routed_organization_id, c.organization_id), c.contact_id
    into v_org, v_contact
    from conversations c
   where c.id = conv_id
     and (c.first_inbound_at is null or at < c.first_inbound_at);
  if v_org is null then
    return false;
  end if;

  select pm.portal, pm.ref into v_portal, v_ref from portal_in_message(body) pm limit 1;

  if v_portal = 'bayut' and v_ref is not null then
    select u.id, u.agent_employee_id into v_unit, v_agent
      from property_units u
     where u.organization_id = v_org
       and (u.bayut_import_id = v_ref
            or u.bayut_import ->> 'bayutId' = v_ref
            or exists (select 1 from unit_portals up
                        where up.unit_id = u.id and up.portal = 'bayut' and up.remote_ref = v_ref))
     order by u.created_at
     limit 1;
  end if;

  update conversations
     set first_inbound_at = at,
         origin_portal = v_portal,
         origin_portal_ref = v_ref,
         origin_unit_id = v_unit
   where id = conv_id
     and (first_inbound_at is null or at < first_inbound_at);
  get diagnostics v_kept = row_count;

  if v_kept > 0 and v_unit is not null and v_agent is not null then
    update contacts
       set owner_employee_id = v_agent, updated_at = now()
     where id = v_contact and owner_employee_id is null;
  end if;
  return v_kept > 0;
end;
$fn$;

create or replace function note_first_inbound()
returns trigger
language plpgsql security definer set search_path = public
as $fn$
begin
  perform note_first_inbound_of(new.conversation_id, new.body, new.created_at);
  return null;
end;
$fn$;

drop trigger if exists trg_messages_note_first_inbound on messages;
create trigger trg_messages_note_first_inbound
  after insert on messages
  for each row
  when (new.direction = 'inbound')
  execute function note_first_inbound();

-- ------------------------------------------------------------
-- The backfill, re-runnable: every chat with an inbound message and nothing
-- kept yet gets its earliest message kept the same way; and a chat a person
-- has already answered (a human_agent reply) counts as confirmed, so no
-- customer a staff member is already working with disappears on day one.
-- Returns how many chats it changed.
-- ------------------------------------------------------------
create or replace function fill_first_inbound()
returns integer
language plpgsql security definer set search_path = public
as $fn$
declare
  r record;
  v_filled integer := 0;
  v_confirmed integer := 0;
begin
  for r in
    select distinct on (m.conversation_id) m.conversation_id, m.body, m.created_at
      from messages m
      join conversations c on c.id = m.conversation_id
     where m.direction = 'inbound'
       and c.first_inbound_at is null
     order by m.conversation_id, m.created_at
  loop
    if note_first_inbound_of(r.conversation_id, r.body, r.created_at) then
      v_filled := v_filled + 1;
    end if;
  end loop;

  update conversations c
     set confirmed_customer_at = now()
   where c.confirmed_customer_at is null
     and c.first_inbound_at is not null
     and exists (select 1 from messages m
                  where m.conversation_id = c.id
                    and m.direction = 'outbound'
                    and m.sender_type = 'human_agent');
  get diagnostics v_confirmed = row_count;

  return v_filled + v_confirmed;
end;
$fn$;

revoke all on function note_first_inbound_of(uuid, text, timestamptz) from public;
revoke all on function fill_first_inbound() from public;

select fill_first_inbound() as chats_filled;

do $$
declare
  missing text;
begin
  select string_agg(col, ', ') into missing
    from unnest(array['first_inbound_at', 'origin_portal', 'origin_portal_ref', 'origin_unit_id', 'confirmed_customer_at']) col
   where not exists (select 1 from information_schema.columns
                      where table_name = 'conversations' and column_name = col);
  if missing is not null then
    raise exception 'conversations is missing: %', missing;
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_messages_note_first_inbound') then
    raise exception 'the first-inbound trigger was not created';
  end if;
  raise notice 'a chat now remembers when its customer first wrote, and from which listing';
end $$;
