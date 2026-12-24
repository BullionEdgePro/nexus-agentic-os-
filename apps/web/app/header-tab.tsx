"use client";

import { useEffect, useRef, useState } from "react";

/**
 * What the admin's header tabs share (24 Dec 2026), the AI team's and Staff
 * activity's: on its own page a tab grows out of the dark room under it.
 * Styles: ai-team-tab.css.
 */
export type NeckSize = { width: number; drop: number };

/** Whether the tab can grow out of the room: near enough, and nothing between them, like the offer to install Nexus. */
export const neckFits = (drop: number): boolean => drop >= 24 && drop <= 90;

export function useNeck(here: boolean) {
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
export function Neck({ width: w, drop }: NeckSize) {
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
