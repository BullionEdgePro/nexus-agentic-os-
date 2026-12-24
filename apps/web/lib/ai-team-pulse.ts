import type { AiTeam, AiTeamAgent } from "@nexus/shared";
import { keptFigures } from "./kept-figures";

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

const kept = keptFigures(PULSE_KEY, PULSE_EVENT, isPulse);
export const readPulses = kept.read;
/** Keep a business's newest figure, and tell the tab. */
export const keepPulse = (pulse: AiTeamPulse): void => kept.keep(pulse.slug, pulse);
/** Forget one that could not be read again. */
export const dropPulse = kept.drop;
export const storedPulse = kept.stored;
