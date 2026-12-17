import type { ReportFrequency, ReportSchedule } from "@nexus/shared";
import { acrossEveryBusiness, getPool, withTenant } from "./client.js";

/**
 * REM's scheduled email report (16 Dec 2026, migration 128): per business,
 * Off / every morning / every Monday and up to five addresses. No row reads as
 * Off. The hourly job lists the businesses that send, and records each send
 * (or why it could not go) so the Leads page can say so.
 */
export type StoredReportSchedule = ReportSchedule & { lastSentAt: string | null; lastError: string | null };

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

export async function reportSchedule(organizationId: string): Promise<StoredReportSchedule> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select frequency, recipients, greatest(last_sent_at, last_manual_at) as last_sent_at, last_error from lead_report_schedules where organization_id = $1`,
      [organizationId]
    );
    const r = rows[0];
    if (!r) return { frequency: "off", recipients: [], lastSentAt: null, lastError: null };
    return {
      frequency: r.frequency as ReportFrequency,
      recipients: (r.recipients as string[]) ?? [],
      lastSentAt: iso(r.last_sent_at),
      lastError: (r.last_error as string | null) ?? null,
    };
  });
}

/** Saves a checked schedule (parseReportSchedule). A change clears the last error: the next send says how it went. */
export async function setReportSchedule(organizationId: string, schedule: ReportSchedule): Promise<void> {
  await withTenant(organizationId, async () => {
    await getPool().query(
      `insert into lead_report_schedules (organization_id, frequency, recipients) values ($1, $2, $3)
       on conflict (organization_id) do update
         set frequency = excluded.frequency, recipients = excluded.recipients, last_error = null, updated_at = now()`,
      [organizationId, schedule.frequency, schedule.recipients]
    );
  });
}

/** Every business that sends a report, with what the hourly job needs to decide and to send. */
export async function reportSchedulesOn(): Promise<
  { organizationId: string; slug: string; name: string; timezone: string; frequency: ReportFrequency; recipients: string[]; lastSentAt: string | null }[]
> {
  return acrossEveryBusiness("lead report email: which businesses send one", async () => {
    const { rows } = await getPool().query(
      `select s.organization_id, o.slug, o.name, o.timezone, s.frequency, s.recipients, s.last_sent_at
         from lead_report_schedules s join organizations o on o.id = s.organization_id
        where s.frequency <> 'off' and cardinality(s.recipients) > 0 and o.is_active`
    );
    return rows.map((r) => ({
      organizationId: String(r.organization_id),
      slug: String(r.slug),
      name: String(r.name),
      timezone: String(r.timezone || "Asia/Dubai"),
      frequency: r.frequency as ReportFrequency,
      recipients: r.recipients as string[],
      lastSentAt: iso(r.last_sent_at),
    }));
  });
}

/** Records a send: null error = sent now; an error is kept (and the report stays due, so the next hour tries again). */
export async function markReportSent(organizationId: string, error: string | null, how?: { manual: true }): Promise<void> {
  await withTenant(organizationId, async () => {
    await getPool().query(
      error === null
        ? how?.manual
          ? // An admin's "Send now" leaves the 8:00 report due (REM polish, 17 Dec 2026).
            `update lead_report_schedules set last_manual_at = now(), last_error = null where organization_id = $1`
          : `update lead_report_schedules set last_sent_at = now(), last_error = null where organization_id = $1`
        : `update lead_report_schedules set last_error = $2 where organization_id = $1`,
      error === null ? [organizationId] : [organizationId, error.slice(0, 500)]
    );
  });
}
