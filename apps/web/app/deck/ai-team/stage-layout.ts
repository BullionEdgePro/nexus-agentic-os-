import type { AiAgentCrew, AiAgentKey, AiTeamAgent } from "@nexus/shared";

/**
 * Where everything stands on the AI team page's stage, in real pixels.
 *
 * The floor is a circle seen from above and in front, so it is drawn as an
 * ellipse: a point at angle a on a ring of radius r is (r cos a, r sin a * TILT).
 * The crews stand in four arcs with a gap at the back and at the front, so the
 * business's logo in the middle is never hidden. Pure, so the picture can be
 * tested: it carries facts (a taller light is more work).
 */
export const TILT = 0.34;
/** An icon above a light, across; a line of names; a crew's heading. */
export const BADGE = 32;
export const ROW = 42;
export const HEAD = 26;
/** Left clear over the highest thing on the stage. */
const AIR = 8;
/** Between two crews in one column. */
const GAP = 14;
/** How far an icon floats over its light, or over the floor when there is no light. */
const FLOAT = 24;
/** How far over the middle of the floor the scenery can be seen, in floor radii; above that it has faded out. */
export const SCENERY = 0.93;
/** The width that leaves room for names beside the picture. */
const WIDE = 900;

type Side = "left" | "right";

/** Each crew's arc in degrees, first agent to last: 0 is right, 90 the back, 180 left, 270 the front. */
const ARC: Record<AiAgentCrew, [from: number, to: number]> = {
  customers: [121, 169],
  staff: [191, 242],
  work: [59, 11],
  watch: [349, 298],
};
const SIDE: Record<AiAgentCrew, Side> = { customers: "left", staff: "left", work: "right", watch: "right" };

export type StageNode = {
  key: AiAgentKey;
  /** Where it stands on the floor. */
  x: number;
  y: number;
  /** How tall its light is; 0 is no light. */
  rise: number;
  /** The middle of its icon. */
  top: number;
  back: boolean;
};
export type Stage = {
  w: number;
  h: number;
  cx: number;
  cy: number;
  r: number;
  /** How wide each column of names is; 0 when there are none. */
  side: number;
  columns: boolean;
  /** Whether the icons fit. A phone shows the lights alone. */
  badges: boolean;
  nodes: StageNode[];
  rows: { key: AiAgentKey; side: Side; y: number }[];
  heads: { crew: AiAgentCrew; side: Side; y: number }[];
};

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/**
 * How tall a light is: more work, taller, by the logarithm, so 13 and 1,873 can
 * stand on one stage. Below a hundred pieces of work nobody fills the stage.
 */
export function riseOf(recent: number | null, most: number, tallest: number): number {
  if (!recent) return 0;
  return tallest * (0.2 + 0.8 * (Math.log1p(recent) / Math.log1p(Math.max(most, 100))));
}

export function layoutStage(agents: Pick<AiTeamAgent, "key" | "crew" | "recent">[], w: number): Stage {
  const columns = w >= WIDE;
  const side = columns ? clamp(Math.round(w * 0.205), 216, 300) : 0;
  const r = Math.min((w - 2 * side) / 2 - (columns ? BADGE / 2 + 22 : 26), 400);
  const ry = r * TILT;
  const tallest = clamp(r * 0.6, 78, 210);

  const crew = (name: AiAgentCrew) => agents.filter((a) => a.crew === name);
  const column = (names: AiAgentCrew[]) =>
    names.reduce((sum, name) => (crew(name).length ? sum + HEAD + crew(name).length * ROW + (sum ? GAP : 0) : sum), 0);
  const names = columns ? Math.max(column(["customers", "staff"]), column(["work", "watch"])) + 2 * AIR : 0;
  const cx = w / 2;

  const most = Math.max(0, ...agents.map((a) => a.recent ?? 0));
  const badges = r >= 200;
  const nodes: StageNode[] = [];
  for (const name of Object.keys(ARC) as AiAgentCrew[]) {
    const [from, to] = ARC[name];
    crew(name).forEach((agent, i, all) => {
      const t = all.length === 1 ? 0.5 : i / (all.length - 1);
      const a = ((from + (to - from) * t) * Math.PI) / 180;
      const x = cx + r * Math.cos(a);
      // Measured from the middle of the floor until its height is known.
      const y = -ry * Math.sin(a);
      const rise = riseOf(agent.recent, most, tallest);
      let top = y - rise - FLOAT;
      // Two icons may not touch: the later one floats a little higher over its light.
      if (badges) {
        const clear = () => nodes.every((n) => Math.hypot(n.x - x, n.top - top) >= BADGE + 2);
        while (!clear()) top -= 2;
      }
      nodes.push({ key: agent.key, x, y, rise, top, back: Math.sin(a) > 0 });
    });
  }
  // Room over the back row for the tallest light and its icon, and under the front row for the floor's edge.
  const highest = Math.min(-ry - tallest - FLOAT, ...nodes.map((n) => n.top));
  const under = ry * 0.28 + 22;
  const h = Math.round(Math.max(-highest + BADGE / 2 + AIR + ry + under, names));
  const cy = h - under - ry;
  for (const n of nodes) {
    n.y += cy;
    n.top += cy;
  }
  nodes.sort((a, b) => a.y - b.y);

  const rows: Stage["rows"] = [];
  const heads: Stage["heads"] = [];
  if (columns) {
    for (const [at, list] of [["left", ["customers", "staff"]], ["right", ["work", "watch"]]] as [Side, AiAgentCrew[]][]) {
      let y = (h - column(list)) / 2;
      for (const name of list) {
        if (!crew(name).length) continue;
        if (y > (h - column(list)) / 2) y += GAP;
        heads.push({ crew: name, side: SIDE[name], y: y + HEAD / 2 });
        y += HEAD;
        for (const agent of crew(name)) {
          rows.push({ key: agent.key, side: at, y: y + ROW / 2 });
          y += ROW;
        }
      }
    }
  }

  // The picture starts right over the highest thing on it, so a short screen shows more of it.
  const first = Math.min(
    cy - SCENERY * r,
    ...nodes.map((n) => (badges ? n.top - BADGE / 2 : n.y - n.rise)),
    ...heads.map((d) => d.y - HEAD / 2)
  );
  const spare = Math.max(0, Math.floor(first) - AIR);
  for (const thing of [...nodes, ...rows, ...heads]) thing.y -= spare;
  for (const n of nodes) n.top -= spare;
  return { w, h: h - spare, cx, cy: cy - spare, r, side, columns, badges, nodes, rows, heads };
}
