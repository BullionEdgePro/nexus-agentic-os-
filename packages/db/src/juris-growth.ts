import {
  buildWhereClientsComeFrom,
  isSpendMonth,
  isSpendPlatform,
  LANES,
  type GrowthFileRow,
  type GrowthLeadRow,
  type GrowthPeriod,
  type LaneId,
  type SpendPlatform,
  type WhereClientsComeFrom,
} from "@nexus/shared";
import { getPool, withServingTenant, withTenant } from "./client.js";
import type { Actor } from "./workflow-board.js";

/**
 * Where clients come from (22 Dec 2026): the reads behind a JurisPrime
 * business's "Where clients come from" card, its copilot answers and its ad
 * files, plus the admin's monthly ad spend. Every read runs inside the
 * business's own tenant scope. The caller (route, copilot) checks the business
 * is in the JurisPrime family; nothing here runs for anyone else.
 *
 * A CLIENT'S PLATFORM is, in order: the lead that opened their file, their
 * earliest lead that named one, their first touch, a click-to-WhatsApp ad chat
 * (Meta); else organic / other.
 *
 * The ad files never read a summary, a note, a service or a name: only phone,
 * email, click ids, amounts and days, hashed or shaped by the caller.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §3
 */

export type GrowthWindow = GrowthPeriod | { days: number };

type Clock = { tz: string; days: number; from: string; to: string; fromDay: string; toDay: string; months: string[] };

/** The period in the business's own time: its instants, its first and last day, and the months its spend comes from. */
async function clockOf(organizationId: string, window: GrowthWindow, now: Date): Promise<Clock> {
  const kind = typeof window === "string" ? window : "days";
  const days = typeof window === "string" ? 90 : Math.min(Math.max(Math.round(window.days) || 30, 1), 365);
  const { rows } = await getPool().query(
    `with o as (select coalesce((select nullif(timezone, '') from organizations where id = $1), 'Asia/Dubai') as tz),
          w as (
            select o.tz,
                   case $3
                     when 'this_month' then date_trunc('month', $2::timestamptz at time zone o.tz) at time zone o.tz
                     when 'last_month' then date_trunc('month', ($2::timestamptz at time zone o.tz) - interval '1 month') at time zone o.tz
                     else $2::timestamptz - make_interval(days => $4::int)
                   end as from_at,
                   case $3
                     when 'last_month' then date_trunc('month', $2::timestamptz at time zone o.tz) at time zone o.tz
                     else $2::timestamptz
                   end as to_at
              from o)
     select tz, from_at, to_at,
            (from_at at time zone tz)::date::text as from_day,
            ((to_at - interval '1 microsecond') at time zone tz)::date::text as to_day,
            array(select g::date::text
                    from generate_series(date_trunc('month', from_at at time zone tz),
                                         date_trunc('month', (to_at - interval '1 microsecond') at time zone tz),
                                         interval '1 month') g) as months
       from w`,
    [organizationId, now.toISOString(), kind, days]
  );
  const r = rows[0];
  return {
    tz: String(r.tz),
    days,
    from: new Date(r.from_at).toISOString(),
    to: new Date(r.to_at).toISOString(),
    fromDay: String(r.from_day),
    toDay: String(r.to_day),
    months: (r.months as string[]).map(String),
  };
}

/** The client's platform for a file `f` (with its contact as `ct`); $1 is the business. */
const FILE_PLATFORM = `coalesce(
  (select l.platform from captured_leads l
    where l.organization_id = $1 and l.file_id = f.id and l.platform is not null order by l.created_at limit 1),
  (select l.platform from captured_leads l
    where l.organization_id = $1 and l.contact_id = f.contact_id and l.platform is not null order by l.created_at limit 1),
  ct.first_touch->>'platform',
  case when exists (select 1 from conversations cv
                     where cv.contact_id = f.contact_id and cv.ad_referral is not null
                       and coalesce(cv.routed_organization_id, cv.organization_id) = $1) then 'meta' end)`;

