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
--   origin_line_employee_id  the staff member whose own WhatsApp line the chat
--                          was on when they first wrote — kept, so releasing or
--                          moving the line later never changes the verdict
--
-- Review fixes (7 Dec): a STOP reply is not someone writing; the portal's bare
-- name counts only outside email and only as a whole word; a removed agent is
-- never booked a lead; a chat routed to another business (a shared number) has
-- its Bayut listing looked up again there.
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
alter table conversations add column if not exists origin_line_employee_id uuid references employees(id) on delete set null;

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
comment on column conversations.origin_line_employee_id is
  'The staff member whose own WhatsApp line this chat was on when the person first wrote. Kept once.';
comment on column conversations.confirmed_customer_at is
  'When a staff member confirmed a chat on their own number is a customer (or the backfill found a person had replied).';

-- ------------------------------------------------------------
-- Which portal a message names, and the listing id it carries.
-- First rule wins: Bayut, then Property Finder, then dubizzle. A link to the
-- portal's site always counts; the portal's NAME alone counts only when
-- `names` is true (not email, whose bodies carry signatures and quoted
-- history) and only as a whole word ("bayutiful" is not Bayut).
-- ------------------------------------------------------------
drop function if exists portal_in_message(text);
create or replace function portal_in_message(body text, names boolean default true)
returns table (portal text, ref text)
language sql immutable parallel safe
as $fn$
  select p.portal,
         left(case p.portal
                when 'bayut' then (regexp_match(body, 'bayut\.com/property/details-([0-9]+)', 'i'))[1]
                when 'property_finder' then (regexp_match(body, 'propertyfinder\.ae/[^[:space:]]*-([0-9]+)', 'i'))[1]
                when 'dubizzle' then (regexp_match(body, 'dubizzle\.com/s/([A-Za-z0-9]+)', 'i'))[1]
              end, 80)
    from (
      select case
               when body ~* 'bayut\.com' or (names and body ~* '\mbayut\M') then 'bayut'
               when body ~* 'propertyfinder\.ae' or (names and body ~* '\mproperty ?finder\M') then 'property_finder'
               when body ~* 'dubizzle\.com' or (names and body ~* '\mdubizzle\M') then 'dubizzle'
             end as portal
    ) p
   where p.portal is not null
$fn$;

-- ------------------------------------------------------------
-- A STOP reply (or its Arabic forms) is not someone writing to the business:
-- after a bulk send, everyone who tapped Stop would otherwise list as a
-- Campaign customer. The same words, normalised the same way, as
-- looksLikeAnOptOut (packages/agents/src/opt-out.ts); a test keeps them equal.
-- ------------------------------------------------------------
create or replace function is_an_opt_out(body text)
returns boolean
language sql immutable parallel safe
as $fn$
  select coalesce(
    trim(regexp_replace(regexp_replace(lower(body), '[.,!?;:''"()\[\]]', ' ', 'g'), '\s+', ' ', 'g')) = any (array[
      'stop', 'stop promotions', 'stop promotion', 'stop messages', 'stop messaging me', 'unsubscribe',
      'opt out', 'optout', 'remove me', 'no more messages', 'dont message me', 'do not message me',
      'leave me alone', 'توقف', 'إلغاء الاشتراك', 'إيقاف', 'ايقاف']),
    false)
$fn$;

-- ------------------------------------------------------------
-- The unit a Bayut listing id is, in ONE business, and its agent if that agent
-- is still active (a removed agent is never booked a lead: nobody would see it).
-- ------------------------------------------------------------
create or replace function bayut_unit_in(org uuid, ref text)
returns table (unit_id uuid, agent_id uuid)
language sql stable security definer set search_path = public, pg_temp
as $fn$
  select u.id, e.id
    from property_units u
    left join employees e on e.id = u.agent_employee_id and e.is_active
   where u.organization_id = org
     and ref is not null
     and (u.bayut_import_id = ref
          or u.bayut_import ->> 'bayutId' = ref
          or exists (select 1 from unit_portals up
                      where up.unit_id = u.id and up.portal = 'bayut' and up.remote_ref = ref))
   order by u.created_at
   limit 1
$fn$;

-- ------------------------------------------------------------
-- Keep one message as a chat's first, if it is earlier than what is kept.
-- Used by the trigger (each new inbound message) and the backfill below.
-- Security definer: the unit lookup is by the chat's OWN serving business, and
-- must not depend on which tenant the inserting job happens to run as.
-- ------------------------------------------------------------
create or replace function note_first_inbound_of(conv_id uuid, body text, at timestamptz)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  v_org uuid;
  v_contact uuid;
  v_channel text;
  v_portal text;
  v_ref text;
  v_unit uuid;
  v_agent uuid;
  v_kept integer;
