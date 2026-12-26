import { leadReport, markReportSent, reportSchedule, reportSchedulesOn } from "@nexus/db";
import { renderLeadReportEmail, reportDue } from "@nexus/shared";
import { appBaseUrl } from "../lib/public-urls.js";
import { OWN_REPORT, resolveCampaignMailbox, sendFromMailbox } from "./campaign-mailbox.js";

/**
 * REM's scheduled email report (16 Dec 2026). Every hour the job asks which
 * businesses send one and whether it is due (8:00–20:00 business time, once a
 * business day, weekly on Mondays). The report is the last 7 days — the
 * shortest span the lead report keeps — seen as an admin sees it, and it
 * leaves from the business mailbox, never a person's. A failure is recorded,
 * not marked sent, so the next hour tries again.
 */
const DAYS = 7;
const PERIOD = "last 7 days";
const leadsUrl = (slug: string) => `${appBaseUrl()}/deck/leads?business=${encodeURIComponent(slug)}`;

async function sendTo(
  org: { id: string; name: string; slug: string },
  recipients: string[]
): Promise<{ sentTo: string[]; error: string | null }> {
  const mailbox = await resolveCampaignMailbox(org.id, null);
  if ("error" in mailbox) return { sentTo: [], error: mailbox.error };
  const report = await leadReport(org.id, { employeeId: null, seesAll: true }, DAYS);
  const mail = renderLeadReportEmail(report, { business: org.name, periodLabel: PERIOD, leadsUrl: leadsUrl(org.slug), slug: org.slug });
  const sentTo: string[] = [];
  const failures: string[] = [];
  for (const to of recipients) {
    try {
      await sendFromMailbox(org.id, mailbox, { to, subject: mail.subject, text: mail.text, html: mail.html, headers: OWN_REPORT });
      sentTo.push(to);
    } catch (err) {
      failures.push(`${to}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200));
    }
  }
  return { sentTo, error: failures.length ? `Not sent to ${failures.join("; ")}` : null };
}

/** The hourly sweep: each business whose report is due gets it, once. */
export async function runLeadReportCycle(now: Date = new Date()): Promise<void> {
  for (const s of await reportSchedulesOn()) {
    if (!reportDue(s, now, s.timezone)) continue;
    // One business failing never stops the others: its reason is kept and the next hour tries again.
    try {
      const { sentTo, error } = await sendTo({ id: s.organizationId, name: s.name, slug: s.slug }, s.recipients);
      // Some addresses got it: it counts as sent today (the others are named), so nobody gets it twice.
      await markReportSent(s.organizationId, sentTo.length ? null : error);
      if (sentTo.length && error) await markReportSent(s.organizationId, error);
    } catch (err) {
      await markReportSent(s.organizationId, `Could not send: ${err instanceof Error ? err.message : String(err)}`).catch(() => undefined);
    }
  }
}

/** An admin's "Send now": the saved addresses, straight away. */
export async function sendLeadReportNow(org: { id: string; name: string; slug: string }): Promise<{ sentTo: string[] } | { error: string }> {
  const schedule = await reportSchedule(org.id);
  if (schedule.recipients.length === 0) return { error: "Save at least one address first." };
  const { sentTo, error } = await sendTo(org, schedule.recipients);
  if (sentTo.length) await markReportSent(org.id, null, { manual: true });
  if (error) await markReportSent(org.id, error);
  if (!sentTo.length) return { error: error ?? "The report could not be sent." };
  return { sentTo };
}
