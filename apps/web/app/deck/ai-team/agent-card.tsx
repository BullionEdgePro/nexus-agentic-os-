"use client";

import { useState } from "react";
import type { AiAgentPicture, AiTeamAgent } from "@nexus/shared";
import { AgentIcon, CheckMark, StateMark } from "./icons";
import { ago, barDay, count, everyDay, STATE, workLine } from "./words";

/** Thirty bars worth looking at: there was work, and not the same every day. */
const drawsBars = (a: AiTeamAgent) => a.days !== null && a.days.some((n) => n > 0) && everyDay(a.days) === null;

/**
 * One agent: what it is, how it is doing, and the work it did, in its own kind
 * of picture. In two parts, so the last card of an odd crew can lie across the
 * row with its words on one side and its picture on the other.
 */
export function AgentCard({ agent, at, onOpen }: { agent: AiTeamAgent; at: string; onOpen: () => void }) {
  const last = agent.latest[0];
  return (
    <article className={`ait-card k-${agent.kind} is-${agent.state}`}>
      <div className="ait-card-words">
        <header>
          <span className="ait-disc big">
            <AgentIcon agent={agent.key} size={22} />
          </span>
          <div>
            <h3>
              <button type="button" onClick={onOpen}>
                {agent.name}
              </button>
            </h3>
            <p>{agent.kind === "ai" ? "AI agent" : "Automatic worker"}</p>
          </div>
          <StateChip agent={agent} />
        </header>
        <Figure agent={agent} />
        <p className="ait-why">{agent.why}</p>
        {last ? (
          <p className="ait-last">
            <span>{last.text}</span> <time dateTime={last.at}>{ago(last.at, at)}</time>
          </p>
        ) : null}
      </div>
      <div className="ait-card-work">
        <Days agent={agent} at={at} />
        {agent.picture ? <Picture picture={agent.picture} /> : null}
        {!drawsBars(agent) && !agent.picture && agent.recent !== null ? <Facts facts={agent.facts.slice(0, 2)} /> : null}
      </div>
    </article>
  );
}

export function StateChip({ agent }: { agent: Pick<AiTeamAgent, "state"> }) {
  return (
    <span className={`ait-state is-${agent.state}`}>
      <StateMark state={agent.state} />
      {STATE[agent.state]}
    </span>
  );
}

export function Figure({ agent }: { agent: AiTeamAgent }) {
  return (
    <p className="ait-figure">
      {agent.recent === null ? null : <strong>{count(agent.recent)}</strong>}
      <span>{workLine(agent)}</span>
    </p>
  );
}

export function Facts({ facts }: { facts: AiTeamAgent["facts"] }) {
  return (
    <dl className="ait-facts">
      {facts.map((x) => (
        <div key={x.label}>
          <dt>{x.label}</dt>
          <dd>{x.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The agent's days as bars, when they say more than the figure does. */
export function Days({ agent, at }: { agent: AiTeamAgent; at: string }) {
  return drawsBars(agent) ? <Bars days={agent.days!} at={at} unit={agent.unit} /> : null;
}

/** Thirty days, one bar each. Pointing at a bar says its day and its figure in the line underneath. */
function Bars({ days, at, unit }: { days: number[]; at: string; unit: [string, string] }) {
  const [on, setOn] = useState<number | null>(null);
  const most = Math.max(...days, 1);
  const best = days.indexOf(most);
  const said = (i: number) => `${barDay(at, i, days.length)}: ${count(days[i]!)} ${days[i] === 1 ? unit[0] : unit[1]}`;
  const point = (clientX: number, el: HTMLElement) => {
    const { left, width } = el.getBoundingClientRect();
    setOn(Math.min(days.length - 1, Math.max(0, Math.floor(((clientX - left) / width) * days.length))));
  };
  return (
    <div className="ait-bars">
      <div
        className="plot"
        role="img"
        aria-label={`Day by day for ${days.length} days. The most was on ${said(best)}.`}
        style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
        onPointerMove={(e) => point(e.clientX, e.currentTarget)}
        onPointerLeave={() => setOn(null)}
      >
        {days.map((n, i) => (
          <i key={i} className={on === i ? "on" : undefined} data-none={n === 0 || undefined} style={{ height: n ? `${Math.max(8, (n / most) * 100)}%` : undefined }} />
        ))}
      </div>
      <p>
        <span>{barDay(at, 0, days.length)}</span>
        <b>{on === null ? "" : said(on)}</b>
        <span>Today</span>
      </p>
    </div>
  );
}

export function Picture({ picture }: { picture: AiAgentPicture }) {
  switch (picture.kind) {
    case "split": {
      const parts = picture.parts;
      return (
        <div className="ait-split">
          <p className="ait-covers">{picture.label}</p>
          <div className="parts" aria-hidden="true">
            {parts.map((p, i) => (p.n ? <i key={p.label} className={p.tone ? `t-${p.tone}` : `s-${i}`} style={{ flexGrow: p.n }} /> : null))}
          </div>
          <ul>
            {parts.map((p, i) => (
              <li key={p.label}>
                <i className={p.tone ? `t-${p.tone}` : `s-${i}`} aria-hidden="true" />
                {p.label} <b>{count(p.n)}</b>
              </li>
            ))}
          </ul>
        </div>
      );
    }
    case "list": {
      const most = Math.max(...picture.rows.map((r) => r.n), 1);
      return (
        <div>
          <p className="ait-covers">{picture.label}</p>
          <ul className="ait-list">
            {picture.rows.map((r) => (
              <li key={r.label}>
                <span>{r.label}</span>
                <b>{count(r.n)}</b>
                <i aria-hidden="true">
                  <i style={{ width: `${Math.max(2, (r.n / most) * 100)}%` }} />
                </i>
              </li>
            ))}
          </ul>
        </div>
      );
    }
    case "checks":
      return (
        <ul className="ait-checks">
          {picture.rows.map((r) => (
            <li key={r.label}>
              <CheckMark ok={r.ok} />
              {r.label}
              {r.ok === true ? null : <em>{r.ok === null ? "could not be checked" : "failed"}</em>}
            </li>
          ))}
        </ul>
      );
    case "range": {
      const end = Math.max(picture.high * 1.15, 1);
      const place = (n: number) => `${(n / end) * 100}%`;
      return (
        <div className="ait-range">
          <p>{picture.label}</p>
          <div className="track" aria-hidden="true">
            <i style={{ left: place(picture.low), right: `calc(100% - ${place(picture.high)})` }} />
            <b style={{ left: place(picture.expected) }} />
          </div>
          <p>
            About <strong>{count(picture.expected)}</strong>, between {count(picture.low)} and {count(picture.high)}
          </p>
        </div>
      );
    }
    case "mode":
      return (
        <ol className="ait-mode" aria-label="How far it may go">
          {picture.modes.map((m, i) => (
            <li key={m} aria-current={i === picture.on || undefined}>
              {m}
            </li>
          ))}
        </ol>
      );
  }
}
