import { getPool, isolated, acrossEveryBusiness } from "./client.js";
import type { Organization, SocialAccount } from "@nexus/shared";

interface OrganizationRow {
  id: string;
  slug: Organization["slug"];
  name: string;
  whatsapp_phone_number_id: string;
  whatsapp_business_account_id: string;
  timezone: string;
  created_at: string;
}

function toOrganization(row: OrganizationRow): Organization {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    whatsappPhoneNumberId: row.whatsapp_phone_number_id,
    whatsappBusinessAccountId: row.whatsapp_business_account_id,
    timezone: row.timezone,
    createdAt: row.created_at,
  };
}

/**
 * The organization that OWNS this number — the tenant contacts, conversations
 * and messages are stored under.
 *
 * Once a number is shared this query matches several rows, so the ordering is
 * load-bearing rather than cosmetic: without it Postgres may return the rows in
 * any order and the "owner" of a conversation could differ between two calls in
 * the same request. Nothing would error; the data would just drift.
 *
 * `is_number_owner` makes the answer an explicit fact (migration 009); the
 * created_at/id tiebreak only ever applies if nobody has been marked, and is
 * there so the result is still deterministic in that case.
 */
export async function findOrganizationByPhoneNumberId(
  phoneNumberId: string
): Promise<Organization | null> {
  // A business's own AI number (migration 147) names that business alone; the
  // old line many of them share is settled by the ordering below, as ever.
  const { rows } = await getPool().query<OrganizationRow & { by_ai_number: boolean; ai_paused: boolean }>(
    `select id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id,
            timezone, created_at, ai_paused, ai_phone_number_id is not distinct from $1 as by_ai_number
     from organizations
     where (whatsapp_phone_number_id = $1 or ai_phone_number_id = $1) and is_active = true
     order by by_ai_number desc, is_number_owner desc, created_at asc, id asc
     limit 1`,
    [phoneNumberId]
  );
  if (!rows[0]) return null;
  const organization = toOrganization(rows[0]);
  return rows[0].by_ai_number ? { ...organization, aiLine: { paused: rows[0].ai_paused } } : organization;
}

export async function findOrganizationById(id: string): Promise<Organization | null> {
  const { rows } = await getPool().query<OrganizationRow>(
    `select id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id,
            timezone, created_at
     from organizations
     where id = $1 and is_active = true`,
    [id]
  );
  return rows[0] ? toOrganization(rows[0]) : null;
}

export async function findOrganizationBySlug(slug: string): Promise<Organization | null> {
  const { rows } = await getPool().query<OrganizationRow>(
    `select id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id,
            timezone, created_at
     from organizations
     where slug = $1 and is_active = true`,
    [slug]
  );
  return rows[0] ? toOrganization(rows[0]) : null;
}

export async function listOrganizations(): Promise<Organization[]> {
  const { rows } = await getPool().query<OrganizationRow>(
    `select id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id,
            timezone, created_at
     from organizations
     where is_active = true
     order by name asc`
  );
  return rows.map(toOrganization);
}

/**
 * Which business a shared number is registered to.
 *
 * `findOrganizationByPhoneNumberId` has always answered this correctly for the
 * reply path — `order by is_number_owner desc` — but the flag was never exposed
 * to anything else, so a caller that needed the owner had to guess. Two
 * verification scripts written on 2026-08-18 guessed by taking the first result
 * of `listOrganizations()`, which is ordered by NAME: they both concluded that
 * "abr owns the number" and printed it, while every one of the platform's 14
 * conversations is filed under Zipicka.
 *
 * The consequence was not a wrong pass. `withServingTenant` widens the same way
 * between any two businesses on the number, so the checks still exercised the
 * mechanism — but from ABR's transaction, which is the one direction production
 * never takes, and they reported a fact about the platform that was untrue.
 *
 * Returns null when no business on that number claims ownership, which is a
 * misconfiguration rather than an ordinary state: the reply path would still
 * pick somebody by `created_at`, and nobody would be able to say who.
 */