/** May be in an ad audience: marketing consent, no opt-out of WhatsApp or email marketing, not marked "not a customer". */
const MARKETING_OK = `(ct.consent_marketing_at is not null and not ct.reengagement_opted_out
  and ct.email_campaigns_opted_out_at is null and ct.not_a_customer_at is null)`;

/** The contact's phone and email for hashing: their own, else their latest lead's. */
const PHONE = `coalesce(nullif(ct.wa_id, ''),
  (select l.phone from captured_leads l where l.organization_id = $1 and l.contact_id = ct.id and l.phone is not null order by l.created_at desc limit 1))`;
const EMAIL = `coalesce(case when ct.channel = 'email' then ct.external_id end,
  (select l.email from captured_leads l where l.organization_id = $1 and l.contact_id = ct.id and l.email is not null order by l.created_at desc limit 1))`;

const num = (v: unknown) => (v == null ? null : Number(v));
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

export async function whereClientsComeFrom(organizationId: string, window: GrowthWindow, now: Date = new Date()): Promise<WhereClientsComeFrom> {
  // Widened at the read: the copilot reaches it (every-agent-read-widens-itself).
  return withServingTenant(organizationId, async () => {
    const pool = getPool();
    const clock = await clockOf(organizationId, window, now);
    const span = [organizationId, clock.from, clock.to];

    // Leads in the period, and click-to-WhatsApp ad chats from people with no lead in it (Meta).
    const leadRows = await pool.query(
      `select coalesce(l.platform, ct.first_touch->>'platform',
                case when exists (select 1 from conversations cv
                                   where cv.contact_id = l.contact_id and cv.ad_referral is not null
                                     and coalesce(cv.routed_organization_id, cv.organization_id) = $1) then 'meta' end) as platform,
              l.created_at, l.contacted_at
         from captured_leads l
         left join contacts ct on ct.id = l.contact_id
        where l.organization_id = $1 and l.created_at >= $2::timestamptz and l.created_at < $3::timestamptz and not l.from_history
       union all
       select 'meta'::text, min(cv.opened_at), null::timestamptz
         from conversations cv
        where coalesce(cv.routed_organization_id, cv.organization_id) = $1 and cv.ad_referral is not null
          and cv.opened_at >= $2::timestamptz and cv.opened_at < $3::timestamptz
          and not exists (select 1 from captured_leads l
                           where l.organization_id = $1 and l.contact_id = cv.contact_id
                             and l.created_at >= $2::timestamptz and l.created_at < $3::timestamptz)
        group by cv.contact_id`,
      span
    );
    const leads: GrowthLeadRow[] = leadRows.rows.map((r) => ({
      platform: r.platform == null ? null : String(r.platform),
      createdAt: iso(r.created_at)!,
      contactedAt: iso(r.contacted_at),
    }));

    // Files opened, quoted or paid in the period.
    const fileRows = await pool.query(
      `select f.lane, f.created_at, f.quote_sent_at, f.paid_on::text as paid_on, f.paid_aed::text as paid_aed, f.closed_at,
              ${FILE_PLATFORM} as platform
         from client_files f
         left join contacts ct on ct.id = f.contact_id
        where f.organization_id = $1
          and ((f.created_at >= $2::timestamptz and f.created_at < $3::timestamptz)
               or (f.quote_sent_at >= $2::timestamptz and f.quote_sent_at < $3::timestamptz)
               or (f.paid_on >= $4::date and f.paid_on <= $5::date))`,
      [...span, clock.fromDay, clock.toDay]
    );
    const files: GrowthFileRow[] = fileRows.rows.map((r) => ({
      platform: r.platform == null ? null : String(r.platform),
      lane: r.lane as LaneId,
      createdAt: iso(r.created_at)!,
      quoteSentAt: iso(r.quote_sent_at),
      paidOn: r.paid_on == null ? null : String(r.paid_on),
      paidAed: num(r.paid_aed),
      closedAt: iso(r.closed_at),
    }));

    const spend = (
      await pool.query(
        // Only the window's days of each month (review, 22 Dec 2026): 8 days of a 30-day month is 8/30 of its spend.
        // The month running now counts what was entered so far: its days up to today, not the whole month.
        `select platform,
                round(sum(amount_aed
                  * greatest(0, least($4::date + 1, (month + interval '1 month')::date) - greatest($3::date, month))
                  / nullif(least((month + interval '1 month')::date, $4::date + 1) - month, 0)), 2)::text as amount
           from ad_spend
          where organization_id = $1 and month = any($2::date[]) group by platform`,
        [organizationId, clock.months, clock.fromDay, clock.toDay]
      )
    ).rows.map((r) => ({ platform: String(r.platform), amountAed: Number(r.amount) }));

    // Clients who first paid in the period, and those with a second paid file within 90 days of the first.
    const cross = (
      await pool.query(
        `with paid as (select contact_id, paid_on from client_files where organization_id = $1 and paid_on is not null),
              firsts as (select contact_id, min(paid_on) as first_on from paid group by contact_id)
         select count(*)::int as clients,
                count(*) filter (where (select count(*) from paid p
                                         where p.contact_id = fi.contact_id and p.paid_on <= fi.first_on + 90) >= 2)::int as cross_sold
           from firsts fi
          where fi.first_on >= $2::date and fi.first_on <= $3::date`,
        [organizationId, clock.fromDay, clock.toDay]
      )
    ).rows[0];

    return buildWhereClientsComeFrom({
      period: typeof window === "string" ? window : "days",
      periodName: typeof window === "string" ? undefined : `Last ${clock.days} days`,
      from: clock.from,
      to: clock.to,
      fromDay: clock.fromDay,
      toDay: clock.toDay,
      now,
      months: clock.months,
      leads,
      files,
      spend,
      crossSell: { clients: Number(cross?.clients ?? 0), crossSold: Number(cross?.cross_sold ?? 0) },
    });
  });
}

