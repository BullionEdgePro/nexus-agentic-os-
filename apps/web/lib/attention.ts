import type { AttentionItem } from "@nexus/shared";
import { bayutRefusalLine } from "@/lib/workflow/bayut-refusal";

/**
 * NEEDS ATTENTION FOR STAFF (7 Dec 2026, piece 2): the button and the line on
 * each item of a staff member's own list.
 *
 * Clocks and dates are Dubai's, where SFS works, whatever the browser's clock
 * says. "Late" is red on the page: a day or more waiting, an overdue
 * follow-up, a refusal, a permit that has ended.
 */

const LATE_AFTER_HOURS = 24;

const CLOCK = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Dubai",
});
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dubai" });
const DUBAI_DATE = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Asia/Dubai",
});

export function attentionAction(item: AttentionItem, business?: string): { label: string; href: string } {
  const chat = (id: string) => `/inbox?conversation=${encodeURIComponent(id)}`;
  // The person opens in the business the list is for, not the page's default (audit 19 Dec 2026).
  const inBusiness = business ? `&business=${encodeURIComponent(business)}` : "";
  const person = (id: string) => ({ label: "Open person", href: `/deck/customers?contact=${encodeURIComponent(id)}${inBusiness}` });
  switch (item.kind) {
    case "new_customer":
    case "waiting":
      // No chat: it belongs to nobody yet, which only the admin can open.
      return item.conversationId
        ? { label: "Reply", href: chat(item.conversationId) }
        : person(item.contactId ?? item.id);
    case "follow_up":
      return { label: "Open follow-up", href: "/deck/tasks" };
    case "viewing":
      return { label: "Open booking", href: "/deck/bookings" };
    case "unit":
      return { label: "Open unit", href: `/deck/workflow?card=${encodeURIComponent(item.id)}` };
    case "tagged":
      return item.isClient && item.conversationId
        ? { label: "Open chat", href: chat(item.conversationId) }
        : person(item.id);
  }
}

/** Under an hour in minutes, under a day in hours, else whole days. */
function duration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** Whole Dubai calendar days from `now` to `at` (0 today, 1 tomorrow). */
function dubaiDaysAhead(at: Date, now: Date): number {
  const day = (d: Date) => Date.parse(`${DUBAI_DATE.format(d)}T00:00:00Z`);
  return Math.round((day(at) - day(now)) / 86_400_000);
}

export function attentionLine(item: AttentionItem, now: Date = new Date()): { text: string; late: boolean } {
  const at = new Date(item.at);
  const ago = now.getTime() - at.getTime();
  const lateByWait = ago >= LATE_AFTER_HOURS * 3_600_000;

  const unassigned = item.conversationId ? "" : " · not assigned to you yet";

  switch (item.kind) {
    case "new_customer":
      return { text: `New customer · waiting ${duration(ago)}${unassigned}`, late: lateByWait };
    case "waiting":
      return { text: `Waiting on you · ${duration(ago)}${unassigned}`, late: lateByWait };
    case "follow_up":
      return ago > 0
        ? { text: `Follow-up overdue ${duration(ago)}`, late: true }
        : { text: `Follow-up due ${CLOCK.format(at)}`, late: false };
    case "viewing": {
      const ahead = dubaiDaysAhead(at, now);
      const when = ahead <= 0 ? "today" : ahead === 1 ? "tomorrow" : DAY.format(at);
      return { text: `Viewing ${when} ${CLOCK.format(at)}`, late: false };
    }
    case "unit":
      if (item.problem === "permit") {
        const ended = dubaiDaysAhead(at, now) < 0;
        return { text: `Permit ${ended ? "ended" : "ends"} ${DAY.format(at)}`, late: ended };
      }
      if (item.problem === "duplicate") {
        return {
          text: `Same DLD permit as "${item.reason ?? "another listing"}" on Bayut. Bayut keeps one listing per permit and switches the other off: take one of them off Bayut.`,
          late: true,
        };
      }
      return { text: `Bayut refused it: ${bayutRefusalLine(item.reason)}`, late: true };
    case "tagged":
      return { text: `Tagged ${item.reason ?? ""}`.trim(), late: false };
  }
}

/**
 * The two snooze times on a waiting chat: in an hour, and tomorrow 9:00 in
 * Dubai (UTC+4, no daylight saving). Both are always more than the server's
 * 5-minute minimum ahead (snoozeWindowError).
 */
export function staffSnoozeTimes(now: Date = new Date()): { label: string; until: Date }[] {
  const today = DUBAI_DATE.format(now); // yyyy-mm-dd, Dubai's
  const nineTomorrow = new Date(Date.parse(`${today}T09:00:00+04:00`) + 86_400_000);
  return [
    { label: "1 hour", until: new Date(now.getTime() + 3_600_000) },
    { label: "Tomorrow 9:00", until: nineTomorrow },
  ];
}

/** Sent by the page after each load, so the sidebar count matches it at once. */
export const ATTENTION_EVENT = "nexus:attention-total";
