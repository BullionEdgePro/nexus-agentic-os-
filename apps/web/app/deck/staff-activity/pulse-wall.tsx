"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { STAFF_ACT_GROUPS, STAFF_RANGES, type StaffActGroup, type StaffPulse, type StaffPulsePerson, type StaffRange } from "@nexus/shared";
import { initialsOf } from "../../kit/avatar";
import { BusinessLogo } from "../../dashboard/business-brand";
import { Mark } from "./icons";
import { atStep, beatPath, clock, join, joinFor, nowAt, stepTime, sumBeats, tracePath, type Beats } from "./wall-layout";
import { count, did, GROUP, isAtWork, RANGE, spoken, standing } from "./words";

/**
 * A heartbeat for everybody (24 Dec 2026). One line each, all on one clock with
 * now at the right edge: a beat for every piece of work, taller for more, in
 * the colour of where it was done. Above them everybody's beats as one line.
 * Every person's line has the same scale, so two can be compared.
 */
const LINE = { height: 52, y: 42, room: 34 };
const ALL = { height: 118, y: 96, room: 78 };
const SHIFT: Record<StaffActGroup, number> = { whatsapp: -0.2, chats: 0, nexus: 0.2 };
const work = (p: StaffPulsePerson): Beats => sumBeats(STAFF_ACT_GROUPS.map((g) => p.beats[g]));

/** Nothing seen and nobody waiting: named under the wall, not drawn as ten flat lines. */
export const isQuiet = (p: StaffPulsePerson): boolean => did(p.counts) === 0 && p.waiting === 0;

type Point = { step: number; row: string };