begin
  if is_an_opt_out(body) then
    return false;
  end if;

  select coalesce(c.routed_organization_id, c.organization_id), c.contact_id, coalesce(c.channel, 'whatsapp')
    into v_org, v_contact, v_channel
    from conversations c
   where c.id = conv_id
     and (c.first_inbound_at is null or at < c.first_inbound_at);
  if v_org is null then
    return false;
  end if;

  select pm.portal, pm.ref into v_portal, v_ref
    from portal_in_message(body, v_channel <> 'email') pm limit 1;

  if v_portal = 'bayut' and v_ref is not null then
    select b.unit_id, b.agent_id into v_unit, v_agent from bayut_unit_in(v_org, v_ref) b;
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
language plpgsql security definer set search_path = public, pg_temp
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
-- Facts that must not move once the person has written:
--  * whose own line the chat was on — recorded when both are known (a live
--    chat, or a history import that sets the line after the messages), so a
--    line released or moved later leaves the verdict alone;
--  * a chat routed to another business (a shared number) has its Bayut listing
--    looked up again THERE, and a booking made for the first business's listing
--    moves with it.
-- ------------------------------------------------------------
create or replace function keep_origin_facts()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $fn$
declare
  v_unit uuid;
  v_agent uuid;
  v_old_agent uuid;
  v_serving uuid;
begin
  if new.first_inbound_at is not null and new.origin_line_employee_id is null and new.phone_number_id is not null then
    select e.id into new.origin_line_employee_id
      from employees e
     where e.whatsapp_phone_number_id = new.phone_number_id
     order by e.is_active desc
     limit 1;
  end if;

  if new.routed_organization_id is distinct from old.routed_organization_id
     and new.origin_portal = 'bayut' and new.origin_portal_ref is not null then
    v_serving := coalesce(new.routed_organization_id, new.organization_id);
    select b.unit_id, b.agent_id into v_unit, v_agent from bayut_unit_in(v_serving, new.origin_portal_ref) b;
    if old.origin_unit_id is not null then
      select u.agent_employee_id into v_old_agent from property_units u where u.id = old.origin_unit_id;
    end if;
    new.origin_unit_id := v_unit;
    if v_agent is not null then
      update contacts
         set owner_employee_id = v_agent, updated_at = now()
       where id = new.contact_id
         and (owner_employee_id is null or owner_employee_id = v_old_agent);
    elsif v_old_agent is not null then
      update contacts
         set owner_employee_id = null, updated_at = now()
       where id = new.contact_id
         and owner_employee_id = v_old_agent
         and not exists (select 1 from employees e where e.id = v_old_agent and e.organization_id = v_serving);
    end if;
  end if;
  return new;
end;
$fn$;

drop trigger if exists trg_conversations_keep_origin_facts on conversations;
create trigger trg_conversations_keep_origin_facts
  before update of first_inbound_at, phone_number_id, routed_organization_id on conversations
  for each row
  execute function keep_origin_facts();

-- ------------------------------------------------------------
-- The backfill, re-runnable: every chat's earliest real inbound message (not a
-- STOP) is offered as its first — kept if nothing is kept yet, or if it is
-- earlier than what is (a message that arrived between the trigger's creation
-- and this backfill must not hide the real first one). A chat a person has
-- already answered (a human_agent reply) counts as confirmed, so no customer a
-- staff member is already working with disappears on day one. The line holder
-- is filled for chats kept before it existed. Returns how many chats changed.
-- ------------------------------------------------------------
create or replace function fill_first_inbound()
returns integer
language plpgsql security definer set search_path = public, pg_temp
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
       and not is_an_opt_out(m.body)
       and (c.first_inbound_at is null or m.created_at < c.first_inbound_at)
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

  update conversations c
     set origin_line_employee_id = (select e.id from employees e
                                     where e.whatsapp_phone_number_id = c.phone_number_id
                                     order by e.is_active desc limit 1)
   where c.first_inbound_at is not null
     and c.origin_line_employee_id is null
     and c.phone_number_id is not null
     and exists (select 1 from employees e where e.whatsapp_phone_number_id = c.phone_number_id);

  return v_filled + v_confirmed;
end;
$fn$;

revoke all on function note_first_inbound_of(uuid, text, timestamptz) from public;
revoke all on function fill_first_inbound() from public;
revoke all on function bayut_unit_in(uuid, text) from public;

select fill_first_inbound() as chats_filled;

do $$
declare
  missing text;
begin
  select string_agg(col, ', ') into missing
    from unnest(array['first_inbound_at', 'origin_portal', 'origin_portal_ref', 'origin_unit_id', 'confirmed_customer_at',
                 'origin_line_employee_id']) col
   where not exists (select 1 from information_schema.columns
                      where table_name = 'conversations' and column_name = col);
  if missing is not null then
    raise exception 'conversations is missing: %', missing;
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_messages_note_first_inbound') then
    raise exception 'the first-inbound trigger was not created';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_conversations_keep_origin_facts') then
    raise exception 'the keep-origin-facts trigger was not created';
  end if;
  raise notice 'a chat now remembers when its customer first wrote, and from which listing';
end $$;
