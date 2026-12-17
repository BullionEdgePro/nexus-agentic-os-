import { getPool, withTenant } from "./client.js";

/**
 * Where the walk back through a business's past Bayut leads has got to
 * (17 Dec 2026, migration 135). One row per business; the API's
 * services/bayut-history.ts moves it on a few calls at a time.
 */

export type BayutHistoryChannel = "email" | "whatsapp" | "phone";

export type BayutHistoryCursor = {
  /** The last day (YYYY-MM-DD) of the month-window being read. */
  nextTo: string;
  channel: BayutHistoryChannel;
  page: number;
  windowFound: number;
  emptyWindows: number;
  imported: number;
  doneAt: string | null;
  lastError: string | null;
};

const day = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

function toCursor(r: Record<string, unknown>): BayutHistoryCursor {
  return {
    nextTo: day(r.next_to),
    channel: r.channel as BayutHistoryChannel,
    page: Number(r.page),
    windowFound: Number(r.window_found),
    emptyWindows: Number(r.empty_windows),
    imported: Number(r.imported),
    doneAt: r.done_at ? new Date(r.done_at as string).toISOString() : null,
    lastError: (r.last_error as string | null) ?? null,
  };
}

const SELECT = `select to_char(next_to, 'YYYY-MM-DD') as next_to, channel, page, window_found, empty_windows, imported, done_at, last_error
                  from bayut_lead_history where organization_id = $1`;

/** The walk's place, started at `firstTo` (the day before the live read begins) when there is none yet. */
export async function bayutHistoryCursor(organizationId: string, firstTo: string): Promise<BayutHistoryCursor> {
  return withTenant(organizationId, async () => {
    await getPool().query(
      `insert into bayut_lead_history (organization_id, next_to) values ($1, $2::date) on conflict (organization_id) do nothing`,
      [organizationId, firstTo]
    );
    const { rows } = await getPool().query(SELECT, [organizationId]);
    return toCursor(rows[0]);
  });
}

export async function saveBayutHistoryCursor(organizationId: string, c: BayutHistoryCursor): Promise<void> {
  await withTenant(organizationId, async () => {
    await getPool().query(
      `update bayut_lead_history
          set next_to = $2::date, channel = $3, page = $4, window_found = $5, empty_windows = $6, imported = $7,
              done_at = $8::timestamptz, last_error = $9, updated_at = now()
        where organization_id = $1`,
      [organizationId, c.nextTo, c.channel, c.page, c.windowFound, c.emptyWindows, c.imported, c.doneAt, c.lastError?.slice(0, 500) ?? null]
    );
  });
}

/** For the screens: null when the walk has not started. */
export async function bayutHistoryStatus(organizationId: string): Promise<BayutHistoryCursor | null> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(SELECT, [organizationId]);
    return rows[0] ? toCursor(rows[0]) : null;
  });
}
