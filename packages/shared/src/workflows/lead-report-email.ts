/**
 * REM's scheduled email report (16 Dec 2026): an admin chooses Off, every
 * morning or every Monday and up to five addresses; from 8:00 business time
 * the lead report goes out once from the business mailbox (migration 128).
 */
import { leadStatus, shortAed, statusesFor, type LeadReport } from "./lead-status.js";

export type ReportFrequency = "off" | "daily" | "weekly";
export const REPORT_FREQUENCIES: readonly ReportFrequency[] = ["off", "daily", "weekly"];
export const MAX_REPORT_RECIPIENTS = 5;
/** The business's local hours in which a due report may go out (8:00 on; never late at night). */
export const REPORT_FROM_HOUR = 8;
export const REPORT_UNTIL_HOUR = 20;

export type ReportSchedule = { frequency: ReportFrequency; recipients: string[] };

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;

/** An admin's schedule: a frequency, and (unless off) one to five real addresses, lower-cased, no repeats. */
export function parseReportSchedule(raw: unknown): { ok: true; value: ReportSchedule } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Send a frequency and the addresses." };
  const r = raw as Record<string, unknown>;
  if (typeof r.frequency !== "string" || !REPORT_FREQUENCIES.includes(r.frequency as ReportFrequency)) {
    return { ok: false, error: "Choose Off, every morning or every Monday." };
  }
  const list = Array.isArray(r.recipients) ? r.recipients : typeof r.recipients === "string" ? r.recipients.split(/[,;\s]+/) : [];
  const recipients: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") return { ok: false, error: "Addresses are written as text." };
    const email = item.trim().toLowerCase();
    if (!email) continue;
    if (!EMAIL.test(email) || email.length > 254) return { ok: false, error: `"${item.trim().slice(0, 60)}" is not an email address.` };
    if (!recipients.includes(email)) recipients.push(email);
  }
  if (recipients.length > MAX_REPORT_RECIPIENTS) return { ok: false, error: `At most ${MAX_REPORT_RECIPIENTS} addresses.` };
  const frequency = r.frequency as ReportFrequency;
  if (frequency !== "off" && recipients.length === 0) return { ok: false, error: "Add at least one address to send the report to." };
  return { ok: true, value: { frequency, recipients } };
}

/** The business's own date, hour and weekday at a moment. */
function localParts(at: Date, timezone: string): { date: string; hour: number; weekday: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")), weekday: get("weekday") };
}

/**
 * Whether a report should go out now: from 8:00 to before 20:00 business time,
 * not yet sent that business day, and — weekly — only on a Monday. Checked
 * every hour, so a missed hour (a restart) still sends that day, once.
 */
