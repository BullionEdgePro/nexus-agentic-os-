"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { AI_CREWS, AI_TEAM_DAYS, type AiAgentKey, type AiTeam, type AiTeamAgent } from "@nexus/shared";
import { BRANDS } from "../../dashboard/business-brand";
import { AgentIcon, AgentStrokes, StateMark } from "./icons";
import { Backdrop, Floor, RING } from "./scenery";
import { BADGE, HEAD, layoutStage, ROW, TILT, type Stage as Layout, type StageNode } from "./stage-layout";
import { ago, count, spoken, STATE } from "./words";

/**
 * The stage (24 Dec 2026): the business's own logo in the middle of its own
 * floor, and round it one column of light for each AI agent, taller for more
 * work in 30 days. A light that worked in the last 24 hours sends a pulse to
 * the logo; one with nothing to show stands unlit. On a wide screen every agent
 * is also named beside the picture, with a line to its light; on a phone the
 * cards below name them. Either way the agent opens on a press.
 *
 * The drawing is hidden from screen readers: the names beside it, and the
 * cards, say all of it in words.
 */
export function Stage({ team, onOpen }: { team: AiTeam; onOpen: (key: AiAgentKey) => void }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.getBoundingClientRect().width));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={box} className="ait-stage-box">
      {width > 0 ? <StageView team={team} width={width} onOpen={onOpen} /> : null}
    </div>
  );
}

export function StageView({ team, width, onOpen }: { team: AiTeam; width: number; onOpen: (key: AiAgentKey) => void }) {
  const [on, setOn] = useState<AiAgentKey | null>(null);
  const s = layoutStage(team.agents, width);
  const who = new Map(team.agents.map((a) => [a.key, a]));
  const lights = (back: boolean) =>
    s.nodes
      .filter((n) => n.back === back)
      .map((n) => <Light key={n.key} node={n} agent={who.get(n.key)!} badge={s.badges} state={on === null ? "" : on === n.key ? "on" : "dim"} onHover={setOn} onOpen={onOpen} />);
  const floor = (2 * s.r) / RING;

  return (
    <>
      <div className="ait-stage" style={{ height: s.h }}>
        <div className="ait-glow" style={{ left: s.cx, top: s.cy - s.r * 0.3, width: s.r * 3, height: s.r * 1.9 }} />
        <div className="ait-backdrop" style={{ left: s.cx, top: s.cy - s.r * TILT * 0.66, width: s.r * 2.16 }}>
          <Backdrop slug={team.slug} />
        </div>
        <div className="ait-floor" style={{ left: s.cx, top: s.cy, width: floor, height: floor }}>
          <Floor slug={team.slug} />
        </div>
        <svg className="ait-lights" viewBox={`0 0 ${s.w} ${s.h}`} width={s.w} height={s.h} aria-hidden="true">
          <Beams />
          <Ring s={s} />
          {s.nodes.filter((n) => who.get(n.key)!.state === "working").map((n, i) => (
            <Flow key={n.key} s={s} node={n} order={i} auto={who.get(n.key)!.kind === "auto"} />
          ))}
          {lights(true)}
        </svg>
        <Core slug={team.slug} name={team.name} s={s} />
        <svg className="ait-lights" viewBox={`0 0 ${s.w} ${s.h}`} width={s.w} height={s.h} aria-hidden="true">
          {s.rows.map((row) => (
            <Leader key={row.key} s={s} row={row} on={on === row.key} />
          ))}
          {lights(false)}
        </svg>
        {s.heads.map((h) => (
          <p key={h.crew} className={`ait-crew-name ${h.side}`} style={{ top: h.y - HEAD / 2, width: s.side, height: HEAD }}>
            {AI_CREWS.find((c) => c.key === h.crew)!.name}
          </p>
        ))}
        {s.rows.map((row) => {
          const a = who.get(row.key)!;
          return (
            <button
              key={row.key}
              type="button"
              className={`ait-name ${row.side} k-${a.kind} is-${a.state}`}
              style={{ top: row.y - ROW / 2, width: s.side, height: ROW }}
              aria-label={spoken(a)}
              onPointerEnter={() => setOn(row.key)}
              onPointerLeave={() => setOn(null)}
              onFocus={() => setOn(row.key)}
              onBlur={() => setOn(null)}
              onClick={() => onOpen(row.key)}
            >
              <span className="ait-disc">
                <AgentIcon agent={row.key} size={17} />
              </span>
              <span className="ait-name-text">
                <strong>{a.name}</strong>
                <small>
                  <StateMark state={a.state} />
                  {STATE[a.state]}
                </small>
              </span>
              <span className="ait-name-n">{a.recent === null ? "" : count(a.recent)}</span>
            </button>
          );
        })}
      </div>
      <Caption agent={on === null ? null : who.get(on)!} at={team.at} />
    </>
  );
}

