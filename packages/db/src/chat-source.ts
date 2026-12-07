/**
 * WHERE A CHAT CAME FROM — one rule for every screen (7 Dec 2026).
 *
 * The inbox's "Came from" tag (5 Dec) and the Customers tab's chips (7 Dec)
 * must never disagree, so both build their query from these pieces. The kind is
 * worked out when read, from facts that are each kept once: the portal listing
 * the first message named (117), the first ad (116), the staff link (074), a
 * campaign sent in the 30 days before they first wrote, the channel, and the
 * staff member whose own number the chat is on (079). Most specific first.
 *
 * Each function takes the SQL alias of the `conversations` row. The joins use
 * fixed aliases (src_camp, src_held, src_unit, src_org), so a query uses them
 * once per conversation alias.
 */

/** The `left join lateral` pieces the kind, detail and to-confirm rules read. */
export function chatSourceJoins(c: string): string {
  return `
     -- The latest campaign this customer was sent on THIS chat's channel, in the
     -- 30 days BEFORE they first wrote (or at all, if they never have). One sent
     -- after they wrote, months before, or on another channel did not bring them.
     left join lateral (
       select coalesce(nullif(b.email_subject, ''), mt.meta_template_name, 'A campaign') as name
         from broadcast_recipients br
         join broadcasts b on b.id = br.broadcast_id
         left join message_templates mt on mt.id = b.template_id
        where br.contact_id = ${c}.contact_id
          and br.sent_at is not null
          and coalesce(b.channel, 'whatsapp') = coalesce(${c}.channel, 'whatsapp')
          and br.sent_at <= coalesce(${c}.first_inbound_at, now())
          and (${c}.first_inbound_at is null or br.sent_at >= ${c}.first_inbound_at - interval '30 days')
        order by br.sent_at desc
        limit 1
     ) src_camp on true
     -- The staff member whose own WhatsApp line this chat is on: the one KEPT when
     -- the person first wrote (117), so a line released or moved later changes
     -- nothing; for a chat nobody has written in yet, whoever holds the line now.
     left join lateral (
       select eh.full_name from employees eh
        where (${c}.first_inbound_at is not null and eh.id = ${c}.origin_line_employee_id)
           or (${c}.first_inbound_at is null and ${c}.phone_number_id is not null
               and eh.whatsapp_phone_number_id = ${c}.phone_number_id)
        order by eh.is_active desc
        limit 1
     ) src_held on true
     -- The unit the first message's portal link is (117), and only ever one of
     -- this chat's own serving business.
     left join property_units src_unit
       on src_unit.id = ${c}.origin_unit_id
      and src_unit.organization_id = coalesce(${c}.routed_organization_id, ${c}.organization_id)
     -- The business's own number: a chat on it is never "to confirm".
     left join organizations src_org on src_org.id = coalesce(${c}.routed_organization_id, ${c}.organization_id)`;
}

/** SQL text: the chat's ConversationSourceKind. */
export function CHAT_SOURCE_KIND(c: string): string {
  return `case
         when ${c}.origin_portal is not null then ${c}.origin_portal
         when ${c}.ad_referral is not null then 'ad'
         when ${c}.referred_by_employee_id is not null then 'staff_link'
         when src_camp.name is not null then 'campaign'
         when ${c}.channel in ('facebook', 'instagram', 'email') then ${c}.channel
         when src_held.full_name is not null then 'staff_number'
         else 'whatsapp'
       end`;
}

/**
 * SQL text: the detail beside the kind — the matched unit's reference, the
 * ad's headline, the referring staff member, the campaign, or the person whose
 * number it is. The referring staff member is read through a scalar subquery,
 * so callers need no extra join.
 */
export function CHAT_SOURCE_DETAIL(c: string): string {
  return `case
         when ${c}.origin_portal is not null then src_unit.reference
         when ${c}.ad_referral is not null then nullif(left(${c}.ad_referral->>'headline', 120), '')
         when ${c}.referred_by_employee_id is not null then
           (select refr.full_name from employees refr where refr.id = ${c}.referred_by_employee_id)
         when src_camp.name is not null then src_camp.name
         when ${c}.channel in ('facebook', 'instagram', 'email') then null
         else src_held.full_name
       end`;
}

/**
 * SQL boolean: a chat on a staff member's OWN number that nothing else explains
 * (spec §1b rule 5). It waits for them to say "Customer" before it counts. A
 * chat on the business's own number (SFS: Atif's line) never waits.
 */
export function NEEDS_CONFIRMING(c: string): string {
  return `((${CHAT_SOURCE_KIND(c)}) = 'staff_number'
          and ${c}.phone_number_id is distinct from src_org.whatsapp_phone_number_id
          and ${c}.confirmed_customer_at is null)`;
}
