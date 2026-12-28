import { getPool, withAllTenants, withTenant } from "./client.js";
import { removeConnection, saveConnection } from "./social-connections.js";

/**
 * A business's own AI number (migration 147): customers who write to it are
 * answered by that business's AI. Never a staff member's own number, where the
 * AI stays out, and never the old shared line.
 */
export interface BusinessAiLine {
  business: string;
  /** Digits only, as a wa.me link wants it. */
  number: string | null;
  connectedAt: string | null;
  paused: boolean;
  /** What Meta last said is wrong with it, or null while it works. */
  problem: string | null;
  /** False when the business's agent is switched off: customers then get only the holding message. */
  agentOn: boolean;
}

export async function listBusinessAiLines(): Promise<BusinessAiLine[]> {
  return withAllTenants("the owner's Channels screen lists every business's AI number", async () => {
    const { rows } = await getPool().query<BusinessAiLine>(
      `select o.slug as business, o.ai_display_number as number, o.ai_connected_at as "connectedAt", o.ai_paused as paused,
              case when s.id is null then 'Its key is missing. Connect it again.' else s.last_error end as problem,
              exists (select 1 from agent_configs a where a.organization_id = o.id and a.is_active) as "agentOn"
         from organizations o
         left join social_connections s
           on s.organization_id = o.id and s.employee_id is null and s.provider = 'whatsapp' and s.external_id = o.ai_phone_number_id
        where o.is_active and o.ai_phone_number_id is not null
        order by o.name`
    );
    return rows;
  });
}

/** Who already has this number, in words for the admin, or null when it is free for this business. */
export async function aiNumberTakenBy(organizationId: string, phoneNumberId: string): Promise<string | null> {
  return withAllTenants("a business's AI number: whether anybody already has it", async () => {
    const { rows } = await getPool().query<{ said: string }>(
      `select e.full_name || ' answers customers on that number. Disconnect it from them first, or use another number.' as said
         from employees e where e.whatsapp_phone_number_id = $2 and e.is_active
       union all
       select 'That number already answers for ' || o.name || '.' from organizations o where o.ai_phone_number_id = $2 and o.id <> $1
       union all
       select 'That is the old shared company number. Use another number.' where exists (select 1 from organizations o where o.whatsapp_phone_number_id = $2)
       limit 1`,
      [organizationId, phoneNumberId]
    );
    return rows[0]?.said ?? null;
  });
}

/** Give a business its AI number, with the key that sends from it. Replaces the one it had. */
export async function saveBusinessAiLine(
  organizationId: string,
  line: { phoneNumberId: string; displayNumber: string | null; accessToken: string }
): Promise<void> {
  // Whoever had this number before has left (aiNumberTakenBy refuses the rest).
  // Their old key and their hold on it go, or replies would leave with a dead
  // key, and the number would move back to them if they returned.
  await withAllTenants("a business's AI number: let go of whoever left it behind", async () => {
    await getPool().query(`delete from social_connections where provider = 'whatsapp' and external_id = $1`, [line.phoneNumberId]);
    await getPool().query(
      `update employees
          set whatsapp_phone_number_id = null, whatsapp_number = null, whatsapp_verified_name = null, whatsapp_connected_at = null,
              whatsapp_business_account_id = null, updated_at = now()
        where whatsapp_phone_number_id = $1 and not is_active`,
      [line.phoneNumberId]
    );
  });
  await withTenant(organizationId, async () => {
    await saveConnection({
      organizationId,
      employeeId: null,
      provider: "whatsapp",
      externalId: line.phoneNumberId,
      displayName: line.displayNumber ?? line.phoneNumberId,
      avatarUrl: null,
      accessToken: line.accessToken,
      refreshToken: null,
      expiresAt: null,
      scopes: [],
    });
    // Connected anew, so not switched off any more, whatever it was before.
    await getPool().query(`delete from retired_whatsapp_numbers where phone_number_id = $1`, [line.phoneNumberId]);
    await getPool().query(
      `update organizations
          set ai_phone_number_id = $2, ai_display_number = $3, ai_connected_at = now(), ai_paused = false, updated_at = now()
        where id = $1`,
      [organizationId, line.phoneNumberId, line.displayNumber?.replace(/\D/g, "") || null]
    );
  });
}

/** Paused, messages still come in and are kept; the AI answers nobody. */
export async function setBusinessAiLinePaused(organizationId: string, paused: boolean): Promise<boolean> {
  const { rowCount } = await getPool().query(
    `update organizations set ai_paused = $2, updated_at = now() where id = $1 and ai_phone_number_id is not null`,
    [organizationId, paused]
  );
  return (rowCount ?? 0) > 0;
}

/** Its chats stay; only the number and its key are let go. */
export async function removeBusinessAiLine(organizationId: string): Promise<void> {
  await withTenant(organizationId, async () => {
    await removeConnection(organizationId, null, "whatsapp");
    await getPool().query(
      `update organizations
          set ai_phone_number_id = null, ai_display_number = null, ai_connected_at = null, ai_paused = false, updated_at = now()
        where id = $1`,
      [organizationId]
    );
  });
}