export function reportDue(schedule: { frequency: ReportFrequency; lastSentAt: string | null }, now: Date, timezone: string): boolean {
  if (schedule.frequency === "off") return false;
  const here = localParts(now, timezone);
  if (here.hour < REPORT_FROM_HOUR || here.hour >= REPORT_UNTIL_HOUR) return false;
  if (schedule.frequency === "weekly" && here.weekday !== "Mon") return false;
  if (schedule.lastSentAt && localParts(new Date(schedule.lastSentAt), timezone).date === here.date) return false;
  return true;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The report as an email: a subject, a plain-text body and REM-styled HTML (navy head, status rows with AED). */
export function renderLeadReportEmail(
  report: LeadReport,
  ctx: { business: string; periodLabel: string; leadsUrl: string; slug?: string }
): { subject: string; text: string; html: string } {
  const shown = report.byStatus.filter((s) => s.leads > 0);
  const totalLeads = report.byStatus.reduce((n, s) => n + s.leads, 0);
  const totalAed = report.byStatus.reduce((n, s) => n + s.amountAed, 0);
  const newLeads = report.days.reduce((n, d) => n + d.newLeads, 0);
  const closed = report.days.reduce((n, d) => n + d.closed, 0);
  // The business's own words: real estate has its own funnel (26 Dec 2026).
  const list = statusesFor(ctx.slug);
  const label = (key: string) => leadStatus(key, list).label;
  const colour = (key: string) => leadStatus(key, list).colour;
  const subject = `${ctx.business} leads report — ${ctx.periodLabel}`;
  const headline = `${plural(newLeads, "new lead", "new leads")}, ${plural(closed, "sale closed", "sales closed")}`;

  const text = [
    subject,
    "",
    `${headline} (${ctx.periodLabel}).`,
    `All leads: ${totalLeads}${totalAed ? ` (${shortAed(totalAed)} AED)` : ""}`,
    "",
    ...shown.map((s) => `${label(s.status)}: ${s.leads}${s.amountAed ? ` (${shortAed(s.amountAed)} AED)` : ""}`),
    ...(report.agents.length
      ? ["", "By agent:", ...report.agents.map((a) => `${a.name}: received ${a.received}, passed on ${a.passedOn}, closed ${a.closed}`)]
      : []),
    "",
    `Open the leads: ${ctx.leadsUrl}`,
  ].join("\n");

  const cell = "padding:10px 12px;border-bottom:1px solid #E5E7EB;font-size:14px;color:#0F172A";
  const rows = shown
    .map(
      (s) =>
        `<tr><td style="${cell}"><span style="display:inline-block;width:10px;height:10px;border-radius:5px;background:${colour(s.status)};margin-right:8px"></span>${esc(label(s.status))}</td>` +
        `<td style="${cell};text-align:right;font-weight:700">${s.leads}</td>` +
        `<td style="${cell};text-align:right;color:#475569">${s.amountAed ? `${shortAed(s.amountAed)} AED` : "—"}</td></tr>`
    )
    .join("");
  const agentRows = report.agents
    .map(
      (a) =>
        `<tr><td style="${cell}">${esc(a.name)}</td><td style="${cell};text-align:right">${a.received}</td>` +
        `<td style="${cell};text-align:right">${a.passedOn}</td><td style="${cell};text-align:right">${a.closed}</td></tr>`
    )
    .join("");
  const th = "padding:8px 12px;font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:#64748B;text-align:right";
  const tile = (title: string, value: string) =>
    `<td style="padding:14px 16px;background:#F4F7FB;border:1px solid #E5E7EB;border-radius:12px;width:33%"><div style="font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:#64748B;font-weight:700">${title}</div><div style="font-size:22px;font-weight:800;color:#052844;margin-top:4px">${value}</div></td>`;

  const html = `<!doctype html><html><body style="margin:0;background:#F4F7FB;font-family:Inter,Segoe UI,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F7FB;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #E5E7EB">
<tr><td style="background:#052844;padding:22px 24px;color:#fff"><div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#C9A96E;font-weight:700">Leads report · ${esc(ctx.periodLabel)}</div><div style="font-size:22px;font-weight:800;margin-top:6px">${esc(ctx.business)}</div></td></tr>
<tr><td style="padding:20px 24px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="8"><tr>${tile("New leads", String(newLeads))}${tile("Sales closed", String(closed))}${tile("All leads", `${totalLeads}${totalAed ? `<div style="font-size:13px;font-weight:700;color:#0A66C2">${shortAed(totalAed)} AED</div>` : ""}`)}</tr></table></td></tr>
<tr><td style="padding:12px 24px"><div style="font-size:15px;font-weight:800;color:#0F172A;margin-bottom:6px">By status</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><th style="${th};text-align:left">Status</th><th style="${th}">Leads</th><th style="${th}">AED</th></tr>${rows || `<tr><td style="${cell}" colspan="3">No leads yet.</td></tr>`}</table></td></tr>
${agentRows ? `<tr><td style="padding:12px 24px"><div style="font-size:15px;font-weight:800;color:#0F172A;margin-bottom:6px">By agent</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><th style="${th};text-align:left">Agent</th><th style="${th}">Received</th><th style="${th}">Passed on</th><th style="${th}">Closed</th></tr>${agentRows}</table></td></tr>` : ""}
<tr><td style="padding:16px 24px 26px"><a href="${esc(ctx.leadsUrl)}" style="display:inline-block;background:#0A66C2;color:#fff;text-decoration:none;font-weight:700;padding:11px 18px;border-radius:10px">Open the leads</a></td></tr>
</table></td></tr></table></body></html>`;

  return { subject, text, html };
}