// ---------------------------------------------------------------------------
// Ad spend: an admin's monthly figure per platform
// ---------------------------------------------------------------------------

export type AdSpendEntry = { month: string; platform: SpendPlatform; amountAed: number; updatedAt: string };

const toEntry = (r: Record<string, unknown>): AdSpendEntry => ({
  month: String(r.month).slice(0, 7),
  platform: r.platform as SpendPlatform,
  amountAed: Number(r.amount_aed),
  updatedAt: iso(r.updated_at)!,
});

/** The last two years of spend, newest month first. */
export async function adSpend(organizationId: string): Promise<AdSpendEntry[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select month::text as month, platform, amount_aed::text as amount_aed, updated_at
         from ad_spend where organization_id = $1
        order by month desc, platform
        limit 120`,
      [organizationId]
    );
    return rows.map(toEntry);
  });
}

export const BAD_SPEND = "Ad spend needs a month (YYYY-MM), a platform and an amount from 0 to 10,000,000.";

/** Sets a month's spend for a platform, replacing what was there. */
export async function setAdSpend(organizationId: string, actor: Actor | null, month: string, platform: string, amountAed: number): Promise<AdSpendEntry> {
  if (!isSpendMonth(month) || !isSpendPlatform(platform) || !Number.isFinite(amountAed) || amountAed < 0 || amountAed > 10_000_000) {
    throw new Error(BAD_SPEND);
  }
  const byEmployee = actor && "employeeId" in actor ? actor.employeeId : null;
  const byAdmin = actor && "adminId" in actor ? actor.adminId : null;
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `insert into ad_spend (organization_id, month, platform, amount_aed, updated_by_employee_id, updated_by_admin_id)
       values ($1, ($2 || '-01')::date, $3, round($4::numeric, 2), $5, $6)
       on conflict (organization_id, month, platform) do update
          set amount_aed = excluded.amount_aed, updated_by_employee_id = excluded.updated_by_employee_id,
              updated_by_admin_id = excluded.updated_by_admin_id, updated_at = now()
       returning month::text as month, platform, amount_aed::text as amount_aed, updated_at`,
      [organizationId, month, platform, amountAed, byEmployee, byAdmin]
    );
    return toEntry(rows[0]);
  });
}

/** Removes a month's spend for a platform (a wrong entry); false when there was none. */
export async function removeAdSpend(organizationId: string, month: string, platform: string): Promise<boolean> {
  if (!isSpendMonth(month) || !isSpendPlatform(platform)) return false;
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(
      `delete from ad_spend where organization_id = $1 and month = ($2 || '-01')::date and platform = $3`,
      [organizationId, month, platform]
    );
    return (rowCount ?? 0) > 0;
  });
}

// ---------------------------------------------------------------------------
// The ad files' rows (shaped and hashed by the caller)
// ---------------------------------------------------------------------------

export type GoogleConversionRow = { clickId: string; paidOn: string; paidAed: number; clickAt: string | null };

/**
 * Paid files in the period whose client's lead carried a Google click id
 * (gclid, gbraid or wbraid) clicked within the 90 days before the payment —
 * Google refuses an older click. The file's own lead first, else the client's
 * latest such lead.
 */
export async function googleConversionRows(organizationId: string, window: GrowthWindow, now: Date = new Date()): Promise<GoogleConversionRow[]> {
  return withTenant(organizationId, async () => {
    const clock = await clockOf(organizationId, window, now);
    const { rows } = await getPool().query(
      `select f.paid_on::text as paid_on, f.paid_aed::text as paid_aed, k.click_id, k.created_at as click_at
         from client_files f
         join lateral (
           select l.click_id, l.created_at from captured_leads l
            where l.organization_id = $1 and l.click_id is not null and l.click_id_kind in ('gclid', 'gbraid', 'wbraid')
              and (l.file_id = f.id or l.contact_id = f.contact_id)
              and l.created_at < ((f.paid_on + 1)::timestamp at time zone $4)
              and l.created_at >= ((f.paid_on - 90)::timestamp at time zone $4)
            order by coalesce(l.file_id = f.id, false) desc, l.created_at desc
            limit 1) k on true
        where f.organization_id = $1 and f.paid_on >= $2::date and f.paid_on <= $3::date and f.paid_aed > 0
        order by f.paid_on, f.id`,
      [organizationId, clock.fromDay, clock.toDay, clock.tz]
    );
    return rows.map((r) => ({ clickId: String(r.click_id), paidOn: String(r.paid_on), paidAed: Number(r.paid_aed), clickAt: iso(r.click_at) }));
  });
}

export type MetaConversionRow = {
  paidOn: string;
  paidAed: number;
  clickAt: string | null;
  phone: string | null;
  email: string | null;
  fbclid: string | null;
  ctwaClid: string | null;
};

/** Paid files in the period whose client gave marketing consent and has not opted out. */
export async function metaConversionRows(organizationId: string, window: GrowthWindow, now: Date = new Date()): Promise<MetaConversionRow[]> {
  return withTenant(organizationId, async () => {
    const clock = await clockOf(organizationId, window, now);
    const { rows } = await getPool().query(
      `select f.paid_on::text as paid_on, f.paid_aed::text as paid_aed, ${PHONE} as phone, ${EMAIL} as email,
              fb.click_id as fbclid, fb.created_at as click_at,
              coalesce(
                (select l.click_id from captured_leads l
                  where l.organization_id = $1 and l.contact_id = ct.id and l.click_id_kind = 'ctwa_clid' and l.click_id is not null
                  order by l.created_at desc limit 1),
                (select cv.ad_referral->>'ctwa_clid' from conversations cv
                  where cv.contact_id = ct.id and cv.ad_referral ? 'ctwa_clid'
                    and coalesce(cv.routed_organization_id, cv.organization_id) = $1
                  order by cv.opened_at limit 1)) as ctwa_clid
         from client_files f
         join contacts ct on ct.id = f.contact_id
         left join lateral (
           select l.click_id, l.created_at from captured_leads l
            where l.organization_id = $1 and l.contact_id = ct.id and l.click_id_kind = 'fbclid' and l.click_id is not null
            order by l.created_at desc limit 1) fb on true
        where f.organization_id = $1 and f.paid_on >= $2::date and f.paid_on <= $3::date and f.paid_aed > 0
          and ${MARKETING_OK}
        order by f.paid_on, f.id`,
      [organizationId, clock.fromDay, clock.toDay]
    );
    return rows.map((r) => ({
      paidOn: String(r.paid_on),
      paidAed: Number(r.paid_aed),
      clickAt: iso(r.click_at),
      phone: r.phone == null ? null : String(r.phone),
      email: r.email == null ? null : String(r.email),
      fbclid: r.fbclid == null ? null : String(r.fbclid),
      ctwaClid: r.ctwa_clid == null ? null : String(r.ctwa_clid),
    }));
  });
}

export type AudienceList = "r3" | "r4" | "r6" | "r7" | "exclusion";
export const AUDIENCE_LISTS: readonly AudienceList[] = ["r3", "r4", "r6", "r7", "exclusion"];

/** Each lane's first step: an enquiry nobody has moved on yet. */
const FIRST_STEPS = Object.values(LANES).map((l) => l.steps[0]!.id);

/**
 * The people on one audience list, phone and email only:
 *   r3  enquired and quiet — a file on its lane's first step for over 3 days, no message from them since;
 *   r4  quoted, not paid — an open file with a quote and no payment;
 *   r6  paying clients with no file open now (ready for their next service);
 *   r7  every paying client (a lookalike seed);
 *   exclusion  paid clients, to keep out of ads for new clients.
 * Every list, the exclusion too, needs marketing consent and no opt-out (spec §3; review, 22 Dec 2026).
 */
export async function audienceRows(organizationId: string, list: AudienceList, now: Date = new Date()): Promise<{ phone: string | null; email: string | null }[]> {
  const paid = `exists (select 1 from client_files f where f.organization_id = $1 and f.contact_id = ct.id and f.paid_on is not null)`;
  const where: Record<AudienceList, string> = {
    r3: `exists (select 1 from client_files f
                  where f.organization_id = $1 and f.contact_id = ct.id and f.closed_at is null
                    and f.step = any($2::text[]) and f.in_step_since <= $3::timestamptz - interval '3 days'
                    and not exists (select 1 from messages m
                                     where m.contact_id = ct.id and m.sender_type = 'contact' and m.created_at > f.in_step_since))
         and ${MARKETING_OK}`,
    r4: `exists (select 1 from client_files f
                  where f.organization_id = $1 and f.contact_id = ct.id and f.closed_at is null
                    and f.quote_sent_at is not null and f.quote_aed is not null and f.paid_on is null)
         and ${MARKETING_OK}`,
    r6: `${paid}
         and not exists (select 1 from client_files f where f.organization_id = $1 and f.contact_id = ct.id and f.closed_at is null)
         and ${MARKETING_OK}`,
    r7: `${paid} and ${MARKETING_OK}`,
    exclusion: `${paid} and ${MARKETING_OK}`,
  };
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select ${PHONE} as phone, ${EMAIL} as email
         from contacts ct
        where ct.id in (select contact_id from client_files where organization_id = $1)
          and ${where[list]}
        order by ct.created_at, ct.id`,
      list === "r3" ? [organizationId, FIRST_STEPS, now.toISOString()] : [organizationId]
    );
    return rows.map((r) => ({ phone: r.phone == null ? null : String(r.phone), email: r.email == null ? null : String(r.email) }));
  });
}
