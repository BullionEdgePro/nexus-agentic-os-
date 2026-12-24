import { getAiDeskMode, getPool, morningBrief, reportSchedule, withTenant, type MorningBrief } from "@nexus/db";
import { STUCK_DAYS } from "@nexus/shared";
import { logger } from "../lib/logger.js";
import { OWN_REPORT, resolveCampaignMailbox, sendFromMailbox } from "./campaign-mailbox.js";

/**
 * The AI desk manager's morning brief (23 Dec 2026), the JurisPrime family
 * only: yesterday in figures and what waits for a person, emailed to the
 * business's lead-report addresses from the business mailbox. Sent only while
 * the manager is on (watch or act).
 *
 * The subject names no client. Client names appear only in the "needs a
 * person" list, which staff read.
 */

const LISTED = 10;

export type BriefSent = { sentTo: string[]; error: string | null };

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** An ad's name, a client's name and a reason are other people's words: one line each. */
const line = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 300);
const longDay = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

export function renderMorningBrief(
  business: string,
  b: MorningBrief,
  watching: boolean
): { subject: string; text: string; html: string } {
  const sources = b.leadsBySource.map((s) => `${s.source} ${s.count}`).join(", ");
  const w = b.would;
  const would = Object.values(w).some((n) => n > 0)
    ? `In watch mode the AI would have: moved ${count(w.moved, "file")}, closed ${w.closed}, sent ${count(w.messages, "message")}, found ${count(w.conflicts, "conflict")}, passed ${w.handOffs} to a person.`
    : null;
  const facts = [
    `New leads: ${b.newLeads}${sources ? ` (${sources})` : ""}`,
    `The AI moved ${count(b.moved, "file")} and closed ${b.closed}`,
    `Conflicts found: ${b.conflicts}`,
    `Messages the AI sent: ${b.aiMessages}`,
    `Stuck files (${STUCK_DAYS} days or more on one step): ${b.stuck}`,
    `Unpaid quotes: ${b.unpaidQuotes.count}, AED ${b.unpaidQuotes.aed.toLocaleString("en-US")}`,
    ...(b.bestAd ? [`Best ad: ${line(b.bestAd.name)} (${count(b.bestAd.paidClients, "paying client")})`] : []),
    ...(would ? [would] : []),
  ];
  const intro = `Yesterday, ${longDay(b.date)}, at ${business}.`;
  const note = watching ? "The AI is in watch mode: it changes nothing and sends nothing." : null;
  const waiting = b.waiting.slice(0, LISTED).map((n) => `${line(n.clientName ?? "A client")}: ${line(n.reason)}`);
  if (b.needsPerson > LISTED) waiting.push(`and ${b.needsPerson - LISTED} more on the dashboard`);
  const heading = `Needs a person: ${b.needsPerson}`;

  const text = [intro, ...(note ? [note] : []), "", ...facts, "", heading, ...waiting.map((w) => `- ${w}`)].join("\n");
  const list = (items: string[]) => (items.length ? `<ul>${items.map((i) => `<li>${escape(i)}</li>`).join("")}</ul>` : "");
  const html = [
    `<p>${escape(intro)}</p>`,
    note ? `<p>${escape(note)}</p>` : "",
    list(facts),
    `<p><strong>${escape(heading)}</strong></p>`,
    list(waiting),
  ].join("");
  return { subject: `${business}: morning brief for ${longDay(b.date)}`, text, html };
}

/**
 * One business's brief. Never throws: nothing to send (off, outside the family,
 * no addresses) is no error; no mailbox or a failed send is logged and returned.
 */
export async function sendMorningBrief(organizationId: string, now: Date = new Date()): Promise<BriefSent> {
  const sentTo: string[] = [];
  const failed = (error: string): BriefSent => {
    logger.warn({ organizationId, error }, "AI desk manager: the morning brief was not sent");
    return { sentTo, error };
  };
  try {
    const mode = await getAiDeskMode(organizationId);
    if (mode === "off") return { sentTo, error: null };
    const { recipients } = await reportSchedule(organizationId);
    if (recipients.length === 0) {
      logger.info({ organizationId }, "AI desk manager: no addresses for the morning brief");
      return { sentTo, error: null };
    }
    const mailbox = await resolveCampaignMailbox(organizationId, null);
    if ("error" in mailbox) return failed(mailbox.error);
    const brief = await morningBrief(organizationId, now);
    if (!brief) return { sentTo, error: null };
    const business = await withTenant(organizationId, async () => {
      const { rows } = await getPool().query<{ name: string }>(`select name from organizations where id = $1`, [organizationId]);
      return rows[0]?.name ?? "Juris Prime";
    });
    const mail = renderMorningBrief(business, brief, mode === "watch");
    const failures: string[] = [];
    for (const to of recipients) {
      try {
        await sendFromMailbox(organizationId, mailbox, { to, ...mail, headers: OWN_REPORT });
        sentTo.push(to);
      } catch (err) {
        failures.push(`${to}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 200));
      }
    }
    return failures.length ? failed(`Not sent to ${failures.join("; ")}`) : { sentTo, error: null };
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err));
  }
}
