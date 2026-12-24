"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AiAgentKey, AiTeam, BusinessSlug } from "@nexus/shared";
import { LoadFailed, PageLoading } from "@/app/kit/load-states";
import { PageHead } from "@/app/kit/page-head";
import { keepPulse, pulseOf } from "@/lib/ai-team-pulse";
import { getAiTeam, readableError } from "@/lib/api";
import { BusinessTabs, usePageBusiness } from "@/lib/business-tabs";
import { setFocusBusiness } from "@/lib/focus-business";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { AdminOnly } from "./admin-only";
import { BusinessLogo } from "../../dashboard/business-brand";
import { AgentPanel } from "./agent-panel";
import { TeamView } from "./team-view";
import { freshness } from "./words";
import { worldStyle } from "./worlds";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../../kit/load-states.css";
import "./ai-team.css";

/**
 * The AI team (24 Dec 2026): one page for each business, showing every AI agent
 * and automatic worker it has and the work each really did. The owner: "make
 * sure the page for ai system is separated for each of the business ... showing
 * each ai agentic agent showing their own work ... in a futuristic one".
 *
 * WHO SEES IT. An admin account, which picks the business; the server refuses
 * everybody else (apps/api/src/routes/ai-team.ts). Its door is the tab in the
 * header (app/ai-team-tab.tsx), which says the figure read here.
 *
 * EVERY FIGURE IS WORK THAT HAPPENED, read from the business's own records. The
 * picture and the cards are drawn from the same answer, once a minute while
 * somebody is looking, and the page always says when it was read.
 * Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md
 */
const EVERY = 60_000;
const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export default function AiTeamPage() {
  const { business, ready, isOperator, setBusiness } = usePageBusiness(TENANTS[0].slug);
  const [team, setTeam] = useState<AiTeam | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<AiAgentKey | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** The business last asked for: an answer for any other is late, and dropped. */
  const asked = useRef<string | null>(null);
  const switcher = useRef<HTMLElement | null>(null);

  // On a phone the switch runs off the side: bring the open business into view.
  const drawn = team !== null;
  useEffect(() => {
    switcher.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [business, drawn]);

  const load = useCallback(async (slug: BusinessSlug) => {
    asked.current = slug;
    try {
      const { team: next } = await getAiTeam(slug);
      if (asked.current !== slug) return;
      setTeam(next);
      setError("");
      keepPulse(pulseOf(next, Date.now()));
    } catch (err) {
      if (asked.current !== slug) return;
      setError(readableError(err));
    }
    setNow(Date.now());
  }, []);

  useEffect(() => {
    if (!ready || !isOperator) return;
    setTeam(null);
    setError("");
    setOpen(null);
    void load(business);
    const look = () => {
      setNow(Date.now());
      if (document.visibilityState === "visible") void load(business);
    };
    const timer = window.setInterval(look, EVERY);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [ready, isOperator, business, load]);

  /** The owner's switch: the side menu and the address follow, so a reload opens the same business. */
  function pick(slug: BusinessSlug) {
    const url = new URL(window.location.href);
    url.searchParams.set("business", slug);
    window.history.replaceState(null, "", url);
    setBusiness(slug);
    setFocusBusiness(slug);
  }

  // Never one business's team under another's name.
  const shown = isOperator && team?.slug === business ? team : null;
  const stamp = shown ? freshness(shown.at, now) : null;

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="ait" style={worldStyle(business)}>
        <PageHead
          title={ready ? `${nameOf(business)} AI team` : "AI team"}
          about="Every AI agent and automatic worker this business has, and the work each one really did. In the picture each stands on its own light: the taller the light, the more work in 30 days. No light means no work yet, and its card says why. Press any of them to see what it does, what it never does, and its latest work."
        >
          {stamp ? (
            <span className="ait-stamp" data-live={stamp.live || undefined}>
              {stamp.text}
            </span>
          ) : null}
        </PageHead>
        {isOperator ? (
          <nav className="ait-switch" aria-label="AI team of" ref={switcher}>
            <BusinessTabs value={business} includeAll={false} onChange={(slug) => slug && pick(slug)} logo={(slug) => <BusinessLogo slug={slug} size={24} />} />
          </nav>
        ) : null}
        {isOperator && error ? <LoadFailed reason={error} onRetry={() => void load(business)} /> : null}
        {shown ? <TeamView team={shown} onOpen={setOpen} /> : ready && !isOperator ? <AdminOnly /> : error ? null : <PageLoading rows={4} />}
      </div>
      <AgentPanel
        agent={shown?.agents.find((a) => a.key === open) ?? null}
        slug={business}
        business={nameOf(business)}
        at={shown?.at ?? ""}
        onClose={() => setOpen(null)}
      />
    </div>
  );
}
