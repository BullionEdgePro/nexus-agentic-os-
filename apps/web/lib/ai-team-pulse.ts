import type { AiTeam, AiTeamAgent } from "@nexus/shared";

/**
 * What the AI team's tab in the header shows (24 Dec 2026): one business's
 * agents, and which of them worked in the last 24 hours. Taken from the same
 * answer the AI team page draws, so the two cannot disagree, and kept for this
 * visit so every page does not ask again.
 */
export type PulseAgent = Pick<AiTeamAgent, "state" | "kind" | "recent">;
export type AiTeamPulse = {
  slug: string;
  /** Every agent the business has, in the page's order. */
  agents: PulseAgent[];
  /** The page's own headline, for whoever points at the tab. */
  headline: string;
  readAt: number;
};

export const PULSE_KEY = "nexus.aiTeamPulse";
/** Told to the tab whenever a business's figure changes; `detail` is the business. */
export const PULSE_EVENT = "nexus:ai-team-pulse";
/** A figure older than this is asked for again. */
export const PULSE_FRESH_MS = 5 * 60_000;

export function pulseOf(team: Pick<AiTeam, "slug" | "headline" | "agents">, readAt: number): AiTeamPulse {
  const agents = team.agents.map(({ state, kind, recent }) => ({ state, kind, recent }));
  return { slug: team.slug, headline: team.headline, readAt, agents };
}

/** The tab's few words. An agent that needs fixing comes first: "4 working" beside it would hide it. */
export function pulseWords(p: AiTeamPulse): { tone: "good" | "quiet" | "bad"; text: string } {
  const many = (state: PulseAgent["state"]) => p.agents.filter((a) => a.state === state).length;
  const [working, trouble] = [many("working"), many("trouble")];
  if (trouble) return { tone: "bad", text: `${trouble} ${trouble === 1 ? "needs" : "need"} fixing` };
  return { tone: working ? "good" : "quiet", text: `${working} working` };
}

const isPulse = (p: unknown): p is AiTeamPulse => {
  const v = p as AiTeamPulse | null;
  return (
    typeof v?.slug === "string" &&
    typeof v.headline === "string" &&
    Number.isFinite(v.readAt) &&
    Array.isArray(v.agents) &&
    v.agents.every((a) => typeof a?.state === "string")
  );
};

/** The kept figures by business, read defensively: storage may hold anything. */
export function readPulses(raw: string | null): Record<string, AiTeamPulse> {
  try {
    const kept: unknown = JSON.parse(raw || "{}");
    if (typeof kept !== "object" || kept === null || Array.isArray(kept)) return {};
    return Object.fromEntries(Object.entries(kept).filter((entry): entry is [string, AiTeamPulse] => isPulse(entry[1])));
  } catch {
    return {};
  }
}

function change(slug: string, pulse: AiTeamPulse | null): void {
  try {
    const kept = readPulses(window.sessionStorage.getItem(PULSE_KEY));
    if (pulse) kept[slug] = pulse;
    else delete kept[slug];
    window.sessionStorage.setItem(PULSE_KEY, JSON.stringify(kept));
  } catch {
    /* blocked storage: the tab shows its name alone */
  }
  window.dispatchEvent(new CustomEvent(PULSE_EVENT, { detail: slug }));
}

/** Keep a business's newest figure, and tell the tab. */
export const keepPulse = (pulse: AiTeamPulse): void => change(pulse.slug, pulse);
/** Forget one that could not be read again. */
export const dropPulse = (slug: string): void => change(slug, null);

export function storedPulse(slug: string): AiTeamPulse | null {
  try {
    return readPulses(window.sessionStorage.getItem(PULSE_KEY))[slug] ?? null;
  } catch {
    return null;
  }
}