export function PulseWall({ pulse, range, logos, onRange, onOpen }: { pulse: StaffPulse; range: StaffRange; logos: boolean; onRange: (r: StaffRange) => void; onOpen: (id: string) => void }) {
  const wall = useRef<HTMLDivElement>(null);
  const [plot, setPlot] = useState({ width: 760, left: 230 });
  const [point, setPoint] = useState<Point | null>(null);

  useEffect(() => {
    const measure = () => {
      const [box, line] = [wall.current, wall.current?.querySelector(".stf-plot")].map((el) => el?.getBoundingClientRect());
      if (box && line?.width) setPlot((was) => (was.width === line.width && was.left === line.left - box.left ? was : { width: line.width, left: line.left - box.left }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    if (wall.current) watch.observe(wall.current);
    return () => watch.disconnect();
  }, []);

  const { width } = plot;
  // A figure still on screen from the last range is drawn by its own clock.
  const bins = STAFF_RANGES[pulse.range].bins;
  const by = joinFor(bins, width);
  const steps = bins / by;
  const step = width / steps;
  const end = nowAt(pulse.at, pulse.from, pulse.to) * width;
  const shown = pulse.people.filter((p) => !isQuiet(p));
  const quiet = pulse.people.filter(isQuiet);
  const lines = shown.map((p) => ({ p, beats: Object.fromEntries(STAFF_ACT_GROUPS.map((g) => [g, join(p.beats[g], by)])) as Record<StaffActGroup, Array<[number, number]>> }));
  const most = Math.max(1, ...lines.flatMap((l) => STAFF_ACT_GROUPS.flatMap((g) => l.beats[g].map(([, n]) => n))));
  const all = join(sumBeats(pulse.people.map(work)), by);
  const marks = clock(pulse.range, pulse.from, pulse.to, width);

  const follow = (row: string) => (e: PointerEvent<Element>) => {
    if (e.pointerType !== "mouse") return;
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const at = Math.min(steps - 1, Math.max(0, Math.floor(x / step)));
    setPoint((was) => (was?.step === at && was.row === row ? was : { step: at, row }));
  };
  const near = point?.row === "all" ? null : lines.find((l) => l.p.employeeId === point?.row);
  const pointed = point && (near || point.row === "all") ? point : null;

  return (
    <section className="stf-wall-box" aria-labelledby="stf-wall-title">
      <header className="stf-wall-head">
        <h2 id="stf-wall-title">Everybody’s heartbeat</h2>
        <ul className="stf-key" aria-label="What the colours mean">
          {STAFF_ACT_GROUPS.map((g) => (
            <li key={g} className={`g-${g}`}>
              <i />
              {GROUP[g]}
            </li>
          ))}
        </ul>
        <div className="stf-range" role="group" aria-label="How far back">
          {(Object.keys(RANGE) as StaffRange[]).map((r) => (
            <button key={r} type="button" aria-pressed={range === r} onClick={() => onRange(r)}>
              {RANGE[r].tab}
            </button>
          ))}
        </div>
      </header>

      <div className="stf-wall" ref={wall} onPointerLeave={() => setPoint(null)} data-loading={range !== pulse.range || undefined}>
        <div className="stf-row stf-all">
          <div className="stf-who">
            <span className="stf-who-text">
              <strong>Everyone</strong>
              <small>All the work together</small>
            </span>
          </div>
          <div className="stf-plot" onPointerMove={follow("all")}>
            <svg width={width} height={ALL.height} viewBox={`0 0 ${width} ${ALL.height}`} aria-hidden="true">
              <Clock marks={marks} width={width} height={ALL.height} />
              <Trace beats={all} step={step} end={end} />
            </svg>
          </div>
          <div className="stf-did">
            <strong>{count(pulse.people.reduce((sum, p) => sum + did(p.counts), 0))}</strong>
            <small>pieces of work</small>
          </div>
        </div>

        <ol className="stf-lines">
          {lines.map(({ p, beats }, i) => (
            <li key={p.employeeId} style={{ "--i": Math.min(i, 14) } as CSSProperties}>
              <button type="button" className="stf-row" aria-label={spoken(p, pulse)} onClick={() => onOpen(p.employeeId)}>
                <Who p={p} at={pulse.at} logo={logos} />
                <span className="stf-plot" onPointerMove={follow(p.employeeId)}>
                  <svg width={width} height={LINE.height} viewBox={`0 0 ${width} ${LINE.height}`} aria-hidden="true">
                    <Clock marks={marks} width={width} height={LINE.height} />
                    <path className="stf-flat" data-unseen={!p.connected || undefined} d={`M0 ${LINE.y}H${end.toFixed(1)}`} />
                    {STAFF_ACT_GROUPS.map((g) => (
                      <path key={g} className={`stf-beat g-${g}`} d={beatPath(beats[g], { step, y: LINE.y, most, room: LINE.room, shift: step * SHIFT[g] })} />
                    ))}
                    <circle className="stf-now" data-live={isAtWork(p, pulse.at) || undefined} cx={end} cy={LINE.y} r="3" />
                  </svg>
                </span>
                <span className="stf-did">
                  <strong>{count(did(p.counts))}</strong>
                  {p.waiting ? (
                    <small className="is-waiting">
                      <Mark mark="warn" /> {count(p.waiting)} waiting
                    </small>
                  ) : (
                    <small>nobody waiting</small>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ol>

        <div className="stf-row stf-clock" aria-hidden="true">
          <span />
          <div className="stf-times">
            {marks.map((m) => (
              <span key={m.x} style={{ left: `${m.x * 100}%` }}>
                {m.text}
              </span>
            ))}
            <span className="is-now" style={{ left: end }}>
              Now
            </span>
          </div>
          <span />
        </div>

        {pointed ? (
          <>
            <i className="stf-cross" style={{ left: plot.left + (pointed.step + 0.5) * step }} aria-hidden="true" />
            <Note
              title={near ? near.p.fullName : "Everyone"}
              when={stepTime(pulse.from, pulse.to, steps, pointed.step)}
              left={plot.left + (pointed.step + 0.5) * step}
              flip={(pointed.step + 0.5) * step > width / 2}
              rows={near ? STAFF_ACT_GROUPS.map((g) => [g, atStep(near.beats[g], pointed.step)] as const) : STAFF_ACT_GROUPS.map((g) => [g, lines.reduce((sum, l) => sum + atStep(l.beats[g], pointed.step), 0)] as const)}
            />
          </>
        ) : null}
      </div>

      {quiet.length ? (
        <div className="stf-quiet">
          <h3>A flat line: nothing that Nexus can see {RANGE[pulse.range].said}</h3>
          <ul>
            {quiet.map((p) => (
              <li key={p.employeeId}>
                <button type="button" onClick={() => onOpen(p.employeeId)}>
                  <strong>{p.fullName}</strong> <span>{p.connected ? standing(p, pulse.at) : p.lastAt ? `${standing(p, pulse.at)}, no account connected` : "No account connected"}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function Who({ p, at, logo }: { p: StaffPulsePerson; at: string; logo: boolean }) {
  return (
    <span className="stf-who">
      <span className="stf-face" data-live={isAtWork(p, at) || undefined}>
        {initialsOf(p.fullName)}
        {logo ? <BusinessLogo slug={p.businessSlug} size={18} /> : null}
      </span>
      <span className="stf-who-text">
        <strong>{p.fullName}</strong>
        <small>{standing(p, at)}</small>
      </span>
    </span>
  );
}

function Clock({ marks, width, height }: { marks: ReturnType<typeof clock>; width: number; height: number }) {
  return (
    <g className="stf-grid">
      {marks.map((m) => (
        <line key={m.x} data-midnight={m.midnight || undefined} x1={m.x * width} x2={m.x * width} y1="0" y2={height} />
      ))}
    </g>
  );
}

function Trace({ beats, step, end }: { beats: Beats; step: number; end: number }) {
  const most = Math.max(1, ...beats.map(([, n]) => n));
  const d = tracePath(beats, { step, y: ALL.y, most, room: ALL.room }, end);
  return (
    <g className="stf-trace">
      <path className="glow" d={d} />
      <path className="line" d={d} />
      <path className="run" pathLength="100" d={d} />
      <circle className="stf-now" data-live cx={end} cy={ALL.y} r="4.5" />
    </g>
  );
}

function Note({ title, when, rows, left, flip }: { title: string; when: string; rows: ReadonlyArray<readonly [StaffActGroup, number]>; left: number; flip: boolean }) {
  const some = rows.filter(([, n]) => n > 0);
  return (
    <div className="stf-note" data-flip={flip || undefined} style={{ left }} aria-hidden="true">
      <strong>{title}</strong>
      <span>{when}</span>
      {some.length ? (
        some.map(([g, n]) => (
          <span key={g} className={`g-${g}`}>
            <i /> {GROUP[g]} <b>{count(n)}</b>
          </span>
        ))
      ) : (
        <span>Nothing done</span>
      )}
    </div>
  );
}
