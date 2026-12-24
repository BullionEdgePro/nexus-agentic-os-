import type { AiAgentCrew, AiAgentState, AiTeamAgent } from "@nexus/shared";

/** The AI team page's own words and numbers. What each agent did is said by the server (@nexus/shared ai-team.ts). */

export const STATE: Record<AiAgentState, string> = {
  working: "Working",
  ready: "Ready",
  waiting: "Waiting",
  off: "Switched off",
  trouble: "Needs fixing",
};

export const CREW_LINE: Record<AiAgentCrew, string> = {
  customers: "They answer, check every answer, and remember the person.",
  work: "They sort what comes in and move it on.",
  watch: "They look around the clock and say when something needs a person.",
  staff: "They start when somebody asks, and never send anything themselves.",
};

export const count = (n: number) => n.toLocaleString("en-US");

/**
 * How many it does every day, when it is the same every day; else null. Today
 * may still be to come, so a day without its run yet does not break the habit.
 */
export function everyDay(days: number[] | null): number | null {
  if (!days || days.length < 2) return null;
  const [first, today] = [days[0]!, days[days.length - 1]!];
  return first > 0 && days.slice(0, -1).every((n) => n === first) && (today === first || today === 0) ? first : null;
}

/** "checks in 30 days", said beside the figure itself. */
export function workLine(a: Pick<AiTeamAgent, "recent" | "unit" | "days">): string {
  if (a.recent === null) return "Counting begins with this page";
  const daily = everyDay(a.days);
  return `${a.recent === 1 ? a.unit[0] : a.unit[1]} in 30 days${daily ? `, ${count(daily)} every day` : ""}`;
}

/** What a light, a name or a card says to somebody who cannot see it. */
export function spoken(a: Pick<AiTeamAgent, "name" | "state" | "recent" | "unit" | "days">): string {
  return `${a.name}. ${STATE[a.state]}. ${a.recent === null ? "" : `${count(a.recent)} `}${workLine(a)}.`;
}

/** "9 min ago", measured from when the figures were read, so they stay true to each other. */
export function ago(iso: string, at: string): string {
  const minutes = Math.max(0, Math.round((Date.parse(at) - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  return `${Math.round(minutes / 1440)} days ago`;
}

const dubai = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "Asia/Dubai" });
const TIME = dubai({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DAY = dubai({ day: "numeric", month: "short" });

/** "Live, updated 17:20" while the figures are fresh; else the day and time they are from. */
export function freshness(at: string, now: number): { live: boolean; text: string } {
  const read = new Date(at);
  if (now - read.getTime() < 5 * 60_000) return { live: true, text: `Live, updated ${TIME.format(read)}` };
  return { live: false, text: `Figures from ${DAY.format(read)}, ${TIME.format(read)}` };
}

/** The day of bar `i` of `total`, the last being the day the figures were read. */
export function barDay(at: string, i: number, total: number): string {
  return DAY.format(new Date(Date.parse(at) - (total - 1 - i) * 24 * 3600e3));
}
