"use client";

import { useEffect, useRef, useState, type Ref } from "react";
import { usePathname } from "next/navigation";
import type { BusinessSlug } from "@nexus/shared";
import { dropPulse, keepPulse, pulseOf, pulseWords, PULSE_EVENT, PULSE_FRESH_MS, storedPulse, type AiTeamPulse, type PulseAgent } from "@/lib/ai-team-pulse";
import { getAiTeam, viewingAs } from "@/lib/api";
import { focusHref, useFocusBusiness } from "@/lib/focus-business";
import { TENANTS } from "@/lib/tenants";
import { riseOf } from "./deck/ai-team/stage-layout";
import { worldStyle } from "./deck/ai-team/worlds";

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

// ---------------------------------------------------------------- on its own page

type NeckSize = { width: number; drop: number };

/** Whether the tab can grow out of the room: near enough, and nothing between them, like the offer to install Nexus. */
export const neckFits = (drop: number): boolean => drop >= 24 && drop <= 90;

function useNeck(here: boolean) {
  const tab = useRef<HTMLAnchorElement>(null);
  const [neck, setNeck] = useState<NeckSize | null>(null);
  useEffect(() => {
    if (!here) return;
    const measure = () => {
      const [me, room] = [tab.current, document.querySelector(".ait")].map((el) => el?.getBoundingClientRect());
      const drop = me && room ? room.top - me.bottom : 0;
      const next = me && neckFits(drop) ? { width: me.width, drop } : null;
      setNeck((was) => (was?.width === next?.width && was?.drop === next?.drop ? was : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(document.body);
    if (tab.current) watch.observe(tab.current);
    return () => watch.disconnect();
  }, [here]);
  return { tab, neck };
}

/** How round the corner into the room is, how far its light runs along the room's edge, and half the tab's height, where it starts. */
const [ROUND, RUN, HALF] = [28, 170, 20];

/** The room's own dark reaching up to the tab, edged in its light, and the tab shining down it. */
function Neck({ width: w, drop }: NeckSize) {
  const h = drop + HALF;
  const side = `V${h - ROUND}A${ROUND} ${ROUND} 0 0 1`;
  const edge = `M0 0${side} ${-ROUND} ${h}H${-RUN}`;
  return (
    <svg className="aitab-neck" viewBox={`${-RUN} 0 ${w + 2 * RUN} ${h}`} width={w + 2 * RUN} height={h} aria-hidden="true">
      <defs>
        <linearGradient id="aitab-dark" className="dark" x1="0" y1="0" x2="0" y2="1">
          <stop offset=".3" />
          <stop offset="1" />
        </linearGradient>
        <linearGradient id="aitab-shine" className="fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" />
          <stop offset="1" />
        </linearGradient>
        <linearGradient id="aitab-line" className="fade" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={-RUN} y2="0">
          <stop offset="0" />
          <stop offset="1" />
        </linearGradient>
      </defs>
      <path fill="url(#aitab-dark)" d={`M0 0${side} ${-ROUND} ${h}v1H${w + ROUND}v-1A${ROUND} ${ROUND} 0 0 1 ${w} ${h - ROUND}V0Z`} />
      <path className="shine" fill="url(#aitab-shine)" d={`M${w * 0.3} 12H${w * 0.7}L${w * 0.98} ${h + 64}H${w * 0.02}Z`} />
      {["", `translate(${w} 0) scale(-1 1)`].map((flip) => (
        <g key={flip} transform={flip || undefined}>
          <path className="line" stroke="url(#aitab-line)" d={edge} />
          <path className="run" pathLength="100" d={edge} />
        </g>
      ))}
    </svg>
  );
}
