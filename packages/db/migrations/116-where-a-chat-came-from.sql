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

alter table conversations add column if not exists ad_referral jsonb;

comment on column conversations.ad_referral is
  'The Facebook/Instagram click-to-WhatsApp ad that brought this customer, as Meta sent it on their first message: {source_type, source_id, source_url, headline}. First ad only; null for a chat no ad started.';

create index if not exists idx_broadcast_recipients_contact_sent
  on broadcast_recipients (contact_id, sent_at)
  where sent_at is not null;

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