/** Under the picture: what the light being pointed at did last, else what the lights mean. */
export function Caption({ agent, at }: { agent: AiTeamAgent | null; at: string }) {
  if (agent) {
    const last = agent.latest[0];
    return (
      <p className={`ait-caption said k-${agent.kind}`}>
        <strong>{agent.name}</strong> <span>{last ? last.text : agent.why}</span> {last ? <time dateTime={last.at}>{ago(last.at, at)}</time> : null}
      </p>
    );
  }
  return (
    <ul className="ait-caption">
      <li className="k-ai">
        <i aria-hidden="true" />
        AI agent
      </li>
      <li className="k-auto">
        <i aria-hidden="true" />
        Automatic worker, no AI
      </li>
      <li className="tall">
        <i aria-hidden="true" />A taller light did more work in {AI_TEAM_DAYS} days
      </li>
      <li className="run">
        <i aria-hidden="true" />A line to the logo: it worked in the last 24 hours
      </li>
    </ul>
  );
}

/** The colours the lights fade through: the business's own, and ice for automatic workers. */
function Beams() {
  return (
    <defs>
      {[["ai", "var(--light)", "var(--hot)"], ["auto", "var(--ice)", "#fff"]].map(([kind, colour, hot]) => (
        <linearGradient key={kind} id={`ait-beam-${kind}`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" style={{ stopColor: hot, stopOpacity: 0.95 }} />
          <stop offset="0.18" style={{ stopColor: colour, stopOpacity: 0.75 }} />
          <stop offset="1" style={{ stopColor: colour, stopOpacity: 0.28 }} />
        </linearGradient>
      ))}
      {[["ai", "var(--light)"], ["auto", "var(--ice)"]].map(([kind, colour]) => (
        <radialGradient key={kind} id={`ait-pool-${kind}`}>
          <stop offset="0" style={{ stopColor: colour, stopOpacity: 0.75 }} />
          <stop offset="1" style={{ stopColor: colour, stopOpacity: 0 }} />
        </radialGradient>
      ))}
    </defs>
  );
}

/** The circle the agents stand on, brighter under each crew. */
function Ring({ s }: { s: Layout }) {
  const ry = s.r * TILT;
  const p = (a: number) => `${(s.cx + s.r * Math.cos((a * Math.PI) / 180)).toFixed(1)} ${(s.cy - ry * Math.sin((a * Math.PI) / 180)).toFixed(1)}`;
  return (
    <g className="ait-ring">
      <ellipse cx={s.cx} cy={s.cy} rx={s.r} ry={ry} />
      {[[115, 175], [185, 255], [5, 65], [285, 355]].map(([from, to]) => (
        <path key={from} d={`M${p(from!)}A${s.r} ${ry} 0 0 0 ${p(to!)}`} />
      ))}
    </g>
  );
}

/** Along the floor from an agent that worked today to the business: a pulse every few seconds. */
function Flow({ s, node, order, auto }: { s: Layout; node: StageNode; order: number; auto: boolean }) {
  const mx = (node.x + s.cx) / 2 + (node.y - s.cy) * 0.5;
  const my = (node.y + s.cy) / 2;
  const d = `M${node.x.toFixed(1)} ${node.y.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${s.cx} ${s.cy}`;
  return (
    <g className={`ait-flow ${auto ? "k-auto" : "k-ai"}`} style={{ "--i": order } as CSSProperties}>
      <path d={d} />
      <path d={d} className="run" pathLength={100} />
    </g>
  );
}

function Leader({ s, row, on }: { s: Layout; row: Layout["rows"][number]; on: boolean }) {
  const node = s.nodes.find((n) => n.key === row.key)!;
  const from = row.side === "left" ? s.side + 2 : s.w - s.side - 2;
  const bend = row.side === "left" ? from + 12 : from - 12;
  // Stops at the icon's edge, on the side the line comes from.
  const away = Math.hypot(node.x - bend, node.top - row.y) || 1;
  const reach = (away - BADGE / 2 - 1) / away;
  const x = bend + (node.x - bend) * reach;
  const y = row.y + (node.top - row.y) * reach;
  return <path className={`ait-leader${on ? " on" : ""}`} d={`M${from} ${row.y}H${bend}L${x.toFixed(1)} ${y.toFixed(1)}`} />;
}

function Light({
  node: { key, x, y, rise, top },
  agent,
  badge,
  state,
  onHover,
  onOpen,
}: {
  node: StageNode;
  agent: AiTeamAgent;
  badge: boolean;
  state: "" | "on" | "dim";
  onHover: (key: AiAgentKey | null) => void;
  onOpen: (key: AiAgentKey) => void;
}) {
  const half = BADGE / 2;
  return (
    <g
      className={`ait-light k-${agent.kind} is-${agent.state} ${state}${rise ? "" : " unlit"}`}
      style={{ "--rise": rise.toFixed(1), "--i": Math.round(x / 40) } as CSSProperties}
      onPointerEnter={() => onHover(key)}
      onPointerLeave={() => onHover(null)}
      onClick={() => onOpen(key)}
    >
      <ellipse className="pool" cx={x} cy={y} rx={rise ? 30 : 15} ry={(rise ? 30 : 15) * TILT} />
      <ellipse className="spot" cx={x} cy={y} rx="11" ry={11 * TILT} />
      {rise ? (
        <g className="column">
          <rect className="haze" x={x - 10} y={y - rise} width="20" height={rise} />
          <rect className="beam" x={x - 4} y={y - rise} width="8" height={rise} />
        </g>
      ) : null}
      {rise && agent.state === "working" ? <rect className="pulse" x={x - 1.5} y={y - 24} width="3" height="24" rx="1.5" /> : null}
      {badge ? <line className="stem" x1={x} y1={y - rise} x2={x} y2={top + half} /> : null}
      {rise ? (
        agent.kind === "ai" ? <circle className="cap" cx={x} cy={y - rise} r="5" /> : <rect className="cap" x={x - 4.5} y={y - rise - 4.5} width="9" height="9" />
      ) : null}
      {badge ? (
        <g className="badge" transform={`translate(${x} ${top})`}>
          {agent.kind === "ai" ? <circle r={half} /> : <rect x={-half + 1} y={-half + 1} width={BADGE - 2} height={BADGE - 2} rx="8" />}
          <g transform="translate(-9 -9) scale(0.75)">
            <AgentStrokes agent={key} />
          </g>
        </g>
      ) : null}
    </g>
  );
}

/** The business itself: its real logo, held up on light over the middle of its floor. */
function Core({ slug, name, s }: { slug: string; name: string; s: Layout }) {
  const brand = BRANDS[slug];
  const wide = Math.min(224, Math.max(104, s.r * 0.66));
  const plate = brand && !brand.wide ? Math.min(108, Math.max(62, s.r * 0.34)) : wide;
  const lift = Math.min(116, Math.max(46, s.r * 0.34));
  return (
    <div className="ait-core" style={{ left: s.cx, top: s.cy - lift, "--plate": `${plate}px`, "--up": `${lift}px` } as CSSProperties}>
      <span className="ait-cone" />
      <span className="ait-plate" data-dark={brand?.dark || undefined} data-shape={brand?.wide === false ? "square" : "wide"}>
        {brand ? <img src={brand.logo} alt={`${brand.name} logo`} decoding="async" /> : <strong>{name}</strong>}
      </span>
    </div>
  );
}