export async function findNumberOwner(phoneNumberId: string): Promise<Organization | null> {
  const { rows } = await getPool().query<OrganizationRow>(
    `select id, slug, name, whatsapp_phone_number_id, whatsapp_business_account_id,
            timezone, created_at
     from organizations
     where whatsapp_phone_number_id = $1 and is_active = true and is_number_owner
     limit 1`,
    [phoneNumberId]
  );
  return rows[0] ? toOrganization(rows[0]) : null;
}

/**
 * The dialable number for each business, for building customer-facing links.
 *
 * Deliberately its own query rather than a column on the shared organization
 * read. It was on that read for about an hour, which put it in
 * `findOrganizationByPhoneNumberId` — the FIRST call the inbound webhook makes.
 * A column referenced before its migration runs makes that query throw, and the
 * blast radius of a marketing feature became "no customer gets a reply".
 *
 * Isolated here, the worst case is that deep links are unavailable until the
 * migration catches up, which nobody's customer ever notices. The rule this
 * encodes: the reply path must not depend on a column added for anything else.
 *
 * Returns an empty map rather than throwing when the column does not exist yet,
 * so a deploy in either order degrades to "no links" instead of an error.
 */
export async function getDisplayNumbers(): Promise<Map<string, string>> {
  try {
    // Isolated (3 Nov 2026): GET /api/my/link reads more after this.
    //
    // NEVER A DEAD NUMBER (audit, 4 Nov 2026). Every business still points at
    // the shared line switched off on 6 Oct, so every published link dialled a
    // number nothing answers. A switched-off number is left out, and so is a
    // line a person holds: it is theirs, and every customer on it lands in their
    // business whatever the link says. Across businesses, because the holder may
    // be anyone's.
    //
    // Its own AI number first (28 Dec 2026): that is where its customers belong.
    const { rows } = await isolated(() =>
      acrossEveryBusiness("customer links: which numbers are live and nobody's own", () =>
        getPool().query<{ id: string; whatsapp_display_number: string | null }>(
          `select o.id, coalesce(o.ai_display_number, o.whatsapp_display_number) as whatsapp_display_number from organizations o
            where o.is_active = true and (o.ai_display_number is not null or (
              not exists (select 1 from retired_whatsapp_numbers r where r.phone_number_id = o.whatsapp_phone_number_id)
              and not exists (
                select 1 from employees e where e.whatsapp_phone_number_id = o.whatsapp_phone_number_id and e.is_active
              )))`
        )
      )
    );
    return new Map(
      rows
        .filter((row): row is { id: string; whatsapp_display_number: string } =>
          Boolean(row.whatsapp_display_number)
        )
        .map((row) => [row.id, row.whatsapp_display_number])
    );
  } catch {
    // Migration 022 has not run yet. Not an error worth propagating: the caller
    // is building links, and no links is a correct answer when no number is
    // recorded.
    return new Map();
  }
}

/**
 * A business's own self-reported social accounts (the org-level twin of the
 * staff directory). A focused pair of queries that touch only the one column —
 * deliberately NOT threaded through the Organization type and its several
 * SELECTs, because nothing else needs it and widening that shared shape would
 * ripple through every call site that reads an organization.
 */
export async function getOrganizationSocialAccounts(
  organizationId: string
): Promise<SocialAccount[]> {
  const { rows } = await getPool().query<{ social_accounts: SocialAccount[] }>(
    `select social_accounts from organizations where id = $1`,
    [organizationId]
  );
  return rows[0]?.social_accounts ?? [];
}

/** Takes an already-validated list (parseSocialAccounts at the edge). */
export async function updateOrganizationSocialAccounts(
  organizationId: string,
  accounts: SocialAccount[]
): Promise<SocialAccount[]> {
  const { rows } = await getPool().query<{ social_accounts: SocialAccount[] }>(
    `update organizations set social_accounts = $2::jsonb, updated_at = now()
      where id = $1
      returning social_accounts`,
    [organizationId, JSON.stringify(accounts)]
  );
  return rows[0]?.social_accounts ?? [];
}
