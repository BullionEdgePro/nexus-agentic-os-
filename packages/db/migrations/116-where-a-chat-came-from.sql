-- ============================================================
-- 116 — Where a chat came from (5 Dec 2026)
-- ============================================================
--
-- The owner: "add the tab also where we can find out where is that came from
-- facebook, email, whatsapp etc be smart on it".
--
-- Most of the answer is already recorded: the channel, the staff member whose
-- link brought them (074), the campaigns each customer was sent, and which
-- number a chat is on (079). The inbox works the source out from those when it
-- lists chats; nothing is copied.
--
-- One signal was thrown away: a customer who taps a Facebook or Instagram
-- "click to WhatsApp" ad arrives with Meta's `referral` (the ad's headline and
-- link). It is kept here from now on — the FIRST ad only, never overwritten,
-- and only the fields the inbox shows.
--
-- And the campaign check asks "was this customer sent a campaign before they
-- first wrote?" for every listed chat, so broadcast_recipients gets the index
-- that question needs.

-- The column needs a brief exclusive lock on conversations. Reply transactions
-- stay open through AI calls, so the change waits at most 5 seconds instead of
-- queueing every inbox read behind it (as 106 and 115 do). If it times out,
-- simply run the file again.
begin;
set local lock_timeout = '5s';

alter table conversations add column if not exists ad_referral jsonb;

comment on column conversations.ad_referral is
  'The Facebook/Instagram click-to-WhatsApp ad that brought this customer, as Meta sent it on their first message: {source_type, source_id, source_url, headline}. First ad only; null for a chat no ad started.';

create index if not exists idx_broadcast_recipients_contact_sent
  on broadcast_recipients (contact_id, sent_at)
  where sent_at is not null;

commit;

-- PAST ADS (review fix, 6 Dec 2026). Every inbound message keeps Meta's whole
-- payload in messages.raw_payload, so a chat an ad started before today can be
-- told too: its first message that carried a referral, the same fields as the
-- live path keeps, each capped. Its own step, after the lock above is gone;
-- re-running changes nothing (only chats with no ad yet).
update conversations c
   set ad_referral = jsonb_strip_nulls(jsonb_build_object(
         'source_type', left(m.raw_payload -> 'referral' ->> 'source_type', 20),
         'source_id',   left(m.raw_payload -> 'referral' ->> 'source_id', 80),
         'source_url',  left(m.raw_payload -> 'referral' ->> 'source_url', 500),
         'headline',    left(m.raw_payload -> 'referral' ->> 'headline', 200)))
  from (select distinct on (conversation_id) conversation_id, raw_payload
          from messages
         where direction = 'inbound' and raw_payload ? 'referral'
         order by conversation_id, created_at) m
 where m.conversation_id = c.id
   and c.ad_referral is null
   and jsonb_typeof(m.raw_payload -> 'referral') = 'object';

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_name = 'conversations' and column_name = 'ad_referral'
  ) then
    raise exception 'conversations.ad_referral was not added';
  end if;
  raise notice 'a chat can now say where it came from';
end $$;
