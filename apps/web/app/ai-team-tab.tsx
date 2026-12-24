"use client";

import { useEffect, useState, type Ref } from "react";
import { usePathname } from "next/navigation";
import type { BusinessSlug } from "@nexus/shared";
import { dropPulse, keepPulse, pulseOf, pulseWords, PULSE_EVENT, PULSE_FRESH_MS, storedPulse, type AiTeamPulse, type PulseAgent } from "@/lib/ai-team-pulse";
import { getAiTeam, viewingAs } from "@/lib/api";
import { focusHref, useFocusBusiness } from "@/lib/focus-business";
import { TENANTS } from "@/lib/tenants";
import { riseOf } from "./deck/ai-team/stage-layout";
import { worldStyle } from "./deck/ai-team/worlds";
import { Neck, useNeck, type NeckSize } from "./header-tab";

/**
 * The AI team's tab (24 Dec 2026). The owner: "put ai team tab on the header not
 * in the side bar be creative and it only show for admin account".
 *
 * A small window into the room it opens: the picked business's own dark and its
 * own light, one light on the floor for each of its agents, and how many worked
 * in the last 24 hours. On the page itself the tab grows out of the room.
 *
 * It lives in the admin's header, which staff do not have, and steps aside in
 * "View as staff": staff have no such page. Styles: ai-team-tab.css, loaded by
 * the frame (console-shell.tsx).
 * Spec: docs/superpowers/specs/2026-12-24-ai-team-page-design.md
 */
const HREF = "/deck/ai-team";

export function AiTeamTab() {
  const here = (usePathname() ?? "").startsWith(HREF);
  // Not known until the browser is asked: then the business viewed as, or null.
  const [preview, setPreview] = useState<string | null | undefined>(undefined);
  useEffect(() => setPreview(viewingAs()), []);
  const picked = useFocusBusiness(preview === null);
  // The page opened with no business picked shows one all the same, and says which.
  const [shown, setShown] = useState<string | null>(null);
  const slug = picked ?? (here ? shown : null);
  const [pulse, setPulse] = useState<AiTeamPulse | null>(null);
  const { tab, neck } = useNeck(here);

  useEffect(() => {
    const read = () => setPulse(slug ? storedPulse(slug) : null);
    const heard = (event: Event) => {
      if (here) setShown((event as CustomEvent<string>).detail);
      read();
    };
    read();
    window.addEventListener(PULSE_EVENT, heard);
    return () => window.removeEventListener(PULSE_EVENT, heard);
  }, [slug, here]);

  // The page reads its figures every minute and hands them over; anywhere else
  // the tab asks for itself, every five.
  useEffect(() => {
    if (!slug || here || preview !== null) return;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      const have = storedPulse(slug);
      if (have && Date.now() - have.readAt < PULSE_FRESH_MS) return;
      getAiTeam(slug as BusinessSlug)
        .then(({ team }) => keepPulse(pulseOf(team, Date.now())))
        .catch(() => dropPulse(slug));
    };
    ask();
    const timer = window.setInterval(ask, 60_000);
    document.addEventListener("visibilitychange", ask);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [slug, here, preview]);

  if (preview) return null;
  return <AiTeamTabView slug={slug} pulse={pulse} here={here} neck={neck} tab={tab} />;
}

type TabProps = { slug: string | null; pulse: AiTeamPulse | null; here: boolean; neck?: NeckSize | null; tab?: Ref<HTMLAnchorElement> };

export function AiTeamTabView({ slug, pulse, here, neck, tab }: TabProps) {
  const words = pulse ? pulseWords(pulse) : null;
  const name = TENANTS.find((t) => t.slug === slug)?.name;
  return (
    <a
      ref={tab}
      className="aitab"
      href={focusHref(HREF, slug)}
      aria-current={here ? "page" : undefined}
      title={pulse && name ? `${name}: ${pulse.headline}` : "Every AI agent and the work it did"}
      style={slug ? worldStyle(slug) : undefined}
    >
      {here && neck ? <Neck {...neck} /> : null}
      <span className="aitab-edge" aria-hidden="true" />
      <Stage agents={pulse?.agents ?? []} />
      <span className="aitab-name">AI team</span>
      <span className="aitab-now" data-tone={words?.tone}>
        <span>{words?.text}</span>
      </span>
    </a>
  );
}

// ---------------------------------------------------------------- the stage in small

const FLOOR = { x: 24, y: 27.5, rx: 21, ry: 6.6 };
const f = (n: number) => n.toFixed(1);

/** The page's stage in small: an agent is a point on the floor, and one that worked a light, taller for more work. */
function Stage({ agents }: { agents: PulseAgent[] }) {
  const most = Math.max(0, ...agents.map((a) => a.recent ?? 0));
  const lights = agents
    .map((agent, i) => {
      // Clockwise in the page's order, turned so that the agents that keep watch, who work every day, stand in front.
      const a = (1.31 - (i + 0.5) / agents.length) * 2 * Math.PI;
      return { agent, x: FLOOR.x + FLOOR.rx * Math.cos(a), y: FLOOR.y - FLOOR.ry * Math.sin(a), tall: 6 + riseOf(agent.recent, most, 10) };
    })
    .sort((p, q) => p.y - q.y);
  const draw = ({ agent, x, y, tall }: (typeof lights)[number]) => (
    <g key={x} className={`aitab-light ${agent.kind}${agent.state === "trouble" ? " is-trouble" : ""}`}>
      {agent.state === "working" ? (
        <>
          <rect className="beam" x={f(x - 1)} y={f(y - tall)} width="2" height={f(tall)} fill={`url(#aitab-${agent.kind})`} />
          <ellipse className="foot" cx={f(x)} cy={f(y)} rx="1.7" ry="1" />
        </>
      ) : (
        <circle className="seat" cx={f(x)} cy={f(y)} r={agent.state === "trouble" ? 1.8 : 0.9} />
      )}
    </g>
  );
  return (
    <svg className="aitab-stage" viewBox="0 0 48 36" width="48" height="36" aria-hidden="true">
      <defs>
        {["ai", "auto"].map((kind) => (
          <linearGradient key={kind} id={`aitab-${kind}`} className={kind} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" />
            <stop offset=".3" />
            <stop offset="1" />
          </linearGradient>
        ))}
      </defs>
      <ellipse className="floor" cx={FLOOR.x} cy={FLOOR.y} rx={FLOOR.rx} ry={FLOOR.ry} />
      {lights.filter((l) => l.y < FLOOR.y).map(draw)}
      <path className="cone" d="M24 27.5L19.5 10.4H28.5Z" />
      <path className="star" d="M24 2.4l1.44 4.56 4.56 1.44-4.56 1.44L24 14.4l-1.44-4.56L18 8.4l4.56-1.44Z" />
      {lights.filter((l) => l.y >= FLOOR.y).map(draw)}
    </svg>
  );
}
