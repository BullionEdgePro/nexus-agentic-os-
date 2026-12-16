import { scaleLinear, smoothPath } from "@/lib/kit/chart-math";
import type { Tone } from "@/lib/kit/wait-band";
import type { WeekTrend } from "@/lib/kit/trend";

/** REM's under-glow colours for a figure card (16 Dec 2026). */
export type GlowTone = "sky" | "rose" | "amber" | "green" | "indigo";

/**
 * A number tile (2 Nov 2026, Cream pages 2a): an icon in a circle, a label, a
 * big figure that counts up (part 1's `data-countup`), and the note that says
 * what the number covers. A sparkline only when real points exist. An `edge`
 * colours the tile's top edge, for a figure that is good, worth watching or bad.
 *
 * REM's look (16 Dec 2026): a small caps label, a heavy figure, the change
 * against last week when two real weeks exist, and a tinted under-glow.
 */
export function NumberTile({
  label,
  value,
  unit,
  note,
  icon,
  spark,
  edge,
  trend,
  tone,
}: {
  label: string;
  value: string;
  unit?: string;
  note?: string;
  /** An SVG path `d` drawn in a 24×24 box. */
  icon?: string;
  spark?: number[];
  edge?: Tone;
  /** The change against last week; leave out when there is no real history. */
  trend?: WeekTrend | null;
  tone?: GlowTone;
}) {
  const cls = ["kit-tile", edge ? `kit-edge-${edge}` : "", tone ? `kit-glow-${tone}` : ""].filter(Boolean).join(" ");
  return (
    <div className={cls}>
      {icon ? (
        <span className="kit-tile-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d={icon} />
          </svg>
        </span>
      ) : null}
      <span className="kit-tile-label">{label}</span>
      <span className="kit-tile-figure">
        <span data-countup="">{value}</span>
        {unit ? <small>{unit}</small> : null}
      </span>
      {trend ? (
        <span className={`kit-trend ${trend.dir}`}>
          <span aria-hidden="true">{trend.dir === "up" ? "↗" : trend.dir === "down" ? "↘" : "→"}</span>
          {Math.abs(trend.pct)}%<span className="kit-trend-vs"> vs last wk</span>
        </span>
      ) : null}
      {note ? <span className="kit-tile-note">{note}</span> : null}
      {spark && spark.length >= 2 ? <Spark values={spark} /> : null}
    </div>
  );
}

function Spark({ values }: { values: number[] }) {
  const x = scaleLinear([0, values.length - 1], [0, 88]);
  const y = scaleLinear([Math.min(...values), Math.max(...values)], [28, 2]);
  const d = smoothPath(values.map((v, i) => [x(i), y(v)]));
  return (
    <svg className="kit-spark-svg" viewBox="0 0 88 30" aria-hidden="true">
      <path className="kit-spark nx-draw" d={d} pathLength="1" />
    </svg>
  );
}
